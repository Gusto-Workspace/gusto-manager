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
});
