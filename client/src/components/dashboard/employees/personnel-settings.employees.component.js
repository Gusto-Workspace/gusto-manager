import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import axios from "axios";
import { CalendarOff, Clock3, Settings2 } from "lucide-react";
import frenchPlanning from "../../../../public/locales/fr/planning.json";
import CatalogHeader from "../_shared/catalog-header.dashboard.component";
import SettingHelp from "../_shared/setting-help.dashboard.component";
import { directoryPath } from "./employee-directory.utils.mjs";
import { parisPlanningDateKey } from "./planning-grid.utils.mjs";
import { formatReportValue } from "./personnel-report.utils.mjs";
import { LeaveBackfillForm } from "./personnel-report-input.employees.component";
import { formatHrMinutes, mealAmountHelp } from "./personnel-rule-fields.mjs";
import { overtimeHelpExamples, settingsExamples, settingsHelp } from "./personnel-settings-help.mjs";

const input = "min-h-10 w-full min-w-0 max-w-72 rounded-lg border border-darkBlue/20 bg-white px-3 py-1.5 text-sm disabled:bg-lightGrey disabled:text-darkBlue/60";
const timeInput = `${input} h-10 !py-0 [&::-webkit-datetime-edit]:!leading-normal`;
const button = "inline-flex min-h-10 items-center justify-center rounded-lg border border-darkBlue/20 bg-white px-3 py-1.5 text-sm font-semibold hover:bg-lightGrey disabled:opacity-50";
const primary = "inline-flex min-h-10 items-center justify-center rounded-lg bg-blue px-4 py-1.5 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-50";
const menu = [
  ["rules", "Règles et compteurs", Settings2],
  ["absence", "Absences", CalendarOff],
  ["clock", "Pointeuse", Clock3],
];
const ruleTabs = [["general", "Règles"], ["counters", "Compteurs"], ["report", "Règles du rapport"]];
const clockBoundaries = [["clocked", "Heure pointée"], ["planned", "Heure prévue"]];
const labels = {
  convention: "Convention collective", overtime: "Majorations", clockRules: "Pointeuse",
  rules: "Repas", absenceRules: "Absences", leaveRules: "Congés payés", hoursRules: "Compteur d’heures",
};
const defaults = {
  clockRules: { paidBreaks: false },
  overtime: { enabled: false, source: "hybrid", ordinary: 35, firstEnd: 43, secondEnd: 44, firstRate: 25, secondRate: 50, lastRate: 50,
    complementBand: 10, complementFirstRate: 10, complementLastRate: 25, workdays: 5, creditedAbsences: [], weekdays: null,
    paidLeaveDays: null, nightStart: "22:00", nightEnd: "07:00", nightRate: null, sundayRate: null, holidayRate: null,
    planningAttribution: null, plannedNightGross: false, countHolidays: false, structuralMonthly: false },
  rules: { mode: null, basis: "service", quantity: null, amount: null, criteria: null, takenCriteria: null, employeeIds: null },
  leaveRules: { referenceMonth: 6, unit: "businessDays", excludeHolidays: true, preserveCarry: true, assimilated: [], weekdays: null },
  absenceRules: { categories: {} },
  hoursRules: { enhanced: false },
};
const months = Array.from({ length: 12 }, (_, index) => [index + 1,
  new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, index, 1)))]);
const weekdayNames = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
const absenceNames = frenchPlanning.absenceTypes;
const absenceTypes = Object.keys(absenceNames).filter((key) => key !== "unspecified");
const absenceGroups = [["", "Absences à configurer"], ["employer", "Absences indemnisées par l’employeur"],
  ["thirdParty", "Absences indemnisées par un tiers"], ["unpaid", "Absences non indemnisées"], ["neutral", "Absences neutres"]];
const payerOptions = [["", "À renseigner"], ["employer", "Employeur"], ["thirdParty", "Tiers"],
  ["unpaid", "Non indemnisée"], ["neutral", "Neutre"]];
const absenceFieldLabels = {
  leave: "Permet l’acquisition de congés",
  meal: "Indemnité compensatrice",
  requestable: "Peut être demandée par l’employé",
  overtime: "Déclenche des heures supplémentaires",
};
const absenceColumns = [["Activer", "absenceEnabled"], ["Type d’absence"], ["Indemnisation", "absencePayer"],
  [absenceFieldLabels.leave, "absenceLeave"], [absenceFieldLabels.meal, "absenceMeals"],
  [absenceFieldLabels.requestable, "absenceRequestable"], [absenceFieldLabels.overtime, "absenceOvertime"]];

function Switch({ name, value, onChange, disabled }) {
  return <input type="checkbox" role="switch" aria-label={name} checked={Boolean(value)} disabled={disabled}
    onChange={(event) => onChange(event.target.checked)}
    className="relative h-6 w-11 shrink-0 cursor-pointer appearance-none rounded-full bg-darkBlue/25 after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-white checked:bg-blue checked:after:translate-x-5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue disabled:opacity-50" />;
}

function HelpLabel({ label, help }) {
  const text = typeof help === "string";
  const example = text && settingsExamples[help];
  return <div className="inline-flex items-center gap-1">{label}
    {help && <SettingHelp label={label}>
      {text ? <p>{settingsHelp[help] || help}</p> : help}
      {example && <p><strong>Exemple.</strong> {example}</p>}
    </SettingHelp>}
  </div>;
}

function Row({ label, help, example, children }) {
  return <div className="grid items-center gap-2 border-b border-darkBlue/10 py-3 last:border-0 midTablet:grid-cols-2 midTablet:gap-5">
    <div className="min-w-0 text-sm font-medium"><HelpLabel label={label} help={help} /></div>
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {children}
      {example && <p className="w-full text-xs text-darkBlue/70">{example}</p>}
    </div>
  </div>;
}

function SectionTitle({ children }) {
  return <h3 className="mt-6 border-b border-darkBlue/10 pb-2 text-base font-semibold">{children}</h3>;
}

function Dropdown({ name, value, options, onChange, numeric = false, ...props }) {
  return <select {...props} aria-label={name} className={input} value={value ?? ""}
    onChange={(event) => onChange(event.target.value === "" ? null : numeric ? Number(event.target.value) : event.target.value)}>
    {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
  </select>;
}

function Numeric({ name, value, onChange, min = 0, max = 500, step = 1, ...props }) {
  return <input {...props} type="number" aria-label={name} min={min} max={max} step={step} value={value ?? ""} className={input}
    onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))} />;
}

