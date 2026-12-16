const fs = require("node:fs/promises");
const { dirname } = require("node:path");
const { BSON, MongoClient } = require("mongodb");
const { digest, validateV2, verifyPlan, validateOrphanRemovals } = require("./migration-plan");

const { EJSON } = BSON;
const currencyFields = ["currency", "currencyCode", "currency_code", "devise"];
const articleFields = ["sourceItemId", "sourceType", "name", "sourceDeleted", "price", "active", "visible"];
const readOptions = { promoteValues: false, promoteLongs: false, bsonRegExp: true, maxTimeMS: 30000 };
const same = (left, right) => digest(left) === digest(right);
// Pin the verified Gusto TEST SRV host, database and replica set without storing the URI.
const atlasTestEndpoint = "9ad7851a159ff3ae614a63ceccca401b47c87e6ec37093d574585f32a4a42615";
const atlasTestIdentity = "75aa550267965c8a345af412ce24b8ba2a77f7fd2c97b3912b4c29627236d394";
const atlasProdEndpoint = "bd636e9b0587865242faa3082b321812534186f75424ce64594cfe99ac3eaef4";

function isolatedTarget(input, confirmation) {
  const uri = URL.parse(input || "");
  const dbName = uri?.pathname.slice(1);
  if (!uri || uri.protocol !== "mongodb:" || uri.hostname !== "127.0.0.1"
      || Number(uri.port) < 20000 || !uri.port || uri.username || uri.password || uri.hash
      || !/^gusto_menus_migration_[a-z0-9_]+$/.test(dbName) || dbName !== confirmation
      || uri.searchParams.size !== 1 || uri.searchParams.get("replicaSet") !== "gustoMenusMigration") {
    throw new Error("An isolated localhost migration replica set and exact database confirmation are required.");
  }
  uri.searchParams.set("directConnection", "true");
  return { uri: uri.toString(), dbName, host: uri.host, replicaSet: "gustoMenusMigration" };
}

function atlasTestTarget(input, productionReference, confirmation) {
  let settings;
  let production;
  try {
    settings = new MongoClient(input).options;
    production = new MongoClient(productionReference).options;
  } catch {
    throw new Error("Valid local TEST and PROD reference settings are required.");
  }
  const { srvHost, dbName } = settings;
  if (!srvHost || digest({ srvHost, dbName }) !== atlasTestEndpoint || dbName !== confirmation
      || production.srvHost === srvHost || production.dbName === dbName) {
    throw new Error("Atlas migration requires the pinned Gusto TEST target and exact database confirmation.");
  }
  return { uri: input, srvHost, dbName };
}

function atlasProdTarget(input, confirmation, expectedSetName) {
  let settings;
  try {
    settings = new MongoClient(input).options;
  } catch {
    throw new Error("Valid local PROD connection settings are required.");
  }
  const { srvHost, dbName } = settings;
  if (!srvHost || digest({ srvHost, dbName }) !== atlasProdEndpoint || dbName !== confirmation
      || !settings.credentials?.username || !/^[\w-]+$/.test(expectedSetName || "")) {
    throw new Error("Atlas migration requires the pinned Gusto PROD target and exact database and replica set confirmations.");
  }
  return { uri: input, srvHost, dbName, expectedSetName };
}

async function verifyAtlasTarget(client, { srvHost, dbName, expectedSetName }) {
  const endpoint = expectedSetName ? atlasProdEndpoint : atlasTestEndpoint;
  const options = client.options;
  if (digest({ srvHost, dbName }) !== endpoint || options.srvHost !== srvHost
      || options.dbName !== dbName || options.directConnection || options.tls !== true
      || options.tlsInsecure || options.tlsAllowInvalidCertificates || options.tlsAllowInvalidHostnames) {
    throw new Error("MongoDB client does not match the pinned Atlas target.");
  }
  const hello = await client.db(dbName).admin().command({ hello: 1 });
  const { setName } = hello;
  if (!hello.isWritablePrimary || !hello.hosts?.includes(hello.me) || hello.logicalSessionTimeoutMinutes == null
      || (expectedSetName ? setName !== expectedSetName : digest({ srvHost, dbName, setName }) !== atlasTestIdentity)) {
    throw new Error("MongoDB topology does not match the confirmed Atlas replica set.");
  }
  return { dbName, srvHost, setName };
}

