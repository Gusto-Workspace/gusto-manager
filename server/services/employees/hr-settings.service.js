const { createHash } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { DateTime } = require("luxon");
const Input = require("../../models/personnel-report-input.model");
const Import = require("../../models/hr-configuration-import.model");
const Employee = require("../../models/employee.model");
const Clock = require("../../models/time-clock-session.model");
const Attendance = require("../../models/time-clock-absence.model");
const SkelloImport = require("../../models/skello-import.model");
const { PlanningDay } = require("../../models/planning-period.model");
const { planningFence } = require("./planning-period.service");
const { destination, settings, lock, transaction } = require("./hr-configuration-import.service");
const { HrConfigurationError, kinds } = require("./hr-configuration-format.service");
const { validInputDate, validateValues, withStoredMealAmount } = require("./personnel-report-pay.service");
const { currentHrModel } = require("./hr-convention-model.service");
const { getRangeBounds, toLocalDateKey } = require("./time-clock.service");
const { defaultClockRules, buildPayrollOverlapQuery } = require("./time-clock-payroll.service");
const { optionalOvertimeFields, overtimePlanningField } = require("./personnel-report-rule-dates.service");

const zone = "Europe/Paris";
const conflict = (message) => new HrConfigurationError(message, 409);

function ruleScope(kind, values, previous) {
  if (["overtime", "hoursRules"].includes(kind)) return "week";
  if (kind === "leaveRules") return "month";
  const monthlyMeal = (rule) => rule?.mode === "basket" || rule?.basis === "monthly";
  if (kind === "rules" && (monthlyMeal(values) || monthlyMeal(previous))) return "month";
  return "day";
}

function calendarDate(date) {
  if (date === "-") return "0000-01-01";
  return date.length === 7 ? date + "-01" : date;
}

function selectSettings(records, today) {
  return Object.fromEntries([...kinds, "convention"].map((kind) => {
    const candidates = records.filter((row) => row.kind === kind);
    const saved = candidates.filter((row) => row.settingsSave && calendarDate(row.date) > today)
      .sort((a, b) => b.settingsSave - a.settingsSave)[0];
    return [kind, saved || candidates.find((row) => calendarDate(row.date) <= today)];
  }));
}

async function readState(restaurant, session) {
  const records = await settings(restaurant, session);
  const convention = await Input.findOne({ restaurant: restaurant._id, kind: "convention", date: "-" })
    .select("kind date values revision").session(session).lean();
  if (convention) {
    records.push(convention);
  } else {
    // An applied legacy batch can prove confirmation. The old draft itself never supplies values.
    const active = selectSettings(records, toLocalDateKey(new Date()));
    const applied = await Import.find({ restaurant: restaurant._id, restoredAt: null, "changes.workflow": "guided",
      "changes.review.reason": /Modèle hcr-/ }).select("changes").sort({ createdAt: -1 }).session(session).lean();
    if (applied.some(({ changes }) => changes.some(({ kind, id, after, review }) =>
      review?.reason?.includes("Modèle hcr-") && active[kind]?._id === id && active[kind]?.revision === after?.revision))) {
      records.push({ kind: "convention", date: "-", values: { idcc: "1979" } });
    }
  }
  return records;
}

function publicState(restaurant, records, today) {
  const selected = selectSettings(records, today);
  const rules = Object.fromEntries(kinds.map((kind) => [kind, selected[kind]?.values ?? null]));
  if (rules.overtime) {
    const versions = records.filter(({ kind }) => kind === "overtime");
    const inherited = optionalOvertimeFields.map((field) => [field, overtimePlanningField(versions, field, selected.overtime.date)]);
    rules.overtime = { ...rules.overtime, ...Object.fromEntries(inherited.filter(([, value]) => value !== undefined)) };
  }
  if (!rules.clockRules?.enabled) rules.clockRules = defaultClockRules;
  return {
    revision: restaurant.hrConfigurationRevision ?? 0,
    convention: selected.convention?.values?.idcc ?? null,
    rules,
    hcr: currentHrModel,
  };
}

async function getHrSettings({ restaurantId, ownerId }) {
  const restaurant = await destination(restaurantId, null, ownerId);
  return publicState(restaurant, await readState(restaurant), toLocalDateKey(new Date()));
}

