const assert = require("node:assert/strict");
const { once } = require("node:events");
const { test } = require("node:test");
const { DateTime } = require("luxon");
const express = require("express");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const { signAdminToken } = require("../../middleware/authenticate-admin");
const Admin = require("../../models/admin.model");

process.env.JWT_SECRET = "synthetic-hr-questionnaire";
process.env.TIME_CLOCK_SECRET = "synthetic-clock-questionnaire";
const routes = require("../../routes/admin/hr-configuration.routes");
const clock = require("../../routes/time-clock.routes");
const Restaurant = require("../../models/restaurant.model");
const Owner = require("../../models/owner.model");
const Employee = require("../../models/employee.model");
const Input = require("../../models/personnel-report-input.model");
const Session = require("../../models/time-clock-session.model");
const Draft = require("../../models/hr-configuration-draft.model");
const Audit = require("../../models/hr-configuration-import.model");
const SkelloImport = require("../../models/skello-import.model");
const { kinds } = require("../../services/employees/hr-configuration-format.service");
const { questionnaireRule } = require("../../services/employees/hr-configuration-draft.service");
const { currentHrModel, hrModel } = require("../../services/employees/hr-convention-model.service");
const { parseXlsxSheets } = require("../../services/dish-card-import.service");
const example = require("../../docs/configurations-rh/les-artistes-limoges.json");

const yes = (value) => ({ status: "confirmed", value });
const unknown = { status: "to_confirm" };
const family = (values) => ({ mode: "on", answers: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, yes(value)])) });
const clockValues = { earlyIn: "planned", lateIn: "planned", earlyOut: "clocked", lateOut: "clocked", roundMinutes: 0, pause: "plannedFallback" };

test("draft answers distinguish unconfigured, unknown, disabled, zero and explicit empty values", () => {
  assert.equal(questionnaireRule("clockRules").status, "unconfigured");
  assert.equal(questionnaireRule("clockRules", { mode: "unknown", answers: {} }).status, "to_confirm");
  assert.deepEqual(questionnaireRule("clockRules", { mode: "off", answers: {} }).values, { enabled: false });
  assert.equal(questionnaireRule("clockRules", family(clockValues)).values.roundMinutes, 0);
  const meals = questionnaireRule("rules", family({ mode: "combined", basis: "days", quantity: 0, amount: null }));
  assert.equal(meals.values.quantity, 0);
  assert.equal(meals.values.amount, null);
  assert.equal(questionnaireRule("rules", family({ mode: "basket", amount: null })).status, "to_confirm");
  assert.equal(questionnaireRule("rules", family({ mode: "combined", basis: "days", quantity: 2 })).status, "to_confirm");
  assert.equal(questionnaireRule("clockRules", { mode: "on", answers: { earlyIn: unknown } }).missing, 6);
  assert.deepEqual(questionnaireRule("rules", family({ mode: "combined", basis: "days", quantity: 2 })).missingFields, ["amount"]);
  assert.deepEqual(questionnaireRule("absenceRules", family({ categories: {} })).missingFields, ["reviewCategories"]);
});

