const assert = require("node:assert/strict");
const { once } = require("node:events");
const { test } = require("node:test");
const { DateTime } = require("luxon");
const express = require("express");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
process.env.JWT_SECRET = "synthetic-hr-settings";
process.env.TIME_CLOCK_SECRET = "synthetic-clock-settings";
const routes = require("../../routes/admin/hr-configuration.routes");
const clock = require("../../routes/time-clock.routes");
const Restaurant = require("../../models/restaurant.model");
const Owner = require("../../models/owner.model");
const Employee = require("../../models/employee.model");
const Input = require("../../models/personnel-report-input.model");
const Clock = require("../../models/time-clock-session.model");
const { PlanningDay } = require("../../models/planning-period.model");
const { parseXlsxSheets } = require("../../services/dish-card-import.service");
const { getAbsenceOptions, isAbsenceAllowed } = require("../../services/employees/planning-absence-policy.service");
const { ABSENCE_TYPES } = require("../../services/employees/planning-absence.service");
const { defaultClockRules } = require("../../services/employees/time-clock-payroll.service");

const uri = process.env.GUSTO_CLOCK_TEST_MONGO_URI;
test("a confirmed leave backfill takes only the uncovered month and replays without new writes", {
  skip: uri ? false : "Dedicated loopback MongoDB replica set required",
}, async (t) => {
  const parsed = new URL(uri);
  assert.equal(parsed.hostname, "127.0.0.1");
  assert.equal(parsed.protocol, "mongodb:");
  assert.equal(parsed.username + parsed.password, "");
  assert.equal(parsed.pathname, "/");
  const oid = () => new mongoose.Types.ObjectId();
  await mongoose.connect(uri, { dbName: `gusto_leave_backfill_${oid()}`, serverSelectionTimeoutMS: 5000 });
  const app = express().use(express.json()).use(clock);
  const listener = app.listen(0, "127.0.0.1");
  await once(listener, "listening");
  t.after(async () => {
    listener.close();
    try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
  });
  await Promise.all([Input.init(), PlanningDay.init()]);
  const [restaurant, owner, first, second, firstProfile, secondProfile] = Array.from({ length: 6 }, oid);
  const firstDay = DateTime.now().setZone("Europe/Paris").startOf("month");
  const from = firstDay.toISODate();
  const month = from.slice(0, 7);
  const opening = firstDay.minus({ days: 1 }).toISODate();
  const next = firstDay.plus({ months: 1 }).toISODate();
  const to = firstDay.endOf("month").toISODate();
  const future = { _id: `${restaurant}:restaurant:leaveRules:${next}`, restaurant, kind: "leaveRules", date: next, revision: 1,
    values: { startMonth: next.slice(0, 7), unit: "businessDays", referenceMonth: 6, excludeHolidays: true,
      preserveCarry: true, assimilated: [], weekdays: null }, updatedBy: "fixture" };
  await Owner.collection.insertOne({ _id: owner, firstname: "Propriétaire fictif" });
  await Restaurant.collection.insertOne({ _id: restaurant, owner_id: owner, name: "Reprise fictive", options: { employees: true }, employees: [first, second] });
  await Employee.collection.insertMany([[first, firstProfile, "Camille"], [second, secondProfile, "Alex"]].map(([_id, profile, firstname]) => ({
    _id, firstname, lastname: "Fictif", accountType: "employee", restaurants: [restaurant], restaurantProfiles: [{
      _id: profile, restaurant, snapshot: { dateOnPost: firstDay.minus({ months: 1 }).toJSDate() },
      employment: { contractualUnit: "week", contractualValue: 35, contractType: "CDI" },
      shifts: [{ _id: oid(), start: firstDay.set({ hour: 9 }).toJSDate(), end: firstDay.set({ hour: 17 }).toJSDate() }],
    }],
  })));
  const existing = { _id: `${restaurant}:${firstProfile}:leave:${opening}`, restaurant, employee: first, profile: firstProfile,
    kind: "leave", date: opening, revision: 1, source: "skello", values: { previousBalance: 0, currentBalance: 3 }, updatedBy: "fixture" };
  await Input.collection.insertMany([future, existing]);
  const token = jwt.sign({ role: "owner", id: String(owner), restaurantId: String(restaurant) }, process.env.JWT_SECRET);
  const request = (action, body) => fetch(`http://127.0.0.1:${listener.address().port}/restaurants/${restaurant}/employees/reports/leave-backfill/${action}`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
  });
  const marker = `${restaurant}:${from}:${to}`;
  await PlanningDay.create({ _id: marker, restaurant, date: from, lockedAt: new Date() });
  assert.equal((await request("preview", { month })).status, 409);
  await PlanningDay.deleteOne({ _id: marker });
  const initial = await request("preview", { month });
  assert.equal(initial.status, 200);
  const pending = await initial.json();
  assert.equal(pending.token, null);
  assert.equal(pending.people.find(({ id }) => id === String(first)).source, "skello");
  assert.deepEqual(pending.people.find(({ id }) => id === String(second)).missing, ["previousBalance", "currentBalance"]);
  const openings = { [second]: { previousBalance: 0, currentBalance: 4 } };
  const readyResponse = await request("preview", { month, openings });
  assert.equal(readyResponse.status, 200);
  const ready = await readyResponse.json();
  assert.ok(ready.token);
  assert.equal((await request("apply", { month, openings, token: ready.token })).status, 400);
  const payload = { month, openings, token: ready.token, confirmed: true };
  const results = await Promise.all([request("apply", payload), request("apply", payload)]);
  assert.deepEqual(results.map(({ status }) => status), [200, 200]);
  assert.equal(await Input.countDocuments({ restaurant, kind: "leaveRules" }), 2);
  assert.equal(await Input.countDocuments({ restaurant, kind: "leave" }), 2);
  assert.deepEqual(await Input.collection.findOne({ _id: future._id }), future);
  assert.deepEqual(await Input.collection.findOne({ _id: existing._id }), existing);
  assert.equal((await request("preview", { month })).status, 409);
});

