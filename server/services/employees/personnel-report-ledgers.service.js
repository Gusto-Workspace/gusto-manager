const { DateTime } = require("luxon");
const { ABSENCE_TYPES } = require("./planning-absence.service");
const { addDaysToDateKey, isValidDateKey } = require("./time-clock.service");
const { ruleAt } = require("./personnel-report-rule-dates.service");
const { isFrenchPublicHoliday, holidayCalendars } = require("../excel/render-time-clock-export-workbook.service");

const ZONE = "Europe/Paris";
const civil = (value) => DateTime.fromISO(value, { zone: ZONE });
const amount = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const minutes = (hours) => Math.round(hours * 60);
const defaultAbsenceTypes = [...ABSENCE_TYPES, "unspecified", "reported"];
const payers = ["employer", "thirdParty", "unpaid", "neutral"];
const restCounters = {
  rttDays: ["RTT", "j"],
  rttHours: ["RTT", "h"],
  nightHours: ["Repos de nuit", "h"],
  nightDays: ["Repos de nuit", "j"],
  holidayDays: ["Jours fériés garantis", "j"],
};
const forfaitRestTypes = { weekly: "Repos hebdomadaire", holiday: "Jour férié", rtt: "Repos du forfait", other: "Autre repos" };
const isGuaranteedHolidayDate = (date) => isValidDateKey(date) && !date.endsWith("-05-01") &&
  holidayCalendars.some((calendar) => isFrenchPublicHoliday(new Date(`${date}T12:00:00`), calendar));

