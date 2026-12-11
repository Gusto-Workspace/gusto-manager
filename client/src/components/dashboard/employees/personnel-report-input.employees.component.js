import useDialogBackdrop from "../_shared/use-dialog-backdrop";
import { useEffect, useId, useRef, useState } from "react";
import axios from "axios";
import { CheckCircle2, ChevronDown, Info, TriangleAlert, X } from "lucide-react";
import { parisPlanningDateKey } from "./planning-grid.utils.mjs";
import { annualCycleEnd, counterMovementImpact, formatReportValue, leaveCycleRanges } from "./personnel-report.utils.mjs";
import frenchPlanning from "../../../../public/locales/fr/planning.json";
import { hrExamples, hrOptionDetails, hrRuleHelp } from "./hr-rule-help.mjs";
import { formatHrDate, formatHrMinutes, hrAbsenceGroups, hrDependencyHints, hrFamilies, hrFieldLabels, hrOptions, hrSections, hrWeekdayLabels, mealAmountHelp, mealAmountLabel, mealCriterionLabels, mealQuantityLabel } from "./personnel-rule-fields.mjs";
import { getAuthConfig } from "../time-clock/time-clock.utils";

const control = "min-h-10 w-full min-w-0 rounded-lg border border-darkBlue/15 bg-white px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue/60";
const action = `${control} font-semibold hover:bg-lightGrey disabled:opacity-50`;
const closeButton = "grid size-10 shrink-0 place-items-center rounded-lg border border-darkBlue/20 bg-white hover:bg-lightGrey disabled:opacity-50";
const { mode: modeOptions, basis: basisOptions, clockSource: clockSources, payers: payerOptions } = hrOptions;
const criterionFields = Object.entries(mealCriterionLabels).map(([key, label]) =>
  [key, label, ["start", "end"].includes(key) ? "time" : "number"]);
const clockDefaults = { enabled: false, earlyIn: "clocked", lateIn: "clocked", earlyOut: "clocked",
  lateOut: "clocked", roundMinutes: 0, pause: "plannedFallback" };
const restCounters = { rttDays: "RTT (jours)", rttHours: "RTT (heures)", nightHours: "Repos de nuit (heures)", nightDays: "Repos de nuit (jours)",
  holidayDays: "Jours fériés garantis (jours)" };
const restMovements = { opening: "Reprendre un solde", credit: "Créditer un droit", used: "Consommer ou compenser un droit", adjust: "Ajuster le solde" };
const forfaitRestTypes = { weekly: "Repos hebdomadaire", holiday: "Jour férié", rtt: "Repos du forfait", other: "Autre repos" };
const fieldsByKind = {
  clockRules: [["enabled", "Activer ces règles pour les prochains pointages", "checkbox"],
    ["earlyIn", "En cas d’arrivée en avance", clockSources], ["lateIn", "En cas d’arrivée en retard", clockSources],
    ["earlyOut", "En cas de départ en avance", clockSources], ["lateOut", "En cas de départ plus tard", clockSources],
    ["roundMinutes", "Arrondir les heures pointées", { 0: "Aucun arrondi", 5: "5 minutes", 10: "10 minutes", 15: "15 minutes", 30: "30 minutes" }],
    ["pause", "Pause à déduire", hrOptions.pause], ["paidBreaks", "Rémunérer les pauses", "checkbox"]],
  variables: [
    ["bonus", "Prime à ajouter ce mois (€)", "number"], ["bonusLabel", "Motif de la prime", "text"],
    ["advance", "Avance déjà versée à déduire (€)", "number"], ["advanceLabel", "Motif de l’avance", "text"],
  ],
  meals: [["taken", "Repas pris sur place (nombre)", "number"]],
  annual: [
    ["end", "Fin du cycle, si inférieure à douze mois", "date"],
    ["initialized", "Date de reprise du suivi dans Gusto", "date"], ["target", "Objectif d’heures du cycle", "number"],
    ["opening", "Heures réalisées avant le début du suivi (h)", "number"], ["weeklyLimit", "Seuil hebdomadaire des heures traitées en paie (h)", "number"],
    ["openingWeeklyPaid", "Dont heures déjà payées au seuil haut avant la reprise", "number"],
    ["includeSunday", "Inclure les heures du dimanche dans le suivi annuel", "checkbox"],
  ],
  hoursEntry: [
    ["operation", "Action", { adjust: "Ajouter ou retirer des heures", reset: "Fixer le solde", paid: "Retirer les heures déjà payées",
      recover: "Transférer vers le repos compensateur", consumeRecovery: "Déduire du repos compensateur" }],
    ["hours", "Heures à enregistrer", "number"], ["title", "Motif du mouvement", "text"],
    ["annualClosing", "Ce mouvement règle des heures supplémentaires de clôture du cycle annuel", "checkbox"],
  ],
  restEntry: [["counter", "Droit suivi", restCounters], ["operation", "Mouvement", restMovements],
    ["quantity", "Quantité dans l’unité du droit", "number"], ["title", "Motif du mouvement", "text"]],
  restRule: [["rttDays", "RTT acquis par mois complet (jours)", "number"], ["rttHours", "RTT acquis par mois complet (heures)", "number"],
    ["useRttAbsences", "Déduire les absences RTT approuvées du compteur en jours", "checkbox"],
    ["nightMode", "Acquisition du repos de nuit HCR", { hcrHourly: "1 % des heures validées, clôture trimestrielle",
      hcrAnnual: "2 jours par an, temps plein présent toute l’année" }],
    ["rttDueOn", "Échéance des RTT prévue par l’accord", "date"], ["nightDueOn", "Échéance du repos de nuit prévue par l’accord", "date"],
    ["partTimeWorkdays", "Jours habituellement travaillés par semaine selon le contrat à temps partiel", "number"],
    ["seasonalSeniorityMonths", "Mois d’ancienneté saisonnière absents de l’historique", "number"]],
  holidayRight: [["outcome", "Situation du jour férié", { worked: "Travaillé, droit à régulariser", rest: "Repos habituel, droit à régulariser",
    paidOff: "Chômé et payé", settled: "Compensation déjà accordée", cancelled: "Annuler la qualification" }],
    ["quantity", "Droit retenu en jours", "number"], ["settledOn", "Date de la compensation", "date"]],
  extraEngagement: [["reference", "Référence de la vacation", "text"], ["end", "Fin de la vacation", "date"],
    ["startTime", "Heure de début du service, si plusieurs vacations ce jour", "time"],
    ["hourlyRate", "Taux horaire contractuel (€)", "number"], ["gross", "Rémunération brute totale de la vacation (€)", "number"],
    ["mayDaySalary", "Salaire correspondant au travail du 1er Mai (€), primes comprises", "number"],
    ["hcr", "Appliquer l’indemnité de congés HCR (10 %)", "checkbox"]],
  dayForfait: [["end", "Fin de la période", "date"], ["target", "Nombre de jours prévu au forfait", "number"],
    ["initialized", "Début du suivi dans Gusto", "date"], ["opening", "Jours déjà travaillés avant le suivi", "number"],
    ["interviewOn", "Date de l’entretien de suivi réalisé", "date"], ["waivedDays", "Jours de repos auxquels le salarié renonce par accord HCR", "number"],
    ["waiverSignedOn", "Date de signature de l’accord individuel", "date"], ["dayValue", "Valeur brute d’une journée selon l’accord (€)", "number"]],
  dayEntry: [["worked", "Jours travaillés", "number"], ["absent", "Jours d’absence", "number"],
    ["rest", "Jours de repos", "number"], ["restType", "Qualification du repos", forfaitRestTypes],
    ["restHours", "Heures de repos avant la reprise du jour, si connues", "number"], ["workloadAlert", "Signaler une charge de travail à examiner", "checkbox"],
    ["workloadNote", "Observation sur la charge de travail, facultative", "text"]],
  hoursRules: [
    ["start", "Premier lundi de suivi du compteur", "date"], ["enhanced", "Ajouter les majorations au solde d’heures", "checkbox"],
  ],
  absenceRules: [],
  leave: [
    ["previousAcquired", "Période précédente (N−1) · Jours acquis", "number"], ["previousUsed", "Période précédente (N−1) · Jours pris", "number"],
    ["previousBalance", "Période précédente (N−1) · Jours restants", "number"], ["currentAcquired", "Période en cours (N) · Jours acquis", "number"],
    ["currentUsed", "Période en cours (N) · Jours pris", "number"], ["currentBalance", "Période en cours (N) · Jours restants", "number"],
    ["leaveAvailable", "Total disponible repris", "number"],
  ],
};
const titles = {
  variables: "Primes et avances", meals: "Repas pris sur place",
  ...hrFamilies,
  leave: "Reprendre les soldes de congés",
  hoursEntry: "Ajuster le compteur d’heures", annual: "Suivi annuel des heures (annualisation)",
  restEntry: "Saisir un droit individuel",
  restRule: "Acquisition des RTT et repos de nuit",
  holidayRight: "Qualifier un jour férié garanti",
  extraEngagement: "Renseigner une vacation d’Extra",
  dayForfait: "Enregistrer un forfait en jours", dayEntry: "Déclarer une journée ou demi-journée",
};
const payrollHelp = {
  hoursEntry: "Les mouvements datés mettent à jour le compteur individuel ou le solde de repos. La règle commune reste dans Règles RH du restaurant.",
  annual: "Utilisez ce suivi pour un salarié dont les heures se comptent sur un cycle annuel. Reprenez l’objectif et les dates figurant dans l’accord applicable.",
  restEntry: "Reprenez d’abord le solde du salarié dans l’unité du droit applicable. Saisissez ensuite les droits validés, consommés ou compensés. Le Rapport RH totalise les mouvements saisis.",
  restRule: "Activez la règle à la date d’éligibilité du salarié. Les RTT fixes s’acquièrent pour les mois complets selon l’accord. Le repos de nuit HCR s’applique aux salariés dont le statut de travailleur de nuit a été vérifié. Saisissez séparément le solde d’ouverture et les prises.",
  holidayRight: "Sélectionnez un jour garanti après vérification de l’ancienneté, du contrat et du calendrier. Le rapport déduit une compensation à la date où elle a été accordée. Le 1er Mai suit ses propres règles.",
  extraEngagement: "Renseignez le contrat de vacation et son brut total établi. Si plusieurs vacations commencent le même jour, indiquez pour chacune l’heure du service correspondant. En HCR, le rapport applique 10 % au brut déclaré une fois la vacation terminée.",
  dayForfait: "Indiquez les dates et le nombre de jours prévus par la convention individuelle, avec le prorata validé si nécessaire. Le plafond de référence est de 218 jours, journée de solidarité comprise. Les jours travaillés au-delà de ce plafond se déclarent aux dates travaillées.",
  dayEntry: "Reprenez la déclaration du salarié en journées ou demi-journées. Saisissez les jours travaillés, d’absence et de repos. Le total déclaré sur une date peut aller jusqu’à un jour.",
  leave: "Reprenez les soldes de congés existants, par exemple lors du passage à Gusto. Le solde saisi à la date choisie sert de point de départ au suivi.",
};
const hourMovements = { adjust: "Ajustement", reset: "Solde fixé", paid: "Heures payées",
  recover: "Repos compensateur crédité", consumeRecovery: "Repos compensateur déduit" };