async function inspectPast(restaurantId, from, to, session, member) {
  if (from > to) return "clear";
  const bounds = getRangeBounds(from, to);
  const day = { $gte: from, $lte: to };
  const interval = { start: { $lt: bounds.endExclusive }, end: { $gt: bounds.start } };
  const person = member ? { employee: member.employee } : {};
  const profile = member ? { _id: member.profile } : {};
  const clocks = await Clock.find({ restaurant: restaurantId, ...person, ...buildPayrollOverlapQuery(from, to) })
    .select("payroll reviews.type").session(session).lean();
  if (clocks.some((clock) => clock.payroll || clock.reviews?.at(-1)?.type === "validated") ||
      await Attendance.exists({ restaurant: restaurantId, ...person, shiftDate: day, validated: true }).session(session) ||
      await PlanningDay.exists({ restaurant: restaurantId, date: day, lockedAt: { $ne: null } }).session(session) ||
      (!member && await SkelloImport.exists({ restaurant: restaurantId, status: "complete", from: { $lte: to }, to: { $gte: from } }).session(session)) ||
      await Input.exists({ restaurant: restaurantId, ...person,
        kind: { $in: ["leave", "hoursEntry", "historicalWork", "meals", ...(member ? ["restEntry", "holidayRight", "dayEntry"] : [])] }, date: day }).session(session) ||
      (member && await Input.exists({ restaurant: restaurantId, ...person, kind: "historicalWork",
        "values.period.from": { $lte: to }, "values.period.to": { $gte: from } }).session(session)) ||
      await Employee.exists({ restaurantProfiles: { $elemMatch: { restaurant: restaurantId, ...profile, shifts: { $elemMatch: {
        ...interval, $or: [{ mealsTaken: { $type: "number" } }, { mealWindows: { $type: "array" } }],
      } } } } }).session(session)) {
    return "protected";
  }
  if (clocks.length || await Employee.exists({ restaurantProfiles: { $elemMatch: { restaurant: restaurantId, ...profile,
    $or: [{ shifts: { $elemMatch: interval } }, { leaveRequests: { $elemMatch: { ...interval, status: "approved" } } }],
  } } }).session(session)) return "open";
  return "clear";
}

function requestedValues(kind, submitted, previous, date) {
  if (kind === "convention") return submitted === "1979" || submitted === null ? { idcc: submitted } : null;
  if (!submitted || Object.getPrototypeOf(submitted) !== Object.prototype) return null;
  let values = submitted;
  if (kind === "rules") values = withStoredMealAmount(submitted, previous);
  if (kind === "clockRules") values = { ...submitted, enabled: true };
  if (kind === "hoursRules") {
    if (typeof submitted.enabled !== "boolean") return null;
    values = { start: submitted.enabled ? previous?.start || date : null, enhanced: submitted.enhanced };
  }
  if (kind === "leaveRules") {
    if (typeof submitted.enabled !== "boolean") return null;
    values = { ...submitted, startMonth: submitted.enabled ? previous?.startMonth || date.slice(0, 7) : null };
  }
  return validateValues(kind, values, date);
}

async function planSave({ restaurantId, records, updates, today, session }) {
  const local = DateTime.fromISO(today, { zone });
  const selected = selectSettings(records, today);
  const convention = Object.hasOwn(updates, "convention") ? updates.convention : selected.convention?.values?.idcc;
  if (convention === "1979" && selected.overtime?.values?.enabled && updates.overtime?.enabled === false) {
    throw new HrConfigurationError("Les majorations HCR restent actives. Vérifiez les tranches et les taux dans les règles du rapport.");
  }
  const protection = new Map();
  const changes = [];
  for (const [kind, submitted] of Object.entries(updates)) {
    const previous = selected[kind]?.values;
    const scope = kind === "convention" ? "day" : ruleScope(kind, submitted, previous);
    let start = local.startOf(scope);
    let date = start.toISODate();
    let past = "clear";
    if (kind !== "convention" && kind !== "clockRules") {
      if (!protection.has(date)) protection.set(date, await inspectPast(restaurantId, date, today, session));
      past = protection.get(date);
      if (date === today && past === "open") past = "clear";
    }
    // Changing the unit or cycle of a live leave ledger needs a new, explicit opening balance.
    if (kind === "leaveRules" && previous?.startMonth && submitted?.enabled &&
        (submitted.unit !== previous.unit || submitted.referenceMonth !== previous.referenceMonth)) {
      throw conflict("L’unité ou le cycle de congés est déjà utilisé. Rapprochez les soldes avant de modifier ce réglage.");
    }
    if (past === "protected") {
      const step = scope === "week" ? { weeks: 1 } : scope === "month" ? { months: 1 } : { days: 1 };
      for (let attempt = 0; attempt < 12; attempt++) {
        start = start.plus(step);
        date = start.toISODate();
        if (await inspectPast(restaurantId, date, start.endOf(scope).toISODate(), session) !== "protected") break;
        if (attempt === 11) throw conflict("Plusieurs périodes sont déjà protégées. Vérifiez le planning et les historiques avant d’enregistrer.");
      }
    }
    const lastHourOpening = kind === "hoursRules" && !previous?.start && submitted?.enabled
      ? records.find((row) => row.kind === kind && row.values?.start && calendarDate(row.date) <= today)?.values
      : null;
    const values = requestedValues(kind, submitted, lastHourOpening || previous, date);
    if (!values) throw new HrConfigurationError("Vérifiez les valeurs des paramètres RH.", 422);
    if (isDeepStrictEqual(previous, values) || (kind === "convention" && !previous && values.idcc === null)) continue;
    const key = kind === "convention" ? "-" : date;
    if (kind !== "convention" && !validInputDate(kind, key)) throw new HrConfigurationError("Ce réglage contient une date invalide.", 422);
    const exact = records.find((row) => row.kind === kind && row.date === key && row._id);
    const future = records.filter((row) => row.kind === kind && calendarDate(row.date) > today && (!row.settingsSave || row.date !== key) &&
      calendarDate(row.date) >= date && !isDeepStrictEqual(row.values, values));
    changes.push({ kind, key, date, values, exact, previous: selected[kind], future, past });
  }
  return changes;
}

