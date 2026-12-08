import useDialogBackdrop from "../_shared/use-dialog-backdrop";
import { useEffect, useId, useRef, useState } from "react";
import axios from "axios";
import Link from "next/link";
import { CheckCircle2, ChevronDown, Info, TriangleAlert, X } from "lucide-react";
import { parisPlanningDateKey } from "./planning-grid.utils.mjs";
import { annualCycleEnd, counterMovementImpact, formatReportValue, leaveCycleRanges } from "./personnel-report.utils.mjs";
import frenchPlanning from "../../../../public/locales/fr/planning.json";
import { hrExamples, hrOptionDetails, hrRuleHelp, hrWhereToLook } from "./hr-rule-help.mjs";
import { formatHrDate, formatHrMinutes, hrAbsenceGroups, hrDependencyHints, hrFamilies, hrFieldLabels, hrOptions, hrSections, hrWeekdayLabels, isDisabledHrRule, mealAmountHelp, mealAmountLabel, mealCriterionLabels, mealQuantityLabel, recordedRuleVersions } from "./hr-questionnaire.mjs";
import { getAuthConfig } from "../time-clock/time-clock.utils";

const control = "min-h-10 w-full min-w-0 rounded-lg border border-darkBlue/15 bg-white px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue/60";
const action = `${control} font-semibold hover:bg-lightGrey disabled:opacity-50`;
const tab = "min-h-10 rounded-lg border border-darkBlue/20 bg-white px-3 py-1.5 text-sm font-semibold hover:bg-lightGrey disabled:opacity-50";
const closeButton = "grid size-10 shrink-0 place-items-center rounded-lg border border-darkBlue/20 bg-white hover:bg-lightGrey disabled:opacity-50";
const { mode: modeOptions, basis: basisOptions, clockSource: clockSources, payers: payerOptions } = hrOptions;
const criterionFields = Object.entries(mealCriterionLabels).map(([key, label]) =>
  [key, label, ["start", "end"].includes(key) ? "time" : "number"]);
const clockDefaults = { enabled: false, earlyIn: "clocked", lateIn: "clocked", earlyOut: "clocked",
  lateOut: "clocked", roundMinutes: 0, pause: "plannedFallback" };
