const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const express = require("express");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { DateTime } = require("luxon");

test("les statistiques du Dashboard sont limitées au restaurant et aux droits effectifs", {
  skip: !process.env.GUSTO_COMMERCIAL_TEST_MONGO_URI && "MongoDB TEST local requis",
}, async (t) => {
  const { mongoUri } = require("../commercial/isolated-environment.cjs");
  const dbName = "gusto_commercial_dashboard_" + new mongoose.Types.ObjectId();
  await mongoose.connect(mongoUri, { dbName, serverSelectionTimeoutMS: 5000 });
  let server;
  let verified = false;
  t.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    try {
      if (verified) await mongoose.connection.db.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  assert.equal(hello.me, new URL(mongoUri).host);
  assert.equal(hello.setName, "gustoCommercialRecette");
  assert.equal(mongoose.connection.db.databaseName, dbName);
  verified = true;

  const Restaurant = require("../../models/restaurant.model");
  const Employee = require("../../models/employee.model");
  const Owner = require("../../models/owner.model");
  const Reservation = require("../../models/reservation.model");
  const Daily = require("../../models/reservation-daily-total.model");
  await Promise.all([Reservation.init(), Daily.init()]);
  const id = () => new mongoose.Types.ObjectId();
  const restaurant = id();
  const other = id();
  const owner = id();
  const employee = id();
  const reservationEmployee = id();
  const disabled = id();
  await Owner.collection.insertOne({ _id: owner, restaurants: [restaurant, disabled] });
  await Employee.collection.insertMany([
    {
      _id: employee,
      restaurants: [restaurant],
      restaurantProfiles: [{ restaurant, options: { dashboard: true, reservations: false } }],
    },
    {
      _id: reservationEmployee,
      restaurants: [restaurant],
      restaurantProfiles: [{ restaurant, options: { dashboard: true, reservations: true } }],
    },
  ]);
  await Restaurant.collection.insertMany([
    { _id: restaurant, owner_id: owner, options: { reservations: true }, employees: [employee, reservationEmployee] },
    { _id: other, owner_id: id(), options: { reservations: true } },
    { _id: disabled, owner_id: owner, options: { reservations: false } },
  ]);
  const month = DateTime.now().setZone("Europe/Paris").startOf("month");
  const day = (offset) => new Date(month.plus({ months: offset }).toISODate());
  const record = (status, offset, numberOfGuests = 29, fields = {}) => ({
    customerFirstName: "Test",
    restaurant_id: restaurant,
    reservationDate: day(offset),
    createdAt: day(-14),
    reservationTime: "20:00",
    numberOfGuests,
    status,
    ...fields,
  });
  const moved = id();
  await Reservation.collection.insertMany([
    record("Confirmed", -1, 2, { source: "public" }),
    record("Finished", -1, 5, { source: "dashboard" }),
    record("Late", 0, 3),
    record("Confirmed", -2, 4, { _id: moved }),
    record("Finished", -12, 6),
    record("Finished", -13),
    record("Confirmed", 1),
    record("Finished", 0, 29, { restaurant_id: other }),
    ...["Canceled", "Rejected", "Expired", "Pending", "AwaitingBankHold", "Waitlist", "NoShow"]
      .map((status) => record(status, 0)),
  ]);
  await Reservation.collection.updateOne({ _id: moved }, { $set: { reservationDate: day(0) } });

  const app = express();
  app.use(require("../../routes/reservations.routes"));
  app.use(require("../../routes/restaurants.routes"));
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/restaurants`;
  const read = (restaurantId, role = "owner", user = owner, metric = "reservations") => {
    const token = jwt.sign({ role, id: String(user) }, process.env.JWT_SECRET);
    return fetch(`${base}/${restaurantId}/${metric}/monthly?months=13`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  };
  const response = await read(restaurant);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const { data } = await response.json();
  assert.equal(data.length, 13);
  assert.deepEqual(data[0], { label: month.minus({ months: 12 }).toFormat("yyyy-MM"), reservations: 1, guests: 6 });
  assert.deepEqual(data.slice(-3), [
    { label: month.minus({ months: 2 }).toFormat("yyyy-MM"), reservations: 0, guests: 0 },
    { label: month.minus({ months: 1 }).toFormat("yyyy-MM"), reservations: 2, guests: 7 },
    { label: month.toFormat("yyyy-MM"), reservations: 2, guests: 7 },
  ]);
  assert.equal(data.reduce((sum, point) => sum + point.reservations, 0), 5);
  assert.equal((await read(other)).status, 403);
  assert.equal((await read(disabled)).status, 403);
  assert.equal((await read(restaurant, "employee", employee)).status, 403);
  assert.equal((await read(restaurant, "employee", reservationEmployee)).status, 200);

  const visit = await fetch(`${base}/${restaurant}/visits`, { method: "POST" });
  assert.equal(visit.status, 201);
  const visits = await read(restaurant, "owner", owner, "visits");
  assert.equal(visits.status, 200);
  assert.equal((await visits.json()).data.at(-1).visits, 1);
  assert.equal((await read(other, "owner", owner, "visits")).status, 403);

  const graph = async () => {
    const response = await read(restaurant);
    assert.equal(response.status, 200);
    return (await response.json()).data;
  };
  const tracked = id();
  await Reservation.collection.insertOne(record("Active", 0, 9));
  assert.deepEqual(await graph(), data);
  await Reservation.collection.insertOne(record("Pending", -3, 3, { _id: tracked }));
  for (const [status, count] of [
    ["Pending", 0], ["Confirmed", 1], ["Late", 1], ["Confirmed", 1],
    ["Canceled", 0], ["Confirmed", 1], ["Late", 1], ["NoShow", 0],
    ["Rejected", 0], ["Confirmed", 1], ["Finished", 1], ["NoShow", 0],
  ]) {
    // Simulate stored states without granting additional route transitions.
    await Reservation.collection.updateOne({ _id: tracked }, { $set: { status } });
    const point = (await graph()).at(-4);
    assert.equal(point.reservations, count, status);
    assert.equal(point.guests, count * 3, status);
  }
  const run = require("../../services/cron-job/reservation-lifecycle.service");
  const old = id();
  await Reservation.collection.insertOne(record("Confirmed", -7, 4, { _id: old }));
  await Restaurant.collection.updateOne({ _id: restaurant }, { $set: {
    "reservationsSettings.deletion_duration": true,
    "reservationsSettings.auto_finish_reservations": true,
    "reservationsSettings.table_occupancy_dinner_minutes": 90,
  } });
  const before = await graph();
  assert.equal(before.at(-8).reservations, 1);
  await run();
  assert.equal((await Reservation.findById(old)).status, "Finished");
  assert.deepEqual(await graph(), before);
  await Reservation.collection.updateOne({ _id: old }, { $set: { finishedAt: day(-7) } });
  await run();
  assert.equal(await Reservation.exists({ _id: old }), null);
  await run();
  assert.deepEqual(await graph(), before);

  const indexes = await Daily.collection.indexes();
  assert.ok(indexes.some(({ key, unique }) => unique && key.restaurant_id === 1 && key.reservationDate === 1));
  const key = { restaurant_id: restaurant, reservationDate: day(-7) };
  const summary = await Daily.findOne(key).select("-_id").lean();
  assert.deepEqual(summary, { ...key, reservations: 1, guests: 4 });

  // Disabled custom retention still means 180 days, even with a stale 1-minute value.
  await Restaurant.collection.updateOne({ _id: restaurant }, { $set: {
    "reservationsSettings.deletion_duration": false,
    "reservationsSettings.deletion_duration_minutes": 1,
  } });
  const recent = id(), due = id(), rejected = id();
  const threshold = Date.now() - 180 * 86400000;
  await Reservation.collection.insertMany([
    record("Finished", -7, 2, { _id: recent, finishedAt: new Date(threshold + 3600000) }),
    record("Finished", -7, 5, { _id: due, finishedAt: new Date(threshold - 3600000) }),
    record("Rejected", -7, 2, { _id: rejected, rejectedAt: day(-7) }),
    record("Finished", -7, 10, { restaurant_id: other, finishedAt: day(-7) }),
  ]);
  const mixed = await graph();
  assert.deepEqual(mixed.at(-8), { ...before.at(-8), reservations: 3, guests: 11 });
  const write = Daily.updateOne.bind(Daily);
  const failure = t.mock.method(Daily, "updateOne", async (...args) => {
    const result = await write(...args);
    if (!args[0].restaurant_id.equals(restaurant)) return result;
    throw new Error("test rollback");
  });
  await assert.rejects(run(), /test rollback/);
  failure.mock.restore();
  assert.ok(await Reservation.exists({ _id: due }));
  assert.equal(await Reservation.exists({ _id: rejected }), null);
  assert.equal((await Daily.findOne({ ...key, restaurant_id: other })).guests, 10);
  assert.deepEqual(await graph(), mixed);

  // Two independent cron guards. Commit between the two chart queries.
  const cron = require.resolve("../../services/cron-job/reservation-lifecycle.service");
  delete require.cache[cron];
  const secondRun = require(cron);
  const aggregate = Daily.aggregate.bind(Daily);
  const during = t.mock.method(Daily, "aggregate", (...args) => {
    const query = aggregate(...args);
    const execute = query.exec.bind(query);
    query.exec = async () => {
      await Promise.all([run(), secondRun()]);
      return execute();
    };
    return query;
  });
  assert.deepEqual(await graph(), mixed);
  during.mock.restore();
  assert.equal(await Reservation.exists({ _id: due }), null);
  assert.ok(await Reservation.exists({ _id: recent }));
  assert.equal((await Daily.findOne(key)).guests, 9);
  assert.equal((await Daily.findOne({ ...key, restaurant_id: other })).guests, 10);
  await run();
  assert.deepEqual(await graph(), mixed);
  await Reservation.deleteOne({ _id: recent });
  assert.deepEqual((await graph()).at(-8), { ...before.at(-8), reservations: 2, guests: 9 });
});
