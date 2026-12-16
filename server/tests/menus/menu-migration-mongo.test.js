const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, readFile, rm } = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { MongoClient, ObjectId, BSON } = require("mongodb");
const { Mongoose } = require("mongoose");
const Menu = require("../../models/menu.model");
const { digest, prepareMigration } = require("../../scripts/menus/migration-plan");
const { isolatedTarget, atlasTestTarget, atlasProdTarget, verifyTarget, readSnapshot, applyMigration, rollbackMigration } = require("../../scripts/menus/migration-store");

const uri = process.env.GUSTO_MENUS_MIGRATION_TEST_URI;
const dbName = process.env.GUSTO_MENUS_MIGRATION_TEST_DB;
const collection = (db, name) => db.collection(name);

test("target guard refuses remote, shared database, credentials, topology options or a missing exact confirmation", () => {
  const allowed = "mongodb://127.0.0.1:29999/gusto_menus_migration_test?replicaSet=gustoMenusMigration";
  assert.equal(isolatedTarget(allowed, "gusto_menus_migration_test").dbName, "gusto_menus_migration_test");
  for (const [target, confirmation] of [
    [allowed, undefined],
    [allowed.replace("127.0.0.1", "example.invalid"), "gusto_menus_migration_test"],
    [allowed.replace("127.0.0.1", "test:secret@127.0.0.1"), "gusto_menus_migration_test"],
    [allowed.replace("migration_test", "test"), "gusto_menus_test"],
    [allowed + "&directConnection=false", "gusto_menus_migration_test"],
  ]) assert.throws(() => isolatedTarget(target, confirmation), /isolated/i);
});

test("the Atlas opt-in refuses arbitrary clusters even with an exact TEST database confirmation", () => {
  const testUri = "mongodb+srv://test.example.invalid/gusto_test";
  const prodUri = "mongodb+srv://prod.example.invalid/gusto_prod";
  assert.throws(() => atlasTestTarget(testUri, prodUri, "gusto_test"), /pinned Gusto TEST/);
  assert.throws(() => atlasTestTarget(prodUri, testUri, "gusto_prod"), /pinned Gusto TEST/);
  assert.throws(() => atlasProdTarget("mongodb+srv://operator:password@other.example.invalid/gusto-manager",
    "gusto-manager", "external-replica"), /pinned Gusto PROD/);
});

