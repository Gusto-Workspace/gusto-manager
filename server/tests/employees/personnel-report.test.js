const assert = require("node:assert/strict");
const { test } = require("node:test");
const { DateTime } = require("luxon");
const { buildPersonnelReport, validateReportFilters } = require("../../services/employees/personnel-report.service");
const { buildPersonnelReportWorkbook } = require("../../services/excel/render-personnel-report-workbook.service");
const { parseXlsxSheets } = require("../../services/dish-card-import.service");
const { calculateLeaveCounter } = require("../../services/employees/personnel-report-counters.service");
const { validateValues, validInputDate, withStoredMealAmount, calculateReportMeals, planningHourlyCost } = require("../../services/employees/personnel-report-pay.service");

const date = (value) => DateTime.fromISO(value, { zone: "Europe/Paris" }).toJSDate();
const restaurant = { name: "Restaurant fictif", opening_hours: [] };
const restaurantId = "fixture-restaurant";
const employeeId = "fixture-employee";

function profileEmployee(shifts = [], leaveRequests = [], employment = {}) {
  return {
    _id: employeeId, firstname: "Ari", lastname: "=2+2",
    restaurantProfiles: [{ _id: "fixture-profile", restaurant: restaurantId, snapshot: { post: "Cuisine", dateOnPost: date("2026-11-02") },
      shifts, leaveRequests, employment }],
  };
}

function session(id, start, end, overrides = {}) {
  return { _id: id, employee: employeeId, clockInAt: date(start), clockOutAt: date(end), status: "closed", breaks: [], ...overrides };
}

function report({ from = "2026-11-01", to = "2026-11-30", employee, sessions = [], attendance = [], planningDays = [],
  inputs = [], asOf = "2026-12-01", ...filters } = {}) {
  return buildPersonnelReport({ restaurant, restaurantId, employees: employee ? [employee] : [],
    sessions, attendance, planningDays, filters: { from, to, ...filters }, inputs, asOf, detail: true });
}

test("the historical bridge continues January accrual without writing a new January opening", () => {
  const normal = { startMonth: "2027-01", unit: "businessDays", referenceMonth: 6, excludeHolidays: false,
    preserveCarry: true, assimilated: ["paid_leave"], weekdays: null };
  const future = { date: "2027-01-01", values: normal };
  const historical = { date: "2026-12-01", values: { ...normal, startMonth: "2026-12" },
    leaveBackfill: { next: future.date, acquisition: normal.startMonth } };
  const params = { versions: [future, historical], snapshots: new Map([["2026-11-30", { previousBalance: 3, currentBalance: 4 }]]),
    contractStart: "2026-10-01", reportEnd: "2027-01-31", asOf: "2027-01-31",
    shifts: [{ start: date("2026-12-02T09:00") }, { start: date("2027-01-05T09:00") }], isHoliday: () => false,
    absences: [{ type: "paid_leave", unit: "full", start: date("2026-12-14"), end: date("2026-12-15") }] };
  const { status, balance } = calculateLeaveCounter(params);
  assert.equal(status, "automatic");
  assert.equal(balance.previousUsed, 1);
  assert.equal(balance.currentAcquired, 9);
  assert.equal(balance.leaveAvailable, 11);
  const changedUnit = { ...future, values: { ...normal, unit: "workdays" } };
  assert.equal(calculateLeaveCounter({ ...params, versions: [changedUnit, historical] }).status, "needsOpening");
});

test("an imported opening supports accrual from its own date without inventing a contract start", () => {
  const employee = profileEmployee(workWeek("2026-11-02", [7]), [], { contractualUnit: "week", contractualValue: 21 });
  delete employee.restaurantProfiles[0].snapshot.dateOnPost;
  const rule = { startMonth: "2026-11", referenceMonth: 6, unit: "businessDays", excludeHolidays: false,
    preserveCarry: true, assimilated: ["paid_leave"], weekdays: null };
  const opening = { ...input("leave", "2026-10-31", { previousBalance: 3, currentBalance: 4 }), source: "skello" };
  const inputs = [input("leaveRules", "2026-11-01", rule), opening];
  const { values, leaveStatus } = report({ employee, inputs }).rows[0];
  assert.equal(values.contractStart, null);
  assert.equal(values.weeklyHours, 21);
  assert.equal(values.currentBalance, 6.5);
  assert.equal(values.leaveAvailable, 9.5);
  assert.equal(leaveStatus, "automatic");
  assert.equal(report({ employee, inputs: inputs.slice(0, 1) }).rows[0].leaveStatus, "missingContract");
});

test("non-professional sickness accrues two days for a full month and leaves an unknown fraction unresolved", () => {
  const rules = { startMonth: "2026-11", referenceMonth: 6, unit: "businessDays", excludeHolidays: false,
    preserveCarry: true, assimilated: ["sick_leave"], weekdays: null };
  const params = { versions: [{ date: "2026-11-01", values: rules }], contractStart: "2026-11-01",
    reportEnd: "2026-11-30", asOf: "2026-12-01", shifts: [], contractMinutes: 0, isHoliday: () => false };
  const full = { type: "sick_leave", unit: "full", start: date("2026-11-01"), end: date("2026-12-01") };
  assert.equal(calculateLeaveCounter({ ...params, absences: [full] }).balance.currentAcquired, 2);
  const hours = { type: "sick_leave", unit: "custom", start: date("2026-11-03T08:00"), end: date("2026-11-03T10:00") };
  assert.deepEqual(calculateLeaveCounter({ ...params, absences: [hours] }), { status: "unknownDuration" });
});
test("a report without collective rules exports available data and leaves payroll variables empty", () => {
  const employee = profileEmployee([{ _id: "shift", start: date("2026-11-03T08:00"), end: date("2026-11-03T12:00") }]);
  const result = report({ employee });
  const sheets = parseXlsxSheets(buildPersonnelReportWorkbook(result));
  const rows = sheets[0].rows;
  assert.equal(sheets.length, 5);
  assert.equal(rows[3][rows[2].indexOf("Repas Dûs")], "");
  assert.ok(result.rows[0].notes.some(({ section }) => section === "rules"));
  assert.equal(result.rows[0].values.planned, 240);
  assert.ok(sheets.find(({ name }) => name === "Détails").rows.some((row) => row.includes("À vérifier")));
});

test("the declared hourly rate is not labelled as a mean or as a verified contractual rate in the workbook", () => {
  const result = report({ employee: profileEmployee(), inputs: [input("contract", "-", { hourlyRate: 14.25 })] });
  const salary = result.groups.find(({ id }) => id === "salary");
  const rate = salary.columns.find(({ key }) => key === "hourlyRate");
  assert.equal(rate.label, "Taux horaire brut renseigné (€)");
  assert.match(rate.hint, /ancien import peut contenir un taux moyen/);
  assert.equal(result.rows[0].values.hourlyRate, 14.25);
  const [summary] = parseXlsxSheets(buildPersonnelReportWorkbook(result));
  assert.equal(summary.rows[3][summary.rows[2].indexOf(rate.label)], 14.25);
  assert.ok(!summary.rows[2].some((label) => /taux horaire brut moyen/i.test(label)));
  assert.ok(!result.rows[0].notes.some(({ message }) => /taux horaire|rémunération de référence/i.test(message)));
});

test("a Skello period average applies only to the same report period", () => {
  const employee = profileEmployee([], [], { contractualUnit: "week", contractualValue: 35 });
  const from = "2026-11-01", to = "2026-11-30";
  const source = input("historicalWork", to, { source: "skello", version: 2, period: { from, to },
    summary: { averageHourlyRate: 16.25 } });
  const baseRate = input("contract", "-", { hourlyRate: 14.25 });
  const run = (range) => report({ employee, inputs: [source, baseRate], ...range }).rows[0];
  assert.equal(run({ from, to }).values["skello:averageHourlyRate"], 16.25);
  const combined = run({ from: "2026-10-01", to });
  assert.equal(combined.values["skello:averageHourlyRate"], undefined);
  assert.equal(combined.values.hourlyRate, 14.25);
  assert.ok(!combined.notes.some(({ message }) => /taux horaire brut moyen.*valider/i.test(message)));
});

test("a dated pay amendment retains both known rates without supplying a period average", () => {
  const employee = profileEmployee([], [], { contractualUnit: "week", contractualValue: 35 });
  const rate = { hourlyRate: 16, until: null, label: "Nouveau taux" };
  assert.equal(validateValues("amendment", rate, "2026-11-15")?.hourlyRate, 16);
  const inputs = [
    input("contract", "-", { hourlyRate: 14.5 }),
    input("amendment", "2026-11-15", rate),
  ];
  const run = (range) => report({ employee, inputs, ...range });
  assert.equal(run({ to: "2026-11-14" }).rows[0].values.hourlyRate, 14.5);
  assert.equal(run({ from: "2026-11-15" }).rows[0].values.hourlyRate, 16);
  const combined = run({});
  assert.equal(combined.rows[0].values.hourlyRate, null);
  assert.equal(combined.rows[0].values.weeklyHours, 35);
  assert.deepEqual(combined.rows[0].contractRates.map(({ hourlyRate }) => hourlyRate), [14.5, 16]);
  const [, card, details] = parseXlsxSheets(buildPersonnelReportWorkbook(combined));
  assert.ok(card.rows.flat().includes(14.5));
  assert.ok(card.rows.flat().includes(16));
  const info = combined.rows[0].notes.find(({ message }) => message.startsWith("Plusieurs taux horaires bruts"));
  assert.equal(info?.level, "info");
  assert.match(info.message, /taux horaire brut moyen indisponible/i);
  assert.ok(details.rows.some((row) => row[9] === "Information" && row[16] === info.message));
});

test("contract notes distinguish missing terms from a known monthly volume and salary", () => {
  const from = "2026-11-02", to = "2026-11-08";
  const inputs = [input("overtime", from, { ...overtimeRules, source: "planning" })];
  const employee = (employment) => profileEmployee(workWeek(from, [7]), [], employment);
  const run = (employment, terms = {}) => report({ employee: employee(employment), from, to,
    inputs: [...inputs, input("contract", "-", terms)] });
  const missing = run({ contractType: "CDI" });
  assert.equal(missing.rows[0].weekStatus["2026-W45"].missingContractVolume, true);
  const missingMessages = missing.rows[0].notes.filter(({ message }) => /volume hebdomadaire|rémunération de référence/i.test(message));
  assert.equal(missingMessages.length, 2);
  assert.ok(missingMessages.every(({ level }) => level !== "info"));
  const [, , missingDetails] = parseXlsxSheets(buildPersonnelReportWorkbook(missing));
  assert.ok(missingMessages.every(({ message }) => missingDetails.rows.some((row) => row[9] === "À vérifier" && row[16] === message)));

  const monthly = run({ contractType: "CDI", contractualUnit: "month", contractualValue: 151.67 }, { grossSalary: 2300 });
  const [{ notes, values, weekStatus }] = monthly.rows;
  assert.equal(values.weeklyHours, null);
  assert.equal(values.monthlyHours, 151.67);
  assert.equal(weekStatus["2026-W45"].missingContractVolume, false);
  assert.equal(weekStatus["2026-W45"].monthlyContractVolume, true);
  assert.ok(!notes.some(({ message }) => /à renseigner|taux horaire brut moyen/i.test(message) && /hebdomadaire|rémunération|taux horaire/i.test(message)));
  const info = notes.find(({ message }) => message.startsWith("Le volume contractuel est exprimé au mois"));
  assert.equal(info?.level, "info");
  const [, , monthlyDetails] = parseXlsxSheets(buildPersonnelReportWorkbook(monthly));
  assert.ok(monthlyDetails.rows.some((row) => row[9] === "Information" && row[16] === info.message));
});

test("a dated salary amendment preserves the previous monthly salary and leaves a mixed period unknown", () => {
  const employee = profileEmployee([], [], { contractualUnit: "week", contractualValue: 35, contractType: "CDI" });
  const amendment = { grossSalary: 2400, until: null, label: "Augmentation" };
  assert.equal(validateValues("amendment", amendment, "2026-11-15")?.grossSalary, 2400);
  const inputs = [input("contract", "-", { grossSalary: 2200 }), input("amendment", "2026-11-15", amendment)];
  const run = (from, to) => report({ employee, inputs, from, to });
  assert.equal(run("2026-11-02", "2026-11-14").rows[0].values.grossSalary, 2200);
  const after = run("2026-11-15", "2026-11-30");
  assert.equal(after.rows[0].values.grossSalary, 2400);
  const mixed = run("2026-11-02", "2026-11-30");
  assert.equal(mixed.rows[0].values.grossSalary, null);
  const [summary] = parseXlsxSheets(buildPersonnelReportWorkbook(after));
  assert.equal(summary.rows[3][summary.rows[2].indexOf("Salaire Mensuel Brut (€)")], 2400);
});

test("the contractual monthly reference converts a stable weekly contract even in a partial report", () => {
  for (const [weekly, monthly] of [[35, 151.67], [39, 169], [24, 104]]) {
    const employee = profileEmployee([], [], { contractualUnit: "week", contractualValue: weekly, contractType: "CDI" });
    const data = report({ employee, from: "2026-11-07", to: "2026-11-10" });
    assert.equal(data.rows[0].values.monthlyHours, monthly);
    const [summary] = parseXlsxSheets(buildPersonnelReportWorkbook(data));
    assert.equal(summary.rows[3][summary.rows[2].indexOf("Volume Horaire Mensuel (h)")], monthly);
  }
});

test("a dated amendment applies its complete terms only from its effective day", () => {
  const { planContractChange } = require("../../services/employees/employee-contract.service");
  const legacy = { start: "2026-11-02", end: null, contractType: "CDI", post: "Cuisine", weeklyHours: 35, grossSalary: 2200 };
  const change = planContractChange({ legacy, periods: [], amendments: [], today: "2026-11-10" }, {
    mode: "amendment", date: "2026-11-16", changes: { weeklyHours: 39, monthlyHours: 169, grossSalary: 2500, post: "Chef" },
  });
  const employee = profileEmployee([], [], { contractualUnit: "week", contractualValue: 35, contractType: "CDI" });
  const inputs = [input("contract", "-", { grossSalary: 2200 }), ...change.writes.map(({ kind, date, values }) => input(kind, date, values))];
  const run = (day) => report({ employee, inputs, from: day, to: day }).rows[0].values;
  assert.deepEqual([run("2026-11-15").weeklyHours, run("2026-11-15").grossSalary, run("2026-11-15").post], [35, 2200, "Cuisine"]);
  assert.deepEqual([run("2026-11-16").weeklyHours, run("2026-11-16").grossSalary, run("2026-11-16").post], [39, 2500, "Chef"]);
  assert.equal(run("2026-11-16").monthlyHours, 169);
  const result = report({ employee, inputs, from: "2026-11-15", to: "2026-11-16" });
  const [mixed] = result.rows;
  assert.equal(mixed.values.weeklyHours, null);
  assert.deepEqual(mixed.contractRates.map(({ grossSalary, weeklyHours, post }) => [grossSalary, weeklyHours, post]),
    [[2200, 35, "Cuisine"], [2500, 39, "Chef"]]);
  assert.ok(!mixed.notes.some(({ message }) => /volume hebdomadaire.*renseigner/i.test(message)));
  const info = mixed.notes.find(({ message }) => message.startsWith("Plusieurs volumes contractuels"));
  assert.equal(info?.level, "info");
  const [summary, , details] = parseXlsxSheets(buildPersonnelReportWorkbook(result));
  assert.equal(summary.rows[3][2] ?? "", "");
  assert.ok(details.rows.some((row) => row[9] === "Information" && row[16] === info.message));
});