async function verifyTarget(client, target) {
  if (target.srvHost) return verifyAtlasTarget(client, target);
  const options = client.options;
  if (!/^127\.0\.0\.1:[2-9]\d{4}$/.test(target.host) || target.replicaSet !== "gustoMenusMigration"
      || !/^gusto_menus_migration_[a-z0-9_]+$/.test(target.dbName)
      || options.srvHost || !options.directConnection || options.dbName !== target.dbName
      || options.replicaSet !== target.replicaSet || options.hosts.length !== 1
      || options.hosts[0].toString() !== target.host) {
    throw new Error("MongoDB client does not match the confirmed isolated target.");
  }
  const admin = client.db("admin");
  const hello = await admin.command({ hello: 1 });
  if (!hello.isWritablePrimary || hello.setName !== target.replicaSet || hello.me !== target.host
      || hello.hosts?.length !== 1 || hello.hosts[0] !== target.host
      || hello.passives?.length || hello.arbiters?.length) {
    throw new Error("MongoDB topology is not the confirmed single-node isolated replica set.");
  }
  const { config } = await admin.command({ replSetGetConfig: 1 });
  if (config.members.length !== 1 || config.members[0].host !== target.host || !config.settings?.replicaSetId) {
    throw new Error("Failed to verify the identity of the isolated replica set.");
  }
  return {
    dbName: target.dbName,
    host: target.host,
    replicaSet: target.replicaSet,
    replicaSetId: config.settings.replicaSetId,
  };
}

function orderBy(items, key) {
  return [...items].sort((a, b) => String(a[key]).localeCompare(String(b[key])));
}

function snapshotDependencies(snapshot) {
  return {
    restaurants: orderBy(snapshot.restaurants, "_id"),
    links: orderBy(snapshot.links, "articleId"),
  };
}

async function readDependencies(db, menus, session) {
  const options = { ...readOptions, session };
  const owners = menus.map((menu) => menu.restaurant_id).filter(Boolean);
  const restaurantCollection = db.collection("restaurants");
  const restaurants = await restaurantCollection.find({
    $or: [
      { _id: { $in: owners } },
      { "menus.0": { $exists: true } },
      { $and: [{ menus: { $exists: true, $ne: null } }, { menus: { $not: { $type: "array" } } }] },
    ],
  }, {
    ...options,
    projection: { _id: 1, name: 1, menus: 1, dish_categories: 1, ...Object.fromEntries(currencyFields.map((field) => [field, 1])) },
  }).sort({ _id: 1 }).toArray();
  const articles = await restaurantCollection.aggregate([
    { $match: { "takeAwayCatalog.sourceType": "menu" } },
    { $unwind: "$takeAwayCatalog" },
    { $match: { "takeAwayCatalog.sourceType": "menu" } },
    { $project: {
      _id: 0,
      restaurantId: "$_id",
      articleId: "$takeAwayCatalog._id",
      ...Object.fromEntries(articleFields.map((field) => [field, `$takeAwayCatalog.${field}`])),
      options: { $switch: {
        branches: [
          { case: { $isArray: "$takeAwayCatalog.options" }, then: { $map: {
            input: "$takeAwayCatalog.options",
            as: "option",
            in: { _id: "$$option._id", name: "$$option.name", price: "$$option.price" },
          } } },
          { case: { $eq: [{ $type: "$takeAwayCatalog.options" }, "null"] }, then: null },
          { case: { $eq: [{ $type: "$takeAwayCatalog.options" }, "missing"] }, then: "$$REMOVE" },
        ],
        default: { invalidType: { $type: "$takeAwayCatalog.options" } },
      } },
    } },
    { $sort: { articleId: 1 } },
  ], options).toArray();
  return snapshotDependencies({ restaurants, links: articles });
}

async function readSnapshot(db, session) {
  const menus = await db.collection("menus").find({}, { ...readOptions, session }).sort({ _id: 1 }).toArray();
  return { menus, ...await readDependencies(db, menus, session) };
}