test("real MongoDB isolated migration only replaces menus, rolls back failures and preserves concurrent edits",
  { skip: uri && dbName ? false : "dedicated local MongoDB replica set required" }, async (t) => {
    const target = isolatedTarget(uri, dbName);
    const client = new MongoClient(target.uri);
    t.after(() => client.close());
    await client.connect();
    const identity = await verifyTarget(client, target);
    const db = client.db(target.dbName);
    assert.deepEqual(await db.listCollections({}, { nameOnly: true }).toArray(), [], "isolated fixture database must be empty");
    const directory = await mkdtemp(join(tmpdir(), "gusto-menu-backup-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const restaurantId = new ObjectId();
    const sourceDish = { _id: new ObjectId(), name: "Plat fictif", description: "Test", price: 99 };
    const legacy = [
      { _id: new ObjectId(), restaurant_id: restaurantId, type: "custom", name: "Menu A", dishes: [sourceDish._id], price: 12, visible: false },
      { _id: new ObjectId(), restaurant_id: restaurantId, type: "fixed", name: "Menu B", combinations: [
        { _id: new ObjectId(), categories: ["Plat fictif"], price: 12.5 },
      ] },
    ];
    const article = { _id: new ObjectId(), sourceItemId: legacy[0]._id, sourceType: "menu", price: 19, options: [], visible: true, active: true };
    const restaurant = { _id: restaurantId, name: "Etablissement fictif", menus: legacy.map(({ _id }) => _id),
      dish_categories: [{ _id: new ObjectId(), name: "Plats", dishes: [sourceDish] }], takeAwayCatalog: [article] };
    await collection(db, "restaurants").insertOne(restaurant);
    await collection(db, "menus").insertMany(legacy);
    const snapshot = await readSnapshot(db);
    const { plan, errors } = prepareMigration(snapshot);
    assert.deepEqual(errors, []);
    const apply = (backupPath) => applyMigration({ client, target, identity, plan, approval: digest(plan), backupPath, writersPaused: true });
    const rollback = async (backupPath) => {
      const { checksum } = BSON.EJSON.parse(await readFile(backupPath, "utf8"), { relaxed: false });
      return rollbackMigration({ client, target, backupPath, writersPaused: true, approval: checksum });
    };
    assert.deepEqual(await readSnapshot(db), snapshot, "simulation never writes");

    await t.test("blocks stale price and stale source card before any replacement", async () => {
      const filter = { _id: legacy[0]._id };
      await collection(db, "menus").updateOne(filter, { $set: { price: 14 } });
      await assert.rejects(apply(join(directory, "stale-price.json")), /snapshot/i);
      assert.equal((await collection(db, "menus").findOne(filter)).price, 14);
      await collection(db, "menus").updateOne(filter, { $set: { price: 12 } });
      await collection(db, "restaurants").updateOne({ _id: restaurantId }, { $set: { "dish_categories.0.dishes.0.name": "Nouveau nom" } });
      await assert.rejects(apply(join(directory, "stale-card.json")), /snapshot/i);
      await collection(db, "restaurants").updateOne({ _id: restaurantId }, { $set: { "dish_categories.0.dishes.0.name": sourceDish.name } });
      assert.deepEqual(await readSnapshot(db), snapshot);
    });

    await t.test("a rejection on the second document aborts the first write", async () => {
      await db.command({ collMod: "menus", validator: { $nor: [{ _id: legacy[1]._id, schemaVersion: 2 }] } });
      const file = join(directory, "rejected.json");
      try {
        await assert.rejects(apply(file), { code: 121 });
        assert.deepEqual(await readSnapshot(db), snapshot);
        assert.equal((await rollback(file)).status, "already-rolled-back");
      } finally {
        await db.command({ collMod: "menus", validator: {} });
      }
    });

    await t.test("apply and rollback are exact, and replay leaves post-migration edits alone", async () => {
      const file = join(directory, "applied.json");
      assert.equal((await apply(file)).status, "applied");
      assert.equal((await apply(file)).status, "already-applied");
      const current = await readSnapshot(db);
      assert.deepEqual(current.restaurants, snapshot.restaurants);
      assert.deepEqual(current.links, snapshot.links);
      assert.equal(await collection(db, "menus").countDocuments(), legacy.length);
      const backup = BSON.EJSON.parse(await readFile(file, "utf8"), { relaxed: false });
      assert.deepEqual(backup.before, snapshot.menus);
      assert.deepEqual(backup.after, current.menus);

      const scoped = new Mongoose();
      const connection = await scoped.createConnection(target.uri, { autoIndex: false, autoCreate: false }).asPromise();
      try {
        const StoredMenu = connection.model("IsolatedMenu", Menu.schema, "menus");
        const stored = await StoredMenu.findById(legacy[0]._id);
        const copied = stored.categories[0].dishes[0];
        assert.ok(!copied._id.equals(sourceDish._id));
        assert.equal(copied.name, sourceDish.name);
        await collection(db, "restaurants").updateOne({ _id: restaurantId }, { $set: { "dish_categories.0.dishes.0.name": "Modifié" } });
        assert.equal((await StoredMenu.findById(stored._id)).categories[0].dishes[0].name, sourceDish.name);
        await collection(db, "restaurants").updateOne({ _id: restaurantId }, { $set: { "dish_categories.0.dishes": [] } });
        assert.equal((await StoredMenu.findById(stored._id)).categories[0].dishes[0].name, sourceDish.name);
        await collection(db, "restaurants").updateOne({ _id: restaurantId }, { $set: { "dish_categories.0.dishes": [sourceDish] } });

        stored.name = "Modifié après migration";
        await stored.save();
        await assert.rejects(apply(file), /snapshot/i);
        await assert.rejects(rollback(file), /snapshot/i);
        assert.equal((await StoredMenu.findById(stored._id)).name, stored.name);
      } finally {
        await connection.close();
      }
      await collection(db, "menus").replaceOne({ _id: legacy[0]._id }, backup.after[0]);
      assert.equal((await rollback(file)).status, "rolled-back");
      assert.equal((await rollback(file)).status, "already-rolled-back");
      assert.deepEqual(await readSnapshot(db), snapshot);
    });

    await t.test("approved orphan deletion shares the transaction and restores the original BSON", async (t) => {
      const menus = collection(db, "menus");
      const restaurants = collection(db, "restaurants");
      const orders = collection(db, "takeawayorders");
      const orphan = { _id: new ObjectId(), restaurant_id: new ObjectId(), type: "fixed", name: "Orphelin", price: 8 };
      await menus.insertOne(orphan);
      const original = await readSnapshot(db);
      const storedOrphan = original.menus.find(({ _id }) => _id.equals(orphan._id));
      const { plan: removalPlan, errors } = prepareMigration(original, {
        removeOrphans: [{ menuId: String(orphan._id), sha256: digest(storedOrphan) }],
      });
      assert.deepEqual(errors, []);
      const migrate = (backupPath, maintenance = { allowLiveWrites: true }) => applyMigration({
        client, target, plan: removalPlan, approval: digest(removalPlan), backupPath, ...maintenance,
      });
      const file = join(directory, "orphan.json");
      await assert.rejects(migrate(file, {}), /explicit/i);
      await assert.rejects(migrate(file, { writersPaused: true, allowLiveWrites: true }), /exclusive/i);
      const untypedLink = { _id: new ObjectId(), sourceItemId: String(orphan._id).toUpperCase(), sourceType: "custom" };
      await restaurants.updateOne({ _id: restaurantId }, { $push: { takeAwayCatalog: untypedLink } });
      await assert.rejects(migrate(file), /orphan.*dependenc/i);
      await restaurants.updateOne({ _id: restaurantId }, { $pull: { takeAwayCatalog: { _id: untypedLink._id } } });
      const pending = { _id: new ObjectId(), status: "confirmed", items: [{ sourceItemId: orphan._id }] };
      await orders.insertOne(pending);
      await assert.rejects(migrate(file), /orphan.*dependenc/i);
      await orders.updateOne({ _id: pending._id }, { $set: { status: "completed" } });
      await restaurants.insertOne({ _id: orphan.restaurant_id });
      await assert.rejects(migrate(file), /orphan.*dependenc/i);
      await restaurants.deleteOne({ _id: orphan.restaurant_id });
      await menus.updateOne({ _id: orphan._id }, { $set: { name: "Orphelin modifié" } });
      await assert.rejects(migrate(file), /snapshot/i);
      await menus.replaceOne({ _id: orphan._id }, storedOrphan);
      await assert.rejects(readFile(file), { code: "ENOENT" });

      const clientDb = client.db.bind(client);
      const dbCollection = db.collection.bind(db);
      const mockDb = t.mock.method(client, "db", (name) => name === dbName ? db : clientDb(name));
      const mockCollection = t.mock.method(db, "collection", (name) => {
        const selected = dbCollection(name);
        if (name === "menus") {
          const deleteOne = selected.deleteOne.bind(selected);
          selected.deleteOne = async (...args) => {
            const result = await deleteOne(...args);
            await restaurants.updateOne({ _id: restaurantId }, { $set: { "dish_categories.0.name": "Concurrent" } });
            return result;
          };
        }
        return selected;
      });
      try {
        await assert.rejects(migrate(file), /snapshot mismatch/i);
        assert.equal(await menus.countDocuments(), 3);
        assert.equal((await restaurants.findOne({ _id: restaurantId })).dish_categories[0].name, "Concurrent");
      } finally {
        mockCollection.mock.restore();
        mockDb.mock.restore();
        await restaurants.updateOne({ _id: restaurantId }, { $set: { "dish_categories.0.name": "Plats" } });
      }
      assert.deepEqual(await readSnapshot(db), original);

      const conflictDb = t.mock.method(client, "db", (name) => name === dbName ? db : clientDb(name));
      const conflictCollection = t.mock.method(db, "collection", (name) => {
        const selected = dbCollection(name);
        if (name === "menus") {
          const deleteOne = selected.deleteOne.bind(selected);
          selected.deleteOne = async (...args) => {
            await menus.updateOne({ _id: orphan._id }, { $set: { name: "Modifié pendant la transaction" } });
            return deleteOne(...args);
          };
        }
        return selected;
      });
      try {
        await assert.rejects(migrate(file), /conflict.*without retry/i);
        assert.equal(await menus.countDocuments(), 3);
        assert.equal((await menus.findOne({ _id: orphan._id })).name, "Modifié pendant la transaction");
      } finally {
        conflictCollection.mock.restore();
        conflictDb.mock.restore();
        await menus.replaceOne({ _id: orphan._id }, storedOrphan);
      }

      await db.command({ collMod: "menus", validator: { $nor: [{ _id: legacy[1]._id, schemaVersion: 2 }] } });
      await assert.rejects(migrate(file), { code: 121 });
      assert.deepEqual(await readSnapshot(db), original);
      await db.command({ collMod: "menus", validator: {} });

      const result = await migrate(file);
      assert.equal(result.status, "applied");
      assert.equal(result.removed, 1);
      assert.equal(await menus.countDocuments(), 2);
      assert.equal(await menus.findOne({ _id: orphan._id }), null);
      assert.equal((await migrate(file)).status, "already-applied");
      assert.equal(await orders.countDocuments({ _id: pending._id }), 1);
      await restaurants.insertOne({ _id: orphan.restaurant_id });
      await assert.rejects(rollback(file), /orphan.*dependenc/i);
      await restaurants.deleteOne({ _id: orphan.restaurant_id });
      assert.equal((await rollback(file)).restored, 1);
      assert.equal((await rollback(file)).status, "already-rolled-back");
      assert.deepEqual(await readSnapshot(db), original);
    });
  });
