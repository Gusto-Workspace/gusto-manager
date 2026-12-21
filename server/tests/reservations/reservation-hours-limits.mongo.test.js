const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const mongoose = require("mongoose");
const express = require("express");
const jwt = require("jsonwebtoken");

test("Horaires et capacités avec Mongoose et MongoDB", {
  skip: !process.env.GUSTO_COMMERCIAL_TEST_MONGO_URI && "Replica set local requis",
}, async (t) => {
  const { mongoUri } = require("../commercial/isolated-environment.cjs");
  const dbName = "gusto_commercial_hours_" + new mongoose.Types.ObjectId();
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
  const owner = new mongoose.Types.ObjectId();
  const id = new mongoose.Types.ObjectId();
  await Owner.collection.insertOne({ _id: owner, restaurants: [id] });
  await Restaurant.collection.insertOne({
    _id: id, owner_id: owner, name: "Test", phone: "0100000000", email: "test@example.invalid",
    address: { line1: "Test", zipCode: "00000", city: "Test" }, options: { reservations: true },
    opening_hours: ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"]
      .map(day => ({ day, hours: [{ open: "19:00", close: "22:00" }] })),
    reservationsSettings: { auto_accept: true, interval: 15, manage_disponibilities: false },
  });
  const token = jwt.sign({ role: "owner", id: String(owner), restaurantId: String(id) }, process.env.JWT_SECRET);
  const app = express();
  app.use(express.json(), require("../../routes/hours.routes"), require("../../routes/reservations.routes"));
  server = app.listen(0, "127.0.0.1");

  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/restaurants/${id}/`;
  const hours = "opening_hours", params = "reservations/parameters";
  const request = async (path, body, status = 200) => {
    const res = await fetch(base + path, {
      method: path.endsWith("/preview") ? "POST" : "PUT",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    assert.equal(res.status, status, JSON.stringify(data.message));
    return data;
  };
  const read = () => Restaurant.collection.findOne({ _id: id });
  const times = async () => (await read()).reservationsSettings.slot_cover_limits.map(l => l.time);
  const old = (await read()).opening_hours;
  const openingHours = old.map((d,i) => i ? d : { ...d, hours: [{open:"12:00",close:"14:00"}] });
  const limits = ["02:00", "12:00", "12:15", "12:30", "19:00"].map((time, i) =>
    ({day:0, time, maxCovers:[4,8,6,10,12][i]}));
  const all = limits.map(l => l.time);
  const setLimits = () => request(params, {parameters:{slot_cover_limits:limits}});
  await setLimits();
  assert.deepEqual(await times(), all);
  const preview = await request(hours + "/preview", {openingHours});
  assert.equal(preview.removed, 2);
  assert.deepEqual(await times(), all);
  await request(hours, {openingHours, exceptionalClosures:["bad"]}, 400);
  assert.deepEqual(await times(), all);
  const prior = (await read()).reservationsSettings.slot_cover_limits;
  await request(hours, {openingHours, hoursVersion:preview.version});
  await request(hours + "/preview", {openingHours:old,previousHours:old},409);
  assert.equal((await request(hours + "/preview",{openingHours,previousHours:openingHours})).removed,0);
  assert.deepEqual((await read()).reservationsSettings.slot_cover_limits, prior.slice(1,4));
  await request(params, {parameters:{slot_cover_limits:limits},previousSlotLimits:limits}, 409);
  await setLimits();
  await request(hours, {openingHours, exceptionalClosures:["2099-12-10"]});
  await request(hours, {openingHours, exceptionalClosures:["2099-12-11"]});
  await request(hours, {openingHours, exceptionalClosures:[]});
  for (const date of ["2099-12-12","2099-12-13",null]) {
    await request(params, {parameters:{exceptional_openings:date?[{date,hours:old[0].hours}]:[]}});
    assert.deepEqual(await times(), all);
  }
  const parameters = {same_hours_as_restaurant:false,reservation_hours:old};
  await request(params + "/preview", {parameters, previousHours:[]}, 409);
  const check = await request(params + "/preview", {parameters});
  assert.equal(check.removed,4);
  await request(params, {parameters:{...parameters,manage_disponibilities:true}},400);
  assert.deepEqual(await times(),all);
  await request(params,{parameters,hoursVersion:check.version});
  assert.deepEqual(await times(),["19:00"]);
  await setLimits();
  await request(hours,{openingHours:old});
  assert.deepEqual(await times(),all);
  await request(params,{parameters:{same_hours_as_restaurant:true}});
  assert.deepEqual(await times(),all);
  await request(params + "/preview", {parameters, previousHours:old}, 409);
  const stale = await request(hours + "/preview",{openingHours});
  await request(params,{parameters:{slot_cover_limits:limits.slice(1)}});
  await request(hours,{openingHours,hoursVersion:stale.version},409);
  assert.deepEqual(await times(),all.slice(1));
  assert.equal((await read()).opening_hours[0].hours[0].open,"19:00");
  const version = (await read()).__v;
  const results = await Promise.all([hours,params].map(async path => {
    const res = await fetch(base + path, {
      method:"PUT", headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
      body:JSON.stringify({hoursVersion:version,openingHours,parameters:{slot_cover_limits:limits}}),
    });
    return res.status;
  }));
  assert.deepEqual(results.sort(),[200,409]);
});