function validateLedgerInput(kind, values, date) {
  if (kind === "absenceRules") {
    const { categories } = values;
    if (!categories || typeof categories !== "object" || Array.isArray(categories)) return null;
    const entries = Object.entries(categories);
    if (entries.some(([type, rule]) => !defaultAbsenceTypes.includes(type) || !rule ||
      !(rule.payer === null || payers.includes(rule.payer)) ||
      ["enabled", "requestable"].some((key) => rule[key] !== undefined &&
        (typeof rule[key] !== "boolean" || !ABSENCE_TYPES.includes(type))) ||
      (rule.meal !== null && (!Number.isInteger(rule.meal) || !amount(rule.meal, 0, 10))))) return null;
    return { categories: Object.fromEntries(entries.map(([type, { payer, meal, enabled, requestable }]) => [type, {
      payer, meal, ...(enabled === false && { enabled }), ...(requestable === false && { requestable }),
    }])) };
  }
  if (kind === "amendment") {
    const { weeklyHours = null, hourlyRate = null, grossSalary = null, until = null, label = null,
      monthlyHours = null, post = null, hourlyBasis = null, transport = null } = values;
    if ((weeklyHours !== null && !amount(weeklyHours, 0.01, 168)) ||
        (monthlyHours !== null && !amount(monthlyHours, 0.01, 728)) ||
        ![null, "week", "month"].includes(hourlyBasis) ||
        (hourlyBasis === "month" && monthlyHours === null) || (hourlyBasis === "week" && weeklyHours === null) ||
        (post !== null && (typeof post !== "string" || !post.trim() || post.length > 120 || /\p{Cc}/u.test(post))) ||
        [[hourlyRate, 0.01], [grossSalary, 0.01], [transport, 0]].some(([value, minimum]) => value !== null && (!amount(value, minimum, 1_000_000) ||
          Math.abs(value * 100 - Math.round(value * 100)) > 1e-8)) ||
        (until !== null && (!isValidDateKey(until) || until < date)) ||
        (label !== null && (typeof label !== "string" || label.length > 120))) return null;
    return { weeklyHours, ...(hourlyRate !== null && { hourlyRate }), ...(grossSalary !== null && { grossSalary }),
      ...(monthlyHours !== null && { monthlyHours }), ...(hourlyBasis && { hourlyBasis }),
      ...(post && { post: post.trim() }), ...(transport !== null && { transport }), until, label: label?.trim() || null };
  }
  if (kind === "contractPeriod") {
    const { contractType = null, end = null, weeklyHours = null, hourlyRate = null, monthlyHours = null,
      grossSalary = null, post = null, hourlyBasis = null, transport = null, archiveNote = null } = values;
    if (![null, "CDI", "CDD", "CDD saisonnier", "Alternance", "Extra", "Intérim", "Stage"].includes(contractType) ||
        (end !== null && (!isValidDateKey(end) || end < date)) ||
        (weeklyHours !== null && !amount(weeklyHours, 0.01, 168)) ||
        (monthlyHours !== null && !amount(monthlyHours, 0.01, 728)) ||
        ![null, "week", "month"].includes(hourlyBasis) ||
        (hourlyBasis === "week" && weeklyHours === null) || (hourlyBasis === "month" && monthlyHours === null) ||
        (post !== null && (typeof post !== "string" || post.length > 120 || /\p{Cc}/u.test(post))) ||
        (archiveNote !== null && (typeof archiveNote !== "string" || archiveNote.length > 300)) ||
        [[hourlyRate, 0.01], [grossSalary, 0.01], [transport, 0]].some(([value, minimum]) => value !== null && (!amount(value, minimum, 1_000_000) ||
          Math.abs(value * 100 - Math.round(value * 100)) > 1e-8))) return null;
    return { contractType, end, weeklyHours, hourlyRate, ...(monthlyHours !== null && { monthlyHours }),
      ...(grossSalary !== null && { grossSalary }), ...(hourlyBasis && { hourlyBasis }), ...(post !== null && { post: post.trim() }),
      ...(Object.hasOwn(values, "transport") && { transport }),
      ...(Object.hasOwn(values, "archiveNote") && { archiveNote: archiveNote?.trim() || null }) };
  }
  if (kind === "hoursRules") {
    const { start = null, enhanced = false } = values;
    if (typeof enhanced !== "boolean" || (start !== null && (!isValidDateKey(start) || civil(start).weekday !== 1))) return null;
    return { start, enhanced };
  }
  if (kind === "hoursEntry") {
    const { operation, hours, title = null, annualClosing = false } = values;
    if (!["adjust", "reset", "paid", "recover", "consumeRecovery"].includes(operation) ||
      !amount(hours, ["adjust", "reset"].includes(operation) ? -5000 : 0.01, 5000) ||
        typeof annualClosing !== "boolean" || (annualClosing && !["paid", "recover"].includes(operation)) ||
      (title !== null && (typeof title !== "string" || title.length > 120))) return null;
    return { operation, hours, title: title?.trim() || null, ...(annualClosing && { annualClosing }) };
  }
  if (kind === "restEntry") {
    const { counter, operation, quantity, title } = values;
    if (typeof counter !== "string" || !Object.hasOwn(restCounters, counter) || !["opening", "credit", "used", "adjust"].includes(operation) ||
        !amount(quantity, operation === "adjust" ? -5000 : operation === "opening" ? 0 : 0.01, 5000) ||
        Math.abs(quantity * 100 - Math.round(quantity * 100)) > 1e-8 ||
        typeof title !== "string" || !title.trim() || title.length > 120 || /\p{Cc}/u.test(title)) return null;
    return { counter, operation, quantity, title: title.trim() };
  }
  if (kind === "restRule") {
    const { rttDays = null, rttHours = null, nightMode = null, useRttAbsences = false,
      rttDueOn = null, nightDueOn = null, seasonalSeniorityMonths = null, partTimeWorkdays = null } = values;
    if (rttDays !== null && rttHours !== null || ![null, "hcrHourly", "hcrAnnual"].includes(nightMode) ||
        (partTimeWorkdays !== null && (!Number.isInteger(partTimeWorkdays) || !amount(partTimeWorkdays, 1, 7))) ||
        (seasonalSeniorityMonths !== null && (!Number.isInteger(seasonalSeniorityMonths) || !amount(seasonalSeniorityMonths, 0, 120))) ||
        [rttDueOn, nightDueOn].some((deadline) => deadline !== null && (!isValidDateKey(deadline) || deadline < date)) ||
        (rttDueOn !== null && rttDays === null && rttHours === null) || (nightDueOn !== null && nightMode === null) ||
        typeof useRttAbsences !== "boolean" || (useRttAbsences && rttDays === null) ||
        [rttDays, rttHours].some((value) => value !== null && (!amount(value, 0.01, 100) ||
          Math.abs(value * 100 - Math.round(value * 100)) > 1e-8))) return null;
    return { rttDays, rttHours, nightMode, useRttAbsences, ...(rttDueOn && { rttDueOn }), ...(nightDueOn && { nightDueOn }),
      ...(seasonalSeniorityMonths !== null && { seasonalSeniorityMonths }), ...(partTimeWorkdays !== null && { partTimeWorkdays }) };
  }
  if (kind === "holidayRight") {
    const { outcome, quantity, settledOn = null } = values;
    if (!["worked", "rest", "paidOff", "settled", "cancelled"].includes(outcome) || !isGuaranteedHolidayDate(date) ||
        (outcome === "cancelled" ? quantity !== 0 : !amount(quantity, 0.01, 1) ||
          Math.abs(quantity * 100 - Math.round(quantity * 100)) > 1e-8) ||
        (outcome === "settled" ? !isValidDateKey(settledOn) || settledOn < date : settledOn !== null)) return null;
    return { outcome, quantity, ...(settledOn && { settledOn }) };
  }
  if (kind === "extraEngagement") {
    const { reference, end, gross = null, hourlyRate = null, hcr = false, startTime = null, mayDaySalary = null } = values;
    const mayDay = `${date.slice(0, 4)}-05-01`;
    if (typeof reference !== "string" || !reference.trim() || reference.length > 120 || /\p{Cc}/u.test(reference) ||
        !isValidDateKey(end) || end < date || typeof hcr !== "boolean" ||
        (startTime !== null && (typeof startTime !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(startTime))) ||
        (mayDaySalary !== null && !(date <= mayDay && end >= mayDay)) ||
        [gross, hourlyRate, mayDaySalary].some((value) => value !== null && (!amount(value, 0, 1000000) ||
          Math.abs(value * 100 - Math.round(value * 100)) > 1e-8))) return null;
    return { reference: reference.trim(), end, gross, hourlyRate, hcr, ...(startTime && { startTime }),
      ...(mayDaySalary !== null && { mayDaySalary }) };
  }
  if (kind === "annual") {
    if (values.target === null) return { target: null };
    const last = civil(date).plus({ years: 1 }).minus({ days: 1 }).toISODate();
    const { target, initialized, opening, weeklyLimit = null, includeSunday = true } = values;
    const end = values.end ?? last;
    const openingWeeklyPaid = values.openingWeeklyPaid ?? 0;
    if (!isValidDateKey(end) || end < date || end > last || !amount(openingWeeklyPaid, 0, opening) ||
        (initialized === date && openingWeeklyPaid !== 0)) return null;
    if (!amount(target, 0.01, 8784) || !isValidDateKey(initialized) || initialized < date || initialized > end ||
      !amount(opening, 0, 8784) || (weeklyLimit !== null && !amount(weeklyLimit, 1, 168)) ||
      typeof includeSunday !== "boolean") return null;
    return { target, initialized, opening, weeklyLimit, includeSunday,
      ...(end !== last && { end }), ...(openingWeeklyPaid && { openingWeeklyPaid }) };
  }
  if (kind === "dayForfait") {
    const { end, target, initialized, opening, waivedDays = null, waiverSignedOn = null, dayValue = null,
      interviewOn = null } = values;
    const latestEnd = civil(date).plus({ years: 1 }).minus({ days: 1 }).toISODate();
    if (!isValidDateKey(end) || end < date || end > latestEnd || !isValidDateKey(initialized) || initialized < date || initialized > end ||
        !amount(target, 0.5, 218) || !Number.isInteger(target * 2) || !amount(opening, 0, 366) || !Number.isInteger(opening * 2) ||
        (initialized === date && opening !== 0) ||
        (interviewOn !== null && (!isValidDateKey(interviewOn) || interviewOn < date || interviewOn > end)) ||
        (waivedDays !== null && (!amount(waivedDays, 0.5, 10) || !Number.isInteger(waivedDays * 2) ||
          !isValidDateKey(waiverSignedOn) || waiverSignedOn < date || waiverSignedOn > civil(end).minus({ months: 3 }).toISODate())) ||
        (waivedDays === null && (waiverSignedOn !== null || dayValue !== null)) ||
        (dayValue !== null && (!amount(dayValue, 0.01, 1_000_000) || Math.abs(dayValue * 100 - Math.round(dayValue * 100)) > 1e-8))) return null;
    return { end, target, initialized, opening, ...(interviewOn && { interviewOn }),
      ...(waivedDays !== null && { waivedDays, waiverSignedOn, dayValue }) };
  }
  if (kind === "dayEntry") {
    const { worked, absent, rest, restType = null, workloadNote = null, restHours = null, workloadAlert = false } = values;
    if (![worked, absent, rest].every((part) => [0, 0.5, 1].includes(part)) || worked + absent + rest > 1 ||
        (restHours !== null && !amount(restHours, 0, 168)) || typeof workloadAlert !== "boolean" ||
        (workloadNote !== null && (typeof workloadNote !== "string" || workloadNote.length > 300 || /\p{Cc}/u.test(workloadNote))) ||
        (rest > 0 ? typeof restType !== "string" || !Object.hasOwn(forfaitRestTypes, restType) : restType !== null)) return null;
    return { worked, absent, rest, restType, ...(workloadNote?.trim() && { workloadNote: workloadNote.trim() }),
      ...(restHours !== null && { restHours }), ...(workloadAlert && { workloadAlert }) };
  }
  return null;
}