function ReferenceWorkdays({ value, change }) {
  const selected = value.weekdays;
  if (!selected) return <>
    <Dropdown name="Nombre de jours travaillés de référence" value={value.workdays} numeric
      options={[3, 4, 5, 6, 7].map((count) => [count, `${count} jours par semaine`])} onChange={(workdays) => change({ workdays })} />
    <button type="button" className="text-sm font-medium text-blue underline"
      onClick={() => change({ weekdays: weekdayNames.slice(0, value.workdays).map((_, index) => index + 1) })}>
      Choisir les jours
    </button>
  </>;
  return <>
    <div role="group" aria-label="Jours travaillés de référence" className="flex flex-wrap gap-2">
      {weekdayNames.map((name, index) => {
        const day = index + 1;
        return <label key={day} className="inline-flex items-center gap-1.5 rounded-lg border border-darkBlue/15 px-2 py-1 text-sm">
          <input type="checkbox" checked={selected.includes(day)} onChange={(event) => {
            const weekdays = event.target.checked ? [...selected, day].sort((a, b) => a - b) : selected.filter((item) => item !== day);
            change({ workdays: weekdays.length, weekdays });
          }} />{name}
        </label>;
      })}
    </div>
    <button type="button" className="text-sm font-medium text-blue underline" disabled={value.workdays < 3}
      onClick={() => change({ weekdays: null })}>Utiliser le nombre de jours uniquement</button>
  </>;
}

function OvertimeBands({ title, help, thresholdLabel, value, change, lines }) {
  return <table aria-label={title} className="my-4 w-full table-fixed text-left text-sm">
    <caption className="pb-2 text-left font-semibold"><HelpLabel label={title} help={help} /></caption>
    <thead className="border-b border-darkBlue/15">
      <tr><th className="w-2/5 p-2" scope="col">Tranche</th><th className="p-2" scope="col">{thresholdLabel}</th>
        <th className="p-2" scope="col">Taux (%)</th></tr>
    </thead>
    <tbody>{lines.map(([name, end, rate, limit]) => <tr key={name} className="border-b border-darkBlue/10">
      <th className="p-2 font-medium" scope="row">{name}</th>
      <td className="p-2">{end ? <Numeric name={`${title} · ${name} · ${thresholdLabel}`} value={value[end]}
        min={limit === 168 ? 1 : 0} max={limit} required onChange={(number) => change({ [end]: number })} /> : "—"}</td>
      <td className="p-2">{rate ? <Numeric name={`${title} · ${name} · Taux (%)`} value={value[rate]}
        required onChange={(number) => change({ [rate]: number })} /> : "—"}</td>
    </tr>)}</tbody>
  </table>;
}

function WeeklyPremiumHelp({ example, partTime = false }) {
  return <>
    <p>{partTime ? settingsHelp.partTime : settingsHelp.fullTime}</p>
    {example && <>
      <p><strong>Exemple avec les réglages affichés.</strong> Un salarié sous contrat de <strong>{formatHrMinutes(example.base)}</strong> travaille <strong>{formatHrMinutes(example.worked)}</strong> dans la semaine.</p>
      <ul className="list-disc space-y-0.5 pl-4">
        <li><strong>{formatHrMinutes(example.base)}</strong> normales.</li>
        {example.bands.map(([duration, rate], index) => duration > 0 && <li key={index}>
          <strong>{formatHrMinutes(duration)}</strong> {partTime ? "complémentaires" : "supplémentaires"} à <strong>{rate} %</strong>.
        </li>)}
      </ul>
    </>}
    {partTime && <p>Si les heures retenues atteignent le seuil du temps plein, Gusto les signale à vérifier.</p>}
  </>;
}

function StructuralHoursHelp({ example }) {
  return <>
    <p>{settingsHelp.structural}</p>
    {example && <p><strong>Exemple avec les réglages affichés.</strong> Un contrat de <strong>{formatHrMinutes(example.contract)}</strong> comprend <strong>{formatHrMinutes(example.base)}</strong> normales et <strong>{formatHrMinutes(example.weekly)}</strong> supplémentaires structurelles par semaine.</p>}
    <p><strong>Activé.</strong> Gusto multiplie les heures structurelles hebdomadaires par 52 ÷ 12 pour un mois civil complet couvert par le contrat, avec un volume contractuel et une règle de majoration stables.
      {example && <> Dans cet exemple, cela donne <strong>{formatReportValue(example.monthly / 60, "number")} h</strong> structurelles par mois.</>}
    </p>
    <p><strong>Désactivé.</strong> {settingsHelp.structuralProration} Par exemple, 4 h par semaine réparties sur cinq jours de référence donnent <strong>18 h 24</strong> pour un mois qui contient 23 de ces jours.</p>
    <p>Cette répartition s’applique aussi si le rapport ou le contrat couvre une partie du mois, ou si le volume ou la règle change en cours de mois. En régime annualisé, les règles du cycle s’appliquent.</p>
    <p>Les heures effectuées au-delà du contrat{example && <> de {formatHrMinutes(example.contract)}</>} apparaissent séparément comme <strong>heures supplémentaires exceptionnelles</strong>.</p>
  </>;
}

