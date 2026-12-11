const { DateTime } = require("luxon");
const { addDaysToDateKey, diffMinutes, getRangeBounds, isValidDateKey, toLocalDateKey } = require("./time-clock.service");
const { buildRegisterRows, isPlannedAbsence } = require("./time-clock-register.service");
const { indexReportInputs, updateMonthlyVariables, calculateReportMeals } = require("./personnel-report-pay.service");
const { overtimeColumns, calculateOvertime, paidLeaveCredits, verifiedNightMinutes, calculateExtraWork } = require("./personnel-report-overtime.service");
const { calculateLeaveCounter, absenceFractionsByDay } = require("./personnel-report-counters.service");
const { applyHourLedger, calculateAnnual, annualPeriod, annualCyclesForReport, effectiveContract, ledgerStart, ledgerEnd, contractDayPortion,
  restCounters, calculateRestLedger, automaticRestEntries, holidayRestEntries, calculateDayForfait, contractualSchedule,
  canUseLegacyContract, seasonalHolidaySeniority, seasonalHolidayLimit } = require("./personnel-report-ledgers.service");
const { plannedMinutes, readWorkDetails } = require("./planning-shift.service");
const { isFrenchPublicHoliday } = require("../excel/render-time-clock-export-workbook.service");
const { ruleAt, overtimePlanningField } = require("./personnel-report-rule-dates.service");
const { historicalRecords, historyIntervalConflict } = require("./skello-history.service");
const { premiumLabel } = require("./skello-workbook.service");