function effectiveContract(amendments, base, date, field = "weeklyHours") {
  return amendments.find((item) => item.date <= date && item.values[field] != null &&
    (!item.values.until || date <= item.values.until))?.values[field] ?? base;
}

function canUseLegacyContract(prior, start) {
  return !prior || Boolean(start && prior.values.end && prior.values.end < start);
}

function contractualSchedule(periods, amendments, legacy) {
  return (date) => {
    const prior = periods.find((item) => item.date <= date);
    const period = prior && (!prior.values.end || prior.values.end >= date) ? prior : null;
    if (!period && (!canUseLegacyContract(prior, legacy.start) || (legacy.start && date < legacy.start) || (legacy.end && date > legacy.end))) return null;
    const contract = period?.values || legacy;
    const applicable = period ? amendments.filter((item) => item.date >= period.date)
      : prior ? amendments.filter((item) => item.date >= legacy.start) : amendments;
    const hourlyBasis = effectiveContract(applicable, contract.hourlyBasis || (contract.weeklyHours > 0 ? "week" : null), date, "hourlyBasis");
    const weeklyHours = hourlyBasis === "month" ? null : effectiveContract(applicable, contract.weeklyHours, date);
    const volumeChange = applicable.find(({ date: start, values }) => start <= date &&
      (!values.until || date <= values.until) && (values.weeklyHours != null || values.monthlyHours != null));
    const explicit = volumeChange ? volumeChange.values.monthlyHours : contract.monthlyHours;
    const monthlyHours = explicit > 0 ? explicit
      : weeklyHours > 0 ? Math.round(weeklyHours * 52 / 12 * 100) / 100 : null;
    return { ...contract, start: period?.date || legacy.start, weeklyHours, monthlyHours, hourlyBasis,
      declaredMonthlyHours: explicit ?? null,
      post: effectiveContract(applicable, contract.post ?? legacy.post, date, "post"),
      transport: effectiveContract(applicable, Object.hasOwn(contract, "transport") ? contract.transport : legacy.transport, date, "transport"),
      archiveNote: Object.hasOwn(contract, "archiveNote") ? contract.archiveNote : legacy.archiveNote,
      hourlyRate: effectiveContract(applicable, contract.hourlyRate, date, "hourlyRate") ?? null,
      grossSalary: effectiveContract(applicable, contract.grossSalary, date, "grossSalary") ?? null };
  };
}

