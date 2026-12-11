export const hrFamilies = {
  clockRules: "Pointeuse",
  overtime: "Heures supplémentaires et majorations",
  hoursRules: "Compteur d’heures",
  leaveRules: "Congés payés",
  absenceRules: "Absences",
  rules: "Repas",
};

export function isDisabledHrRule(kind, values) {
  if (!values) return false;
  if (kind === "clockRules" || kind === "overtime") return values.enabled === false;
  if (kind === "hoursRules") return values.start === null;
  if (kind === "leaveRules") return values.startMonth === null;
  if (kind === "rules") return values.mode === null;
  return kind === "absenceRules" && values.categories && Object.keys(values.categories).length === 0;
}

export function hrDependencyHints(kind, values) {
  const hints = {};
  const filled = (value) => value != null && value !== "";
  if (kind === "overtime") {
    if (filled(values.ordinary) && (Number(values.ordinary) < 1 || Number(values.ordinary) > 168)) {
      hints.ordinary = "Saisissez un seuil de temps plein entre 1 et 168 h par semaine.";
    }
    for (const [key, previous, label] of [["firstEnd", "ordinary", "le seuil du temps plein"], ["secondEnd", "firstEnd", "la première tranche"]]) {
      if (!filled(values[key])) continue;
      if (Number(values[key]) > 168) hints[key] = "Saisissez une fin de tranche de 168 h par semaine au maximum.";
      else if (filled(values[previous]) && Number(values[key]) < Number(values[previous]) + 1 / 60) {
        hints[key] = key === "firstEnd" ? `La première tranche doit se terminer au moins une minute après ${label}.`
          : `La deuxième tranche doit se terminer au moins une minute après ${label}.`;
      }
    }
    for (const key of ["firstRate", "secondRate", "lastRate", "complementFirstRate", "complementLastRate", "nightRate", "sundayRate", "holidayRate"]) {
      if (filled(values[key]) && (!Number.isInteger(Number(values[key])) || Number(values[key]) < 0 || Number(values[key]) > 500)) {
        hints[key] = "Saisissez un taux entier entre 0 % et 500 %.";
      }
    }
    if (filled(values.complementBand) && Number(values.complementBand) > 100) hints.complementBand = "Saisissez une part du contrat entre 0 % et 100 %.";
    if (filled(values.nightRate) && values.nightStart && values.nightStart === values.nightEnd) hints.nightEnd = "Choisissez une heure de fin différente du début.";
    if (filled(values.nightRate) && !values.nightStart) hints.nightStart = "Renseignez l’heure de début de nuit.";
    if (filled(values.nightRate) && !values.nightEnd) hints.nightEnd = "Renseignez l’heure de fin de nuit.";
  }
  const requiredDays = kind === "overtime" ? Number(values.workdays)
    : kind === "leaveRules" && values.unit ? values.unit === "businessDays" ? 6 : 5 : 0;
  if (requiredDays && Array.isArray(values.weekdays) && values.weekdays.length !== requiredDays) {
    hints.weekdays = `Sélectionnez ${requiredDays} jours. Vous en avez choisi ${values.weekdays.length}.`;
  }
  if (kind === "hoursRules" && values.start && new Date(`${values.start}T12:00:00Z`).getUTCDay() !== 1) {
    hints.start = "Choisissez un lundi pour commencer le suivi.";
  }
  if (kind === "rules") {
    if (values.basis === "criteria" && values.criteria) {
      const problem = values.criteria.findIndex(({ start, end, minimum, maximum }) =>
        Boolean(start) !== Boolean(end) || (start && start === end) || (!start && !filled(minimum) && !filled(maximum)) ||
        (filled(minimum) && filled(maximum) && Number(minimum) >= Number(maximum)));
      if (!values.criteria.length) hints.criteria = "Ajoutez au moins une condition qui donne droit à un repas.";
      if (problem >= 0) hints.criteria = `Condition ${problem + 1} : indiquez une plage avec deux horaires différents ou une durée. La durée minimale doit précéder la durée maximale.`;
    }
    if (filled(values.quantity) && (!Number.isInteger(Number(values.quantity)) || Number(values.quantity) > 310)) {
      hints.quantity = "Saisissez un nombre entier de repas, de 0 à 310.";
    }
    if (values.mode === "basket" && values.amount === null) hints.amount = "Renseignez le montant mensuel de la prime panier.";
    if (filled(values.amount) && Math.abs(Number(values.amount) * 100 - Math.round(Number(values.amount) * 100)) > 0.00001) {
      hints.amount = "Saisissez le montant en euros avec deux décimales au maximum.";
    }
  }
  return hints;
}