const absenceNames = { ...frenchPlanning.absenceTypes, unspecified: "Non précisée", reported: "Absence de pointage validée" };
const monthOptions = Object.fromEntries(Array.from({ length: 12 }, (_, index) => [index + 1,
  new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, index, 1)))]));
const overtimeDefaults = {
  enabled: false, source: "hybrid", ordinary: 35, firstEnd: 39, secondEnd: 43, firstRate: 10, secondRate: 20, lastRate: 50,
  complementBand: 10, complementFirstRate: 10, complementLastRate: 25, workdays: 5,
  creditedAbsences: ["paid_leave", "apprenticeship"], nightStart: "22:00", nightEnd: "07:00", nightRate: null,
  sundayRate: null, holidayRate: null,
};
const leaveDefaults = {
  unit: "businessDays", referenceMonth: 6, excludeHolidays: true, preserveCarry: true,
  assimilated: ["paid_leave", "work_accident", "commuting_accident", "maternity_leave", "paternity_leave",
    "adoption_leave", "family_event", "training", "apprenticeship", "public_holiday", "compensatory_rest", "rtt"],
};
const overtimeFields = [
  ["source", "Heures à prendre en compte", hrOptions.source],
  ["planningAttribution", "Jour retenu si le service passe minuit", { shiftStart: hrOptions.planningAttribution }],
  ["workdays", "Jours de travail pris en compte par semaine", { 5: "5 jours", 6: "6 jours", 7: "7 jours" }],
  ["ordinary", "Seuil temps plein (h/semaine)", "number"], ["firstEnd", "Fin de la première tranche (h)", "number"],
  ["firstRate", "Majoration première tranche (%)", "number"], ["secondEnd", "Fin de la deuxième tranche (h)", "number"],
  ["secondRate", "Majoration deuxième tranche (%)", "number"], ["lastRate", "Majoration au-delà de la deuxième tranche (%)", "number"],
  ["complementBand", "Première tranche complémentaire (% du contrat)", "number"],
  ["complementFirstRate", "Majoration complémentaire de la première tranche (%)", "number"],
  ["complementLastRate", "Majoration au-delà de la tranche complémentaire (%)", "number"],
  ["nightStart", "Début de nuit", "time"], ["nightEnd", "Fin de nuit", "time"],
  ["nightRate", "Taux des heures de nuit (%)", "number"], ["sundayRate", "Taux des heures du dimanche (%)", "number"],
  ["holidayRate", "Taux des heures des jours fériés (%)", "number"],
  ["structuralMonthly", "Calculer une moyenne mensuelle des heures supplémentaires prévues au contrat", "checkbox"],
  ["plannedNightGross", "Compter toute la plage de nuit si la pause prévue n’a pas d’horaire", "checkbox"],
  ["countHolidays", "Afficher les heures fériées même sans taux renseigné", "checkbox"],
];
const leaveRuleFields = [
  ["startMonth", "Premier mois d’acquisition", "month"],
  ["referenceMonth", "Mois de début de la période annuelle", monthOptions],
  ["unit", "Jours décomptés par semaine", hrOptions.unit],
  ["excludeHolidays", "Exclure les jours fériés nationaux du décompte", "checkbox"],
  ["preserveCarry", "Conserver les jours acquis avant l’année précédente", "checkbox"],
];
const optionalRates = ["nightRate", "sundayRate", "holidayRate"];
const weekLabels = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];

