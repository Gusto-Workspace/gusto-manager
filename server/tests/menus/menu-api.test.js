const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { readFile } = require("node:fs/promises");
const express = require("express");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const { MongoClient, BSON } = require("mongodb");
const { isolatedTarget, verifyTarget } = require("../../scripts/menus/migration-store");
process.env.JWT_SECRET = "isolated-menu-fixture";
process.env.STRIPE_API_SECRET_KEY = "sk_test_fixture_menus";
require("web-push").setVapidDetails = () => {};
require("web-push").sendNotification = async () => ({ statusCode: 201 });

const uri = process.env.GUSTO_MENUS_MIGRATION_TEST_URI;
const dbName = process.env.GUSTO_MENUS_MIGRATION_TEST_DB;
const id = () => new mongoose.Types.ObjectId().toString();

test("the menu router exports an Express router", () => {
  assert.equal(typeof require("../../routes/menus.routes"), "function");
});

test("menus · real HTTP and MongoDB", { skip: !uri || !dbName }, async (t) => {
  const target = isolatedTarget(uri, dbName);
  const client = new MongoClient(target.uri);
  await client.connect();
  await verifyTarget(client, target);
  assert.deepEqual(await client.db(dbName).listCollections().toArray(), []);
  await client.close();
  await mongoose.connect(target.uri, { autoIndex: false, autoCreate: false });
  t.after(() => mongoose.disconnect());
  const app = express();
  app.use(express.json(), require("../../routes/menus.routes"), require("../../routes/take-away.routes"),
    require("../../routes/restaurants.routes"));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); });
  const db = mongoose.connection.db;
  const bson = (value) => new mongoose.Types.ObjectId(value);
  const repo = (name) => db.collection(name);
  const owner = id(), outsider = id(), employee = id(), unprivileged = id(), inactive = id();
  const restaurant = id(), other = id();
  const ownerToken = jwt.sign({ id: owner, role: "owner", sessionVersion: 0 }, process.env.JWT_SECRET);
  const token = (id, role = "employee", sessionVersion = 0) => jwt.sign({ id, role, sessionVersion }, process.env.JWT_SECRET);
  await repo("owners").insertMany([owner, outsider].map((x) => ({ _id: bson(x), sessionVersion: 0 })));
  await repo("employees").insertMany([
    { _id: bson(employee), restaurantProfiles: [{ restaurant: bson(restaurant), options: { menus: true, take_away: true } }] },
    { _id: bson(unprivileged), restaurantProfiles: [{ restaurant: bson(restaurant), options: { take_away: true } }] },
    { _id: bson(inactive), sessionVersion: 1, restaurantProfiles: [{ restaurant: bson(restaurant), options: { menus: true } }] },
  ]);
  await repo("restaurants").insertMany([
    { _id: bson(restaurant), owner_id: bson(owner), employees: [employee, unprivileged, inactive].map(bson), menus: [],
      name: "Resto fictif", phone: "0100000000", email: "fixture@example.test",
      address: { line1: "1 rue fictive", zipCode: "75000", city: "Paris" },
      options: { menus: true, take_away: true }, takeAwayCatalog: [] },
    { _id: bson(other), owner_id: bson(outsider), menus: [], options: { menus: true } },
  ]);
  const path = `/restaurants/${restaurant}/menus`;
  const publicPath = `/public/restaurants/${restaurant}/menus`;
  const catalogue = `/restaurants/${restaurant}/take-away/catalog`;
  async function request(url, method = "GET", data, auth = ownerToken, key, language) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`, {
      method,
      headers: { "content-type": "application/json", ...(auth && { authorization: `Bearer ${auth}` }), ...(key && { "Idempotency-Key": key }), ...(language && { "Accept-Language": language }) },
      ...(data !== undefined && { body: JSON.stringify(data) }),
    });
    return {
      status: response.status,
      body: response.headers.get("content-type")?.includes("application/json") ? await response.json() : null,
    };
  }
  const category = id(), empty = id(), first = id(), second = id(), third = id();
  const draft = { name: "Notre formule du midi", description: "Première\n\nSeconde ",
    categories: [
      { _id: category, name: "Plat", dishes: [
        { _id: first, name: "A", separatorAfter: "or" }, { _id: second, name: "B", separatorAfter: "and", supplementMinor: 300 },
        { _id: third, name: "C" },
      ] },
      { _id: empty, name: "Dessert", dishes: [] },
    ],
    pricing: { kind: "formulas", formulas: [990, 1250, 1250, 1510].map((amountMinor, index) => ({
      _id: id(), amountMinor, categoryIds: index === 3 ? [category, empty] : [category],
      ...(index !== 0 && { nameOverride: "Formule" }), ...(index === 0 && { description: "Ligne\nDeux" }),
    })) },
  };
  let menu, copy, free, zero;
  await t.test("permission, session, tenant and removed routes", async () => {
    assert.equal((await request(path, "GET", undefined, null)).body.error.code, "AUTH_REQUIRED");
    assert.equal((await request(path, "GET", undefined, token(employee))).status, 200);
    assert.equal((await request(path, "GET", undefined, token(unprivileged))).body.error.code, "ACCESS_DENIED");
    assert.equal((await request(path, "GET", undefined, token(inactive))).status, 403);
    assert.equal((await request(path, "GET", undefined, token(outsider, "owner"))).status, 403);
    await repo("restaurants").updateOne({ _id: bson(restaurant) }, { $set: { "options.menus": false } });
    assert.equal((await request(path)).status, 403);
    await repo("restaurants").updateOne({ _id: bson(restaurant) }, { $set: { "options.menus": true } });
    assert.equal((await request(`${path}-v2`)).status, 404);
    assert.equal((await request(`/restaurants/${restaurant}/add-menus`, "POST", draft)).status, 404);
    assert.equal((await request(publicPath, "GET", undefined, null)).body.menus.length, 0);
  });
  await t.test("creation, validation, exact texts and concurrent idempotent retry", async () => {
    for (const invalid of [{ ...draft, restaurant_id: other }, { ...draft, pricing: { kind: "single", amountMinor: -1 } },
      { ...draft, pricing: { kind: "formulas", formulas: [{ amountMinor: 2, categoryIds: [id()] }] } },
      { ...draft, categories: [{ name: "Invalid", dishes: [{ name: "A", separatorAfter: "and" }] }] }]) {
      assert.equal((await request(path, "POST", invalid, ownerToken, id())).status, 422);
    }
    const attempts = await Promise.all([1, 2].map(() => request(path, "POST", draft, ownerToken, "menu-key")));
    assert.deepEqual(attempts.map(({ status }) => status).sort(), [200, 201],
      JSON.stringify(attempts.map(({ body }) => body.error ?? body.menu?.id)));
    menu = attempts[0].body.menu;
    assert.equal(attempts[1].body.menu.id, menu.id);
    assert.equal(menu.description, draft.description);
    assert.equal(menu.visible, false);
    assert.equal((await request(path, "POST", { ...draft, name: "Différent" }, ownerToken, "menu-key")).status, 409);
    assert.equal((await request(`/menus/${menu.id}`, "GET", undefined, null)).status, 404);
    assert.equal((await request(`/restaurants/${other}/menus/${menu.id}`, "GET", undefined, token(outsider, "owner"))).status, 404);
    assert.equal((await request(`${path}/${menu.id}/update`, "PUT", draft)).status, 404);
    const Menu = require("../../models/menu.model");
    assert.equal(Menu.modelName, "Menu");
    assert.deepEqual((await db.listCollections({}, { nameOnly: true }).toArray())
      .map(({ name }) => name).filter((name) => name.startsWith("menus")), ["menus"]);
    const listing = await request(path);
    assert.deepEqual(listing.body.menus, [menu]);
    assert.deepEqual((await request(`${path}/${menu.id}`)).body.menu, menu);
  });
  await t.test("public contract, prices absent/zero, no-op update and concurrent conflicts", async () => {
    free = (await request(path, "POST", { name: "Libre", visible: true, pricing: { kind: "single" } }, ownerToken, "free-key")).body.menu;
    zero = (await request(path, "POST", { name: "Zéro", visible: true, pricing: { kind: "single", amountMinor: 0 } }, ownerToken, "zero-key")).body.menu;
    assert.equal((await request(`${path}/${menu.id}`, "PUT", { baseRevision: menu.revision, menu: draft })).body.menu.revision, menu.revision);
    const revisions = await Promise.all([true, true].map((visible) =>
      request(`${path}/${menu.id}/visibility`, "PATCH", { baseRevision: menu.revision, visible })));
    assert.deepEqual(revisions.map(({ status }) => status).sort(), [200, 409]);
    const data = (await request(publicPath, "GET", undefined, null)).body;
    assert.deepEqual(data.menus.map(({ id }) => id), [menu.id, free.id, zero.id]);
    assert.equal(data.amountUnit, "cent");
    assert.equal(data.contractVersion, 2);
    assert.equal(data.menus[0].revision, undefined);
    assert.equal(data.menus[0].categories[0].dishes[1].supplementMinor, 300);
    assert.equal(data.menus[0].pricing.formulas[0].displayName, "Plat");
    assert.equal(data.menus[0].pricing.formulas[1].displayName, "Formule");
    assert.equal(data.menus[1].pricing.amountMinor, undefined);
    assert.equal(data.menus[2].pricing.amountMinor, 0);
    const updated = await request(`${path}/${menu.id}`, "PUT", {
      baseRevision: menu.revision + 1, menu: { ...draft, name: "Titre modifié" },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.menu.created_at, menu.created_at);
    assert.equal(updated.body.menu.categories[0].dishes[0]._id, first);
    assert.equal(updated.body.menu.revision, menu.revision + 2);
    assert.deepEqual((await request(`/owner/restaurants/${restaurant}`)).body.restaurant.menus, [menu.id, free.id, zero.id]);
    assert.equal((await request(`/restaurants/${restaurant}`, "GET", undefined, null)).body.restaurant.menus, undefined);
  });
  await t.test("duplicate, exact order, real transaction rollback and scoped deletion", async () => {
    menu = (await request(`${path}/${menu.id}`)).body.menu;
    const duplicate = () => request(`${path}/${menu.id}/duplicate`, "POST", { sourceRevision: menu.revision }, ownerToken, "dup-key");
    copy = (await duplicate()).body.menu;
    assert.equal(copy.name, `${menu.name} — copie`);
    assert.equal((await duplicate()).body.menu.id, copy.id);
    assert.equal((await repo("menus").findOne({ _id: bson(copy.id) })).visible, false);
    assert.notEqual(copy.categories[0]._id, menu.categories[0]._id);
    assert.notEqual(copy.categories[0].dishes[0]._id, first);
    assert.equal(copy.pricing.formulas[0].categoryIds[0], copy.categories[0]._id);
    const { orderRevision } = (await request(path)).body;
    for (const orderedMenuIds of [[menu.id], [menu.id, free.id, zero.id, zero.id], [menu.id, free.id, zero.id, id()]]) {
      assert.equal((await request(`${path}/order`, "PUT", { orderedMenuIds, baseOrderRevision: orderRevision })).status, 422);
    }
    const orderedMenuIds = [copy.id, zero.id, menu.id, free.id];
    assert.equal((await request(`${path}/order`, "PUT", { orderedMenuIds, baseOrderRevision: orderRevision })).status, 200);
    assert.equal((await request(`${path}/order`, "PUT", { orderedMenuIds, baseOrderRevision: orderRevision })).status, 409);
    assert.deepEqual((await request(path)).body.menus.map(({ id }) => id), orderedMenuIds);
    const count = await repo("menus").countDocuments();
    await db.command({ collMod: "restaurants", validator: { menuOrderRevision: { $lte: orderRevision + 1 } } });
    try {
      assert.equal((await request(path, "POST", { ...draft, name: "Transaction refusée" }, ownerToken, "rejected-key")).body.error.code, "TRANSACTION_FAILED");
      assert.equal(await repo("menus").countDocuments(), count);
    } finally { await db.command({ collMod: "restaurants", validator: {} }); }
    assert.equal((await request(publicPath)).body.menus.some((row) => row.id === copy.id), false);
  });
  await t.test("private lists exclude invalid references and protect the menu order", async () => {
    const legacy = bson(id()), dangling = bson(id());
    await repo("menus").insertOne({ _id: legacy, restaurant_id: bson(restaurant), name: "Ancien" });
    await repo("restaurants").updateOne({ _id: bson(restaurant) }, { $push: { menus: { $each: [legacy, dangling, bson(copy.id)] } } });
    const listing = (await request(path)).body;
    const menus = listing.menus.filter((row, i, rows) => rows.findIndex(({ id }) => id === row.id) === i);
    assert.equal(listing.canReorder, false);
    assert.equal(menus.length, 4);
    assert.equal(menus.filter(({ visible }) => visible).length, 3);
    assert.ok(!menus.some(({ id }) => id === String(legacy) || id === String(dangling)));
    assert.equal((await request(`${catalogue}/import`, "POST", {
      sourceType: "menu", sourceItemId: String(legacy),
    })).status, 404);
    await repo("restaurants").updateOne({ _id: bson(restaurant) }, { $set: { menus: menus.map(({ id }) => bson(id)) } });
    await repo("menus").deleteOne({ _id: legacy });
  });
  await t.test("copy names follow the request language", async () => {
    const duplicatePath = `${path}/${menu.id}/duplicate`;
    const english = await request(duplicatePath, "POST", { sourceRevision: menu.revision }, ownerToken, "dup-en", "en-GB");
    assert.equal(english.body.menu.name, `${menu.name} — copy`);
    const replay = await request(duplicatePath, "POST", { sourceRevision: menu.revision }, ownerToken, "dup-en", "fr");
    assert.equal(replay.body.menu.id, english.body.menu.id);
    assert.equal(replay.body.menu.name, english.body.menu.name);
    assert.equal((await request(`${path}/${menu.id}`)).body.menu.name, menu.name);
    const unnamed = (await request(path, "POST", { description: "Sans nom", pricing: { kind: "single" } }, ownerToken, "unnamed")).body.menu;
    const unnamedCopy = (await request(`${path}/${unnamed.id}/duplicate`, "POST", { sourceRevision: unnamed.revision }, ownerToken, "dup-unnamed", "en")).body.menu;
    assert.equal(unnamedCopy.name, undefined);
    for (const extra of [unnamedCopy, unnamed, english.body.menu]) {
      assert.equal((await request(`${path}/${extra.id}`, "DELETE", { baseRevision: extra.revision })).status, 200);
    }
  });
  await t.test("take-away scoped imports keep order, identities and existing data", async () => {
    const orders = repo("takeawayorders");
    const orderId = new mongoose.Types.ObjectId();
    await orders.insertOne({ _id: orderId, restaurant: bson(restaurant), items: [{ label: "Historique" }] });
    const order = await orders.findOne({ _id: orderId });
    const original = { _id: bson(id()), sourceType: "menu", sourceItemId: bson(copy.id), name: "Copie importée", price: 18, active: true, visible: true };
    await repo("restaurants").updateOne({ _id: bson(restaurant) }, { $push: { takeAwayCatalog: original } });
    const auth = token(unprivileged);
    const available = (await request(`${catalogue}/importable`, "GET", undefined, auth)).body.items;
    const source = available.find((item) => item.sourceItemId === menu.id);
    assert.deepEqual(source.options.map(({ price }) => price), [9.9, 12.5, 12.5, 15.1]);
    assert.equal(source.ignoresDishSupplements, true);
    const importMenu = (id, overrides) => request(`${catalogue}/import`, "POST", { sourceType: "menu", sourceItemId: id, overrides }, auth);
    for (const unsellable of [free, zero]) {
      assert.equal((await importMenu(unsellable.id)).status, 422);
    }
    const inactiveItem = (await importMenu(zero.id, { active: false })).body.item;
    assert.equal(inactiveItem.active, false);
    assert.equal((await request(`${catalogue}/${inactiveItem._id}`, "PATCH", { active: true }, auth)).status, 422);
    assert.equal((await request(`${catalogue}/${inactiveItem._id}`, "PATCH", { active: true, price: 4.5 }, auth)).body.item.price, 4.5);
    const single = await importMenu(free.id, { price: 8.95 });
    assert.equal(single.body.item.price, 8.95);
    assert.ok(single.body.restaurant.menus.includes(free.id));
    const item = (await importMenu(menu.id)).body.item;
    assert.equal(item.sourceItemId, menu.id);
    assert.deepEqual(item.options.map(({ price }) => price), [9.9, 12.5, 12.5, 15.1]);
    assert.equal(new Set(item.options.map(({ _id }) => _id)).size, 4);
    assert.equal(item.options[1].name, item.options[2].name);
    const invalid = await importMenu(menu.id, { options: [null, null, null, null] });
    assert.equal(invalid.status, 422);
    assert.equal(invalid.body.error.code, "INVALID_MENU_SALE_PRICE");
    const patched = await request(`${catalogue}/${item._id}`, "PATCH", { name: "Nom de l’article" }, auth);
    assert.deepEqual(patched.body.item.options.map(({ _id }) => _id), item.options.map(({ _id }) => _id));
    await db.command({ collMod: "restaurants", validator: {
      takeAwayCatalog: { $not: { $elemMatch: { sourceItemId: bson(copy.id), sourceDeleted: true } } },
    } });
    try {
      assert.equal((await request(`${path}/${copy.id}`, "DELETE", { baseRevision: copy.revision })).status, 503);
      assert.ok(await repo("menus").findOne({ _id: bson(copy.id) }));
    } finally { await db.command({ collMod: "restaurants", validator: {} }); }
    assert.equal((await request(`${path}/${copy.id}`, "DELETE", { baseRevision: copy.revision })).status, 200);
    const latest = await repo("restaurants").findOne({ _id: bson(restaurant) });
    assert.equal(latest.takeAwayCatalog.find(({ _id }) => _id.equals(original._id)).sourceDeleted, true);
    assert.equal(latest.takeAwayCatalog.find(({ _id }) => _id.equals(bson(item._id))).active, true);
    assert.deepEqual(await orders.findOne({ _id: orderId }), order);
  });

  if (process.env.GUSTO_MENUS_TEST_V2_REFERENCE) {
    await t.test("supplied four-formula candidate imported after remapping identities", async () => {
      const source = BSON.EJSON.parse(await readFile(process.env.GUSTO_MENUS_TEST_V2_REFERENCE, "utf8"));
      const original = source.find(({ name }) => name === "Notre formule du midi");
      assert.ok(original);
      const sourceId = bson(id());
      const categories = new Map(original.categories.map((row) => [String(row._id), bson(id())]));
      await repo("menus").insertOne({
        ...original,
        _id: sourceId,
        restaurant_id: bson(restaurant),
        categories: original.categories.map((row) => ({ ...row, _id: categories.get(String(row._id)) })),
        pricing: { kind: "formulas", formulas: original.pricing.formulas.map((formula) => ({
          ...formula, _id: bson(id()), categoryIds: formula.categoryIds.map((ref) => categories.get(String(ref))),
        })) },
      });
      await repo("restaurants").updateOne({ _id: bson(restaurant) }, { $push: { menus: sourceId }, $inc: { menuOrderRevision: 1 } });
      const result = await request(`${catalogue}/import`, "POST", { sourceType: "menu", sourceItemId: String(sourceId) }, token(unprivileged));
      assert.equal(result.status, 201);
      assert.equal(result.body.item.sourceItemId, String(sourceId));
      assert.deepEqual(result.body.item.options.map(({ name, price }) => [name, price]), original.pricing.formulas.map((formula) => [
        formula.nameOverride || formula.categoryIds.map((ref) => original.categories.find(({ _id }) => _id.equals(ref)).name).join(" + "),
        formula.amountMinor / 100,
      ]));
    });
  }
});