export function formatHrDate(value) {
  if (!value || value === "-") return "—";
  const [year, month, day] = value.split("-");
  return day ? `${day}/${month}/${year}` : `${month}/${year}`;
}

export function formatHrMinutes(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? `${hours} h${rest ? ` ${String(rest).padStart(2, "0")}` : ""}` : `${rest} min`;
}
export const hrFieldLabels = {
  enabled: "Activer le calcul",
  earlyIn: "Heure retenue si le salarié arrive en avance",
  lateIn: "Heure retenue si le salarié arrive en retard",
  earlyOut: "Heure retenue si le salarié part avant la fin prévue",
  lateOut: "Heure retenue si le salarié part après la fin prévue",
  roundMinutes: "Arrondi de l’entrée et de la sortie pointées",
  pause: "Pause à déduire",
  source: "Heures utilisées pour les majorations",
  planningAttribution: "Jour auquel rattacher un service qui passe minuit",
  workdays: "Nombre de jours pour répartir les heures du contrat",
  ordinary: "Seuil hebdomadaire du temps plein (h)",
  firstEnd: "Fin de la 1re tranche · total hebdomadaire (h)",
  secondEnd: "Fin de la 2e tranche · total hebdomadaire (h)",
  firstRate: "Majoration de la 1re tranche (%)",
  secondRate: "Majoration de la 2e tranche (%)",
  lastRate: "Majoration au-delà de la 2e tranche (%)",
  complementBand: "Taille de la 1re tranche complémentaire (% du contrat)",
  complementFirstRate: "Majoration de la 1re tranche complémentaire (%)",
  complementLastRate: "Majoration des heures complémentaires suivantes (%)",
  paidLeaveDays: "Conversion d’un jour de congé en heures",
  creditedAbsences: "Absences qui comptent pour déclencher les majorations",
  nightRate: "Majoration de nuit (%)",
  nightStart: "Début de la plage de nuit",
  nightEnd: "Fin de la plage de nuit",
  plannedNightGross: "Compter toute la plage de nuit si l’heure de la pause est inconnue",
  sundayRate: "Majoration du dimanche (%)",
  holidayRate: "Majoration des jours fériés (%)",
  countHolidays: "Suivre les heures fériées sans taux",
  structuralMonthly: "Mensualiser les heures supplémentaires prévues au contrat",
  start: "Premier lundi de l’historique du compteur",
  enhanced: "Ajouter la majoration des heures de dépassement au compteur",
  startMonth: "Premier mois où Gusto calcule les jours de congé gagnés",
  referenceMonth: "Mois de renouvellement de la période de congés",
  unit: "Unité de suivi des congés",
  excludeHolidays: "Exclure les jours fériés nationaux du décompte",
  preserveCarry: "Reporter les jours qui restent des périodes plus anciennes",
  assimilated: "Absences pendant lesquelles le salarié gagne des congés",
  categories: "Payeur et repas maintenus par motif",
  reviewCategories: "Confirmer le tableau des absences",
  mode: "Mode de prise en charge des repas",
  basis: "Calcul du nombre de repas dus",
  criteria: "Conditions qui donnent droit à un repas",
};
export const hrWeekdayLabels = {
  overtime: "Jours de référence du contrat et des absences",
  leaveRules: "Jours à déduire quand un congé les couvre",
};
export const hrOptions = {
  clockSource: { planned: "Heure prévue au planning", clocked: "Heure pointée" },
  pause: { clocked: "Pause pointée seulement", plannedFallback: "Pause prévue si aucune pause pointée", plannedMinimum: "Au moins la pause prévue" },
  source: { planning: "Les heures prévues au planning", validated: "Les heures issues des pointages validés", hybrid: "Le planning et la Pointeuse" },
  unit: { businessDays: "Jours ouvrables · 6 jours par semaine", workdays: "Jours ouvrés · 5 jours par semaine" },
  mode: { combined: "Repas pris sur place et indemnités", indemnities: "Indemnités de repas uniquement", tickets: "Titres-restaurant", basket: "Prime panier mensuelle" },
  basis: { days: "Par jour travaillé", service: "Selon les plages de repas du service", monthly: "Forfait mensuel", criteria: "Selon des conditions d’horaire ou de durée" },
  payers: { employer: "Employeur", thirdParty: "Organisme tiers", unpaid: "Absence non indemnisée", neutral: "Absence neutre" },
  planningAttribution: "Tout rattacher au jour de début",
  splitAtMidnight: "Répartir avant et après minuit",
  planningLeaveDays: "Jours de référence du planning",
};
export const mealCriterionLabels = {
  start: "Début de la plage croisée par un service", end: "Fin de cette plage",
  minimum: "Durée totale travaillée dans la journée, strictement supérieure à (min)", maximum: "Durée totale travaillée dans la journée, strictement inférieure à (min)",
};
export const mealQuantityLabel = (basis) => basis === "monthly" ? "Nombre de repas dus pour un mois complet" : "Nombre de repas dus par jour travaillé";
export const mealAmountLabel = (mode) => mode === "basket" ? "Montant mensuel de la prime panier (€)" :
  mode === "combined" ? "Valeur d’un repas pris sur place (€)" : "Valeur de référence d’un repas pris sur place (€) · facultatif";