test("a new contract closes an overlapping previous contract only after explicit confirmation", () => {
  const { planContractChange } = require("../../services/employees/employee-contract.service");
  const state = { legacy: null, today: "2026-11-10", amendments: [], periods: [{ date: "2026-09-01",
    values: { contractType: "CDD", end: "2026-11-30", weeklyHours: 35, hourlyRate: 14 } }] };
  const request = { mode: "new", date: "2026-11-16", changes: { contractType: "CDI", end: null } };
  assert.throws(() => planContractChange(state, request), { status: 409 });
  const change = planContractChange(state, { ...request, closePrevious: true });
  assert.equal(change.writes[0].values.end, "2026-11-15");
  assert.equal(change.writes[0].values.contractType, "CDD");
  assert.equal(change.writes[1].values.contractType, "CDI");
  assert.equal(change.writes[1].values.weeklyHours, 35);
  assert.equal(change.writes[1].values.hourlyRate, 14);
  assert.equal(change.writes[1].values.end, null);
});

test("a legacy contract already superseded by a dated contract does not block a future renewal", () => {
  const { planContractChange } = require("../../services/employees/employee-contract.service");
  const legacy = { start: "2026-09-01", contractType: "CDI", weeklyHours: 35, end: null };
  const periods = [{ date: "2026-11-10", values: { contractType: "CDD", weeklyHours: 24, end: null } }];
  const plan = planContractChange({ legacy, periods, amendments: [], today: "2026-11-20" },
    { mode: "new", date: "2027-01-03", changes: {}, closePrevious: true });
  assert.deepEqual(plan.writes.map(({ kind, date, values }) => [kind, date, values.end, values.contractType, values.weeklyHours]), [
    ["contractPeriod", "2026-11-10", "2027-01-02", "CDD", 24],
    ["contractPeriod", "2027-01-03", null, "CDD", 24],
  ]);
});

test("contract corrections reject occupied dates and edit tokens identify the day displayed", () => {
  const { planContractChange, contractState } = require("../../services/employees/employee-contract.service");
  const periods = [
    { _id: "later", kind: "contractPeriod", date: "2026-11-10", revision: 1, values: { contractType: "CDI", weeklyHours: 35, end: null } },
    { _id: "earlier", kind: "contractPeriod", date: "2026-11-02", revision: 1, values: { contractType: "CDD", weeklyHours: 24, end: "2026-11-11" } },
  ];
  assert.throws(() => planContractChange({ legacy: null, periods, amendments: [], today: "2026-11-09" }, {
    mode: "correction", target: { kind: "contractPeriod", date: "2026-11-02" }, changes: { start: "2026-11-10" },
  }), { status: 409 });
  const stateBefore = contractState({}, { _id: "profile" }, periods, "2026-11-09");
  const stateAfter = contractState({}, { _id: "profile" }, periods, "2026-11-10");
  assert.notEqual(stateBefore.token, stateAfter.token);
});

test("dated transport changes preserve the amount in earlier reports", () => {
  const { planContractChange } = require("../../services/employees/employee-contract.service");
  const employee = profileEmployee([], [], { contractualUnit: "week", contractualValue: 35, contractType: "CDI" });
  const plan = planContractChange({ legacy: { start: "2026-11-02", contractType: "CDI", weeklyHours: 35, transport: 25 },
    periods: [], amendments: [], today: "2026-11-10" }, { mode: "amendment", date: "2026-11-18", changes: { transport: 35 } });
  const inputs = [input("contract", "-", { transport: 25 }),
    ...plan.writes.map(({ kind, date, values }) => input(kind, date, values))];
  const run = (from, to = from) => report({ employee, inputs, from, to }).rows[0].values.transport;
  assert.equal(run("2026-11-17"), 25);
  assert.equal(run("2026-11-18"), 35);
  assert.equal(run("2026-11-17", "2026-11-18"), null);
});

test("successive contracts keep dates, volumes and rates across a gap in the same week", () => {
  const first = { contractType: "CDD", end: "2026-11-03", weeklyHours: 35, hourlyRate: 14.5, grossSalary: 2200 };
  const second = { contractType: "CDI", end: null, weeklyHours: 25, hourlyRate: 16, grossSalary: 1720 };
  assert.deepEqual(validateValues("contractPeriod", first, "2026-11-02"), first);
  const employee = profileEmployee(workWeek("2026-11-02", [7, 7, 0, 5, 5]), [],
    { contractualUnit: "week", contractualValue: 25, contractType: "CDI" });
  const inputs = [
    input("contractPeriod", "2026-11-02", first),
    input("contractPeriod", "2026-11-05", second),
    input("amendment", "2026-11-03", { weeklyHours: 30, hourlyRate: 15 }),
    input("overtime", "2026-11-02", { ...overtimeRules, source: "planning" }),
  ];
  const data = report({ employee, inputs, from: "2026-11-02", to: "2026-11-08" });
  const [row] = data.rows;
  assert.equal(row.weeklyHours["2026-W45"].contractWeek, 1380);
  assert.equal(row.values.monthlyHours, null);
  assert.equal(row.values.hourlyRate, null);
  assert.equal(row.values.grossSalary, null);
  assert.deepEqual(row.contractRates.map(({ hourlyRate }) => hourlyRate), [14.5, 15, 16]);
  const secondReport = report({ employee, inputs, from: "2026-11-05", to: "2026-11-08" });
  assert.equal(secondReport.rows[0].values.monthlyHours, 108.33);
  assert.equal(secondReport.rows[0].values.grossSalary, 1720);
  const [, details] = parseXlsxSheets(buildPersonnelReportWorkbook(data));
  assert.ok(details.rows.flat().includes("CDD"));
  assert.ok(details.rows.flat().includes(16));
});

test("adding an ended historical contract preserves a legacy contract with a later explicit start", () => {
  const employee = profileEmployee([], [], { contractualUnit: "week", contractualValue: 35, contractType: "CDI" });
  employee.restaurantProfiles[0].snapshot.dateOnPost = date("2026-11-05");
  const inputs = [input("contractPeriod", "2026-11-02", { contractType: "CDD", end: "2026-11-03", weeklyHours: 24, hourlyRate: 14 }),
    input("contract", "-", { hourlyRate: 15, grossSalary: 2275 })];
  const run = (from, to = from) => report({ employee, inputs, from, to }).rows[0];
  assert.equal(run("2026-11-04").values.weeklyHours, null);
  assert.deepEqual(run("2026-11-05", "2026-11-06").contractRates.map(({ hourlyRate }) => hourlyRate), [15]);
  assert.equal(run("2026-11-05").values.monthlyHours, 151.67);
  assert.equal(run("2026-11-05").values.grossSalary, 2275);
});

test("planning pause settings are optional and validated independently of the overtime bands", () => {
  const plannedPause = { afterMinutes: 360, durationMinutes: 20 };
  assert.deepEqual(validateValues("overtime", { enabled: false, plannedPause }), { enabled: false, plannedPause });
  assert.equal(validateValues("overtime", { enabled: false, plannedPause: { ...plannedPause, afterMinutes: 0 } }), null);
  assert.equal(validateValues("overtime", { enabled: false, plannedPause: { ...plannedPause, durationMinutes: 360 } }), null);
  assert.deepEqual(validateValues("overtime", { enabled: false, plannedPause: null }), { enabled: false, plannedPause: null });
});

test("estimated employer costs accept a zero rate and use a declared contract base", () => {
  assert.equal(planningHourlyCost({ hourlyRate: 15, grossSalary: 3000, monthlyContractHours: 150 }, 25), 18.75);
  assert.equal(planningHourlyCost({ grossSalary: 2400, monthlyContractHours: 150 }, 0), 16);
  assert.equal(planningHourlyCost({ grossSalary: 2400 }, 25), null);
  assert.equal(planningHourlyCost({ hourlyRate: 15 }, null), null);
  assert.deepEqual(validateValues("overtime", { enabled: false, employerChargesPercent: 0 }), { enabled: false, employerChargesPercent: 0 });
  assert.equal(validateValues("overtime", { enabled: false, employerChargesPercent: -1 }), null);
});

test("individual rest movements preserve the opening, keep days and hours separate and reach the standard workbook", () => {
  const movement = (counter, operation, quantity) => ({ counter, operation, quantity, title: "Justificatif fictif" });
  const inputs = [
    input("restEntry", "2026-10-31", { entries: [movement("rttDays", "opening", 3.5), movement("nightHours", "opening", 0)] }),
    input("restEntry", "2026-11-02", { entries: [movement("rttDays", "credit", 1), movement("nightHours", "credit", 2.25)] }),
    input("restEntry", "2026-11-15", { entries: [movement("rttDays", "used", 0.5), movement("rttDays", "adjust", -0.25),
      movement("holidayDays", "credit", 1)] }),
    input("restEntry", "2026-11-18", { entries: [movement("rttHours", "credit", 2)] }),
    input("restEntry", "2026-11-19", { entries: [movement("rttHours", "opening", 5), movement("rttHours", "used", 1)] }),
    input("restEntry", "2026-11-30", { entries: [movement("rttDays", "used", 1)] }),
  ];
  const result = report({ employee: profileEmployee(), inputs, asOf: "2026-11-20" });
  const { values } = result.rows[0];
  assert.deepEqual([values["rest:rttDays:opening"], values["rest:rttDays:credit"], values["rest:rttDays:used"],
    values["rest:rttDays:adjust"], values["rest:rttDays:balance"]], [3.5, 1, 0.5, -0.25, 3.75]);
  assert.equal(values["rest:nightHours:balance"], 2.25);
  assert.equal(values["rest:holidayDays:credit"], 1);
  assert.equal(values["rest:holidayDays:balance"], null);
  assert.equal(values["rest:nightDays:balance"], undefined);
  assert.deepEqual([values["rest:rttHours:opening"], values["rest:rttHours:credit"], values["rest:rttHours:resumed"],
    values["rest:rttHours:balance"]], [null, 2, 5, 4]);
  assert.deepEqual(report({ employee: profileEmployee(), inputs, asOf: "2026-11-20" }).rows[0].values, values);
  const [summary] = parseXlsxSheets(buildPersonnelReportWorkbook(result));
  assert.equal(summary.rows[3][summary.rows[2].indexOf("RTT · Solde (j)")], 3.75);
  assert.equal(summary.rows[3][summary.rows[2].indexOf("Repos de nuit · Solde (h)")], 2.25);
  assert.equal(summary.rows[3][summary.rows[2].indexOf("Jours fériés garantis · Solde (j)")], "");
  assert.equal(validateValues("restEntry", movement("rttDays", "opening", 0), "2026-11-02").quantity, 0);
  assert.equal(validateValues("restEntry", movement("rttDays", "used", -1), "2026-11-02"), null);
  assert.equal(validateValues("restEntry", movement("invented", "credit", 1), "2026-11-02"), null);
  assert.equal(validateValues("restEntry", movement(["rttDays"], "credit", 1), "2026-11-02"), null);
});

test("a forfait in days counts declared half days separately from retained working hours", () => {
  const employee = profileEmployee(workWeek("2026-11-02", [8]), [], { contractualUnit: "week", contractualValue: 39 });
  const inputs = [
    input("overtime", "2026-11-02", { ...overtimeRules, source: "planning" }),
    input("dayForfait", "2026-11-02", { end: "2027-10-31", target: 218, initialized: "2026-11-02", opening: 0 }),
    input("dayEntry", "2026-11-02", { worked: 0.5, absent: 0, rest: 0.5, restType: "weekly", workloadNote: "Charge signalée" }),
    input("dayEntry", "2026-11-03", { worked: 1, absent: 0, rest: 0, restType: null }),
    input("dayEntry", "2026-11-04", { worked: 0, absent: 1, rest: 0, restType: null }),
  ];
  const data = report({ employee, from: "2026-11-02", to: "2026-11-30", inputs });
  const { values } = data.rows[0];
  assert.deepEqual([values.dayForfaitWorked, values.dayForfaitAbsent, values.dayForfaitRest, values.dayForfaitRemaining], [1.5, 1, 0.5, 216.5]);
  assert.deepEqual([values.weeklyHours, values.structural, values.referenceWorked], [null, null, 480]);
  const [summary, employeeSheet] = parseXlsxSheets(buildPersonnelReportWorkbook(data));
  assert.equal(summary.rows[3][summary.rows[2].indexOf("Jours travaillés déclarés (j)")], 1.5);
  assert.ok(employeeSheet.rows.flat().includes("Charge signalée"));
  assert.equal(validateValues("dayEntry", inputs[2].values, "2026-11-02")?.workloadNote, "Charge signalée");
  assert.equal(validateValues("dayForfait", { ...inputs[1].values, target: 218.5 }, "2026-11-02"), null);
  assert.equal(validateValues("dayEntry", { worked: 0.5, absent: 0.5, rest: 0.5, restType: "weekly" }, "2026-11-02"), null);
  assert.equal(validateValues("dayEntry", { worked: 0.5, absent: 0, rest: 0.5 }, "2026-11-02"), null);
});