const individualDescriptions = {
  contract: {
    contractEnd: "Dernier jour couvert par ce contrat. Laissez vide si aucune fin n’est fixée.",
    archiveNote: "Note facultative pour retrouver le contexte de ce contrat.",
    hourlyRate: "Taux brut d’une heure avant majorations, à reprendre du contrat ou du bulletin.",
    grossSalary: "Salaire brut de référence du mois, à reprendre du contrat ou du bulletin.",
    monthlyContractHours: "Indiquez les heures mensuelles à afficher dans le Rapport RH. Le calcul à la semaine utilise le volume hebdomadaire de la fiche.",
    transport: "Montant mensuel à transmettre avec le rapport.",
  },
  variables: {
    bonus: "Saisissez le montant à ajouter, par exemple 100 pour une prime de 100 €.",
    bonusLabel: "Facultatif. Le motif aide à retrouver la prime dans le rapport.",
    advance: "Saisissez le montant avec le signe moins, par exemple −50 pour déduire 50 €.",
    advanceLabel: "Facultatif. Indiquez à quoi correspond le versement.",
  },
  amendment: {
    weeklyHours: "Ce volume remplace celui de la fiche pendant la durée de l’avenant.",
    hourlyRate: "Ce taux apparaît avec ses dates dans la fiche individuelle Excel.",
    until: "Les valeurs précédentes s’appliquent de nouveau le lendemain. Laissez vide pour un changement sans date de fin.",
    label: "Facultatif. Exemple « Passage temporaire à 30 h ».",
  },
  hoursEntry: {
    hours: "Pour un ajustement, saisissez +2 pour ajouter 2 h ou −2 pour les retirer.",
    title: "Facultatif. Exemple « Heures déjà payées en novembre ».",
  },
  annual: {
    initialized: "Premier jour à partir duquel Gusto reprend le suivi.",
    target: "Nombre d’heures à réaliser sur les 12 mois du cycle.",
    opening: "Total déjà réalisé avant le premier jour du suivi dans Gusto.",
    weeklyLimit: "Au-delà de ce seuil, les heures sont suivies à part puis retranchées du dépassement de fin de cycle. Laissez vide s’il n’y a pas de seuil.",
    includeSunday: "Décidez si le travail du dimanche entre dans l’objectif du cycle.",
  },
  leave: {
    previousBalance: "Solde restant de la période précédente le jour de la reprise.",
    currentBalance: "Solde restant de la période en cours à la même date. Saisissez les deux soldes, même s’ils valent zéro.",
    leaveAvailable: "Total disponible repris de l’ancien rapport. En suivi automatique, Gusto le recalcule à partir des soldes.",
  },
};
const individualExamples = {
  contract: "Indiquez par exemple 14 € brut par heure, 2 300 € brut par mois et 30 € de transport si ces valeurs sont validées pour ce contrat.",
  amendment: "Avec un avenant à 30 h du 1er au 14 inclus, Gusto reprend le volume précédemment applicable le 15. Laissez la fin vide pour un changement sans date de fin.",
  hoursEntry: "Pour un solde de 5 h, retirer 2 h déjà payées laisse 3 h. Transférer 2 h en repos laisse aussi 3 h et crédite 2 h au repos. Fixer le solde à 2 h remplace les 5 h.",
  annual: "Avec 47 h retenues sur une semaine et un seuil à 44 h, Gusto compte 3 h au-delà du seuil et les déduit d’un éventuel dépassement à la clôture.",
  leave: "Avec 8 jours restants sur la période précédente et 3 sur la période en cours, reprenez ces deux soldes. Si l’un est nul, saisissez 0.",
};
export function personnelReportInputsUrl(restaurantId, employeeId) {
  const base = `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${restaurantId}/employees/reports/inputs`;
  return employeeId ? `${base}/${employeeId}` : base;
}

export function HrNotice({ tone = "info", title, children, className = "" }) {
  const Icon = tone === "success" ? CheckCircle2 : tone === "error" || tone === "warning" ? TriangleAlert : Info;
  const colors = {
    info: "bg-[#f3f6fb] text-[#42628f]", warning: "bg-[#fff8ee] text-[#b65b18]",
    error: "bg-[#fdf2f2] text-[#a73b42]", success: "bg-[#edf7f0] text-[#24744b]",
  };
  return <div role={tone === "error" ? "alert" : tone === "success" ? "status" : undefined}
    className={`flex min-w-0 items-start gap-2.5 rounded-xl px-3 py-2.5 ${colors[tone]} ${className}`}>
    <Icon size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
    <div className="min-w-0 text-xs leading-relaxed text-darkBlue/75">
      {title && <p className="text-sm font-semibold leading-snug text-darkBlue">{title}</p>}
      {children && <div className={title ? "mt-0.5" : undefined}>{children}</div>}
    </div>
  </div>;
}

export function HrFieldHelp({ example, children, label }) {
  if (!example && !children) return null;
  return <details className="group/help text-xs leading-relaxed text-darkBlue/75">
    <summary className="flex w-fit cursor-pointer list-none items-center gap-1 font-medium text-blue [&::-webkit-details-marker]:hidden"
      aria-label={label ? `Aide · ${label}` : undefined}>
      <ChevronDown size={13} className="shrink-0 group-open/help:rotate-180" aria-hidden="true" />
      {example ? "Aide et exemple" : "Aide"}
    </summary>
    {example && <p className="mt-1">{example}</p>}
    {children}
  </details>;
}

export function HrChoiceCards({ fieldKey, options, value, onChange, disabled, required, compact }) {
  const id = useId();
  const descriptions = hrOptionDetails[fieldKey];
  return <div className={`grid gap-2 ${options.length === 3 ? "min-[660px]:grid-cols-3" : "min-[520px]:grid-cols-2 [&>*:last-child:nth-child(odd)]:col-span-full"}`}>
    {options.map(([key, label]) => {
      const selected = Object.is(value, key);
      return <label key={String(key)}
        className={`flex min-w-0 items-start gap-2 rounded-xl border px-3 py-2.5 text-sm focus-within:ring-2 focus-within:ring-blue/40
          ${disabled ? "cursor-default" : "cursor-pointer hover:border-blue/45"}
          ${selected ? "border-[#8aa9e8] bg-[#eff5ff]" : "border-darkBlue/15 bg-white"}`}>
        <input type="radio" name={id} checked={selected} required={required} disabled={disabled}
          className="mt-0.5 size-4 shrink-0 accent-blue" onChange={() => onChange(key)} />
        <span className="min-w-0">
          <span className="block text-sm font-semibold leading-snug">{label}</span>
          {!compact && descriptions[key] && <span className="mt-1 block text-xs leading-snug text-darkBlue/75">{descriptions[key]}</span>}
        </span>
      </label>;
    })}
  </div>;
}

export function HrTranches({ partTime, values, field, readOnly }) {
  const number = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });
  const hours = (key) => values[key] != null && values[key] !== "" ? `${number.format(values[key])} h` : "…";
  const rows = partTime ? [
    ["1re tranche", values.complementBand == null || values.complementBand === "" ? "Une part du contrat" : `${number.format(values.complementBand)} % des heures du contrat`, "complementBand", "complementFirstRate"],
    ["Heures suivantes", "Au-delà de cette part", null, "complementLastRate"],
  ] : [
    ["1re tranche", `De ${hours("ordinary")} à ${hours("firstEnd")}`, "firstEnd", "firstRate"],
    ["2e tranche", `De ${hours("firstEnd")} à ${hours("secondEnd")}`, "secondEnd", "secondRate"],
    ["Dernière tranche", `Au-delà de ${hours("secondEnd")}`, null, "lastRate"],
  ];
  return <div className="grid gap-3">
    {!readOnly && !partTime && field("ordinary")}
    <table className="w-full table-fixed text-left text-sm">
      <caption className="sr-only">{partTime ? "Tranches des heures complémentaires" : "Tranches des heures supplémentaires"}</caption>
      <thead><tr className="bg-darkBlue/5">
        <th scope="col" className="w-[58%] rounded-l-lg px-2 py-2">Heures de la tranche</th>
        <th scope="col" className="rounded-r-lg px-2 py-2">Taux ajouté</th>
      </tr></thead>
      <tbody>{rows.map(([name, range, bound, rate]) => <tr key={rate} className="border-b border-darkBlue/10 align-top">
        <td className="space-y-1 px-2 py-2">
          {!readOnly && <p className="font-semibold">{name}</p>}
          <p className={readOnly ? "text-sm" : "text-xs text-darkBlue/75"}>{range}</p>
          {!readOnly && bound && field(bound)}
        </td>
        <td className="px-2 py-2">{readOnly ? <strong>{values[rate] == null ? "—" : `${number.format(values[rate])} %`}</strong> : field(rate)}</td>
      </tr>)}</tbody>
    </table>
    {!readOnly && <HrFieldHelp label={partTime ? "Exemple temps partiel" : "Exemple temps plein"} example={partTime
      ? "Exemple fictif. Pour un contrat de 21 h et une première tranche de 10 %, une semaine de 24 h donne 2 h 06 au premier taux et 54 min au suivant."
      : "Exemple fictif. Avec un seuil de 35 h et des limites à 39 h et 43 h, 45 h donnent 4 h dans la première tranche, 4 h dans la deuxième et 2 h dans la dernière."} />}
    {!readOnly && !partTime && field("structuralMonthly")}
  </div>;
}

