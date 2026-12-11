const { DateTime } = require("luxon");
const { ABSENCE_TYPES } = require("./planning-absence.service");
const { toLocalDateKey } = require("./time-clock.service");
const { isPlannedAbsence } = require("./time-clock-register.service");
const { ruleAt } = require("./personnel-report-rule-dates.service");

const ZONE = "Europe/Paris";
const civil = (key) => DateTime.fromISO(key, { zone: ZONE });
const normalize = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
const defaultAcquisition = ["paid_leave", "work_accident", "commuting_accident", "maternity_leave", "paternity_leave",
  "adoption_leave", "family_event", "training", "apprenticeship", "public_holiday", "compensatory_rest", "rtt"];
const dateKey = (value) => value ? toLocalDateKey(value) : null;

function validAbsences(value) {
  return Array.isArray(value) && value.every((type) => ABSENCE_TYPES.includes(type));
}

function validWeekdays(value, count) {
  return value == null || (Array.isArray(value) && new Set(value).size === count && value.length === count &&
    value.every((day) => Number.isInteger(day) && day >= 1 && day <= 7));
}

function validateLeaveRules(values) {
  const { startMonth, referenceMonth, unit, excludeHolidays, preserveCarry, assimilated, weekdays } = values;
  if (startMonth === null) return { startMonth: null };
  if (typeof startMonth !== "string" || !/^\d{4}-\d{2}$/.test(startMonth) || !civil(startMonth).isValid ||
      !Number.isInteger(referenceMonth) || referenceMonth < 1 || referenceMonth > 12 ||
      !["workdays", "businessDays"].includes(unit) || typeof excludeHolidays !== "boolean" ||
      typeof preserveCarry !== "boolean" || !validAbsences(assimilated) ||
      !validWeekdays(weekdays, unit === "businessDays" ? 6 : 5)) return null;
  return { startMonth, referenceMonth, unit, excludeHolidays, preserveCarry,
    assimilated: [...new Set(assimilated)], weekdays: weekdays ?? null };
}

function referenceStart(day, month) {
  const boundary = day.set({ month, day: 1 });
  return boundary > day ? boundary.minus({ years: 1 }) : boundary;
}

function isExcludedDay(day, rules, isHoliday) {
  const allowed = rules.weekdays?.includes(day.weekday) ?? day.weekday <= (rules.unit === "businessDays" ? 6 : 5);
  return !allowed || (rules.excludeHolidays && isHoliday(day.toISODate()));
}

function absenceDayFraction({ full, morning, afternoon, intervals, midday }, contractDayMinutes) {
  if (full || (morning && afternoon)) return 1;
  const half = (Number(morning) + Number(afternoon)) / 2;
  if (!intervals.length) return half;
  let duration = 0;
  let cursor = -Infinity;
  intervals.sort(([a], [b]) => a - b);
  for (const [left, right] of intervals) {
    const start = Math.max(left, cursor, morning ? midday : -Infinity);
    const end = Math.min(right, afternoon ? midday : Infinity);
    if (end <= start) continue;
    duration += end - start;
    cursor = end;
  }
  if (!duration) return half;
  return contractDayMinutes > 0 ? Math.min(1, half + duration / 60_000 / contractDayMinutes) : null;
}

function absenceFractionsByDay(absences, rules, isHoliday, from, to, contractDayMinutes) {
  const entries = new Map();
  for (const { type, start, end, unit } of absences) {
    const first = DateTime.fromJSDate(start, { zone: ZONE });
    const last = DateTime.fromJSDate(end, { zone: ZONE });
    const endDay = last.minus({ milliseconds: 1 }).startOf("day");
    for (let day = first.startOf("day") < from ? from : first.startOf("day");
      day <= to && day <= endDay; day = day.plus({ days: 1 })) {
      if (isExcludedDay(day, rules, isHoliday)) continue;
      const date = day.toISODate();
      const entry = entries.get(date) || new Map();
      const parts = entry.get(type) || { full: false, morning: false, afternoon: false, intervals: [], midday: +day.set({ hour: 12 }) };
      if (["full", "morning", "afternoon"].includes(unit)) parts[unit] = true;
      else parts.intervals.push([Math.max(+first, +day), Math.min(+last, +day.plus({ days: 1 }))]);
      entry.set(type, parts);
      entries.set(date, entry);
    }
  }
  for (const [date, entry] of entries) {
    const minutes = typeof contractDayMinutes === "function" ? contractDayMinutes(date) : contractDayMinutes;
    for (const [type, parts] of entry) entry.set(type, absenceDayFraction(parts, minutes));
  }
  return entries;
}

