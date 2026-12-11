const { DateTime } = require("luxon");
const { packageWorkbook, renderColumnsXml, renderRowXml, columnNumberToLetters, escapeXml } = require("./render-time-clock-export-workbook.service");
const { forfaitRestTypes } = require("../employees/personnel-report-ledgers.service");

const ZONE = "Europe/Paris";
const DATE_FORMAT = 3;
const DECIMAL_FORMAT = 4;
const TIME_FORMAT = 5;
const MAX_DETAIL_ROWS = 40_000;
const LIMIT = "Les cellules vides indiquent une donnée indisponible ou non applicable. Les heures retenues par semaine couvrent les dates du rapport. Les majorations hebdomadaires utilisent la semaine entière et sont reportées à la date où elles sont acquises.";

function numberCell(value, style) {
  return Number.isFinite(value) ? { type: "Number", value, style } : null;
}

function dateCell(date) {
  if (!date) return null;
  const milliseconds = Date.parse(`${date}T00:00:00Z`);
  return numberCell(milliseconds / 86_400_000 + 25569, DATE_FORMAT);
}

function timeCell(value) {
  if (!value) return null;
  const date = DateTime.fromJSDate(new Date(value), { zone: ZONE });
  return numberCell((date.hour * 60 + date.minute + date.second / 60) / 1440, TIME_FORMAT);
}

function cell(value, type) {
  switch (type) {
    case "date": return dateCell(value);
    case "minutes": return value == null ? null : numberCell(value / 60, DECIMAL_FORMAT);
    case "hours": case "number": return numberCell(value);
    default: return value ?? null;
  }
}

function renderSheet(sheet) {
  const columns = sheet.widths.map((width, index) => ({ index: index + 1, width }));
  const pane = sheet.freeze
    ? `<pane ySplit="${sheet.freeze}" topLeftCell="A${sheet.freeze + 1}" activePane="bottomLeft" state="frozen"/>` : "";
  const merges = sheet.merges?.length ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((range) => `<mergeCell ref="${escapeXml(range)}"/>`).join("")}</mergeCells>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>