async function readBackup(file) {
  const parsed = EJSON.parse(await fs.readFile(file, "utf8"), { relaxed: false });
  const { checksum, ...body } = parsed;
  if (checksum !== digest(body)) throw new Error("Backup checksum mismatch.");
  const version = Number(parsed.version);
  if (!((version === 1 && !Object.hasOwn(parsed, "removeOrphans"))
    || (version === 2 && Array.isArray(parsed.removeOrphans) && parsed.removeOrphans.length))) {
    throw new Error("Invalid backup version or orphan approvals.");
  }
  const removed = validateOrphanRemovals({ ...parsed.dependencies, menus: parsed.before }, parsed.removeOrphans || []);
  validateV2(parsed.after);
  const requiredIds = (docs) => orderBy(docs, "_id").map(({ _id, restaurant_id }) => [_id, restaurant_id]);
  const retained = parsed.before.filter(({ _id }) => !removed.has(String(_id)));
  if (!retained.length || !same(requiredIds(retained), requiredIds(parsed.after))
      || parsed.before.some((menu) => !["fixed", "custom"].includes(menu.type) || menu.schemaVersion !== undefined)) {
    throw new Error("Backup does not contain matching legacy and V2 documents.");
  }
  return parsed;
}

async function writeBackup(file, body) {
  const record = { ...body, checksum: digest(body) };
  const handle = await fs.open(file, "wx", 0o600);
  try {
    await handle.writeFile(EJSON.stringify(record, null, 2, { relaxed: false }) + "\n");
    await handle.sync();
  } finally {
    await handle.close();
  }
  const directory = await fs.open(dirname(file), "r");
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

function assertMaintenance(writersPaused, allowLiveWrites = false) {
  if (writersPaused === true && allowLiveWrites === true) {
    throw new Error("Paused writers and live writes are mutually exclusive.");
  }
  if (writersPaused !== true && allowLiveWrites !== true) {
    throw new Error("Pause writers or explicitly authorize live writes before changing menus.");
  }
}

function versionFilter(original) {
  return Object.fromEntries(["_id", "restaurant_id", "schemaVersion", "__v"].map((key) => [
    key, Object.hasOwn(original, key) ? original[key] : { $exists: false },
  ]));
}

async function replaceMenus(collection, expected, replacement, session) {
  const byId = new Map(replacement.map((menu) => [String(menu._id), menu]));
  for (const original of expected) {
    const updated = await collection.replaceOne(versionFilter(original), byId.get(String(original._id)), { session });
    if (updated.matchedCount !== 1) throw new Error(`Menu snapshot no longer matches for ${original._id}.`);
  }
}

function orphanDocuments(menus, removals = []) {
  const ids = new Set(removals.map(({ menuId }) => menuId));
  return menus.filter(({ _id }) => ids.has(String(_id)));
}

async function assertNoOrphanDependencies(db, orphans, session) {
  if (!orphans.length) return;
  const idValues = (ids) => ids.flatMap((id) => [id, new RegExp(`^${id}$`, "i")]);
  const ids = idValues(orphans.map(({ _id }) => _id));
  const owners = idValues(orphans.map(({ restaurant_id }) => restaurant_id));
  const options = { ...readOptions, session, projection: { _id: 1 } };
  const restaurant = await db.collection("restaurants").findOne({
    $or: [{ _id: { $in: owners } }, { menus: { $in: ids } }, { "takeAwayCatalog.sourceItemId": { $in: ids } }],
  }, options);
  const order = !restaurant && await db.collection("takeawayorders").findOne({
    deletedAt: null,
    status: { $nin: ["completed", "canceled", "rejected"] },
    "items.sourceItemId": { $in: ids },
  }, options);
  if (restaurant || order) throw new Error("An approved orphan has a live restaurant, attachment, catalogue or active order dependency.");
}

function assertDependencies(live, expected) {
  if (!same(snapshotDependencies(live), expected)) {
    throw new Error("Snapshot mismatch in restaurant attachments, card data or catalogue links. Export and review again.");
  }
}

async function assertUnchangedForCommit(db, menus, dependencies, orphans) {
  const live = await readSnapshot(db);
  assertDependencies(live, dependencies);
  if (!same(live.menus, menus)) throw new Error("Menu snapshot changed during migration. Transaction refused.");
  await assertNoOrphanDependencies(db, orphans);
}

async function applyMigration({ client, target, plan, approval, backupPath, writersPaused, allowLiveWrites }) {
  assertMaintenance(writersPaused, allowLiveWrites);
  verifyPlan(plan);
  if (approval !== digest(plan) || !plan.candidate.length) throw new Error("Explicit approval of the non-empty plan fingerprint is required.");
  const identity = await verifyTarget(client, target);
  const dependencies = snapshotDependencies(plan.snapshot);
  const before = orderBy(plan.snapshot.menus, "_id");
  const orphans = orphanDocuments(before, plan.removeOrphans);
  let backup;
  try {
    backup = await readBackup(backupPath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (backup && (!same(backup.identity, identity) || backup.planDigest !== approval
      || !same(backup.before, before) || !same(backup.dependencies, dependencies)
      || !same(backup.removeOrphans || [], plan.removeOrphans || [])
      || !same(backup.after.map((menu) => ({ ...menu, updated_at: plan.previewAt })),
        orderBy(plan.candidate, "_id").map((menu) => ({ ...menu, updated_at: plan.previewAt }))))) {
    throw new Error("Existing backup is for another target or plan.");
  }
  const db = client.db(target.dbName);
  let attempted = false;
  return client.withSession((session) => session.withTransaction(async () => {
    // Let the driver confirm a commit, but do not replay writes after a conflict in live mode.
    if (allowLiveWrites === true && attempted) throw new Error("Transaction conflict: migration stopped without retry.");
    attempted = true;
    await assertNoOrphanDependencies(db, orphans, session);
    const live = await readSnapshot(db, session);
    assertDependencies(live, dependencies);
    if (backup && same(live.menus, backup.after)) {
      return { status: "already-applied", menus: backup.after.length, backupChecksum: backup.checksum,
        ...(orphans.length && { removed: orphans.length }) };
    }
    if (!same(live.menus, before)) throw new Error("Menu snapshot differs from the original export. No replacement was made.");
    if (!backup) {
      const appliedAt = new Date();
      const after = orderBy(plan.candidate, "_id").map((menu) => ({ ...menu, updated_at: appliedAt }));
      await writeBackup(backupPath, {
        version: orphans.length ? 2 : 1, identity, planDigest: approval, before: live.menus, after,
        dependencies: snapshotDependencies(live),
        ...(orphans.length && { removeOrphans: plan.removeOrphans }),
      });
      backup = await readBackup(backupPath);
    }
    const menus = db.collection("menus");
    const removedIds = new Set(orphans.map(({ _id }) => String(_id)));
    for (const orphan of orphans) {
      if ((await menus.deleteOne(versionFilter(orphan), { session })).deletedCount !== 1) {
        throw new Error(`Orphan snapshot no longer matches for ${orphan._id}.`);
      }
    }
    await replaceMenus(menus, before.filter(({ _id }) => !removedIds.has(String(_id))), backup.after, session);
    // Outside the transaction so concurrent changes aren't hidden by its snapshot.
    await assertUnchangedForCommit(db, before, dependencies, orphans);
    return { status: "applied", menus: backup.after.length, backupChecksum: backup.checksum,
      ...(orphans.length && { removed: orphans.length }) };
  }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } }));
}

async function rollbackMigration({ client, target, backupPath, writersPaused, approval }) {
  assertMaintenance(writersPaused);
  const backup = await readBackup(backupPath);
  if (approval !== backup.checksum) throw new Error("Explicit approval of the rollback backup fingerprint is required.");
  const identity = await verifyTarget(client, target);
  if (!same(backup.identity, identity)) throw new Error("Backup does not belong to this isolated target.");
  const db = client.db(target.dbName);
  const orphans = orphanDocuments(backup.before, backup.removeOrphans);
  return client.withSession((session) => session.withTransaction(async () => {
    await assertNoOrphanDependencies(db, orphans, session);
    const live = await readSnapshot(db, session);
    assertDependencies(live, backup.dependencies);
    if (same(live.menus, backup.before)) return { status: "already-rolled-back", menus: backup.before.length };
    if (!same(live.menus, backup.after)) throw new Error("Menu snapshot contains changes since migration. Rollback refused.");
    const menus = db.collection("menus");
    await replaceMenus(menus, backup.after, backup.before, session);
    if (orphans.length) await menus.insertMany(orphans, { session });
    await assertUnchangedForCommit(db, backup.after, backup.dependencies, orphans);
    return { status: "rolled-back", menus: backup.before.length, ...(orphans.length && { restored: orphans.length }) };
  }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } }));
}

module.exports = { isolatedTarget, atlasTestTarget, atlasProdTarget, verifyTarget, readSnapshot, readBackup, applyMigration, rollbackMigration };