const MAX_DAYS = 92;
const ZONE = "Europe/Paris";
const absenceLabels = {
  weekly_rest: "Repos hebdomadaire", paid_leave: "Congé payé", unpaid_leave: "Congé sans solde",
  sick_leave: "Maladie", authorized_absence: "Absence autorisée", unauthorized_absence: "Absence injustifiée",
  work_accident: "Accident du travail", commuting_accident: "Accident de trajet", maternity_leave: "Congé maternité",
  paternity_leave: "Congé paternité", parental_leave: "Congé parental", adoption_leave: "Congé adoption",
  family_event: "Événement familial", child_sick_leave: "Enfant malade", training: "Formation", apprenticeship: "École - CFA",
  birth_leave: "Congé de naissance", marriage_leave: "Congé mariage ou Pacs", bereavement_leave: "Congé de deuil",
  parental_presence_leave: "Congé de présence parentale", caregiver_leave: "Congé de proche aidant",
  medical_examination: "Absence pour examens médicaux",
  public_holiday: "Jour férié", compensatory_rest: "Repos compensateur", rtt: "RTT", other: "Autre",
  unspecified: "Non précisé", reported: "Absence pointage validée",
};
const column = (key, label, type = "text", options = {}) => ({ key, label, type, ...options });
const missing = (key, label, type = "text") => column(key, label, type, { unavailable: true });
const sumColumn = (key, label, type = "minutes") => column(key, label, type, { total: true });
const normalizeSearch = (value) => String(value ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase();
const standardAbsenceTypes = ["paid_leave", "apprenticeship", "weekly_rest"];
const allWeekdays = [1, 2, 3, 4, 5, 6, 7];
const holidayCache = new Map();
function reportHoliday(date, calendar = "france") {
  const key = `${calendar}:${date}`;
  if (!holidayCache.has(key)) holidayCache.set(key, isFrenchPublicHoliday(new Date(`${date}T12:00:00`), calendar));
  return holidayCache.get(key);
}
const hoursColumns = [
  sumColumn("planned", "Heures planifiées"), sumColumn("draft", "Dont non publiées"),
  sumColumn("plannedBreak", "Total Pause (h)"), sumColumn("gross", "Pointées brutes"),
  sumColumn("clockBreak", "Pause pointée"), sumColumn("worked", "Pointées nettes"),
  sumColumn("paidBreak", "Pause déduite pour la paie"), sumColumn("paid", "Heures rémunérées"),
  sumColumn("delta", "Écart rémunéré / prévu"), sumColumn("workedDays", "Jours pointés", "number"),
];
const absenceColumns = [
  sumColumn("absenceCount", "Événements", "number"), sumColumn("absenceDays", "Jours calendaires", "number"),
  sumColumn("absenceMinutes", "Absences à horaires (h)"),
];

function validateReportFilters(query, validId) {
  const { from, to, employeeId = "", search = "", post = "" } = query;
  if (![from, to, employeeId, search, post].every((value) => typeof value === "string") ||
      !isValidDateKey(from) || !isValidDateKey(to) || to < from || to > addDaysToDateKey(from, MAX_DAYS - 1) ||
      (employeeId && !validId(employeeId)) || search.length > 120 || post.length > 120) return null;
  return { from, to, employeeId, search: normalizeSearch(search), post: normalizeSearch(post) };
}

function sumKnown(values) {
  const present = values.filter(Number.isFinite);
  return present.length ? present.reduce((sum, value) => sum + value, 0) : null;
}

function weekFor(date) {
  const day = DateTime.fromISO(date, { zone: ZONE });
  return { key: `${day.weekYear}-W${day.weekNumber}`, label: `S${day.weekNumber}`, from: day.startOf("week").toISODate(), to: day.endOf("week").toISODate() };
}

function listWeeks(from, to) {
  const weeks = [];
  let date = from;
  while (date <= to) {
    const week = weekFor(date);
    weeks.push(week);
    date = addDaysToDateKey(week.to, 1);
  }
  return weeks;
}

function absenceColumn(type) {
  return sumColumn(`absence:${type}`, absenceLabels[type] || absenceLabels.unspecified, "number");
}

function reportGroups(weeks, rules, absenceTypes, activeOvertime, counters, annual, to, sourceColumns, individualRestCounters, inDays, extras) {
  const appliedOvertime = overtimeColumns(activeOvertime);
  const hasOvertime = activeOvertime.some((rule) => rule.enabled);
  const usesRetainedServices = activeOvertime.some(({ planningAttribution, enabled, source }) =>
    planningAttribution || (enabled && source === "validated"));
  const restColumns = Object.entries(restCounters).filter(([kind]) => individualRestCounters.has(kind)).flatMap(([kind, [name, unit]]) =>
    [["opening", "Solde initial"], ["resumed", "Solde repris en période"], ["credit", "Crédités"], ["used", "Pris ou compensés"],
      ...(kind === "rttDays" ? [["planned", "Planifiés"]] : []), ["adjust", "Ajustements"], ["balance", "Solde"]]
      .map(([field, label]) => column(`rest:${kind}:${field}`, `${name} · ${label} (${unit})`, "number")));
  return [
    { id: "contract", label: "Données Contractuelles", summary: column("contractType", "Type de contrat"), columns: [
      column("payrollCode", "Matricule de paie"), column("contractType", "Type de Contrat"), column("post", "Intitulé du poste"),
      column("contractStart", "Date de début de contrat", "date", { hint: "Date de prise de poste renseignée dans la fiche salarié" }),
      column("contractEnd", "Date de fin de Contrat", "date"), column("archiveNote", "Note d’archivage"),
    ] },
    { id: "salary", label: "Données Salariales", summary: column("monthlyHours", "Volume mensuel", "hours"), columns: [
      column("monthlyHours", "Volume Horaire Mensuel (h)", "hours"),
      column("hourlyRate", "Taux horaire brut renseigné (€)", "number", {
        hint: "Taux de base saisi dans Gusto. Un ancien import peut contenir un taux moyen. Gusto ne calcule pas de moyenne pour cette colonne.",
      }),
      column("grossSalary", "Salaire Mensuel Brut (€)", "number"),
    ] },
    { id: "time", label: "Planning et heures retenues", summary: counters
      ? column("counterEnd", "Compteur fin de période", "minutes", { edit: "hoursEntry" })
      : usesRetainedServices ? sumColumn("referenceWorked", "Heures retenues") : sumColumn("planned", "Heures planifiées"), columns: [
      usesRetainedServices
        ? { ...sumColumn("referencePause", "Total Pause (h)"), decimal: true, hint: "Pauses des services retenus pendant la période sélectionnée" }
        : { ...hoursColumns[2], decimal: true, hint: "Somme des pauses planifiées sur la période" },
      ...(counters ? [column("counterStart", "Compteur début de période", "minutes")] : []),
      ...weeks.map((week) => ({ ...sumColumn(week.key, week.label), week, decimal: true,
        weekLabel: "Heures retenues, absences comprises",
        hint: week.to <= to ? "Heures retenues selon la source configurée et absences prises en compte du lundi au dimanche"
          : "Étends la période jusqu’au dimanche pour afficher le total de cette semaine" })),
      ...(counters ? [column("counterEnd", "Compteur fin de période", "minutes", { edit: "hoursEntry" }),
        column("counterChanges", "Modifications du compteur", "minutes", { edit: "hoursEntry" }),
        column("recoveryBalance", "Solde repos compensateur", "minutes", { edit: "hoursEntry" })] : []),
      hasOvertime ? column("normalHours", "Heures normales", "minutes") : missing("normalHours", "Heures normales", "minutes"),
    ] },
    { id: "premium", label: "Heures majorées",
      summary: hasOvertime ? column("premiums", "Heures majorées", "minutes") : missing("premiums", "Heures majorées", "minutes"),
      columns: hasOvertime ? [column("structural", "Total Heures Supp. Structurelles (h)", "minutes"), ...appliedOvertime] : [
        missing("structural", "Heures supplémentaires structurelles", "minutes"),
        missing("exceptional", "Heures supplémentaires exceptionnelles", "minutes"),
        missing("complement", "Heures complémentaires", "minutes"),
        missing("night", "Heures de nuit", "minutes"),
        missing("sunday", "Heures du dimanche", "minutes"),
        missing("holidays", "Heures des jours fériés", "minutes"),
    ] },
    { id: "absence", label: "Total Absences Période", summary: sumColumn("absenceCount", "Événements", "number"), columns: [
      ...standardAbsenceTypes.map(absenceColumn),
      column("late", "Retard", "minutes", { hint: "Retard établi par un pointage validé ou repris de l’export historique Skello" }),
      ...absenceTypes.filter((type) => !standardAbsenceTypes.includes(type)).map(absenceColumn),
    ] },
    { id: "compensation", label: "Éléments de Rémunération", summary: sumColumn("mealsDue", "Repas Dûs", "number"), columns: [
      column("bonus", "Primes (€)", "number", { edit: "variables" }), column("advance", "Avances (€)", "number", { edit: "variables" }),
      sumColumn("mealsDue", "Repas Dûs", "number"),
      ...(rules.some(({ values }) => values.mode === "combined" && values.takenCriteria?.length)
        ? [column("mealsProposed", "Repas proposés", "number")] : []),
      column("benefits", "Avantages Nature", "number", { edit: "meals" }),
      column("compensation", "Indemnités Compensatrices", "number"),
      column("mealCost", "Montant des repas pris (€)", "number"),
      column("transport", "Coût de Transport (€)", "number"),
      ...(rules.some(({ values }) => values.mode === "tickets") ? [column("mealTickets", "Titres-restaurant", "number")] : []),
      ...(rules.some(({ values }) => values.mode === "basket") ? [column("basket", "Prime panier (€)", "number")] : []),
    ] },
    { id: "leave", label: "Soldes de congés", summary: column("leaveAvailable", "Jours disponibles", "number"), columns: [
      column("previousAcquired", "N−1 · Acquis", "number"), column("previousUsed", "N−1 · Pris", "number"),
      column("previousBalance", "N−1 · Solde", "number"), column("currentAcquired", "N · Acquis", "number"),
      column("currentUsed", "N · Pris", "number"), column("currentBalance", "N · Solde", "number"),
      column("scheduled", "Congés planifiés", "number"), column("leaveAvailable", "Jours disponibles", "number"),
    ] },
    ...(sourceColumns.length ? [{ id: "skello", label: "Historique importé · Skello", summary: sourceColumns[0], columns: sourceColumns }] : []),
    ...(restColumns.length ? [{ id: "rest", label: "Droits individuels",
      summary: restColumns.find(({ key }) => key.endsWith(":balance")), columns: restColumns }] : []),
    ...(inDays ? [{ id: "dayForfait", label: "Forfait en jours", summary: column("dayForfaitRemaining", "Jours restant au forfait", "number"), columns: [
      column("dayForfaitStart", "Début du forfait", "date"), column("dayForfaitEnd", "Fin du forfait", "date"),
      column("dayForfaitTarget", "Jours prévus au forfait (j)", "number"), column("dayForfaitWorked", "Jours travaillés déclarés (j)", "number"),
      column("dayForfaitAbsent", "Jours d’absence au forfait (j)", "number"), column("dayForfaitRest", "Jours de repos au forfait (j)", "number"),
      column("dayForfaitCycleWorked", "Jours travaillés sur le cycle (j)", "number"), column("dayForfaitRemaining", "Jours restant au forfait (j)", "number"),
      column("dayForfaitInterviewOn", "Entretien de suivi réalisé le", "date"),
      column("dayForfaitWaivedWorked", "Jours de renonciation travaillés (j)", "number"),
      column("dayForfaitWaiverPremium", "Majoration calculée de la renonciation (€)", "number"),
      column("dayForfaitWaiverGross", "Brut calculé des jours de renonciation (€)", "number"),
    ] }] : []),
    ...(extras ? [{ id: "extra", label: "Vacations", summary: column("extraEngagements", "Vacations enregistrées", "number"), columns: [
      column("extraEngagements", "Vacations enregistrées", "number"), column("extraLeaveIndemnity", "Indemnité de congés HCR (€)", "number"),
      column("extraWorked", "Heures de vacation retenues", "minutes"), column("extraOvertime", "Heures supplémentaires des vacations", "minutes"),
      column("extraNight", "Heures de nuit des vacations", "minutes"), column("extraSunday", "Heures du dimanche des vacations", "minutes"),
      column("extraHoliday", "Heures fériées des vacations", "minutes"), column("extraMayDay", "Heures des vacations le 1er Mai", "minutes"),
      column("extraMayDayIndemnity", "Indemnité des vacations le 1er Mai (€)", "number"),
      column("extraOvertimeAmount", "Majoration calculée des heures supplémentaires (€)", "number"),
      column("extraNightAmount", "Majoration de nuit calculée (€)", "number"),
      column("extraSundayAmount", "Majoration du dimanche calculée (€)", "number"),
      column("extraHolidayAmount", "Majoration des jours fériés calculée (€)", "number"),
    ] }] : []),
    ...(annual ? [{ id: "annual", label: "Annualisation", summary: column("annualRemaining", "Heures restant à réaliser", "minutes"), columns: [
      column("annualTarget", "Objectif annuel", "minutes"), column("annualPlanned", "Total planifié sur le cycle", "minutes"),
      column("annualWorked", "Réalisé", "minutes"), column("annualRemaining", "Heures restant à réaliser", "minutes"),
      column("annualWeeklyPaid", "Heures payées au seuil haut", "minutes"),
      column("annualClosingSettled", "Heures de clôture déjà payées ou récupérées", "minutes"),
      column("annualClosingExtra", "Heures supplémentaires restant à régulariser en clôture", "minutes"),
    ] }] : []),
  ];
}

function reportAbsence(type, duration, start, end, bounds, note = "") {
  const lo = Math.max(+new Date(start), +bounds.start);
  const hi = Math.min(+new Date(end), +bounds.endExclusive);
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return null;
  const startDate = toLocalDateKey(new Date(lo));
  const endDate = toLocalDateKey(new Date(hi - 1));
  const localTime = (value) => DateTime.fromMillis(+new Date(value), { zone: ZONE }).toFormat("HH:mm");
  const sameDay = toLocalDateKey(start) === toLocalDateKey(end);
  const inferred = localTime(start) === "00:00" && localTime(end) === "23:59" ? "full"
    : sameDay && localTime(start) === "00:00" && localTime(end) === "12:00" ? "morning"
      : sameDay && localTime(start) === "12:00" && localTime(end) === "23:59" ? "afternoon" : "custom";
  const unit = duration || inferred;
  return {
    type, label: absenceLabels[type] || absenceLabels.unspecified, start: new Date(lo), end: new Date(hi),
    startDate, endDate, note, unit,
    minutes: unit === "custom" ? diffMinutes(new Date(lo), new Date(hi)) : null,
    days: unit === "full" ? (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 + 1 :
      ["morning", "afternoon"].includes(unit) ? 0.5 : null,
  };
}

function collectAbsences(profile, workById, days, bounds) {
  const result = [];
  const covered = new Set();
  const requests = new Map((profile.leaveRequests || []).map((request) => [String(request._id), request]));
  for (const shift of profile.shifts || []) {
    if (!isPlannedAbsence(shift)) continue;
    const requestId = shift.leaveRequestId ? String(shift.leaveRequestId) : "";
    const request = requests.get(requestId);
    if (request && request.status !== "approved") continue;
    if (requestId && covered.has(requestId)) continue;
    if (requestId) covered.add(requestId);
    const entry = reportAbsence(shift.absenceType || request?.absenceType || "unspecified", shift.absenceDuration || request?.type,
      request?.start || shift.start, request?.end || shift.end, bounds, shift.notes || request?.note);
    if (entry) result.push(entry);
  }
  for (const [id, request] of requests) {
    if (request.status !== "approved" || covered.has(id)) continue;
    const entry = reportAbsence(request.absenceType || "unspecified", request.type, request.start, request.end, bounds, request.note);
    if (entry) result.push(entry);
  }
  for (const day of days) {
    for (const shift of day.shifts) {
      if (!shift.absenceValidated || !workById.has(shift.id)) continue;
      const entry = reportAbsence("reported", "custom", shift.start, shift.end, bounds, shift.note?.text);
      if (entry) result.push(entry);
    }
  }
  return result.sort((first, second) => +first.start - +second.start);
}

function forfaitAbsenceEntries(cycle, absences, declared, to, asOf) {
  if (!cycle) return { entries: [], conflicts: [] };
  const isDeclared = new Set(declared.map(({ date }) => date));
  const eligible = absences.filter(({ type, unit }) => type !== "public_holiday" && unit !== "custom")
    .map((absence) => ({ ...absence, type: absence.type === "weekly_rest" ? "rest" : "absent" }));
  const fractions = absenceFractionsByDay(eligible, { weekdays: allWeekdays }, () => false,
    DateTime.fromISO(cycle.values.initialized, { zone: ZONE }),
    DateTime.fromISO([to, asOf, cycle.values.end].sort()[0], { zone: ZONE }), 0);
  const conflicts = [];
  const entries = [...fractions].flatMap(([date, parts]) => {
    const absent = parts.get("absent") || 0;
    const rest = parts.get("rest") || 0;
    if (isDeclared.has(date)) return [];
    if (absent && rest) {
      conflicts.push(date);
      return [];
    }
    return [{ date, values: { worked: 0, absent, rest, ...(rest && { restType: "weekly" }) } }];
  });
  return { entries, conflicts };
}

function dayHours(day, shifts, workById, published) {
  const hours = {};
  if (shifts.length) {
    hours.planned = day.plannedMinutes;
    hours.plannedBreak = shifts.reduce((sum, shift) => sum + shift.breakMinutes, 0);
    hours.draft = published ? 0 : shifts.reduce((sum, shift) =>
      sum + (workById.get(shift.id)?.requiresPlanningPublication ? shift.plannedMinutes : 0), 0);
  }
  if (day.sessions.length) {
    hours.gross = day.sessions.reduce((sum, item) => sum + item.timings.grossMinutes, 0);
    hours.clockBreak = day.breakMinutes;
    hours.worked = day.workedMinutes;
    hours.workedDays = Number(day.sessions.some((item) => item.timings.grossMinutes > 0));
  }
  if (day.payroll.length) {
    hours.paid = day.payroll.reduce((sum, item) => sum + item.timings.workedMinutes, 0);
    hours.paidBreak = day.payroll.reduce((sum, item) => sum + item.timings.breakMinutes, 0);
  }
  for (const [key, property] of [["paid", "paid"], ["paidBreak", "paidBreak"]]) {
    const value = sumKnown((day.sourceServices || []).map((service) => service[property]));
    if (value !== null) hours[key] = (hours[key] || 0) + value;
  }
  return hours;
}

function addHours(totals, hours) {
  for (const [key, value] of Object.entries(hours)) totals[key] = (totals[key] || 0) + value;
}

function addDelta(hours, provisional) {
  if (hours.requiresCorrection) { hours.paid = null; hours.paidBreak = null; }
  hours.delta = !provisional && Number.isFinite(hours.paid) && Number.isFinite(hours.planned) ? hours.paid - hours.planned : null;
}

function reportTardiness(days, workById, records, batch) {
  const matched = new Map();
  const validatedAbsences = new Set(days.flatMap((day) => day.shifts
    .filter((shift) => shift.absenceValidated).map((shift) => shift.id)));
  for (const day of days) {
    for (const session of day.sessions) {
      const shift = workById.get(session.shiftId);
      if (session.review && shift && !matched.has(session.shiftId) && !validatedAbsences.has(session.shiftId) &&
          toLocalDateKey(shift.start) === day.date && toLocalDateKey(session.clockInAt) === day.date) {
        matched.set(session.shiftId, { shiftId: session.shiftId, date: day.date,
          minutes: Math.max(0, diffMinutes(shift.start, session.clockInAt)), source: "clock" });
      }
    }
  }
  const dates = new Set(days.map(({ date }) => date));
  for (const { date, values } of records || []) {
    if (!batch || values?.source !== "skello" || values.batch !== String(batch) ||
        !dates.has(date) || !Array.isArray(values.events)) continue;
    for (const event of values.events) {
      if (!event || !Number.isInteger(event.minutes) || event.minutes <= 0 || event.minutes > 1440 ||
          matched.has(event.shiftId) || validatedAbsences.has(event.shiftId)) continue;
      const shift = workById.get(event.shiftId);
      if (!shift || toLocalDateKey(shift.start) !== date ||
          +new Date(shift.start) !== +new Date(event.start) || +new Date(shift.end) !== +new Date(event.end)) continue;
      matched.set(event.shiftId, { shiftId: event.shiftId, date, minutes: event.minutes, source: "skello" });
    }
  }
  return [...matched.values()];
}

function prepareAbsencePayroll(absences, rules, contractAt, overtime, leaveCredits, isHoliday, dayForfait = () => false) {
  const absenceMeals = new Map();
  const allocatedLeave = new Set();
  const detail = absences.flatMap((absence) => {
    const segments = [];
    for (let date = absence.startDate; date <= absence.endDate; date = addDaysToDateKey(date, 1)) {
      const rule = ruleAt(rules, date)?.values.categories?.[absence.type];
      const payer = rule?.payer ?? (absence.type === "weekly_rest" ? "neutral" : null);
      if (segments.at(-1)?.payer !== payer) segments.push({ startDate: date, payer, paid: 0 });
      const segment = segments.at(-1);
      segment.endDate = date;
      if (rule?.meal) absenceMeals.set(date, Math.max(rule.meal, absenceMeals.get(date) || 0));
      const contract = contractAt(date);
      if (payer === "neutral" || dayForfait(date) || !contract) continue;
      const day = DateTime.fromISO(date, { zone: ZONE });
      const week = day.startOf("week").toISODate();
      const timing = overtime.find((record) => record.date <= week)?.values;
      const workdays = timing?.workdays || 5;
      const weekdays = timing?.weekdays ?? Array.from({ length: workdays }, (_, index) => index + 1);
      if (absence.type === "paid_leave" && timing?.paidLeaveDays) {
        if (!allocatedLeave.has(date) && leaveCredits.has(date)) {
          segment.paid += leaveCredits.get(date);
          allocatedLeave.add(date);
        }
        continue;
      }
      if (absence.unit !== "custom" && !weekdays.includes(day.weekday)) continue;
      const base = contract.weeklyHours;
      if (absence.unit === "custom") {
        const bounds = getRangeBounds(date, date);
        segment.paid += diffMinutes(new Date(Math.max(+absence.start, +bounds.start)), new Date(Math.min(+absence.end, +bounds.endExclusive)));
      } else if (base) {
        const fractions = absenceFractionsByDay([absence], { weekdays }, isHoliday, day, day, base * 60 / workdays);
        segment.paid += Math.round((fractions.get(date)?.get(absence.type) || 0) * base * 60 / workdays);
      }
    }
    return segments.map(({ startDate, endDate, payer, paid }) => {
      const boundaries = getRangeBounds(startDate, endDate);
      const interval = segments.length > 1
        ? reportAbsence(absence.type, absence.unit, absence.start, absence.end, boundaries, absence.note) : absence;
      return { ...interval, payer, payrollMinutes: paid || null };
    });
  });
  return { absenceMeals, detail };
}

function weeklyAbsencePayers(week, absences, rules, contractAt, overtime, leaveCredits, isHoliday) {
  const relevant = absences.filter((entry) => entry.type !== "weekly_rest" &&
    entry.startDate <= week.to && entry.endDate >= week.from).map((entry) => ({
    ...entry, startDate: entry.startDate < week.from ? week.from : entry.startDate,
    endDate: entry.endDate > week.to ? week.to : entry.endDate,
  }));
  const { detail } = prepareAbsencePayroll(relevant, rules, contractAt, overtime, leaveCredits, isHoliday);
  const totals = { employer: 0, thirdParty: 0, incomplete: false };
  for (const absence of detail) {
    if (["unpaid", "neutral"].includes(absence.payer)) continue;
    if (!absence.payer || absence.payrollMinutes == null) totals.incomplete = true;
    else totals[absence.payer] += absence.payrollMinutes;
  }
  return totals;
}

function weeklyPlanningCoverage(week, absences, workedDates, rule, { contractAt }, leaveCredits, isHoliday) {
  const first = DateTime.fromISO(week.from, { zone: ZONE });
  const last = DateTime.fromISO(week.to, { zone: ZONE });
  const days = allWeekdays.map((_, index) => first.plus({ days: index }));
  const scheduledAbsences = absences.filter((absence) => absence.startDate <= week.to && absence.endDate >= week.from);
  const rest = absenceFractionsByDay(scheduledAbsences.filter(({ type }) => type === "weekly_rest"),
    { weekdays: allWeekdays }, isHoliday, first, last, 0);
  const observedDays = days.filter((day) => rest.get(day.toISODate())?.get("weekly_rest") !== 1);
  const documentedWeek = observedDays.length > 0 && observedDays.length < days.length && observedDays.every((day) => {
    const date = day.toISODate();
    return workedDates.has(date) || scheduledAbsences.some((absence) =>
      absence.type !== "weekly_rest" && absence.unit === "full" && absence.startDate <= date && absence.endDate >= date);
  });
  // When no days are set, a fully documented week can identify the roster's rest days.
  const useObservedDays = documentedWeek && (!rule?.workdays || observedDays.length === rule.workdays);
  const weekdays = [...(rule?.weekdays || (useObservedDays ? observedDays.map(({ weekday }) => weekday)
    : allWeekdays.slice(0, rule?.workdays || 5)))].sort((a, b) => a - b);
  const eligible = new Set(["paid_leave", ...(rule?.creditedAbsences ?? ["apprenticeship"])]);
  const creditedAbsences = scheduledAbsences.filter(({ type }) => type !== "weekly_rest" &&
    !(type === "paid_leave" && rule?.paidLeaveDays) && eligible.has(type))
    .map((absence) => ({ ...absence, type: "credited" }));
  let target = 0;
  let credited = 0;
  let known = false;
  for (const day of days) {
    const date = day.toISODate();
    const volume = contractAt(date)?.weeklyHours;
    if (!volume) continue;
    known = true;
    const portion = contractDayPortion(Math.round(volume * 60), day.weekday, weekdays);
    target += portion;
    const paidLeave = leaveCredits.get(date) || 0;
    const fraction = portion && rest.get(date)?.get("weekly_rest") !== 1 && creditedAbsences.length
      ? absenceFractionsByDay(creditedAbsences, { weekdays }, isHoliday, day, day, portion).get(date)?.get("credited") || 0
      : 0;
    credited += Math.max(paidLeave, Math.round(portion * fraction));
  }
  return { target: known ? target : null, credited };
}

function verifiedReportHistory(records, employee, profile, registerDays, rules) {
  const byDate = new Map();
  if (!records?.length || !employee?.historicalImport) return byDate;
  const occupied = [...(profile.shifts || []), ...(profile.leaveRequests || []).filter(({ status }) => status === "approved"),
    ...registerDays.flatMap(({ sessions }) =>
    sessions.filter(({ clockOutAt }) => clockOutAt).map(({ clockInAt, clockOutAt }) => ({ start: clockInAt, end: clockOutAt })))];
  const overlaps = (start, end, items) => items.some((item) => +new Date(item.start) < +end && +new Date(item.end) > +start);
  for (const { date, values } of records) {
    if (values?.source !== "skello" || values.batch !== String(employee.historicalImport) ||
        !isValidDateKey(date) || !Array.isArray(values.services) || !values.services.length || values.services.length > 12) continue;
    const rule = rules.find(({ date: monday }) => monday <= weekFor(date).from)?.values;
    if (!rule?.planningAttribution) continue;
    const services = [];
    let hasOverlap = false;
    for (const [index, service] of values.services.entries()) {
      if (!service) break;
      const start = new Date(service.start);
      const end = new Date(service.end);
      const work = readWorkDetails({ position: service.position, breakMinutes: service.breakMinutes }, null, start, end);
      if (!work || toLocalDateKey(start) !== date || overlaps(start, end, occupied) ||
          services.some((item) => +item.start === +start && +item.end === +end)) break;
      hasOverlap ||= overlaps(start, end, services);
      services.push({ ...work, id: `historical:${date}:${index}`, start, end,
        plannedMinutes: plannedMinutes(start, end, work.breakMinutes),
        ...(values.overlapVerified === true && { note: { text: "Horaires retenus concomitants dans la source Skello" } }) });
    }
    if (services.length !== values.services.length || hasOverlap !== (values.overlapVerified === true)) continue;
    const taken = Number.isInteger(values.taken) && values.taken >= 0 && values.taken <= 100 ? values.taken : null;
    byDate.set(date, { services, taken, hasOverlap });
    occupied.push(...services);
  }
  return byDate;
}

function projectSkelloHistory(records, profile, days) {
  const occupied = [...(profile.shifts || []), ...(profile.leaveRequests || []).filter(({ status }) => status === "approved"),
    ...days.flatMap(({ sessions, payroll }) => [...sessions, ...payroll].map((item) => ({
      start: item.clockInAt, end: item.clockOutAt || new Date(),
    })))];
  const daily = new Map();
  const summaries = [];
  const absenceShifts = [];
  for (const { date, values } of historicalRecords(records)) {
    if (values.summary) { summaries.push(values); continue; }
    const accepted = (entry) => toLocalDateKey(entry.start) === date && !occupied.some((other) => historyIntervalConflict(entry, other));
    const services = (values.services || []).filter(accepted).map((item, index) => ({
      ...item, id: `skello:${date}:${index}`, source: "skello",
      plannedMinutes: item.planned ? plannedMinutes(new Date(item.start), new Date(item.end), item.breakMinutes) : null,
    }));
    const absences = (values.absences || []).filter(accepted);
    absenceShifts.push(...absences.map((entry, index) => ({ ...entry, _id: `skello-absence:${date}:${index}`, notes: "Absence historique (Skello)" })));
    if (services.length || absences.length) daily.set(date, services);
  }
  return {
    daily, summaries, absenceShifts,
    days: days.map((day) => {
      const sourceServices = daily.get(day.date);
      if (!sourceServices) return day;
      const sourcePlanning = sourceServices.filter((item) => item.planned);
      return { ...day, sourceServices, shifts: [...day.shifts, ...sourcePlanning],
        plannedMinutes: day.plannedMinutes + sourcePlanning.reduce((total, { plannedMinutes }) => total + plannedMinutes, 0) };
    }),
  };
}

function skelloTimings(item) {
  const minutes = item.worked ?? item.paid ?? item.plannedMinutes;
  return { id: item.id, source: "skello", timings: {
    startAt: item.start, endAt: item.end, workedMinutes: minutes, breakMinutes: item.breakMinutes,
  }, breaks: [], planned: item.planned };
}

const sourceHours = { worked: "Heures travaillées", paid: "Heures rémunérées" };
const sourceMeals = { mealsDue: "Repas dus", mealsTaken: "Avantages en nature" };

function sourceTotals(history, from, to, columns) {
  const visible = [...history.daily].filter(([date]) => date >= from && date <= to);
  const summaries = history.summaries.filter(({ period }) => period.from >= from && period.to <= to)
    .sort((left, right) => Number(right.period.from.endsWith("-01")) - Number(left.period.from.endsWith("-01")) ||
      left.period.from.localeCompare(right.period.from));
  const values = {};
  function add(key, label, field, type) {
    const selected = [];
    for (const { period, summary } of summaries) {
      if (field(summary) != null && !selected.some((item) => item.period.to >= period.from && item.period.from <= period.to)) {
        selected.push({ period, amount: field(summary) });
      }
    }
    const uncovered = visible.filter(([date]) => !selected.some(({ period }) => date >= period.from && date <= period.to));
    const amount = sumKnown([...selected.map(({ amount }) => amount), ...uncovered.flatMap(([, services]) => services.map(field))]);
    if (amount === null) return;
    const id = `skello:${key}`;
    values[id] = amount;
    columns.set(id, sumColumn(id, `${label} · Skello`, type));
  }
  for (const [key, label] of Object.entries(sourceHours)) add(key, label, (entry) => entry[key], "minutes");
  for (const [key, label] of Object.entries(sourceMeals)) add(key, label, (entry) => entry[key], "number");
  const absences = history.absenceShifts.filter(({ start }) => {
    const date = toLocalDateKey(start);
    return date >= from && date <= to;
  });
  for (const [key, label, type] of [
    ["employerPaidAbsence", "Absences indemnisées par l’employeur", "minutes"],
    ["thirdPartyPaidAbsence", "Absences indemnisées par un tiers", "minutes"],
    ["unpaidAbsence", "Absences non indemnisées", "minutes"],
    ["absenceMealsDue", "Repas dus sur absence", "number"],
  ]) {
    const amount = sumKnown(absences.map((entry) => entry[key]));
    if (amount === null) continue;
    const id = `skello:${key}`;
    values[id] = amount;
    columns.set(id, sumColumn(id, `${label} · Skello`, type));
  }
  const premiums = new Set([...summaries.flatMap(({ summary }) => Object.keys(summary.premiums || {})),
    ...visible.flatMap(([, services]) => services.flatMap((entry) => Object.keys(entry.premiums || {})))]);
  for (const key of premiums) add(`premium:${key}`, premiumLabel(key), (entry) => entry.premiums?.[key], "minutes");
  const latest = summaries.reduce((current, entry) => !current || entry.period.to > current.period.to ? entry : current, null)?.summary;
  const contract = latest?.contract;
  if (contract?.weeklyHours != null) {
    values["skello:weeklyHours"] = contract.weeklyHours;
    columns.set("skello:weeklyHours", column("skello:weeklyHours", "Volume horaire hebdomadaire · Skello", "hours"));
  }
  const exact = summaries.find(({ period }) => period.from === from && period.to === to)?.summary;
  const average = exact?.averageHourlyRate ??
    (!exact?.baseHourlyRateExplicit && exact?.contract?.hourlyRate > 0 ? exact.contract.hourlyRate : null);
  if (average != null) {
    values["skello:averageHourlyRate"] = average;
    columns.set("skello:averageHourlyRate", column("skello:averageHourlyRate", "Taux horaire brut moyen (€) · Skello", "number"));
  }
  return values;
}

function addSkelloMeals(meals, sourceDays, storedTaken) {
  const entries = new Map(meals.mealDays.map((meal) => [meal.date, meal]));
  for (const { date, sourceServices } of sourceDays) {
    const due = sumKnown((sourceServices || []).map(({ mealsDue }) => mealsDue));
    const sourceTaken = sumKnown((sourceServices || []).map(({ mealsTaken }) => mealsTaken));
    if (due === null && sourceTaken === null) continue;
    const prior = entries.get(date);
    const dayTotal = storedTaken.get(date);
    // A recorded total, including zero, takes precedence over the sums from individual imported services.
    const extraTaken = dayTotal != null ? (prior?.taken == null ? dayTotal : null) : sourceTaken;
    const taken = dayTotal ?? (prior?.pendingTaken || (prior?.works && prior.taken === null)
      ? null : sumKnown([prior?.taken, extraTaken]));
    entries.set(date, { ...prior, date, source: "skello", due: prior?.due === null ? null : sumKnown([prior?.due, due]),
      taken, ...(dayTotal == null && sourceTaken > 0 && { cost: null }) });
    if (due !== null && prior?.basis !== "monthly" && meals.values.mealsDue !== null) meals.values.mealsDue = (meals.values.mealsDue || 0) + due;
    if (extraTaken !== null && meals.values.benefits !== null) meals.values.benefits = (meals.values.benefits || 0) + extraTaken;
    // The historical records guarantee quantities, but contain no effective unit price or compensation amount.
    if (dayTotal == null && sourceTaken > 0 && Object.hasOwn(meals.values, "mealCost")) meals.values.mealCost = null;
    if ((due > 0 || extraTaken > 0) && Object.hasOwn(meals.values, "compensation")) meals.values.compensation = null;
  }
  return { ...meals, mealDays: [...entries.values()].sort((left, right) => left.date.localeCompare(right.date)) };
}

function buildPersonnelReport({ restaurant, restaurantId, employees, sessions, attendance, planningDays, filters,
  inputs = [], detail = false, asOf = toLocalDateKey(new Date()) }) {
  const { from, to } = filters;
  const { profiles, rules, overtime, leaveRules, hoursRules, absenceRules } = indexReportInputs(inputs);
  const isHoliday = (date) => reportHoliday(date, overtimePlanningField(overtime, "holidayCalendar", date));
  const bounds = getRangeBounds(from, to);
  const weeks = listWeeks(from, to).map((week) => ({ ...week,
    periodFrom: week.from < from ? from : week.from,
    periodTo: week.to > to ? to : week.to,
  }));
  const activeOvertime = [...new Set(weeks.map((week) => overtime.find(({ date }) => date <= week.from)?.values).filter(Boolean))];
  const guaranteedDates = [...new Set(overtime.flatMap(({ values }) => values.guaranteedHolidays || []))]
    .filter((date) => date <= to && date <= asOf && isHoliday(date) && overtimePlanningField(overtime, "guaranteedHolidays", date)?.includes(date));
  const useOvertime = activeOvertime.some((rule) => rule.enabled);
  const counterActive = weeks.some((week) => {
    const start = ruleAt(hoursRules, week.from)?.values.start;
    return start && start <= week.from;
  });
  const annualActive = inputs.some((item) => item.kind === "annual" && item.values.target && item.date <= to && annualPeriod(item).end >= from) ||
    inputs.some(({ kind, date, values }) => kind === "hoursEntry" && date >= from && date <= to &&
      (values.entries || [values]).some(({ annualClosing }) => annualClosing));
  const dayForfaitActive = inputs.some((item) => item.kind === "dayForfait" && item.date <= to && item.values.end >= from);
  const extraActive = inputs.some((item) => item.kind === "extraEngagement" && item.date <= to && item.values.end >= from);
  const calculationWeeks = listWeeks(ledgerStart(filters, inputs), ledgerEnd(filters, inputs));
  const overtimeBounds = getRangeBounds(calculationWeeks[0].from, calculationWeeks.at(-1).to);
  const weekByDate = new Map();
  const validatedWeeks = new Set();
  for (const week of weeks) {
    const rule = overtime.find(({ date }) => date <= week.from)?.values;
    if (rule?.enabled && rule.source === "validated") validatedWeeks.add(week.key);
    for (let date = week.from; date <= week.to; date = addDaysToDateKey(date, 1)) weekByDate.set(date, week.key);
  }
  const requiresValidatedWork = (date) => validatedWeeks.has(weekByDate.get(date));
  const publication = new Map(planningDays.map(({ date, publishedEmployees }) => [date, new Set((publishedEmployees || []).map(String))]));
  const sources = new Map(employees.map((employee) => [String(employee._id), {
    employee,
    profile: (employee.restaurantProfiles || []).find((profile) => String(profile.restaurant) === String(restaurantId)) || {},
  }]));
  const register = buildRegisterRows({
    employees, sessions, absences: attendance, restaurantId,
    startDate: calculationWeeks[0].from, endDate: calculationWeeks.at(-1).to,
    openingHours: restaurant.opening_hours, mealRules: rules,
  }).filter(({ employee, former, days }) => !former || sources.has(employee.id) ||
    days.some((day) => day.date >= from && day.date <= to && (day.sessions.length || day.payroll.length)));
  const options = register.map(({ employee, former }) => ({ ...employee, former }));
  const selected = register.filter(({ employee }) =>
    (!filters.employeeId || employee.id === filters.employeeId) &&
    (!filters.post || normalizeSearch(employee.post) === filters.post) &&
    (!filters.search || normalizeSearch(`${employee.firstname} ${employee.lastname} ${employee.lastname} ${employee.firstname} ${employee.post} ${sources.get(employee.id)?.profile.employment?.payrollCode || ""}`).includes(filters.search)));
  const encountered = new Set(standardAbsenceTypes);
  const sourceColumns = new Map();
  const individualRestCounters = new Set();
  const rows = selected.map(({ employee, days: nativeDays, former }) => {
    const source = sources.get(employee.id);
    const profile = source?.profile || {};
    const employment = profile.employment || {};
    const payrollInput = profiles.get(String(profile._id));
    const dayPeriods = payrollInput?.dayForfait || [];
    const dayForfait = (date) => dayPeriods.some((item) => item.date <= date && date <= item.values.end);
    const visibleDayPeriods = dayPeriods.filter((item) => item.date <= to && item.values.end >= from);
    const visibleDayCycle = visibleDayPeriods.length === 1 ? visibleDayPeriods[0] : null;
    const daysOnly = visibleDayCycle && visibleDayCycle.date <= from && visibleDayCycle.values.end >= to;
    const imported = projectSkelloHistory(payrollInput?.historicalWork, profile, nativeDays);
    const registerDays = imported.days;
    const days = registerDays.filter((day) => day.date >= from && day.date <= to);
    const reportProfile = { ...profile, shifts: [...(profile.shifts || []), ...imported.absenceShifts] };
    const amendments = payrollInput?.amendment || [];
    const sourceSummary = imported.summaries.filter(({ period }) => period.from <= from && period.to >= to)
      .sort((left, right) => right.period.to.localeCompare(left.period.to))[0]?.summary;
    const sourceContract = sourceSummary?.contract || {};
    const contract = Object.fromEntries(Object.entries(payrollInput?.contract || {}).filter(([key]) =>
      !payrollInput.contractEffectiveDates?.[key] || payrollInput.contractEffectiveDates[key] <= from));
    for (const [key, value] of Object.entries(sourceContract)) {
      if (key === "hourlyRate" && !sourceSummary.baseHourlyRateExplicit) continue;
      if (!["start", "type", "weeklyHours"].includes(key) && value != null && contract[key] == null) contract[key] = value;
    }
    const scopedStart = profile.snapshot?.dateOnPost;
    const start = (scopedStart === undefined ? source?.employee.dateOnPost : scopedStart) || sourceContract.start;
    const workById = new Map((profile.shifts || []).filter((shift) => !isPlannedAbsence(shift)).map((shift) => [String(shift._id), shift]));
    const tardiness = [...reportTardiness(days, workById, payrollInput?.historicalLate, source?.employee.historicalImport),
      ...days.flatMap(({ date, sourceServices }) => (sourceServices || []).filter(({ late }) => late > 0)
        .map(({ id, late }) => ({ shiftId: id, date, minutes: late, source: "skello" })))];
    const historical = verifiedReportHistory(payrollInput?.historicalWork, source?.employee, profile, nativeDays, overtime);
    const reportWork = new Map([...workById, ...[...historical.values()].flatMap(({ services }) => services.map((item) => [item.id, item]))]);
    const observedContractFrom = registerDays.find((day) => day.payroll.some((item) => item.validated && !item.absent && !item.payrollOverlap) ||
      day.sourceServices?.some((item) => item.worked > 0))?.date;
    const absences = collectAbsences(reportProfile, workById, days, bounds);
    const baseWeekly = employment.contractualUnit === "week" ? employment.contractualValue || sourceContract.weeklyHours || 0
      : employment.contractualUnit === "month" ? 0 : sourceContract.weeklyHours || 0;
    const periods = payrollInput?.contractPeriod || [];
    const startDate = typeof start === "string" && isValidDateKey(start) ? start : start ? toLocalDateKey(start) : null;
    const legacyType = employment.contractType || sourceContract.type || null;
    const legacyMonthly = employment.contractualUnit === "month" && employment.contractualValue > 0
      ? employment.contractualValue : contract.monthlyContractHours ?? null;
    const contractAt = contractualSchedule(periods, amendments, {
      start: startDate, end: contract.contractEnd, weeklyHours: baseWeekly, monthlyHours: legacyMonthly,
      hourlyRate: contract.hourlyRate, grossSalary: contract.grossSalary, contractType: legacyType, post: employee.post,
      transport: contract.transport, archiveNote: contract.archiveNote,
      hourlyBasis: employment.contractualUnit || null,
    });
    const visibleContracts = days.filter(({ date }) => !dayForfait(date)).map(({ date }) => contractAt(date)).filter(Boolean);
    const stable = (field) => {
      const values = new Set(visibleContracts.map((item) => item[field] ?? null));
      return values.size === 1 ? values.values().next().value : null;
    };
    const hasDatedContracts = periods.length > 0;
    const engagements = payrollInput?.extraEngagement || [];
    const hasExtra = (first, last) => engagements.some(({ date, values: item }) => date <= last && item.end >= first);
    const isLegacyExtra = legacyType?.trim().toLowerCase() === "extra" && !hasDatedContracts;
    const annualInput = payrollInput?.annual || [];
    const activeAnnualPeriod = annualInput.some((item) => item.values.target && item.date <= to && annualPeriod(item).end >= from);
    const absencesByType = {};
    for (const entry of absences) {
      encountered.add(entry.type);
      absencesByType[entry.type] = (absencesByType[entry.type] || 0) + 1;
    }
    const values = {
      post: periods.some(({ values }) => Object.hasOwn(values, "post")) || amendments.some(({ values }) => Object.hasOwn(values, "post"))
        ? stable("post") : employee.post || null,
      payrollCode: employment.payrollCode || null, contractType: employment.contractType || sourceContract.type || null,
      contractStart: hasDatedContracts ? stable("start") : startDate,
      ...contract,
      weeklyHours: daysOnly ? null : stable("weeklyHours") || null,
      monthlyHours: daysOnly || isLegacyExtra ? null : activeAnnualPeriod && !legacyMonthly && !hasDatedContracts ? null : stable("monthlyHours"),
      absenceCount: absences.length, absenceDays: sumKnown(absences.map((entry) => entry.days)),
      absenceMinutes: sumKnown(absences.map((entry) => entry.minutes)),
      late: sumKnown(tardiness.map(({ minutes }) => minutes)),
      ...sourceTotals(imported, from, to, sourceColumns),
    };
    if (hasDatedContracts) {
      values.contractEnd = stable("end");
      values.contractType = stable("contractType");
      values.grossSalary = stable("grossSalary");
      values.archiveNote = stable("archiveNote");
    }
    if (hasDatedContracts || amendments.some(({ date, values: item }) => item.transport != null && date <= to)) {
      values.transport = stable("transport");
    }
    if (!hasDatedContracts && amendments.some(({ date, values: item }) => item.grossSalary != null && date <= to)) {
      values.grossSalary = stable("grossSalary");
    }
    const contractDates = { contractAt };
    const fullWeekAbsences = collectAbsences(reportProfile, workById, registerDays, overtimeBounds);
    const leaveCredits = new Map();
    if (overtime.some(({ values: timing }) => timing.paidLeaveDays)) {
      for (const week of calculationWeeks) {
        const rule = overtime.find(({ date }) => date <= week.from)?.values;
        for (const [date, credit] of paidLeaveCredits(week, fullWeekAbsences, rule, contractDates, isHoliday)) {
          if (!dayForfait(date)) leaveCredits.set(date, credit);
        }
      }
    }
    const { absenceMeals, detail: absenceDetails } = prepareAbsencePayroll(absences, absenceRules, contractAt, overtime, leaveCredits, isHoliday, dayForfait);
    const reportDay = (day) => ({ ...day, shifts: [...day.shifts, ...(historical.get(day.date)?.services || [])] });
    const mealDay = (day) => {
      const prepared = reportDay(day);
      return { ...prepared, shifts: prepared.shifts.filter(({ source }) => source !== "skello") };
    };
    const taken = new Map([...historical].filter(([, item]) => item.taken != null).map(([date, item]) => [date, item.taken]));
    for (const [date, count] of payrollInput?.meals || []) taken.set(date, count);
    updateMonthlyVariables(values, (payrollInput?.variables || []).filter(({ date }) =>
      date >= from.slice(0, 7) && date <= to.slice(0, 7)));
    const { values: meals, mealDays } = addSkelloMeals(calculateReportMeals({
      days: days.map(mealDay), filters, rules, taken, openingHours: restaurant.opening_hours, employee: employee.id,
      start: values.contractStart, end: values.contractEnd, workById: reportWork, absenceMeals, requiresValidatedWork,
      ...(hasDatedContracts && { isCovered: (date) => Boolean(contractAt(date)) || dayForfait(date) || hasExtra(date, date) }),
    }), days, taken);
    Object.assign(values, meals);
    const weeklyHours = {};
    const fullWeekPlanned = new Map();
    const workedDates = new Set();
    for (const day of registerDays) {
      const week = weekByDate.get(day.date);
      if (!week || !day.shifts.length) continue;
      fullWeekPlanned.set(week, (fullWeekPlanned.get(week) ?? 0) + day.plannedMinutes);
      if (day.plannedMinutes > 0) workedDates.add(day.date);
    }
    const historicalWeekMinutes = new Map();
    const sourceWeekAdjustment = new Map();
    const historicalWeekOverlaps = new Set();
    for (const [date, { services, hasOverlap }] of historical) {
      const week = weekByDate.get(date);
      if (!week) continue;
      workedDates.add(date);
      if (hasOverlap) historicalWeekOverlaps.add(week);
      historicalWeekMinutes.set(week, (historicalWeekMinutes.get(week) || 0) +
        services.reduce((sum, service) => sum + service.plannedMinutes, 0));
    }
    for (const day of registerDays) {
      const week = weekByDate.get(day.date);
      if (!week || !day.sourceServices?.length) continue;
      const retained = day.sourceServices.reduce((total, service) => total + (skelloTimings(service).timings.workedMinutes ?? 0), 0);
      const planned = day.sourceServices.reduce((total, service) => total + (service.plannedMinutes ?? 0), 0);
      if (retained) workedDates.add(day.date);
      historicalWeekMinutes.set(week, (historicalWeekMinutes.get(week) || 0) + retained);
      sourceWeekAdjustment.set(week, (sourceWeekAdjustment.get(week) || 0) - planned);
    }
    let provisional = false;
    for (const day of days) {
      const shifts = day.shifts.filter((shift) => !shift.absence);
      if (shifts.length || day.sessions.length || day.payroll.length || day.sourceServices?.length) {
        const hours = dayHours(day, shifts, workById, publication.get(day.date)?.has(employee.id));
        const week = weekByDate.get(day.date);
        const weekly = weeklyHours[week] ??= { provisional: false };
        weekly.provisional ||= day.sessions.some(({ status }) => status !== "closed");
        if (day.payroll.some((item) => item.requiresCorrection)) {
          weekly.requiresCorrection = true;
          values.requiresCorrection = true;
        }
        if (day.payroll.some((item) => item.payrollOverlap)) values.payrollOverlap = true;
        provisional ||= weekly.provisional;
        addHours(values, hours);
        addHours(weekly, hours);
      }
    }
    if (values.plannedBreak == null && days.some((day) => day.shifts.length)) values.plannedBreak = 0;
    addDelta(values, provisional);
    for (const hours of Object.values(weeklyHours)) {
      addDelta(hours, hours.provisional);
    }
    const isExtra = isLegacyExtra;
    const contractRates = [];
    const activeAmendments = amendments.filter(({ date, values: item }) => date <= to && (!item.until || item.until >= from));
    const showContractTerms = hasDatedContracts || activeAmendments.some(({ values: item }) =>
      ["weeklyHours", "monthlyHours", "grossSalary", "post"].some((key) => item[key] != null));
    if (!isExtra && (showContractTerms || activeAmendments.some(({ values: item }) => item.hourlyRate != null))) {
      for (const { date } of days) {
        const active = contractAt(date);
        if (!active || hasExtra(date, date) || dayForfait(date)) continue;
        const { hourlyRate, weeklyHours, monthlyHours, contractType, grossSalary, post, start } = active;
        const terms = showContractTerms ? { weeklyHours, monthlyHours, contractType, grossSalary, post, start } : {};
        const previous = contractRates.at(-1);
        if (previous?.hourlyRate === hourlyRate && Object.entries(terms).every(([key, value]) => previous[key] === value) &&
            addDaysToDateKey(previous.to, 1) === date) previous.to = date;
        else contractRates.push({ from: date, to: date, hourlyRate, ...terms });
      }
      const distinct = new Set(contractRates.map(({ hourlyRate }) => hourlyRate));
      values.hourlyRate = distinct.size === 1 ? contractRates[0].hourlyRate : null;
    }
    const annualPeriods = isExtra ? [] : annualCyclesForReport(annualInput, payrollInput?.hoursEntry || [], from, to);
    const trackHours = !daysOnly && ((counterActive && !isExtra) || annualPeriods.length > 0);
    const overtimeResult = calculateOvertime({ days: registerDays.map((day) => ({ ...day,
      sourceWork: day.sourceServices?.map(skelloTimings).filter(({ timings }) => timings.workedMinutes != null),
    })),
      absences: useOvertime || trackHours ? fullWeekAbsences : [],
      shifts: reportWork, weeks: trackHours ? calculationWeeks : weeks, rules: overtime, contractMinutes: Math.round(baseWeekly * 60),
      contractStart: hasDatedContracts ? periods.at(-1).date : values.contractStart,
      contractEnd: values.contractEnd, observedContractFrom, amendments, trackHours: true, annualPeriods, contractAt,
      requiresEngagementReview: (week) => isExtra || hasExtra(week.from, week.to),
      dayForfait,
      from, to, isHoliday, leaveCredits });
    Object.assign(values, overtimeResult.values);
    const extraEngagements = calculateExtraWork(engagements, overtimeResult.weekData, overtime, reportWork,
      { from, to, asOf, isHoliday, registerDays }).sort((a, b) => a.date.localeCompare(b.date)).map((item) => ({
        ...item, leaveIndemnity: item.hcr && item.gross != null && item.end >= from && item.end <= to && item.end <= asOf
          ? Math.round(Math.round(item.gross * 100) / 10) / 100 : null,
      }));
    if (extraEngagements.length) {
      const ended = extraEngagements.filter(({ end }) => end <= to);
      values.extraEngagements = extraEngagements.length;
      values.extraLeaveIndemnity = ended.length && ended.every(({ leaveIndemnity }) => leaveIndemnity !== null)
        ? ended.reduce((sum, { leaveIndemnity }) => sum + Math.round(leaveIndemnity * 100), 0) / 100 : null;
      for (const [field, key] of Object.entries({ worked: "extraWorked", night: "extraNight", sunday: "extraSunday",
        holiday: "extraHoliday", mayDay: "extraMayDay", mayDayIndemnity: "extraMayDayIndemnity",
        overtime: "extraOvertime", overtimeAmount: "extraOvertimeAmount",
        nightAmount: "extraNightAmount", sundayAmount: "extraSundayAmount", holidayAmount: "extraHolidayAmount" })) {
        const amounts = extraEngagements.map((item) => item[field]);
        values[key] = amounts.every(Number.isFinite) ? Math.round(amounts.reduce((sum, amount) => sum + amount, 0) * 100) / 100 : null;
      }
    }
    const missingPremiumCoverage = useOvertime && days.some((day) => {
      const week = listWeeks(day.date, day.date)[0];
      return !overtime.find(({ date }) => date <= week.from) &&
        (day.shifts.some((shift) => !shift.absence) || day.sessions.length || day.sourceServices?.length);
    });
    if (missingPremiumCoverage) {
      for (const key of Object.keys(overtimeResult.values)) {
        if (typeof overtimeResult.values[key] === "number") values[key] = null;
      }
    }
    const workedWeeks = new Map(overtimeResult.weekData.map((week) => [week.key, week]));
    const ledger = trackHours && counterActive && !isExtra
      ? applyHourLedger({ versions: hoursRules, entries: payrollInput?.hoursEntry || [], weekData: overtimeResult.weekData,
        first: weeks[0], to, asOf }) : {};
    const { weekBalances, ...counter } = ledger;
    Object.assign(values, counter, calculateAnnual(annualPeriods.length === 1 ? annualPeriods[0] : null, overtimeResult.weekData, to, asOf, payrollInput?.hoursEntry));
    const effectiveDays = new Map(overtimeResult.weekData.flatMap((week) => week.days.map((day) => [day.date, day])));
    const retainedServices = (day) => {
      if (day.payroll.some((item) => item.payrollOverlap)) return [];
      const effectiveDay = effectiveDays.get(day.date);
      if (effectiveDay) return effectiveDay.workItems;
      const validated = day.payroll.filter((item) => item.validated);
      const source = (day.sourceServices || []).map(skelloTimings).filter(({ timings }) => timings.workedMinutes != null);
      if (validated.length || requiresValidatedWork(day.date)) return [...validated.filter((item) => !item.absent), ...source];
      if (source.length) return [...day.shifts.filter((shift) => shift.source !== "skello" && !shift.absence && !shift.absenceValidated)
        .map((shift) => ({ id: shift.id, timings: { startAt: shift.start, endAt: shift.end,
          workedMinutes: shift.plannedMinutes, breakMinutes: shift.breakMinutes } })), ...source];
      return undefined;
    };
    const workByWeek = new Map(weeks.map(({ key }) => [key, []]));
    for (const day of registerDays) {
      const week = workByWeek.get(weekByDate.get(day.date));
      if (!week) continue;
      const retained = retainedServices(day);
      const timings = retained ? retained.map((item) => item.timings) : day.shifts
        .filter((shift) => !shift.absence && !shift.absenceValidated)
        .map((shift) => ({ workedMinutes: shift.plannedMinutes, breakMinutes: shift.breakMinutes }));
      week.push({ date: day.date,
        pending: effectiveDays.get(day.date)?.validationPending || day.payroll.some((item) => item.payrollOverlap),
        worked: timings.reduce((sum, item) => sum + item.workedMinutes, 0),
        pause: timings.reduce((sum, item) => sum + item.breakMinutes, 0),
      });
    }
    const periodWork = [...workByWeek.values()].flat().filter(({ date }) => from <= date && date <= to);
    const workUnavailable = periodWork.some(({ pending }) => pending);
    values.referenceWorked = workUnavailable ? null : periodWork.reduce((sum, day) => sum + day.worked, 0);
    values.referencePause = workUnavailable ? null : periodWork.reduce((sum, day) => sum + day.pause, 0);
    values.referenceDays = workUnavailable ? null : periodWork.filter(({ worked }) => worked > 0).length;
    const weekStatus = {};
    for (const week of weeks) {
      const worked = workedWeeks.get(week.key);
      const rule = overtime.find(({ date }) => date <= week.from)?.values;
      const noWeeklyVolume = worked?.hourlyRegime && !worked.volumeKnown
        ? worked.days.filter(({ contractual }) => contractual <= 0) : [];
      const missingContractVolume = noWeeklyVolume.some(({ date }) => !(contractAt(date)?.monthlyHours > 0));
      weekStatus[week.key] = { partialPeriod: week.periodFrom !== week.from || week.periodTo !== week.to, source: rule?.enabled ? rule.source : null,
        overlap: Boolean(worked?.payrollOverlap), needsValidation: Boolean(worked?.needsValidation && !worked?.payrollOverlap),
        missingContractVolume, monthlyContractVolume: noWeeklyVolume.length > 0 && !missingContractVolume,
        missingContractStart: worked ? worked.missingContractStart : !values.contractStart };
      // The complete week sets the threshold. Only additions inside the report are exported.
      const visibleDays = [...(worked?.days || [])].filter(({ date }) => from <= date && to >= date);
      const exceptional = worked?.exceptional == null ? null : visibleDays
        .reduce((sum, { date }) => sum + (overtimeResult.daily.get(date)?.exceptional || 0), 0);
      values[week.key] = counterActive ? weekBalances?.[week.key] ?? null : exceptional;
      const wholeWeek = workByWeek.get(week.key);
      const selected = wholeWeek.filter(({ date }) => week.periodFrom <= date && date <= week.periodTo);
      const periodBands = exceptional == null ? null : {};
      if (periodBands) for (const { date } of visibleDays) {
        for (const [key, duration] of Object.entries(overtimeResult.daily.get(date) || {})) {
          if (/^(extra|structural|complement)\d+$/.test(key)) periodBands[key] = (periodBands[key] || 0) + duration;
        }
      }
      Object.assign(weeklyHours[week.key] ??= {}, {
        workedInPeriod: selected.reduce((sum, day) => sum + day.worked, 0),
        workInPeriodIncomplete: selected.some(({ pending }) => pending),
        workedWeek: wholeWeek.some(({ pending }) => pending) ? null : wholeWeek.reduce((sum, day) => sum + day.worked, 0),
        exceptional, periodBands, ...(worked?.breakdown && { breakdown: worked.breakdown }),
        counterVariation: weekBalances?.[week.key] ?? null,
      });
      if (week.to <= to && !worked?.dayForfaitWeek) {
        const plannedWeek = fullWeekPlanned.get(week.key) ?? 0;
        const history = historicalWeekMinutes.get(week.key) ?? 0;
        const timedSickness = worked?.days.reduce((sum, day) => sum + day.timedSickness, 0) ?? 0;
        const { target, credited } = weeklyPlanningCoverage(week, fullWeekAbsences, workedDates, rule, contractDates, leaveCredits, isHoliday);
        const strictlyValidated = validatedWeeks.has(week.key);
        const validatedTotal = strictlyValidated && worked?.complete
          ? worked.days.reduce((sum, day) => sum + day.worked + day.credited, 0) : null;
        const sourceAdjustment = sourceWeekAdjustment.get(week.key) || 0;
        if (fullWeekPlanned.has(week.key) || credited || history || timedSickness || validatedTotal > 0) {
          Object.assign(weeklyHours[week.key] ??= {}, {
            plannedWeek,
            contractWeek: target,
            paidAbsences: weeklyAbsencePayers(week, fullWeekAbsences, absenceRules, contractAt, overtime, leaveCredits, isHoliday),
            plannedWeekCredit: credited,
            retainedWeek: worked?.payrollOverlap ? null : strictlyValidated ? validatedTotal : plannedWeek + history + sourceAdjustment + credited + timedSickness,
            ...(history && { historicalWeek: history }),
            ...(timedSickness && { timedSicknessWeek: timedSickness }),
            ...(historicalWeekOverlaps.has(week.key) && { historicalOverlap: true }),
            plannedWeekSurplus: target != null && plannedWeek + history + sourceAdjustment + credited > target
              ? plannedWeek + history + sourceAdjustment + credited - target : null,
          });
        }
      }
    }
    const counterFrom = calculationWeeks[0].from;
    const leaveResult = calculateLeaveCounter({
      versions: isExtra ? [] : leaveRules, snapshots: payrollInput?.leave,
      contractStart: hasDatedContracts ? [startDate, periods.at(-1).date].filter(Boolean).sort()[0] : values.contractStart,
      contractEnd: canUseLegacyContract(periods[0], startDate) ? contract.contractEnd : periods[0].values.end,
      reportEnd: to, asOf, absences: counterFrom && counterFrom <= to
        ? collectAbsences(reportProfile, workById, [], getRangeBounds(counterFrom, to)) : [],
      shifts: [...reportProfile.shifts, ...[...imported.daily.values()].flat().filter(({ planned }) => planned)],
      contractMinutesAt: (date) => Math.round((contractAt(date)?.weeklyHours || 0) * 60), isHoliday,
      isExcludedContractDate: (date) => hasExtra(date, date) || (hasDatedContracts && !contractAt(date)),
      validatedWorkDays: registerDays.filter((day) => day.payroll.some((item) =>
        item.validated && !item.absent && !item.payrollOverlap && item.timings.workedMinutes > 0)).map(({ date }) => date),
    });
    const sourceLeave = payrollInput?.skelloLeave.has(to) && payrollInput.leave.get(to);
    const leaveBalance = sourceLeave ? { ...leaveResult.balance,
      ...Object.fromEntries(Object.entries(sourceLeave).filter(([, value]) => value != null)) } : leaveResult.balance;
    const leaveStatus = sourceLeave ? "skello" : leaveResult.status;
    Object.assign(values, leaveBalance);
    const dayEntries = payrollInput?.dayEntry || [];
    const plannedDays = forfaitAbsenceEntries(visibleDayCycle, fullWeekAbsences, dayEntries, to, asOf);
    const declaredDays = calculateDayForfait(visibleDayCycle, [...dayEntries, ...plannedDays.entries], from, to, asOf);
    Object.assign(values, declaredDays.values);
    const conflictingForfaitDays = plannedDays.conflicts.filter((date) => date >= from);
    if (conflictingForfaitDays.length) {
      values.dayForfaitAbsent = null;
      values.dayForfaitRest = null;
    }
    const restRules = payrollInput?.restRule || [];
    const manualRest = payrollInput?.restEntry || [];
    const registerByDate = restRules.some(({ values: rule }) => rule.nightMode === "hcrHourly")
      ? new Map(registerDays.map((day) => [day.date, day])) : null;
    const settledShiftIds = new Set(registerByDate ? registerDays.flatMap((day) => day.sessions.filter((item) =>
      item.review && item.shiftId).map((item) => item.shiftId)) : []);
    const naturalRest = automaticRestEntries(restRules, {
      to, asOf, manual: manualRest, hasExtra,
      contractAt: (date) => dayForfait(date) ? null : contractAt(date),
      nightByDate: (date) => {
        const day = registerByDate?.get(date);
        return day ? verifiedNightMinutes(day, settledShiftIds) : 0;
      },
    });
    const rttUse = [];
    let plannedRtt = 0;
    if (restRules.some(({ values: rule }) => rule.useRttAbsences)) {
      const manualUsageDates = new Set(manualRest.filter(({ values: item }) => item.entries?.some((entry) =>
        entry.counter === "rttDays" && entry.operation === "used")).map(({ date }) => date));
      const fractions = absenceFractionsByDay(fullWeekAbsences.filter(({ type }) => type === "rtt"), { weekdays: allWeekdays }, isHoliday,
        DateTime.fromISO(counterFrom, { zone: ZONE }), DateTime.fromISO(to, { zone: ZONE }), 0);
      for (const [date, byType] of fractions) {
        if ((!hasDatedContracts || contractAt(date)) && !hasExtra(date, date) &&
            !manualUsageDates.has(date) && ruleAt(restRules, date)?.values.useRttAbsences) {
          if (date > asOf) plannedRtt += byType.get("rtt");
          else rttUse.push({ date, values: { entries: [{ counter: "rttDays", operation: "used", quantity: byType.get("rtt") }] } });
        }
      }
    }
    const holidayRights = payrollInput?.holidayRight || [];
    const manualHolidayDates = new Set(manualRest.filter(({ values: item }) => item.entries?.some((entry) =>
      entry.counter === "holidayDays" && entry.operation === "credit" && entry.quantity > 0)).map(({ date }) => date));
    const automaticHolidays = [];
    const holidaysToQualify = [];
    const seasonalCredits = new Map();
    for (const date of guaranteedDates.sort()) {
      if (holidayRights.some((item) => item.date === date) || hasExtra(date, date)) continue;
      const active = contractAt(date);
      if (!active) continue;
      const minimumStart = DateTime.fromISO(date, { zone: ZONE }).minus({ years: 1 }).toISODate();
      if (active.start > minimumStart && !hasDatedContracts && active.contractType !== "CDD saisonnier") continue;
      const seasonal = active.contractType === "CDD saisonnier";
      const historicalMonths = seasonal && restRules.find((item) => item.date <= date && item.values.seasonalSeniorityMonths != null)
        ?.values.seasonalSeniorityMonths;
      const needsSeniority = seasonal
        ? !seasonalHolidaySeniority(periods, active, date, historicalMonths ?? 0) : !active.start || active.start > minimumStart;
      const badge = registerDays.find((day) => day.date === date);
      const absencesOnDate = fullWeekAbsences.filter(({ startDate, endDate, unit }) => startDate <= date && endDate >= date && unit === "full");
      const publicHoliday = absencesOnDate.some(({ type }) => type === "public_holiday");
      const explicitRest = absencesOnDate.some(({ type }) => type === "weekly_rest");
      const worked = badge?.payroll.some((item) => item.validated && !item.absent && !item.payrollOverlap && item.timings.workedMinutes > 0);
      const paidOff = publicHoliday && ruleAt(absenceRules, date)?.values.categories?.public_holiday?.payer === "employer";
      const workdays = ruleAt(restRules, date)?.values.partTimeWorkdays;
      const fullTime = active.weeklyHours >= 35 || active.monthlyHours >= 151.67;
      const restRight = explicitRest ? fullTime ? 1 : workdays ? Math.min(workdays, 5) / 5 : null : null;
      if (manualHolidayDates.has(date)) continue;
      if (needsSeniority || !["CDI", "CDD", "Alternance", "CDD saisonnier"].includes(active.contractType) ||
          (seasonal && !active.end) ||
          !(active.weeklyHours > 0 || active.monthlyHours > 0) || dayForfait(date) || (!worked && !restRight && !paidOff)) {
        if (date >= from) holidaysToQualify.push(date);
        continue;
      }
      const quantity = worked || paidOff ? 1 : restRight;
      if (seasonal) {
        const already = seasonalCredits.get(active.start) || 0;
        const manual = holidayRights.filter((item) => item.date >= active.start && item.date <= active.end && item.values.outcome !== "cancelled")
          .reduce((sum, item) => sum + item.values.quantity, 0);
        if (already + manual + quantity > seasonalHolidayLimit(active.start, active.end)) {
          if (date >= from) holidaysToQualify.push(date);
          continue;
        }
        seasonalCredits.set(active.start, already + quantity);
      }
      automaticHolidays.push({ date, values: { outcome: worked ? "worked" : paidOff ? "paidOff" : "rest", quantity } });
    }
    const rest = calculateRestLedger([...naturalRest, ...rttUse, ...holidayRestEntries([...automaticHolidays, ...holidayRights]), ...manualRest], from, to, asOf);
    for (const [kind, amounts] of rest) {
      individualRestCounters.add(kind);
      for (const [field, amount] of Object.entries(amounts)) values[`rest:${kind}:${field}`] = amount === null ? null : amount / 100;
    }
    if (rest.has("rttDays") || plannedRtt) {
      individualRestCounters.add("rttDays");
      values["rest:rttDays:planned"] = plannedRtt;
    }
    const detailDays = detail ? days.map(reportDay).filter((day) => day.sourceServices?.length ||
      day.shifts.some((shift) => !shift.absence) || day.sessions.length || day.payroll.length || retainedServices(day)?.length) : [];
    const overlaps = values.payrollOverlap ? registerDays.flatMap((day) => day.payroll.filter((item) => item.payrollOverlap)
      .map((item) => ({ employeeId: employee.id, date: day.date, sessionId: item.id, ...(item.shiftId && { shiftId: item.shiftId }),
        startsAt: item.clockInAt, endsAt: item.clockOutAt }))) : [];
    const notes = [];
    const activeRestRule = ruleAt(restRules, to < asOf ? to : asOf)?.values;
    for (const [label, due, counters] of [
      ["RTT", activeRestRule?.rttDueOn, ["rttHours", "rttDays"]],
      ["du repos de nuit", activeRestRule?.nightDueOn, ["nightHours", "nightDays"]],
    ]) {
      if (due && counters.some((key) => values[`rest:${key}:balance`] > 0)) {
        const date = DateTime.fromISO(due, { zone: ZONE }).toFormat("dd/MM/yyyy");
        notes.push({ section: "counters", date: due, message: `Échéance ${label} du ${date} : vérifier le solde restant et son traitement selon l’accord.` });
      }
    }
    for (const date of conflictingForfaitDays) {
      notes.push({ section: "counters", date, message: "Forfait en jours : préciser la répartition entre absence et repos sur cette date." });
    }
    const declaredWeekDays = new Map();
    for (const { date, values: item } of dayEntries.filter(({ date, values }) => date <= asOf && dayForfait(date) && values.worked > 0)) {
      const week = DateTime.fromISO(date, { zone: ZONE }).startOf("week").toISODate();
      declaredWeekDays.set(week, (declaredWeekDays.get(week) || 0) + 1);
      if (date >= from && date <= to && item.restHours != null && item.restHours < 11) {
        notes.push({ section: "counters", date, message: "Forfait en jours : le repos quotidien déclaré est inférieur à 11 h. Vérifiez la situation." });
      }
      if (date >= from && date <= to && item.workloadAlert) {
        notes.push({ section: "counters", date, message: "Forfait en jours : charge de travail à examiner avec le salarié." });
      }
    }
    for (const week of weeks) {
      if (declaredWeekDays.get(week.from) > 6) {
        notes.push({ section: "counters", date: week.from, message: "Forfait en jours : plus de six jours déclarés travaillés dans la semaine." });
      }
    }
    for (const date of holidaysToQualify) {
      notes.push({ section: "contract", date, message: `Jour férié garanti à qualifier (${date}).` });
    }
    const closedThrough = to < asOf ? to : asOf;
    const unallocatedUntil = manualRest.filter(({ date, values: item }) => date <= closedThrough && item.entries?.some((entry) =>
      entry.counter === "holidayDays" && (entry.operation === "opening" || entry.operation === "used" ||
        (entry.operation === "adjust" && entry.quantity < 0)))).map(({ date }) => date).sort().at(-1);
    const pendingYears = new Map();
    const seasonalDeadlines = new Set();
    for (const { date, values: item } of [...automaticHolidays, ...holidayRights]) {
      const active = contractAt(date);
      if (active?.contractType !== "CDD saisonnier" || !active.end || active.end > closedThrough ||
          !(["worked", "rest"].includes(item.outcome) || (item.outcome === "settled" && item.settledOn > closedThrough))) continue;
      if (!unallocatedUntil || date > unallocatedUntil || values["rest:holidayDays:balance"] !== 0) seasonalDeadlines.add(active.end);
    }
    for (const date of seasonalDeadlines) {
      const settled = unallocatedUntil && unallocatedUntil >= date;
      const day = DateTime.fromISO(date, { zone: ZONE }).toFormat("dd/MM/yyyy");
      notes.push({ section: "counters", date, message: settled
        ? `Jours fériés garantis de la saison : rapprocher les mouvements et le solde de fin de contrat du ${day}.`
        : `Jours fériés garantis de la saison : rémunérer les droits restant dus à la fin du contrat, le ${day}.` });
    }
    for (const { date } of [...automaticHolidays, ...holidayRights].filter(({ date, values: item }) =>
      guaranteedDates.includes(date) && date.slice(0, 4) < closedThrough.slice(0, 4) &&
      ["CDI", "CDD", "Alternance"].includes(contractAt(date)?.contractType) && (["worked", "rest"].includes(item.outcome) ||
        (item.outcome === "settled" && item.settledOn > closedThrough)))) {
      const year = Number(date.slice(0, 4));
      const identified = !unallocatedUntil || date > unallocatedUntil;
      pendingYears.set(year, Boolean(pendingYears.get(year) || identified));
    }
    for (const [year, identified] of pendingYears) {
      const deadline = `30/06/${year + 1}`;
      if (!identified && values["rest:holidayDays:balance"] === 0) continue;
      const message = identified ? (closedThrough > `${year + 1}-06-30` ? `droits encore ouverts à rémunérer après le ${deadline}`
        : `droits à régulariser au plus tard le ${deadline}`) : `droits et mouvements à rapprocher pour l’échéance du ${deadline}`;
      notes.push({ section: "counters", message: `Jours fériés garantis de ${year} : ${message}.` });
    }
    if (!isExtra && visibleContracts.length) {
      const hasImportedAverage = Object.hasOwn(values, "skello:averageHourlyRate");
      const rates = new Set(visibleContracts.map(({ hourlyRate }) => hourlyRate).filter((rate) => rate != null));
      const missingPay = visibleContracts.some(({ hourlyRate, grossSalary }) => hourlyRate == null && grossSalary == null);
      if (missingPay && !hasImportedAverage) {
        notes.push({ section: "contract", message: "Rémunération de référence non renseignée sur tout ou partie de la période." });
      }
      if (values.hourlyRate == null && rates.size > 1) {
        const average = hasImportedAverage ? "" : " Taux horaire brut moyen indisponible sur cette période.";
        notes.push({ section: "contract", level: "info",
          message: `Plusieurs taux horaires bruts s’appliquent sur la période. Consultez les taux datés.${average}` });
      } else if (values.hourlyRate == null && rates.size === 1 && !missingPay) {
        notes.push({ section: "contract", level: "info",
          message: "Le taux horaire brut ne couvre pas toute la période. Consultez les conditions datées." });
      }
    }
    if (values.counterEnd != null && (weeks.at(-1).to > to || weeks.at(-1).to >= asOf)) {
      notes.push({ section: "counters", message: "Le solde d’heures inclut les semaines terminées et les mouvements saisis à la date du rapport." });
    }
    if (annualPeriods.length > 1) {
      notes.push({ section: "counters", message: "La période couvre plusieurs cycles d’annualisation. Consultez chaque cycle séparément pour obtenir son solde." });
    }
    if (overtimeResult.weekData.some(({ from: start, to: end, annualBoundary }) => annualBoundary && start <= to && end >= from)) {
      notes.push({ section: "rules", message: "Une semaine chevauche des régimes d’annualisation. Ses majorations hebdomadaires restent à vérifier." });
    }
    if (!daysOnly && !values.contractStart && Object.values(weekStatus).some(({ missingContractStart }) => missingContractStart)) {
      notes.push({ section: "contract", message: "Date de début du contrat à renseigner" });
    }
    if (isExtra || extraEngagements.length) {
      if (!extraEngagements.length || extraEngagements.some(({ worked }) => worked == null)) {
        notes.push({ section: "contract", message: "Extra : rattachez les services aux vacations. Pour plusieurs vacations le même jour, renseignez leur heure de début." });
      }
      if (extraEngagements.some(({ overtime }) => overtime == null)) {
        notes.push({ section: "contract", message: "Extra : heures supplémentaires indisponibles pour une semaine ouverte, sans règle applicable ou avec des heures à rapprocher." });
      }
      if (values.extraMayDay > 0 && values.extraMayDayIndemnity === null) {
        notes.push({ section: "contract", message: "Extra : renseignez le salaire correspondant au travail du 1er Mai pour déterminer l’indemnité." });
      }
    } else if (visibleDayPeriods.length) {
      notes.push({ section: "contract", message: visibleDayPeriods.length > 1 ? "Le rapport couvre plusieurs forfaits en jours. Consultez chaque période séparément."
        : "Forfait en jours : le suivi reprend les déclarations, les absences et les repos renseignés. Les durées observées restent visibles." });
      if (values.dayForfaitRemaining < 0) {
        notes.push({ section: "contract", message: "Le nombre de jours travaillés dépasse le forfait saisi. Vérifiez le dépassement et sa régularisation." });
      }
      if (visibleDayCycle && visibleDayCycle.values.end <= closedThrough && !values.dayForfaitInterviewOn) {
        notes.push({ section: "counters", message: "Forfait en jours : date de l’entretien annuel de suivi à vérifier." });
      }
    } else if (values.weeklyHours == null && visibleContracts.length) {
      if (visibleContracts.some(({ weeklyHours, monthlyHours }) => !(weeklyHours > 0 || monthlyHours > 0))) {
        notes.push({ section: "contract", message: "Volume hebdomadaire du contrat à renseigner" });
      } else {
        const message = visibleContracts.some(({ weeklyHours }) => weeklyHours > 0)
          ? "Plusieurs volumes contractuels s’appliquent sur la période. Consultez les volumes datés."
          : "Le volume contractuel est exprimé au mois. Le calcul hebdomadaire est indisponible.";
        notes.push({ section: "contract", level: "info", message });
      }
    }
    if (overlaps.length) notes.push({ section: "clock", date: overlaps[0].date, sessionId: overlaps[0].sessionId,
      message: "Des heures rémunérées se chevauchent. Les calculs concernés sont indisponibles." });
    else if (values.requiresCorrection || Object.values(weekStatus).some(({ needsValidation }) => needsValidation) ||
        days.some((day) => day.sessions.some(({ review }) => !review))) {
      notes.push({ section: "clock", message: "Certains pointages restent à corriger ou à valider." });
    }
    if (missingPremiumCoverage) {
      notes.push({ section: "rules", message: "Certaines semaines travaillées de la période ne sont pas couvertes par une règle de majoration." });
    } else if (!useOvertime && days.some(({ shifts, sessions: badges }) => shifts.some((shift) => !shift.absence) || badges.length)) {
      notes.push({ section: "rules", message: "Aucune règle de majoration ne s’applique à cette période." });
    }
    const missingMeal = mealDays.find(({ mode, works, due, taken, pendingTaken }) => mode === "combined" && (pendingTaken || works || due > 0) && taken == null);
    if (missingMeal) notes.push({ section: "meals", date: missingMeal.date,
      message: missingMeal.pendingTaken ? "Les repas non confirmés restent à vérifier avec les services dans la Pointeuse ou le Planning."
        : "Repas pris sur place à renseigner." });
    if (absenceDetails.some(({ payer }) => !payer)) notes.push({ section: "absence", message: "L’indemnisation de certaines absences reste à renseigner." });
    if (["needsOpening", "missingContract", "unknownDuration"].includes(leaveStatus)) {
      notes.push({ section: "counters", message: leaveStatus === "needsOpening" ? "Solde d’ouverture des congés à renseigner."
        : leaveStatus === "missingContract" ? "Date de début du contrat requise pour le solde de congés."
          : "Durée d’absence requise pour calculer le solde de congés." });
    }
    if ([...rest.values()].some(({ balance }) => balance === null)) {
      notes.push({ section: "counters", message: "Vérifiez les soldes d’ouverture et les données de prise ou de pointage nécessaires au calcul des droits." });
    }
    return { employee, former, provisional, values, weeklyHours, weekStatus, absencesByType, mealDays, leaveBalance, leaveStatus, notes, contractRates,
      ...(overlaps.length && { overlaps }),
      ...(detail && { establishment: employment.primaryEstablishment, tardiness,
        days: detailDays.map((day) => ({ ...day, shifts: day.shifts.filter((shift) => !shift.absence),
          premium: overtimeResult.daily.get(day.date),
          effective: retainedServices(day),
          volume: dayForfait(day.date) ? null : contractAt(day.date)?.weeklyHours || null,
          ...(hasDatedContracts && { contractType: contractAt(day.date)?.contractType ?? null }) })),
        absences: absenceDetails, declaredDays: declaredDays.days, extraEngagements,
        amendments: amendments.filter(({ date, values: item }) => item.weeklyHours != null && date >= from && date <= to)
          .map((item) => ({ ...item.values, date: item.date, delta: item.values.weeklyHours -
            effectiveContract(amendments, baseWeekly, addDaysToDateKey(item.date, -1)) })) }) };
  });
  const absenceTypes = [...encountered].sort((first, second) => (absenceLabels[first] || first).localeCompare(absenceLabels[second] || second, "fr"));
  for (const row of rows) {
    for (const type of absenceTypes) row.values[`absence:${type}`] = row.absencesByType[type] || 0;
    delete row.absencesByType;
  }
  const availableRules = rules.filter(({ date }) => date >= from && date <= to);
  const previousRule = rules.find(({ date }) => date < from);
  const activeMealRules = previousRule && !availableRules.some(({ date }) => date === from) ? [...availableRules, previousRule] : availableRules;
  const groups = reportGroups(weeks, activeMealRules,
    absenceTypes, activeOvertime, counterActive, annualActive, to, [...sourceColumns.values()], individualRestCounters, dayForfaitActive, extraActive);
  const absenceDetailColumns = [...absenceColumns, ...absenceTypes.map(absenceColumn)];
  const counted = [...groups.flatMap(({ columns }) => columns), ...hoursColumns, ...absenceDetailColumns];
  const totals = Object.fromEntries(counted.filter(({ total }) => total)
    .map(({ key }) => [key, rows.length > 0 && rows.every(({ values }) => Number.isFinite(values[key]))
      ? rows.reduce((sum, { values }) => sum + values[key], 0) : null]));
  if (rows.some(({ values }) => values.requiresCorrection)) {
    for (const key of ["paid", "paidBreak", "delta"]) totals[key] = null;
  }
  return { from, to, restaurant: restaurant.name || "Restaurant", weeks, groups, hoursColumns, absenceDetailColumns, options, rows, totals,
    ...(detail && { exportRules: activeOvertime.filter((rule) => rule.enabled),
      mealAmounts: [...new Set(activeMealRules.map(({ values }) => values.amount).filter(Number.isFinite))] }) };
}

module.exports = { buildPersonnelReport, validateReportFilters, listWeeks, MAX_DAYS };