${renderColumnsXml(columns)}
<sheetData>${sheet.rows.map(({ cells, style }, index) => renderRowXml(cells, index + 1, style, style === 1 ? 38 : null)).join("")}</sheetData>
${sheet.filter ? `<autoFilter ref="${sheet.filter}"/>` : ""}${merges}
</worksheet>`;
}

const title = (...cells) => ({ cells, style: 2 });
const header = (cells) => ({ cells, style: 1 });
const line = (cells) => ({ cells, style: 0 });
const descriptor = (key, label, type = "text") => ({ key, label, type });
const periodName = (report) => `${report.from.slice(5).split("-").reverse().join("-")} - ${report.to.slice(5).split("-").reverse().join("-")}`;
const dateInRange = (date, report) => report.from <= date && date <= report.to;

function premiumLabel(report, { key, label }) {
  const rule = report.exportRules?.length === 1 ? report.exportRules[0] : null;
  if (!rule) return label;
  const rate = Number(key.match(/\d+$/)?.[0]);
  if (key === `night${rate}`) return rule.planningAttribution
    ? `Heures de Nuit (${rate.toFixed(1)}%) (de ${rule.nightStart}h à ${rule.nightEnd}h)`
    : `Heures de nuit ${rate}% (${rule.nightStart}–${rule.nightEnd})`;
  if (key === `sunday${rate}`) return `Heures du dimanche ${rate}% (de 00:00h à 24:00h)`;
  if (key.startsWith("holidays")) return rule.holidayRate == null ? "Heures Jour Férié (h)" : label;
  if (key.startsWith("complement") && rule.complementFirstRate !== rule.complementLastRate) {
    const sign = rate === rule.complementFirstRate ? "<" : ">";
    const portion = rule.complementBand === 10 ? "1/10" : `${rule.complementBand}%`;
    return `Dont Heures Comp. ${rate}% (${sign} ${portion} vol. hebdo)`;
  }
  const bands = [rule.firstRate, rule.secondRate, rule.lastRate];
  if (Number.isFinite(rate) && new Set(bands).size === bands.length) {
    const index = bands.indexOf(rate);
    const boundaries = [rule.ordinary, rule.firstEnd, rule.secondEnd];
    const qualifier = index === 2 ? `au-delà de ${boundaries[2]}h` : `de ${boundaries[index]}h à ${boundaries[index + 1]}h`;
    if (key.startsWith("extra")) return `Dont Heures Supp. Exceptionnelles ${rate}% (${qualifier})`;
    if (key.startsWith("structural")) return `Dont Heures Supp. Structurelles ${rate}% (${qualifier})`;
  }
  return label;
}

function mealCostLabel(report) {
  if (report.mealAmounts?.length !== 1) return "Montant Repas Pris (€)";
  const [amount] = report.mealAmounts;
  return `Montant Repas Pris (${amount.toFixed(Number.isInteger(amount) ? 1 : 2)}€/repas)`;
}

function premiumGroup(report) {
  return report.groups.find(({ id }) => id === "premium").columns.map((column) =>
    ({ ...column, label: premiumLabel(report, column) }));
}

function specialPremiumKey(column) {
  return /^(holidays|night|sunday)/.test(column.key);
}

function buildSummary(report) {
  const groups = new Map(report.groups.map((group) => [group.id, group]));
  const byKey = new Map([...report.hoursColumns, ...report.groups.flatMap(({ columns }) => columns)].map((col) => [col.key, col]));
  const premiumColumns = premiumGroup(report);
  function order(columns, first) {
    return [...columns].sort((a, b) => first.findIndex((key) => a.key.startsWith(key)) -
      first.findIndex((key) => b.key.startsWith(key)));
  }
  const sections = [
    { label: "Salariés", columns: [descriptor("lastname", "Nom"), descriptor("firstname", "Prénom"),
      descriptor("weeklyHours", "Volume Horaire Hebdomadaire (h)*", "hours")] },
    { ...groups.get("contract"), columns: groups.get("contract").columns.map((column) =>
      column.key === "post" ? { ...column, label: "Intitulé Poste" } : column) },
    groups.get("salary"),
    { ...groups.get("time"), label: "Heures travaillées et dépassements", columns: [descriptor("referenceDays", "Jours Travaillés (j)", "number"),
      descriptor("referenceWorked", "Heures travaillées retenues (h)", "minutes"), descriptor("referencePause", "Total pause (h)", "minutes"),
      ...["planned", "gross", "clockBreak", "worked", "paidBreak", "paid"].map((key) => byKey.get(key)),
      ...(byKey.has("counterStart") ? [byKey.get("counterStart")] : []),
      ...report.weeks.map(({ key, label }) => ({ ...byKey.get(key), label: byKey.has("counterStart")
        ? `${label} (Variation compteur)` : `${label} (Heures supp./compl.)` })),
      ...["counterEnd", "counterChanges", "recoveryBalance"].map((key) => byKey.get(key)).filter(Boolean),
      { ...byKey.get("normalHours"), label: "Dépassement hors tranches majorées (h)" }, descriptor("exceptional", "Heures Supp/Comp Exceptionnelles (h)", "minutes")] },
    { label: "Heures retenues par semaine (h)", columns: report.weeks.map((week) => ({
      ...descriptor(week.key, `${week.label} (${formatPeriodDates(week.periodFrom, week.periodTo)})`, "minutes"),
      weekWork: true,
    })) },
    { label: "Détail Heures Sup/Comp Majorées Période", columns: order(premiumColumns.filter((col) => !specialPremiumKey(col)), ["extra", "complement", "structural"]) },
    ...(premiumColumns.some(specialPremiumKey) ? [{ label: "Heures Majorées", columns: order(premiumColumns.filter(specialPremiumKey), ["holidays", "night", "sunday"]) }] : []),
    { ...groups.get("compensation"), columns: [byKey.get("bonus"), descriptor("bonusLabel", "Description des Primes"),
      byKey.get("advance"), descriptor("advanceLabel", "Description des Avances"), descriptor("mealCost", mealCostLabel(report), "number"),
      byKey.get("benefits"), byKey.get("mealsDue"), byKey.get("compensation"), { ...byKey.get("transport"), label: "Coût Transport Employeur (€)" },
      ...["mealsProposed", "mealTickets", "basket"].map((key) => byKey.get(key)).filter(Boolean)] },
    { ...groups.get("absence"), columns: [...groups.get("absence").columns, ...report.absenceDetailColumns
      .filter(({ key }) => !groups.get("absence").columns.some((col) => col.key === key))] },
    ...(groups.has("rest") ? [groups.get("rest")] : []),
    ...(groups.has("dayForfait") ? [groups.get("dayForfait")] : []),
    ...(groups.has("extra") ? [groups.get("extra")] : []),
    ...(groups.has("annual") ? [groups.get("annual")] : []),
    ...(groups.has("skello") ? [groups.get("skello")] : []),
  ];
  const columns = sections.flatMap(({ columns }) => columns);
  const groupNames = [];
  const merges = [];
  let start = 1;
  for (const section of sections) {
    groupNames[start - 1] = section.label;
    const end = start + section.columns.length - 1;
    if (start < end) merges.push(`${columnNumberToLetters(start)}2:${columnNumberToLetters(end)}2`);
    start = end + 1;
  }
  const rows = [title("Rapport RH", report.restaurant, "Du", dateCell(report.from), "Au", dateCell(report.to)),
    header(groupNames), header(columns.map(({ label }) => label))];
  for (const row of report.rows) {
    rows.push(line(columns.map(({ key, type, weekWork }) => {
      if (!weekWork) return cell(row.values[key] ?? row.employee[key], type);
      const hours = row.weeklyHours?.[key];
      return cell(hours?.workInPeriodIncomplete ? null : hours?.workedInPeriod, type);
    })));
  }
  rows.push(line([]), line([LIMIT]));
  return { name: periodName(report), rows, merges, freeze: 3, widths: columns.map(({ label }) => Math.min(36, Math.max(15, label.length + 2))) };
}

const FICHE_DATE = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: ZONE });
const PERIOD_DATE = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeZone: "UTC" });

function formatPeriodDates(from, to) {
  const start = PERIOD_DATE.format(new Date(from));
  return from === to ? start : `${start}–${PERIOD_DATE.format(new Date(to))}`;
}

function absenceSummary(entries) {
  const groups = [];
  const previousByType = new Map();
  for (const absence of entries) {
    if (absence.type === "weekly_rest") continue;
    const previous = previousByType.get(absence.type);
    const nextDate = previous && DateTime.fromISO(previous.endDate, { zone: ZONE }).plus({ days: 1 }).toISODate();
    const mergeable = previous?.unit === absence.unit &&
      (absence.unit === "full" || (absence.type === "sick_leave" && absence.unit === "custom"));
    if (mergeable && nextDate === absence.startDate) {
      previous.endDate = absence.endDate;
      previous.days += absence.days ?? 1;
      if (absence.payrollMinutes != null) previous.payrollMinutes = (previous.payrollMinutes ?? 0) + absence.payrollMinutes;
    } else {
      const entry = { ...absence, days: absence.days ?? (absence.type === "sick_leave" && absence.unit === "custom" ? 1 : null) };
      groups.push(entry);
      previousByType.set(absence.type, entry);
    }
  }
  return groups;
}

function appendEmployeeSheet(sheet, report, item, items, premiums, specialHeaders, proposals) {
  const { employee, values, weeklyHours } = item;
  const detailColumns = ["Date", "Poste", "Matricule de paie", "Type de contrat", "Volume horaire (h)", "Établissement",
    "Début", "Fin", "Pause (h)", "Retard (h)", "Note", "Heures Travaillées de la période (h)", "Jours Travaillés (j)",
    "Absences indemnisées par l’employeur (h)", "Absences indemnisées par un tiers (h)", "Absences non indemnisées (h)",
    "Avenants (Type)", "Avenants (Heures en +)"];
  const compensation = ["Primes (€)", "Description des Primes", "Avances (€)", "Description des Avances",
    mealCostLabel(report), "Repas Dûs", "Avantages Nature", "Indemnités Compensatrices", "Coût Transport Employeur (€)",
    ...(proposals ? ["Repas proposés"] : [])];
  const imported = report.groups.find(({ id }) => id === "skello");
  const segments = [["Détail Planning", detailColumns.slice(0, 11)], ["Heures Planning Période", detailColumns.slice(11)],
    ["Total Heures Sup/Comp Majorées Période", premiums.map(({ label }) => label)],
    ["Autres Heures Majorées ou Compensées", specialHeaders], ["Éléments de Rémunération", compensation],
    ...(imported ? [[imported.label, imported.columns.map(({ label }) => label)]] : [])];
  sheet.rows.push(line([]), title(`${employee.firstname} ${employee.lastname}`.trim()));
  const group = [];
  let offset = 1;
  for (const [label, columns] of segments) {
    if (!columns.length) continue;
    group[offset - 1] = label;
    if (columns.length > 1) sheet.merges.push(`${columnNumberToLetters(offset)}${sheet.rows.length + 1}:${columnNumberToLetters(offset + columns.length - 1)}${sheet.rows.length + 1}`);
    offset += columns.length;
  }
  const columns = segments.flatMap(([, part]) => part);
  sheet.widths = columns.map((label) => Math.max(15, Math.min(38, label.length + 2)));
  sheet.rows.push(header(group), header(columns));
  const period = formatPeriodDates(report.from, report.to);
  sheet.rows.push(title(`Total Période (${period})`, null, null, null, null, null, null, null, cell(values.referencePause, "minutes"),
    cell(values.late, "minutes"), null, cell(values.referenceWorked, "minutes"), numberCell(values.referenceDays),
    null, null, null, null, null, ...premiums.map(({ key }) => cell(values[key], "minutes")),
    ...["holidays", "night", "sunday"].map((key) => cell(values[key], "minutes")),
    numberCell(values.bonus), values.bonusLabel, numberCell(values.advance), values.advanceLabel, numberCell(values.mealCost),
    numberCell(values.mealsDue), numberCell(values.benefits), numberCell(values.compensation), numberCell(values.transport),
    ...(proposals ? [numberCell(values.mealsProposed)] : []),
    ...(imported?.columns.map(({ key, type }) => cell(values[key], type)) || [])));
  for (const week of report.weeks) {
    const hours = weeklyHours[week.key];
    const weekItems = items.filter(({ date }) => date >= week.from && date <= week.to);
    if (!weekItems.length && !hours?.workedInPeriod && !hours?.workInPeriodIncomplete && !hours?.exceptional) continue;
    const dates = formatPeriodDates(week.periodFrom, week.periodTo);
    const weekRow = [`Semaine ${week.label.slice(1)} · Heures retenues (${dates})`, values.post, values.payrollCode,
      values.contractType, numberCell(values.weeklyHours)];
    weekRow[11] = cell(hours?.workInPeriodIncomplete ? null : hours?.workedInPeriod, "minutes");
    if (hours?.periodBands) {
      premiums.forEach(({ key }, index) => {
        weekRow[detailColumns.length + index] = cell(hours.periodBands[key] ?? 0, "minutes");
      });
    }
    sheet.rows.push(title(...weekRow));
    for (const { date, cells } of weekItems) {
      sheet.rows.push(line([
        FICHE_DATE.format(new Date(`${date}T12:00:00Z`)), cells[10], cells[2], cells[3], cells[4], cells[11],
        ...cells.slice(12, 24), ...premiums.map(() => null), cells[24], cells[25], cells[26],
        null, null, null, null, cells[27], cells[29], cells[28],
        ...(proposals ? [null, null, cells[30]] : []),
      ]));
    }
  }
  if (item.declaredDays?.length) {
    sheet.rows.push(line([]), title("Déclarations du forfait en jours"),
      header(["Date", "Travaillé (j)", "Absence (j)", "Repos (j)", "Qualification du repos", "Observation sur la charge de travail",
        "Repos quotidien déclaré (h)", "Suivi de la charge"]));
    for (const { date, values: { worked, absent, rest, restType, workloadNote, restHours, workloadAlert } } of item.declaredDays) {
      sheet.rows.push(line([dateCell(date), numberCell(worked), numberCell(absent), numberCell(rest), forfaitRestTypes[restType], workloadNote,
        numberCell(restHours), workloadAlert ? "Charge à examiner" : null]));
    }
  }
  if (item.extraEngagements?.length) {
    sheet.rows.push(line([]), title("Vacations"), header(["Référence", "Début", "Fin", "Taux contractuel (€)",
      "Brut total déclaré (€)", "Indemnité de congés HCR (€)", "Heures retenues (h)", "Heures supplémentaires (h)",
      "Nuit (h)", "Dimanche (h)", "Jours fériés (h)", "1er Mai (h)", "Majoration heures supplémentaires (€)",
      "Majoration nuit (€)", "Majoration dimanche (€)", "Majoration jours fériés (€)", "Indemnité 1er Mai (€)"]));
    for (const vacation of item.extraEngagements) {
      const { reference, date, end, hourlyRate, gross, leaveIndemnity } = vacation;
      sheet.rows.push(line([reference, dateCell(date), dateCell(end), numberCell(hourlyRate), numberCell(gross), numberCell(leaveIndemnity),
        ...["worked", "overtime", "night", "sunday", "holiday", "mayDay"].map((key) => numberCell(vacation[key] == null ? null : vacation[key] / 60)),
        ...["overtimeAmount", "nightAmount", "sundayAmount", "holidayAmount", "mayDayIndemnity"].map((key) => numberCell(vacation[key]))]));
    }
  }
  if (item.contractRates?.length) {
    const dated = item.contractRates.some((record) => Object.hasOwn(record, "weeklyHours"));
    sheet.rows.push(line([]), title(dated ? "Contrats et avenants de la période" : "Taux horaires contractuels"),
      header(["Du", "Au", "Taux horaire brut contractuel (€)", ...(dated
        ? ["Contrat", "Volume hebdomadaire (h)", "Volume mensualisé (h)", "Salaire mensuel brut (€)", "Poste"] : [])]));
    for (const { from, to, hourlyRate, contractType, weeklyHours, monthlyHours, grossSalary, post } of item.contractRates) {
      sheet.rows.push(line([dateCell(from), dateCell(to), numberCell(hourlyRate),
        ...(dated ? [contractType, numberCell(weeklyHours), numberCell(monthlyHours), numberCell(grossSalary), post] : [])]));
    }
  }
}

function buildDetails(report) {
  const premiums = premiumGroup(report);
  const specialHeaders = [["holidays", "Heures Jour Férié (h)"], ["night", "Heures de Nuit (h)"], ["sunday", "Heures du dimanche (h)"]]
    .map(([key, fallback]) => premiums.find((column) => column.key.startsWith(key) && !column.unavailable)?.label || fallback);
  const detailHeaders = ["Prénom", "Nom", "Matricule de paie", "Type de contrat", "Temps contractuel", "Heures / jours", "Établissement principal",
    "N° semaine", "Date", "Travail / Absence", "Nom du poste / type d’absence", "Shift / absence effectué à",
    "Début", "Fin", "Pause (h)", "Retard (h)", "Note", "Heures Travaillées (h)", "Jours Travaillés (j)",
    "Absences indemnisées par l’employeur (h)", "Absences indemnisées par un tiers (h)", "Absences non indemnisées (h)",
    "Avenant (Type)", "Avenant (h en+/-)", ...specialHeaders, mealCostLabel(report), "Avantages Nature", "Repas Dûs"];
  const hasSkello = report.rows.some((row) => row.days?.some((day) => day.sourceServices?.length) ||
    row.absences?.some((absence) => absence.note === "Absence historique (Skello)"));
  const proposals = report.groups.some(({ columns }) => columns.some(({ key }) => key === "mealsProposed"));
  if (proposals) detailHeaders.push("Repas proposés");
  detailHeaders.push("Source du service");
  if (hasSkello) detailHeaders.push("Heures travaillées Skello (h)", "Heures rémunérées Skello (h)", "Pause rémunérée Skello (h)");
  const rows = [header(detailHeaders)];
  const employeeSheet = { name: "Fiche employés", rows: [title("Fiche employés", report.restaurant)], widths: [25], merges: [], freeze: 1 };
  const hasHistoricalLate = report.rows.some((item) => item.tardiness?.some(({ source }) => source === "skello"));
  const absenceHeaders = ["Nom", "Prénom", "Matricule de paie", "Type absence", "Date de début", "Date de fin", "Nb heures", "Nb jours"];
  if (hasHistoricalLate) absenceHeaders.push("Source du retard");
  if (hasSkello) absenceHeaders.push("Source de l’absence");
  const absenceRows = [header(absenceHeaders)];
  const hours = (value) => cell(value, "minutes");
  const week = (date) => numberCell(DateTime.fromISO(date, { zone: ZONE }).weekNumber);

  for (const item of report.rows) {
    const { employee, values } = item;
    const items = [];
    const lateByShift = new Map((item.tardiness || []).map((record) => [record.shiftId, record]));
    const displayedLate = new Set();
    const collect = ({ date, type, subject, start, end, pause, note, worked, workedDay, late, payer, absenceMinutes, amendment, change, premium, meal, volume, source, origin, contractType }) => {
      items.push({ date, start, cells: [employee.firstname, employee.lastname, values.payrollCode,
        contractType === undefined ? values.contractType : contractType, numberCell(contractType === null ? null : volume ?? values.weeklyHours ?? values.monthlyHours),
        volume || values.weeklyHours ? "h / semaine" : values.monthlyHours ? "h / mois" : null,
        item.establishment || report.restaurant, week(date), dateCell(date), type, subject, report.restaurant,
        timeCell(start), timeCell(end), hours(pause), hours(late), note, hours(worked), numberCell(workedDay),
        ...["employer", "thirdParty", "unpaid"].map((value) => payer === value ? hours(absenceMinutes) : null),
        amendment, numberCell(change), hours(premium?.holidays), hours(premium?.night), hours(premium?.sunday),
        numberCell(meal?.cost), numberCell(meal?.taken), numberCell(meal?.basis === "monthly" ? meal?.protectedMeals : meal?.due),
        ...(proposals ? [numberCell(meal?.proposed)] : []),
        origin || (source ? "Historique Skello" : null), ...(hasSkello ? [hours(source?.worked), hours(source?.paid), hours(source?.paidBreak)] : [])] });
    };
    const mealsByDate = new Map((item.mealDays || []).filter((meal) => meal.due || meal.taken != null || meal.proposed != null)
      .map((meal) => [meal.date, meal]));
    for (const day of item.days || []) {
      const worked = [...(day.effective ?? day.shifts.filter((shift) => !shift.absenceValidated).map((shift) => ({ id: shift.id,
        timings: { startAt: shift.start, endAt: shift.end, breakMinutes: shift.breakMinutes, workedMinutes: shift.plannedMinutes } })))];
      for (const service of day.sourceServices || []) {
        if (!worked.some(({ id }) => id === service.id)) worked.push({ id: service.id, timings: { startAt: service.start,
          endAt: service.end, breakMinutes: service.breakMinutes, workedMinutes: service.worked ?? service.paid ?? service.plannedMinutes } });
      }
      worked.forEach(({ id, timings, note }, index) => {
        const session = day.sessions.find((entry) => entry.id === id);
        const shift = day.shifts.find((entry) => entry.id === (session?.shiftId || id));
        const source = day.sourceServices?.find((item) => item.id === id);
        const origin = source ? "Historique Skello" : day.payroll.some((entry) => entry.id === id && entry.validated)
          ? "Pointage validé" : "Planning";
        const record = lateByShift.get(shift?.id || id);
        const lateness = record?.date === day.date && !displayedLate.has(record.shiftId) ? record : null;
        if (lateness) displayedLate.add(lateness.shiftId);
        const details = [note?.text || shift?.note?.text, source && "Service historique (Skello)", lateness?.source === "skello" && "Retard historique (Skello)"]
          .filter(Boolean).join(" · ");
        collect({ date: day.date, type: "Travail", subject: source?.position || shift?.position || employee.post,
          start: timings.startAt, end: timings.endAt, pause: timings.breakMinutes, late: lateness?.minutes,
          note: details, worked: timings.workedMinutes, workedDay: 1 / worked.length,
          premium: day.premium?.shiftPremiums?.[id],
          meal: index === worked.length - 1 ? mealsByDate.get(day.date) : null, volume: day.volume, contractType: day.contractType, source, origin });
      });
      if (worked.length) mealsByDate.delete(day.date);
    }
    for (const absence of item.absences || []) {
      const meal = mealsByDate.get(absence.startDate);
      collect({ date: absence.startDate, type: "Absence", subject: absence.label, start: absence.start,
        end: absence.end, note: absence.note, payer: absence.payer, absenceMinutes: absence.payrollMinutes, meal,
        source: absence.note === "Absence historique (Skello)" ? {} : null });
      if (meal) mealsByDate.delete(absence.startDate);
    }
    for (const absence of absenceSummary(item.absences || [])) {
      absenceRows.push(line([employee.lastname, employee.firstname, values.payrollCode, absence.label,
        dateCell(absence.startDate), dateCell(absence.endDate), hours(absence.payrollMinutes ?? absence.minutes), numberCell(absence.days),
        ...(hasHistoricalLate ? [null] : []), ...(hasSkello ? [absence.note === "Absence historique (Skello)" ? "Historique Skello" : null] : [])]));
    }
    for (const { date, minutes, source } of lateByShift.values()) {
      if (!minutes || !dateInRange(date, report)) continue;
      absenceRows.push(line([employee.lastname, employee.firstname, values.payrollCode, "Retard",
        dateCell(date), dateCell(date), hours(minutes), numberCell(1),
        ...(hasHistoricalLate ? [source === "skello" ? "Historique Skello" : "Pointage validé"] : [])]));
    }
    for (const meal of mealsByDate.values()) collect({ date: meal.date, type: "Repas", meal });
    for (const version of item.amendments || []) collect({ date: version.date, type: "Avenant",
      amendment: version.label || "Modification du volume horaire", change: version.delta, volume: version.weeklyHours });
    items.sort((first, second) => first.date.localeCompare(second.date) || +new Date(first.start) - +new Date(second.start));
    if (rows.length + items.length + (item.notes?.length || 0) > MAX_DETAIL_ROWS) {
      const error = new Error("Report details exceed the export limit");
      error.reportLimit = true;
      throw error;
    }
    appendEmployeeSheet(employeeSheet, report, item, items,
      premiums.filter(({ key }) => /^(extra|complement)\d+$/.test(key)).sort((a, b) => Number(a.key.startsWith("complement")) - Number(b.key.startsWith("complement"))),
      specialHeaders, proposals);
    rows.push(...items.map(({ cells }) => line(cells)));
    for (const { date, message, level } of item.notes || []) {
      const row = [employee.firstname, employee.lastname, values.payrollCode];
      row[8] = date ? dateCell(date) : null;
      row[9] = level === "info" ? "Information" : "À vérifier";
      row[16] = message;
      rows.push(line(row));
    }
  }
  const widths = detailHeaders.map((label) => Math.min(38, Math.max(15, label.length + 2)));
  if (hasHistoricalLate) {
    widths[detailHeaders.indexOf("Note")] = 28;
    employeeSheet.widths[10] = 28;
  }
  return [
    employeeSheet,
    { name: "Détails", rows, widths, freeze: 1, filter: `A1:${columnNumberToLetters(detailHeaders.length)}${rows.length}` },
    { name: "Absences Employés", rows: absenceRows, widths: [25, 23, 19, 28, 17, 17, 13, 13, ...(hasHistoricalLate ? [22] : []), ...(hasSkello ? [22] : [])],
      freeze: 1, filter: `A1:${columnNumberToLetters(absenceHeaders.length)}${absenceRows.length}` },
  ];
}

function buildLeaveBalance(report) {
  const columns = ["Nom", "Prénom", "Matricule de paie", "N-1 : Congés payés acquis", "N-1 : Congés payés posés",
    "N-1 : Solde de congés payés", "N : Congés payés acquis", "N : Congés payés posés", "N : Solde des congés payés", "Congés disponibles", "Congés futurs planifiés", "Source du solde"];
  const statuses = { automatic: "Calcul automatique", needsOpening: "Solde d’ouverture requis", missingContract: "Date de début du contrat à renseigner", unknownDuration: "Durée d’absence à compléter", skello: "Historique Skello" };
  return {
    name: "Solde Congés",
    widths: columns.map((label) => Math.max(17, label.length + 2)),
    freeze: 1,
    rows: [header(columns), ...report.rows.map(({ employee, values, leaveBalance, leaveStatus }) => line([
      employee.lastname, employee.firstname, values.payrollCode,
      ...["previousAcquired", "previousUsed", "previousBalance", "currentAcquired", "currentUsed", "currentBalance", "leaveAvailable", "scheduled"]
        .map((key) => numberCell(leaveBalance?.[key])), statuses[leaveStatus] || (leaveBalance ? "Saisie datée" : "Compteur indisponible"),
    ])), line([]), line(["Soldes saisis dans la fiche salarié si le compteur automatique est désactivé."])],
  };
}

function buildPersonnelReportWorkbook(report) {
  const sheets = [buildSummary(report), ...buildDetails(report), buildLeaveBalance(report)];
  return packageWorkbook(sheets, renderSheet);
}

module.exports = { buildPersonnelReportWorkbook };
