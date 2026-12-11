const { DateTime } = require("luxon");
const Input = require("../../models/personnel-report-input.model");
const Clock = require("../../models/time-clock-session.model");
const Attendance = require("../../models/time-clock-absence.model");
const { toLocalDateKey } = require("./time-clock.service");
const { payrollDayShares, payrollSchedule, needsClockRuleReview } = require("./time-clock-payroll.service");

const zone = "Europe/Paris";
const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const validTaken = (value) => Number.isInteger(value) && value >= 0 && value <= 100;
const mealRuleAt = (rules, date) => rules.find((item) => item.date <= date)?.values;
const mealEligible = (rule, employee) => !rule?.employeeIds || rule.employeeIds.includes(String(employee));

function validTakenCriteria(value) {
  if (!Array.isArray(value) || !value.length || value.length > 5) return false;
  return value.every((window) => window && typeof window === "object" && !Array.isArray(window) &&
    typeof window.start === "string" && time.test(window.start) && typeof window.end === "string" && time.test(window.end) &&
    window.start !== window.end && Number.isInteger(window.quantity) && window.quantity >= 1 && window.quantity <= 10) &&
    new Set(value.map(({ start, end }) => `${start}-${end}`)).size === value.length;
}

function readMealRules(restaurant, to, session) {
  return Input.find({ restaurant, kind: "rules", date: { $lte: to } })
    .select("date values").sort({ date: -1 }).session(session).lean();
}

// Each occurrence has a civil-day key so a split shift can satisfy it only once.
function proposeTakenMeals(rule, employee, { start, end, breaks = [], unscheduledBreak = 0 }) {
  if (rule?.mode !== "combined" || !rule.takenCriteria?.length || !mealEligible(rule, employee) || !(+new Date(end) > +new Date(start))) return null;
  const first = DateTime.fromJSDate(new Date(start), { zone }).startOf("day");
  const last = DateTime.fromJSDate(new Date(end), { zone }).startOf("day");
  const windows = [];
  let uncertain = false;
  for (let day = first.minus({ days: 1 }); day <= last; day = day.plus({ days: 1 })) {
    const date = day.toISODate();
    for (const { start: from, end: to, quantity } of rule.takenCriteria) {
      const lower = Math.max(+new Date(start), +DateTime.fromISO(`${date}T${from}`, { zone }));
      const endDay = to < from ? day.plus({ days: 1 }).toISODate() : date;
      const upper = Math.min(+new Date(end), +DateTime.fromISO(`${endDay}T${to}`, { zone }));
      if (lower >= upper) continue;
      const covered = breaks.map(({ startAt, endAt }) => [
        Math.max(lower, +new Date(startAt)), Math.min(upper, +new Date(endAt)),
      ]).filter(([left, right]) => left < right).sort(([a], [b]) => a - b);
      let net = upper - lower;
      let cursor = lower;
      for (const [left, right] of covered) {
        net -= Math.max(0, right - Math.max(cursor, left));
        cursor = Math.max(cursor, right);
      }
      if (net > unscheduledBreak * 60_000) windows.push({ key: `${date}:${from}-${to}`, quantity });
      else if (net > 0) uncertain = true;
    }
  }
  return uncertain ? null : windows;
}

function planMealProposal(rules, employee, shift) {
  return proposeTakenMeals(mealRuleAt(rules, toLocalDateKey(shift.start)), employee, {
    start: shift.start, end: shift.end, unscheduledBreak: shift.breakMinutes || 0,
  });
}

async function plannedMealReview(restaurant, employee, shift, session) {
  const date = toLocalDateKey(shift.start);
  if (!date || +new Date(shift.end) > Date.now()) return null;
  const rules = await readMealRules(restaurant, date, session);
  const rule = mealRuleAt(rules, date);
  if (rule?.mode !== "combined" || !rule.takenCriteria?.length || !mealEligible(rule, employee)) return null;
  if (await Clock.exists({ restaurant, employee, $or: [
    { shift: shift._id }, { clockInAt: { $lt: shift.end }, clockOutAt: { $gt: shift.start } },
    { clockInAt: { $gte: shift.start, $lt: shift.end }, status: { $ne: "closed" } },
  ] }).session(session) ||
      await Attendance.exists({ restaurant, employee, shift: shift._id, shiftDate: date, absent: true }).session(session)) return null;
  return { windows: planMealProposal(rules, employee, shift) };
}

function clockMealProposal(rules, session) {
  if (needsClockRuleReview(session)) return null;
  const schedule = payrollSchedule(session);
  if (!schedule || schedule.absent) return null;
  const actual = schedule.breaks.reduce((sum, item) => sum + item.durationMinutes, 0);
  const pause = payrollDayShares(schedule).reduce((sum, day) => sum + (day.effectiveBreakMinutes ?? day.breakMinutes), 0);
  return proposeTakenMeals(mealRuleAt(rules, session.businessDate || toLocalDateKey(session.clockInAt)), session.employee, {
    start: schedule.clockInAt, end: schedule.clockOutAt, breaks: schedule.breaks, unscheduledBreak: Math.max(0, pause - actual),
  });
}

function sumMealWindows(groups) {
  const windows = new Map();
  for (const group of groups) for (const { key, quantity } of group) {
    windows.set(key, Math.max(windows.get(key) || 0, quantity));
  }
  return [...windows.values()].reduce((sum, count) => sum + count, 0);
}

function confirmedMeals(services) {
  if (!services.length || services.some((entry) => entry.taken == null && !Array.isArray(entry.windows))) return null;
  const corrections = services.filter(({ taken }) => taken != null);
  const corrected = new Set(corrections.flatMap(({ windows, proposal }) => (windows || proposal || []).map(({ key }) => key)));
  return corrections.reduce((sum, entry) => sum + entry.taken, 0) +
    sumMealWindows(services.filter((entry) => entry.taken == null)
      .map(({ windows }) => windows.filter(({ key }) => !corrected.has(key))));
}

module.exports = { validTaken, validTakenCriteria, readMealRules, mealRuleAt, mealEligible, clockMealProposal,
  planMealProposal, plannedMealReview, sumMealWindows, confirmedMeals };