export function InputFields({ url, kind, meal, date, onSaved, nextMeal, onBusy, onDirty, proposal, onPropose, readOnly,
  seasonal, annual, partTime }) {
  const [draft, setDraft] = useState({});
  const [reason, setReason] = useState("");
  const proposing = Boolean(onPropose);
  const initialDraft = useRef(null);
  useEffect(() => {
    onDirty(initialDraft.current !== null && JSON.stringify(initialDraft.current) !== JSON.stringify(draft));
  }, [draft, onDirty]);
  const [revision, setRevision] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);
  const [leaveReferenceMonth, setLeaveReferenceMonth] = useState(null);
  const formRef = useRef(null);
  useEffect(() => {
    if (proposing) {
      initialDraft.current = proposal || {};
      setDraft(initialDraft.current);
      setRevision(0);
      return undefined;
    }
    const controller = new AbortController();
    axios.get(url, { signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted) return;
      const defaults = kind === "clockRules" ? clockDefaults : kind === "overtime" ? overtimeDefaults : kind === "leaveRules" ? leaveDefaults : {
        annual: { initialized: date, opening: 0, includeSunday: true }, hoursEntry: { operation: "adjust" },
        restEntry: { operation: "opening" }, dayForfait: { end: annualCycleEnd(date), initialized: date, opening: 0 },
        dayEntry: { worked: 0, absent: 0, rest: 0 }, holidayRight: { quantity: 1 }, extraEngagement: { end: date },
      }[kind] || {};
      initialDraft.current = { ...defaults, ...data.values };
      setDraft(initialDraft.current);
      setRevision(data.revision);
      setLeaveReferenceMonth(data.leaveReferenceMonth || null);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.response?.data?.message || "Impossible de charger ces données.");
    });
    return () => controller.abort();
  }, [url, attempt, kind, date, proposal, proposing]);

  const fields = kind === "rules" ? [
    ["mode", "Mode d’indemnisation", modeOptions],
    ...(draft.mode && draft.mode !== "basket" ? [["basis", "Comment compter les repas dus ?", basisOptions]] : []),
    ...(draft.mode && draft.mode !== "basket" && ["days", "monthly"].includes(draft.basis)
      ? [["quantity", mealQuantityLabel(draft.basis), "number"]] : []),
    ...(draft.mode ? [["amount", mealAmountLabel(draft.mode), "number"]] : []),
  ] : kind === "overtime" ? [["enabled", "Activer le calcul hebdomadaire des majorations", "checkbox"],
    ["paidLeaveDays", "Base de calcul des congés en heures", { 5: "5 jours", 6: "6 jours" }],
    ...(draft.enabled ? overtimeFields.filter(([key]) => key !== "planningAttribution" || draft.source === "planning") : [])]
    : kind === "leaveRules" ? leaveRuleFields : fieldsByKind[kind].filter(([key]) =>
      (key !== "mayDaySalary" || date <= `${date.slice(0, 4)}-05-01` && draft.end >= `${date.slice(0, 4)}-05-01`) &&
      (key !== "seasonalSeniorityMonths" || seasonal || draft[key] != null) &&
      (key !== "partTimeWorkdays" || partTime || draft[key] != null) &&
      (key !== "annualClosing" || annual));
  const usesCriteria = kind === "rules" && draft.mode && draft.mode !== "basket" && draft.basis === "criteria";
  const criteria = draft.criteria || [{}];
  const absenceField = kind === "overtime" && draft.enabled ? "creditedAbsences" : kind === "leaveRules" ? "assimilated" : null;
  const requiredWeekdays = kind === "overtime" && draft.enabled ? Number(draft.workdays) : kind === "leaveRules" ? draft.unit === "businessDays" ? 6 : 5 : 0;
  const weekdays = draft.weekdays ?? Array.from({ length: requiredWeekdays || 0 }, (_, index) => index + 1);

  async function save(event) {
    event.preventDefault();
    if (readOnly || saving || revision === null || conflict) return;
    if (requiredWeekdays && weekdays.length !== requiredWeekdays && (kind !== "leaveRules" || draft.startMonth)) {
      setError(`Sélectionnez ${requiredWeekdays} jours dans la semaine.`);
      return;
    }
    const moveNext = event.nativeEvent.submitter?.value === "next";
    setSaving(true);
    onBusy(true);
    setError("");
    setSaved(false);
    try {
      const values = Object.fromEntries(fields.map(([key, , type]) => {
        const value = draft[key];
        const numeric = ["roundMinutes", "referenceMonth", "workdays", "paidLeaveDays"].includes(key) || type === "number";
        return [key, type === "checkbox" ? Boolean(value) : value === "" || value == null ? null : numeric ? Number(value) : value];
      }));
      if (absenceField) values[absenceField] = draft[absenceField] || [];
      if (requiredWeekdays) values.weekdays = weekdays;
      if (kind === "dayEntry" && !values.rest) values.restType = null;
      if (kind === "dayForfait" && !values.waivedDays) {
        values.waiverSignedOn = null;
        values.dayValue = null;
      }
      if (kind === "hoursEntry" && !["paid", "recover"].includes(values.operation)) delete values.annualClosing;
      if (kind === "holidayRight" && values.outcome === "cancelled") values.quantity = 0;
      if (kind === "holidayRight" && values.outcome !== "settled") values.settledOn = null;
      if (kind === "overtime" && onPropose) {
        for (const field of ["plannedPause", "employerChargesPercent"]) {
          if (Object.hasOwn(draft, field)) values[field] = draft[field];
        }
      }
      if (kind === "absenceRules") {
        values.categories = Object.fromEntries(Object.entries(draft.categories || {}).map(([key, row]) =>
          [key, { payer: row.payer || null, meal: row.meal == null || row.meal === "" ? null : Number(row.meal) }]));
      }
      if (usesCriteria) {
        values.criteria = criteria.map((criterion) => Object.fromEntries(criterionFields.map(([key, , type]) => {
          const value = criterion[key];
          return [key, value === "" || value == null ? null : type === "number" ? Number(value) : value];
        })));
      }
      if (onPropose) await onPropose(values, reason.trim());
      else {
        const { data } = await axios.put(url, { revision, values });
        setRevision(data.revision);
      }
      initialDraft.current = draft;
      onDirty(false);
      setSaved(true);
      onSaved(moveNext ? nextMeal : undefined);
    } catch (failure) {
      setConflict(failure.response?.status === 409);
      const problem = failure.response?.status === 400 && Object.entries(hints).find(([key]) =>
        fields.some(([name]) => name === key) || key === "criteria" && usesCriteria);
      setError(problem ? problem[1] : failure.response?.data?.message || "Impossible d’enregistrer ces données.");
      if (problem) {
        const target = Array.from(formRef.current?.querySelectorAll("[data-hr-input]") || [])
          .find((element) => element.dataset.hrInput === problem[0]);
        if (target) {
          for (let group = target.closest("details"); group; group = group.parentElement?.closest("details")) group.open = true;
          target.scrollIntoView({ block: "nearest" });
          requestAnimationFrame(() => target.querySelector("input:not(:disabled), select:not(:disabled)")?.focus({ preventScroll: true }));
        }
      }
    } finally {
      setSaving(false);
      onBusy(false);
    }
  }

  const disabled = readOnly || revision === null || saving || conflict;
  const help = hrRuleHelp[kind] || individualDescriptions[kind];
  const examples = hrExamples?.[kind];
  const hints = hrDependencyHints(kind, draft);
  const individualExample = individualExamples[kind];
  const leavePeriods = kind === "leave" ? leaveCycleRanges(date, leaveReferenceMonth) : null;
  const movement = kind === "hoursEntry" ? counterMovementImpact(draft.operation, draft.hours) : null;
  const annualEnd = kind === "annual" ? draft.end || annualCycleEnd(date) : null;
  const dailyMealRemaining = kind === "meals" && meal?.basis !== "monthly" && meal?.due != null && draft.taken != null && draft.taken !== "" &&
    Number(draft.taken) >= 0 && Number(draft.taken) <= meal.due - (meal.protectedMeals || 0) ? meal.due - Number(draft.taken) : null;

  function renderFields(items, compact = false) {
    return items.filter(Boolean).map(([key, originalLabel, type]) => {
      if (key === "settledOn" && draft.outcome !== "settled") return null;
      if (["waiverSignedOn", "dayValue"].includes(key) && !Number(draft.waivedDays)) return null;
      if (key === "annualClosing" && !["paid", "recover"].includes(draft.operation)) return null;
      const label = key === "enabled" ? (kind === "clockRules" ? "Personnaliser les heures retenues à partir des pointages" : "Calculer les tranches par semaine")
        : hrFieldLabels[key] || originalLabel;
      const cards = typeof type === "object" && hrOptionDetails[key];
      const isRequired = key === "restType" ? Number(draft.rest) > 0 : !["mode", "paidLeaveDays", "planningAttribution", "nightMode"].includes(key);
      const shortLabel = compact && ({ firstEnd: "Jusqu’à (h)", secondEnd: "Jusqu’à (h)", firstRate: "Taux (%)",
        secondRate: "Taux (%)", lastRate: "Taux (%)", complementFirstRate: "Taux (%)", complementLastRate: "Taux (%)" })[key];
      return <div key={key} data-hr-input={key} className={`min-w-0 scroll-mt-24 ${cards || type === "checkbox" ? "col-span-full" : ""}`}>
        {cards ? <fieldset className="grid min-w-0 gap-2">
          <legend className="mb-1 text-sm font-semibold">{label}</legend>
          {help?.[key] && <p className="text-xs leading-relaxed text-darkBlue/75">{help[key]}</p>}
          <HrChoiceCards fieldKey={key} options={[
            ...Object.entries(type), ...(key === "mode" ? [["", "Désactiver le calcul des repas"]] : []),
          ]} value={draft[key] ?? ""} disabled={disabled} required={isRequired}
            onChange={(value) => setDraft((current) => ({ ...current, ...(key === "unit" && { weekdays: null }), [key]: value }))} />
        </fieldset> : <label className={`text-sm font-medium ${type === "checkbox" ? "flex items-start gap-2" : "grid gap-1"}`}>
          {shortLabel || label}
          {type === "checkbox" ? (
            <input type="checkbox" className="order-first mt-0.5 size-4 shrink-0" disabled={disabled} checked={Boolean(draft[key])}
              onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.checked }))} />
          ) : typeof type === "object" ? (
            <select className={control} disabled={disabled} value={draft[key] ?? ""}
              required={isRequired} onChange={(event) => setDraft((current) => ({
                ...current, ...(["workdays", "unit"].includes(key) && { weekdays: null }), [key]: event.target.value }))}>
              <option value="">{key === "nightMode" ? "Acquisition manuelle" : key === "mode" ? "Calcul des repas désactivé" : key === "paidLeaveDays" ? hrOptions.planningLeaveDays
                : key === "planningAttribution" ? hrOptions.splitAtMidnight : "Choisir une option"}</option>
              {Object.entries(type).map(([value, option]) => <option key={value} value={value}>{option}</option>)}
            </select>
          ) : (
            <input aria-label={shortLabel ? label : undefined} className={control} type={type} disabled={disabled} value={draft[key] ?? ""}
              required={["quantity", "hours", "settledOn", "waiverSignedOn"].includes(key) ||
                (kind === "dayForfait" && ["end", "target", "initialized", "opening"].includes(key)) ||
                (kind === "dayEntry" && ["worked", "absent", "rest"].includes(key)) ||
                (kind === "restEntry" && key === "title") ||
                (kind === "extraEngagement" && ["reference", "end"].includes(key)) ||
                (key === "amount" && draft.mode === "basket") ||
                (kind === "overtime" && type === "number" && !optionalRates.includes(key))}
              min={type === "number" && !["advance", "currentBalance", "leaveAvailable"].includes(key) &&
                !(kind === "restEntry" && key === "quantity" && draft.operation === "adjust") &&
                !(key === "hours" && ["adjust", "reset"].includes(draft.operation)) ? 0 : undefined}
              max={key === "advance" ? 0 : kind === "dayEntry" && ["worked", "absent", "rest"].includes(key) ? 1 :
                kind === "dayForfait" && key === "target" ? 218 : undefined}
              step={type === "number" ? ["seasonalSeniorityMonths", "partTimeWorkdays"].includes(key) ? 1 :
                (kind === "dayEntry" && key !== "restHours") || (kind === "dayForfait" && key !== "dayValue") ? 0.5 :
                !["restEntry", "holidayRight"].includes(kind) && ["quantity", "taken"].includes(key) ? 1 : "0.01" : undefined}
              maxLength={type === "text" ? kind === "restEntry" ? 120 : 300 : undefined}
              onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))} />
          )}
        </label>}
        {!cards && help?.[key] && (!compact || ["ordinary", "structuralMonthly"].includes(key)) && <p className="mt-1 text-xs leading-relaxed text-darkBlue/75">
          {kind === "rules" && key === "amount" ? mealAmountHelp(draft.mode) : help[key]}
          {kind === "hoursRules" && key === "start" && " Laissez la date vide si vous voulez arrêter le compteur."}
          {kind === "leaveRules" && key === "startMonth" && " Laissez le mois vide si vous voulez arrêter le calcul des droits."}
        </p>}
        {hints[key] && <p className="mt-1 text-xs font-medium text-[#815120]">{hints[key]}</p>}
        {!compact && examples?.[key] && <div className="mt-2"><HrFieldHelp label={label} example={examples[key]} /></div>}
      </div>;
    });
  }

  const customFields = {
    categories: kind === "absenceRules" && (<fieldset className="grid min-w-0 gap-2 rounded-xl border border-darkBlue/10 p-3">
        <legend className="px-1 text-sm font-semibold">Indemnisation et repas par motif</legend>
        <details className="text-sm text-darkBlue/70">
          <summary className="w-fit cursor-pointer text-blue">Aide sur l’indemnisation et les repas</summary>
          <p className="mt-1">{examples?.categories}</p>
        </details>
        <p className="text-xs text-darkBlue/75">{help.categories}</p>
        {hrAbsenceGroups.map(([group, types]) => {
          const list = types.filter((type) => type !== "weekly_rest");
          const entered = list.filter((type) => {
            const row = draft.categories?.[type];
            return row?.payer || (row?.meal != null && row.meal !== "");
          }).length;
          return <details key={group} className="rounded-lg border border-darkBlue/10 px-2 py-2">
            <summary className="cursor-pointer text-sm font-medium">{group}
              <span className="ml-2 text-xs font-normal text-darkBlue/65">{entered}/{list.length} renseignés</span>
            </summary>
            {list.map((type) => {
          const name = absenceNames[type];
          const row = draft.categories?.[type] || {};
          function change(field, value) {
            setDraft((current) => ({ ...current, categories: { ...current.categories, [type]: { ...row, [field]: value } } }));
          }
          return <div key={type} data-absence-type={type} tabIndex={-1}
            className="grid min-w-0 scroll-mt-24 items-center gap-2 border-b border-darkBlue/10 py-2 focus:bg-blue/5 midTablet:grid-cols-3">
            <span className="text-sm font-medium">{name}</span>
            <label className="grid gap-1 text-sm">Payeur
            <select className={control} aria-label={`Payeur · ${name}`} disabled={disabled}
              value={row.payer || ""} onChange={(event) => change("payer", event.target.value)}>
              <option value="">À confirmer</option>
              {Object.entries(payerOptions).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            </label>
            <label className="grid gap-1 text-sm">Repas maintenus par jour d’absence
              <input type="number" className={control} min={0} max={10} step={1} disabled={disabled}
                aria-label={`Repas maintenus par jour d’absence · ${name}`} value={row.meal ?? ""} onChange={(event) => change("meal", event.target.value)} />
            </label>
          </div>;
            })}
          </details>;
        })}
      </fieldset>),
    weekdays: requiredWeekdays > 0 && (<fieldset className="flex flex-wrap gap-x-4 gap-y-2 rounded-lg border border-darkBlue/15 p-3">
        <legend className="px-1 text-sm font-semibold">{hrWeekdayLabels[kind]}</legend>
        <p className="w-full text-xs text-darkBlue/70">{help.weekdays}</p>
        {weekdays.length !== requiredWeekdays && <p className="w-full text-xs text-[#815120]">Sélectionnez {requiredWeekdays} jours. Vous en avez choisi {weekdays.length}.</p>}
        {weekLabels.map((label, index) => <label key={label} className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" disabled={disabled} checked={weekdays.includes(index + 1)} onChange={(event) => {
            const checked = event.target.checked;
            setDraft((current) => ({ ...current, weekdays: checked ? [...weekdays, index + 1] : weekdays.filter((day) => day !== index + 1) }));
          }} />{label}
        </label>)}
      </fieldset>),
    ...(absenceField && { [absenceField]: (<fieldset className="rounded-lg border border-darkBlue/15 p-3">
        <legend className="px-1 text-sm font-semibold">
          {hrFieldLabels[absenceField]}
        </legend>
        <p className="mt-2 text-xs text-darkBlue/70">{help[absenceField]} {examples?.[absenceField]}</p>
        <div className="mt-3 grid gap-2 midTablet:grid-cols-2">
          {Object.entries(frenchPlanning.absenceTypes).filter(([type]) => !["weekly_rest", "unspecified"].includes(type) &&
            (kind === "overtime" || type !== "sick_leave")).map(([type, label]) => <label key={type} className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={disabled} checked={draft[absenceField]?.includes(type) ?? false} onChange={(event) => {
              const checked = event.target.checked;
              setDraft((current) => {
                const values = current[absenceField] || [];
                return { ...current, [absenceField]: checked ? [...values, type] : values.filter((item) => item !== type) };
              });
            }} />
            {label}
          </label>)}
        </div>
      </fieldset>) }),
    criteria: usesCriteria && (<fieldset data-hr-input="criteria" className="grid scroll-mt-24 gap-3">
        <legend className="mb-2 text-sm font-semibold">{hrFieldLabels.criteria}</legend>
        <p className="text-xs text-darkBlue/70">{help.criteria}</p>
        {hints.criteria && <p className="text-xs font-medium text-[#815120]">{hints.criteria}</p>}
        <details className="text-xs"><summary className="cursor-pointer font-medium text-blue">Voir un exemple</summary>
          <p className="mt-1">{examples?.criteria}</p></details>
        {criteria.map((criterion, index) => (
          <div key={index} className="grid gap-2 rounded-lg border border-darkBlue/15 p-3 midTablet:grid-cols-2">
            {criterionFields.map(([key, label, type]) => <label key={key} className="grid gap-1 text-sm">
              {label}
              <input type={type} className={control} disabled={disabled} min={type === "number" ? 0 : undefined}
                max={type === "number" ? 1500 : undefined} value={criterion[key] ?? ""}
                onChange={(event) => {
                  const value = event.target.value;
                  setDraft((current) => ({ ...current, criteria: criteria.map((item, position) =>
                    position === index ? { ...item, [key]: value } : item) }));
                }} />
              {type === "number" && criterion[key] != null && criterion[key] !== "" &&
        <span className="text-xs text-darkBlue/70">{formatHrMinutes(Number(criterion[key]))}</span>}
            </label>)}
            {criteria.length > 1 && <button type="button" className={action} disabled={disabled}
              onClick={() => setDraft((current) => ({ ...current, criteria: criteria.filter((_, position) => position !== index) }))}>
              Retirer ce critère
            </button>}
          </div>
        ))}
        {criteria.length < 5 && <button type="button" className={`${action} justify-self-start`} disabled={disabled}
          onClick={() => setDraft((current) => ({ ...current, criteria: [...criteria, {}] }))}>Ajouter un critère</button>}
      </fieldset>),
  };
  return (
    <form ref={formRef} onSubmit={save} onInvalidCapture={(event) => {
      for (let section = event.target.closest("details"); section; section = section.parentElement?.closest("details")) section.open = true;
    }} className="grid min-w-0 gap-4">
      {revision === null && !error && <p role="status" className="text-sm">Chargement…</p>}
      {kind === "meals" && <div className="grid gap-2 rounded-lg bg-blue/5 px-3 py-2 text-sm text-darkBlue/80">
        <p>Saisissez 0 si aucun repas n’a été pris. Une case vide laisse le nombre à compléter.</p>
        <dl className="grid grid-cols-3 gap-2 text-xs">
          {[["Dus ce jour", meal?.basis === "monthly" ? null : meal?.due], ["Pris sur place", draft.taken], ["À indemniser", dailyMealRemaining]]
            .map(([label, amount]) => <div key={label}><dt>{label}</dt><dd className="mt-1 text-sm font-semibold">{amount == null || amount === "" ? "—" : amount}</dd></div>)}
        </dl>
        {meal?.basis === "monthly" && <p className="text-xs">Pour le forfait, le nombre à indemniser est calculé sur le mois complet.</p>}
      </div>}
      {kind === "overtime" && draft.enabled && <p className="text-sm text-darkBlue/70">
        Vérifiez que les seuils et les taux correspondent aux règles de l’établissement.
      </p>}
      {kind === "leave" && <div className="grid gap-2 text-sm text-darkBlue/75">
        <p>Reprenez les jours acquis, pris et restants sur le dernier relevé. Saisissez 0 pour un solde nul.</p>
        {leavePeriods ? <dl className="grid gap-2 rounded-lg bg-blue/5 p-3 mobile:grid-cols-2">
          {[["Période précédente (N−1)", leavePeriods.previous], ["Période en cours (N)", leavePeriods.current]].map(([label, period]) =>
            <div key={label}><dt className="font-semibold">{label}</dt><dd>Du {formatHrDate(period.from)} au {formatHrDate(period.to)}</dd></div>)}
        </dl> : <p className="text-xs">Les dates des cycles s’affichent lorsque le mois de renouvellement est disponible dans les règles du restaurant à cette date.</p>}
      </div>}
      {kind === "annual" && <dl className="grid gap-2 rounded-lg bg-blue/5 p-3 text-sm text-darkBlue/80 mobile:grid-cols-2">
        <div><dt className="font-semibold">Cycle du contrat</dt><dd>Du {formatHrDate(date)} au {formatHrDate(annualEnd)}</dd></div>
        <div><dt className="font-semibold">Reprise dans Gusto</dt><dd>{formatHrDate(draft.initialized)} · Le travail antérieur se reprend en heures déjà réalisées.</dd></div>
      </dl>}
      {kind === "hoursEntry" && draft.entries?.length > 0 && <ul className="grid gap-1 rounded-lg bg-lightGrey p-3 text-sm">
        {draft.entries.map((entry, index) => <li key={`${entry.at || ""}:${index}`}>
          {hourMovements[entry.operation]} · {entry.hours} h{entry.title ? ` · ${entry.title}` : ""}
        </li>)}
      </ul>}
      {kind === "restEntry" && draft.entries?.length > 0 && <ul className="grid gap-1 rounded-lg bg-lightGrey p-3 text-sm">
        {draft.entries.map((entry, index) => <li key={`${entry.at || ""}:${index}`}>
          {restCounters[entry.counter]} · {restMovements[entry.operation]} · {entry.quantity} · {entry.title}
        </li>)}
      </ul>}
      {kind === "rules" && draft.basis === "service" && draft.mode !== "basket" &&
        <p className="text-sm text-darkBlue/70">Les plages de repas de Gusto s’appliquent aux services planifiés ou aux horaires rémunérés après validation.</p>}
      {kind === "rules" && (draft.basis === "monthly" || draft.mode === "basket") &&
        <p className="text-sm text-darkBlue/70">Le forfait s’affiche sur les mois complets couverts par le contrat.</p>}
      {kind === "rules" && initialDraft.current?.mode && initialDraft.current.mode !== draft.mode && draft.mode &&
        draft.amount != null && draft.amount !== "" && <p className="text-sm text-darkBlue/75">
          Vous avez changé de mode. Vérifiez à quoi correspond le montant avant d’enregistrer.
        </p>}
      {individualExample && <HrFieldHelp example={individualExample} />}
      {hrSections[kind] ? hrSections[kind].map(({ title, keys, disclosure }) => {
        const controls = keys.flatMap((key) => {
          if (customFields[key]) return [<div key={key} className="col-span-full">{customFields[key]}</div>];
          const field = fields.find(([name]) => name === key);
          return field ? renderFields([field]) : [];
        });
        if (!controls.length) return null;
        const table = kind === "overtime" && (keys.includes("ordinary") || keys.includes("complementBand"));
        return disclosure ? <details key={title} className="min-w-0 rounded-xl border border-darkBlue/10 bg-white px-3 py-2.5">
          <summary className="cursor-pointer text-sm font-semibold">{title}</summary>
          <div className="mt-3">
            {table ? <HrTranches partTime={keys.includes("complementBand")} values={draft}
              field={(key) => renderFields([fields.find(([name]) => name === key)], true)} />
              : <div className={`grid gap-3 ${controls.length > 1 ? "midTablet:grid-cols-2 [&>*:last-child:nth-child(odd)]:col-span-full" : ""}`}>{controls}</div>}
          </div>
        </details> : controls.length === 1 || kind === "rules" ? <section key={title} aria-label={title}
          className="grid min-w-0 gap-3 rounded-xl border border-darkBlue/10 bg-white p-3">{controls}</section>
          : <fieldset key={title} className="min-w-0 rounded-xl border border-darkBlue/10 bg-white p-3">
          <legend className="px-1 text-sm font-semibold">{title}</legend>
          <div className={`grid gap-3 ${controls.length > 1 ? "midTablet:grid-cols-2 [&>*:last-child:nth-child(odd)]:col-span-full" : ""}`}>{controls}</div>
        </fieldset>;
      }) : <div className="grid gap-3 midTablet:grid-cols-2">{renderFields(fields)}</div>}
      {movement && <div className="rounded-lg bg-blue/5 p-3 text-sm text-darkBlue/80" aria-live="polite">
        <p className="font-semibold">Effet de ce mouvement</p>
        <p>{movement.reset ? `Le compteur sera fixé à ${formatReportValue(movement.counter, "hours")}.`
          : `Compteur : ${movement.counter > 0 ? "+" : ""}${formatReportValue(movement.counter, "hours")}.`}
          {" "}Repos compensateur : {movement.recovery > 0 ? "+" : ""}{formatReportValue(movement.recovery, "hours")}.</p>
      </div>}
      {error && <HrNotice tone="error" title="Saisie à vérifier">{error}</HrNotice>}
      {saved && <HrNotice tone="success" title={proposing ? "Proposition mise à jour dans l’aperçu." : hrFamilies[kind] ? "Règle enregistrée." : "Données enregistrées."} />}
      {onPropose && <label className="grid gap-1 text-sm font-medium">Justification de la validation
        <textarea className={control} value={reason} required maxLength={500} onChange={(event) => setReason(event.target.value)} />
      </label>}
      <div className={`flex flex-wrap justify-end gap-2 ${!proposing ? "sticky bottom-0 z-10 -mx-4 border-t border-darkBlue/10 bg-white px-4 py-2.5 mobile:-mx-5 mobile:px-5" : ""}`}>
        {(conflict || (revision === null && error)) && <button type="button" className={action}
          onClick={() => { setError(""); setRevision(null); setConflict(false); setAttempt((count) => count + 1); }}>Recharger</button>}
        {nextMeal && <button type="submit" value="next" className={action} disabled={disabled}>Enregistrer et passer au prochain jour à compléter</button>}
        <button type="submit" className="min-h-10 rounded-lg bg-blue px-3 text-sm font-semibold text-white disabled:opacity-50" disabled={disabled}>
          {saving ? "Enregistrement…" : onPropose ? "Valider la proposition pour l’aperçu" : "Enregistrer"}
        </button>
      </div>
    </form>
  );
}

