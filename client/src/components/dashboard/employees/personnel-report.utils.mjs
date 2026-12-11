import { parisPlanningDateKey } from "./planning-grid.utils.mjs";

const dayMs = 86_400_000;
const dateKey = (value) => value.toISOString().slice(0, 10);
const day = (value) => new Date(`${value}T00:00:00Z`);
const durationFormatter = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });
const dateFormatter = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "UTC" });
const monthFormatter = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
const shortDateFormatter = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", timeZone: "UTC" });

export function reportMonth(value = parisPlanningDateKey(new Date()), offset = 0) {
  const date = day(value);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + offset;
  return { from: dateKey(new Date(Date.UTC(year, month, 1))), to: dateKey(new Date(Date.UTC(year, month + 1, 0))) };
}

export function isReportPeriod(from, to) {
  if (![from, to].every((value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value))) return false;
  if (![from, to].every((value) => Number.isFinite(+day(value)) && dateKey(day(value)) === value)) return false;
  const delta = +day(to) - +day(from);
  return delta >= 0 && delta < 92 * dayMs;
}

export function moveReportPeriod({ from, to }, direction) {
  const month = reportMonth(from);
  if (month.from === from && month.to === to) return reportMonth(from, direction);
  const offset = (+day(to) - +day(from) + dayMs) * direction;
  return { from: dateKey(new Date(+day(from) + offset)), to: dateKey(new Date(+day(to) + offset)) };
}

export function reportPeriodLabel({ from, to }) {
  const month = reportMonth(from);
  if (month.from === from && month.to === to) return monthFormatter.format(day(from));
  return `${dateFormatter.format(day(from))} – ${dateFormatter.format(day(to))}`;
}

export function visibleReportColumns(group, expanded) {
  return expanded ? group.columns : [group.summary];
}

export function formatReportWeek({ from, to }) {
  return `${shortDateFormatter.format(day(from))} – ${shortDateFormatter.format(day(to))}`;
}

const weekSliceDate = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" });

export function formatReportWeekSlice(from, to) {
  const end = weekSliceDate.format(day(to)).replace(/^1 /, "1er ");
  if (from === to) return `Le ${end}`;
  const start = weekSliceDate.format(day(from)).replace(/^1 /, "1er ");
  if (from.slice(0, 7) === to.slice(0, 7)) return `Du ${start.split(" ")[0]} au ${end}`;
  return `Du ${start} au ${end}`;
}

export function leaveCycleRanges(date, month) {
  if (!date || !Number.isInteger(month) || month < 1 || month > 12) return null;
  const [year, selected] = date.split("-").map(Number);
  const start = selected >= month ? year : year - 1;
  const cycle = (year) => ({ from: dateKey(new Date(Date.UTC(year, month - 1, 1))), to: dateKey(new Date(Date.UTC(year + 1, month - 1, 0))) });
  return { previous: cycle(start - 1), current: cycle(start) };
}

export function annualCycleEnd(date) {
  if (!date) return null;
  const start = day(date);
  if (!Number.isFinite(+start)) return null;
  const year = start.getUTCFullYear() + 1;
  const month = start.getUTCMonth();
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return dateKey(new Date(Date.UTC(year, month, Math.min(last, start.getUTCDate()) - 1)));
}

export function counterMovementImpact(operation, amount) {
  const value = Number(amount);
  if (amount === "" || amount == null || !Number.isFinite(value)) return null;
  if (operation === "reset") return { reset: true, counter: value, recovery: 0 };
  if (operation === "adjust") return { counter: value, recovery: 0 };
  if (value <= 0) return null;
  if (operation === "consumeRecovery") return { counter: 0, recovery: -value };
  return { counter: -value, recovery: operation === "recover" ? value : 0 };
}