function contractDayPortion(value, day, weekdays) {
  const index = weekdays.indexOf(day);
  return index < 0 ? 0 : Math.floor(value * (index + 1) / weekdays.length) - Math.floor(value * index / weekdays.length);
}

function planningContractTarget({ from, base, start, end, amendments, weekdays,
  contractAt = contractualSchedule([], amendments, { start, end, weeklyHours: base }) }) {
  let total = 0;
  let covered = false;
  for (let day = civil(from), index = 0; index < 7; day = day.plus({ days: 1 }), index++) {
    const date = day.toISODate();
    const volume = contractAt(date)?.weeklyHours;
    if (!volume) continue;
    covered = true;
    total += contractDayPortion(minutes(volume), day.weekday, weekdays);
  }
  return covered ? total : null;
}

function annualPeriod(record) {
  const end = record.values.end || civil(record.date).plus({ years: 1 }).minus({ days: 1 }).toISODate();
  return { ...record.values, from: record.date, end };
}

function annualCyclesForReport(cycles, movements, from, to) {
  const settledCycles = new Set(movements.filter(({ date }) => date >= from && date <= to)
    .flatMap(({ values }) => values.entries || [values]).filter(({ annualClosing }) => annualClosing)
    .map(({ annualCycleStart }) => annualCycleStart));
  return cycles.filter(({ date, values }) => values.target && date <= to).map(annualPeriod)
    .filter((period) => period.end >= from || settledCycles.has(period.from));
}