export function LeaveBackfillForm({ baseUrl, month, onBusy, onDirty, onSaved }) {
  const [preview, setPreview] = useState(null);
  const [opening, setOpening] = useState({});
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endpoint = baseUrl.replace(/\/inputs$/, "/leave-backfill");

  async function submit(event) {
    event.preventDefault();
    const token = preview?.token;
    if (busy || (token && !confirmed)) return;
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      const { data } = await axios.post(`${endpoint}/${token ? "apply" : "preview"}`, {
        month, openings: opening, ...(token && { token, confirmed }),
      }, getAuthConfig());
      if (token) onSaved();
      else setPreview(data);
    } catch (failure) {
      setError(failure.response?.data?.message || "Impossible de vérifier la reprise. Réessayez.");
      if (token) {
        setPreview(null);
        setConfirmed(false);
      }
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }

  const remaining = preview?.people.filter(({ missing, blocked }) => missing?.length && !blocked) || [];
  return <form className="grid gap-3 pb-4 text-sm" onSubmit={submit}>
    <p>Reprenez les congés de {reportPeriodLabel(reportMonth(month + "-01"))} avec le réglage déjà préparé pour le mois suivant.</p>
    {preview && <>
      <p>La règle du {formatHrDate(preview.range.next)} reste en place. Les droits reprennent au {formatHrDate(preview.range.from)} en {hrOptions.unit[preview.values.unit].toLowerCase()}.</p>
      <p>Les soldes d’ouverture sont ceux du {formatHrDate(preview.range.openingDate)}. Vérifiez qu’ils sont exprimés dans cette unité.</p>
      <ul className="grid gap-2">
        {preview.people.map((person) => <li key={person.id} className="grid gap-1 rounded-lg border border-darkBlue/15 bg-white p-3">
          <strong>{person.name}</strong>
          {person.blocked ? <p>{person.blocked}</p> : person.missing.length ? <div className="flex flex-wrap gap-2">
            {[["previousBalance", "Solde de la période précédente"], ["currentBalance", "Solde de la période en cours"]].map(([key, label]) =>
              <label key={key} className="grid gap-1">{label}
                <input required type="number" step="0.01" min={key === "previousBalance" ? "0" : undefined} className={control}
                  value={opening[person.id]?.[key] ?? ""} onChange={(event) => {
                    const value = event.target.valueAsNumber;
                    setOpening((current) => ({ ...current, [person.id]: { ...current[person.id], [key]: Number.isFinite(value) ? value : undefined } }));
                    onDirty(true);
                  }} />
              </label>)}
          </div> : <p>
            {person.source === "skello" ? "Solde Skello conservé. " : person.source === "saved" ? "Solde enregistré conservé. " : ""}
            {person.remaining == null ? "Calcul indisponible sur ce mois." : `Solde calculé à ce jour : ${person.remaining} j. Jours pris depuis l’ouverture : ${person.taken} j.`}
            {person.scheduled > 0 && ` Congés futurs approuvés : ${person.scheduled} j. Solde après ces congés : ${person.available} j.`}
          </p>}
        </li>)}
      </ul>
    </>}
    {error && <p role="alert" className="text-red">{error}</p>}
    {preview?.token && <label className="flex items-start gap-2">
      <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
      Je confirme l’unité et les soldes. Ce mois n’a pas déjà été traité en paie.
    </label>}
    {(!preview || preview.token || remaining.length > 0) && <button className={action + " justify-self-start"} type="submit"
      disabled={busy || Boolean(preview?.token && !confirmed)}>
      {preview?.token ? "Appliquer la reprise des congés" : preview ? "Vérifier les soldes saisis" : "Préparer la reprise"}
    </button>}
  </form>;
}