export function formatReportValue(value, type) {
  if (value == null || value === "") return "—";
  if (type === "decimalHours") return durationFormatter.format(value / 60);
  if (type === "minutes") {
    const minutes = Math.round(Math.abs(value));
    return `${value < 0 ? "−" : ""}${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
  }
  if (type === "date") return dateFormatter.format(day(value));
  if (type === "hours") return `${durationFormatter.format(value)} h`;
  if (type === "number") return durationFormatter.format(value);
  return value;
}

const overtimeSources = { planning: "Planning", validated: "Pointages validés", hybrid: "Planning et pointages validés" };

export function weeklyReportPresentation(hours, status) {
  const source = hours?.breakdown?.source || status?.source;
  const breakdown = hours?.breakdown;
  const usedForBands = breakdown && !breakdown.needsReview ? breakdown.worked + breakdown.credited : null;
  return {
    bandsSource: overtimeSources[source],
    trackingSource: source === "validated" ? "Pointages validés" : "Planning",
    usedForBands,
    different: hours?.retainedWeek != null && usedForBands != null && hours.retainedWeek !== usedForBands,
    reason: status?.overlap ? "Horaires rémunérés qui se chevauchent"
      : status?.needsValidation ? "Pointages manquants ou à valider"
        : breakdown?.needsReview ? "Volume du temps partiel à vérifier"
          : source && status?.missingContractVolume ? "Volume hebdomadaire du contrat à renseigner"
            : source && status?.missingContractStart ? "Date de début du contrat à renseigner"
              : source && status?.monthlyContractVolume ? "Le volume est déclaré au mois. Le calcul hebdomadaire est indisponible." : null,
  };
}
export const reportGroupLabels = {
  contract: "Contrat", salary: "Rémunération de référence", time: "Planning et heures retenues",
  premium: "Heures supplémentaires et majorations", absence: "Absences et retards",
  compensation: "Primes, avances, repas et transport", leave: "Soldes de congés",
  annual: "Suivi annuel des heures", skello: "Données du rapport Skello importé",
};

const reportLabels = {
  payrollCode: "Matricule de paie", contractType: "Type de contrat", post: "Poste",
  contractStart: "Début du contrat", contractEnd: "Fin du contrat", archiveNote: "Note sur le contrat",
  monthlyHours: "Volume contractuel mensualisé (h)", grossSalary: "Salaire mensuel brut (€)",
  planned: "Heures prévues après pause", draft: "Dont planning non publié", plannedBreak: "Pauses planifiées (h)",
  referencePause: "Pauses des services retenus (h)", gross: "Heures pointées avant pause", clockBreak: "Pauses pointées",
  worked: "Heures pointées après pause", paidBreak: "Pauses déduites", paid: "Heures retenues pour la paie",
  delta: "Écart entre heures retenues et prévues", workedDays: "Jours avec pointage",
  normalHours: "Dépassement hors tranches majorées (h)",
  structural: "Heures supplémentaires prévues au contrat (total)",
  premiums: "Total des heures supplémentaires et complémentaires (h)",
  counterStart: "Solde d’heures au début", counterEnd: "Solde d’heures à la fin",
  counterChanges: "Effet des mouvements manuels (h)", recoveryBalance: "Repos compensateur restant (h)",
  absenceCount: "Nombre d’absences", absenceDays: "Durée en jours calendaires", absenceMinutes: "Durée des absences à horaires (h)",
  late: "Retard constaté", bonus: "Primes à ajouter (€)", advance: "Avances à déduire (€)",
  mealsDue: "Repas dus (nombre)", mealsProposed: "Repas proposés (nombre)", benefits: "Repas pris sur place (nombre)", compensation: "Repas à indemniser (nombre)",
  transport: "Transport (€)", mealTickets: "Titres-restaurant (nombre)", basket: "Prime panier mensuelle (€)",
  previousAcquired: "Période précédente (N−1) · Jours acquis", previousUsed: "Période précédente (N−1) · Jours pris",
  previousBalance: "Période précédente (N−1) · Jours restants", currentAcquired: "Période en cours (N) · Jours acquis",
  currentUsed: "Période en cours (N) · Jours pris", currentBalance: "Période en cours (N) · Jours restants",
  scheduled: "Congés futurs approuvés (j)", leaveAvailable: "Jours disponibles après congés futurs",
  annualTarget: "Objectif du cycle (h)", annualPlanned: "Prévu sur le cycle (h)", annualWorked: "Heures retenues à ce jour",
  annualRemaining: "Reste à réaliser (h)", annualWeeklyPaid: "Heures au-delà du seuil hebdomadaire",
  annualClosingExtra: "Dépassement à traiter à la clôture (h)",
};
const premiumLabels = { extra: "Heures supplémentaires au-delà du contrat", structural: "Heures supplémentaires prévues au contrat",
  complement: "Heures complémentaires", night: "Heures de nuit", sunday: "Heures du dimanche", holidays: "Heures des jours fériés" };
const reportHints = {
  contractStart: "Date de début renseignée sur la fiche du salarié dans ce restaurant.",
  normalHours: "Part du dépassement écartée des tranches par le traitement des absences. Exemple : 32 h travaillées et 8 h d’arrêt à horaires peuvent donner 1 h hors tranches pour un contrat de 39 h.",
  premiums: "Total des heures structurelles, exceptionnelles et complémentaires. La nuit, le dimanche et les jours fériés ont leurs propres colonnes.",
  leaveAvailable: "Somme des soldes des deux périodes, après déduction des congés futurs approuvés jusqu’à la fin du rapport.",
  mealsProposed: "Quantités proposées qui restent à confirmer avec les services.",
  benefits: "Repas confirmés dans la Pointeuse ou le Planning. La cellule permet aussi une correction de la journée, y compris zéro.",
  compensation: "Nombre de repas à indemniser pour la paie.",
};

export function reportColumnPresentation(column, group) {
  const { key } = column;
  const premium = group === "premium" && /^(extra|structural|complement|night|sunday|holidays)(\d*)$/.exec(key);
  const premiumLabel = premium && premiumLabels[premium[1]];
  const label = premiumLabel ? `${premiumLabel}${premium[2] ? ` · ${premium[2]} %${column.unavailable ? " (indicatif)" : ""}` : ""} (h)`
    : reportLabels[key] || column.label;
  if (column.week) return { ...column, label, weekLabel: "Heures retenues dans la période",
    hint: "Le détail présente aussi les heures de la semaine entière et les données utilisées pour calculer les majorations." };
  if (key.startsWith("absence:")) return { ...column, label, hint: "Nombre d’événements pour ce motif. Leur durée figure dans le détail des absences." };
  return { ...column, label, hint: reportHints[key] || column.hint };
}