function ledgerStart(filters, inputs) {
  const bounds = [filters.from];
  const settlements = new Set(inputs.filter(({ kind, date }) => kind === "hoursEntry" && date >= filters.from && date <= filters.to)
    .flatMap(({ values }) => values.entries || [values]).filter(({ annualClosing }) => annualClosing)
    .map(({ annualCycleStart }) => annualCycleStart));
  for (const item of inputs) {
    if (item.date <= filters.to && ((item.kind === "hoursRules" && item.values.start) || (item.kind === "leaveRules" && item.values.startMonth))) {
      const start = item.kind === "hoursRules" ? item.values.start : `${item.values.startMonth}-01`;
      const effective = start > item.date ? start : item.date;
      if (effective <= filters.to) bounds.push(effective);
    }
    if (item.kind !== "annual" || !item.values.target) continue;
    const period = annualPeriod(item);
    if (period.from <= filters.to && (period.end >= filters.from || settlements.has(period.from))) bounds.push(period.initialized);
  }
  for (const item of inputs) {
    if (item.kind === "restRule" && (item.values.nightMode === "hcrHourly" || item.values.useRttAbsences) && item.date <= filters.to) bounds.push(item.date);
    if (item.kind === "extraEngagement" && item.date <= filters.to && item.values.end >= filters.from) bounds.push(item.date);
    if (item.kind === "overtime") {
      bounds.push(...(item.values.guaranteedHolidays || []).filter((date) => date >= item.date && date <= filters.to));
    }
  }
  return bounds.reduce((earliest, date) => date < earliest ? date : earliest);
}

function ledgerEnd(filters, inputs) {
  return inputs.filter((item) => item.kind === "annual" && item.values.target && item.date <= filters.to)
    .reduce((latest, item) => {
      const { end } = annualPeriod(item);
      return end > latest ? end : latest;
    }, filters.to);
}