function rollBuckets(bucket, preserveCarry) {
  const carry = preserveCarry ? Math.max(0, bucket.previousBalance) : 0;
  // Round entitlements at the annual close, while keeping daily and monthly accrual unrounded.
  const rounding = Math.ceil(bucket.currentAcquired - 1e-8) - bucket.currentAcquired;
  const closingBalance = bucket.currentBalance + rounding;
  const debt = Math.max(0, -closingBalance);
  return {
    previousAcquired: bucket.currentAcquired + rounding + carry,
    previousUsed: Math.max(0, bucket.currentUsed - debt),
    previousBalance: Math.max(0, closingBalance) + carry,
    currentAcquired: 0, currentUsed: debt, currentBalance: -debt,
  };
}

function calculateLeaveCounter({ rules, versions = rules ? [{ date: "-", values: rules }] : [], snapshots, contractStart, contractEnd, reportEnd, asOf, absences, shifts,
  validatedWorkDays = [], contractMinutes, contractMinutesAt = () => contractMinutes, isHoliday, isExcludedContractDate = () => false }) {
  const reportDate = civil(reportEnd);
  const cutoff = contractEnd && contractEnd < reportEnd ? civil(contractEnd) : reportDate;
  const accruedUntil = cutoff.toISODate() > asOf ? civil(asOf) : cutoff;
  const current = ruleAt(versions, accruedUntil.toISODate());
  const recorded = snapshots?.get(reportEnd);
  if (!current?.values.startMonth) return { balance: recorded, status: "unconfigured" };
  const start = contractStart ? civil(contractStart) : null;
  // A change of unit or a restarted accrual needs a new opening expressed in the new unit.
  const history = versions.slice(versions.indexOf(current));
  let epoch = current;
  for (const previous of history.slice(1)) {
    const bridge = previous.leaveBackfill;
    const fromPrevious = bridge?.next === epoch.date && bridge.acquisition === epoch.values.startMonth &&
      previous.values.referenceMonth === epoch.values.referenceMonth;
    if (previous.values.unit !== epoch.values.unit || (!fromPrevious && previous.values.startMonth !== epoch.values.startMonth)) break;
    epoch = previous;
  }
  const compatible = new Set(history.slice(0, history.indexOf(epoch) + 1));
  const activation = civil([epoch.date, `${epoch.values.startMonth}-01`].sort().at(-1));
  if (accruedUntil < activation || (start && accruedUntil < start)) return { balance: recorded, status: "outside" };
  const earliestOpening = activation.minus({ days: 1 }).toISODate();
  const baseline = [...(snapshots || [])]
    .filter(([date, values]) => date >= earliestOpening && (!contractStart || date >= contractStart) && date <= accruedUntil.toISODate() &&
      ["previousBalance", "currentBalance"].every((key) => Number.isFinite(values[key])))
    .sort(([a], [b]) => b.localeCompare(a))[0];
  if (!baseline && (!start || start < activation)) {
    if (recorded && Object.values(recorded).some(Number.isFinite)) return { balance: recorded, status: "recorded" };
    return { status: start ? "needsOpening" : "missingContract" };
  }

  const initial = baseline ? civil(baseline[0]) : start.minus({ days: 1 });
  const from = initial.plus({ days: 1 });
  const opening = baseline?.[1] || {};
  const bucket = {
    previousAcquired: opening.previousAcquired ?? (opening.previousBalance ?? 0) + (opening.previousUsed ?? 0),
    previousUsed: opening.previousUsed ?? 0, previousBalance: opening.previousBalance ?? 0,
    currentAcquired: opening.currentAcquired ?? (opening.currentBalance ?? 0) + (opening.currentUsed ?? 0),
    currentUsed: opening.currentUsed ?? 0, currentBalance: opening.currentBalance ?? 0,
  };
  let balances = bucket;
  const work = new Set([...validatedWorkDays, ...shifts.filter((shift) => !isPlannedAbsence(shift)).map(({ start }) => dateKey(start))]);
  let incomplete = false;
  const cycleRule = ruleAt(versions, from.toISODate()) || current;
  let cycle = referenceStart(baseline ? initial : from, cycleRule.values.referenceMonth).toISODate();
  const acquiredThrough = accruedUntil.toISODate();
  const activeMonths = new Set([...work].filter((date) => date && date >= from.toISODate() && date <= acquiredThrough && !isExcludedContractDate(date))
    .map((date) => date.slice(0, 7)));

  let scheduled = 0;
  for (let month = from.startOf("month"); month <= cutoff; month = month.plus({ months: 1 })) {
    const version = ruleAt(versions, month.toISODate());
    if (!compatible.has(version)) continue;
    const rules = version.values;
    const daysPerWeek = rules.unit === "businessDays" ? 6 : 5;
    const allowed = new Set(rules.assimilated || defaultAcquisition);
    const nextCycle = referenceStart(month, rules.referenceMonth).toISODate();
    if (month <= accruedUntil && month.month === rules.referenceMonth && cycle !== nextCycle) {
      balances = rollBuckets(balances, rules.preserveCarry);
      cycle = nextCycle;
    }
    const eligibleDates = [];
    const monthEnd = month.endOf("month").startOf("day");
    const absenceDays = absenceFractionsByDay(absences, rules, isHoliday, from > month ? from : month,
      cutoff < monthEnd ? cutoff : monthEnd, (date) => contractMinutesAt(date) / daysPerWeek);
    let monthDays = 0;
    for (let day = month; day <= monthEnd; day = day.plus({ days: 1 })) {
      if (isExcludedDay(day, rules, isHoliday)) continue;
      monthDays++;
      if (day >= from && day <= cutoff && !isExcludedContractDate(day.toISODate())) eligibleDates.push(day.toISODate());
    }
    const hasActivity = eligibleDates.some((date) => date <= acquiredThrough && (work.has(date) ||
      [...(absenceDays.get(date)?.keys() || [])].some((type) => allowed.has(type) || type === "sick_leave"))) ||
      activeMonths.has(month.toISODate().slice(0, 7));
    let earned = 0;
    for (const date of eligibleDates) {
      const dayAbsences = absenceDays.get(date) || new Map();
      if (dayAbsences.get("paid_leave") === null ||
          (date <= acquiredThrough && [...dayAbsences].some(([type, fraction]) =>
            fraction === null && (type === "sick_leave" || !allowed.has(type))))) incomplete = true;
      if (hasActivity && date <= acquiredThrough) {
        const sick = dayAbsences.get("sick_leave") ?? 0;
        const blocked = Math.max(0, ...[...dayAbsences].filter(([type]) => type !== "sick_leave" && type !== "weekly_rest" && !allowed.has(type))
          .map(([, amount]) => amount ?? 0));
        earned += Math.max(0, 1 - blocked - sick * 0.2);
      }
      if (date <= acquiredThrough) {
        const taken = dayAbsences.get("paid_leave") ?? 0;
        const previous = Math.min(Math.max(0, balances.previousBalance), taken);
        balances.previousUsed += previous;
        balances.previousBalance -= previous;
        balances.currentUsed += taken - previous;
        balances.currentBalance -= taken - previous;
      } else scheduled += dayAbsences.get("paid_leave") ?? 0;
    }
    const acquired = monthDays ? earned / monthDays * (daysPerWeek === 6 ? 2.5 : 25 / 12) : 0;
    balances.currentAcquired += acquired;
    balances.currentBalance += acquired;
  }
  if (incomplete) return { status: "unknownDuration" };

  return { status: "automatic", balance: {
    ...Object.fromEntries(Object.entries(balances).map(([key, value]) => [key, normalize(value)])),
    leaveAvailable: normalize(balances.previousBalance + balances.currentBalance - scheduled),
    scheduled: normalize(scheduled),
  } };
}

module.exports = { validateLeaveRules, calculateLeaveCounter, validWeekdays, validAbsences, absenceFractionsByDay };