async function saveHrSettings({ restaurantId, ownerId, revision, updates, confirmation, futureChoice }) {
  if (!Number.isSafeInteger(revision) || revision < 0 || !updates ||
      Object.getPrototypeOf(updates) !== Object.prototype ||
      Object.keys(updates).some((kind) => ![...kinds, "convention"].includes(kind)) ||
      (futureChoice !== undefined && !["keep", "replace"].includes(futureChoice))) {
    throw new HrConfigurationError("Paramètres RH invalides.");
  }
  return transaction(async (session) => {
    const restaurant = await destination(restaurantId, session, ownerId);
    const today = toLocalDateKey(new Date());
    const records = await readState(restaurant, session);
    const changes = await planSave({ restaurantId, records, updates, today, session });
    const state = publicState(restaurant, records, today);
    const selectedEmployees = updates.rules?.employeeIds;
    if (Array.isArray(selectedEmployees)) {
      const current = new Set([...(restaurant.employees || []).map(String), ...(state.rules.rules?.employeeIds || [])]);
      if (selectedEmployees.some((employee) => !current.has(employee))) {
        throw new HrConfigurationError("Sélectionnez des salariés de cet établissement.", 422);
      }
    }
    if (state.revision !== revision) {
      if (!changes.length) return state;
      throw conflict("Les paramètres ont changé. Rechargez la page avant d’enregistrer.");
    }
    if (!changes.length) return state;
    const needsPast = changes.some(({ past }) => past === "open");
    const needsFuture = changes.some(({ future }) => future.length);
    const stamp = createHash("sha256").update(JSON.stringify({ restaurantId, revision, changes })).digest("hex");
    if ((needsPast || needsFuture) && (confirmation !== stamp || (needsFuture && !futureChoice))) {
      return { requiresConfirmation: { stamp, past: needsPast, future: changes.filter(({ future }) => future.length).map(({ kind }) => kind) } };
    }
    await planningFence(restaurantId, session);
    await lock(restaurant, session);
    const saved = [];
    const retained = [];
    for (const item of changes) {
      // Keeping an existing future rule at the same boundary leaves that rule intact.
      if (futureChoice === "keep" && item.future.some(({ date }) => date === item.key)) {
        retained.push(item.kind);
        continue;
      }
      const entries = [{ date: item.key, before: item.exact },
        ...(futureChoice === "replace" ? item.future.filter(({ date }) => date !== item.key)
          .map((before) => ({ date: before.date, before })) : [])];
      for (const { date, before } of entries) {
        const id = before?._id || `${restaurantId}:restaurant:${item.kind}:${date}`;
        const next = { values: item.values, revision: (before?.revision || 0) + 1, updatedBy: ownerId, settingsSave: revision + 1 };
        if (before) await Input.updateOne({ _id: id, restaurant: restaurant._id }, { $set: next }, { session });
        else await Input.create([{ _id: id, restaurant: restaurant._id, kind: item.kind, date, ...next }], { session });
        saved.push({ id, kind: item.kind, date, effect: calendarDate(date), before: before && { values: before.values, revision: before.revision },
          previousEffective: item.previous && { date: item.previous.date, values: item.previous.values }, after: { values: next.values, revision: next.revision } });
      }
    }
    if (saved.length) await Import.create([{ restaurant: restaurant._id, actor: ownerId, effect: today,
      source: { source: "gusto", establishment: restaurant.name, collectedOn: today, settingsSave: true }, changes: saved }], { session });
    const updated = await destination(restaurantId, session, ownerId);
    return { ...publicState(updated, await readState(updated, session), today),
      retained, delayed: changes.filter(({ date, kind }) => date > today && !retained.includes(kind))
        .map(({ kind, date }) => ({ kind, date })) };
  });
}

module.exports = { getHrSettings, saveHrSettings, inspectPast };