function applyHourLedger({ versions, entries, weekData, first, to, asOf }) {
  const values = {};
  if (!versions.some(({ values }) => values.start)) return values;
  let balance = 0;
  let recovery = 0;
  let changed = 0;
  let complete = true;
  const weekBalances = {};
  const byWeek = new Map();
  const byDate = new Map();
  const through = to < asOf ? to : asOf;
  for (const item of [...entries].sort((a, b) => a.date.localeCompare(b.date))) {
    if (item.date > through) break;
    const moves = item.values.entries || [item.values];
    byDate.set(item.date, moves);
    const monday = civil(item.date).startOf("week").toISODate();
    if (!byWeek.has(monday)) byWeek.set(monday, []);
    byWeek.get(monday).push(...moves);
  }
  let activeStart = null;
  let enabled = false;
  for (const week of weekData) {
    if (week.from > through) break;
    const version = ruleAt(versions, week.from);
    const config = version?.values;
    enabled = Boolean(config?.start && config.start <= week.from);
    if (!enabled) continue;
    if (activeStart !== config.start) {
      activeStart = config.start;
      balance = 0;
      recovery = 0;
      complete = true;
      const opening = config.start > version.date ? config.start : version.date;
      const previousSunday = civil(opening).minus({ days: 1 }).toISODate();
      for (const move of byDate.get(previousSunday) || []) {
        if (move.operation === "reset") balance = minutes(move.hours);
        if (move.operation === "adjust") balance += minutes(move.hours);
      }
    }
    const visible = week.from >= first.from;
    if (visible && !Object.hasOwn(values, "counterStart")) values.counterStart = complete ? balance : null;
    // A weekly target is only comparable after the complete week is inside the report and has elapsed.
    const closed = week.to <= through && week.to < asOf;
    if (closed && !week.dayForfaitOnly && (!week.annualWeek || week.annualBoundary)) {
      if (!Number.isFinite(week.delta)) complete = false;
      else if (complete) balance += week.delta + (config.enhanced ? week.premiumBonus || 0 : 0);
      if (visible) weekBalances[week.key] = Number.isFinite(week.delta) ?
        week.delta + (config.enhanced ? week.premiumBonus || 0 : 0) : null;
      recovery -= week.days.filter(({ date }) => !(byDate.get(date) || []).some((entry) => entry.operation === "consumeRecovery"))
        .reduce((sum, day) => sum + (day.recoveryUsed || 0), 0);
    }
    for (const entry of byWeek.get(week.from) || []) {
      const value = minutes(entry.hours);
      if (entry.annualClosing) {
        if (entry.operation === "recover") recovery += value;
      } else if (entry.operation === "reset") {
        if (visible && complete) changed += value - balance;
        balance = value;
        complete = true;
      } else if (entry.operation === "consumeRecovery") {
        recovery -= value;
      } else {
        const delta = entry.operation === "adjust" ? value : -value;
        if (visible) changed += delta;
        if (complete) balance += delta;
        if (entry.operation === "recover") recovery += value;
      }
    }
  }
  if (Object.hasOwn(values, "counterStart")) Object.assign(values, {
    counterEnd: complete && enabled ? balance : null, counterChanges: changed, recoveryBalance: recovery, weekBalances,
  });
  return values;
}

function calculateRestLedger(entries, from, to, asOf) {
  const totals = new Map();
  const through = to < asOf ? to : asOf;
  for (const { date, values } of [...entries].sort((a, b) => a.date.localeCompare(b.date))) {
    if (date > through) break;
    for (const entry of values.entries || []) {
      const { counter, operation, quantity } = entry;
      const state = totals.get(counter) || { opening: null, resumed: null, credit: 0, used: 0, adjust: 0, balance: null };
      totals.set(counter, state);
      if (quantity === null) {
        state.balance = null;
        if (date >= from) state[operation] = null;
        else state.opening = null;
        continue;
      }
      const units = Math.round(quantity * 100);
      const inPeriod = date >= from;
      if (operation === "opening") {
        if (!inPeriod) state.opening = units;
        else if (state.balance === null) state.resumed = units;
        else state.adjust += units - state.balance;
        state.balance = units;
        continue;
      }
      const movement = operation === "used" ? -units : units;
      if (state.balance !== null) state.balance += movement;
      if (inPeriod) {
        if (state[operation] !== null) state[operation] += units;
      } else state.opening = state.balance;
    }
  }
  return totals;
}