const fieldsByKind = {
  clockRules: [["enabled", "Activer ces règles pour les prochains pointages", "checkbox"],
    ["earlyIn", "En cas d’arrivée en avance", clockSources], ["lateIn", "En cas d’arrivée en retard", clockSources],
    ["earlyOut", "En cas de départ en avance", clockSources], ["lateOut", "En cas de départ plus tard", clockSources],
    ["roundMinutes", "Arrondir les heures pointées", { 0: "Aucun arrondi", 5: "5 minutes", 10: "10 minutes", 15: "15 minutes", 30: "30 minutes" }],
    ["pause", "Pause à déduire", hrOptions.pause]],
  contract: [
    ["contractEnd", "Date de fin du contrat", "date"], ["archiveNote", "Note pour l’historique du contrat", "text"],
    ["hourlyRate", "Taux horaire brut de base (€)", "number"], ["grossSalary", "Salaire mensuel brut (€)", "number"],
    ["monthlyContractHours", "Heures mensuelles déclarées pour la paie (h)", "number"], ["transport", "Transport mensuel à reporter (€)", "number"],
  ],
  variables: [
    ["bonus", "Prime à ajouter ce mois (€)", "number"], ["bonusLabel", "Motif de la prime", "text"],
    ["advance", "Avance déjà versée à déduire (€)", "number"], ["advanceLabel", "Motif de l’avance", "text"],
  ],
  meals: [["taken", "Repas pris sur place (nombre)", "number"]],
  amendment: [
    ["weeklyHours", "Nouveau volume par semaine (h)", "number"], ["until", "Jusqu’au inclus, si temporaire", "date"],
    ["label", "Libellé de l’avenant", "text"],
  ],
  annual: [
    ["initialized", "Date de reprise du suivi dans Gusto", "date"], ["target", "Objectif d’heures du cycle", "number"],
    ["opening", "Heures réalisées avant le début du suivi (h)", "number"], ["weeklyLimit", "Seuil hebdomadaire des heures traitées en paie (h)", "number"],
    ["includeSunday", "Inclure les heures du dimanche dans le suivi annuel", "checkbox"],
  ],
  hoursEntry: [
    ["operation", "Action", { adjust: "Ajouter ou retirer des heures", reset: "Fixer le solde", paid: "Retirer les heures déjà payées",
      recover: "Transférer vers le repos compensateur", consumeRecovery: "Déduire du repos compensateur" }],
    ["hours", "Heures à enregistrer", "number"], ["title", "Motif du mouvement", "text"],
  ],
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
  contract: "Rémunération et contrat", variables: "Primes et avances", meals: "Repas pris sur place",
  ...hrFamilies,
  leave: "Reprendre les soldes de congés", amendment: "Modifier les heures prévues au contrat",
  hoursEntry: "Ajuster le compteur d’heures", annual: "Suivi annuel des heures (annualisation)",
};
const payrollHelp = {
  contract: "Renseignez le salaire mensuel brut, le taux horaire, le volume mensuel, le transport ainsi que la date de fin et la note d’archivage. Ces données alimentent le rapport RH. Le bulletin de paie se prépare séparément.",
  amendment: "Enregistrez un nouveau volume horaire hebdomadaire. Les calculs et les rapports utilisent ce volume à partir de la date d’effet, jusqu’à la date de fin si l’avenant est temporaire.",
  hoursEntry: "Les mouvements datés mettent à jour le compteur individuel ou le solde de repos. La règle commune reste dans Règles RH du restaurant.",
  annual: "Utilisez ce suivi pour un salarié dont les heures se comptent sur un cycle annuel. Reprenez l’objectif et les dates figurant dans l’accord applicable.",
  leave: "Reprenez les soldes de congés existants, par exemple lors du passage à Gusto. Le solde saisi à la date choisie sert de point de départ au suivi.",
};
const settingsTabs = Object.keys(hrFamilies);
const fixedKinds = ["contract"];
const hourMovements = { adjust: "Ajustement", reset: "Solde fixé", paid: "Heures payées",
  recover: "Repos compensateur crédité", consumeRecovery: "Repos compensateur déduit" };
const absenceNames = { ...frenchPlanning.absenceTypes, unspecified: "Non précisée", reported: "Absence de pointage validée" };
const issueTime = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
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
    until: "Le volume précédent s’applique de nouveau le lendemain. Laissez vide pour un changement sans date de fin.",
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
function weekMonday(value) {
  const day = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(+day)) return "";
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
  return day.toISOString().slice(0, 10);
}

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

