export const hrSteps = [
  ["clockRules", "Pointeuse", "Comment souhaitez-vous calculer les heures à partir des pointages ?",
    "Le restaurant souhaite-t-il appliquer ses propres règles de calcul aux heures pointées ?"],
  ["overtime", "Heures supplémentaires et majorations", "Voulez-vous calculer les heures supplémentaires, les heures complémentaires et les majorations dans le Rapport RH ?",
    "Le restaurant souhaite-t-il calculer ses heures supplémentaires, complémentaires et majorées dans Gusto ?"],
  ["hoursRules", "Compteur d’heures", "Voulez-vous suivre le solde d’heures de chaque salarié d’une semaine à l’autre ?",
    "Le restaurant suit-il les heures à récupérer ou à compenser ?"],
  ["leaveRules", "Congés payés", "Voulez-vous que Gusto calcule les jours de congés acquis, pris et encore disponibles ?",
    "Le restaurant souhaite-t-il suivre les congés acquis et pris dans Gusto ?"],
  ["absenceRules", "Absences", "Voulez-vous indiquer qui indemnise les absences et combien de repas restent dus par motif ?",
    "Le restaurant souhaite-t-il préciser qui indemnise les absences et quels repas restent dus ?"],
  ["rules", "Repas", "Votre restaurant prend-il en charge les repas du personnel ?",
    "Le restaurant prévoit-il des repas, des indemnités, des titres-restaurant ou une prime panier ?"],
];

export const hrFamilies = Object.fromEntries(hrSteps.map(([kind, title]) => [kind, title]));

export function isDisabledHrRule(kind, values) {
  if (!values) return false;
  if (kind === "clockRules" || kind === "overtime") return values.enabled === false;
  if (kind === "hoursRules") return values.start === null;
  if (kind === "leaveRules") return values.startMonth === null;
  if (kind === "rules") return values.mode === null;
  return kind === "absenceRules" && values.categories && Object.keys(values.categories).length === 0;
}

