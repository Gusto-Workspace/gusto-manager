const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const mongoose = require("mongoose");
const express = require("express");
const jwt = require("jsonwebtoken");

test("PUT reservation status avec Mongoose et MongoDB", {
  skip: !process.env.GUSTO_COMMERCIAL_TEST_MONGO_URI && "Replica set local requis",
}, async (t) => {
  const { mongoUri, messages, stripeCalls } = require("../commercial/isolated-environment.cjs");
  const dbName = "gusto_commercial_status_" + new mongoose.Types.ObjectId();
  await mongoose.connect(mongoUri, { dbName, serverSelectionTimeoutMS: 5000, monitorCommands: true });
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
    reservationsSettings: { auto_accept: true, same_hours_as_restaurant: true, interval: 30, manage_disponibilities: false },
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
  const update = (record, status, accessToken = token) => fetch(`${base}/${record._id}/status`, {
    method: "PUT",
    headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });

  const scheduled = {
    enabled: true, flow: "scheduled", status: "card_saved", amountTotal: 20,
    setupIntentId: "seti_fixture", authorizationScheduledFor: new Date(Date.now() + 3600000),
  };
  await t.test("transitions interdites sans écriture ni effet secondaire", async (t) => {
    const sse = require("../../services/shared/sse-bus.service");
    const events = [];
    const client = { write: data => events.push(data) };
    sse._addClient(id, client);
    t.after(() => sse._removeClient(id, client));
    const mongo = mongoose.connection.getClient();
    const writes = [];
    const observe = ({ commandName }) => {
      if (["insert", "update", "delete", "findAndModify", "bulkWrite"].includes(commandName)) {
        writes.push(commandName);
      }
    };
    for (const [from, to, bankHold] of [
      ["Pending", "NoShow"], ["Pending", "NoShow", authorized], ["Pending", "NoShow", scheduled],
      ["Waitlist", "NoShow"], ["Canceled", "NoShow"], ["Rejected", "NoShow"], ["Expired", "NoShow"],
      ["AwaitingBankHold", "NoShow", { enabled: true, flow: "immediate" }],
      ["Pending", "Finished"], ["Confirmed", "Rejected"], ["Finished", "Pending"],
      ["Rejected", "Finished"], ["NoShow", "Canceled"], ["Confirmed", "Pending", authorized],
    ]) {
      const record = await Reservation.create({ ...fixture, status: from, bankHold });
      const read = () => Reservation.collection.findOne({ _id: record._id });
      const before = await read();
      const counts = [messages.length, stripeCalls.length];
      mongo.on("commandStarted", observe);
      try {
        for (const path of ["/status", ""]) {
          const response = await fetch(`${base}/${record._id}${path}`, {
            method: "PUT",
            headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
            body: JSON.stringify({ status: to, commentary: "Ne pas enregistrer" }),
          });
          assert.equal(response.status, 409, `${from} → ${to} via ${path || "détails"}`);
          assert.deepEqual(await read(), before);
          assert.deepEqual(writes, []);
          assert.deepEqual(events, []);
          assert.deepEqual([messages.length, stripeCalls.length], counts);
        }
      } finally {
        mongo.off("commandStarted", observe);
      }
    }
  });

  await t.test("les détails ne remplacent pas /status et un statut identique conserve les dates", async () => {
    const finishedAt = new Date(Date.now() - 60000);
    const record = await Reservation.create({ ...fixture, status: "Finished", finishedAt });
    const edit = status => fetch(`${base}/${record._id}`, {
      method: "PUT",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ status, commentary: "Précision" }),
    });
    assert.equal((await edit("NoShow")).status, 409);
    assert.equal((await Reservation.findById(record._id)).commentary, "");
    assert.equal((await edit("Finished")).status, 200);
    const stored = await Reservation.findById(record._id);
    assert.equal(stored.commentary, "Précision");
    assert.deepEqual(stored.finishedAt, finishedAt);
  });

  await t.test("clôture d’une demande passée", async () => {
    const record = await Reservation.create({
      ...fixture, status: "Pending", reservationDate: new Date(Date.now() - 2 * 86400000),
    });
    assert.equal((await update(record, "Finished")).status, 200);
    assert.equal((await Reservation.findById(record._id)).status, "Finished");
  });

  await t.test("révocation et réactivation sans renouveler le token", async () => {
    const Employee = require("../../models/employee.model");
    const employee = new mongoose.Types.ObjectId();
    const other = new mongoose.Types.ObjectId();
    await Employee.collection.insertOne({
      _id: employee, restaurants: [id, other],
      restaurantProfiles: [id, other].map(restaurant => ({ restaurant, options: { reservations: true } })),
    });
    await Restaurant.updateOne({ _id: id }, { $addToSet: { employees: employee } });
    const access = jwt.sign({
      role: "employee", id: String(employee), restaurantId: String(id), options: { reservations: true },
    }, process.env.JWT_SECRET);
    const record = await Reservation.create({ ...fixture, status: "Pending" });
    const permit = value => Employee.updateOne(
      { _id: employee, "restaurantProfiles.restaurant": id },
      { $set: { "restaurantProfiles.$.options.reservations": value } },
    );
    await permit(false);
    assert.equal((await update(record, "Confirmed", access)).status, 403);
    assert.equal((await Reservation.findById(record._id)).status, "Pending");
    await permit(true);
    assert.equal((await update(record, "Confirmed", access)).status, 200);
    assert.equal((await Reservation.findById(record._id)).status, "Confirmed");
  });

  await t.test("report public et couverts modifiés en gestion, historique unique et ordonné", async () => {
    const Customer = require("../../models/customer.model");
    const { createReservationManageToken } = require("../../services/reservations/reservation-manage-token.service");
    const day = offset => new Date(+fixture.reservationDate + offset * 86400000);
    const reservations = [];
    for (const offset of [2, 4]) {
      const record = await Reservation.create({
        ...fixture, reservationDate: day(offset), status: "Pending", customerEmail: "report@example.invalid",
      });
      assert.equal((await update(record, "Confirmed")).status, 200);
      reservations.push(await Reservation.findById(record._id));
    }
    const [first, second] = reservations;
    assert.ok(first.customer && first.customer.equals(second.customer));
    const read = () => Customer.findById(first.customer).lean();
    const before = await read();
    const edit = async (changes, isPublic = false) => {
      const url = isPublic ? new URL("/reservations/" + first._id, base) : base + "/" + first._id;
      const headers = isPublic
        ? { "x-reservation-manage-token": createReservationManageToken(first._id) }
        : { Authorization: "Bearer " + token };
      const response = await fetch(url, {
        method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(changes),
      });
      assert.equal(response.status, 200);
      return read();
    };
    const moved = await edit({ reservationDate: day(5), reservationTime: "20:30" }, true);
    assert.deepEqual(moved.lastReservationAt, day(5));
    assert.equal(moved.lastReservations[0].status, "Confirmed");
    assert.equal(moved.lastReservations[0].reservationTime, "20:30");
    assert.equal((await edit({ numberOfGuests: 4 })).lastReservations[0].numberOfGuests, 4);
    const back = await edit({ reservationDate: day(1) });
    assert.deepEqual(back.lastReservationAt, day(4));
    assert.deepEqual(back.lastReservations.map(item => item.reservationId), [second._id, first._id]);
    assert.deepEqual(back.lastReservations[1].reservationDate, day(1));
    assert.deepEqual(back.stats, before.stats);
    assert.deepEqual(back.tags, before.tags);
    assert.deepEqual(back.lastActivityAt, before.lastActivityAt);

    for (const offset of [6, 7, 8, 9]) {
      const record = await Reservation.create({
        ...fixture, reservationDate: day(offset), status: "Pending", customerEmail: first.customerEmail,
      });
      assert.equal((await update(record, "Confirmed")).status, 200);
    }
    const full = await edit({ reservationDate: day(10) });
    assert.equal(full.lastReservations.length, 5);
    assert.deepEqual(full.lastReservationAt, day(10));
    const earlier = await edit({ reservationDate: day(1) });
    assert.deepEqual(earlier.lastReservations.map(item => item.reservationDate), [9, 8, 7, 6, 4].map(day));
    assert.deepEqual(earlier.stats, full.stats);
  });

  for (const [from, to, bankHold] of [
    ["Pending", "Confirmed"], ["Pending", "Confirmed", authorized],
    ["Confirmed", "Finished"], ["Canceled", "Confirmed"],
    ["Pending", "Rejected"], ["Confirmed", "Canceled"],
    ["Pending", "Confirmed", scheduled], ["Confirmed", "NoShow", authorized],
    ["Late", "NoShow"], ["Finished", "NoShow"], ["NoShow", "Confirmed"],
    ["Rejected", "Confirmed"], ["Waitlist", "Confirmed"],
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