function Overtime({ value, change, convention }) {
  const examples = overtimeHelpExamples(value);
  return <>
    <SectionTitle>Temps de travail et majorations</SectionTitle>
    {convention === "1979" && value.enabled
      ? <Row label="Calcul des majorations" help="overtime"><span className="text-sm">Actif · Convention HCR</span></Row>
      : <Row label="Calcul des majorations" help="overtime">
        <Switch name="Calcul des majorations" value={value.enabled} onChange={(enabled) => change({ enabled })} />
      </Row>}
    {value.enabled && <>
      <Row label="Source des heures" help="source"><Dropdown name="Source des heures" value={value.source}
        options={[["hybrid", "Planning et pointages validés"], ["validated", "Pointages validés"], ["planning", "Planning"]]}
        onChange={(source) => change({ source, ...(source !== "planning" && { planningAttribution: null }) })} /></Row>
      <OvertimeBands title="Heures supplémentaires" help={<WeeklyPremiumHelp example={examples.fullTime} />} thresholdLabel="Fin (h / sem.)" value={value} change={change}
        lines={[["Heures normales", "ordinary", null, 168], ["Première tranche", "firstEnd", "firstRate", 168],
          ["Deuxième tranche", "secondEnd", "secondRate", 168], ["Au-delà", null, "lastRate"]]} />
      <OvertimeBands title="Heures complémentaires" help={<WeeklyPremiumHelp example={examples.partTime} partTime />} thresholdLabel="Fin (% du contrat)" value={value} change={change}
        lines={[["Première tranche", "complementBand", "complementFirstRate", 100], ["Au-delà", null, "complementLastRate"]]} />
      <Row label="Mensualiser les heures supplémentaires structurelles" help={<StructuralHoursHelp example={examples.structural} />}>
        <Switch name="Mensualiser les heures supplémentaires structurelles" value={value.structuralMonthly} onChange={(structuralMonthly) => change({ structuralMonthly })} />
      </Row>
      <SectionTitle>Nuit, dimanche et jours fériés</SectionTitle>
      <Row label="Heures de nuit" help="night">
        <div className="grid w-full min-w-0 max-w-[25rem] grid-cols-2 gap-2 mobile:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs">Début<input aria-label="Début de nuit" className={timeInput} type="time"
            value={value.nightStart || ""} onChange={(event) => change({ nightStart: event.target.value })} /></label>
          <label className="flex flex-col gap-1 text-xs">Fin<input aria-label="Fin de nuit" className={timeInput} type="time"
            value={value.nightEnd || ""} onChange={(event) => change({ nightEnd: event.target.value })} /></label>
          <label className="flex flex-col gap-1 text-xs">Taux (%)<Numeric name="Taux de nuit (%)" placeholder="À renseigner" value={value.nightRate}
            onChange={(nightRate) => change({ nightRate })} /></label>
        </div>
      </Row>
      <Row label="Majoration du dimanche (%)" help="sunday">
        <Numeric name="Majoration du dimanche (%)" value={value.sundayRate} onChange={(sundayRate) => change({ sundayRate })} />
      </Row>
      <Row label="Suivre les heures des jours fériés" help="holiday">
        <Switch name="Suivre les heures des jours fériés" value={value.countHolidays} onChange={(countHolidays) => change({ countHolidays, ...(!countHolidays && { holidayRate: null }) })} />
        {value.countHolidays && <label className="text-xs">Taux (%)
          <Numeric name="Majoration des jours fériés (%)" value={value.holidayRate} onChange={(holidayRate) => change({ holidayRate })} />
        </label>}
      </Row>
    </>}
  </>;
}

const mealModes = [["combined", "Avantage en nature et indemnité"], ["indemnities", "Indemnités"],
  ["tickets", "Titres-restaurant"], ["basket", "Prime panier"]];
const mealBases = [["service", "Par service"], ["days", "Par jour travaillé"],
  ["criteria", "Selon les horaires et la durée"], ["monthly", "Forfait mensuel"]];
const mealActivation = "Indemniser les repas de mes employés";

function ChoiceNavigation({ choices, value, onChange, label }) {
  return <div className="mb-1 mt-2 flex flex-wrap gap-2 border-b border-darkBlue/10" role="group" aria-label={label}>
    {choices.map(([key, name]) => <button key={key} type="button" aria-pressed={value === key}
      className={`relative min-h-10 px-3 text-sm font-semibold ${value === key ? "text-blue after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-blue" : "hover:text-blue"}`}
      onClick={() => onChange(key)}>{name}</button>)}
  </div>;
}

function parseMealAmount(text) {
  if (!text.trim()) return null;
  const normalized = text.trim().replace(",", ".");
  const amount = Number(normalized);
  if (/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(normalized) && amount <= 1_000_000) return amount;
  return undefined;
}

function MealRuleSummary({ basis, criteria = [], quantity, taken = false }) {
  const dependsOn = {
    service: "Des services travaillés dans le mois",
    days: "Du nombre de jours travaillés dans le mois",
    monthly: "Du mois complet",
    criteria: "Du nombre d’heures travaillées et des horaires dans le mois",
  }[basis];
  const calculatedFrom = {
    service: "Des services qui recoupent les plages de repas pendant l’ouverture du restaurant",
    days: "De la quantité fixée par journée travaillée",
    monthly: "De la quantité fixée pour le mois",
    criteria: taken ? "Des horaires auxquels vos employés travaillent, pauses exclues"
      : "Des horaires et de la durée travaillée dans la journée",
  }[basis];
  if (!dependsOn) return null;
  return <div className="space-y-3 py-3 text-sm">
    <dl className="grid gap-x-3 gap-y-1 mobile:grid-cols-[max-content_1fr]">
      <dt className="font-medium">Le calcul dépend</dt><dd>{dependsOn}</dd>
      <dt className="font-medium">Calculé en fonction</dt><dd>{calculatedFrom}</dd>
      {quantity != null && <><dt className="font-medium">{basis === "days" ? "Repas par jour travaillé" : "Repas par mois"}</dt>
        <dd>{quantity}</dd></>}
    </dl>
    {basis === "criteria" && (criteria.length ? <ol className="space-y-2">
      {criteria.map(({ start, end, minimum, maximum, quantity }, index) => <li key={index}
        className="rounded-lg border border-darkBlue/15 p-3">
        <p className="mb-1 font-semibold">Critère {index + 1}</p>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <div>
            {start && end && <p>Si mes employés travaillent entre <strong>{start}</strong> et <strong>{end}</strong>
              {end < start && " le lendemain"}</p>}
            {minimum != null && <p>Durée travaillée supérieure à <strong>{minimum} min</strong></p>}
            {maximum != null && <p>Durée travaillée inférieure à <strong>{maximum} min</strong></p>}
          </div>
          <p>Total repas <strong>{quantity ?? 1}</strong></p>
        </div>
      </li>)}
    </ol> : <p className="text-darkBlue/70">Aucun critère configuré.</p>)}
  </div>;
}

function TakenMealSettings({ criteria, editing, change }) {
  if (!editing) return <MealRuleSummary basis="criteria" criteria={criteria} taken />;
  const fieldLabel = "flex flex-col gap-1.5 text-xs";
  function update(index, field, value) {
    change(criteria.map((entry, i) => i === index ? { ...entry, [field]: value } : entry));
  }
  return <div className="space-y-3 py-3">
    <div className="text-sm font-medium"><HelpLabel label="Plages des repas pris" help="mealTaken" /></div>
    {criteria.map(({ start, end, quantity }, index) => <fieldset key={index}
      className="grid min-w-0 items-end gap-2 mobile:grid-cols-2 tablet:grid-cols-4">
      <legend className="mb-2 text-sm font-medium">Critère {index + 1}</legend>
      <label className={fieldLabel}>Début<input aria-label={`Début de la plage ${index + 1}`} className={timeInput}
        type="time" value={start || ""} onChange={(event) => update(index, "start", event.target.value)} /></label>
      <label className={fieldLabel}>Fin<input aria-label={`Fin de la plage ${index + 1}`} className={timeInput}
        type="time" value={end || ""} onChange={(event) => update(index, "end", event.target.value)} /></label>
      <label className={fieldLabel}>Quantité<Numeric name={`Repas proposés · plage ${index + 1}`} min={1} max={10}
        value={quantity} onChange={(count) => update(index, "quantity", count)} /></label>
      <button type="button" className={button} aria-label={`Retirer la plage ${index + 1}`}
        onClick={() => change(criteria.filter((_, i) => i !== index))}>Retirer</button>
    </fieldset>)}
    <button type="button" className={button} disabled={criteria.length >= 5}
      onClick={() => change([...criteria, { start: "", end: "", quantity: 1 }])}>Ajouter un critère</button>
  </div>;
}