test("direct settings ignore draft records, preserve a legacy future rule and export one workbook", {
  skip: uri ? false : "Dedicated loopback MongoDB replica set required",
}, async (t) => {
  const parsed = new URL(uri);
  assert.equal(parsed.hostname, "127.0.0.1");
  assert.equal(parsed.protocol, "mongodb:");
  assert.equal(parsed.username + parsed.password + parsed.pathname, "/");
  const oid = () => new mongoose.Types.ObjectId();
  await mongoose.connect(uri, { dbName: `gusto_settings_${oid()}`, serverSelectionTimeoutMS: 5000 });
  const listener = express().use(express.json()).use(routes).use(clock).listen(0, "127.0.0.1");
  await once(listener, "listening");
  t.after(async () => {
    listener.close();
    try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
  });
  const [restaurant, owner, employee, profile, other] = Array.from({ length: 5 }, oid);
  const local = DateTime.now().setZone("Europe/Paris").startOf("day");
  const today = local.toISODate();
  const future = local.plus({ days: 16 }).toISODate();
  const meal = { mode: "indemnities", basis: "days", quantity: 1, amount: 4.39, criteria: null };
  await Owner.collection.insertOne({ _id: owner, firstname: "Propriétaire fictif" });
  await Restaurant.collection.insertMany([
    { _id: restaurant, owner_id: owner, name: "Fictif", options: { employees: true }, employees: [employee] },
    { _id: other, owner_id: owner, name: "Autre fictif", options: { employees: true } },
  ]);
  await Employee.collection.insertOne({ _id: employee, firstname: "Camille", lastname: "Fictif",
    accountType: "employee", restaurants: [restaurant], restaurantProfiles: [{
      _id: profile, restaurant, snapshot: { dateOnPost: local.minus({ months: 2 }).toJSDate() },
      employment: { contractualUnit: "week", contractualValue: 35, contractType: "CDI" },
      shifts: [{ _id: oid(), start: local.set({ hour: 9 }).toJSDate(), end: local.set({ hour: 16 }).toJSDate() }],
    }],
  });
  await mongoose.connection.collection("hrconfigurationdrafts").insertOne({ _id: restaurant, revision: 1,
    families: { rules: { mode: "on", answers: { quantity: { status: "confirmed", value: 9 } } } } });
  const token = jwt.sign({ role: "owner", id: String(owner), restaurantId: String(restaurant) }, process.env.JWT_SECRET);
  const call = (path, method, body) => fetch(`http://127.0.0.1:${listener.address().port}${path}`, { method, headers: {
    Authorization: `Bearer ${token}`, "Content-Type": "application/json",
  }, body: body && JSON.stringify(body) });
  const settingsPath = `/restaurants/${restaurant}/hr-configuration`;
  const reportPath = `/restaurants/${restaurant}/employees/reports`;
  const get = async () => (await call(settingsPath)).json();
  const download = () => call(reportPath + "/export/excel", "POST", { from: today, to: today });
  assert.equal((await get()).rules.rules, null);
  assert.deepEqual((await get()).rules.clockRules, defaultClockRules);
  assert.equal((await call(`/restaurants/${other}/hr-configuration`)).status, 403);
  const first = await download();
  assert.equal(first.status, 200);
  assert.match(first.headers.get("content-disposition"), /rapport-rh-Fictif-/i);
  assert.equal(parseXlsxSheets(Buffer.from(await first.arrayBuffer())).length, 5);

  const update = { revision: 0, updates: { convention: "1979", rules: meal } };
  const saved = await call(settingsPath, "PUT", update);
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).rules.rules.quantity, 1);
  assert.equal((await call(settingsPath, "PUT", update)).status, 200);
  assert.equal(await Input.countDocuments({ restaurant, kind: "rules" }), 1);
  const report = await (await call(reportPath + `?from=${today}&to=${today}`)).json();
  assert.equal(report.rows[0].values.mealsDue, 1);
  const second = await download();
  assert.equal(second.status, 200);
  const summary = parseXlsxSheets(Buffer.from(await second.arrayBuffer()))[0].rows;
  assert.equal(Number(summary[3][summary[2].indexOf("Repas Dûs")]), 1);

  await Input.collection.insertOne({ _id: `${restaurant}:restaurant:rules:${future}`, restaurant, kind: "rules", date: future,
    values: { ...meal, quantity: 3 }, revision: 1, updatedBy: "old-admin" });
  const change = { revision: 1, updates: { rules: { ...meal, quantity: 2 } } };
  const check = await (await call(settingsPath, "PUT", change)).json();
  assert.deepEqual(check.requiresConfirmation.future, ["rules"]);
  const confirmed = await call(settingsPath, "PUT", { ...change, confirmation: check.requiresConfirmation.stamp, futureChoice: "keep" });
  assert.equal(confirmed.status, 200);
  assert.equal((await get()).rules.rules.quantity, 2);
  assert.equal((await Input.findOne({ restaurant, kind: "rules", date: future })).values.quantity, 3);

  const monday = local.startOf("week");
  if (monday < local) {
    await PlanningDay.create({ _id: `${restaurant}:${monday.toISODate()}`, restaurant, date: monday.toISODate(), lockedAt: new Date() });
    const guarded = await (await call(settingsPath, "PUT", { revision: 2, updates: { overtime: { enabled: false, workdays: 6 } } })).json();
    assert.equal(guarded.delayed?.[0]?.date, monday.plus({ weeks: 1 }).toISODate());
    assert.equal(await Input.exists({ restaurant, kind: "overtime", date: monday.toISODate() }), null);
  }
  assert.equal(await mongoose.connection.collection("hrconfigurationdrafts").countDocuments({ _id: restaurant }), 1);
  assert.equal(await mongoose.connection.collection("personnelreportexports").countDocuments({ restaurant }), 0);

  const revision = (await get()).revision;
  const absenceRules = { categories: {
    authorized_absence: { payer: "neutral", meal: null, requestable: false },
    other: { payer: null, meal: 0, enabled: false },
  } };
  assert.equal((await call(settingsPath, "PUT", { revision, updates: { absenceRules } })).status, 200);
  assert.deepEqual((await get()).rules.absenceRules, absenceRules);
  assert.equal(await isAbsenceAllowed(restaurant, "authorized_absence"), true);
  assert.equal(await isAbsenceAllowed(restaurant, "authorized_absence", { personal: true }), false);
  assert.equal(await isAbsenceAllowed(restaurant, "other"), false);
  assert.ok((await getAbsenceOptions(restaurant, { personal: true })).includes("paid_leave"));
  for (const enabled of [false, true]) {
    const categories = Object.fromEntries(ABSENCE_TYPES.map((type) => [type, { payer: null, meal: null, enabled }]));
    const currentRevision = (await get()).revision;
    assert.equal((await call(settingsPath, "PUT", { revision: currentRevision, updates: { absenceRules: { categories } } })).status, 200);
    assert.deepEqual(await getAbsenceOptions(restaurant), enabled ? ABSENCE_TYPES : []);
    assert.deepEqual(await getAbsenceOptions(restaurant, { personal: true }), enabled ? ABSENCE_TYPES : []);
    const saved = (await get()).rules.absenceRules.categories;
    for (const type of ABSENCE_TYPES) assert.equal(saved[type].enabled !== false, enabled, type);
  }

  const yesterday = local.minus({ days: 1 });
  await Input.collection.insertOne({ _id: `${restaurant}:restaurant:clockRules:${yesterday.toISODate()}`,
    restaurant, kind: "clockRules", date: yesterday.toISODate(), values: { enabled: false }, revision: 1, updatedBy: "fixture" });
  assert.deepEqual((await get()).rules.clockRules, defaultClockRules);
  const signature = { strokes: [{ points: [{ x: 0.1, y: 0.2 }, { x: 0.4, y: 0.6 }] }] };
  const punch = (action, hour) => call(`/restaurants/${restaurant}/time-clock/punch`, "POST", {
    action, occurredAt: yesterday.set({ hour }).toISO(), businessDate: yesterday.toISODate(), employeeId: String(employee), signature,
  });
  const clockIn = await punch("clock_in", 9);
  assert.equal(clockIn.status, 201);
  const { sessionId } = await clockIn.json();
  assert.equal((await punch("clock_out", 16)).status, 200);
  const session = await Clock.findById(sessionId).lean();
  assert.deepEqual(session.clockRule, defaultClockRules);
  assert.equal(+session.automaticPayroll.clockInAt, +session.clockInAt);
  assert.equal(+session.automaticPayroll.clockOutAt, +session.clockOutAt);
});