export function InputFields({ url, kind, meal, date, onSaved, nextMeal, onBusy, onDirty, proposal, onPropose, readOnly, focusAbsence }) {
  const [draft, setDraft] = useState({});
  const fieldHelpId = useId();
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
  const [valuesOrigin, setValuesOrigin] = useState(null);
  const [leaveReferenceMonth, setLeaveReferenceMonth] = useState(null);
  const formRef = useRef(null);
  useEffect(() => {
    if (!focusAbsence || revision === null) return;
    const row = Array.from(formRef.current?.querySelectorAll("[data-absence-type]") || [])
      .find((element) => element.dataset.absenceType === focusAbsence.type);
    if (!row) return;
    row.closest("details").open = true;
    row.scrollIntoView({ block: "nearest" });
    (row.querySelector("select:not(:disabled)") || row).focus({ preventScroll: true });
  }, [focusAbsence, revision]);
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
      const defaults = kind === "clockRules" ? clockDefaults : kind === "overtime" ? overtimeDefaults : kind === "leaveRules" ? leaveDefaults :
        kind === "annual" ? { initialized: date, opening: 0, includeSunday: true } :
          kind === "hoursEntry" ? { operation: "adjust" } : {};
      initialDraft.current = { ...defaults, ...data.values };
      setDraft(initialDraft.current);
      setRevision(data.revision);
      setLeaveReferenceMonth(data.leaveReferenceMonth || null);
      setValuesOrigin(data.revision > 0 ? "Version enregistrée pour cette date." : Object.keys(data.values || {}).length
        ? "Point de départ repris d’une règle enregistrée. Vérifiez la nouvelle date et les valeurs."
        : "Valeurs proposées à vérifier pour votre restaurant.");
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
    : kind === "leaveRules" ? leaveRuleFields : fieldsByKind[kind];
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
      setValuesOrigin("Version enregistrée pour cette date.");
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
  const pendingChanges = initialDraft.current && JSON.stringify(initialDraft.current) !== JSON.stringify(draft);
  const leavePeriods = kind === "leave" ? leaveCycleRanges(date, leaveReferenceMonth) : null;
  const movement = kind === "hoursEntry" ? counterMovementImpact(draft.operation, draft.hours) : null;
  const annualEnd = kind === "annual" ? annualCycleEnd(date) : null;
  const dailyMealRemaining = kind === "meals" && meal?.basis !== "monthly" && meal?.due != null && draft.taken != null && draft.taken !== "" &&
    Number(draft.taken) >= 0 && Number(draft.taken) <= meal.due - (meal.protectedMeals || 0) ? meal.due - Number(draft.taken) : null;

  function renderFields(items, compact = false) {
    return items.filter(Boolean).map(([key, originalLabel, type]) => {
      const label = key === "enabled" ? (kind === "clockRules" ? "Personnaliser les heures retenues à partir des pointages" : "Calculer les tranches par semaine")
        : hrFieldLabels[key] || originalLabel;
      const cards = typeof type === "object" && hrOptionDetails[key];
      const isRequired = !["mode", "paidLeaveDays", "planningAttribution"].includes(key);
      const clockActivation = kind === "clockRules" && key === "enabled" && !proposing;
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
            <input aria-describedby={clockActivation ? `${fieldHelpId}-activation` : undefined}
              type="checkbox" className="order-first mt-0.5 size-4 shrink-0" disabled={disabled} checked={Boolean(draft[key])}
              onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.checked }))} />
          ) : typeof type === "object" ? (
            <select className={control} disabled={disabled} value={draft[key] ?? ""}
              required={isRequired} onChange={(event) => setDraft((current) => ({
                ...current, ...(["workdays", "unit"].includes(key) && { weekdays: null }), [key]: event.target.value }))}>
              <option value="">{key === "mode" ? "Calcul des repas désactivé" : key === "paidLeaveDays" ? hrOptions.planningLeaveDays
                : key === "planningAttribution" ? hrOptions.splitAtMidnight : "Choisir une option"}</option>
              {Object.entries(type).map(([value, option]) => <option key={value} value={value}>{option}</option>)}
            </select>
          ) : (
            <input aria-label={shortLabel ? label : undefined} className={control} type={type} disabled={disabled} value={draft[key] ?? ""}
              required={["quantity", "hours"].includes(key) || (key === "amount" && draft.mode === "basket") ||
                (kind === "overtime" && type === "number" && !optionalRates.includes(key))}
              min={type === "number" && !["advance", "currentBalance", "leaveAvailable"].includes(key) &&
                !(key === "hours" && ["adjust", "reset"].includes(draft.operation)) ? 0 : undefined}
              max={key === "advance" ? 0 : undefined}
              step={type === "number" ? ["quantity", "taken"].includes(key) ? 1 : "0.01" : undefined}
              maxLength={type === "text" ? 300 : undefined}
              onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))} />
          )}
        </label>}
        {clockActivation ? <>
          <div id={`${fieldHelpId}-activation`} className="mt-2 space-y-1 text-sm text-darkBlue/75">
            <p>{help.enabled}</p>
            {!draft.enabled && <p>{help.disabled}</p>}
          </div>
          {revision !== null && <div role="status" className="mt-3 space-y-1 rounded-lg bg-blue/5 px-3 py-2 text-sm">
            <p className="font-medium">{revision > 0
              ? `Version enregistrée : règles ${initialDraft.current?.enabled ? "activées" : "désactivées"} pour la date choisie.`
              : "Aucune version enregistrée à la date choisie. Les valeurs affichées servent de point de départ."}</p>
            {pendingChanges && <p>Modifications à enregistrer. La version enregistrée reste inchangée.</p>}
          </div>}
        </> : !cards && help?.[key] && (!compact || ["ordinary", "structuralMonthly"].includes(key)) && <p className="mt-1 text-xs leading-relaxed text-darkBlue/75">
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
      {hrFamilies[kind] && kind !== "clockRules" && valuesOrigin && <p className="rounded-lg bg-blue/5 px-3 py-2 text-sm text-darkBlue/80">
        {valuesOrigin}{pendingChanges && !readOnly && " Modifications à enregistrer."}
      </p>}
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

export default function PersonnelReportInputDialog({ kind: initialKind, initialFamily, exportIssues = [], checkedExport = false, timeClockUrl, baseUrl, overviewUrl, employeeName, initialDate, from, to, mealDays, onClose, onSaved }) {
  const ref = useRef(null);
  const titleId = useId();
  const helpId = useId();
  const backdrop = useDialogBackdrop(requestClose);
  const today = parisPlanningDateKey(new Date());
  const settings = initialKind === "settings";
  const [kind, setKind] = useState(settings ? initialFamily || "rules" : initialKind);
  const monthInput = kind === "rules" || kind === "variables" || kind === "leaveRules";
  const newDated = ["absenceRules", "hoursRules", "leaveRules"].includes(kind);
  const fixed = fixedKinds.includes(kind);
  const findLatestBalance = initialKind === "leave" && !initialDate;
  function settingsDate(family) {
    if (["clockRules", "absenceRules"].includes(family)) return today;
    if (["overtime", "hoursRules"].includes(family)) return weekMonday(from || today);
    return (from || today).slice(0, 7);
  }
  const [date, setDate] = useState(settings ? settingsDate(kind) :
    initialDate || (findLatestBalance ? "" : fixed ? "-" : monthInput ? today.slice(0, 7) : today));
  const [balanceLookup, setBalanceLookup] = useState(findLatestBalance ? "pending" : "done");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [overview, setOverview] = useState(null);
  const [overviewError, setOverviewError] = useState(false);
  const [overviewRevision, setOverviewRevision] = useState(0);
  const [recordedDate, setRecordedDate] = useState(null);
  const [focusAbsence, setFocusAbsence] = useState(null);
  function canLeave(message = "Fermer sans enregistrer vos modifications ?") {
    return !busy && (!dirty || window.confirm(message));
  }
  function selectFamily(item) {
    if (item === kind || !canLeave("Ouvrir une autre famille sans enregistrer vos modifications ?")) return;
    setDirty(false);
    setRecordedDate(null);
    setFocusAbsence(null);
    setKind(item);
    setDate(settingsDate(item));
  }
  function requestClose() {
    if (canLeave()) onClose();
  }
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useEffect(() => {
    if (!settings || !overviewUrl) return undefined;
    const controller = new AbortController();
    axios.get(overviewUrl, getAuthConfig({ signal: controller.signal })).then(({ data }) => {
      if (!controller.signal.aborted) setOverview(data);
    }).catch(() => {
      if (!controller.signal.aborted) setOverviewError(true);
    });
    return () => controller.abort();
  }, [overviewUrl, overviewRevision, settings]);
  useEffect(() => {
    if (!findLatestBalance) return;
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
  const valid = recordedDate !== null || fixed || (kind === "meals" ? Boolean(meal) :
    (monthInput ? /^\d{4}-\d{2}$/ : /^\d{4}-\d{2}-\d{2}$/).test(date)) &&
    (!["overtime", "hoursRules"].includes(kind) || date === weekMonday(date));
  const inputDate = recordedDate ?? (kind === "leaveRules" ? `${date}-01` : date);
  const versions = recordedRuleVersions(overview?.active?.[kind], overview?.scheduled?.[kind] || [overview?.planned?.[kind]].filter(Boolean));
  const historicalWarning = settings && recordedDate === null && valid && (
    kind === "rules" && date <= today.slice(0, 7) ? "Ce changement peut recalculer les repas des périodes déjà consultées ou exportées à partir de ce mois." :
    kind === "overtime" && date <= today ? "Ce changement peut recalculer les majorations des semaines déjà consultées ou exportées à partir de ce lundi." :
    kind === "clockRules" && date <= today ? "La règle sera utilisée lors des prochaines entrées pointées auxquelles cette date s’applique. Les pointages déjà commencés gardent leur règle." : ""
  );
  const nextMeal = editableDays.find((entry) => entry.date > date && entry.taken == null && (entry.due || entry.works))?.date;
  return (
    <dialog ref={ref} aria-labelledby={titleId} aria-describedby={payrollHelp[kind] ? helpId : undefined}
      {...backdrop}
      className={`m-auto max-h-[94dvh] w-[calc(100%-1rem)] overflow-y-auto overscroll-contain rounded-2xl border-0 bg-white p-0 text-darkBlue shadow-xl backdrop:bg-darkBlue/45 mobile:max-h-[90dvh] ${settings ? "max-w-[56rem]" : "max-w-2xl"}`}>
      <header className="sticky top-0 z-20 border-b border-darkBlue/10 bg-white px-4 py-3 mobile:px-5">
        <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={titleId} className="text-lg font-semibold leading-tight mobile:text-xl">{settings ? "Règles RH du restaurant" : titles[kind]}</h2>
          {employeeName && <p className="text-sm text-darkBlue/70">{employeeName}</p>}
          {payrollHelp[kind] && <p id={helpId} className="mt-2 max-w-prose text-sm leading-relaxed text-darkBlue/75">{payrollHelp[kind]}</p>}
        </div>
        <button type="button" className={closeButton} disabled={busy} onClick={requestClose} aria-label="Fermer"><X size={18} aria-hidden="true" /></button>
        </div>
        {settings && <label className="mt-2 flex items-center gap-2 text-xs font-semibold min-[720px]:hidden">Famille RH
          <select className={control} value={kind} onChange={(event) => selectFamily(event.target.value)} disabled={busy}>
            {settingsTabs.map((item) => <option key={item} value={item}>{titles[item]}{overview?.planned?.[item] ? " · Programmé" :
              overview?.active?.[item] ? (isDisabledHrRule(item, overview.active[item].values) ? " · Désactivé" : " · En vigueur") : overview?.missingKinds?.includes(item) ? " · À compléter" : ""}</option>)}
          </select>
        </label>}
        {settings && <nav aria-label="Règles RH du restaurant" className="mt-2 hidden flex-wrap gap-1.5 min-[720px]:flex">
          {settingsTabs.map((item) => <button key={item} type="button" className={`rounded-lg border px-2.5 py-1.5 text-left text-xs font-medium ${kind === item ? "border-blue/35 bg-[#eff5ff] text-[#254f98]" : "border-darkBlue/10 hover:bg-darkBlue/5"}`}
            aria-pressed={kind === item} disabled={busy} onClick={() => selectFamily(item)}>{titles[item]}
            {overview && <span className="block text-xs font-normal text-darkBlue/75">
              {[overview.active?.[item] && (isDisabledHrRule(item, overview.active[item].values) ? item === "clockRules" ? "Calcul standard" : "Désactivé" : "En vigueur"), overview.planned?.[item] && "Programmé",
                overview.missingKinds?.includes(item) && "À compléter"].filter(Boolean).join(" · ")}
            </span>}
          </button>)}
        </nav>}
      </header>
      <div className="grid min-w-0 gap-4 bg-[#f7f9fc] px-4 pb-0 pt-4 mobile:px-5">

        {settings && checkedExport && !exportIssues.length && <HrNotice tone="success" title="Export Excel à nouveau disponible">
          Le Rapport RH a vérifié la période du {formatHrDate(from)} au {formatHrDate(to)}.
        </HrNotice>}
        {settings && exportIssues.length > 0 && <section aria-label="Raisons du blocage de l’export"
          className="grid gap-2 rounded-xl border border-darkBlue/10 bg-darkBlue/5 px-3 py-2.5 text-sm">
          <h3 className="font-semibold">À traiter pour exporter du {formatHrDate(from)} au {formatHrDate(to)}</h3>
          <ul className="grid gap-2">
            {exportIssues.map(({ kind: issueKind, label, description, settings: isSetting, examples = [] }) => <li key={issueKind}
              className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="min-w-0 flex-1 basis-44 text-xs text-darkBlue/75"><strong>{label}</strong> · {description}</p>
              {isSetting && issueKind !== kind && <button type="button" className="text-xs font-semibold text-blue hover:underline"
                onClick={() => selectFamily(issueKind)}>Ouvrir {label}</button>}
              {issueKind === "payrollOverlap" && timeClockUrl && !examples.length && <Link className="text-xs font-semibold text-blue hover:underline"
                href={timeClockUrl()} onClick={(event) => {
                  if (!canLeave()) event.preventDefault();
                }}>Voir la Pointeuse</Link>}
              {!!examples.length && <ul className="grid w-full gap-1 text-xs text-darkBlue/75">
                {(issueKind === kind || issueKind === "payrollOverlap" ? examples : examples.slice(0, 1)).map((item, index) => {
                  const { date: day, name, startsAt, endsAt, absenceType, sessionId, shiftId } = item;
                  return <li key={index} className="flex flex-wrap items-baseline gap-x-2">
                    <span>{[formatHrDate(day), name, absenceNames[absenceType],
                      startsAt && endsAt && `${issueTime.format(new Date(startsAt))} – ${issueTime.format(new Date(endsAt))}`].filter(Boolean).join(" · ")}</span>
                    {issueKind === "absenceRules" && issueKind === kind && absenceType && <button type="button" className="font-semibold text-blue underline"
                      onClick={() => setFocusAbsence({ type: absenceType })}>Voir le payeur pour ce motif</button>}
                    {(sessionId || shiftId) && timeClockUrl && <Link className="font-semibold text-blue underline" href={timeClockUrl(item)}
                      onClick={(event) => { if (!canLeave()) event.preventDefault(); }}>Voir le service</Link>}
                  </li>;
                })}
              </ul>}
            </li>)}
          </ul>
        </section>}
        {settings && <div className="space-y-1">
          <p className="text-sm text-darkBlue/75">{hrRuleHelp[kind]?.intro}</p>
          <p className="text-xs leading-relaxed text-darkBlue/65">{hrWhereToLook[kind]}</p>
        </div>}
        {settings && overviewUrl && !overview && !overviewError && <p role="status" className="text-sm">Chargement des versions enregistrées…</p>}
        {settings && overviewError && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          <span>Impossible de charger les versions enregistrées.</span>
          <button type="button" className={tab} onClick={() => { setOverviewError(false); setOverviewRevision((version) => version + 1); }}>Réessayer</button>
        </div>}
        {settings && overview && <section aria-label={`Versions de la famille ${titles[kind]}`} className="grid gap-2 text-sm">
          {!overview.active?.[kind] && <p>{overview.missingKinds?.includes(kind) ? "À compléter. Aucune version enregistrée." : "Aucune version en vigueur actuellement."}</p>}
          {versions.length > 0 && <div className="flex flex-wrap gap-2">
            {versions.map(({ date: effect, label }) => <button key={effect} type="button" className={tab} disabled={busy}
              aria-pressed={recordedDate === (kind === "rules" ? effect.slice(0, 7) : effect)} onClick={() => {
                if (!canLeave()) return;
                setDirty(false);
                setRecordedDate(kind === "rules" ? effect.slice(0, 7) : effect);
                setDate(effect === "-" ? "" : monthInput ? effect.slice(0, 7) : effect);
              }}>{label}</button>)}
          </div>}
          {recordedDate !== null && <p role="status">Vous consultez une règle enregistrée. Choisissez une date de début pour préparer une modification.</p>}
        </section>}
        {kind === "meals" ? (
          <label className="grid gap-1 text-sm font-medium">Date des repas pris
            <select className={control} disabled={busy} value={meal ? date : ""} onChange={(event) => { if (canLeave()) { setDirty(false); setDate(event.target.value); } }}>
              <option value="">Sélectionner un jour</option>
              {editableDays.map((entry) => <option key={entry.date} value={entry.date}>
                {formatReportValue(entry.date, "date")}{entry.taken != null ? " · Saisi" : entry.due ? ` · ${entry.due} dû(s)` : ""}
              </option>)}
            </select>
          </label>
        ) : !fixed && (
          <label className={`grid min-w-0 gap-1 text-sm font-medium ${settings ? "rounded-xl bg-darkBlue/5 p-3" : ""}`}>{["rules", "leaveRules"].includes(kind) ? "Premier mois concerné" :
            ["overtime", "hoursRules"].includes(kind) ? "Première semaine concernée (lundi)" : ["clockRules", "absenceRules"].includes(kind) ? "Date d’effet" : monthInput ? "Mois de paie" :
              kind === "amendment" ? "Date d’effet" : kind === "annual" ? "Début de la période de 12 mois" : kind === "hoursEntry" ? "Date du mouvement" : "Solde à reprendre au"}
            <input className={`${control} ${settings ? "max-w-64" : ""}`} disabled={busy || balanceLookup === "pending"} type={monthInput ? "month" : "date"} value={date}
              min={kind === "variables" ? from.slice(0, 7) : undefined} max={kind === "variables" ? to.slice(0, 7) : undefined}
              onChange={(event) => { if (canLeave("Changer la date sans enregistrer vos modifications ?")) { setDirty(false); setRecordedDate(null); setDate(event.target.value); } }} />
            {hrRuleHelp[kind]?.date && <span className="text-xs font-normal text-darkBlue/70">{hrRuleHelp[kind].date}</span>}
          </label>
        )}
        {balanceLookup === "pending" && <p role="status" className="text-sm">Recherche du dernier solde enregistré…</p>}
        {balanceLookup === "failed" && <p role="alert" className="text-sm text-red">Impossible de retrouver le dernier solde. Choisissez la date du solde que vous souhaitez consulter.</p>}
        {kind === "leave" && date > today && <p role="status" className="text-sm text-darkBlue/70">Solde programmé au {formatReportValue(date, "date")}.</p>}
        {["overtime", "hoursRules"].includes(kind) && date && date !== weekMonday(date) && <HrNotice tone="warning" title="Choisissez un lundi">Sélectionnez le lundi de la première semaine concernée.</HrNotice>}
        {valid && newDated && inputDate <= today && <HrNotice title="Consultation uniquement">Choisissez une date future pour enregistrer une modification.</HrNotice>}
        {historicalWarning && <HrNotice tone={kind === "clockRules" ? "info" : "warning"}
          title={kind === "clockRules" ? "Application aux prochains pointages" : "Attention aux périodes précédentes"}>
          {historicalWarning}{kind !== "clockRules" && " Les fichiers déjà téléchargés conservent leurs valeurs."}
        </HrNotice>}
        {valid && <InputFields key={`${kind}:${inputDate}`} url={`${baseUrl}/${kind}/${inputDate}`} kind={kind} date={inputDate} meal={meal} nextMeal={nextMeal}
          focusAbsence={focusAbsence}
          readOnly={recordedDate !== null || (newDated && inputDate <= today)} onBusy={setBusy} onDirty={setDirty}
          onSaved={(nextDate) => {
            if (nextDate) setDate(nextDate);
            if (settings) setOverviewRevision((version) => version + 1);
            onSaved({ keepOpen: settings || Boolean(nextDate) });
          }} />}
      </div>
    </dialog>
  );
}