function MealSettings({ value, change, amountDraft, setAmountDraft, invalidAmount, employees }) {
  const [detail, setDetail] = useState("due");
  const [editing, setEditing] = useState(false);
  const criteria = value.criteria || [];
  const basket = value.mode === "basket";
  const amountLabel = basket ? "Montant mensuel (€)" : "Montant unitaire (€)";
  const workforce = employees.filter((person) => person?.accountType !== "accountant" && person?._id);
  const eligible = workforce.filter((person) => value.employeeIds?.includes(String(person._id)));
  function setCriterion(index, key, result) {
    change({ criteria: criteria.map((entry, i) => i === index ? { ...entry, [key]: result } : entry) });
  }
  return <>
    <SectionTitle>Prise en charge des repas</SectionTitle>
    <Row label={mealActivation} help="meals">
      <Switch name={mealActivation} value={value.mode} onChange={(enabled) => {
        setAmountDraft(null);
        change({ mode: enabled ? "combined" : null });
      }} />
    </Row>
    {value.mode && <div className="mt-3 rounded-lg border border-darkBlue/15 p-3 mobile:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold">{mealModes.find(([mode]) => mode === value.mode)?.[1]}</h4>
        <button type="button" className={button} aria-expanded={editing}
          onClick={() => setEditing(!editing)}>{editing ? "Voir le résumé" : "Modifier les repas"}</button>
      </div>
      <Row label="Employés concernés" help="mealScope">
        {!editing ? <span className="text-sm">{value.employeeIds == null ? "Tous les salariés"
          : eligible.length === 1 ? "1 salarié sélectionné" : `${eligible.length} salariés sélectionnés`}</span> : <>
          <Dropdown name="Employés concernés" value={value.employeeIds == null ? "all" : "selected"}
            options={[["all", "Tous les salariés"], ["selected", "Choisir les salariés"]]}
            onChange={(scope) => change({ employeeIds: scope === "all" ? null : [] })} />
          {value.employeeIds && <fieldset className="w-full max-w-72 space-y-2 rounded-lg border border-darkBlue/15 p-3 text-sm">
            <legend className="px-1">Salariés sélectionnés</legend>
            {workforce.map(({ _id, firstname, lastname }) => {
              const id = String(_id);
              return <label key={id} className="flex items-center gap-2">
                <input type="checkbox" className="size-4 accent-blue" checked={value.employeeIds.includes(id)}
                  onChange={(event) => change({ employeeIds: event.target.checked
                    ? [...value.employeeIds, id] : value.employeeIds.filter((item) => item !== id) })} />
                {[firstname, lastname].filter(Boolean).join(" ")}
              </label>;
            })}
          </fieldset>}
        </>}
      </Row>
      <ChoiceNavigation choices={[["due", "Repas dus"], ["taken", "Repas pris"]]} value={detail}
        onChange={setDetail} label="Règle de repas" />
      {detail === "taken" ? value.mode === "combined"
        ? <TakenMealSettings criteria={value.takenCriteria || []} editing={editing}
          change={(windows) => change({ takenCriteria: windows.length ? windows : null })} />
        : <p className="py-3 text-sm text-darkBlue/70">Les repas pris sont suivis en mode avantage en nature et indemnité.</p>
        : !editing ? <>
        {!basket && <MealRuleSummary basis={value.basis} criteria={criteria}
          quantity={["days", "monthly"].includes(value.basis) ? value.quantity : null} />}
        <Row label={amountLabel} help={mealAmountHelp(value.mode)}>
          <span className="text-sm">{value.amount == null ? "À renseigner" : new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(value.amount)}</span>
        </Row>
      </> : <>
      <Row label="Mode de prise en charge" help="mealMode"><Dropdown name="Mode de prise en charge" value={value.mode}
        options={mealModes} onChange={(mode) => {
          if (mode === "basket" || basket) {
            setAmountDraft(null);
            change({ mode, amount: null });
          } else change({ mode });
        }} /></Row>
      {!basket && <Row label="Calcul des repas dus" help="mealBasis"><Dropdown name="Calcul des repas dus" value={value.basis}
        options={mealBases}
        onChange={(basis) => change({ basis })} /></Row>}
      {!basket && ["days", "monthly"].includes(value.basis) && <Row label="Nombre de repas dus"
        help={value.basis === "monthly" ? "Quantité due quand la période couvre le mois entier." : "Quantité due par journée travaillée, même avec plusieurs services."}>
        <Numeric name="Nombre de repas dus" value={value.quantity} max={310} required onChange={(quantity) => change({ quantity })} />
      </Row>}
      {!basket && value.basis === "criteria" && <div className="space-y-2 py-3">
        <div className="text-sm font-medium"><HelpLabel label="Critères horaires et de durée" help="mealCriteria" /></div>
        {criteria.map((criterion, index) => <fieldset key={index} className="grid min-w-0 gap-2 mobile:grid-cols-2 tablet:grid-cols-4">
          <legend className="text-sm font-medium">Critère {index + 1}</legend>
          <label className="text-xs">Début<input aria-label={`Début du critère ${index + 1}`} className={input} type="time" value={criterion.start || ""}
            onChange={(event) => setCriterion(index, "start", event.target.value || null)} /></label>
          <label className="text-xs">Fin<input aria-label={`Fin du critère ${index + 1}`} className={input} type="time" value={criterion.end || ""}
            onChange={(event) => setCriterion(index, "end", event.target.value || null)} /></label>
          <label className="text-xs">Durée minimale (min)<Numeric name={`Durée minimale du critère ${index + 1}`} value={criterion.minimum} max={1500}
            onChange={(number) => setCriterion(index, "minimum", number)} /></label>
          <label className="text-xs">Durée maximale (min)<Numeric name={`Durée maximale du critère ${index + 1}`} value={criterion.maximum} max={1500}
            onChange={(number) => setCriterion(index, "maximum", number)} /></label>
          <button type="button" className={button}
            onClick={() => change({ criteria: criteria.length === 1 ? null : criteria.filter((_, i) => i !== index) })}>Retirer ce critère</button>
        </fieldset>)}
        <button type="button" className={button} disabled={criteria.length === 5} onClick={() => change({
          criteria: [...criteria, { start: null, end: null, minimum: null, maximum: null }],
        })}>Ajouter un critère</button>
      </div>}
      <Row label={amountLabel} help={mealAmountHelp(value.mode)}>
        <input aria-label="Montant des repas (€)" aria-invalid={invalidAmount || undefined}
          className={input} inputMode="decimal" type="text" value={amountDraft ?? String(value.amount ?? "").replace(".", ",")}
          onChange={(event) => {
            const text = event.target.value;
            const amount = parseMealAmount(text);
            setAmountDraft(text);
            if (amount !== undefined) change({ amount });
          }} />
      </Row>
      </>}
    </div>}
  </>;
}