function automaticRestEntries(rules, { to, asOf, nightByDate, contractAt, manual, hasExtra }) {
  if (!rules.length) return [];
  const cutoff = [to, civil(asOf).minus({ days: 1 }).toISODate()].sort()[0];
  const credits = [];
  const nightOpenings = manual.filter(({ values }) => values.entries?.some((entry) => entry.counter === "nightHours" && entry.operation === "opening"))
    .map(({ date }) => date).sort();
  const add = (date, counter, quantity) => credits.push({ date, values: { entries: [{ operation: "credit", counter, quantity }] } });
  const active = (date) => ruleAt(rules, date)?.values;
  const stable = (field, first, last, value) => rules.every(({ date, values }) =>
    date <= first || date > last || (values[field] ?? null) === value);
  const covered = (first, last, minimum = 0) => {
    for (let day = first; day <= last; day = day.plus({ days: 1 })) {
      const contract = contractAt(day.toISODate());
      if (!contract?.start || contract.weeklyHours < minimum) return false;
    }
    return true;
  };
  for (let month = civil(rules.at(-1).date).startOf("month"); month.toISODate() <= cutoff; month = month.plus({ months: 1 })) {
    const first = month.toISODate();
    const last = month.endOf("month").toISODate();
    if (last > cutoff) break;
    const rule = active(first);
    if (rule && (rule.rttDays != null || rule.rttHours != null) &&
        !hasExtra(first, last) && covered(month, month.endOf("month"))) {
      for (const counter of ["rttDays", "rttHours"]) {
        if (rule[counter] != null && stable(counter, first, last, rule[counter])) add(last, counter, rule[counter]);
      }
    }
    if (month.month % 3 !== 0) continue;
    const quarterStart = month.startOf("quarter");
    const opening = nightOpenings.findLast((date) => date <= last);
    let total = 0;
    let unknown = false;
    let applies = false;
    for (let day = quarterStart; day.toISODate() <= last; day = day.plus({ days: 1 })) {
      const date = day.toISODate();
      if (active(date)?.nightMode !== "hcrHourly" || (opening && date <= opening) || !contractAt(date) || hasExtra(date, date)) continue;
      applies = true;
      const minutes = nightByDate(date);
      if (minutes === null) unknown = true;
      else total += minutes;
    }
    if (applies) add(last, "nightHours", unknown ? null : Math.round(total / 60) / 100);
    if (month.month === 12) {
      const year = month.startOf("year").toISODate();
      const yearly = active(year);
      if (yearly?.nightMode === "hcrAnnual" && stable("nightMode", year, last, yearly.nightMode) &&
          !hasExtra(year, last) && covered(civil(year), civil(last), 35)) add(last, "nightDays", 2);
    }
  }
  return credits;
}

function holidayRestEntries(records) {
  return records.filter(({ values }) => values.outcome !== "cancelled").flatMap(({ date, values: { outcome, quantity, settledOn } }) => {
    const move = (on, operation) => ({ date: on, values: { entries: [{ counter: "holidayDays", operation, quantity }] } });
    const entries = [move(date, "credit")];
    if (["paidOff", "settled"].includes(outcome)) entries.push(move(settledOn || date, "used"));
    return entries;
  });
}

function seasonalHolidaySeniority(periods, active, date, carriedMonths = 0) {
  const contracts = periods.filter(({ date: start, values }) => start <= date &&
    values.contractType === "CDD saisonnier" && values.end)
    .map(({ date: start, values: { end } }) => ({ start, end: end < date ? end : date }));
  if (active.start && !contracts.some(({ start }) => start === active.start)) contracts.push({ start: active.start, end: date });
  if (!contracts.length) return null;
  const ordered = contracts.sort((a, b) => a.start.localeCompare(b.start));
  let through = null;
  let totalMonths = carriedMonths;
  let totalDays = 0;
  for (const { start, end } of ordered) {
    const first = through && start <= through ? addDaysToDateKey(through, 1) : start;
    if (first > end) continue;
    const duration = civil(end).plus({ days: 1 }).diff(civil(first), ["months", "days"]);
    totalMonths += duration.months;
    totalDays += duration.days;
    through = end;
  }
  const first = civil(ordered[0].start);
  return first.plus({ months: totalMonths, days: totalDays }) >= first.plus({ months: 9 });
}

function seasonalHolidayLimit(start, end) {
  const first = civil(start);
  const after = civil(end).plus({ days: 1 });
  const months = after.diff(first, "months").months;
  return Math.min(6, Math.ceil(months / 2));
}

