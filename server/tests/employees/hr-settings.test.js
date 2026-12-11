const assert = require("node:assert/strict");
const { once } = require("node:events");
const { test } = require("node:test");
const { DateTime } = require("luxon");
const express = require("express");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
process.env.JWT_SECRET = "synthetic-hr-settings";
process.env.TIME_CLOCK_SECRET = "synthetic-clock-settings";
const vapid = require("web-push").generateVAPIDKeys();
process.env.VAPID_SUBJECT = "mailto:hr-settings@example.test";
process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
const routes = require("../../routes/admin/hr-configuration.routes");
const clock = require("../../routes/time-clock.routes");
const employees = require("../../routes/employees.routes");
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
test("the planning pause suggestion is versioned, optional and tenant-scoped", {
  skip: uri ? false : "Dedicated loopback MongoDB replica set required",
}, async (t) => {
  const parsed = new URL(uri);
  assert.equal(parsed.protocol, "mongodb:");
  assert.equal(parsed.hostname, "127.0.0.1");
  assert.equal(parsed.username + parsed.password + parsed.pathname, "/");
  const oid = () => new mongoose.Types.ObjectId();
  await mongoose.connect(uri, { dbName: `gusto_planning_pause_${oid()}`, serverSelectionTimeoutMS: 5000 });
  const listener = express().use(express.json()).use(routes).use(clock).use(employees).listen(0, "127.0.0.1");
  await once(listener, "listening");
  t.after(async () => {
    listener.close();
    try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
  });
  const [owner, restaurant, other, employee, profile] = Array.from({ length: 5 }, oid);
  await Owner.collection.insertOne({ _id: owner, firstname: "Propriétaire fictif" });
  await Restaurant.collection.insertMany([restaurant, other].map((_id) => ({
    _id, owner_id: owner, name: "Restaurant fictif", options: { employees: true }, employees: _id === restaurant ? [employee] : [],
  })));
  await Employee.collection.insertOne({ _id: employee, accountType: "employee", restaurants: [restaurant], restaurantProfiles: [{
    _id: profile, restaurant, snapshot: { dateOnPost: new Date("2020-01-01T00:00:00Z") },
    employment: { contractualUnit: "week", contractualValue: 35, contractType: "CDI" },
  }] });
  await Input.collection.insertOne({ _id: `${restaurant}:${profile}:contract:-`, restaurant, employee, profile,
    kind: "contract", date: "-", values: { hourlyRate: 15 }, revision: 1, updatedBy: "fixture" });
  const token = jwt.sign({ role: "owner", id: String(owner), restaurantId: String(restaurant) }, process.env.JWT_SECRET);
  const call = (path, method, body, authenticated = true) => fetch(`http://127.0.0.1:${listener.address().port}${path}`, {
    method, headers: { ...(authenticated && { Authorization: `Bearer ${token}` }), "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const suffix = "/employees/planning/pause-suggestion";
  const today = DateTime.now().setZone("Europe/Paris").toISODate();
  const path = `/restaurants/${restaurant}${suffix}?date=${today}`;
  const settings = `/restaurants/${restaurant}/hr-configuration`;
  assert.equal((await call(path, "GET", null, false)).status, 403);
  assert.equal((await call(`/restaurants/${other}${suffix}?date=${today}`)).status, 403);
  assert.equal((await call(`/restaurants/${restaurant}${suffix}?date=2026-02-31`)).status, 400);
  assert.deepEqual(await (await call(path)).json(), { plannedPause: null });
  const plannedPause = { afterMinutes: 360, durationMinutes: 20 };
  const update = (revision, value) => ({ revision, updates: { overtime: { enabled: false, workdays: 5, plannedPause: value,
    employerChargesPercent: value === null ? null : 25 } } });
  assert.equal((await call(settings, "PUT", update(0, { afterMinutes: 360, durationMinutes: -1 }))).status, 422);
  assert.equal((await call(settings, "PUT", update(0, plannedPause))).status, 200);
  const active = await call(path);
  assert.equal(active.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await active.json(), { plannedPause });
  const week = DateTime.fromISO(today, { zone: "Europe/Paris" }).startOf("week").toISODate();
  const forecast = await (await call(`/restaurants/${restaurant}/employees/reports/planning-targets?from=${week}`)).json();
  assert.equal(forecast.employerChargesPercent, 25);
  assert.equal(forecast.targets[String(employee)].hourlyCost, 18.75);
  assert.deepEqual(await (await call(`/restaurants/${restaurant}${suffix}?date=2020-01-01`)).json(), { plannedPause: null });
  assert.equal((await call(settings, "PUT", update(1, null))).status, 200);
  assert.deepEqual(await (await call(path)).json(), { plannedPause: null });
});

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
  const download = (period = { from: today, to: today }) => call(reportPath + "/export/excel", "POST", period);
  const filePath = `${reportPath}/profile/${employee}`;
  const bareProfile = await call(filePath);
  assert.equal(bareProfile.status, 200);
  const bare = await bareProfile.json();
  assert.deepEqual(bare.history, []);
  assert.deepEqual(bare.regimes, { extra: false, annual: null, dayForfait: null, pastDayForfait: false, restRule: null, hours: false });
  assert.equal(bare.currentContract, null);
  assert.equal(bare.balances.find(({ key }) => key === "leaveAvailable").value, null);
  assert.equal((await call(`/restaurants/${other}/employees/reports/profile/${employee}`)).status, 403);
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

  const rightsPath = `${reportPath}/inputs/${employee}/restEntry/${today}`;
  const rights = (operation, quantity, revision) => ({ revision, values: { counter: "rttDays", operation, quantity,
    title: "Mouvement fictif" } });
  assert.equal((await call(`/restaurants/${other}/employees/reports/inputs/${employee}/restEntry/${today}`, "PUT", rights("opening", 3, 0))).status, 403);
  assert.equal((await call(rightsPath, "PUT", rights("opening", 3, 0))).status, 200);
  assert.equal((await call(rightsPath, "PUT", rights("used", 0.5, 1))).status, 200);
  assert.equal((await call(rightsPath, "PUT", rights("used", 0.5, 1))).status, 409);
  const rightsDownload = await download();
  assert.equal(rightsDownload.status, 200);
  const [rightsSummary] = parseXlsxSheets(Buffer.from(await rightsDownload.arrayBuffer()));
  assert.equal(rightsSummary.rows[3][rightsSummary.rows[2].indexOf("RTT · Solde (j)")], 2.5);
  assert.equal((await (await call(rightsPath)).json()).values.entries.length, 2);

  const dayInput = (kind, date) => `${reportPath}/inputs/${employee}/${kind}/${date}`;
  const declaration = { worked: 0.5, absent: 0, rest: 0.5, restType: "weekly" };
  assert.equal((await call(dayInput("dayEntry", today), "PUT", { revision: 0, values: declaration })).status, 422);
  const forfait = { target: 218, initialized: today, opening: 0, end: local.plus({ months: 10 }).toISODate() };
  assert.equal((await call(dayInput("dayForfait", today), "PUT", { revision: 0, values: forfait })).status, 200);
  const selfToken = jwt.sign({ role: "employee", id: String(employee), restaurantId: String(restaurant) }, process.env.JWT_SECRET);
  const selfPath = `/restaurants/${restaurant}/employees/day-forfait/me`;
  const self = (path, method, body) => fetch(`http://127.0.0.1:${listener.address().port}${path}`, { method, headers: {
    Authorization: `Bearer ${selfToken}`, "Content-Type": "application/json",
  }, body: body && JSON.stringify(body) });
  assert.equal((await (await self(selfPath)).json()).active, true);
  assert.equal((await self(selfPath.replace(String(restaurant), String(other)))).status, 403);
  const selfEntry = selfPath + `/dayEntry/${today}`;
  assert.equal((await self(selfEntry, "PUT", { revision: 0, values: { ...declaration, restHours: 9, workloadAlert: true } })).status, 200);
  assert.equal((await call(dayInput("dayEntry", today), "PUT", { revision: 1, values: declaration })).status, 200);
  assert.equal((await self(selfEntry, "PUT", { revision: 2, values: declaration })).status, 409);
  const corrected = await (await call(dayInput("dayEntry", today))).json();
  assert.equal(corrected.values.employeeDeclaration.restHours, 9);
  assert.equal((await call(dayInput("dayForfait", today), "PUT", { revision: 1,
    values: { ...forfait, initialized: local.plus({ days: 1 }).toISODate() } })).status, 409);
  const dayWorkbook = parseXlsxSheets(Buffer.from(await (await download()).arrayBuffer()));
  const daysSummary = dayWorkbook[0].rows;
  assert.equal(daysSummary[3][daysSummary[2].indexOf("Jours travaillés déclarés (j)")], 0.5);
  assert.ok(dayWorkbook[1].rows.flat().includes("Repos hebdomadaire"));

  const vacationDate = local.minus({ days: 2 }).toISODate();
  const vacation = { reference: "CDD d’usage de recette", end: vacationDate, hourlyRate: 16, gross: 110, hcr: true };
  assert.equal((await call(dayInput("extraEngagement", vacationDate), "PUT", { revision: 0, values: vacation })).status, 200);
  const vacationWorkbook = parseXlsxSheets(Buffer.from(await (await download({ from: vacationDate, to: vacationDate })).arrayBuffer()));
  assert.ok(vacationWorkbook[1].rows.flat().includes(11));
  const secondVacationPath = dayInput("extraEngagement", vacationDate) + "?slot=2";
  assert.equal((await call(secondVacationPath, "PUT", { revision: 0,
    values: { ...vacation, reference: "Seconde vacation", gross: 90 } })).status, 200);
  assert.deepEqual((await (await call(secondVacationPath)).json()).values.gross, 90);
  const vacationDay = await (await call(reportPath + `?from=${vacationDate}&to=${vacationDate}`)).json();
  assert.equal(vacationDay.rows[0].values.extraEngagements, 2);
  assert.equal(vacationDay.rows[0].values.extraLeaveIndemnity, 20);
  const firstContract = { contractType: "CDD", end: local.minus({ months: 3 }).toISODate(), weeklyHours: 30, hourlyRate: 15 };
  const changeContract = async (mode, date, changes) => {
    const { contractEdit } = await (await call(filePath)).json();
    return call(filePath + "/contract-change", "POST", { mode, date, changes, token: contractEdit.token });
  };
  assert.equal((await changeContract("new", local.minus({ months: 4 }).toISODate(), firstContract)).status, 200);
  assert.equal((await changeContract("new", firstContract.end, { ...firstContract, end: null, contractType: "CDI" })).status, 409);
  assert.equal((await changeContract("correction", today, { weeklyHours: 36 })).status, 409);
  const payrollProfile = await (await call(filePath)).json();
  assert.equal(payrollProfile.history.find(({ kind }) => kind === "contractPeriod").values.weeklyHours, 30);
  assert.equal(payrollProfile.currentContract, null);
  assert.equal(payrollProfile.regimes.dayForfait, today);
  assert.equal(payrollProfile.regimes.extra, true);
  assert.equal(payrollProfile.balances.find(({ key }) => key === "rest:rttDays:balance").value, 2.5);
  await Employee.collection.updateOne({ _id: employee }, { $set: { "restaurantProfiles.0.snapshot.dateOnPost": local.toJSDate() } });
  assert.equal((await (await call(filePath)).json()).currentContract, null);

  const contractPath = filePath + "/contract-change";
  const getContract = async () => (await (await call(filePath)).json()).contractEdit;
  const periodStart = local.minus({ months: 4 }).toISODate();
  const movedStart = local.minus({ months: 4, days: 1 }).toISODate();
  const payrollDate = local.minus({ months: 4, days: 2 }).toISODate();
  const rawDate = local.minus({ months: 4, days: 3 }).toISODate();
  const beforeToken = (await getContract()).token;
  const historicalTarget = { kind: "contractPeriod", date: periodStart };
  await Clock.collection.insertOne({ restaurant, employee, status: "closed", businessDate: rawDate,
    clockInAt: new Date(`${rawDate}T12:00:00Z`), clockOutAt: new Date(`${rawDate}T13:00:00Z`), breaks: [],
    payroll: { clockInAt: new Date(`${payrollDate}T12:00:00Z`), clockOutAt: new Date(`${payrollDate}T13:00:00Z`) } });
  const protectedChange = await call(contractPath, "POST", { token: beforeToken, mode: "correction",
    target: historicalTarget, changes: { start: payrollDate } });
  assert.equal(protectedChange.status, 409);
  assert.match((await protectedChange.json()).message, /période protégée/);
  assert.equal((await getContract()).token, beforeToken);
  await Clock.collection.deleteOne({ restaurant, employee, businessDate: rawDate });
  const inFlight = [31, 32].map((weeklyHours) => call(contractPath, "POST", { token: beforeToken, mode: "correction",
    target: historicalTarget, changes: { start: movedStart, weeklyHours } }));
  const changes = await Promise.all(inFlight);
  assert.deepEqual(changes.map(({ status }) => status).sort(), [200, 409]);
  const obsolete = await call(contractPath, "POST", { token: beforeToken, mode: "correction",
    target: { kind: "contractPeriod", date: movedStart }, changes: { weeklyHours: 40 } });
  assert.equal(obsolete.status, 409);
  const updated = await (await call(filePath)).json();
  assert.deepEqual(updated.history.filter(({ kind }) => kind === "contractPeriod").map(({ date }) => date), [movedStart]);
  assert.ok([31, 32].includes(updated.history[0].values.weeklyHours));
  assert.equal(updated.balances.find(({ key }) => key === "rest:rttDays:balance").value, 2.5);

  const endCycle = local.minus({ days: 15 }).toISODate();
  const startCycle = local.minus({ months: 2 }).toISODate();
  assert.equal((await call(dayInput("annual", startCycle), "PUT", { revision: 0,
    values: { target: 200, initialized: startCycle, end: endCycle, opening: 0 } })).status, 200);
  const settlement = await call(dayInput("hoursEntry", today), "PUT", { revision: 0,
    values: { operation: "paid", hours: 2, annualClosing: true } });
  assert.equal(settlement.status, 200);
  assert.equal((await settlement.json()).values.entries[0].annualCycleStart, startCycle);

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