const uri = process.env.GUSTO_CLOCK_TEST_MONGO_URI;
test("owners and admins share resumable drafts, dated import, history and applicable payroll safeguards", {
  skip: uri ? false : "Dedicated loopback MongoDB replica set required",
}, async (t) => {
  const parsed = new URL(uri);
  assert.equal(parsed.hostname, "127.0.0.1");
  assert.equal(parsed.protocol, "mongodb:");
  assert.equal(parsed.username + parsed.password, "");
  assert.equal(parsed.pathname, "/");
  const objectId = () => new mongoose.Types.ObjectId();
  await mongoose.connect(uri, { dbName: `gusto_questionnaire_${objectId()}`, serverSelectionTimeoutMS: 5000 });
  const app = express().use(express.json()).use(routes).use(clock);
  const listener = app.listen(0, "127.0.0.1");
  await once(listener, "listening");
  t.after(async () => {
    listener.close();
    try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
  });
  await Promise.all([Draft.init(), Input.init(), Session.init(), Audit.init()]);
  const [first, second, firstOwner, secondOwner, administrator, employee, profile, importedEmployee, importedProfile] =
    Array.from({ length: 9 }, objectId);
  const tomorrow = DateTime.now().setZone("Europe/Paris").plus({ days: 1 }).startOf("day");
  let opening = tomorrow.plus({ months: 1 }).startOf("month");
  while (opening.weekday !== 1) opening = opening.plus({ months: 1 });
  const day = opening.toISODate();
  const earlier = tomorrow.minus({ days: 3 }).toISODate();
  const hours = (current, hour, minute = 0) => current.set({ hour, minute }).toISO();
  await Promise.all([
    Admin.collection.insertOne({ _id: administrator, role: "admin" }),
    Owner.collection.insertMany([{ _id: firstOwner, firstname: "Propriétaire fictif A" }, { _id: secondOwner, firstname: "Propriétaire fictif B" }]),
    Restaurant.collection.insertMany([
      { _id: first, name: "Restaurant sans import fictif", owner_id: firstOwner, options: { employees: true }, employees: [employee] },
      { _id: second, name: "Restaurant avec import fictif", owner_id: secondOwner, options: { employees: true }, employees: [importedEmployee] },
    ]),
    Employee.collection.insertOne({ _id: employee, firstname: "Camille", lastname: "Fictif", restaurants: [first], accountType: "employee",
      restaurantProfiles: [{ _id: profile, restaurant: first, snapshot: { dateOnPost: new Date(earlier + "T00:00:00Z") },
        employment: { contractualUnit: "week", contractualValue: 35, contractType: "CDI" }, shifts: [tomorrow, opening].map((current) => ({
          _id: objectId(), start: new Date(hours(current, 9)), end: new Date(hours(current, 17)), breakMinutes: 30,
        })) }] }),
  ]);
  await Employee.collection.insertOne({ _id: importedEmployee, firstname: "Morgan", lastname: "Fictif",
    restaurants: [second], accountType: "employee", restaurantProfiles: [{
      _id: importedProfile, restaurant: second, snapshot: { dateOnPost: new Date(earlier + "T00:00:00Z") },
      employment: { contractualUnit: "week", contractualValue: 35, contractType: "CDI" },
      shifts: [tomorrow, opening].map((current) => ({
        _id: objectId(), start: new Date(hours(current, 9)), end: new Date(hours(current, 17)), breakMinutes: 30,
      })),
    }] });
  const ownerBase = (id) => `/restaurants/${id}/hr-configuration`;
  const adminBase = (id) => `/admin/restaurants/${id}/hr-configuration`;
  const auth = (role, id, restaurantId) => jwt.sign({ role, id: String(id), restaurantId: String(restaurantId) }, process.env.JWT_SECRET, { expiresIn: "1h" });
  const firstToken = auth("owner", firstOwner, first);
  const secondToken = auth("owner", secondOwner, second);
  const adminToken = signAdminToken({ _id: administrator, role: "admin" });
  const call = (path, method = "GET", body, token = firstToken) => fetch(`http://127.0.0.1:${listener.address().port}${path}`, {
    method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, ...(body && { body: JSON.stringify(body) }),
  });
  async function json(path, method, body, token, expected = 200) {
    const response = await call(path, method, body, token);
    const data = await response.json();
    assert.equal(response.status, expected, JSON.stringify(data));
    return data;
  }
  const base = ownerBase(first);
  const put = (draft, route = base, token) => json(`${route}/draft`, "PUT", { draft }, token);
  const effects = Object.fromEntries(kinds.map((kind) => [kind, day]));
  const report = `/restaurants/${first}/employees/reports`;
  const clockBase = `/restaurants/${first}/time-clock`;
  const filters = (date) => ({ from: date, to: date, employeeId: String(employee) });
  const excel = async (date) => {
    const response = await call(`${report}/export/excel`, "POST", filters(date));
    if (!response.ok) assert.fail(`Excel ${response.status}: ${await response.text()}`);
    return parseXlsxSheets(Buffer.from(await response.arrayBuffer()), { storedValuesOnly: true });
  };
  const before = await excel(earlier);
  const blank = await json(`${base}/draft`);
  assert.equal(blank.revision, 0);
  assert.equal(blank.needsSetup, true);
  assert.ok(Object.values(blank.statuses).every(({ status }) => status === "unconfigured"));
  assert.equal((await call(`${ownerBase(second)}/draft`)).status, 403);
  assert.equal((await call(`${ownerBase(second)}/draft`, "GET", null, auth("owner", firstOwner, second))).status, 403);
  assert.equal((await call(`${base}/draft`, "GET", null, auth("employee", employee, first))).status, 403);
  assert.equal((await call(`${adminBase(first)}/draft`)).status, 403);
  assert.equal((await call(`${adminBase(first)}/draft`, "GET", null, auth("seller", administrator, first))).status, 403);

  const partial = { clockRules: { mode: "on", answers: { earlyIn: unknown } }, overtime: { mode: "unknown", answers: {} },
    hoursRules: { mode: "off", answers: {} } };
  let saved = await put({ families: partial, step: 3, revision: 0 });
  assert.equal(saved.statuses.hoursRules.status, "not_applicable");
  assert.equal(saved.statuses.clockRules.status, "to_confirm");
  assert.equal(await Input.countDocuments({ restaurant: first }), 0);
  const reopened = await json(`${adminBase(first)}/draft`, "GET", null, adminToken);
  assert.deepEqual([reopened.step, reopened.families], [3, partial]);
  const sameRevision = { families: partial, step: 6, revision: saved.revision };
  const concurrent = await Promise.all([call(`${base}/draft`, "PUT", { draft: sameRevision }),
    call(`${base}/draft`, "PUT", { draft: sameRevision })]);
  assert.deepEqual(concurrent.map((response) => response.status).sort(), [200, 409]);
  saved = await concurrent.find((response) => response.status === 200).json();
  let preview = await json(`${base}/draft/preview`, "POST", { revision: saved.revision, effects });
  assert.deepEqual(preview.rules.filter(({ action }) => action === "apply").map(({ kind }) => kind), ["hoursRules"]);

  async function punch(current, action, hour, minute = 0) {
    return json(`${clockBase}/punch`, "POST", { action, employeeId: String(employee), businessDate: current.toISODate(),
      occurredAt: hours(current, hour, minute), signature: { strokes: [{ points: [{ x: 0.1, y: 0.2 }, { x: 0.5, y: 0.6 }] }] } },
    firstToken, action === "clock_in" ? 201 : 200);
  }
  const tomorrowDay = tomorrow.toISODate();
  await punch(tomorrow, "clock_in", 9);
  const captured = await punch(tomorrow, "clock_out", 17);
  const unresolved = await Session.findById(captured.sessionId).lean();
  const review = (session, sessionId) => call(`${clockBase}/sessions/${sessionId}/review`, "PUT", {
    validated: true, expectedRevision: session.__v, expectedUpdatedAt: session.updatedAt.toISOString(),
  });
  assert.equal((await review(unresolved, captured.sessionId)).status, 409);
  assert.equal((await call(`${clockBase}/register/review`, "POST", filters(tomorrowDay))).status, 409);
  assert.equal((await call(`${report}/export/excel`, "POST", filters(tomorrowDay))).status, 409);
  const issues = await json(`${report}?${new URLSearchParams(filters(tomorrowDay))}`);
  assert.deepEqual(issues.payrollIssues.map(({ kind }) => kind), ["clockRules"]);
  assert.deepEqual(await excel(earlier), before);

  const complete = {
    clockRules: family(clockValues),
    overtime: family({ source: "validated", ordinary: 35, firstEnd: 39, secondEnd: 43, firstRate: 10, secondRate: 20, lastRate: 50,
      complementBand: 10, complementFirstRate: 10, complementLastRate: 25, workdays: 5, creditedAbsences: [], weekdays: null,
      paidLeaveDays: null, nightRate: null, sundayRate: 0, holidayRate: null, countHolidays: false, structuralMonthly: false }),
    hoursRules: family({ start: day, enhanced: false }),
    leaveRules: family({ startMonth: day.slice(0, 7), referenceMonth: 6, unit: "businessDays", excludeHolidays: true,
      preserveCarry: true, assimilated: [], weekdays: null }),
    absenceRules: family({ categories: { paid_leave: { payer: "employer", meal: 0 } }, reviewCategories: true }),
    rules: family({ mode: "combined", basis: "days", quantity: 2, amount: null }),
  };
  const oldToken = preview.token;
  saved = await put({ families: complete, effects, step: 6, revision: saved.revision });
  assert.ok(Object.values(saved.statuses).every(({ status }) => status === "confirmed"));
  assert.equal((await call(`${base}/draft/apply`, "POST", { revision: saved.revision, effects, token: oldToken, confirmed: true })).status, 409);
  preview = await json(`${base}/draft/preview`, "POST", { revision: saved.revision, effects });
  const allowed = { revision: saved.revision, effects, token: preview.token, confirmed: true };
  const applies = await Promise.all([call(`${base}/draft/apply`, "POST", allowed), call(`${base}/draft/apply`, "POST", allowed)]);
  assert.deepEqual(applies.map((response) => response.status).sort(), [200, 409]);
  const { batch } = await applies.find((response) => response.status === 200).json();
  assert.equal(batch.kinds.length, 6);
  assert.equal(await Input.countDocuments({ restaurant: first, employee: null, profile: null }), 6);
  assert.equal(await Input.countDocuments({ restaurant: first, employee }), 0);
  const activePreview = await json(`${base}/draft/preview`, "POST", { revision: saved.revision, effects });
  assert.equal(activePreview.token, null);
  assert.deepEqual(await excel(earlier), before);
  assert.equal((await json(`${base}/history`)).batches[0].id, batch.id);
  assert.equal((await call(`${ownerBase(second)}/${batch.id}/restore`, "POST", { confirmed: true }, secondToken)).status, 404);

  await punch(opening, "clock_in", 9, 13);
  const paid = await punch(opening, "clock_out", 17, 13);
  const session = await Session.findById(paid.sessionId).lean();
  assert.equal(session.clockRule.pause, "plannedFallback");
  assert.equal((await review(session, paid.sessionId)).status, 200);
  const payroll = await json(`${report}?${new URLSearchParams(filters(day))}`);
  assert.deepEqual([payroll.rows[0].values.paid, payroll.rows[0].values.paidBreak, payroll.rows[0].values.mealsDue], [463, 30, 2]);
  const detail = (await excel(day)).find((sheet) => sheet.name === "Détails");
  assert.equal(Math.round(detail.rows[1][detail.rows[0].indexOf("Heures Travaillées (h)")] * 60), 463);

  const clockOnly = { ...example, rules: { clockRules: example.rules.clockRules } };
  async function importSkello(target, effect, configuration = clockOnly) {
    const path = adminBase(target);
    const plan = await json(`${path}/preview`, "POST", { configuration, effect }, adminToken);
    return json(`${path}/apply`, "POST", { configuration, effect, token: plan.token, confirmed: true }, adminToken);
  }
  const caseSkello = structuredClone(clockOnly);
  caseSkello.rules.clockRules.values.earlyIn = "clocked";
  const later = opening.plus({ days: 7 }).toISODate();
  assert.equal((await importSkello(first, later, caseSkello)).batch.kinds[0], "clockRules");
  const afterLaterImport = await json(`${base}/draft`);
  assert.deepEqual(afterLaterImport.families, complete);
  assert.deepEqual(afterLaterImport.scheduled.clockRules.map(({ date }) => date), [day, later]);
  assert.deepEqual(afterLaterImport.scheduled.clockRules.map(({ imported }) => imported), [undefined, true]);
  assert.equal(afterLaterImport.planned.clockRules.date, day);
  assert.equal(afterLaterImport.needsSetup, false);

  const secondImport = (await importSkello(second, day, example)).batch;
  assert.deepEqual(secondImport.kinds, ["clockRules", "rules", "absenceRules", "hoursRules"]);
  await Audit.updateOne({ _id: secondImport.id }, { $unset: { "changes.$[].workflow": 1 } });
  await Audit.collection.insertMany(Array.from({ length: 16 }, (_, index) => ({ restaurant: second, effect: day, actor: "fictif",
    source: { source: "gusto" }, changes: [{ id: `unrelated-${index}`, kind: "rules" }], createdAt: new Date("2030-01-01") })));
  assert.equal((await json(`${ownerBase(second)}/history`, "GET", null, secondToken)).batches.some(({ id }) => id === secondImport.id), false);
  const overSecond = `${ownerBase(second)}/draft`;
  async function reportForImport(date) {
    const query = new URLSearchParams({ from: date, to: date, employeeId: String(importedEmployee) });
    return json(`/restaurants/${second}/employees/reports?${query}`, "GET", null, secondToken);
  }
  const beforeEffect = await reportForImport(tomorrowDay);
  assert.equal(beforeEffect.canConfigure, true);
  assert.notEqual(beforeEffect.rows[0].values.mealsDue, 2);
  assert.equal((await reportForImport(day)).rows[0].values.mealsDue, 2);
  const imported = await json(overSecond, "GET", null, secondToken);
  assert.deepEqual(imported.missingKinds, ["overtime", "leaveRules"]);
  assert.deepEqual(imported.active, {});
  assert.deepEqual(imported.families, {});
  assert.equal(imported.revision, 0);
  assert.equal(await Draft.exists({ _id: second }), null);
  for (const [kind, version] of Object.entries(imported.planned)) {
    assert.deepEqual(version.values, example.rules[kind].values);
    assert.equal(version.date, day);
    assert.equal(version.imported, true);
  }
  assert.deepEqual(imported.prefill.clockRules, family(clockValues));
  assert.deepEqual(imported.prefill.rules, family({ mode: "combined", basis: "days", quantity: 2, amount: null }));
  assert.equal(imported.prefill.hoursRules.mode, "off");
  assert.deepEqual(imported.prefill.absenceRules.answers.categories.value, example.rules.absenceRules.values.categories);

  const existingDraft = { clockRules: family({ ...clockValues, earlyIn: "clocked" }),
    rules: family({ mode: "combined", basis: "days", quantity: 9, amount: 4 }),
    overtime: { ...complete.overtime, answers: { ...complete.overtime.answers, source: yes("hybrid") } } };
  const importedInputs = await Input.find({ restaurant: second }).sort({ _id: 1 }).lean();
  const afterSkello = await put({ families: existingDraft, step: 6, revision: 0 }, ownerBase(second), secondToken);
  assert.deepEqual(afterSkello.families, existingDraft);
  assert.deepEqual(afterSkello.prefill, imported.prefill);
  assert.deepEqual((await Draft.findById(second).lean()).intents, { overtime: tomorrowDay });
  assert.deepEqual(await Input.find({ restaurant: second }).sort({ _id: 1 }).lean(), importedInputs);

  const supplement = await json(`${overSecond}/preview`, "POST", { revision: afterSkello.revision, effects }, secondToken);
  assert.deepEqual(supplement.rules.filter(({ preserved }) => preserved).map(({ kind }) => kind),
    ["clockRules", "rules", "absenceRules", "hoursRules"]);
  assert.deepEqual(supplement.rules.filter(({ action }) => action === "apply").map(({ kind }) => kind), ["overtime"]);
  const explicit = await json(`${overSecond}/preview`, "POST", { revision: afterSkello.revision, effects, editableKinds: ["rules"] }, secondToken);
  assert.match(explicit.rules.find(({ kind }) => kind === "rules").reason, /sera remplacée après confirmation/);
  assert.equal((await call(`${overSecond}/apply`, "POST",
    { revision: afterSkello.revision, effects, token: supplement.token, confirmed: true, editableKinds: ["rules"] }, secondToken)).status, 409);
  const add = await json(`${overSecond}/apply`, "POST", { revision: afterSkello.revision, effects, token: supplement.token, confirmed: true }, secondToken);
  assert.deepEqual(add.batch.kinds, ["overtime"]);
  assert.deepEqual(await Input.find({ restaurant: second, kind: { $ne: "overtime" } }).sort({ _id: 1 }).lean(), importedInputs);
  assert.deepEqual((await json(overSecond, "GET", null, secondToken)).missingKinds, ["leaveRules"]);
  assert.equal((await reportForImport(day)).rows[0].values.mealsDue, 2);
  const currentMonth = tomorrow.minus({ days: 1 }).toFormat("yyyy-MM");
  await Input.create({ _id: `${second}:restaurant:rules:${currentMonth}`, restaurant: second, kind: "rules", date: currentMonth,
    values: { ...example.rules.rules.values, quantity: 1 }, revision: 1, updatedBy: String(administrator) });
  const withActiveMeals = await json(overSecond, "GET", null, secondToken);
  assert.deepEqual([withActiveMeals.active.rules.date, withActiveMeals.active.rules.values.quantity], [`${currentMonth}-01`, 1]);
  assert.deepEqual([withActiveMeals.planned.rules.date, withActiveMeals.planned.rules.values.quantity], [day, 2]);
  assert.equal(withActiveMeals.active.rules.imported, undefined);
  assert.equal(withActiveMeals.planned.rules.imported, true);
  assert.equal(withActiveMeals.prefill.rules.answers.quantity.value, 2);
  assert.equal((await json(`${base}/${batch.id}/restore`, "POST", { confirmed: true })).batch.canRestore, false);
  assert.equal(await Input.countDocuments({ restaurant: first }), 1);

  await t.test("an explicit absence-rule disablement is visible after programming and survives legacy storage", async () => {
    const restaurantId = objectId();
    await Restaurant.collection.insertOne({ _id: restaurantId, name: "Désactivation fictive", owner_id: firstOwner, options: { employees: true } });
    const route = ownerBase(restaurantId);
    const owner = auth("owner", firstOwner, restaurantId);
    const data = await put({ revision: 0, step: 6, effects, families: { absenceRules: { mode: "off", answers: {} } } }, route, owner);
    const preview = await json(`${route}/draft/preview`, "POST", { revision: data.revision, effects }, owner);
    const { batch } = await json(`${route}/draft/apply`, "POST", { revision: data.revision, effects, token: preview.token, confirmed: true }, owner);
    const key = `${restaurantId}:restaurant:absenceRules:${day}`;
    const empty = { categories: {} };
    assert.deepEqual((await Input.findById(key).lean()).values, empty);
    assert.deepEqual((await Audit.findById(batch.id).lean()).changes[0].after.values, empty);
    const scheduled = async () => (await json(`${route}/draft`, "GET", null, owner)).planned.absenceRules;
    assert.deepEqual(await scheduled(), { date: day, values: empty });

    await Input.collection.updateOne({ _id: key }, { $unset: { values: "" } });
    await Audit.collection.updateOne({ _id: new mongoose.Types.ObjectId(batch.id) }, { $unset: { "changes.0.after.values": "" } });
    assert.deepEqual(await scheduled(), { date: day, values: empty });
    await json(`${route}/${batch.id}/restore`, "POST", { confirmed: true }, owner);
    assert.equal(await scheduled(), undefined);
  });

  await t.test("HCR stays a draft until confirmation, retains its version and preserves imported records", async (hcrTest) => {
    const newRestaurant = objectId();
    const newOwner = objectId();
    await Owner.collection.insertOne({ _id: newOwner, firstname: "Propriétaire fictif HCR" });
    await Restaurant.collection.insertOne({ _id: newRestaurant, name: "Restaurant fictif HCR", owner_id: newOwner, options: { employees: true } });
    const route = ownerBase(newRestaurant);
    const owner = auth("owner", newOwner, newRestaurant);
    const oldRules = await Input.create({ _id: `${newRestaurant}:restaurant:rules:${currentMonth}`, restaurant: newRestaurant,
      kind: "rules", date: currentMonth, values: { mode: "indemnities", basis: "days", amount: 4.5, quantity: 2 }, revision: 1, updatedBy: "fictif" });
    const openingBalance = await Input.create({ _id: `${newRestaurant}:test:leave:${earlier}`, restaurant: newRestaurant,
      employee: importedEmployee, profile: importedProfile, kind: "leave", date: earlier, source: "skello",
      values: { previousBalance: 8, currentBalance: 3 }, revision: 1, updatedBy: "fictif" });
    await SkelloImport.create({ restaurant: newRestaurant, from: earlier, to: earlier, status: "complete", mode: "workforce",
      fingerprint: "synthetic-hcr-history", scope: "month", summary: {}, actor: "fictif" });
    const setup = { path: "simplified", convention: "hcr", modelVersion: currentHrModel.version };
    let data = await put({ setup, revision: 0, step: 0, families: {}, effects }, route, owner);
    assert.deepEqual(data.setup, setup);
    assert.equal(data.model.version, hrModel(setup.modelVersion).version);
    assert.equal(data.statuses.clockRules.status, "unconfigured");
    assert.equal(data.missingKinds.includes("rules"), false);
    assert.deepEqual(data.migration, { lastImport: { from: earlier, to: earlier }, importedLeaveThrough: earlier });
    assert.deepEqual((await Draft.findById(newRestaurant).lean()).intents, {});
    assert.deepEqual(await Input.find({ restaurant: newRestaurant }).sort({ kind: 1 }).lean(), [openingBalance.toObject(), oldRules.toObject()]);

    const proposal = Object.fromEntries(Object.entries(data.model.families.clockRules.gusto)
      .map(([key, value]) => [key, { ...yes(value), origin: "model" }]));
    const selected = { ...proposal, roundMinutes: yes(5) };
    const body = { setup: { ...setup, path: "custom" }, revision: data.revision, step: 6, effects,
      families: { clockRules: { mode: "on", answers: selected } } };
    const forged = structuredClone(body);
    forged.families.clockRules.answers.pause.value = "plannedMinimum";
    await json(`${route}/draft`, "PUT", { draft: forged }, owner, 400);
    data = await put(body, route, owner);
    data = await json(`${route}/draft`, "GET", null, owner);
    assert.deepEqual(data.families.clockRules.answers, selected);
    assert.deepEqual(data.setup, { ...setup, path: "custom" });
    await json(`${route}/draft`, "PUT", { draft: { ...body, revision: data.revision,
      setup: { path: "custom", convention: "other", modelVersion: null }, families: {} } }, owner, 409);
    const plan = await json(`${route}/draft/preview`, "POST", { revision: data.revision, effects }, owner);
    assert.equal(plan.rules.find(({ kind }) => kind === "rules").preserved, true);
    assert.deepEqual(plan.rules.filter(({ action }) => action === "apply").map(({ kind }) => kind), ["clockRules"]);
    assert.match(plan.rules.find(({ kind }) => kind === "clockRules").rule.review.reason, /hcr-2026-12-08\.1/);
    const application = { revision: data.revision, effects, token: plan.token };
    await json(`${route}/draft/apply`, "POST", { ...application, confirmed: false }, owner, 400);
    const applied = await json(`${route}/draft/apply`, "POST", { ...application, confirmed: true }, owner);
    assert.deepEqual(applied.batch.kinds, ["clockRules"]);
    assert.equal((await json(`${route}/draft`, "GET", null, owner)).planned.clockRules.values.roundMinutes, 5);
    assert.deepEqual(await Input.findById(oldRules.id).lean(), oldRules.toObject());
    assert.deepEqual(await Input.findById(openingBalance.id).lean(), openingBalance.toObject());

    await hcrTest.test("publishing a second model only changes the proposal for new setups", async () => {
      const [inProgress, fresh] = [objectId(), objectId()];
      await Restaurant.collection.insertMany([inProgress, fresh].map((_id) => ({
        _id, name: "Restaurant fictif, validation des versions", owner_id: newOwner, options: { employees: true },
      })));
      const draftPath = require.resolve("../../services/employees/hr-configuration-draft.service");
      const modelsPath = require.resolve("../../services/employees/hr-convention-model.service");
      const originalService = require.cache[draftPath];
      const originalModels = require.cache[modelsPath].exports;
      const access = (id) => ({ restaurantId: String(id), ownerId: String(newOwner), actor: String(newOwner) });
      const draftData = (setup, answers) => ({ setup, revision: 0, step: 0, effects, families: { clockRules: { mode: "on", answers } } });
      const oldDraft = await originalService.exports.saveDraft({ ...access(inProgress), draft: draftData(setup, proposal) });
      const oldData = await originalService.exports.draftOverview(access(newRestaurant));
      const snapshot = () => Promise.all([
        Input.find({ restaurant: newRestaurant }).sort({ _id: 1 }).lean(),
        SkelloImport.find({ restaurant: newRestaurant }).sort({ _id: 1 }).lean(),
        Audit.find({ restaurant: newRestaurant }).sort({ _id: 1 }).lean(),
        Draft.find({ _id: { $in: [newRestaurant, inProgress] } }).sort({ _id: 1 }).lean(),
      ]);
      const before = await snapshot();
      const secondModel = structuredClone(currentHrModel);
      secondModel.version = "hcr-test-version-2";
      secondModel.families.clockRules.gusto.roundMinutes = 10;

      // Reload the service as a new release would, with the old model still in the catalog.
      require.cache[modelsPath].exports = { ...originalModels, currentHrModel: secondModel,
        hrModel: (version) => version === secondModel.version ? secondModel : originalModels.hrModel(version) };
      delete require.cache[draftPath];
      try {
        const latest = require(draftPath);
        assert.deepEqual(await latest.draftOverview(access(newRestaurant)), oldData);
        const resumed = await latest.draftOverview(access(inProgress));
        assert.deepEqual(resumed, oldDraft);
        const oldPreview = await latest.previewDraft({ ...access(inProgress), revision: resumed.revision, effects });
        assert.equal(oldPreview.rules.find(({ kind }) => kind === "clockRules").rule.values.roundMinutes, 0);

        const freshOverview = await latest.draftOverview(access(fresh));
        assert.equal(freshOverview.model.version, secondModel.version);
        assert.equal(freshOverview.model.families.clockRules.gusto.roundMinutes, 10);
        assert.equal(await Input.countDocuments({ restaurant: fresh }), 0);
        const newDraft = await latest.saveDraft({ ...access(fresh), draft: draftData(
          { ...setup, modelVersion: secondModel.version }, { ...proposal, roundMinutes: { ...yes(10), origin: "model" } }) });
        const newPreview = await latest.previewDraft({ ...access(fresh), revision: newDraft.revision, effects });
        assert.equal(newPreview.rules.find(({ kind }) => kind === "clockRules").rule.values.roundMinutes, 10);
        await latest.applyDraft({ ...access(fresh), revision: newDraft.revision, effects, token: newPreview.token, confirmed: true });
        const programmed = (await latest.draftOverview(access(fresh))).planned.clockRules;
        assert.deepEqual([programmed.date, programmed.values.roundMinutes], [day, 10]);
        assert.deepEqual(await snapshot(), before);
      } finally {
        require.cache[modelsPath].exports = originalModels;
        require.cache[draftPath] = originalService;
      }
    });
  });
});