function calculateDayForfait(cycle, entries, from, to, asOf) {
  if (!cycle) return { values: {}, days: [] };
  const { date, values: { target, end, initialized, opening, interviewOn, waivedDays, dayValue } } = cycle;
  const cutoff = [to, asOf, end].sort()[0];
  const recorded = entries.filter((entry) => entry.date >= initialized && entry.date <= cutoff);
  const days = recorded.filter((entry) => entry.date >= from).sort((a, b) => a.date.localeCompare(b.date));
  const values = { dayForfaitStart: date, dayForfaitEnd: end, dayForfaitTarget: target };
  if (interviewOn && interviewOn <= cutoff) values.dayForfaitInterviewOn = interviewOn;
  if (cutoff >= initialized) {
    for (const [field, key] of [["worked", "dayForfaitWorked"], ["absent", "dayForfaitAbsent"], ["rest", "dayForfaitRest"]]) {
      values[key] = days.reduce((sum, entry) => sum + entry.values[field], 0);
    }
    values.dayForfaitCycleWorked = recorded.reduce((sum, entry) => sum + entry.values.worked, opening);
    values.dayForfaitRemaining = target - values.dayForfaitCycleWorked;
    if (waivedDays && opening <= target) {
      const covered = Math.min(waivedDays, Math.max(0, -values.dayForfaitRemaining));
      const premiumDays = Math.min(5, covered) * 0.15 + Math.max(0, covered - 5) * 0.25;
      values.dayForfaitWaivedWorked = covered;
      values.dayForfaitWaiverPremium = covered === 0 || dayValue != null ? Math.round((dayValue || 0) * premiumDays * 100) / 100 : null;
      values.dayForfaitWaiverGross = covered === 0 || dayValue != null ? Math.round((dayValue || 0) * (covered + premiumDays) * 100) / 100 : null;
    }
  }
  return { values, days };
}

function calculateAnnual(period, weekData, to, asOf, movements = []) {
  if (!period || period.initialized > to || period.initialized > asOf) return {};
  const through = [to, asOf, period.end].sort()[0];
  let realised = minutes(period.opening);
  let paidWeekly = minutes(period.openingWeeklyPaid || 0);
  let thresholdIncomplete = false;
  const planned = weekData.reduce((sum, { days }) => sum + days.filter(({ date }) =>
    date >= period.initialized && date <= period.end && (period.includeSunday || civil(date).weekday !== 7))
    .reduce((total, day) => total + day.planned, 0), minutes(period.opening));
  for (const week of weekData) {
    const eligible = week.days.filter(({ date }) => date >= period.initialized && date <= through &&
      (period.includeSunday || civil(date).weekday !== 7));
    if (!eligible.length) continue;
    if (!week.hourlyRegime || week.missingContractStart || eligible.some(({ contractual, validationPending }) => !contractual || validationPending)) {
      return { annualTarget: minutes(period.target), annualPlanned: planned };
    }
    const actual = eligible.reduce((total, { worked, credited }) => total + worked + credited, 0);
    realised += actual;
    if (period.weeklyLimit && (week.annualBoundary || period.initialized > week.from)) thresholdIncomplete = true;
    else if (period.weeklyLimit && (week.to <= through || through === period.end)) paidWeekly += Math.max(0, actual - minutes(period.weeklyLimit));
  }
  const target = minutes(period.target);
  const closingSettled = movements.filter(({ date }) => date >= period.initialized && date <= to && date <= asOf)
    .reduce((sum, { date, values }) => sum + (values.entries || [values]).filter(({ annualClosing, annualCycleStart }) =>
      annualClosing && (annualCycleStart ? annualCycleStart === period.from : date <= period.end))
      .reduce((total, { hours }) => total + minutes(hours), 0), 0);
  return { annualTarget: target, annualWorked: realised, annualPlanned: planned, annualWeeklyPaid: thresholdIncomplete ? null : paidWeekly,
    annualRemaining: target - realised, annualClosingSettled: closingSettled,
    annualClosingExtra: !thresholdIncomplete && through >= period.end ? Math.max(0, realised - target - paidWeekly - closingSettled) : null };
}

module.exports = { validateLedgerInput, defaultAbsenceTypes, effectiveContract, annualPeriod, annualCyclesForReport,
  ledgerStart, ledgerEnd, applyHourLedger, calculateAnnual, contractDayPortion, planningContractTarget,
  restCounters, calculateRestLedger, automaticRestEntries, holidayRestEntries, forfaitRestTypes, calculateDayForfait, contractualSchedule,
  isGuaranteedHolidayDate, canUseLegacyContract, seasonalHolidaySeniority, seasonalHolidayLimit };