export function hrProgress({ active, planned, missingKinds } = { active: {}, planned: {}, missingKinds: [] }) {
  const configured = hrSteps.filter(([kind]) => active[kind]);
  const scheduled = hrSteps.filter(([kind]) => !active[kind] && planned[kind]);
  const remaining = hrSteps.filter(([kind]) => missingKinds.includes(kind));
  const applied = configured.filter(([kind]) => !isDisabledHrRule(kind, active[kind].values));
  const disabled = configured.filter(([kind]) => isDisabledHrRule(kind, active[kind].values));
  return { configured, scheduled, applied, disabled, upcoming: hrSteps.filter(([kind]) => planned[kind]), remaining,
    total: configured.length + scheduled.length };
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

const fieldActions = {
  activation: "Choisir comment utiliser cette règle",
  nightStart: "Heure de début de nuit à renseigner",
  nightEnd: "Heure de fin de nuit à renseigner",
  categories: "Renseigner les motifs d’absence ou confirmer un tableau vide",
  reviewCategories: "Confirmer les motifs d’absence renseignés",
};

export function hrAnswerActions(kind, family, status) {
  if (!status || !["unconfigured", "to_confirm"].includes(status.status)) return [];
  const answers = family?.answers || {};
  const visible = questionsFor(kind, answers);
  const values = Object.fromEntries(Object.entries(answers).filter(([, answer]) => answer.status === "confirmed")
    .map(([key, answer]) => [key, answer.value]));
  const hints = hrDependencyHints(kind, values);
  const missing = status.missingFields || (family?.mode === "on"
    ? visible.filter(({ key }) => answers[key]?.status !== "confirmed").map(({ key }) => key) : ["activation"]);
  const actions = new Map(missing.filter((key) => key === "activation" || visible.some((question) => question.key === key))
    .map((key) => [key, fieldActions[key] || `${visible.find((question) => question.key === key)?.label || hrFieldLabels[key]} à renseigner`]));
  for (const [key, message] of Object.entries(hints)) {
    if (visible.some((question) => question.key === key) && !actions.has(key)) actions.set(key, message);
  }
  return [...actions].map(([key, message]) => ({ key, message }));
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
  payers: { employer: "Employeur", thirdParty: "Organisme tiers", unpaid: "Absence non indemnisée" },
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
  ["Santé et accidents", ["sick_leave", "work_accident", "commuting_accident"]],
  ["Famille et formation", ["maternity_leave", "paternity_leave", "parental_leave", "adoption_leave", "family_event", "child_sick_leave", "training", "apprenticeship"]],
  ["Autres motifs", ["authorized_absence", "unauthorized_absence", "reported", "unspecified", "other"]],
];

export const hrSections = {
  clockRules: [
    { title: "Calcul à partir des pointages", keys: ["enabled"] },
    { title: "Pause à retirer du service", keys: ["pause"] },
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

export const hrGuidedQuestions = {
  earlyIn: "Si le salarié arrive avant l’heure prévue, quelle heure retenir ?",
  lateIn: "Si le salarié arrive en retard, quelle heure retenir ?",
  earlyOut: "Si le salarié part avant la fin prévue, quelle heure retenir ?",
  lateOut: "Si le salarié part après la fin prévue, quelle heure retenir ?",
  roundMinutes: "Voulez-vous arrondir les heures d’entrée et de sortie pointées ?",
  pause: "Quelle pause faut-il retirer du temps retenu ?",
  source: "Quelles heures souhaitez-vous utiliser pour calculer les heures supplémentaires et les majorations ?",
  ordinary: "Au-delà de combien d’heures par semaine commencent les heures supplémentaires d’un temps plein ?",
  firstEnd: "Jusqu’à quel total hebdomadaire appliquer la 1re tranche ?",
  secondEnd: "Jusqu’à quel total hebdomadaire appliquer la 2e tranche ?",
  firstRate: "De combien majorer les heures de la 1re tranche (%) ?",
  secondRate: "De combien majorer les heures de la 2e tranche (%) ?",
  lastRate: "Quel pourcentage de majoration appliquer après la 2e tranche ?",
  complementBand: "Quelle part des heures du contrat couvre la 1re tranche du temps partiel (%) ?",
  complementFirstRate: "De combien majorer les premières heures au-delà du temps partiel (%) ?",
  complementLastRate: "De combien majorer les heures complémentaires suivantes (%) ?",
  workdays: "Sur combien de jours de la semaine répartir les heures du contrat ?",
  planningAttribution: "Comment répartir un service qui finit après minuit ?",
  paidLeaveDays: "Sur combien de jours répartir le contrat pour convertir un jour de congé en heures ?",
  creditedAbsences: "Quelles absences comptent pour atteindre le seuil de majoration ?",
  structuralMonthly: "Voulez-vous afficher une moyenne mensuelle pour les heures supplémentaires prévues au contrat ?",
  nightRate: "Quel pourcentage ajouter pour une heure de nuit ?",
  nightStart: "À quelle heure commence la plage de nuit ?",
  nightEnd: "À quelle heure se termine la plage de nuit ?",
  plannedNightGross: "Si l’heure de la pause est inconnue, faut-il compter toute la plage de nuit ?",
  sundayRate: "Quel pourcentage ajouter pour une heure travaillée le dimanche ?",
  holidayRate: "Quel pourcentage ajouter pour une heure travaillée un jour férié ?",
  countHolidays: "Voulez-vous afficher les heures des jours fériés même sans taux ?",
  start: "Quel lundi commence le suivi du compteur ?",
  enhanced: "La majoration d’une heure de dépassement doit-elle aussi augmenter le compteur ?",
  startMonth: "À partir de quel mois Gusto doit-il calculer les nouveaux droits ?",
  referenceMonth: "Quel mois commence une nouvelle période de congés chaque année ?",
  unit: "Une semaine de congé se compte-t-elle sur 5 ou 6 jours ?",
  excludeHolidays: "Voulez-vous exclure les jours fériés nationaux du décompte ?",
  preserveCarry: "Voulez-vous reporter les jours encore disponibles des périodes plus anciennes ?",
  assimilated: "Pendant quelles absences le salarié continue-t-il à gagner des jours de congé ?",
  categories: "Qui indemnise chaque absence et combien de repas restent dus ?",
  reviewCategories: "Les motifs, payeurs et repas saisis sont-ils prêts pour l’aperçu ?",
  mode: "Comment prenez-vous en charge les repas du personnel ?",
  basis: "Qu’est-ce qui donne droit à un repas ?",
};

export function recordedRuleVersions(active, scheduled = []) {
  return [
    ...(active ? [{ ...active, label: active.date === "-" ? "En vigueur" : `En vigueur depuis le ${formatHrDate(active.date)}` }] : []),
    ...scheduled.map((version) => ({ ...version, label: `Programmé le ${formatHrDate(version.date)}` })),
  ];
}

export const hrOriginLabels = { reference: "Référence légale ou HCR", gusto: "Standard Gusto", custom: "Choix du restaurant" };

export function hrModelFields(kind, model) {
  const { reference = {}, gusto = {} } = model?.families[kind] || {};
  return Object.fromEntries(Object.entries({ ...reference, ...gusto }).map(([key, value]) =>
    [key, { origin: Object.hasOwn(reference, key) ? "reference" : "gusto", value }]));
}

export function hrPreparedAnswers(kind, family, model) {
  if (["off", "unknown"].includes(family.mode)) return {};
  const answers = family.answers || {};
  const visible = new Set(questionsFor(kind, answers).map(({ key }) => key));
  return Object.fromEntries(Object.entries(hrModelFields(kind, model)).filter(([key]) =>
    visible.has(key) && !Object.hasOwn(answers, key)).map(([key, { value }]) => [key, { status: "confirmed", value, origin: "model" }]));
}

export function hrFamilyReview(kind, family, status, model) {
  const prepared = hrPreparedAnswers(kind, family, model);
  const modelFields = hrModelFields(kind, model);
  const actions = hrAnswerActions(kind, family, status).filter(({ key }) =>
    !Object.hasOwn(prepared, key) && !(kind === "clockRules" && !family.mode && key === "activation" && Object.keys(prepared).length));
  const counts = { confirmed: 0, custom: 0 };
  if (family.mode !== "off") {
    for (const { key } of questionsFor(kind, family.answers || {})) {
      const answer = family.answers?.[key];
      if (answer?.status === "confirmed") counts[answer.origin === "model" ? "confirmed" : "custom"]++;
    }
  }
  return {
    prepared, counts,
    actions: actions.map((action) => family.answers?.[action.key]?.status === "to_confirm" && modelFields[action.key]
      ? { ...action, message: `${hrFieldLabels[action.key]} · proposition différée à confirmer` } : action),
  };
}

export function hrDraftStepReady(overview, kind, editing = false) {
  const status = overview?.statuses?.[kind]?.status;
  return Boolean(!editing && (overview?.active[kind] || overview?.planned[kind]) ||
    status === "confirmed" || status === "not_applicable");
}

export function hrResumeStep(overview) {
  const unfinished = hrSteps.flatMap(([kind], index) => hrDraftStepReady(overview, kind) ? [] : [index]);
  return unfinished.find((index) => index >= overview.step) ?? unfinished[0] ?? hrSteps.length;
}

export function hrSetupScreen(overview) {
  if (!overview.model || !overview.missingKinds.length) return null;
  if (overview.setup?.path === "simplified" && !overview.setup.convention) return "convention";
  if (overview.setup?.path === "simplified" && overview.setup.convention === "other") return "other";
  if (!overview.setup && !overview.revision && overview.missingKinds.length === hrSteps.length) return "paths";
  return null;
}

export function hrProposedEffectMinimum(overview, kind) {
  const end = [overview.migration?.lastImport?.to, kind === "leaveRules" && overview.migration?.importedLeaveThrough]
    .filter(Boolean).sort().at(-1);
  if (!end || end < overview.minimumDate) return overview.minimumDate;
  const following = new Date(`${end}T12:00:00Z`);
  following.setUTCDate(following.getUTCDate() + 1);
  return following.toISOString().slice(0, 10);
}

export function prefillFamily(kind, saved, prefill) {
  if (!saved || !prefill) return saved || prefill;
  const mode = saved.mode ?? prefill.mode;
  if (mode !== "on" || prefill.mode !== "on") return { ...saved, mode };
  const inherited = { ...prefill.answers };
  const changed = (key) => Object.hasOwn(saved.answers, key) && saved.answers[key].value !== inherited[key]?.value;
  if (kind === "rules") {
    if (changed("mode")) {
      delete inherited.basis;
      delete inherited.amount;
    }
    if (!inherited.basis || changed("basis")) {
      delete inherited.quantity;
      delete inherited.criteria;
    }
  }
  if (kind === "absenceRules" && Object.hasOwn(saved.answers, "categories")) delete inherited.reviewCategories;
  return { mode, answers: { ...inherited, ...saved.answers } };
}

const option = (value, label) => ({ value, label });
const binary = (accept, decline) => [option(true, accept), option(false, decline)];
const optionsFrom = (choices) => Object.entries(choices).map(([value, label]) => option(value, label));
const source = optionsFrom(hrOptions.clockSource);
const rate = "optionalRate";
const q = (key, input) => ({ key, input });

const questions = {
  clockRules: [
    q("earlyIn", source),
    q("lateIn", source),
    q("earlyOut", source),
    q("lateOut", source),
    q("roundMinutes", [0, 5, 10, 15, 30]
      .map((value) => option(value, value === 0 ? "Aucun arrondi" : `${value} minutes`))),
    q("pause", optionsFrom(hrOptions.pause)),
  ],
  overtime: [
    q("source", optionsFrom(hrOptions.source)),
    q("ordinary", "number"),
    q("firstEnd", "number"),
    q("firstRate", "number"),
    q("secondEnd", "number"),
    q("secondRate", "number"),
    q("lastRate", "number"),
    q("complementBand", "number"),
    q("complementFirstRate", "number"),
    q("complementLastRate", "number"),
    q("workdays", [5, 6, 7].map((value) => option(value, `${value} jours`))),
    q("weekdays", "weekdays"),
    q("paidLeaveDays", [option(null, hrOptions.planningLeaveDays),
      option(5, "5 jours"), option(6, "6 jours")]),
    q("creditedAbsences", "absenceList"),
    q("planningAttribution", [option(null, hrOptions.splitAtMidnight), option("shiftStart", hrOptions.planningAttribution)]),
    q("nightRate", rate),
    q("nightStart", "time"),
    q("nightEnd", "time"),
    q("plannedNightGross", binary("Compter toute la plage de nuit", "Laisser la durée à vérifier si la pause empêche le calcul")),
    q("sundayRate", rate),
    q("holidayRate", rate),
    q("countHolidays", binary("Afficher la durée même sans taux", "Afficher seulement si un taux est saisi")),
    q("structuralMonthly", binary("Afficher la moyenne mensuelle", "Garder le calcul par semaine")),
  ],
  hoursRules: [
    q("start", "date"),
    q("enhanced", binary("Ajouter le supplément au compteur", "Garder la durée seule")),
  ],
  leaveRules: [
    q("startMonth", "month"),
    q("referenceMonth", Array.from({ length: 12 }, (_, index) =>
      option(index + 1, new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, index, 1)))))),
    q("unit", optionsFrom(hrOptions.unit)),
    q("weekdays", "weekdays"),
    q("excludeHolidays", binary("Exclure les jours fériés du décompte", "Déduire aussi les jours fériés couverts par le congé")),
    q("preserveCarry", binary("Reporter les jours qui restent", "Arrêter ce report au renouvellement")),
    q("assimilated", "absenceList"),
  ],
  absenceRules: [
    q("categories", "absenceRules"),
    q("reviewCategories", [option(true, "Confirmer les motifs renseignés")]),
  ],
  rules: [
    q("mode", optionsFrom(hrOptions.mode)),
    q("basis", optionsFrom(hrOptions.basis)),
    q("quantity", "number"),
    q("criteria", "criteria"),
    q("amount", "mealAmount"),
  ],
};

export function questionsFor(kind, answers) {
  const value = (key) => answers[key]?.value;
  const mode = value("mode");
  const basis = value("basis");
  return questions[kind].filter(({ key }) => {
    if (kind === "overtime") {
      if (key === "planningAttribution") return value("source") === "planning";
      if (["nightStart", "nightEnd", "plannedNightGross"].includes(key)) return Number.isFinite(value("nightRate"));
    }
    if (kind !== "rules" || key === "mode") return true;
    if (key === "basis") return mode && mode !== "basket";
    if (key === "quantity") return mode !== "basket" && ["days", "monthly"].includes(basis);
    if (key === "criteria") return mode !== "basket" && basis === "criteria";
    return Boolean(mode);
  }).map((question) => {
    const { key } = question;
    const label = key === "amount" ? mealAmountLabel(mode) : key === "quantity" ? mealQuantityLabel(basis)
      : key === "weekdays" ? hrWeekdayLabels[kind] : hrFieldLabels[key];
    return { ...question, label, input: kind === "rules" && mode === "basket" && key === "amount" ? "number" : question.input };
  });
}