export function mealAmountHelp(mode) {
  if (mode === "basket") return "Indiquez le montant pour un mois entier couvert par le contrat.";
  if (mode === "combined") return "Gusto multiplie cette valeur par les repas pris sur place. Vide laisse le montant à définir. 0 affiche 0 €.";
  return "Donne une valeur au détail Excel des repas pris sur place lorsqu’ils sont déjà renseignés. Le nombre de titres ou de repas à indemniser reste le même.";
}

export const hrAbsenceGroups = [
  ["Congés et repos", ["paid_leave", "unpaid_leave", "public_holiday", "compensatory_rest", "rtt", "weekly_rest"]],
  ["Santé et accidents", ["sick_leave", "work_accident", "commuting_accident", "medical_examination"]],
  ["Famille et formation", ["maternity_leave", "paternity_leave", "parental_leave", "adoption_leave", "family_event",
    "birth_leave", "marriage_leave", "bereavement_leave", "parental_presence_leave", "caregiver_leave", "child_sick_leave", "training", "apprenticeship"]],
  ["Autres motifs", ["authorized_absence", "unauthorized_absence", "reported", "unspecified", "other"]],
];

export const hrSections = {
  clockRules: [
    { title: "Calcul à partir des pointages", keys: ["enabled"] },
    { title: "Traitement des pauses", keys: ["pause", "paidBreaks"] },
    { title: "Entrées et sorties différentes du planning", keys: ["earlyIn", "lateIn", "earlyOut", "lateOut"], disclosure: true },
    { title: "Arrondi des heures pointées", keys: ["roundMinutes"], disclosure: true },
  ],
  overtime: [
    { title: "Quelles heures utiliser ?", keys: ["enabled", "source"] },
    { title: "Salariés à temps plein", keys: ["ordinary", "firstEnd", "firstRate", "secondEnd", "secondRate", "lastRate", "structuralMonthly"], disclosure: true },
    { title: "Salariés à temps partiel", keys: ["complementBand", "complementFirstRate", "complementLastRate"], disclosure: true },
    { title: "Répartition du contrat, congés et absences", keys: ["workdays", "weekdays", "paidLeaveDays", "creditedAbsences", "planningAttribution"], disclosure: true },
    { title: "Nuit, dimanche et jours fériés", keys: ["nightRate", "nightStart", "nightEnd", "plannedNightGross", "sundayRate", "holidayRate", "countHolidays"], disclosure: true },
  ],
  hoursRules: [
    { title: "Démarrer le suivi du solde", keys: ["start"] },
    { title: "Que faire des heures majorées ?", keys: ["enhanced"] },
  ],
  leaveRules: [
    { title: "Comment compter les jours de congé ?", keys: ["unit", "weekdays"] },
    { title: "Quand commencent et se renouvellent les droits ?", keys: ["startMonth", "referenceMonth"] },
    { title: "Jours fériés et report des jours restants", keys: ["excludeHolidays", "preserveCarry"], disclosure: true },
    { title: "Congés gagnés pendant les absences", keys: ["assimilated"], disclosure: true },
  ],
  absenceRules: [{ title: "Règles par motif d’absence", keys: ["categories", "reviewCategories"] }],
  rules: [
    { title: "Comment le restaurant prend-il en charge les repas ?", keys: ["mode"] },
    { title: "Comment déterminer le nombre de repas dus ?", keys: ["basis", "quantity", "criteria"] },
    { title: "Montant à afficher dans le Rapport RH", keys: ["amount"] },
  ],
};

export function compatibleDate(kind, day) {
  const date = new Date(`${day}T12:00:00Z`);
  if (["overtime", "hoursRules"].includes(kind)) date.setUTCDate(date.getUTCDate() + (8 - date.getUTCDay()) % 7);
  if (["rules", "leaveRules"].includes(kind) && date.getUTCDate() !== 1) date.setUTCMonth(date.getUTCMonth() + 1, 1);
  return date.toISOString().slice(0, 10);
}