test("a forfait counts an approved half-day of absence once and a declaration takes precedence", () => {
  const employee = profileEmployee([], [paidLeave("day-off", "2026-11-04", "morning")],
    { contractualUnit: "week", contractualValue: 35, contractType: "CDI" });
  const cycle = input("dayForfait", "2026-11-02", { end: "2027-10-31", target: 218, initialized: "2026-11-02", opening: 0 });
  const run = (entries = []) => report({ employee, inputs: [cycle, ...entries], from: "2026-11-02", to: "2026-11-30" }).rows[0];
  assert.equal(run().values.dayForfaitAbsent, 0.5);
  assert.equal(run().values.dayForfaitWorked, 0);
  const override = input("dayEntry", "2026-11-04", { worked: 0.5, absent: 0.5, rest: 0 });
  assert.equal(run([override]).values.dayForfaitAbsent, 0.5);
  assert.equal(run([override]).values.dayForfaitWorked, 0.5);
  employee.restaurantProfiles[0].leaveRequests.push({ ...paidLeave("rest", "2026-11-04", "full"), absenceType: "weekly_rest" });
  assert.equal(run().values.dayForfaitAbsent, null);
  assert.equal(run().values.dayForfaitRest, null);
  assert.equal(run([override]).values.dayForfaitAbsent, 0.5);
});

test("eligible fixed RTT accrues only for complete months and preserves a later opening snapshot", () => {
  const employee = profileEmployee([], [], { contractualUnit: "week", contractualValue: 35 });
  employee.restaurantProfiles[0].snapshot.dateOnPost = date("2026-09-10");
  const inputs = [input("restRule", "2026-09-01", { rttDays: 1.25, rttHours: null, nightMode: null }),
    input("restEntry", "2026-10-31", { entries: [{ counter: "rttDays", operation: "opening", quantity: 3, title: "Reprise" }] }),
    input("restEntry", "2026-11-03", { entries: [{ counter: "rttDays", operation: "used", quantity: 0.5, title: "Demi-journée" }] })];
  const run = (to, asOf) => report({ employee, inputs, from: "2026-11-01", to, asOf }).rows[0].values;
  assert.equal(run("2026-11-30", "2026-11-29")["rest:rttDays:balance"], 2.5);
  assert.equal(run("2026-11-30", "2026-12-01")["rest:rttDays:balance"], 3.75);
  assert.equal(run("2026-11-30", "2026-12-01")["rest:rttDays:credit"], 1.25);
  const noOpening = report({ employee, inputs: inputs.slice(0, 1), from: "2026-09-01", to: "2026-11-30" }).rows[0].values;
  assert.equal(noOpening["rest:rttDays:credit"], 2.5);
  assert.equal(noOpening["rest:rttDays:balance"], null);
});

test("approved RTT uses a day balance once and a manual same-day correction takes precedence", () => {
  const leave = { ...paidLeave("rtt", "2026-11-04", "morning"), absenceType: "rtt" };
  const employee = profileEmployee([], [leave], { contractualUnit: "week", contractualValue: 35 });
  employee.restaurantProfiles[0].snapshot.dateOnPost = date("2026-10-01");
  const inputs = [input("restRule", "2026-11-01", { rttDays: 1, useRttAbsences: true }),
    input("restEntry", "2026-10-31", { entries: [{ operation: "opening", counter: "rttDays", quantity: 3, title: "Reprise" }] })];
  const balance = (movements) => report({ employee, inputs: [...inputs, ...movements] }).rows[0].values;
  assert.deepEqual([balance([])["rest:rttDays:used"], balance([])["rest:rttDays:balance"]], [0.5, 3.5]);
  const correction = input("restEntry", "2026-11-04", { entries: [{ operation: "used", counter: "rttDays", quantity: 1, title: "Prise corrigée" }] });
  assert.deepEqual([balance([correction])["rest:rttDays:used"], balance([correction])["rest:rttDays:balance"]], [1, 3]);
});

test("eligible HCR night rest credits validated overnight work at a completed quarter, separately from the premium", () => {
  const employee = profileEmployee([], [], { contractualUnit: "week", contractualValue: 24 });
  const inputs = [input("restRule", "2026-10-01", { rttDays: null, rttHours: null, nightMode: "hcrHourly" }),
    input("restEntry", "2026-09-30", { entries: [{ counter: "nightHours", operation: "opening", quantity: 0, title: "Ouverture" }] })];
  const work = session("night", "2026-11-02T21:00", "2026-11-03T03:00", {
    reviews: [{ type: "validated", at: date("2026-11-03T12:00") }],
  });
  const pendingDay = session("day", "2026-11-03T09:00", "2026-11-03T16:00");
  const pendingNight = session("pending", "2026-11-04T22:00", "2026-11-05T05:00");
  const run = (asOf, pending = []) => report({ employee, sessions: [work, ...pending], inputs,
    from: "2026-12-01", to: "2026-12-31", asOf }).rows[0].values;
  assert.equal(run("2026-12-31")["rest:nightHours:balance"], 0);
  assert.equal(run("2027-01-01")["rest:nightHours:credit"], 0.05);
  assert.equal(run("2027-01-01")["rest:nightHours:balance"], 0.05);
  assert.equal(run("2027-01-01").night0, undefined);
  assert.equal(run("2027-01-01", [pendingDay])["rest:nightHours:credit"], 0.05);
  assert.equal(run("2027-01-01", [pendingNight])["rest:nightHours:credit"], null);
});

test("changes to unrelated rest fields preserve the relevant dated entitlements", () => {
  const employee = profileEmployee([], [], { contractualUnit: "week", contractualValue: 35, contractType: "Extra" });
  employee.restaurantProfiles[0].snapshot.dateOnPost = date("2026-01-01");
  const inputs = [
    input("restRule", "2026-01-01", { rttDays: 1, nightMode: "hcrAnnual" }),
    input("restRule", "2026-11-15", { rttDays: 2, nightMode: "hcrAnnual" }),
    input("restRule", "2026-12-15", { rttDays: 2, nightMode: "hcrAnnual", useRttAbsences: true }),
    input("extraEngagement", "2027-01-02", { reference: "A", end: "2027-01-02", gross: 110, hcr: true }),
  ];
  const { values } = report({ employee, inputs, from: "2026-11-01", to: "2026-12-31", asOf: "2027-01-02" }).rows[0];
  assert.deepEqual([values["rest:rttDays:credit"], values["rest:nightDays:credit"]], [2, 2]);
});

test("a guaranteed holiday on a rest day creates a right and a paid day off settles it once", () => {
  const employee = profileEmployee([], [], { contractualUnit: "week", contractualValue: 35 });
  employee.restaurantProfiles[0].snapshot.dateOnPost = date("2024-01-01");
  const opening = input("restEntry", "2026-10-31", { entries: [{ operation: "opening", counter: "holidayDays", quantity: 0, title: "Reprise" }] });
  const inputs = [opening, input("holidayRight", "2026-11-01", { outcome: "rest", quantity: 1 }),
    input("holidayRight", "2026-11-11", { outcome: "paidOff", quantity: 1 })];
  const { values } = report({ employee, inputs }).rows[0];
  assert.deepEqual([values["rest:holidayDays:credit"], values["rest:holidayDays:used"], values["rest:holidayDays:balance"]], [2, 1, 1]);
  assert.equal(validateValues("holidayRight", { outcome: "worked", quantity: 1 }, "2026-05-01"), null);
  assert.equal(validateValues("holidayRight", { outcome: "rest", quantity: 1 }, "2026-11-10"), null);
  const settlement = input("holidayRight", "2026-11-11", { outcome: "settled", quantity: 1, settledOn: "2026-12-04" });
  const periods = (from, to) => report({ employee, inputs: [opening, settlement], from, to, asOf: "2026-12-05" }).rows[0].values;
  assert.equal(periods("2026-11-01", "2026-11-30")["rest:holidayDays:balance"], 1);
  assert.equal(periods("2026-12-01", "2026-12-31")["rest:holidayDays:used"], 1);
  assert.equal(validateValues("holidayRight", { outcome: "settled", quantity: 1, settledOn: "2026-11-10" }, "2026-11-11"), null);
});

test("the collective HCR dates credit an evidenced holiday once and an individual decision takes precedence", () => {
  const employee = profileEmployee([], [], { contractualUnit: "week", contractualValue: 35, contractType: "CDI" });
  employee.restaurantProfiles[0].snapshot.dateOnPost = date("2024-01-01");
  const rules = { ...overtimeRules, guaranteedHolidays: ["2026-11-11"] };
  assert.deepEqual(validateValues("overtime", rules).guaranteedHolidays, ["2026-11-11"]);
  assert.equal(validateValues("overtime", { ...rules, guaranteedHolidays: ["2026-05-01"] }), null);
  const opening = input("restEntry", "2026-10-31", { entries: [{ operation: "opening", counter: "holidayDays", quantity: 0, title: "Solde vérifié" }] });
  const badge = session("holiday", "2026-11-11T09:00", "2026-11-11T16:00", { reviews: [{ type: "validated" }] });
  const run = (extra = [], sessions = [badge]) => report({ employee, sessions,
    inputs: [opening, input("overtime", "2026-11-02", rules), ...extra] }).rows[0];
  assert.equal(run().values["rest:holidayDays:balance"], 1);
  assert.equal(run().values["rest:holidayDays:credit"], 1);
  assert.equal(run([input("holidayRight", "2026-11-11", { outcome: "paidOff", quantity: 1 })]).values["rest:holidayDays:balance"], 0);
  const manual = input("restEntry", "2026-11-11", { entries: [{ operation: "credit", counter: "holidayDays", quantity: 1 }] });
  assert.equal(run([manual]).values["rest:holidayDays:balance"], 1);
  assert.equal(run([], []).notes.some(({ message }) => /jour férié garanti à qualifier/i.test(message)), true);
  employee.restaurantProfiles[0].employment.contractualValue = 24;
  assert.equal(run().values["rest:holidayDays:balance"], 1);
  employee.restaurantProfiles[0].leaveRequests.push({ ...paidLeave("rest", "2026-11-11", "full"), absenceType: "weekly_rest" });
  assert.equal(run([], []).values["rest:holidayDays:balance"], 0);
});

test("an unsettled guaranteed HCR holiday remains in the balance past June and is flagged for payment", () => {
  const employee = profileEmployee([], [], { contractualUnit: "week", contractualValue: 35, contractType: "CDI" });
  employee.restaurantProfiles[0].snapshot.dateOnPost = date("2024-01-01");
  const opening = input("restEntry", "2026-10-31", { entries: [{ operation: "opening", counter: "holidayDays", quantity: 0 }] });
  const rules = input("overtime", "2026-11-02", { ...overtimeRules, guaranteedHolidays: ["2026-11-11"] });
  const build = (to, manual = []) => report({ employee, inputs: [opening, rules, ...manual], from: "2027-06-01", to, asOf: to,
    sessions: [session("holiday", "2026-11-11T09:00", "2026-11-11T16:00", { reviews: [{ type: "validated" }] })] });
  const run = (to, manual) => build(to, manual).rows[0];
  const message = (row) => row.notes.find(({ message }) => message.includes("30/06/2027"))?.message;
  assert.match(message(run("2027-06-29")), /régulariser/);
  const due = run("2027-07-01");
  assert.equal(due.values["rest:holidayDays:balance"], 1);
  assert.match(message(due), /rémunérer/);
  const workbook = parseXlsxSheets(buildPersonnelReportWorkbook(build("2027-07-01")));
  assert.ok(workbook.some(({ rows }) => rows.flat().some((cell) => typeof cell === "string" && cell.includes(message(due)))));
  const settled = input("holidayRight", "2026-11-11", { outcome: "settled", quantity: 1, settledOn: "2027-06-30" });
  assert.equal(message(run("2027-07-01", [settled])), undefined);
  const other = input("holidayRight", "2026-12-25", { outcome: "rest", quantity: 1 });
  const calendar = input("overtime", "2026-11-09", { ...overtimeRules, guaranteedHolidays: ["2026-11-11", "2026-12-25"] });
  const partial = input("restEntry", "2026-12-27", { entries: [{ operation: "used", counter: "holidayDays", quantity: 1 }] });
  const unresolved = run("2027-07-01", [other, calendar, partial]);
  assert.equal(unresolved.values["rest:holidayDays:balance"], 1);
  assert.match(message(unresolved), /rapprocher/);
});

test("a paid break remains visible as a punch and is included in pay without increasing effective night work", () => {
  const { suggestedPayroll } = require("../../services/employees/time-clock-payroll.service");
  const start = "2026-11-03T22:00", end = "2026-11-04T02:00";
  const entry = session("paid-break", start, end, {
    breaks: [{ startAt: date("2026-11-03T23:30"), endAt: date("2026-11-04T00:00") }],
    reviews: [{ type: "validated" }],
  });
  entry.automaticPayroll = suggestedPayroll(entry, { enabled: true, earlyIn: "clocked", lateIn: "clocked",
    earlyOut: "clocked", lateOut: "clocked", roundMinutes: 0, pause: "clocked", paidBreaks: true });
  const employee = profileEmployee([], [], { contractualUnit: "week", contractualValue: 35, contractType: "CDI" });
  const values = { enabled: true, source: "validated", ordinary: 35, firstEnd: 39, secondEnd: 43, firstRate: 10,
    secondRate: 20, lastRate: 50, complementBand: 10, complementFirstRate: 10, complementLastRate: 25,
    workdays: 5, weekdays: null, creditedAbsences: [], nightStart: "22:00", nightEnd: "07:00", nightRate: 0,
    sundayRate: null, holidayRate: null };
  const result = report({ employee, sessions: [entry], inputs: [{ kind: "overtime", date: "2026-11-02", values }] });
  assert.equal(result.rows[0].values.clockBreak, 30);
  assert.equal(result.rows[0].values.paidBreak, 0);
  assert.equal(result.rows[0].values.paid, 240);
  assert.equal(result.rows[0].values.night0, 210);
  const [summary] = parseXlsxSheets(buildPersonnelReportWorkbook(result));
  assert.equal(Number(summary.rows[3][summary.rows[2].indexOf("Heures rémunérées")]), 4);
});

