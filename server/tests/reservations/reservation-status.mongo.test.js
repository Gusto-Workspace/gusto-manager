const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const mongoose = require("mongoose");
const express = require("express");
const jwt = require("jsonwebtoken");

test("PUT reservation status avec Mongoose et MongoDB", {
  skip: !process.env.GUSTO_COMMERCIAL_TEST_MONGO_URI && "Replica set local requis",
}, async (t) => {
  const { mongoUri } = require("../commercial/isolated-environment.cjs");
  const dbName = "gusto_commercial_status_" + new mongoose.Types.ObjectId();
  await mongoose.connect(mongoUri, { dbName, serverSelectionTimeoutMS: 5000 });
  const { db } = mongoose.connection;
  let server, verified = false;
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    try {
      if (verified) await db.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });
  const hello = await db.admin().command({ hello: 1 });
  assert.equal(hello.me, new URL(mongoUri).host);
  assert.equal(hello.setName, "gustoCommercialRecette");
  assert.equal(db.databaseName, dbName);
  verified = true;

  require("../../models/menu.model");
  const Restaurant = require("../../models/restaurant.model");
  const Owner = require("../../models/owner.model");
  const Reservation = require("../../models/reservation.model");
  const owner = new mongoose.Types.ObjectId();
  const id = new mongoose.Types.ObjectId();
  await Owner.collection.insertOne({ _id: owner, restaurants: [id] });
  await Restaurant.collection.insertOne({
    _id: id, owner_id: owner, name: "Test", options: { reservations: true },
    opening_hours: ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"]
      .map(day => ({ day, hours: [{ open: "19:00", close: "22:00" }] })),
    reservationsSettings: { same_hours_as_restaurant: true, interval: 30, manage_disponibilities: false },
  });
  const token = jwt.sign({ role: "owner", id: String(owner), restaurantId: String(id) }, process.env.JWT_SECRET);
  const app = express();
  app.use(express.json(), require("../../routes/reservations.routes"));
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/restaurants/${id}/reservations`;
  const fixture = {
    restaurant_id: id, customerFirstName: "Test", customerLastName: "Fictif", numberOfGuests: 2,
    reservationDate: new Date(new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10)),
    reservationTime: "20:00",
  };
  const authorized = {
    enabled: true, flow: "immediate", status: "authorized", amountTotal: 20,
    paymentIntentId: "pi_fixture", authorizedAt: new Date(),
  };
  const update = (record, status) => fetch(`${base}/${record._id}/status`, {
    method: "PUT",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });

  for (const [from, to, bankHold] of [
    ["Pending", "Confirmed"], ["Pending", "Confirmed", authorized],
    ["Confirmed", "Finished"], ["Canceled", "Confirmed"],
    ["Pending", "Rejected"], ["Confirmed", "Canceled"],
  ]) {
    await t.test(`${from} → ${to}${bankHold ? " avec empreinte" : ""}`, async () => {
      const record = await Reservation.create({ ...fixture, status: from, bankHold });
      const response = await update(record, to);
      assert.equal(response.status, 200);
      const stored = await Reservation.findById(record._id);
      assert.equal(stored.status, to);
      if (bankHold) assert.deepEqual(stored.bankHold.toObject(), record.bankHold.toObject());
    });
  }

  for (const lock of [{ manualOperation: "capture" }, { moveReleaseTarget: "2027-01-01" }, { processingLockedAt: new Date() }]) {
    await t.test(`verrou ${Object.keys(lock)[0]}`, async () => {
      const record = await Reservation.create({ ...fixture, status: "Pending", bankHold: { ...authorized, ...lock } });
      const response = await update(record, "Confirmed");
      assert.equal(response.status, 409);
      assert.equal((await response.json()).code, "BANK_HOLD_CONFLICT");
      const stored = await Reservation.findById(record._id);
      assert.equal(stored.status, "Pending");
      assert.deepEqual(stored.bankHold.toObject(), record.bankHold.toObject());
    });
  }

  for (const [label, change, options] of [
    ["modification concurrente", { commentary: "Concurrent" }],
    ["verrou pris sans changer updatedAt", { "bankHold.manualOperation": "capture" }, { timestamps: false }],
  ]) {
    await t.test(label, async (t) => {
      const record = await Reservation.create({ ...fixture, status: "Pending", bankHold: authorized });
      const save = Reservation.prototype.save;
      // Intercaler une autre écriture MongoDB juste avant le vrai save Mongoose.
      t.mock.method(Reservation.prototype, "save", async function (...args) {
        await Reservation.updateOne({ _id: record._id }, { $set: change }, options);
        return save.apply(this, args);
      }, { times: 1 });
      const response = await update(record, "Confirmed");
      assert.equal(response.status, 409);
      assert.equal((await response.json()).code, "RESERVATION_CHANGED");
      assert.ok(await Reservation.exists({ _id: record._id, status: "Pending", ...change }));
    });
  }

  await t.test("une erreur de validation ne devient pas un conflit", async (t) => {
    const record = await Reservation.create({ ...fixture, status: "Pending" });
    await Reservation.collection.updateOne({ _id: record._id }, { $unset: { numberOfGuests: 1 } });
    const log = t.mock.method(console, "error", () => {});
    const response = await update(record, "Confirmed");
    assert.equal(response.status, 500);
    assert.ok(log.mock.calls.some(call => call.arguments[1] instanceof mongoose.Error.ValidationError));
    assert.ok(await Reservation.exists({ _id: record._id, status: "Pending" }));
  });
});