export default function PersonnelReportInputDialog({ kind, baseUrl, employeeName, initialDate, from, to, mealDays, onClose, onSaved,
  seasonal, annual, personal, partTime }) {
  const ref = useRef(null);
  const titleId = useId();
  const helpId = useId();
  const backdrop = useDialogBackdrop(requestClose);
  const today = parisPlanningDateKey(new Date());
  const monthInput = kind === "variables";
  const findLatestBalance = kind === "leave" && !initialDate;
  const [date, setDate] = useState(initialDate || (findLatestBalance ? "" : monthInput ? today.slice(0, 7) : today));
  const [balanceLookup, setBalanceLookup] = useState(findLatestBalance ? "pending" : "done");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [vacationSlot, setVacationSlot] = useState("1");
  function canLeave(message = "Fermer sans enregistrer vos modifications ?") {
    return !busy && (!dirty || window.confirm(message));
  }
  function requestClose() {
    if (canLeave()) onClose();
  }
  function changeDate(value) {
    if (!canLeave("Changer la date sans enregistrer vos modifications ?")) return;
    setDirty(false);
    setDate(value);
  }
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useEffect(() => {
    if (!findLatestBalance) return undefined;
    const controller = new AbortController();
    axios.get(`${baseUrl}/leave/${today}`, { params: { latest: true }, signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted) return;
      setDate(data.date || today);
      setBalanceLookup("done");
    }).catch(() => {
      if (!controller.signal.aborted) setBalanceLookup("failed");
    });
    return () => controller.abort();
  }, [baseUrl, findLatestBalance, today]);

  const editableDays = mealDays?.filter((entry) => entry.mode === "combined" && entry.date <= today) || [];
  const meal = editableDays.find((entry) => entry.date === date);
  const valid = kind === "meals" ? Boolean(meal) : (monthInput ? /^\d{4}-\d{2}$/ : /^\d{4}-\d{2}-\d{2}$/).test(date);
  const nextMeal = editableDays.find((entry) => entry.date > date && entry.taken == null && (entry.due || entry.works))?.date;
  return (
    <dialog ref={ref} aria-labelledby={titleId} aria-describedby={payrollHelp[kind] ? helpId : undefined}
      {...backdrop}
      className="m-auto max-h-[94dvh] w-[calc(100%-1rem)] max-w-2xl overflow-y-auto overscroll-contain rounded-2xl border-0 bg-white p-0 text-darkBlue shadow-xl backdrop:bg-darkBlue/45 mobile:max-h-[90dvh]">
      <header className="sticky top-0 z-20 flex items-start justify-between gap-3 border-b border-darkBlue/10 bg-white px-4 py-3 mobile:px-5">
        <div className="min-w-0">
          <h2 id={titleId} className="text-lg font-semibold leading-tight mobile:text-xl">{titles[kind]}</h2>
          {employeeName && <p className="text-sm text-darkBlue/70">{employeeName}</p>}
          {payrollHelp[kind] && <p id={helpId} className="mt-2 max-w-prose text-sm leading-relaxed text-darkBlue/75">{personal
            ? "Déclarez les journées et demi-journées travaillées, les absences et les repos. Vous pouvez signaler une difficulté à votre responsable."
            : payrollHelp[kind]}</p>}
        </div>
        <button type="button" className={closeButton} disabled={busy} onClick={requestClose} aria-label="Fermer"><X size={18} aria-hidden="true" /></button>
      </header>
      <div className="grid min-w-0 gap-4 bg-[#f7f9fc] px-4 pt-4 mobile:px-5">
        {kind === "meals" ? <label className="grid gap-1 text-sm font-medium">Date des repas pris
          <select className={control} disabled={busy} value={meal ? date : ""} onChange={(event) => changeDate(event.target.value)}>
            <option value="">Sélectionner un jour</option>
            {editableDays.map((entry) => <option key={entry.date} value={entry.date}>
              {formatReportValue(entry.date, "date")}{entry.taken != null ? " · Saisi" : entry.due ? ` · ${entry.due} dû(s)` : ""}
            </option>)}
          </select>
        </label> : <label className="grid min-w-0 gap-1 text-sm font-medium">
          {monthInput ? "Mois de paie" : kind === "annual" ? "Début du cycle" :
            ["hoursEntry", "restEntry"].includes(kind) ? "Date du mouvement" : kind === "dayEntry" ? "Date déclarée" :
              kind === "dayForfait" ? "Début du forfait" : kind === "holidayRight" ? "Date du jour férié" :
                kind === "extraEngagement" ? "Début de la vacation" : kind === "restRule" ? "Date d’effet" : "Solde à reprendre au"}
          <input className={control} disabled={busy || balanceLookup === "pending"} type={monthInput ? "month" : "date"} value={date}
            min={monthInput ? from?.slice(0, 7) : undefined} max={monthInput ? to?.slice(0, 7) :
              ["restEntry", "dayEntry", "holidayRight"].includes(kind) ? today : undefined}
            onChange={(event) => changeDate(event.target.value)} />
        </label>}
        {balanceLookup === "pending" && <p role="status" className="text-sm">Recherche du dernier solde enregistré…</p>}
        {balanceLookup === "failed" && <p role="alert" className="text-sm text-red">Impossible de retrouver le dernier solde. Choisissez une date.</p>}
        {kind === "extraEngagement" && <label className="grid gap-1 text-sm font-medium">
          Vacation du jour
          <select className={control} disabled={busy} value={vacationSlot} onChange={(event) => {
            if (canLeave("Changer de vacation sans enregistrer vos modifications ?")) {
              setDirty(false);
              setVacationSlot(event.target.value);
            }
          }}>
            {Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
          </select>
        </label>}
        {valid && <InputFields key={`${kind}:${date}:${vacationSlot}`}
          url={`${baseUrl}/${kind}/${date}${vacationSlot === "1" ? "" : `?slot=${vacationSlot}`}`} kind={kind} date={date} meal={meal}
          nextMeal={nextMeal} seasonal={seasonal} annual={annual} partTime={partTime} onBusy={setBusy} onDirty={setDirty} onSaved={(nextDate) => {
            if (nextDate) setDate(nextDate);
            onSaved({ keepOpen: Boolean(nextDate) });
          }} />}
      </div>
    </dialog>
  );
}