test("the report uses the same planned, clocked, and payroll values as the register", () => {
  const employee = profileEmployee([
    { _id: "shift1", start: date("2026-11-03T08:00"), end: date("2026-11-03T12:00"), breakMinutes: 20, requiresPlanningPublication: true },
    { _id: "shift2", start: date("2026-11-04T08:00"), end: date("2026-11-04T10:00"), requiresPlanningPublication: true },
  ], [], { contractType: "CDI", contractualUnit: "week", contractualValue: 39, payrollCode: "0012" });
  const first = session("clock1", "2026-11-03T08:00", "2026-11-03T11:45", {
    payroll: { clockInAt: date("2026-11-03T08:00"), clockOutAt: date("2026-11-03T11:45"), pauseMinutesByDay: [{ date: "2026-11-03", minutes: 15 }] },
    mealCountOverride: 2,
  });
  const second = session("clock2", "2026-11-04T08:00", "2026-11-04T10:00", {
    breaks: [{ _id: "break", startAt: date("2026-11-04T08:55"), endAt: date("2026-11-04T09:05") }],
    mealCountOverride: 0,
  });
  const output = report({ employee, sessions: [first, second],
    planningDays: [{ date: "2026-11-03", publishedEmployees: [employeeId] }] });
  const { values } = output.rows[0];
  assert.deepEqual([values.planned, values.draft, values.plannedBreak], [340, 120, 20]);
  assert.deepEqual([values.gross, values.clockBreak, values.worked], [345, 10, 335]);
  assert.deepEqual([values.paid, values.paidBreak, values.delta], [320, 25, -20]);
  assert.equal(values.mealsDue, undefined);
  assert.equal(values.weeklyHours, 39);
  assert.equal(values.monthlyHours, 169);
  assert.equal(values["2026-W45"], null);
  assert.deepEqual(output.rows[0].weeklyHours["2026-W45"], {
    provisional: false, planned: 340, plannedBreak: 20, draft: 120, gross: 345, clockBreak: 10,
    worked: 335, workedDays: 2, paid: 320, paidBreak: 25, delta: -20,
    workedInPeriod: 340, workInPeriodIncomplete: false, workedWeek: 340, exceptional: null, periodBands: null, counterVariation: null,
    contractWeek: 2340, paidAbsences: { employer: 0, thirdParty: 0, incomplete: false },
    plannedWeek: 340, plannedWeekCredit: 0, retainedWeek: 340, plannedWeekSurplus: null,
  });
  assert.equal(output.totals.paid, values.paid);
  assert.equal(output.rows[0].days.find(({ date }) => date === "2026-11-03").payroll[0].timings.workedMinutes, 210);
});

test("les pointages en attente de correction laissent les totaux de paie indéterminés", () => {
  const employee = profileEmployee([]);
  const record = session("unmatched", "2026-11-03T08:00", "2026-11-03T11:45", { clockRule: { enabled: true } });
  const result = report({ employee, sessions: [record] });
  assert.equal(result.rows[0].values.worked, 225);
  assert.equal(result.rows[0].values.requiresCorrection, true);
  assert.equal(result.rows[0].weeklyHours["2026-W45"].paid, null);
  assert.equal(result.totals.paid, null);
});

const input = (kind, date, values, profile = "fixture-profile") => ({ kind, date, values, profile });

test("historical lateness is scoped to the imported service and never becomes payroll", () => {
  const day = "2028-03-07";
  const start = date(`${day}T09:00`);
  const end = date(`${day}T13:00`);
  const employee = { ...profileEmployee([{ _id: "imported-service", start, end, breakMinutes: 30 }]), historicalImport: "synthetic-lot" };
  const values = { source: "skello", batch: employee.historicalImport, events: [{ shiftId: "imported-service", start, end, minutes: 27 }] };
  const history = input("historicalLate", day, values);
  const run = (extra = {}) => report({ from: day, to: day, employee, inputs: [history], ...extra }).rows[0];
  assert.deepEqual(run().tardiness, [{ shiftId: "imported-service", date: day, minutes: 27, source: "skello" }]);
  assert.deepEqual(run().values, { ...run({ inputs: [] }).values, late: 27 });
  assert.equal(run().days[0].sessions.length, 0);
  assert.equal(run({ inputs: [input("historicalLate", day, { ...values, batch: "another-batch" })] }).values.late, null);
  assert.equal(run({ inputs: [input("historicalLate", day, values, "other-profile")] }).values.late, null);
  assert.equal(run({ inputs: [history, history] }).values.late, 27);
  assert.equal(run({ attendance: [{ employee: employeeId, shift: "imported-service", shiftDate: day, absent: true, validated: true }] }).values.late, null);
  for (const [arrival, minutes] of [["09:12", 12], ["09:00", 0]]) {
    const validated = session("clock", `${day}T${arrival}`, `${day}T13:00`, { reviews: [{ type: "validated", at: end }] });
    const options = { sessions: [validated] };
    assert.deepEqual(run(options).tardiness, [{ shiftId: "imported-service", date: day, minutes, source: "clock" }]);
    assert.deepEqual(run(options).values, run({ ...options, inputs: [] }).values);
  }
  employee.restaurantProfiles[0].shifts[0].end = date(`${day}T12:55`);
  assert.equal(run().values.late, null);
});

const overtimeRules = validateValues("overtime", {
  enabled: true, source: "hybrid", ordinary: 35, firstEnd: 39, secondEnd: 43, firstRate: 10, secondRate: 20, lastRate: 50,
  complementBand: 10, complementFirstRate: 10, complementLastRate: 25, workdays: 5,
  creditedAbsences: ["paid_leave"], nightStart: "22:00", nightEnd: "07:00", nightRate: 0, sundayRate: null, holidayRate: null,
});
const paidLeave = (id, key, type = "full", status = "approved") => ({
  _id: id, start: date(`${key}T${type === "afternoon" ? "12:00" : "00:00"}`), end: date(`${key}T${type === "morning" ? "12:00" : "23:59:59"}`),
  type, status, absenceType: "paid_leave",
});

test("weekly planning, retained hours and Excel overtime recalculate on each restaurant profile", () => {
  const monday = "2027-02-01";
  const sunday = "2027-02-07";
  const week = "2027-W5";
  const employee = profileEmployee(workWeek(monday, [9, 9, 9, 9]), [],
    { contractualUnit: "week", contractualValue: 35 });
  const otherId = "second-restaurant";
  employee.restaurantProfiles.push({ _id: "other-profile", restaurant: otherId,
    snapshot: { dateOnPost: date("2026-12-01") },
    employment: { contractualUnit: "week", contractualValue: 21 },
    shifts: workWeek(monday, [6, 6, 6]), leaveRequests: [paidLeave("other-leave", "2027-02-04")] });
  const rule = (paidLeaveDays) => input("overtime", monday, validateValues("overtime", {
    ...overtimeRules, source: "planning", paidLeaveDays,
  }));
  const run = (rid, inputs, to = sunday) => buildPersonnelReport({ restaurant, restaurantId: rid,
    employees: [employee], sessions: [], attendance: [], planningDays: [], filters: { from: monday, to }, inputs, detail: true });
  const first = run(restaurantId, [rule(5)]);
  const other = run(otherId, [rule(6)]);
  assert.equal(first.rows[0].weeklyHours[week].plannedWeek, 2160);
  assert.equal(first.rows[0].weeklyHours[week].retainedWeek, 2160);
  assert.equal(first.rows[0].values[week], 60);
  assert.deepEqual(first.rows[0].weeklyHours[week].breakdown.bands, { extra10: first.rows[0].values[week] });
  assert.equal(first.rows[0].weeklyHours[week].contractWeek, 2100);
  assert.equal(other.rows[0].weeklyHours[week].breakdown.bands.complement10, other.rows[0].values[week]);
  assert.deepEqual(first.rows[0].weeklyHours[week].paidAbsences, { employer: 0, thirdParty: 0, incomplete: false });
  assert.equal(other.rows[0].weeklyHours[week].plannedWeek, 1080);
  assert.equal(other.rows[0].weeklyHours[week].retainedWeek, 1290);
  assert.equal(other.rows[0].values[week], 30);
  employee.restaurantProfiles[1].shifts[0].breakMinutes = 45;
  assert.equal(run(otherId, [rule(6)]).rows[0].weeklyHours[week].retainedWeek, 1245);
  assert.equal(run(otherId, [rule(5)]).rows[0].weeklyHours[week].retainedWeek, 1287);
  assert.equal(run(restaurantId, [rule(5)]).rows[0].weeklyHours[week].retainedWeek, 2160);
  assert.equal(run(otherId, [rule(6)], "2027-02-06").rows[0].weeklyHours[week].retainedWeek, undefined);
  const workbook = entries(buildPersonnelReportWorkbook(first));
  assert.match(workbook["xl/worksheets/sheet1.xml"], /S5 \(Heures supp\.\/compl\.\)/);
  assert.match(workbook["xl/worksheets/sheet2.xml"], /Semaine 5 · Heures retenues/);
});

test("Sunday premiums use the Paris calendar window for retained overnight services", () => {
  const employee = profileEmployee([
    { _id: "arrival-sunday", start: date("2027-02-06T18:00"), end: date("2027-02-07T00:10"), breakMinutes: 30 },
    { _id: "departure-monday", start: date("2027-02-07T22:00"), end: date("2027-02-08T00:30"), breakMinutes: 30 },
  ], [], { contractualUnit: "week", contractualValue: 35 });
  const rules = input("overtime", "2027-02-01", validateValues("overtime", {
    ...overtimeRules, source: "planning", planningAttribution: "shiftStart", sundayRate: 50,
  }));
  const row = report({ from: "2027-02-01", to: "2027-02-07", employee, inputs: [rules] }).rows[0];
  assert.equal(row.weeklyHours["2027-W5"].retainedWeek, 460);
  assert.equal(row.values.sunday50, 130);
});

test("a holiday premium counts only the holiday stretch on shifts entering and leaving it at midnight", () => {
  const employee = profileEmployee([
    { _id: "into-holiday", start: date("2026-11-10T23:00"), end: date("2026-11-11T00:30") },
    { _id: "out-of-holiday", start: date("2026-11-11T23:00"), end: date("2026-11-12T00:30") },
  ], [], { contractualUnit: "week", contractualValue: 35 });
  const rule = input("overtime", "2026-11-09", validateValues("overtime", {
    ...overtimeRules, source: "planning", planningAttribution: "shiftStart", holidayRate: 100,
  }));
  const { values } = report({ employee, inputs: [rule], from: "2026-11-09", to: "2026-11-15" }).rows[0];
  assert.equal(values.holidays100, 90);
  assert.equal(values.night0, 180);
});

test("Sunday premiums in validated mode use the corrected interval through the repeated Paris hour", () => {
  const employee = profileEmployee([{ _id: "ends-saturday", start: date("2026-10-24T18:00"), end: date("2026-10-25T00:00") }],
    [], { contractualUnit: "week", contractualValue: 35 });
  employee.restaurantProfiles[0].snapshot.dateOnPost = date("2026-10-19");
  const correctedEnd = date("2026-10-25T02:10+01:00");
  const retained = session("retained", "2026-10-24T18:00", "2026-10-25T02:08+02:00", {
    payroll: { clockInAt: date("2026-10-24T18:00"), clockOutAt: correctedEnd },
    reviews: [{ type: "validated", at: correctedEnd }],
  });
  const rule = input("overtime", "2026-10-19", validateValues("overtime", {
    ...overtimeRules, source: "validated", sundayRate: 50,
  }));
  const { values } = report({ employee, sessions: [retained], inputs: [rule], from: "2026-10-19", to: "2026-10-25" }).rows[0];
  assert.equal(values.planned, 360);
  assert.equal(values.paid, 550);
  assert.equal(values.sunday50, 190);
});

test("Excel includes only selected civil days in weekly work and premium details", () => {
  const employee = profileEmployee([1, 2].map((day) => ({ _id: `shift-${day}`,
    start: date(`2027-02-0${day}T22:00`), end: date(`2027-02-0${day}T23:00`) })), [],
  { contractualUnit: "week", contractualValue: 35 });
  const rules = input("overtime", "2027-02-01", validateValues("overtime", {
    ...overtimeRules, source: "planning", planningAttribution: "shiftStart",
  }));
  const data = report({ employee, from: "2027-02-02", to: "2027-02-07", inputs: [rules] });
  assert.equal(data.rows[0].weeklyHours["2027-W5"].retainedWeek, 120);
  assert.equal(data.rows[0].weeklyHours["2027-W5"].workedInPeriod, 60);
  assert.equal(data.rows[0].values.night0, 60);
  const file = entries(buildPersonnelReportWorkbook(data))["xl/worksheets/sheet3.xml"];
  assert.match(file, /<c r="R2" s="4"><v>1<\/v>/);
  assert.match(file, /<c r="Z2" s="4"><v>1<\/v>/);
  assert.doesNotMatch(file, /<c r="R3"[^>]*><v>/);

  employee.restaurantProfiles[0].shifts = [{ _id: "holiday",
    start: date("2027-05-01T22:00"), end: date("2027-05-01T23:00") }];
  const holidayRules = input("overtime", "2027-04-26", { ...rules.values, countHolidays: true });
  const april = report({ employee, from: "2027-04-26", to: "2027-04-30", inputs: [holidayRules] });
  const details = entries(buildPersonnelReportWorkbook(april))["xl/worksheets/sheet3.xml"];
  assert.doesNotMatch(details, /<c r="Y2"[^>]*><v>/);
  assert.doesNotMatch(details, /<c r="Z2"[^>]*><v>/);
});

function workWeek(monday, lengths) {
  return lengths.map((length, index) => {
    const start = DateTime.fromISO(monday, { zone: "Europe/Paris" }).plus({ days: index }).set({ hour: 8 });
    return { _id: start.toISO(), start: start.toJSDate(), end: start.plus({ hours: length }).toJSDate() };
  });
}

