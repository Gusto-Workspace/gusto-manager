const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const express = require("express");
const mongoose = require("mongoose");

test("finalisation publique des empreintes sur MongoDB", {
  skip: !process.env.GUSTO_COMMERCIAL_TEST_MONGO_URI && "Replica set local requis",
}, async (t) => {
  const { mongoUri, messages } = require("../commercial/isolated-environment.cjs");
  process.env.BREVO_API_KEY = "fixture-bank-hold-finalization";
  process.env.ENCRYPTION_SECRET = randomBytes(16).toString("hex");
  const accounts = new Map();
  const retrievals = [];
  const cancellations = [];
  require.cache[require.resolve("stripe")].exports = function Stripe(key) {
    const retrieve = (type) => async (id) => {
      const fixture = accounts.get(key)?.get(id);
      retrievals.push({ key, type, id });
      if (!fixture || fixture.type !== type) {
        throw Object.assign(new Error("Fixture introuvable chez Stripe"), { code: "resource_missing" });
      }
      await fixture.beforeRetrieve?.();
      return fixture.intent;
    };
    return {
      paymentIntents: {
        retrieve: retrieve("payment"),
        cancel: async (id) => cancellations.push(id),
      },
      setupIntents: { retrieve: retrieve("setup") },
    };
  };

  const dbName = "gusto_commercial_finalize_" + new mongoose.Types.ObjectId();
  await mongoose.connect(mongoUri, { dbName, serverSelectionTimeoutMS: 5000 });
  let server, verified = false;
  t.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    try {
      if (verified) await mongoose.connection.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  assert.equal(hello.me, new URL(mongoUri).host);
  assert.equal(hello.setName, "gustoCommercialRecette");
  assert.equal(mongoose.connection.db.databaseName, dbName);
  verified = true;

  require("../../models/menu.model");
  const Restaurant = require("../../models/restaurant.model");
  const Reservation = require("../../models/reservation.model");
  const Notification = require("../../models/notification.model");
  const { encryptApiKey } = require("../../services/shared/encryption.service");
  const app = express();
  app.use(express.json(), require("../../routes/reservations.routes"));
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const restaurants = {};
  for (const [label, autoAccept] of [["manual", false], ["auto", true]]) {
    const key = `fixture-${label}`;
    const _id = new mongoose.Types.ObjectId();
    await Restaurant.collection.insertOne({
      _id, name: `Restaurant ${label}`, website: "https://restaurant.example",
      reservationsSettings: { auto_accept: autoAccept },
      stripeSecretKey: encryptApiKey(key),
    });
    restaurants[label] = _id;
    accounts.set(key, new Map());
  }

  async function fixture(type, label) {
    const _id = new mongoose.Types.ObjectId();
    const restaurantId = restaurants[label];
    const intent = {
      id: type === "payment" ? `pi_${_id}` : `seti_${_id}`,
      customer: `cus_${_id}`,
      payment_method: `pm_${_id}`,
      status: type === "payment" ? "requires_capture" : "succeeded",
      metadata: { restaurantId: String(restaurantId), reservationId: String(_id) },
      ...(type === "payment" && {
        amount: 2000, amount_capturable: 2000, amount_received: 0,
        currency: "eur", capture_method: "manual",
      }),
    };
    const remote = { intent, type };
    const key = `fixture-${label}`;
    accounts.get(key).set(intent.id, remote);
    await Reservation.create({
      _id, restaurant_id: restaurantId, status: "AwaitingBankHold",
      customerFirstName: "Client", customerLastName: "Test", customerEmail: `${_id}@example.invalid`,
      numberOfGuests: 2, reservationTime: "19:00", reservationDate: new Date(Date.now() + 10 * 86400000),
      bankHold: {
        enabled: true, flow: type === "payment" ? "immediate" : "scheduled",
        status: type === "payment" ? "authorization_pending" : "setup_pending",
        [type === "payment" ? "paymentIntentId" : "setupIntentId"]: intent.id,
        stripeCustomerId: intent.customer, amountTotal: 20, currency: "eur",
        expiresAt: new Date(Date.now() + 60000),
      },
    });
    return {
      _id, remote, key, intent,
      snapshot: () => Reservation.collection.findOne({ _id }),
      notifications: () => Notification.countDocuments({ "data.reservationId": String(_id) }),
    };
  }

  async function finish(fixture, override = {}) {
    const response = await fetch(`${baseUrl}/reservations/${fixture._id}/bank-hold/finalize-public`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ intentId: fixture.intent.id, intentType: fixture.remote.type, ...override }),
      signal: AbortSignal.timeout(6000),
    });
    return { status: response.status, body: await response.json() };
  }

  for (const [type, label, expectedStatus, holdStatus] of [
    ["payment", "auto", "Confirmed", "authorized"],
    ["setup", "manual", "Pending", "card_saved"],
  ]) {
    await t.test(`${type} : validation puis rejeu en lecture seule`, async () => {
      const sample = await fixture(type, label);
      if (type === "setup") delete sample.intent.metadata;
      const first = await finish(sample);
      assert.equal(first.status, 200, first.body.message);
      assert.equal(first.body.reservation.status, expectedStatus);
      assert.equal(first.body.reservation.bankHold.status, holdStatus);
      await Reservation.updateOne({ _id: sample._id }, {
        $set: { "bankHold.expiresAt": new Date(Date.now() - 60000) },
      });
      const before = await sample.snapshot();
      const emailCount = messages.length;
      const notificationCount = await sample.notifications();
      assert.equal(notificationCount, 1);
      const replay = await finish(sample);
      assert.equal(replay.status, 200, replay.body.message);
      assert.equal(replay.body.reservation._id, first.body.reservation._id);
      assert.equal(replay.body.restaurant._id, first.body.restaurant._id);
      assert.equal(replay.body.reservation.bankHold.status, holdStatus);
      assert.equal(replay.body.reservation.customerEmail, undefined);
      assert.equal(replay.body.reservation.customerFirstName, undefined);
      assert.deepEqual(await sample.snapshot(), before);
      assert.equal(await sample.notifications(), notificationCount);
      assert.equal(messages.length, emailCount);
      assert.equal(cancellations.length, 0);
      assert.deepEqual(retrievals.at(-1), { key: sample.key, type, id: sample.intent.id });
    });
  }

  await t.test("deux finalisations simultanées, une seule notification et un seul email", async () => {
    const sample = await fixture("payment", "manual");
    let unblock;
    const bothArrived = new Promise((resolve) => { unblock = resolve; });
    let arrivals = 0;
    sample.remote.beforeRetrieve = async () => {
      if (++arrivals === 2) unblock();
      await bothArrived;
    };
    const emailCount = messages.length;
    const results = await Promise.all([finish(sample), finish(sample)]);
    assert.deepEqual(results.map(({ status }) => status), [200, 200]);
    assert.ok(results.every(({ body }) => body.reservation.status === "Pending"));
    assert.equal(await sample.notifications(), 1);
    assert.equal(messages.length, emailCount + 1);
    assert.equal(cancellations.length, 0);
  });

  await t.test("les opérations et états Stripe incompatibles restent des erreurs", async () => {
    const sample = await fixture("payment", "auto");
    const other = await fixture("payment", "manual");
    const reject = async (target, override) => assert.equal((await finish(target, override)).status, 409);
    assert.equal((await finish(sample)).status, 200);
    const before = await sample.snapshot();
    const original = structuredClone(sample.intent);
    await reject(sample, { intentId: other.intent.id });
    await reject(other, { intentId: sample.intent.id });
    await reject(sample, { intentType: "setup" });
    for (const patch of [
      { status: "canceled" }, { status: "requires_action" }, { amount_capturable: 1500 },
      { currency: "usd" }, { customer: other.intent.customer }, { payment_method: other.intent.payment_method },
      { metadata: { ...original.metadata, restaurantId: String(restaurants.manual) } },
      { metadata: { ...original.metadata, reservationId: String(other._id) } },
    ]) {
      sample.remote.intent = { ...original, ...patch };
      await reject(sample);
    }
    accounts.get(sample.key).delete(sample.intent.id);
    await reject(sample);
    assert.deepEqual(await sample.snapshot(), before);
    assert.equal(await sample.notifications(), 1);

    other.intent.status = "requires_action";
    await reject(other);
    assert.equal((await other.snapshot()).status, "AwaitingBankHold");
    assert.equal(await other.notifications(), 0);
    assert.equal(cancellations.length, 0);
  });

  await t.test("rejeu d’une capture partielle et refus d’une empreinte libérée", async () => {
    const sample = await fixture("payment", "auto");
    assert.equal((await finish(sample)).status, 200);
    Object.assign(sample.intent, { status: "succeeded", amount_capturable: 0, amount_received: 750 });
    await Reservation.updateOne({ _id: sample._id }, {
      $set: { "bankHold.status": "captured", "bankHold.capturedAmountCents": 750, "bankHold.captureMode": "partial" },
    });
    const before = await sample.snapshot();
    assert.equal((await finish(sample)).status, 200);
    assert.deepEqual(await sample.snapshot(), before);
    sample.intent.amount_received = 800;
    assert.equal((await finish(sample)).status, 409);
    await Reservation.updateOne({ _id: sample._id }, { $set: { "bankHold.status": "released" } });
    assert.equal((await finish(sample)).status, 409);
  });

  await t.test("finalisation malgré un verrou de journée occupé plus de quatre secondes", async () => {
    const sample = await fixture("payment", "auto");
    const reservation = await sample.snapshot();
    const day = new Date(reservation.reservationDate.toISOString().slice(0, 10));
    const Lock = require("../../models/reservation-day-lock.model");
    sample.remote.beforeRetrieve = () => Lock.updateOne(
      { restaurant_id: reservation.restaurant_id, reservationDate: day },
      { $set: { owner: "other", lockedUntil: new Date(Date.now() + 4800) } },
      { upsert: true },
    );
    assert.equal((await finish(sample)).status, 200);
    assert.equal((await sample.snapshot()).status, "Confirmed");
    assert.equal(await sample.notifications(), 1);
  });

  await t.test("expiration pendant la lecture Stripe sans reprise des couverts", async () => {
    const sample = await fixture("setup", "manual");
    sample.remote.beforeRetrieve = () => Reservation.updateOne(
      { _id: sample._id },
      { $set: { "bankHold.expiresAt": new Date(Date.now() - 1000) } },
    );
    assert.equal((await finish(sample)).status, 409);
    assert.equal((await sample.snapshot()).status, "AwaitingBankHold");
    assert.equal(await sample.notifications(), 0);
  });

  await t.test("une erreur Stripe temporaire et un délai expiré ne valident pas la réservation", async () => {
    const sample = await fixture("setup", "manual");
    const before = await sample.snapshot();
    sample.remote.beforeRetrieve = () => { throw new Error("Stripe indisponible (fixture)"); };
    assert.equal((await finish(sample)).status, 500);
    assert.deepEqual(await sample.snapshot(), before);
    await Reservation.updateOne({ _id: sample._id }, {
      $set: { "bankHold.expiresAt": new Date(Date.now() - 60000) },
    });
    const retrievalCount = retrievals.length;
    assert.equal((await finish(sample)).status, 409);
    assert.equal(retrievals.length, retrievalCount);
    assert.equal((await sample.snapshot()).status, "AwaitingBankHold");
    assert.equal(await sample.notifications(), 0);
  });

  await t.test("un rejeu Stripe en cours ne confirme pas une réservation annulée entre-temps", async () => {
    const sample = await fixture("setup", "manual");
    assert.equal((await finish(sample)).status, 200);
    // Stripe peut garder le SetupIntent réussi après l’annulation de la réservation.
    sample.remote.beforeRetrieve = () => Reservation.updateOne(
      { _id: sample._id },
      { $set: { status: "Canceled" } },
    );
    assert.equal((await finish(sample)).status, 409);
    assert.equal((await sample.snapshot()).status, "Canceled");
    assert.equal(await sample.notifications(), 1);
  });

  await t.test("une première validation interrompue par une annulation libère l’autorisation", async () => {
    const sample = await fixture("payment", "manual");
    sample.remote.beforeRetrieve = () => Reservation.updateOne(
      { _id: sample._id },
      { $set: { status: "Canceled" } },
    );
    assert.equal((await finish(sample)).status, 409);
    assert.equal((await sample.snapshot()).status, "Canceled");
    assert.deepEqual(cancellations, [sample.intent.id]);
    assert.equal(await sample.notifications(), 0);
  });
});
