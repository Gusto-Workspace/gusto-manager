const { DateTime } = require("luxon");
const Draft = require("../../models/hr-configuration-draft.model");
const Input = require("../../models/personnel-report-input.model");
const { toLocalDateKey, addDaysToDateKey } = require("./time-clock.service");
const { isPlannedAbsence } = require("./time-clock-register.service");
const { portableValues } = require("./hr-configuration-format.service");

const labels = { clockRules: "Pointeuse et pauses", overtime: "Heures supplémentaires et majorations",
  leaveRules: "Congés payés", absenceRules: "Payeur des absences", rules: "Repas et indemnités" };
const writeConcern = "Paramètre à confirmer";
const messageFor = (issues) => `${writeConcern} · ${issues.map(({ message }) => message).join(" · ")}`;

async function payrollReadiness(restaurantId, transaction) {
  const draft = await Draft.findById(restaurantId).select("intents").session(transaction).lean();
  const intents = draft?.intents || {};
  const kinds = Object.keys(labels).filter((kind) => intents[kind]);
  if (!kinds.length) return null;
  const versions = await Input.find({ restaurant: restaurantId, employee: null, profile: null, kind: { $in: kinds } })
    .select("kind date values").sort({ date: -1 }).session(transaction).lean();
  function missing(kind, day, absenceType) {
    if (!intents[kind] || !day || day < intents[kind]) return false;
    const cutoff = kind === "rules" ? day.slice(0, 7) : kind === "overtime"
      ? DateTime.fromISO(day, { zone: "Europe/Paris" }).startOf("week").toISODate() : day;
    const rule = versions.find((item) => item.kind === kind && item.date <= cutoff);
    if (!rule || !portableValues(kind, rule.values)) return true;
    if (kind === "absenceRules" && absenceType) {
      const categories = rule.values.categories;
      return Object.keys(categories).length > 0 && !categories[absenceType]?.payer;
    }
    return false;
  }
  return { missing };
}

function missingClockRule(readiness, session) {
  return Boolean(readiness && session.status === "closed" && session.reviews?.at(-1)?.type !== "validated" &&
    !session.payroll && !session.clockRule?.enabled && readiness.missing("clockRules", toLocalDateKey(session.clockInAt)));
}

function clockIssues(readiness, sessions, from, to) {
  return sessions.some((item) => {
    const start = toLocalDateKey(item.clockInAt);
    const end = toLocalDateKey(item.clockOutAt);
    return start <= to && end >= from && missingClockRule(readiness, item);
  }) ? [{ kind: "clockRules", message: labels.clockRules }] : [];
}

function reportIssues(readiness, { report, employees, sessions, attendance, restaurantId, from, to }) {
  if (!readiness) return [];
  const selected = new Set(report.rows.map(({ employee }) => employee.id));
  const blocked = new Map();
  function add(kind, date, detail) {
    if (!blocked.has(kind)) blocked.set(kind, new Map());
    const matches = blocked.get(kind);
    const key = [detail.employeeId, date, detail.sessionId, detail.shiftId, detail.absenceType].join(":");
    // Keep the response bounded even for reports with many repeated missing rules.
    if (matches.size < 12 && !matches.has(key)) matches.set(key, { date, ...detail });
  }
  const includedSessions = sessions.filter((item) => selected.has(String(item.employee)));
  const forSession = (item) => ({ employeeId: String(item.employee), sessionId: String(item._id),
    startsAt: item.clockInAt, endsAt: item.clockOutAt });
  for (const item of includedSessions) {
    const start = toLocalDateKey(item.clockInAt);
    const end = toLocalDateKey(item.clockOutAt);
    if (start <= to && end >= from && missingClockRule(readiness, item)) add("clockRules", start, forSession(item));
  }
  function work(day, detail) {
    if (readiness.missing("overtime", day)) add("overtime", day, detail);
    if (readiness.missing("rules", day)) add("rules", day, detail);
  }
  function absence(start, end, type, detail) {
    const last = end < to ? end : to;
    for (let day = start > from ? start : from; day && day <= last; day = addDaysToDateKey(day, 1)) {
      if (readiness.missing("absenceRules", day, type)) add("absenceRules", day, { ...detail, absenceType: type });
      if (type === "paid_leave" && readiness.missing("leaveRules", day)) add("leaveRules", day, { ...detail, absenceType: type });
    }
  }
  for (const item of includedSessions) {
    const day = toLocalDateKey(item.clockInAt);
    if (item.status === "closed" && day >= from && day <= to) work(day, forSession(item));
  }
  for (const employee of employees) {
    if (!selected.has(String(employee._id))) continue;
    const profile = employee.restaurantProfiles?.find((entry) => String(entry.restaurant) === String(restaurantId));
    const requests = new Map((profile?.leaveRequests || []).map((item) => [String(item._id), item]));
    for (const shift of profile?.shifts || []) {
      const day = toLocalDateKey(shift.start);
      const detail = { employeeId: String(employee._id), shiftId: String(shift._id), startsAt: shift.start, endsAt: shift.end };
      if (!isPlannedAbsence(shift)) {
        if (day >= from && day <= to) work(day, detail);
        continue;
      }
      const request = requests.get(String(shift.leaveRequestId));
      if (!request || request.status === "approved") absence(day, toLocalDateKey(shift.end),
        shift.absenceType || request?.absenceType || "unspecified", detail);
    }
    for (const request of requests.values()) {
      if (request.status === "approved") absence(toLocalDateKey(request.start), toLocalDateKey(request.end),
        request.absenceType || "unspecified", { employeeId: String(employee._id) });
    }
  }
  for (const mark of attendance) {
    if (mark.absent && mark.validated && selected.has(String(mark.employee))) absence(mark.shiftDate, mark.shiftDate, "reported",
      { employeeId: String(mark.employee), ...(mark.shift && { shiftId: String(mark.shift) }) });
  }
  return [...blocked].map(([kind, matches]) => ({ kind, message: labels[kind], period: { from, to }, examples: [...matches.values()] }));
}

module.exports = { payrollReadiness, reportIssues, clockIssues, missingClockRule, messageFor };