test("adjacent reports share the weekly threshold and export only their own work and premiums", () => {
  const shifts = [...workWeek("2026-12-28", [10, 10, 10, 10, 2])];
  const employee = profileEmployee(shifts, [], { contractualUnit: "week", contractualValue: 35 });
  const rule = input("overtime", "2026-12-28", { ...overtimeRules, source: "planning", planningAttribution: "shiftStart" });
  const run = (from, to, inputs = [rule], sessions = []) => report({ from, to, employee, inputs, sessions, asOf: "2027-01-04" });
  const december = run("2026-12-28", "2026-12-31");
  const january = run("2027-01-01", "2027-01-03");
  const full = run("2026-12-28", "2027-01-03");
  const week = "2026-W53";
  assert.deepEqual([december, january, full].map(({ rows: [row] }) => [row.weeklyHours[week].workedInPeriod,
    row.weeklyHours[week].workedWeek, row.values.extra10, row.values.extra20, row.weekStatus[week].partialPeriod]), [
    [2400, 2520, 240, 60, true], [120, 2520, 0, 120, true], [2520, 2520, 240, 180, false],
  ]);
  for (const [data, workHours, days] of [[december, 40, 4], [january, 2, 1]]) {
    const [summary, , details] = parseXlsxSheets(buildPersonnelReportWorkbook(data));
    const workColumn = summary.rows[2].findIndex((label) => /^S53 \(\d{2}\//.test(label));
    assert.equal(Number(summary.rows[3][workColumn]), workHours);
    assert.equal(details.rows.filter((row) => row.includes("Travail")).length, days);
  }
  const validatedRule = { ...rule, values: { ...rule.values, source: "validated", planningAttribution: null } };
  const validated = shifts.slice(0, 4).map(({ _id, start, end }) => ({ _id: `clock-${_id}`, employee: employeeId,
    shift: _id, clockInAt: start, clockOutAt: end, status: "closed", breaks: [], reviews: [{ type: "validated" }] }));
  const pending = run("2026-12-28", "2026-12-31", [validatedRule], validated).rows[0];
  assert.equal(pending.values.referenceWorked, 2400);
  assert.equal(pending.weeklyHours[week].workedWeek, null);
  assert.equal(pending.values.extra10, null);
  assert.equal(pending.weekStatus[week].needsValidation, true);
});

test("weekly planning shows complete ISO weeks net of breaks without overtime rules", () => {
  const employee = profileEmployee([
    ...workWeek("2026-11-02", [8, 8, 8, 8, 6]),
    { _id: "night", start: date("2026-11-06T23:00"), end: date("2026-11-07T01:00"), breakMinutes: 30 },
    { _id: "leave", start: date("2026-11-08T00:00"), end: date("2026-11-08T23:59"), isLeave: true, absenceType: "weekly_rest" },
    ...workWeek("2026-11-09", [7]),
  ], [], { contractualUnit: "week", contractualValue: 35 });
  const row = report({ employee, from: "2026-11-05", to: "2026-11-14" }).rows[0];
  assert.equal(row.weeklyHours["2026-W45"].planned, 930);
  assert.equal(row.weeklyHours["2026-W45"].plannedWeek, 2370);
  assert.equal(row.weeklyHours["2026-W45"].plannedWeekSurplus, 270);
  assert.equal(row.values["2026-W45"], null);
  assert.equal(row.weeklyHours["2026-W46"].planned, 420);
  assert.equal(row.weeklyHours["2026-W46"].plannedWeek, undefined);
  const extended = report({ employee, from: "2026-11-05", to: "2026-11-15" }).rows[0];
  assert.equal(extended.weeklyHours["2026-W46"].plannedWeek, 420);
});

test("weekly planning credits six days of paid leave and excludes a documented Monday rest", () => {
  const week = DateTime.fromISO("2026-11-02", { zone: "Europe/Paris" });
  const shifts = Array.from({ length: 7 }, (_, index) => {
    const day = week.plus({ days: index });
    return { _id: `day-${index}`, start: day.toJSDate(), end: day.endOf("day").toJSDate(), isLeave: true,
      absenceDuration: "full", absenceType: index === 0 ? "weekly_rest" : "paid_leave" };
  });
  const employee = profileEmployee(shifts, [], { contractualUnit: "week", contractualValue: 35 });
  const row = report({ employee, from: "2026-11-04", to: "2026-11-08" }).rows[0];
  assert.equal(row.values.plannedBreak, 0);
  assert.equal(row.values.referenceWorked, 0);
  assert.equal(row.values["absence:paid_leave"], 5);
  assert.deepEqual({
    planned: row.weeklyHours["2026-W45"].plannedWeek,
    credited: row.weeklyHours["2026-W45"].plannedWeekCredit,
    surplus: row.weeklyHours["2026-W45"].plannedWeekSurplus,
  }, { planned: 0, credited: 2100, surplus: null });
});

test("weekly planning applies configured working days and a half day of paid leave", () => {
  const leave = paidLeave("half", "2026-11-08", "morning");
  const employee = profileEmployee(workWeek("2026-11-02", [8]), [leave],
    { contractualUnit: "week", contractualValue: 35 });
  const rules = { ...overtimeRules, weekdays: [1, 3, 5, 6, 7], workdays: 5 };
  const row = report({ employee, from: "2026-11-02", to: "2026-11-08", inputs: [input("overtime", "2026-11-02", rules)] }).rows[0];
  assert.equal(row.weeklyHours["2026-W45"].plannedWeekCredit, 210);
});

test("structural hours follow effective amendments even when the employee works less than the contractual volume", () => {
  const employee = profileEmployee(workWeek("2026-11-02", [8, 8, 8, 8]), [], { contractualUnit: "week", contractualValue: 39 });
  const inputs = [
    input("overtime", "2026-11-02", overtimeRules),
    input("amendment", "2026-11-09", { weeklyHours: 35, until: "2026-11-15", label: "Avenant temporaire" }),
  ];
  const result = report({ employee, inputs, from: "2026-11-02", to: "2026-11-22" });
  const { values, amendments } = result.rows[0];
  assert.deepEqual([values.structural10, values.exceptional, values["2026-W45"]], [480, 0, 0]);
  assert.equal(values.weeklyHours, null);
  assert.equal(amendments[0].delta, -4);
  assert.match(entries(buildPersonnelReportWorkbook(result))["xl/worksheets/sheet3.xml"], /Avenant temporaire/);
});

test("a weekly counter carries earlier work and a dated opening, with recorded payments and replacement rest", () => {
  const employee = profileEmployee([
    ...workWeek("2026-11-02", [8, 8, 7, 7, 7]), ...workWeek("2026-11-09", [8, 8, 8, 8]),
  ], [], { contractualUnit: "week", contractualValue: 35 });
  const inputs = [
    input("hoursRules", "-", { start: "2026-11-02", enhanced: false }),
    input("hoursEntry", "2026-11-01", { entries: [{ operation: "reset", hours: 2 }] }),
    input("hoursEntry", "2026-11-08", { entries: [{ operation: "recover", hours: 1 }, { operation: "paid", hours: 1 }] }),
    input("hoursEntry", "2026-11-11", { entries: [{ operation: "adjust", hours: 0.5 }] }),
  ];
  const { values } = report({ employee, inputs, from: "2026-11-09", to: "2026-11-15" }).rows[0];
  assert.deepEqual([values.counterStart, values["2026-W46"], values.counterChanges, values.counterEnd, values.recoveryBalance],
    [120, -180, 30, -30, 60]);

  const short = report({ employee, inputs, from: "2026-11-09", to: "2026-11-11", asOf: "2026-11-11" }).rows[0];
  assert.equal(short.values["2026-W46"], null);
  assert.equal(short.values.counterEnd, 150);
  assert.ok(short.notes.some(({ section, message }) => section === "counters" && message.includes("semaines terminées")));
});

test("a full week on a day forfait preserves the hour balance when the hourly regime resumes", () => {
  const employee = profileEmployee(workWeek("2026-11-09", [8, 7, 7, 7, 7]), [], { contractualUnit: "week", contractualValue: 35 });
  employee.restaurantProfiles[0].snapshot.dateOnPost = date("2026-11-02");
  const inputs = [
    input("hoursRules", "-", { start: "2026-11-02", enhanced: false }),
    input("hoursEntry", "2026-11-01", { entries: [{ operation: "reset", hours: 2 }] }),
    input("dayForfait", "2026-11-02", { end: "2026-11-08", target: 5, initialized: "2026-11-02", opening: 0 }),
  ];
  const { values } = report({ employee, inputs, from: "2026-11-09", to: "2026-11-15" }).rows[0];
  assert.deepEqual([values.counterStart, values["2026-W46"], values.counterEnd], [120, 60, 180]);
});

test("dated counter rules preserve closed weeks and apply premiums prospectively", () => {
  const employee = profileEmployee([
    ...workWeek("2026-11-02", [8, 8, 8, 7, 7]), ...workWeek("2026-11-09", [8, 8, 8, 7, 7]),
  ], [], { contractualUnit: "week", contractualValue: 35 });
  const old = [input("overtime", "2026-11-02", overtimeRules),
    input("hoursRules", "-", { start: "2026-11-02", enhanced: false }),
    input("hoursEntry", "2026-11-01", { operation: "reset", hours: 5 })];
  const current = [...old, input("hoursRules", "2026-11-09", { start: "2026-11-02", enhanced: true })];
  const closed = (inputs) => Object.fromEntries(Object.entries(entries(buildPersonnelReportWorkbook(
    report({ employee, from: "2026-11-02", to: "2026-11-08", inputs })))).filter(([name]) => name.startsWith("xl/worksheets/")));
  assert.deepEqual(closed(current), closed(old));
  const { values } = report({ employee, from: "2026-11-09", to: "2026-11-15", inputs: current }).rows[0];
  assert.deepEqual([values.counterStart, values["2026-W46"], values.counterEnd], [480, 198, 678]);
});

test("resuming the same hour counter carries the balance across disabled weeks", () => {
  const employee = profileEmployee([
    ...workWeek("2026-11-02", [8, 8, 8, 7, 7]),
    ...workWeek("2026-11-16", [7, 7, 7, 7, 7]),
  ], [], { contractualUnit: "week", contractualValue: 35 });
  const inputs = [
    input("hoursRules", "2026-11-02", { start: "2026-11-02", enhanced: false }),
    input("hoursRules", "2026-11-09", { start: null, enhanced: false }),
    input("hoursRules", "2026-11-16", { start: "2026-11-02", enhanced: false }),
    input("hoursEntry", "2026-11-01", { operation: "reset", hours: 2 }),
  ];
  const { values } = report({ employee, inputs, from: "2026-11-16", to: "2026-11-22" }).rows[0];
  assert.deepEqual([values.counterStart, values.counterEnd], [300, 300]);
});

test("a dated absence rule affects meals and splits a multi-day absence by its actual payer", () => {
  const leave = { ...paidLeave("two-days", "2026-11-09"), end: date("2026-11-10T23:59:59") };
  const employee = profileEmployee([], [leave], { contractualUnit: "week", contractualValue: 35 });
  const inputs = [input("rules", "2026-11", { mode: "combined", basis: "days", quantity: 1 }),
    input("absenceRules", "-", { categories: { paid_leave: { payer: "employer", meal: 1 } } }),
    input("absenceRules", "2026-11-10", { categories: { paid_leave: { payer: "thirdParty", meal: 2 } } })];
  const row = report({ employee, inputs }).rows[0];
  assert.equal(row.values.mealsDue, 3);
  assert.equal(row.values["absence:paid_leave"], 1);
  assert.deepEqual(row.absences.map(({ payer, payrollMinutes, days }) => [payer, payrollMinutes, days]),
    [["employer", 420, 1], ["thirdParty", 420, 1]]);
});

test("dated leave rules carry accrued days and require a new opening when the unit changes", () => {
  const employee = profileEmployee([], [paidLeave("november", "2026-11-03"), paidLeave("december", "2026-12-01")]);
  employee.restaurantProfiles[0].snapshot.dateOnPost = date("2026-11-01");
  const rule = { startMonth: "2026-11", referenceMonth: 6, unit: "businessDays", excludeHolidays: false, preserveCarry: true, assimilated: ["paid_leave"] };
  const old = input("leaveRules", "-", rule);
  const next = input("leaveRules", "2026-12-01", { ...rule, excludeHolidays: true });
  const closed = (inputs) => report({ employee, from: "2026-11-01", to: "2026-11-30", inputs }).rows[0].leaveBalance;
  assert.deepEqual(closed([old, next]), closed([old]));
  const after = (extra) => report({ employee, from: "2026-12-01", to: "2026-12-31", asOf: "2026-12-31", inputs: [old, ...extra] }).rows[0];
  assert.deepEqual([after([next]).leaveBalance.currentAcquired, after([next]).leaveBalance.currentUsed], [5, 2]);
  const differentUnit = { ...next, values: { ...rule, unit: "workdays" } };
  assert.equal(after([differentUnit]).leaveStatus, "needsOpening");
  const opening = input("leave", "2026-11-30", { previousBalance: 0, currentBalance: 2 });
  assert.equal(after([differentUnit, opening]).leaveStatus, "automatic");
  assert.equal(after([differentUnit, opening]).leaveBalance.currentBalance, 3.08);
});

test("annual closing deducts weekly excess already paid and includes hours carried at initialization", () => {
  const employee = profileEmployee(workWeek("2026-10-26", [9, 9, 9, 9, 11]), [], { contractualUnit: "week", contractualValue: 35 });
  employee.restaurantProfiles[0].snapshot.dateOnPost = date("2025-11-02");
  const annual = validateValues("annual", { initialized: "2026-10-26", opening: 100, target: 140, weeklyLimit: 44, includeSunday: true }, "2025-11-02");
  assert.ok(annual);
  const result = report({ employee, inputs: [input("annual", "2025-11-02", annual)],
    from: "2026-10-26", to: "2026-11-01" }).rows[0].values;
  assert.deepEqual([result.annualWorked, result.annualWeeklyPaid, result.annualClosingExtra], [147 * 60, 180, 240]);
});

test("a shortened annual cycle deducts paid weekly hours from the opening and closing settlement once", () => {
  const employee = profileEmployee(workWeek("2026-11-02", [9, 9, 9, 9, 10]), [], { contractualUnit: "week", contractualValue: 35 });
  const cycle = validateValues("annual", { initialized: "2026-11-02", end: "2026-11-08", opening: 100,
    openingWeeklyPaid: 2, target: 140, weeklyLimit: 44, includeSunday: true }, "2026-10-01");
  const movement = validateValues("hoursEntry", { operation: "paid", hours: 1, annualClosing: true }, "2026-11-08");
  const inputs = [input("annual", "2026-10-01", cycle), input("hoursEntry", "2026-11-08", movement)];
  const values = report({ employee, inputs, from: "2026-11-01", to: "2026-11-15" }).rows[0].values;
  assert.equal(values.annualWorked, 8760);
  assert.equal(values.annualWeeklyPaid, 240);
  assert.equal(values.annualClosingSettled, 60);
  assert.equal(values.annualClosingExtra, 60);
  const paidAfterClosing = input("hoursEntry", "2026-12-03", { entries: [{ operation: "paid", hours: 1,
    annualClosing: true, annualCycleStart: "2026-10-01" }] });
  const nextReport = report({ employee, inputs: [...inputs, paidAfterClosing],
    from: "2026-12-01", to: "2026-12-15", asOf: "2026-12-16" }).rows[0].values;
  assert.equal(nextReport.annualClosingSettled, 120);
  assert.equal(nextReport.annualClosingExtra, 0);
});

test("the day forfait shows declared insufficient rest and computes authorized HCR waived days by tranche", () => {
  const employee = profileEmployee([], [], { contractType: "CDI" });
  const cycle = validateValues("dayForfait", { end: "2026-12-31", target: 210, initialized: "2026-11-02", opening: 210,
    waivedDays: 6, waiverSignedOn: "2026-09-10", dayValue: 200 }, "2026-01-01");
  assert.ok(cycle);
  const declaration = validateValues("dayEntry", { worked: 1, absent: 0, rest: 0, restHours: 9, workloadAlert: true }, "2026-11-02");
  const inputs = [input("dayForfait", "2026-01-01", cycle),
    ...Array.from({ length: 6 }, (_, index) => input("dayEntry", `2026-11-0${2 + index}`, declaration))];
  const data = report({ employee, inputs });
  const row = data.rows[0];
  assert.equal(row.values.dayForfaitWaivedWorked, 6);
  assert.equal(row.values.dayForfaitWaiverPremium, 200);
  assert.equal(row.values.dayForfaitWaiverGross, 1400);
  assert.ok(row.notes.some(({ message }) => /repos quotidien/.test(message)));
  const [, details] = parseXlsxSheets(buildPersonnelReportWorkbook(data));
  assert.ok(details.rows.some((cells) => cells.includes(9) && cells.includes("Charge à examiner")));
});

test("adjacent annual cycles leave ambiguous weekly premiums and an unlabelled combined cycle unavailable", () => {
  const employee = profileEmployee(workWeek("2026-12-28", [8, 8, 8, 8, 8, 8, 8]), [], { contractualUnit: "week", contractualValue: 35 });
  const inputs = [
    input("overtime", "2026-12-28", { ...overtimeRules, source: "planning" }),
    input("annual", "2026-01-01", { target: 1607, initialized: "2026-12-28", opening: 1450, weeklyLimit: 39, includeSunday: true }),
    input("annual", "2027-01-01", { target: 1607, initialized: "2027-01-01", opening: 0, weeklyLimit: 44, includeSunday: true }),
  ];
  const view = report({ employee, from: "2026-12-28", to: "2027-01-10", asOf: "2027-01-11", inputs }).rows[0];
  assert.equal(view.values.referenceWorked, 56 * 60);
  assert.equal(view.values.annualRemaining, undefined);
  assert.equal(view.values.exceptional, null);
  assert.ok(view.notes.some(({ message }) => /plusieurs cycles/.test(message)));
});

test("an annual cycle that starts midweek still reports its worked hours independently of boundary premiums", () => {
  const employee = profileEmployee(workWeek("2026-11-02", [8, 8, 8, 8, 8]), [], { contractualUnit: "week", contractualValue: 35 });
  const inputs = [input("overtime", "2026-11-02", { ...overtimeRules, source: "planning" }),
    input("annual", "2026-11-05", { target: 1607, initialized: "2026-11-05", opening: 0, weeklyLimit: 39, includeSunday: true })];
  const { values } = report({ employee, inputs, from: "2026-11-05", to: "2026-11-30" }).rows[0];
  assert.equal(values.annualWorked, 960);
  assert.equal(values.annualRemaining, 1591 * 60);
  assert.equal(values.annualWeeklyPaid, null);
  assert.equal(values.exceptional, null);
});

test("a validated badge without planning accrues leave and an eligible absence maintains a meal indemnity", () => {
  const employee = profileEmployee([], [paidLeave("leave", "2026-11-12")], { contractualUnit: "week", contractualValue: 35 });
  employee.restaurantProfiles[0].snapshot.dateOnPost = date("2026-10-01");
  const clock = session("validated", "2026-10-14T08:00", "2026-10-14T16:00", {
    reviews: [{ type: "validated", at: date("2026-10-14T16:15") }],
  });
  const inputs = [
    input("leaveRules", "-", { startMonth: "2026-10", referenceMonth: 6, unit: "businessDays", excludeHolidays: false, preserveCarry: true, assimilated: [] }),
    input("absenceRules", "-", { categories: { paid_leave: { payer: "employer", meal: 1 } } }),
    input("rules", "2026-11", { mode: "combined", basis: "days", quantity: 1 }),
  ];
  const result = report({ employee, sessions: [clock], inputs });
  assert.deepEqual([result.rows[0].values.currentAcquired, result.rows[0].values.mealsDue,
    result.rows[0].values.compensation, result.rows[0].absences[0].payrollMinutes], [2.5, 1, 1, 420]);
  const detail = entries(buildPersonnelReportWorkbook(result))["xl/worksheets/sheet3.xml"];
  assert.match(detail, /r="T\d+" s="4"><v>7<\/v>/);
});

test("weekly overtime splits contractual and exceptional bands even when the report displays only Friday", () => {
  assert.ok(overtimeRules);
  assert.equal(validateValues("overtime", { ...overtimeRules, secondEnd: 38 }), null);
  const employee = profileEmployee(Array.from({ length: 5 }, (_, index) => ({
    _id: `shift${index}`, start: date(`2026-11-0${index + 2}T08:00`), end: date(`2026-11-0${index + 2}T17:00`),
  })), [], { contractualUnit: "week", contractualValue: 39 });
  const inputs = [input("overtime", "2026-11-02", overtimeRules)];
  const full = report({ from: "2026-11-02", to: "2026-11-08", employee, inputs });
  assert.deepEqual([full.rows[0].values.structural10, full.rows[0].values.extra20,
    full.rows[0].values.extra50, full.rows[0].values.premiums], [240, 240, 120, 600]);
  const single = report({ from: "2026-11-06", to: "2026-11-06", employee, inputs });
  assert.deepEqual([single.rows[0].values.structural10, single.rows[0].values.extra20, single.rows[0].values.extra50], [48, 240, 120]);
  assert.equal(single.rows[0].values["2026-W45"], 360);
  assert.equal(single.rows[0].values.planned, 540);
  assert.match(entries(buildPersonnelReportWorkbook(full))["xl/worksheets/sheet1.xml"], /Heures de nuit 0%/);
});

test("overtime distinguishes part-time bands, credited leave, and periods awaiting validation", () => {
  const employee = profileEmployee([
    { _id: "single", start: date("2026-11-06T04:00"), end: date("2026-11-07T02:00") },
  ], [paidLeave("leave", "2026-11-03")], { contractualUnit: "week", contractualValue: 20 });
  const result = report({ from: "2026-11-02", to: "2026-11-08", employee,
    inputs: [input("overtime", "2026-11-02", overtimeRules)] }).rows[0].values;
  assert.deepEqual([result.complement10, result.complement25, result.night0, result.exceptional], [120, 240, 420, 360]);
  const pending = report({ from: "2026-11-02", to: "2026-11-08", employee,
    inputs: [input("overtime", "2026-11-02", { ...overtimeRules, source: "validated" })] }).rows[0].values;
  assert.equal(pending.premiums, null);
  const alerts = report({ from: "2026-11-02", to: "2026-11-08", employee,
    inputs: [input("overtime", "2026-11-02", { ...overtimeRules, ordinary: 25 })] }).rows[0].values;
  assert.equal(alerts.overtimeNeedsReview, true);
  assert.equal(alerts.complement10, null);
});

test("paid leave accrues automatically, deduplicates approved absences, and projects future leave separately", () => {
  const approved = paidLeave("approved", "2026-11-03");
  const employee = profileEmployee([
    { _id: "day", start: date("2026-11-02T08:00"), end: date("2026-11-02T12:00") },
    { ...approved, _id: "projection", isLeave: true, leaveRequestId: approved._id },
  ], [approved, paidLeave("half", "2026-11-05", "morning"), paidLeave("pending", "2026-11-06", "full", "pending")]);
  employee.restaurantProfiles[0].snapshot.dateOnPost = date("2026-11-01");
  const rules = { startMonth: "2026-11", referenceMonth: 6, unit: "businessDays", excludeHolidays: false, preserveCarry: true, assimilated: ["paid_leave"] };
  assert.ok(validateValues("leaveRules", rules));
  const inputs = [input("leaveRules", "-", rules)];
  const current = report({ employee, inputs, asOf: "2026-11-04" }).rows[0];
  assert.equal(current.leaveStatus, "automatic");
  assert.deepEqual([current.values.currentAcquired, current.values.currentUsed, current.values.scheduled, current.values.leaveAvailable], [0.3, 1, 0.5, -1.2]);
  const monthEnd = report({ employee, inputs }).rows[0].values;
  assert.deepEqual([monthEnd.currentAcquired, monthEnd.currentUsed, monthEnd.scheduled, monthEnd.leaveAvailable], [2.5, 1.5, 0, 1]);
});

test("historical leave requires an opening and rolls unused rights across the reference date", () => {
  const employee = profileEmployee([], [paidLeave("leave", "2026-06-10")]);
  employee.restaurantProfiles[0].snapshot.dateOnPost = date("2026-04-01");
  const rules = input("leaveRules", "-", { startMonth: "2026-06", referenceMonth: 6, unit: "businessDays",
    excludeHolidays: false, preserveCarry: true, assimilated: ["paid_leave"] });
  assert.equal(report({ employee, inputs: [rules], from: "2026-06-01", to: "2026-06-30" }).rows[0].leaveStatus, "needsOpening");
  const snapshot = input("leave", "2026-05-31", { previousBalance: 2, currentBalance: 5.5, currentAcquired: 8.5, currentUsed: 3 });
  const output = report({ employee, inputs: [rules, snapshot], from: "2026-06-01", to: "2026-06-30" });
  assert.deepEqual([output.rows[0].values.previousBalance, output.rows[0].values.currentAcquired, output.rows[0].values.leaveAvailable], [7, 2.5, 9.5]);
  assert.match(entries(buildPersonnelReportWorkbook(output))["xl/worksheets/sheet5.xml"], /Calcul automatique/);
});

test("leave honors configured workdays and combines morning and afternoon without double-counting", () => {
  const employee = profileEmployee([], [
    paidLeave("morning", "2026-11-07", "morning"), paidLeave("copy", "2026-11-07", "morning"),
    paidLeave("afternoon", "2026-11-07", "afternoon"), paidLeave("weekly-rest", "2026-11-09"),
  ]);
  employee.restaurantProfiles[0].snapshot.dateOnPost = date("2026-11-01");
  const options = { startMonth: "2026-11", referenceMonth: 6, unit: "workdays", excludeHolidays: false, preserveCarry: true,
    assimilated: ["paid_leave"], weekdays: [2, 3, 4, 5, 6] };
  assert.equal(validateValues("leaveRules", { ...options, weekdays: [1, 1, 2, 3, 4] }), null);
  const { values } = report({ employee, inputs: [input("leaveRules", "-", validateValues("leaveRules", options))] }).rows[0];
  assert.deepEqual([values.currentUsed, values.currentAcquired, values.leaveAvailable], [1, 2.08, 1.08]);
});

test("meal rights use planning or validated paid shifts, separately from known consumption", () => {
  const employee = profileEmployee([
    { _id: "first", start: date("2026-11-02T09:00"), end: date("2026-11-02T14:00") },
    { _id: "second", start: date("2026-11-03T09:00"), end: date("2026-11-03T14:00") },
    { _id: "third", start: date("2026-11-04T09:00"), end: date("2026-11-04T14:00") },
    { _id: "fourth", start: date("2026-11-05T09:00"), end: date("2026-11-05T14:00") },
  ]);
  const sessions = [
    session("validated", "2026-11-03T09:00", "2026-11-03T14:00", {
      payroll: { clockInAt: date("2026-11-03T09:00"), clockOutAt: date("2026-11-03T11:00") },
      reviews: [{ type: "validated", at: date("2026-11-03T15:00") }],
      mealCountOverride: 9,
    }),
    session("pending", "2026-11-05T09:00", "2026-11-05T11:00"),
  ];
  const inputs = [
    input("rules", "2026-10", validateValues("rules", { mode: "combined", basis: "criteria",
      criteria: [{ start: "11:30", end: "14:30", minimum: 120 }], amount: 4.25 })),
    input("meals", "2026-11-02", { taken: 1 }),
    input("meals", "2026-11-05", { taken: 0 }),
    input("meals", "2026-11-04", { taken: 10 }, "another-profile"),
  ];
  const attendance = [{ employee: employeeId, shift: "third", shiftDate: "2026-11-04", absent: true, validated: true }];
  const data = report({ employee, inputs, sessions, attendance });
  const { values, mealDays } = data.rows[0];
  assert.deepEqual([values.mealsDue, values.benefits, values.compensation, values.mealCost], [2, 1, 1, 4.25]);
  assert.deepEqual(mealDays.slice(0, 4).map(({ due, taken }) => [due, taken]), [[1, 1], [0, null], [0, null], [1, 0]]);
  const excel = entries(buildPersonnelReportWorkbook(data));
  assert.match(excel["xl/worksheets/sheet1.xml"], /<v>4\.25<\/v>/);
  assert.match(excel["xl/worksheets/sheet3.xml"], /Avantages Nature/);
  const unknown = report({ employee, inputs: inputs.filter(({ date }) => date !== "2026-11-05"), sessions, attendance }).rows[0].values;
  assert.deepEqual([unknown.mealsDue, unknown.benefits, unknown.compensation], [2, null, null]);
});

test("fixed meal amounts are shown only for complete contract months, while pay inputs keep their scopes", () => {
  const employee = profileEmployee([], [], { contractualValue: 39, contractualUnit: "week" });
  employee.restaurantProfiles[0].snapshot.dateOnPost = date("2026-11-01");
  const inputs = [
    input("contract", "-", { transport: 30.5, grossSalary: 2500, monthlyContractHours: 169 }),
    input("variables", "2026-11", { bonus: 100, bonusLabel: "=Prime", advance: -50 }),
    input("variables", "2026-10", { bonus: 75 }),
    input("rules", "2026-11", { mode: "indemnities", basis: "monthly", quantity: 40 }),
    input("leave", "2026-11-30", { leaveAvailable: 13.5 }),
  ];
  const full = report({ employee, inputs });
  const { values, leaveBalance } = full.rows[0];
  assert.deepEqual([values.mealsDue, values.compensation, values.grossSalary, values.monthlyHours, values.transport], [40, 40, 2500, 169, 30.5]);
  assert.deepEqual([values.bonus, values.advance, values.bonusLabel, leaveBalance.leaveAvailable], [100, -50, "=Prime", 13.5]);
  assert.match(entries(buildPersonnelReportWorkbook(full))["xl/worksheets/sheet5.xml"], /<v>13\.5<\/v>/);
  assert.equal(report({ employee, inputs, to: "2026-11-29" }).rows[0].values.mealsDue, null);
  assert.equal(validateValues("variables", { advance: 5 }), null);
  assert.equal(validateValues("rules", { mode: "combined", basis: "criteria", criteria: [{ start: "11:00" }] }), null);
});

test("clocked payroll shares cross midnight and DST boundaries without inflating the planning total", () => {
  const overnight = session("oct", "2026-10-31T23:30", "2026-11-01T02:00");
  const employee = profileEmployee([{ _id: "overnight", start: overnight.clockInAt, end: overnight.clockOutAt }]);
  const october = report({ employee, sessions: [overnight], from: "2026-10-31", to: "2026-10-31" }).rows[0].values;
  const november = report({ employee, sessions: [overnight], from: "2026-11-01", to: "2026-11-01" }).rows[0].values;
  assert.equal(october.planned, 150);
  assert.equal(november.planned, undefined);
  assert.deepEqual([october.gross, november.gross, october.paid, november.paid], [30, 120, 30, 120]);
  const dst = session("clock-dst", "2026-10-25T00:30", "2026-10-25T04:30");
  assert.equal(report({ employee, sessions: [dst], from: "2026-10-25", to: "2026-10-25" }).totals.paid, 300);
});

test("absences only include applicable records, deduplicate linked approvals and distinguish hours from days", () => {
  const approved = { _id: "leave", start: date("2026-10-31T00:00"), end: date("2026-11-02T23:59:59"),
    status: "approved", type: "full", absenceType: "paid_leave" };
  const rejected = { ...approved, _id: "rejected", status: "rejected" };
  const employee = profileEmployee([
    { ...approved, _id: "leave-shift-a", isLeave: true, leaveRequestId: "leave" },
    { ...approved, _id: "leave-shift-b", isLeave: true, leaveRequestId: "leave" },
    { ...rejected, _id: "orphan", isLeave: true, leaveRequestId: "rejected" },
    { _id: "admin", start: date("2026-11-07T09:00"), end: date("2026-11-07T11:00"), isLeave: true, absenceDuration: "custom" },
    { _id: "validated", start: date("2026-11-08T09:00"), end: date("2026-11-08T10:00") },
    { _id: "not-validated", start: date("2026-11-09T09:00"), end: date("2026-11-09T10:00") },
  ], [approved, rejected, { ...approved, _id: "pending", status: "pending" }]);
  const result = report({ employee, attendance: [
    { employee: employeeId, shift: "validated", shiftDate: "2026-11-08", absent: true, validated: true },
    { employee: employeeId, shift: "not-validated", shiftDate: "2026-11-09", absent: true, validated: false },
  ] });
  const { values } = result.rows[0];
  assert.deepEqual([values.absenceCount, values.absenceDays, values.absenceMinutes], [3, 2, 180]);
  assert.equal(values["absence:paid_leave"], 1);
  assert.equal(result.totals.paid, null);
});

test("report filters preserve the unfiltered roster and reject invalid or overly long periods", () => {
  const employee = profileEmployee([], [], { contractualUnit: "month", contractualValue: 151.67, payrollCode: "0004" });
  const filters = validateReportFilters({ from: "2026-11-01", to: "2026-11-30", search: " CUISINÉ " }, () => true);
  assert.equal(filters.search, "cuisine");
  assert.equal(validateReportFilters({ ...filters, to: "2027-03-01" }, () => true), null);
  assert.equal(validateReportFilters({ ...filters, employeeId: "invalid" }, () => false), null);
  assert.equal(report({ employee, search: "0004", post: "cuisine" }).rows[0].values.monthlyHours, 151.67);
  const excluded = report({ employee, employeeId: "unknown" });
  assert.equal(excluded.rows.length, 0);
  assert.equal(excluded.options.length, 1);
  const former = report({ sessions: [session("former", "2026-11-02T08:00", "2026-11-02T12:00",
    { employeeSnapshot: { firstname: "Dani", lastname: "Ancien" } })] }).rows[0];
  assert.equal(former.former, true);
  assert.equal(former.values.paid, 240);
});

test("the contract start follows the employee profile and falls back to the historical date only when unset", () => {
  const employee = profileEmployee();
  employee.dateOnPost = date("2026-10-05");
  employee.restaurantProfiles.unshift({ restaurant: "other", snapshot: { dateOnPost: date("2026-01-01") } });
  assert.equal(report({ employee }).rows[0].values.contractStart, "2026-11-02");
  const current = employee.restaurantProfiles.find((profile) => profile.restaurant === restaurantId);
  delete current.snapshot.dateOnPost;
  assert.equal(report({ employee }).rows[0].values.contractStart, "2026-10-05");
  current.snapshot.dateOnPost = null;
  assert.equal(report({ employee }).rows[0].values.contractStart, null);
});

function entries(zip) {
  const files = {};
  for (let offset = 0; zip.readUInt32LE(offset) === 0x04034b50;) {
    const size = zip.readUInt32LE(offset + 18);
    const nameLength = zip.readUInt16LE(offset + 26);
    const dataOffset = offset + 30 + nameLength + zip.readUInt16LE(offset + 28);
    files[zip.toString("utf8", offset + 30, offset + 30 + nameLength)] = zip.toString("utf8", dataOffset, dataOffset + size);
    offset = dataOffset + size;
  }
  return files;
}

test("paid leave uses a dated five or six day basis without moving the contract workdays", () => {
  const employee = profileEmployee(workWeek("2026-11-02", [8, 8, 8]), [
    paidLeave("fri", "2026-11-06"), paidLeave("sat", "2026-11-07", "morning"),
  ], { contractualUnit: "week", contractualValue: 36 });
  const run = (paidLeaveDays, to = "2026-11-08") => report({ employee, from: "2026-11-05", to,
    inputs: [input("overtime", "2026-11-02", validateValues("overtime", { ...overtimeRules, paidLeaveDays }))],
  }).rows[0];
  const [five, six] = [run(5), run(6)];
  assert.equal(five.weeklyHours["2026-W45"].plannedWeekCredit, 648);
  assert.equal(six.weeklyHours["2026-W45"].plannedWeekCredit, 540);
  assert.equal(six.weeklyHours["2026-W45"].plannedWeek, 1440);
  assert.equal(six.absences.reduce((sum, item) => sum + item.payrollMinutes, 0), 540);
  assert.equal(run(6, "2026-11-07").weeklyHours["2026-W45"].plannedWeek, undefined);
  assert.deepEqual(validateValues("overtime", { enabled: false, paidLeaveDays: 6 }), { enabled: false, paidLeaveDays: 6 });
  assert.equal(validateValues("overtime", { enabled: false, paidLeaveDays: 7 }), null);
});

test("a verified historical service contributes once to the report and does not generate a shift or a punch", () => {
  const employee = profileEmployee([], [], { contractualUnit: "week", contractualValue: 35 });
  employee.historicalImport = "batch-fixture";
  const shift = { start: "2026-11-08T18:00:00+01:00", end: "2026-11-08T23:00:00+01:00", breakMinutes: 30, position: "Cuisine" };
  const history = input("historicalWork", "2026-11-08", { source: "skello", batch: "batch-fixture", services: [shift], taken: 1 });
  const rules = input("overtime", "2026-11-02", validateValues("overtime", { ...overtimeRules, source: "planning",
    planningAttribution: "shiftStart", plannedNightGross: true, countHolidays: true, sundayRate: 50 }));
  const meal = input("rules", "2026-11", validateValues("rules", { mode: "combined", basis: "days", quantity: 2, amount: 4 }));
  const run = (...historyRecords) => report({ employee, from: "2026-11-08", to: "2026-11-08", inputs: [rules, meal, ...historyRecords] });
  const output = run(history);
  const row = output.rows[0];
  assert.equal(row.weeklyHours["2026-W45"].historicalWeek, 270);
  assert.equal(row.values.referenceWorked, 270);
  assert.equal(row.values.referencePause, 30);
  assert.equal(row.values.night0, 60);
  assert.equal(row.values.sunday50, 270);
  assert.equal(row.values.holidays, 0);
  assert.deepEqual([row.values.mealsDue, row.values.benefits, row.values.compensation], [2, 1, 1]);
  assert.equal(row.values.planned, undefined);
  assert.equal(row.values.paid, undefined);
  assert.equal(row.values.worked, undefined);
  assert.equal(validInputDate("historicalWork", history.date), false);
  assert.equal(run({ ...history, values: { ...history.values, batch: "other-batch" } }).rows[0].values.referenceWorked, 0);
  assert.equal(run({ ...history, values: { ...history.values, services: [shift, shift] } }).rows[0].values.referenceWorked, 0);
  const overlapping = { ...shift, start: "2026-11-08T22:00:00+01:00", end: "2026-11-08T23:30:00+01:00" };
  const overlappingValues = { ...history.values, services: [shift, overlapping] };
  assert.equal(run({ ...history, values: overlappingValues }).rows[0].values.referenceWorked, 0);
  const attested = run({ ...history, values: { ...overlappingValues, overlapVerified: true } }).rows[0];
  assert.equal(attested.values.referenceWorked, 330);
  assert.equal(attested.weeklyHours["2026-W45"].historicalOverlap, true);
  assert.equal(attested.values.planned, undefined);
  employee.restaurantProfiles[0].shifts.push({ ...shift, start: date(shift.start), end: date(shift.end), _id: "native" });
  const native = run(history).rows[0];
  assert.equal(native.weeklyHours["2026-W45"].historicalWeek, undefined);
  assert.equal(native.values.referenceWorked, 270);
  const files = entries(buildPersonnelReportWorkbook(output));
  assert.match(files["xl/worksheets/sheet2.xml"], /Semaine 45/);
  assert.match(files["xl/worksheets/sheet3.xml"], /<v>4\.5<\/v>/);
});

test("a recorded zero overrides an imported service meal without changing its source quantity", () => {
  const day = "2026-11-08";
  const employee = profileEmployee([], [], { contractualUnit: "week", contractualValue: 35 });
  const historical = input("historicalWork", day, { source: "skello", version: 2, services: [{
    start: `${day}T18:00:00+01:00`, end: `${day}T23:00:00+01:00`, breakMinutes: 30, worked: 270,
    mealsDue: 2, mealsTaken: 1,
  }] });
  const meal = input("rules", "2026-11", { mode: "combined", basis: "days", quantity: 2, amount: 4.4 });
  const run = (extra = []) => report({ employee, from: day, to: day, inputs: [historical, meal, ...extra] }).rows[0];
  assert.equal(run().values.benefits, 1);
  assert.equal(run().values.mealCost, null);
  const corrected = run([input("meals", day, { taken: 0 })]);
  assert.equal(corrected.values.benefits, 0);
  assert.equal(corrected.values.mealsDue, 2);
  assert.equal(corrected.values.mealCost, 0);
  assert.equal(corrected.mealDays[0].taken, 0);
  assert.equal(corrected.days[0].sourceServices[0].mealsTaken, 1);
});

test("a configured report keeps timed sick leave in the weekly total and mensalizes structural hours for a full month", () => {
  const employee = profileEmployee(workWeek("2026-11-02", [8, 8, 8, 8]), [
    { _id: "sick", start: date("2026-11-06T08:00"), end: date("2026-11-06T16:00"),
      type: "custom", status: "approved", absenceType: "sick_leave" },
  ], { contractualUnit: "week", contractualValue: 39 });
  employee.restaurantProfiles[0].snapshot.dateOnPost = date("2026-10-01");
  const rules = input("overtime", "2026-10-26", validateValues("overtime", {
    ...overtimeRules, source: "planning", planningAttribution: "shiftStart", structuralMonthly: true,
  }));
  const result = report({ employee, inputs: [rules] });
  const data = result.rows[0];
  assert.equal(data.weeklyHours["2026-W45"].timedSicknessWeek, 480);
  assert.equal(data.weeklyHours["2026-W45"].plannedWeekSurplus, null);
  assert.equal(data.values.normalHours, 60);
  assert.equal(data.values.exceptional, 0);
  assert.equal(data.values.structural10, 1040);
  const [summary] = parseXlsxSheets(buildPersonnelReportWorkbook(result));
  assert.equal(summary.rows[3][summary.rows[2].indexOf("Dépassement hors tranches majorées (h)")], 1);
});

test("December structural hours use the configured fixed monthly or calendar basis", () => {
  const from = "2026-12-01", to = "2026-12-31";
  for (const [volume, fixed, calendar] of [[21, 0, 0], [35, 0, 0], [39, 1040, 1104], [44, 2340, 2484]]) {
    const employee = profileEmployee([], [], { contractualUnit: "week", contractualValue: volume });
    for (const [structuralMonthly, expected] of [[true, fixed], [false, calendar]]) {
      const inputs = [input("overtime", "2026-11-30", { ...overtimeRules, source: "planning", structuralMonthly })];
      const { values } = report({ employee, from, to, inputs }).rows[0];
      assert.equal(values.structural, expected, `${volume} h · ${structuralMonthly}`);
      assert.equal(values.exceptional, 0);
    }
  }
});

test("an Extra keeps recorded work but has no structural hours inferred from a weekly reference", () => {
  const extra = profileEmployee(workWeek("2026-12-07", [4]), [], { contractualUnit: "week", contractualValue: 39, contractType: "Extra" });
  const inputs = [input("overtime", "2026-11-30", { ...overtimeRules, source: "planning", structuralMonthly: true })];
  const result = report({ employee: extra, from: "2026-12-01", to: "2026-12-31", inputs });
  assert.equal(result.rows[0].values.structural, null);
  assert.equal(result.rows[0].values.monthlyHours, null);
  assert.equal(result.rows[0].values.referenceWorked, 240);
  assert.ok(result.rows[0].notes.some(({ message }) => /vacations/i.test(message)));
});

test("the Extra report keeps each engagement and calculates HCR leave indemnity only from declared total gross", () => {
  const employee = profileEmployee([], [], { contractType: "Extra" });
  const inputs = [input("extraEngagement", "2026-11-05", { reference: "A", end: "2026-11-06", gross: 112.35, hourlyRate: 16, hcr: true }),
    input("extraEngagement", "2026-11-12", { reference: "B", end: "2026-11-12", gross: null, hourlyRate: 16.25, hcr: true })];
  const result = report({ employee, inputs });
  const row = result.rows[0];
  assert.equal(row.values.extraEngagements, 2);
  assert.equal(row.values.extraLeaveIndemnity, null);
  assert.deepEqual(row.extraEngagements.map(({ reference, leaveIndemnity }) => [reference, leaveIndemnity]), [["A", 11.24], ["B", null]]);
  assert.equal(report({ employee, inputs: inputs.slice(0, 1) }).rows[0].values.extraLeaveIndemnity, 11.24);
  const [, details] = parseXlsxSheets(buildPersonnelReportWorkbook(result));
  assert.ok(details.rows.flat().includes("Indemnité de congés HCR (€)"));
  assert.ok(details.rows.flat().includes(11.24));
});

test("Extra services are assigned once and weekly premiums use the cumulative hours and the vacation rate", () => {
  const shifts = [...workWeek("2026-11-02", [9, 9, 9, 8]), {
    _id: "midday", start: date("2026-11-06T11:00"), end: date("2026-11-06T13:00"),
  }, {
    _id: "evening", start: date("2026-11-06T22:00"), end: date("2026-11-07T04:00"),
  }];
  const employee = profileEmployee(shifts, [], { contractType: "Extra" });
  const first = input("extraEngagement", "2026-11-02", { reference: "A", end: "2026-11-05", hourlyRate: 16, hcr: true });
  const second = input("extraEngagement", "2026-11-06", { reference: "B", end: "2026-11-06", startTime: "11:00", hourlyRate: 16, hcr: true });
  const third = input("extraEngagement", "2026-11-06", { reference: "C", end: "2026-11-07", startTime: "22:00", hourlyRate: 20, gross: 150, hcr: true });
  const rule = input("overtime", "2026-11-02", { ...overtimeRules, source: "planning" });
  const result = report({ employee, inputs: [rule, first, second, third] });
  const extras = result.rows[0].extraEngagements;
  assert.notEqual(result.rows[0].values.overtimeNeedsReview, true);
  assert.deepEqual(extras.map(({ worked, overtime, night }) => [worked, overtime, night]), [[2100, 0, 0], [120, 120, 0], [360, 360, 360]]);
  assert.deepEqual(extras.map(({ overtimeAmount }) => overtimeAmount), [0, 3.2, 20]);
  assert.equal(extras[2].leaveIndemnity, 15);
  const [, details] = parseXlsxSheets(buildPersonnelReportWorkbook(result));
  assert.ok(details.rows.some((row) => row.includes("C") && row.includes(20) && row.includes(6)));
});

test("the Extra May Day indemnity uses declared pay for the day and stays separate from gross", () => {
  const day = "2027-05-01";
  const employee = profileEmployee(workWeek(day, [6]), [], { contractType: "Extra" });
  const vacation = validateValues("extraEngagement", { reference: "May Day", end: day, gross: 300, hourlyRate: 16,
    hcr: true, mayDaySalary: 115 }, day);
  const row = report({ employee, from: day, to: day, asOf: "2027-05-03",
    inputs: [input("extraEngagement", day, vacation)] }).rows[0];
  assert.equal(row.values.extraMayDay, 360);
  assert.equal(row.values.extraMayDayIndemnity, 115);
  assert.equal(row.values.extraLeaveIndemnity, 30);
});

test("an Extra's adjusted clock-in keeps the vacation linked to its planned service", () => {
  const day = "2026-11-06";
  const shifts = [
    { _id: "early", start: date(`${day}T11:00`), end: date(`${day}T13:00`) },
    { _id: "late", start: date(`${day}T19:00`), end: date(`${day}T22:00`) },
  ];
  const employee = profileEmployee(shifts, [], { contractType: "Extra" });
  const clock = session("late-in", `${day}T11:15`, `${day}T13:00`, { shift: "early", reviews: [{ type: "validated" }] });
  const inputs = [
    input("overtime", "2026-11-02", overtimeRules),
    input("extraEngagement", day, { reference: "A", startTime: "11:00", end: day, hourlyRate: 16, hcr: true }),
    input("extraEngagement", day, { reference: "B", startTime: "19:00", end: day, hourlyRate: 16, hcr: true }),
  ];
  const [row] = report({ employee, inputs, sessions: [clock] }).rows;
  assert.deepEqual(row.extraEngagements.map(({ worked }) => worked), [105, 180]);
});

test("successive seasonal contracts qualify for guaranteed holidays and keep settlement due at the end of the season", () => {
  const first = input("contractPeriod", "2025-01-01", { contractType: "CDD saisonnier", weeklyHours: 35, end: "2025-06-30" });
  const second = input("contractPeriod", "2026-07-01", { contractType: "CDD saisonnier", weeklyHours: 35, end: "2026-11-30" });
  const rule = input("overtime", "2026-01-01", { ...overtimeRules, guaranteedHolidays: ["2026-11-01", "2026-11-11"] });
  const holiday = session("seasonal-holiday", "2026-11-11T12:00", "2026-11-11T16:00", { reviews: [{ type: "validated" }] });
  const employee = profileEmployee([], [], {});
  const run = (contracts) => report({ employee, inputs: [rule, ...contracts], sessions: [holiday] }).rows[0];
  assert.equal(run([second]).values["rest:holidayDays:credit"], undefined);
  const eligible = run([first, second]);
  assert.equal(eligible.values["rest:holidayDays:credit"], 1);
  assert.ok(eligible.notes.some(({ message }) => /rémunérer.*30\/11\/2026/.test(message)));
});

test("the dated workplace calendar applies its local holidays to the report", () => {
  const employee = profileEmployee(workWeek("2026-12-26", [6]), [], { contractualUnit: "week", contractualValue: 35, contractType: "CDI" });
  const localRule = validateValues("overtime", { ...overtimeRules, holidayRate: 25, holidayCalendar: "alsaceMoselle" });
  const options = { employee, from: "2026-12-26", to: "2026-12-26", asOf: "2026-12-29" };
  const run = (values) => report({ ...options, inputs: [input("overtime", "2026-12-21", values)] }).rows[0].values.holidays25;
  assert.equal(run(localRule), 360);
  assert.equal(run({ ...localRule, holidayCalendar: "france" }), 0);
});

test("an agreed RTT deadline keeps the existing balance and identifies approved days still planned", () => {
  const employee = profileEmployee([], [paidLeave("planned-rtt", "2026-11-23")], { contractualUnit: "week", contractualValue: 35 });
  employee.restaurantProfiles[0].leaveRequests[0].absenceType = "rtt";
  const rule = validateValues("restRule", { rttDays: 1, useRttAbsences: true, rttDueOn: "2026-11-14" }, "2026-11-02");
  const opening = input("restEntry", "2026-11-02", { entries: [{ operation: "opening", counter: "rttDays", quantity: 3 }] });
  const result = report({ employee, inputs: [opening, input("restRule", "2026-11-02", rule)], asOf: "2026-11-16" }).rows[0];
  assert.equal(result.values["rest:rttDays:balance"], 3);
  assert.equal(result.values["rest:rttDays:planned"], 1);
  assert.ok(result.notes.some(({ message }) => /Échéance RTT.*14\/11\/2026/.test(message)));
});

test("a guaranteed holiday on a part-time weekly rest follows the documented workdays", () => {
  const employee = profileEmployee([], [paidLeave("rest", "2026-11-11")], { contractualUnit: "week", contractualValue: 24, contractType: "CDI" });
  employee.restaurantProfiles[0].snapshot.dateOnPost = date("2024-01-01");
  employee.restaurantProfiles[0].leaveRequests[0].absenceType = "weekly_rest";
  const rule = input("overtime", "2026-01-01", { ...overtimeRules, guaranteedHolidays: ["2026-11-11"] });
  const qualified = validateValues("restRule", { partTimeWorkdays: 4 }, "2026-01-01");
  const values = report({ employee, inputs: [rule, input("restRule", "2026-01-01", qualified)] }).rows[0].values;
  assert.equal(values["rest:holidayDays:credit"], 0.8);
});

test("a dated Extra has one leave treatment and the indemnity belongs to the end period", () => {
  const employee = profileEmployee(workWeek("2026-11-30", [8]), [], { contractualUnit: "week", contractualValue: 35 });
  employee.restaurantProfiles[0].snapshot.dateOnPost = date("2026-11-01");
  const inputs = [
    input("leaveRules", "2026-11-01", { startMonth: "2026-11", unit: "businessDays", referenceMonth: 6, assimilated: ["paid_leave"] }),
    input("extraEngagement", "2026-11-30", { reference: "A", end: "2026-12-01", gross: 110, hcr: true }),
  ];
  const row = (from, to) => report({ employee, inputs, from, to, asOf: "2026-12-02" }).rows[0];
  assert.equal(row("2026-11-01", "2026-11-30").values.currentAcquired ?? 0, 0);
  assert.equal(row("2026-11-01", "2026-11-30").extraEngagements[0].leaveIndemnity, null);
  assert.equal(row("2026-12-01", "2026-12-31").values.extraLeaveIndemnity, 11);
});

test("contract-independent premiums remain available before the contract dates are established", () => {
  const employee = profileEmployee([], [], { contractualUnit: "week", contractualValue: 21 });
  delete employee.restaurantProfiles[0].snapshot.dateOnPost;
  const validated = { reviews: [{ type: "validated" }] };
  const sessions = [session("night", "2026-11-03T22:00", "2026-11-04T02:00", validated)];
  const inputs = [input("overtime", "2026-11-02", { ...overtimeRules, source: "hybrid", nightRate: 0,
    nightStart: "22:00", nightEnd: "07:00" })];
  const row = report({ employee, sessions, inputs, from: "2026-11-02", to: "2026-11-15" }).rows[0];
  assert.equal(row.values.contractStart, null);
  assert.equal(row.values.weeklyHours, 21);
  assert.equal(row.values.referenceWorked, 240);
  assert.equal(row.values.night0, 240);
  assert.equal(row.weekStatus["2026-W45"].missingContractStart, true);
  assert.equal(row.weekStatus["2026-W46"].missingContractStart, false);
  assert.equal(row.weeklyHours["2026-W46"].breakdown.target, 1260);
});

test("Excel preserves five sheets and grouped headers, encodes typed dates and hours, and never creates formulas", () => {
  const reportData = report({ employee: profileEmployee([], [], { contractualUnit: "week", contractualValue: 35, payrollCode: "0007" }),
    sessions: [session("clock", "2026-11-02T08:00", "2026-11-02T11:45", {
      reviews: [{ type: "validated", at: date("2026-11-02T12:00") }],
    })] });
  const files = entries(buildPersonnelReportWorkbook(reportData));
  const workbook = files["xl/workbook.xml"];
  assert.deepEqual([...workbook.matchAll(/<sheet name="([^"]+)"/g)].map((match) => match[1]),
    ["01-11 - 30-11", "Fiche employés", "Détails", "Absences Employés", "Solde Congés"]);
  const sheet = files["xl/worksheets/sheet1.xml"];
  assert.match(sheet, /mergeCell ref="D2:I2"/);
  assert.match(sheet, /<c r="A4" t="inlineStr"><is><t xml:space="preserve">=2\+2/);
  assert.match(sheet, /<c r="D4" t="inlineStr"><is><t xml:space="preserve">0007/);
  assert.match(sheet, /<c r="G4" s="3"><v>\d+<\/v>/);
  assert.match(sheet, /<c r="[A-Z]+4" s="4"><v>3\.75<\/v>/);
  assert.match(sheet, /Repas Dûs/);
  assert.doesNotMatch(sheet, />Total<\/t>/);
  assert.doesNotMatch(sheet, /<f[ >]/);
  assert.match(files["xl/worksheets/sheet3.xml"], / s="5"><v>/);
  assert.match(files["xl/worksheets/sheet5.xml"], /Soldes saisis dans la fiche salarié/);
});

test("the hybrid overtime basis can differ from the tracking total without changing either calculation", () => {
  const from = "2026-11-02", to = "2026-11-08", week = "2026-W45";
  const employee = profileEmployee(workWeek(from, [8, 8, 8, 8, 8]), [], { contractualUnit: "week", contractualValue: 35 });
  const start = employee.restaurantProfiles[0].shifts[0].start;
  const localHour = DateTime.fromJSDate(start, { zone: "Europe/Paris" });
  const clockIn = localHour.toFormat("yyyy-MM-dd'T'HH:mm"), clockOut = localHour.plus({ hours: 10 }).toFormat("yyyy-MM-dd'T'HH:mm");
  const sessions = [session("first", clockIn, clockOut, { reviews: [{ type: "validated", at: date(clockOut) }] })];
  const run = (source, end = to) => report({ from, to: end, employee, sessions,
    inputs: [input("overtime", from, validateValues("overtime", { ...overtimeRules, source }))] }).rows[0];
  const hybrid = run("hybrid");
  assert.equal(hybrid.weeklyHours[week].retainedWeek, 2400);
  assert.equal(hybrid.weeklyHours[week].breakdown.worked, 2520);
  assert.equal(hybrid.weeklyHours[week].exceptional, 420);
  assert.equal(run("planning").weeklyHours[week].exceptional, 300);
  const validated = run("validated");
  assert.equal(validated.weeklyHours[week].retainedWeek, null);
  assert.equal(validated.weekStatus[week].needsValidation, true);
  assert.equal(run("hybrid", "2026-11-06").weekStatus[week].partialPeriod, true);
});

test("the employee sheet exports the settled weekly premium bands", () => {
  const from = "2026-11-02", to = "2026-11-08";
  const employee = profileEmployee(workWeek(from, [8, 8, 8, 8, 8]), [], { contractualUnit: "week", contractualValue: 35 });
  const inputs = [input("overtime", from, { ...overtimeRules, source: "planning" })];
  const result = report({ employee, from, to, inputs });
  const sheet = parseXlsxSheets(buildPersonnelReportWorkbook(result)).find(({ name }) => name === "Fiche employés");
  const headers = sheet.rows.find((row) => row[0] === "Date");
  const week = sheet.rows.find((row) => row[0]?.startsWith("Semaine 45"));
  assert.equal(week[headers.findIndex((value) => value?.startsWith("Dont Heures Supp. Exceptionnelles 10%"))], 4);
  assert.equal(week[headers.findIndex((value) => value?.startsWith("Dont Heures Supp. Exceptionnelles 20%"))], 1);
});

test("meal reference amounts survive an omitted field, with explicit null and mode changes respected", () => {
  const day = "2026-11-02";
  for (const mode of ["tickets", "indemnities"]) {
    const values = { mode, basis: "days", quantity: 2 };
    const previous = { ...values, amount: 4.5 };
    const rule = validateValues("rules", withStoredMealAmount(values, previous));
    const cleared = validateValues("rules", withStoredMealAmount({ ...values, amount: null }, previous));
    assert.equal(rule.amount, 4.5);
    assert.equal(cleared.amount, null);
    assert.equal(withStoredMealAmount(values, { ...previous, mode: "combined" }).amount, undefined);
    assert.equal(withStoredMealAmount(values, { ...previous, amount: 0 }).amount, 0);
    const run = (v) => calculateReportMeals({ days: [{ date: day, shifts: [{ id: "service" }], payroll: [], sessions: [] }],
      filters: { from: day, to: day }, rules: [{ date: "2026-11", values: v }], taken: new Map([[day, 1]]) });
    assert.deepEqual(run(rule).values, run(cleared).values);
    assert.equal(run(rule).mealDays[0].cost, 4.5);
    assert.equal(run(cleared).mealDays[0].cost, null);
  }
});