function Counters({ leave, hours, change, backfill, setBackfill, endpoint }) {
  return <>
    <SectionTitle>Congés payés</SectionTitle>
    <Row label="Suivre les congés payés dans Gusto" help="leaveCounter"><Switch name="Suivre les congés payés dans Gusto" value={leave.enabled}
      onChange={(enabled) => change("leaveRules", { enabled })} /></Row>
    {leave.enabled && <>
      <Row label="Unité de décompte" help="leaveUnit"><Dropdown name="Unité de décompte" value={leave.unit}
        options={[["businessDays", "Jours ouvrables"], ["workdays", "Jours ouvrés"]]}
        onChange={(unit) => change("leaveRules", { unit, weekdays: null })} /></Row>
      <Row label="Début de la période d’acquisition" help="leavePeriod"><Dropdown name="Début de la période d’acquisition" numeric value={leave.referenceMonth} options={months}
        onChange={(referenceMonth) => change("leaveRules", { referenceMonth })} /></Row>
      <Row label="Exclure les jours fériés du décompte" help="leaveHolidays"><Switch name="Exclure les jours fériés du décompte" value={leave.excludeHolidays}
        onChange={(excludeHolidays) => change("leaveRules", { excludeHolidays })} /></Row>
      <Row label="Conserver les reliquats reportables" help="leaveCarry"><Switch name="Conserver les reliquats reportables" value={leave.preserveCarry}
        onChange={(preserveCarry) => change("leaveRules", { preserveCarry })} /></Row>
    </>}
    <Link href={directoryPath} className="mt-2 inline-flex text-sm font-medium text-blue underline">Gérer les soldes dans les fiches salariés</Link>
    <details className="my-4 text-sm">
      <summary className="cursor-pointer font-medium">Reprendre un mois de congés antérieur</summary>
      <div className="mt-2 max-w-md"><input type="month" className={input} aria-label="Mois de congés à reprendre"
        value={backfill} onChange={(event) => setBackfill(event.target.value)} /></div>
    </details>
    <SectionTitle>Récupération des heures</SectionTitle>
    <Row label="Suivre le compteur d’heures" help="hoursCounter"><Switch name="Suivre le compteur d’heures" value={hours.enabled}
      onChange={(enabled) => change("hoursRules", { enabled })} /></Row>
    {hours.enabled && <Row label="Inclure les majorations dans le solde de récupération" help="hoursEnhanced">
      <Switch name="Inclure les majorations dans le solde de récupération" value={hours.enhanced}
        onChange={(enhanced) => change("hoursRules", { enhanced })} />
    </Row>}
    {backfill && <LeaveBackfillForm key={backfill} baseUrl={endpoint} month={backfill} onBusy={() => {}} onDirty={() => {}}
      onSaved={() => setBackfill("")} />}
  </>;
}

function GuaranteedHolidays({ dates, calendar, onChange }) {
  const currentYear = Number(parisPlanningDateKey(new Date()).slice(0, 4));
  const [year, setYear] = useState(currentYear);
  const selected = dates.filter((date) => date.startsWith(`${year}-`));
  return <details className="mt-4 border-t border-darkBlue/10 pt-3 text-sm">
    <summary className="cursor-pointer font-semibold">Jours fériés garantis HCR</summary>
    <p className="my-3 text-darkBlue/70">Pour un établissement permanent, choisissez les jours garantis. Le 1er Mai suit ses propres règles.</p>
    <label className="mb-3 grid gap-1">
      Calendrier applicable à l’établissement
      <select className={input} value={calendar} onChange={(event) => onChange({ holidayCalendar: event.target.value })}>
        {[["france", "National"], ["alsaceMoselle", "Alsace-Moselle"], ["alsaceMoselleGoodFriday", "Alsace-Moselle avec Vendredi saint applicable"],
          ["guadeloupe", "Guadeloupe"], ["guyane", "Guyane"], ["martinique", "Martinique"], ["mayotte", "Mayotte"],
          ["reunion", "La Réunion"], ["saintBarthelemy", "Saint-Barthélemy"], ["saintMartin", "Saint-Martin"]]
          .map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select>
    </label>
    <label className="grid gap-1">
      Année du calendrier
      <select className={input} value={year} onChange={(event) => setYear(Number(event.target.value))}>
        {[currentYear, currentYear + 1].map((item) => <option key={item} value={item}>{item}</option>)}
      </select>
    </label>
    <div className="mt-3 grid gap-2 midTablet:grid-cols-3">
      {Array.from({ length: 6 }, (_, index) => <label key={index} className="grid gap-1">
        Jour garanti {index + 1}
        <input type="date" className={input} min={`${year}-01-01`} max={`${year}-12-31`} value={selected[index] || ""}
          onChange={(event) => {
            const date = event.target.value;
            const next = dates.filter((item) => item !== selected[index]);
            if (date && !next.includes(date)) next.push(date);
            onChange({ guaranteedHolidays: next.sort() });
          }} />
      </label>)}
    </div>
  </details>;
}

function AbsenceSettings({ rules, change }) {
  const categories = rules.absenceRules.categories;
  const payerFocus = useRef(null);
  useEffect(() => {
    if (!payerFocus.current) return;
    document.getElementById(payerFocus.current)?.focus();
    payerFocus.current = null;
  }, [categories]);
  function updateCategory(type, changes) {
    change("absenceRules", { categories: { ...categories, [type]: { payer: null, meal: null, ...categories[type], ...changes } } });
  }
  function include(kind, field, type, enabled) {
    const previous = rules[kind][field] || [];
    change(kind, { [field]: enabled ? [...new Set([...previous, type])] : previous.filter((entry) => entry !== type) });
  }
  const payerOf = (type) => categories[type]?.payer ?? (type === "weekly_rest" ? "neutral" : "");
  const field = "col-span-2 min-w-0 desktop:table-cell desktop:p-2";
  const mobileLabel = "mb-1 block text-xs font-medium desktop:hidden";

  return <>
    <details className="mt-3 text-sm desktop:hidden">
      <summary className="cursor-pointer font-medium">Aide sur les réglages</summary>
      <dl className="mt-2 space-y-2">
        {absenceColumns.filter(([, help]) => help).map(([label, help]) => <div key={help}>
          <dt className="font-medium">{label}</dt>
          <dd className="text-darkBlue/80">{settingsHelp[help]}</dd>
        </div>)}
      </dl>
    </details>
    {absenceGroups.map(([payer, title]) => {
    const types = absenceTypes.filter((type) => payerOf(type) === payer);
    return <section key={title} className="mt-5">
      <h3 className="mb-1 text-base font-semibold">{title}</h3>
      {types.length === 0 ? <p className="py-2 text-sm text-darkBlue/60">Aucun motif</p> : <div className="desktop:overflow-x-auto">
        <table role="table" aria-label={title} className="block w-full text-left text-sm desktop:table">
          <thead className="hidden desktop:table-header-group"><tr className="border-b border-darkBlue/15">
            {absenceColumns.map(([label, help]) => <th key={label} className={help === "absencePayer" ? "min-w-36 p-2" : "p-2"} scope="col">
              <HelpLabel label={label} help={help} />
            </th>)}
          </tr></thead>
          <tbody role="rowgroup" className="grid gap-3 pt-2 midTablet:grid-cols-2 desktop:table-row-group">{types.map((type) => {
            const label = absenceNames[type];
            const item = categories[type];
            const rest = type === "weekly_rest";
            const payerId = `absence-payer-${type}`;
            return <tr key={type} role="row" className="grid grid-cols-4 items-start gap-3 rounded-lg border border-darkBlue/10 p-3 desktop:table-row desktop:rounded-none desktop:border-x-0 desktop:border-t-0">
              <td role="cell" className="col-start-4 row-start-1 justify-self-end desktop:table-cell desktop:p-2">
                <span className={mobileLabel}>Activer</span><Switch name={`Activer · ${label}`} value={item?.enabled !== false}
                onChange={(enabled) => updateCategory(type, { enabled })} /></td>
              <th role="rowheader" scope="row" className="col-span-3 col-start-1 row-start-1 self-center text-left font-semibold desktop:table-cell desktop:p-2 desktop:font-medium">{label}</th>
              <td role="cell" className={`${field} col-span-full`}><label htmlFor={payerId} className={mobileLabel}>Indemnisation</label>
                <Dropdown id={payerId} name={`Indemnisation · ${label}`} value={payerOf(type)} disabled={rest}
                options={payerOptions}
                onChange={(payer) => {
                  payerFocus.current = payerId;
                  updateCategory(type, { payer });
                }} /></td>
              <td role="cell" className={field}><span className={mobileLabel}>{absenceFieldLabels.leave}</span>
                <Switch name={`${absenceFieldLabels.leave} · ${label}`} disabled={!rules.leaveRules.enabled || type === "sick_leave" || rest}
                value={type === "sick_leave" || rules.leaveRules.assimilated?.includes(type)}
                onChange={(enabled) => include("leaveRules", "assimilated", type, enabled)} /></td>
              <td role="cell" className={field}><span className={mobileLabel}>{absenceFieldLabels.meal}</span>
                <Numeric name={`${absenceFieldLabels.meal} · ${label}`} value={item?.meal} max={10} disabled={rest}
                onChange={(meal) => updateCategory(type, { meal })} /></td>
              <td role="cell" className={field}><span className={mobileLabel}>{absenceFieldLabels.requestable}</span>
                <Switch name={`${absenceFieldLabels.requestable} · ${label}`} disabled={item?.enabled === false}
                value={item?.enabled !== false && item?.requestable !== false}
                onChange={(requestable) => updateCategory(type, { requestable })} /></td>
              <td role="cell" className={field}><span className={mobileLabel}>{absenceFieldLabels.overtime}</span>
                <Switch name={`${absenceFieldLabels.overtime} · ${label}`} disabled={!rules.overtime.enabled || rest}
                value={rules.overtime.creditedAbsences?.includes(type)}
                onChange={(enabled) => include("overtime", "creditedAbsences", type, enabled)} /></td>
            </tr>;
          })}</tbody>
        </table>
    </div>}
    </section>;
    })}
  </>;
}

function exampleTime(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function roundedMinutes(minutes, step) {
  return step ? Math.round(minutes / step) * step : minutes;
}

function ClockSettings({ value, change }) {
  const groups = [
    ["Arrivée", 9 * 60, [["earlyIn", "Arrivée en avance", -8], ["lateIn", "Arrivée en retard", 12]]],
    ["Départ", 19 * 60, [["earlyOut", "Départ en avance", -8], ["lateOut", "Départ plus tard", 12]]],
  ];
  const pauseNames = [["clocked", "Pause pointée"], ["plannedMinimum", "Pause prévue comme minimum"],
    ["plannedFallback", "Pause pointée ou prévue à défaut"]];
  const pauseExample = value.pause === "plannedMinimum"
    ? "Pause prévue 30 min, pointée 20 min · 30 min retenues."
    : value.pause === "plannedFallback" ? "Pause prévue 30 min, aucune pause pointée · 30 min retenues."
      : "Pause prévue 30 min, pointée 20 min · 20 min retenues.";
  return <>
    {groups.map(([title, planned, cases]) => <section key={title}>
      <SectionTitle>{title}</SectionTitle>
      {cases.map(([key, label, offset]) => {
        const clocked = planned + offset;
        const retained = value[key] === "planned" ? planned : roundedMinutes(clocked, value.roundMinutes);
        return <Row key={key} label={label} help="clockBoundary"
          example={`Prévu ${exampleTime(planned)}, pointé ${exampleTime(clocked)} · ${exampleTime(retained)} retenue.`}>
          <Dropdown name={label} value={value[key]} options={clockBoundaries} onChange={(option) => change({ [key]: option })} />
        </Row>;
      })}
    </section>)}
    <SectionTitle>Arrondis</SectionTitle>
    <Row label="Arrondi des heures pointées" help="clockRound"
      example={`Heure pointée à 09:12 · ${exampleTime(roundedMinutes(552, value.roundMinutes))} retenue.`}>
      <Dropdown name="Arrondi des heures pointées" numeric value={value.roundMinutes}
        options={[0, 5, 10, 15, 30].map((n) => [n, n ? n + " minutes" : "Sans arrondi"])} onChange={(roundMinutes) => change({ roundMinutes })} /></Row>
    <SectionTitle>Pause</SectionTitle>
    <Row label="Pause retenue" help="clockPause" example={pauseExample}>
      <Dropdown name="Pause retenue" value={value.pause} options={pauseNames} onChange={(pause) => change({ pause })} />
    </Row>
    <SectionTitle>Pointeuse tablette</SectionTitle>
    <Row label="Pointage sur tablette" help="clockTablet"><span className="text-sm">Code PIN et signature</span></Row>
    <SectionTitle>Gestion des appareils</SectionTitle>
    <Link href={`${directoryPath}/time-clock`} className="mt-3 inline-flex text-sm font-semibold text-blue underline">Gérer les tablettes dans la Pointeuse</Link>
  </>;
}

function formValues(state) {
  return Object.fromEntries(Object.entries(defaults).map(([kind, fallback]) => {
    const saved = state.rules[kind];
    return [kind, { ...fallback, ...saved, ...(["leaveRules", "hoursRules"].includes(kind) &&
      { enabled: Boolean(saved?.startMonth || saved?.start) }) }];
  }));
}

export default function PersonnelSettings({ restaurantId, employees = [] }) {
  const router = useRouter();
  const endpoint = `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${restaurantId}/hr-configuration`;
  const reportEndpoint = `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${restaurantId}/employees/reports/inputs`;
  const [section, setSection] = useState("rules");
  const [ruleTab, setRuleTab] = useState("general");
  const [state, setState] = useState(null);
  const [updates, setUpdates] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [confirmation, setConfirmation] = useState(null);
  const [backfill, setBackfill] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [amountDraft, setAmountDraft] = useState(null);

  useEffect(() => {
    if (router.query.section === "absence" || router.query.section === "clock") setSection(router.query.section);
    if (["counters", "report"].includes(router.query.section)) {
      setSection("rules");
      setRuleTab(router.query.section);
    }
  }, [router.query.section]);
  useEffect(() => {
    const controller = new AbortController();
    axios.get(endpoint, { signal: controller.signal }).then(({ data }) => setState(data)).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.response?.data?.message || "Impossible de charger les paramètres RH.");
    });
    return () => controller.abort();
  }, [endpoint, attempt]);

  const rules = state ? { ...formValues(state), ...Object.fromEntries(Object.entries(updates).filter(([kind]) => kind !== "convention")) } : null;
  const convention = Object.hasOwn(updates, "convention") ? updates.convention : state?.convention;
  const dirty = Object.keys(updates).length > 0;
  const invalidMealAmount = amountDraft !== null && parseMealAmount(amountDraft) === undefined;
  const tooFewWorkdays = Boolean(updates.overtime && updates.overtime.workdays < 3);
  const plannedPause = rules?.overtime.plannedPause;
  const invalidPause = Boolean(plannedPause && (!Number.isInteger(plannedPause.afterMinutes) || plannedPause.afterMinutes < 1 ||
    plannedPause.afterMinutes > 1440 || !Number.isInteger(plannedPause.durationMinutes) || plannedPause.durationMinutes < 1 ||
    plannedPause.durationMinutes >= plannedPause.afterMinutes));
  const invalid = invalidMealAmount || tooFewWorkdays || invalidPause;
  function change(kind, values) {
    setSaved("");
    setConfirmation(null);
    setUpdates((previous) => ({ ...previous, [kind]: { ...rules[kind], ...values } }));
  }
  function chooseConvention(value) {
    if (value === convention) return;
    if (value === "1979" && (state.rules.overtime || state.rules.leaveRules || updates.overtime || updates.leaveRules) &&
        !window.confirm("Appliquer les valeurs HCR aux seuils, taux et références de congés ? Vous pourrez les vérifier avant d’enregistrer.")) return;
    setSaved("");
    setConfirmation(null);
    if (value !== "1979") return setUpdates((previous) => ({ ...previous, convention: value }));
    const model = state.hcr.families;
    const categories = rules.absenceRules.categories;
    const absenceDefaults = Object.entries(model.absenceRules.reference || {}).filter(([type]) => !categories[type]?.payer);
    setUpdates((previous) => ({ ...previous, convention: value,
      overtime: { ...rules.overtime, ...model.overtime.reference, enabled: true, countHolidays: true,
        nightStart: "22:00", nightEnd: "07:00", nightRate: rules.overtime.nightRate ?? 0,
        creditedAbsences: [...new Set([...rules.overtime.creditedAbsences, "paid_leave"])] },
      leaveRules: { ...rules.leaveRules, ...(!rules.leaveRules.enabled && { referenceMonth: model.leaveRules.reference.referenceMonth }),
        enabled: true, assimilated: [...new Set([...rules.leaveRules.assimilated, ...model.leaveRules.reference.assimilated])] },
      ...(absenceDefaults.length > 0 && {
        absenceRules: { categories: { ...categories, ...Object.fromEntries(absenceDefaults.map(([type, payer]) =>
          [type, { meal: null, ...categories[type], payer }])) } },
      }),
    }));
  }

  async function save(futureChoice) {
    if (busy || !dirty || invalid) return;
    setBusy(true);
    setError("");
    try {
      const { data } = await axios.put(endpoint, { updates, revision: state.revision, confirmation: confirmation?.stamp, futureChoice });
      if (data.requiresConfirmation) {
        setConfirmation(data.requiresConfirmation);
        return;
      }
      setState(data);
      setUpdates({});
      setAmountDraft(null);
      setConfirmation(null);
      const delayed = (data.delayed || []).map(({ kind, date }) =>
        `${labels[kind]} s’appliquera à partir du ${formatReportValue(date, "date")} pour protéger les données déjà traitées.`);
      const retained = data.retained?.length ? ["Les réglages déjà prévus ont été conservés à leur date d’application."] : [];
      setSaved([...delayed, ...retained].join(" ") || "Paramètres enregistrés.");
    } catch (failure) {
      setError(failure.response?.data?.message || "Impossible d’enregistrer les paramètres RH.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="grid min-w-0 gap-4">
    <CatalogHeader title="Paramètres" onBack={() => router.push(`${directoryPath}/reports`)} backLabel="Retour au Rapport RH" />
    {!state ? <div className="rounded-xl bg-white p-4 text-sm">{error
      ? <><p role="alert">{error}</p><button className={button} type="button" onClick={() => { setError(""); setAttempt(attempt + 1); }}>Réessayer</button></>
      : <p role="status">Chargement des paramètres…</p>}</div> :
      <div className="grid w-full min-w-0 items-start gap-4 tablet:grid-cols-[12rem_minmax(0,1fr)]">
        <nav className="flex flex-wrap gap-1 tablet:grid" aria-label="Rubriques des paramètres">
          {menu.map(([key, title, Icon]) => <button key={key} type="button" aria-current={section === key ? "true" : undefined}
            className={`flex min-h-10 items-center gap-2 rounded-lg px-3 text-left text-sm font-semibold ${section === key ? "bg-blue/10 text-blue" : "hover:bg-white"}`}
            onClick={() => setSection(key)}><Icon size={16} aria-hidden="true" />{title}</button>)}
        </nav>
        <div className="min-w-0 rounded-xl border border-darkBlue/10 bg-white">
          <div className="min-w-0 p-4 mobile:p-6">
            <h2 className="text-lg font-semibold">{menu.find(([key]) => key === section)[1]}</h2>
            {section === "rules" && <>
              <ChoiceNavigation choices={ruleTabs} value={ruleTab} onChange={setRuleTab} label="Règles et compteurs" />
              {ruleTab === "counters" && <Counters leave={rules.leaveRules} hours={rules.hoursRules} change={change}
                backfill={backfill} setBackfill={setBackfill} endpoint={reportEndpoint} />}
              {ruleTab === "counters" && convention === "1979" && <GuaranteedHolidays
                dates={rules.overtime.guaranteedHolidays || []} calendar={rules.overtime.holidayCalendar || "france"}
                onChange={(values) => change("overtime", values)} />}
              {ruleTab === "report" && <Overtime value={rules.overtime} convention={convention} change={(values) => change("overtime", values)} />}
              {ruleTab === "general" && <>
                <Row label="Convention collective" help="convention"><Dropdown name="Convention collective" value={convention}
                  options={[["", "À renseigner"], ["1979", "HCR · IDCC 1979"]]} onChange={chooseConvention} /></Row>
                <Row label="Jours travaillés de référence" help="workdays">
                  <ReferenceWorkdays value={rules.overtime} change={(values) => change("overtime", values)} />
                </Row>
                <Row label="Proposer une pause dans le planning" help="plannedPause">
                  <Switch name="Proposer une pause dans le planning" value={plannedPause}
                    onChange={(enabled) => change("overtime", { plannedPause: enabled ? { afterMinutes: 360, durationMinutes: 20 } : null })} />
                  {plannedPause && <div className="grid w-full gap-2 midTablet:grid-cols-2">
                    <label className="grid gap-1 text-xs">Durée du service à partir de (min)
                      <Numeric name="Durée du service à partir de (min)" value={plannedPause.afterMinutes} min={1} max={1440}
                        onChange={(afterMinutes) => change("overtime", { plannedPause: { ...plannedPause, afterMinutes } })} />
                    </label>
                    <label className="grid gap-1 text-xs">Pause proposée (min)
                      <Numeric name="Pause proposée (min)" value={plannedPause.durationMinutes} min={1} max={1439}
                        onChange={(durationMinutes) => change("overtime", { plannedPause: { ...plannedPause, durationMinutes } })} />
                    </label>
                  </div>}
                </Row>
                <Row label="Rémunérer les pauses" help="paidBreaks">
                  <Switch name="Rémunérer les pauses" value={rules.clockRules.paidBreaks}
                    onChange={(paidBreaks) => change("clockRules", { paidBreaks })} />
                </Row>
                <Row label="Prise en compte du retard" help="lateArrival">
                  <button type="button" className="text-sm font-medium text-blue underline" onClick={() => setSection("clock")}>Voir les règles d’arrivée</button>
                </Row>
                <Row label="Taux estimatif de charges patronales (%)" help="employerCharges">
                  <Numeric name="Taux estimatif de charges patronales (%)" value={rules.overtime.employerChargesPercent} min={0} max={500}
                    step={0.01} placeholder="À renseigner" onChange={(employerChargesPercent) => change("overtime", { employerChargesPercent })} />
                </Row>
                <MealSettings value={rules.rules} change={(values) => change("rules", values)}
                  amountDraft={amountDraft} setAmountDraft={setAmountDraft} invalidAmount={invalidMealAmount} employees={employees || []} />
              </>}
            </>}
            {section === "absence" && <AbsenceSettings rules={rules} change={change} />}
            {section === "clock" && <ClockSettings value={rules.clockRules} change={(values) => change("clockRules", values)} />}
          </div>
          <footer className="sticky bottom-0 flex flex-wrap items-center justify-end gap-3 border-t border-darkBlue/10 bg-white px-4 py-3">
            {invalidMealAmount && <p role="alert" className="flex-1 text-sm text-red">Saisissez un montant en euros avec deux décimales au maximum.</p>}
            {tooFewWorkdays && <p role="alert" className="flex-1 text-sm text-red">Sélectionnez au moins trois jours de référence pour l’établissement.</p>}
            {invalidPause && <p role="alert" className="flex-1 text-sm text-red">Saisissez des durées en minutes entières. La pause doit être plus courte que le seuil.</p>}
            {error && <p role="alert" className="flex-1 text-sm text-red">{error}</p>}
            {saved && <p role="status" className="flex-1 text-sm text-darkBlue/80">{saved}</p>}
            {confirmation && <div className="grid w-full gap-2 text-sm" role="group" aria-label="Confirmer les effets de l’enregistrement">
              {confirmation.past && <p>Cette modification recalculera des jours déjà renseignés dans la période ouverte.</p>}
              {confirmation.future.length > 0 && <p>Des réglages déjà prévus existent pour {confirmation.future.map((kind) => labels[kind]).join(", ")}.</p>}
              <div className="flex flex-wrap gap-2">
                <button type="button" className={button} disabled={busy} onClick={() => setConfirmation(null)}>Annuler</button>
                {confirmation.future.length ? <>
                  <button type="button" className={button} disabled={busy} onClick={() => save("keep")}>Conserver ces réglages futurs</button>
                  <button type="button" className={primary} disabled={busy} onClick={() => save("replace")}>Remplacer les réglages futurs</button>
                </> : <button type="button" className={primary} disabled={busy} onClick={() => save()}>Confirmer et enregistrer</button>}
              </div>
            </div>}
            {!confirmation && <button type="button" className={primary} disabled={busy || !dirty || invalid} onClick={() => save()}>
              {busy ? "Enregistrement…" : "Enregistrer"}
            </button>}
          </footer>
        </div>
      </div>}
  </section>;
}
