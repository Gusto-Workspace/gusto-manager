import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import axios from "axios";
import { ChevronDown, Settings2, SlidersHorizontal, Sparkles, X } from "lucide-react";
import { getAdminAuthConfig } from "../admin/_shared/utils/admin-auth.utils";
import { Comparison, compatibleDate, RuleValues } from "../admin/restaurants/hr-configuration.admin.component";
import { getAuthConfig } from "../time-clock/time-clock.utils";
import useDialogBackdrop from "../_shared/use-dialog-backdrop";
import { hrDisabledOutcome, hrExamples, hrOptionDetails, hrRuleHelp, hrWhereToLook } from "./hr-rule-help.mjs";
import { formatHrDate, formatHrMinutes, hrAbsenceGroups, hrAnswerActions, hrDependencyHints, hrDraftStepReady, hrFamilyReview, hrFieldLabels, hrGuidedQuestions, hrModelFields, hrOptions, hrOriginLabels, hrPreparedAnswers, hrProgress, hrProposedEffectMinimum, hrResumeStep, hrSections, hrSetupScreen, hrSteps, isDisabledHrRule, mealAmountHelp, mealCriterionLabels, prefillFamily, questionsFor, recordedRuleVersions } from "./hr-questionnaire.mjs";
import { HrChoiceCards, HrFieldHelp, HrNotice, HrTranches } from "./personnel-report-input.employees.component";
import planning from "../../../../public/locales/fr/planning.json";

const field = "min-h-10 w-full min-w-0 rounded-lg border border-darkBlue/20 bg-white px-3 py-1.5 text-sm";
const button = "min-h-10 rounded-lg border border-darkBlue/15 bg-white px-3 py-2 text-sm font-semibold hover:bg-darkBlue/5 disabled:opacity-50";
const primary = "min-h-10 rounded-lg bg-blue px-3 py-2 text-sm font-semibold text-white hover:bg-blue/90 disabled:opacity-50";
const closeButton = "grid size-10 shrink-0 place-items-center rounded-lg border border-darkBlue/15 bg-white hover:bg-darkBlue/5 disabled:opacity-50";
const labels = { confirmed: "Prêt à programmer", to_confirm: "Réponses à confirmer", not_applicable: "Désactivation prête à programmer", unconfigured: "À compléter" };
const absences = { ...planning.absenceTypes, reported: "Absence de pointage validée", unspecified: "Motif non précisé" };
delete absences.weekly_rest;
const payers = hrOptions.payers;
const days = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
const emptyCriterion = { start: null, end: null, minimum: null, maximum: null };
const confirmedAnswer = (value) => ({ status: "confirmed", value });
const pendingAnswer = { status: "to_confirm" };
const specialRates = ["nightRate", "sundayRate", "holidayRate"];
const emptyFamily = { mode: null, answers: {} };
const overtimeScope = "Modèle pour le décompte hebdomadaire. En cas d’annualisation ou d’accord d’aménagement du temps de travail, vérifiez les seuils et les tranches avant de retenir ces valeurs.";
const simpleActivations = {
  clockRules: ["Choisir mes réglages", "Utiliser le calcul standard"],
  overtime: ["Calculer les majorations", "Désactiver le calcul"],
  hoursRules: ["Suivre les heures à récupérer", "Ne pas suivre de solde"],
  leaveRules: ["Suivre les congés dans Gusto", "Ne pas suivre les congés dans Gusto"],
  absenceRules: ["Configurer les motifs utilisés", "Aucune règle par motif"],
  rules: ["Choisir un mode de prise en charge", "Aucune prise en charge"],
};
const simpleChoices = {
  overtime: [
    ["Quelles heures utiliser ?", ["source"]],
    ["Répartition des heures et traitement des absences", ["workdays", "weekdays", "creditedAbsences", "paidLeaveDays", "planningAttribution"]],
    ["Heures supplémentaires prévues au contrat", ["structuralMonthly"]],
  ],
  hoursRules: [["Démarrage et calcul du solde", ["start", "enhanced"]]],
  leaveRules: [
    ["Comment décompter une semaine de congé ?", ["unit", "weekdays"]],
    ["À partir de quand suivre les congés ?", ["startMonth"]],
    ["Jours fériés et report", ["excludeHolidays", "preserveCarry"]],
  ],
};
const questionnaireCopy = {
  admin: {
    title: "Configurer les paramètres RH du restaurant",
    intro: "Renseignez les informations transmises par le restaurant. Vous pouvez passer une question et y revenir plus tard.",
    schedule: "Les paramètres du restaurant prennent effet aux dates indiquées après confirmation.",
    unknown: "À confirmer avec le restaurant",
    summary: "Configuration RH de l’établissement",
    confirm: "Je confirme les règles et les dates d’effet pour cet établissement.",
    restore: "Rétablir les paramètres du restaurant qui précédaient la configuration du",
  },
  owner: {
    title: "Configuration RH guidée",
    intro: "Votre progression est sauvegardée dans le brouillon. Vous pouvez revenir sur vos réponses.",
    schedule: "Vérifiez les réponses et leurs dates de début avant de programmer les règles.",
    unknown: "Répondre plus tard",
    summary: "Récapitulatif de vos réponses",
    confirm: "Je confirme ces règles et leurs dates de début.",
    restore: "Rétablir vos paramètres qui précédaient la configuration du",
  },
};

function Choices({ options, value, onChange, label, placeholder = "Choisir une réponse" }) {
  const selected = options.findIndex((item) => Object.is(item.value, value));
  return <select aria-label={label} className={field} value={selected < 0 ? "" : selected} onChange={(event) => {
    if (event.target.value !== "") onChange(options[Number(event.target.value)].value);
  }}>
    <option value="">{placeholder}</option>
    {options.map(({ label: name }, index) => <option key={name} value={index}>{name}</option>)}
  </select>;
}

function QuestionInput({ question, answer, onValue, weekLength, compact }) {
  const { label, input } = question;
  const value = answer?.value;
  if (Array.isArray(input)) return hrOptionDetails[question.key]
    ? <HrChoiceCards fieldKey={question.key} options={input.map((item) => [item.value, item.label])} value={value} onChange={onValue}
      compact={compact && question.key !== "source"} />
    : <Choices options={input} value={value} onChange={onValue} label={label} />;
  if (input === "weekdays" || input === "absenceList") {
    const week = input === "weekdays";
    const options = week ? days.map((day, index) => [index + 1, day]) : Object.entries(absences)
      .filter(([key]) => !["unspecified", "reported"].includes(key) && (question.key !== "assimilated" || key !== "sick_leave"));
    const selected = value || [];
    return <div className="grid gap-2">
      <div className="flex flex-wrap gap-x-4 gap-y-2">{options.map(([key, name]) => <label key={key} className="flex items-center gap-1.5">
        <input type="checkbox" checked={selected.includes(key)} onChange={(event) => {
          const next = event.target.checked ? [...selected, key] : selected.filter((item) => item !== key);
          if (week && !next.length) onValue(undefined);
          else onValue(next);
        }} />{name}
      </label>)}</div>
      <button type="button" className={button} onClick={() => onValue(week ? null : [])}>
        {week ? (weekLength ? `Utiliser ${days[0].toLowerCase()} à ${days[weekLength - 1].toLowerCase()}` : "Utiliser les jours par défaut") : "Aucun motif à compter"}
      </button>
      {answer?.status === "confirmed" && value === null && <span>{weekLength ? days.slice(0, weekLength).join(", ") : "Jours définis par les réglages de la semaine"}</span>}
    </div>;
  }
  if (input === "absenceRules") {
    const configured = value || {};
    const missing = hrAbsenceGroups.flatMap(([, keys]) => keys.filter((key) => Object.hasOwn(absences, key) && !Object.hasOwn(configured, key)).map((key) => [key, absences[key]]));
    function change(kind, part, updated) {
      onValue({ ...configured, [kind]: { ...configured[kind], [part]: updated } });
    }
    return <div className="grid gap-2">
      {Object.entries(configured).map(([kind, row]) => <div key={kind} className="grid min-w-0 gap-2 rounded-lg border border-darkBlue/10 p-3 midTablet:grid-cols-3">
        <strong>{absences[kind]}</strong>
        <label>Payeur à afficher dans le Rapport RH
          <select className={field} aria-label={`Payeur à afficher dans le Rapport RH · ${absences[kind]}`} value={row.payer ?? ""}
            onChange={(event) => change(kind, "payer", event.target.value || null)}>
            <option value="">À confirmer</option>
            {Object.entries(payers).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select>
        </label>
        <label>Repas maintenus par jour d’absence
          <input className={field} type="number" min="0" max="10" step="1" value={row.meal ?? ""}
            onChange={(event) => {
              if (event.target.validity.valid) change(kind, "meal", event.target.value === "" ? null : Number(event.target.value));
            }} />
        </label>
        <button type="button" className="justify-self-start text-blue underline" onClick={() =>
          onValue(Object.fromEntries(Object.entries(configured).filter(([type]) => type !== kind)))}>Retirer de cette proposition</button>
      </div>)}
      {missing.length > 0 && <Choices label="Ajouter un motif d’absence" placeholder={compact ? "Ajouter un motif d’absence" : undefined}
        options={missing.map(([key, name]) => ({ value: key, label: name }))}
        onChange={(kind) => onValue({ ...configured, [kind]: { payer: null, meal: null } })} />}
      {!compact && !Object.keys(configured).length && <button type="button" className={button} onClick={() => onValue({})}>Confirmer un tableau sans règle par motif</button>}
    </div>;
  }
  if (input === "criteria") {
    const criteria = value || [];
    return <div className="grid gap-2">
      {criteria.map((item, index) => <fieldset key={index} className="grid gap-2 rounded-lg border border-darkBlue/10 p-2 mobile:grid-cols-2">
        {Object.entries(mealCriterionLabels).map(([key, name]) =>
          <label key={key}>{name}<input className={field} type={["start", "end"].includes(key) ? "time" : "number"} min="0" max="1500"
            value={item[key] ?? ""} onChange={(event) => {
              if (!event.target.validity.valid) return;
              const text = event.target.value;
              const next = text === "" ? null : event.target.type === "number" ? Number(text) : text;
              onValue(criteria.map((row, rowIndex) => rowIndex === index ? { ...row, [key]: next } : row));
            }} />
            {["minimum", "maximum"].includes(key) && item[key] != null && <span className="text-xs text-darkBlue/70">{formatHrMinutes(item[key])}</span>}
          </label>)}
        <button type="button" className="justify-self-start text-blue underline" onClick={() =>
          onValue(criteria.filter((_, row) => row !== index))}>Retirer ce critère</button>
      </fieldset>)}
      {criteria.length < 5 && <button type="button" className={button} onClick={() => onValue([...criteria, emptyCriterion])}>Ajouter un critère</button>}
    </div>;
  }
  const optional = ["optionalRate", "mealAmount"].includes(input);
  const numeric = optional || input === "number";
  return <div className="flex flex-wrap items-center gap-2">
    <input className={`${field} max-w-52`} aria-label={label} type={numeric ? "number" : input}
      min={numeric ? 0 : undefined} step={numeric ? "any" : undefined} value={value ?? ""} onChange={(event) => {
        if (!event.target.validity.valid) return;
        const next = event.target.value;
        onValue(next === "" ? undefined : numeric ? Number(next) : next);
      }} />
    {optional && <button type="button" className={button} onClick={() => onValue(null)}>{input === "mealAmount" ? "Sans valeur unitaire" : "Sans taux"}</button>}
    {optional && answer?.status === "confirmed" && value === null && <span className="text-xs text-darkBlue/75">
      {input === "optionalRate" ? "Sans taux · choix enregistré dans le brouillon" : "Sans montant · choix enregistré dans le brouillon"}
    </span>}
  </div>;
}

function ProposedRules({ kind, values, fields, count, customCount, deferredCount, onAccept }) {
  const clockTimes = ["earlyIn", "lateIn", "earlyOut", "lateOut"];
  const uniformClock = kind === "clockRules" && values.earlyIn && clockTimes.every((key) => values[key] === values.earlyIn);
  return <section aria-label="Règles préparées par Gusto" className="space-y-3 rounded-xl bg-[#edf3fc] p-4">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h4 className="flex items-center gap-2 font-semibold"><Sparkles size={16} className="text-blue" aria-hidden="true" />
        Règles préparées par Gusto</h4>
      <span className="text-xs font-medium text-darkBlue/75">{[
        count > 0 && (count === 1 ? "1 valeur à confirmer" : `${count} valeurs à confirmer`),
        customCount > 0 && (customCount === 1 ? "1 valeur personnalisée" : `${customCount} valeurs personnalisées`),
        deferredCount > 0 && (deferredCount === 1 ? "1 proposition différée" : `${deferredCount} propositions différées`),
      ].filter(Boolean).join(" · ") || "Valeurs confirmées"}</span>
    </div>
    {kind === "overtime" ? <>
      <div className="grid gap-3 min-[640px]:grid-cols-2">
        <div><h5 className="mb-1 text-sm font-semibold">Temps plein</h5><HrTranches values={values} readOnly /></div>
        <div><h5 className="mb-1 text-sm font-semibold">Temps partiel</h5><HrTranches values={values} partTime readOnly /></div>
      </div>
      {Object.hasOwn(values, "countHolidays") && <p className="text-sm">{values.countHolidays
        ? "Jours fériés travaillés affichés, même sans taux."
        : "Jours fériés travaillés affichés si un taux est renseigné."}</p>}
    </> : <>
      {uniformClock && <p className="text-sm"><strong>Arrivées et départs</strong> · {values.earlyIn === "clocked" ? "Heures pointées" : "Heures prévues au planning"}</p>}
      <RuleValues kind={kind} values={Object.fromEntries(Object.keys(fields)
        .filter((key) => Object.hasOwn(values, key) && !(uniformClock && clockTimes.includes(key)))
        .map((key) => [key, values[key]]))} />
    </>}
    {count > 0 && <button type="button" className={primary} onClick={onAccept}>Retenir les règles proposées</button>}
  </section>;
}

function FamilyStep({ step, family, onMode, onAnswer, onAccept, onAcceptProposals, model, simplified, detailsOpen, onDetails, active, admin, copy }) {
  const [kind, title, ownerQuestion, adminQuestion] = hrSteps[step];
  const help = hrRuleHelp[kind];
  const savedAnswers = family.answers;
  const modelFields = hrModelFields(kind, model);
  const prepared = hrPreparedAnswers(kind, family, simplified && !active ? model : null);
  const answers = { ...savedAnswers, ...prepared };
  const decision = family?.mode;
  const pendingCount = Object.keys(prepared).length;
  const reference = simplified ? model?.families[kind] : null;
  const compact = simplified && !detailsOpen;
  const activeMode = decision === "on";
  const clock = kind === "clockRules";
  const meals = kind === "rules";
  const hasSummary = simplified && !["off", "unknown"].includes(decision) &&
    Object.keys(modelFields).some((key) => answers[key]?.status === "confirmed");
  const customCount = Object.keys(modelFields).filter((key) => savedAnswers[key]?.status === "confirmed" && savedAnswers[key].origin !== "model").length;
  const deferredCount = Object.keys(modelFields).filter((key) => savedAnswers[key]?.status === "to_confirm").length;
  const weekLength = kind === "overtime" ? answers.workdays?.value
    : answers.unit?.value === "businessDays" ? 6 : answers.unit?.value === "workdays" ? 5 : null;
  const examples = hrExamples[kind];
  const values = Object.fromEntries(Object.entries(answers).map(([key, answer]) => [key, answer.value]));
  const hints = hrDependencyHints(kind, values);
  const questions = new Map(questionsFor(kind, answers).map((question) => [question.key, question]));
  function renderQuestion(item, inTable = false) {
    if (!item) return null;
    const answer = compact && meals && item.key === "mode" && ["off", "unknown"].includes(decision) ? undefined : answers[item.key];
    const preparedHere = Object.hasOwn(prepared, item.key);
    const origin = answer?.origin === "model" ? modelFields[item.key]?.origin : answer?.status === "confirmed" ? "custom" : null;
    const label = hrGuidedQuestions[item.key] || item.label;
    const fixedStart = kind === "hoursRules" && item.key === "start" && active?.start;
    const fullWidth = label.length > 58 || hrOptionDetails[item.key] || ["criteria", "weekdays", "categories", "creditedAbsences", "assimilated"].includes(item.key);
    const compactLabel = inTable && ({ firstEnd: "Jusqu’à (h)", secondEnd: "Jusqu’à (h)", firstRate: "Taux (%)",
      secondRate: "Taux (%)", lastRate: "Taux (%)", complementFirstRate: "Taux (%)", complementLastRate: "Taux (%)" })[item.key];
    return <fieldset key={item.key} data-hr-question={item.key} tabIndex={-1}
      className={`min-w-0 scroll-mt-3 text-sm ${compact || compactLabel ? "" : "rounded-xl border border-darkBlue/10 bg-white px-3 py-2.5"} ${fullWidth ? "col-span-full" : ""}`}>
      <legend className="max-w-full px-1 text-sm font-semibold leading-snug">{compactLabel || label}</legend>
      <div className="grid min-w-0 gap-2">
      {!compactLabel && help[item.key] && (!compact || ["start", "startMonth", "preserveCarry"].includes(item.key)) && <p className="text-xs leading-relaxed text-darkBlue/75">
        {kind === "rules" && item.key === "amount" ? mealAmountHelp(answers.mode?.value) : help[item.key]}
      </p>}
      {hints[item.key] && <p className="text-xs font-medium text-[#815120]">{hints[item.key]}</p>}
      {fixedStart && <p>Le suivi a déjà commencé le {formatHrDate(fixedStart)}. Conserver cette date préserve le cumul.</p>}
      <QuestionInput question={{ ...item, label }} answer={answer} weekLength={weekLength} compact={compact}
        onValue={(value) => onAnswer(item.key, value === undefined ? undefined : confirmedAnswer(value))} />
      {fixedStart && <button type="button" className={button} onClick={() => onAnswer(item.key, confirmedAnswer(fixedStart))}>Garder le premier lundi du compteur</button>}
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {!compact && model && origin && <span className="text-xs font-medium text-darkBlue/70">
          {hrOriginLabels[origin]}{preparedHere && " · À confirmer"}
        </span>}
        {!inTable && !compact && examples?.[item.key] && <HrFieldHelp label={label} example={examples[item.key]} />}
        {answer?.status === "to_confirm" ? <span className="text-xs font-medium text-[#85531e]">À compléter plus tard</span>
          : !compact && <button type="button" className="text-left text-xs font-medium text-blue underline"
            aria-label={`${copy.unknown} · ${label}`} onClick={() => onAnswer(item.key, pendingAnswer)}>{copy.unknown}</button>}
      </div>
      </div>
    </fieldset>;
  }

  const activation = (choices, legend) => <fieldset data-hr-question="activation" tabIndex={-1}
    className={compact ? "min-w-0 space-y-2" : "min-w-0 rounded-xl border border-darkBlue/10 p-3"}>
    <legend className="px-1 font-semibold">{legend}</legend>
    <div className="flex flex-wrap gap-2">
      {choices.map(([value, label]) => <button key={value} type="button" className={`${button} ${decision === value ? "border-blue text-blue" : ""}`}
        aria-pressed={decision === value} onClick={() => onMode(value)}>{label}</button>)}
    </div>
    {!compact && clock && <p className="mt-2 text-xs text-darkBlue/75">{help.disabled}</p>}
  </fieldset>;
  const detailedActivation = activation([["on", clock ? "Choisir mes règles" : "Configurer cette règle"],
    ["off", clock ? "Utiliser le calcul standard" : "Désactiver cette règle"], ["unknown", copy.unknown]], admin ? adminQuestion : ownerQuestion);
  const [enable, disable] = simpleActivations[kind];
  const compactActivation = activation([
    ...(!meals && !(clock && hasSummary && (activeMode || pendingCount)) ? [["on", enable]] : []), ["off", disable], ["unknown", copy.unknown],
  ], clock || meals ? "Autres choix" : kind === "hoursRules" ? "Souhaitez-vous suivre les heures à récupérer ?" : admin ? adminQuestion : ownerQuestion);
  const disabledNotice = decision === "off" && <HrNotice title={clock ? "Calcul standard" : "Désactivée · prête à programmer"}>
    {hrDisabledOutcome[kind]} Cette décision prend effet à la date choisie dans le récapitulatif.
  </HrNotice>;
  const questionGroup = (heading, keys) => <section key={heading} className="grid min-w-0 gap-4 border-t border-darkBlue/10 pt-4" aria-label={heading}>
    {heading && <h4 className="text-sm font-semibold">{heading}</h4>}
    {keys.map((key) => renderQuestion(questions.get(key)))}
  </section>;
  const unansweredRates = specialRates.filter((key) => !savedAnswers[key]);
  const absenceCategories = savedAnswers.categories?.value;
  const absenceReviewed = savedAnswers.reviewCategories?.value === true;
  const mealMode = values.mode;
  const mealFields = ["basis", "quantity", "criteria", ...(mealMode === "basket" || mealMode === "combined" && values.basis ? ["amount"] : [])];
  const overtimeBase = ["workdays", "weekdays", "creditedAbsences", "paidLeaveDays", ...(values.source === "planning" ? ["planningAttribution"] : [])];
  const overtimeChoices = !values.source ? 1 : overtimeBase.every((key) => savedAnswers[key]?.status === "confirmed") ? 3 : 2;

  return <section className="grid min-w-0 gap-4" aria-label={title}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <h3 className={compact ? "sr-only" : "text-lg font-semibold"}>{title}</h3>
      {simplified && <button type="button" className={button} onClick={onDetails}>
        {detailsOpen ? "Revenir au parcours simplifié" : "Consulter et personnaliser les règles"}
      </button>}
    </div>
    {compact ? <>
      {kind === "overtime" && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950">
        {overtimeScope}
      </p>}
      {hasSummary && <ProposedRules kind={kind} values={values} fields={modelFields} count={pendingCount}
        customCount={customCount} deferredCount={deferredCount} onAccept={onAcceptProposals} />}
      {meals && renderQuestion(questions.get("mode"))}
      {compactActivation}
      {disabledNotice}
      {activeMode && <>
        {simpleChoices[kind]?.slice(0, kind === "overtime" ? overtimeChoices : undefined).map(([heading, keys]) => questionGroup(heading,
          keys.filter((key) => key !== "weekdays" || (kind === "leaveRules" ? values.unit : values.workdays))))}
        {kind === "overtime" && (overtimeChoices === 3 || specialRates.some((key) => savedAnswers[key]?.status === "confirmed")) &&
          <section className="space-y-2 border-t border-darkBlue/10 pt-4" aria-label="Nuit, dimanche et jours fériés">
          <h4 className="text-sm font-semibold">Nuit, dimanche et jours fériés</h4>
          <p className="text-sm text-darkBlue/75">Les repos de nuit et les droits propres à chaque jour férié se traitent séparément en paie.</p>
          {unansweredRates.length > 0 && <button type="button" className={button} onClick={() =>
            onAccept(Object.fromEntries(unansweredRates.map((key) => [key, confirmedAnswer(null)])))}>
            {unansweredRates.length === 3 ? "Ne saisir aucun taux pour ces trois cas" : "Laisser les autres taux sans majoration dans Gusto"}
          </button>}
          {specialRates.some((key) => savedAnswers[key]?.status === "confirmed") && <RuleValues kind={kind}
            values={Object.fromEntries(specialRates.filter((key) => savedAnswers[key]?.status === "confirmed").map((key) => [key, savedAnswers[key].value]))} />}
        </section>}
        {kind === "absenceRules" && <>
          {renderQuestion(questions.get("categories"))}
          <p className="text-xs text-darkBlue/75">Indiquez 0 si aucun repas ne reste dû. Un champ vide signifie que l’information reste à préciser.</p>
          <div data-hr-question="reviewCategories" tabIndex={-1}>
            {absenceReviewed ? <p className="text-sm font-medium text-emerald-800">Motifs confirmés</p>
              : <button type="button" className={primary} onClick={() =>
                onAccept({ categories: confirmedAnswer(absenceCategories || {}), reviewCategories: confirmedAnswer(true) })}>
                {Object.keys(absenceCategories || {}).length ? "Confirmer les motifs saisis" : "Confirmer qu’aucun motif ne nécessite de règle"}
              </button>}
          </div>
        </>}
        {meals && mealMode && questionGroup("Calcul de la prise en charge", mealFields)}
      </>}
    </> : <>
    <div>
      <p className="text-sm text-darkBlue/75">{reference?.description || help.intro}</p>
      {!reference && <p className="mt-1 text-xs leading-relaxed text-darkBlue/65">{hrWhereToLook[kind]}</p>}
    </div>
    {detailedActivation}
    {(!clock || simplified) && disabledNotice}
    {simplified && pendingCount > 0 && <button type="button" className={`${primary} justify-self-start`} onClick={onAcceptProposals}>Retenir les règles proposées</button>}
    {(activeMode || simplified && !decision) && hrSections[kind].map(({ title: sectionTitle, keys, disclosure }) => {
      const items = keys.filter((key) => questions.has(key)).map((key) => questions.get(key));
      if (!items.length) return null;
      const answered = items.filter(({ key }) => savedAnswers[key]?.status === "confirmed").length;
      const proposed = items.filter(({ key }) => Object.hasOwn(prepared, key)).length;
      const table = kind === "overtime" && (keys.includes("ordinary") || keys.includes("complementBand"));
      return disclosure ? <details key={sectionTitle} className="rounded-xl border border-darkBlue/10 px-3 py-2.5">
        <summary className="cursor-pointer text-sm font-semibold">{sectionTitle}
          <span className="ml-2 text-xs font-normal text-darkBlue/70">{answered}/{items.length} renseignées{proposed > 0 && ` · ${proposed} proposées`}</span>
        </summary>
        <div className="mt-3 space-y-3">
          {table ? <HrTranches partTime={keys.includes("complementBand")} values={values}
          field={(key) => renderQuestion(items.find((item) => item.key === key), true)} />
          : <div className={`grid gap-3 ${items.length > 1 ? "min-[660px]:grid-cols-2 [&>*:last-child:nth-child(odd)]:col-span-full" : ""}`}>{items.map((item) => renderQuestion(item))}</div>}</div>
      </details> : <section key={sectionTitle} aria-label={sectionTitle} className={`grid gap-3 ${items.length > 1 ? "min-[660px]:grid-cols-2 [&>*:last-child:nth-child(odd)]:col-span-full" : ""}`}>
        {items.map((item) => renderQuestion(item))}
      </section>;
    })}
    </>}
    {reference?.links && <details className="text-xs leading-relaxed text-darkBlue/75">
      <summary className="cursor-pointer font-semibold text-blue">Références et cas particuliers</summary>
      {reference.detail && <p className="mt-2">{reference.detail}</p>}
      <ul className="mt-2 space-y-1">{reference.links.map(([label, url]) => <li key={url}>
        <a className="text-blue underline" href={url} target="_blank" rel="noreferrer">{label}</a>
      </li>)}</ul>
      <p className="mt-2">Références vérifiées le {formatHrDate(model.checkedOn)}.</p>
    </details>}
  </section>;
}

function RecordedRules({ active, scheduled, kind }) {
  const versions = recordedRuleVersions(active, scheduled);
  return versions.map(({ date, label, values, imported }, index) => <details open={index === 0} key={date}
    className="grid gap-2 rounded-lg border border-darkBlue/10 p-3">
    <summary className="cursor-pointer text-sm font-semibold">{label} · {hrRecordedOrigin(imported)}</summary>
    <div className="mt-2"><RuleValues kind={kind} values={values} /></div>
  </details>);
}

function hrRecordedOrigin(imported) {
  return imported ? "Import administratif" : "Règle enregistrée du restaurant";
}

function HrSetupChoices({ screen, model, onSimplified, onCustom, onConvention, onBack, busy }) {
  if (screen === "other") return <section className="grid gap-3">
    <h3 className="text-lg font-semibold">Autre convention collective</h3>
    <p className="text-sm text-darkBlue/75">Gusto prépare actuellement les règles de référence HCR. Vous pouvez définir vos propres règles avec le même brouillon.</p>
    <button type="button" className={`${primary} justify-self-start`} disabled={busy} onClick={onCustom}>Poursuivre la configuration personnalisée</button>
  </section>;
  if (screen === "convention") return <section className="grid gap-3">
    <h3 className="text-lg font-semibold">Quelle convention collective appliquez-vous ?</h3>
    <p className="text-sm text-darkBlue/75">Retrouvez son intitulé ou son numéro IDCC sur un bulletin de paie ou un document contractuel.</p>
    <div className="grid gap-2 mobile:grid-cols-2">
      <button className={`${button} text-left`} type="button" disabled={busy} onClick={() => onConvention("hcr")}>
        <span className="block">Confirmer {model.label}</span><span className="text-xs font-normal">IDCC {model.idcc}</span>
      </button>
      <button className={`${button} text-left`} type="button" disabled={busy} onClick={() => onConvention("other")}>Autre convention collective</button>
    </div>
    <button type="button" className={`${button} justify-self-start`} disabled={busy} onClick={onBack}>Revenir au choix du parcours</button>
  </section>;
  return <section className="grid gap-3">
    <h3 className="text-lg font-semibold">Comment souhaitez-vous configurer vos règles RH ?</h3>
    <div className="grid gap-3 min-[640px]:grid-cols-2">
      {[[Sparkles, "Configuration simplifiée", "Gusto prépare vos règles RH selon votre convention collective. Il ne vous reste qu’à les vérifier et à les adapter à votre restaurant.", onSimplified],
        [SlidersHorizontal, "Configuration personnalisée", "Définissez vous-même l’ensemble des règles RH de votre établissement, étape par étape.", onCustom]].map(([Icon, name, description, onClick], index) =>
        <button key={name} type="button" className={`grid content-start gap-2 rounded-xl border bg-white p-4 text-left hover:border-blue focus-visible:outline-blue ${index === 0 ? "border-blue/40" : "border-darkBlue/15"}`}
          disabled={busy} onClick={onClick}>
          <Icon size={20} className="text-blue" aria-hidden="true" />
          <span className="font-semibold">{name}{index === 0 && <span className="ml-2 text-xs text-blue"> Recommandé</span>}</span>
          <span className="text-sm leading-relaxed text-darkBlue/75">{description}</span>
        </button>)}
    </div>
  </section>;
}

export default function HrQuestionnaire({ restaurantId, admin = false, disabled, className, placementClassName, blockedKinds = [], settingsRevision, onApplied, onDraftChanged }) {
  const copy = admin ? questionnaireCopy.admin : questionnaireCopy.owner;
  const dialog = useRef(null);
  const opener = useRef(null);
  const titleId = useId();
  const working = useRef(null);
  const revision = useRef(0);
  const openedRevision = useRef(0);
  const progressDetails = useRef(null);
  const scrollBody = useRef(null);
  const previewHeading = useRef(null);
  const revealPreview = useRef(false);
  const queue = useRef(Promise.resolve(true));
  const [overview, setOverview] = useState(null);
  const [draft, setDraft] = useState(null);
  const [pending, setPending] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [preview, setPreview] = useState(null);
  const [confirmed, setConfirmed] = useState(false);
  const [result, setResult] = useState("");
  const [history, setHistory] = useState([]);
  const [restore, setRestore] = useState(null);
  const [editableKinds, setEditableKinds] = useState([]);
  const [answerTarget, setAnswerTarget] = useState(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [resetFamily, setResetFamily] = useState(null);
  const [setupScreen, setSetupScreen] = useState(null);
  const base = `${process.env.NEXT_PUBLIC_API_URL}${admin ? "/admin" : ""}/restaurants/${restaurantId}/hr-configuration`;
  const auth = admin ? getAdminAuthConfig : getAuthConfig;
  const failureMessage = (failure) => failure.response?.data?.message || "Impossible de terminer l’opération. Réessayez.";

  const load = useCallback(async (signal, selectedKind, resumeDraft = false) => {
    const { data } = await axios.get(`${base}/draft`, auth({ signal }));
    if (signal?.aborted) return;
    revision.current = data.revision;
    const firstMissing = hrSteps.findIndex(([kind]) => data.missingKinds?.includes(kind));
    const selected = hrSteps.findIndex(([key]) => key === selectedKind);
    const resumeSimplified = resumeDraft && data.setup?.path === "simplified" && data.setup.convention === "hcr" && data.model;
    const previousStep = data.revision ? data.step : firstMissing < 0 ? hrSteps.length : firstMissing;
    const step = selected >= 0 ? selected : resumeSimplified ? hrResumeStep(data) : previousStep;
    working.current = { step, families: data.families, effects: data.effects, setup: data.setup || null };
    queue.current = Promise.resolve(true);
    setOverview(data);
    setDraft(working.current);
    setConflict(false);
    setError("");
    setEditableKinds([]);
    setDetailsOpen(false);
    setAnswerTarget(null);
    setSetupScreen(hrSetupScreen(data));
  }, [base, auth]);

  useEffect(() => {
    if (admin) return undefined;
    const controller = new AbortController();
    axios.get(`${base}/draft`, auth({ signal: controller.signal })).then(({ data }) => {
      if (!controller.signal.aborted && !dialog.current?.open) setOverview(data);
    }).catch(() => {});
    return () => controller.abort();
  }, [admin, base, auth, settingsRevision]);

  function save(next) {
    setPending((value) => value + 1);
    queue.current = queue.current.then(async (continueSaving) => {
      if (!continueSaving) return false;
      try {
        const { data } = await axios.put(`${base}/draft`, { draft: { ...next, revision: revision.current } }, auth());
        revision.current = data.revision;
        setOverview(data);
        return true;
      } catch (failure) {
        setConflict(failure.response?.status === 409);
        setError(failureMessage(failure));
        return false;
      }
    }).finally(() => setPending((value) => value - 1));
    return queue.current;
  }

  function update(next) {
    working.current = next;
    setDraft(next);
    setPreview(null);
    setConfirmed(false);
    return save(next);
  }

  async function perform(action) {
    setBusy(true);
    setError("");
    try { await action(); }
    catch (failure) { setError(failureMessage(failure)); }
    finally { setBusy(false); }
  }

  async function refreshHistory() {
    const { data } = await axios.get(admin ? base : `${base}/history`, auth());
    setHistory(data.batches);
  }

  function open(selectedKind) {
    if (progressDetails.current) progressDetails.current.open = false;
    setPreview(null);
    setResult("");
    setRestore(null);
    setResetFamily(null);
    setDraft(null);
    dialog.current.showModal();
    return perform(async () => {
      await load(undefined, selectedKind, true);
      openedRevision.current = revision.current;
      await refreshHistory();
    });
  }

  async function close() {
    if (busy || !await queue.current) return;
    dialog.current?.close();
    opener.current?.focus();
    if (revision.current !== openedRevision.current) onDraftChanged?.();
  }

  const backdrop = useDialogBackdrop(close);
  const step = draft?.step || 0;
  const kind = hrSteps[step]?.[0];
  const family = draft?.families[kind] || emptyFamily;
  const hasRule = (key) => Boolean(overview?.active[key] || overview?.planned[key]);
  const hasRecordedRule = hasRule(kind);
  const editing = editableKinds.includes(kind);
  const conventionModel = draft?.setup?.convention === "hcr" ? overview?.model : null;
  const simplified = Boolean(conventionModel && draft?.setup?.path === "simplified");
  useEffect(() => { if (scrollBody.current) scrollBody.current.scrollTop = 0; }, [step, detailsOpen, simplified]);
  useEffect(() => {
    if (!answerTarget || answerTarget.kind !== kind || (hasRecordedRule && !editing)) return;
    const target = Array.from(scrollBody.current?.querySelectorAll("[data-hr-question]") || [])
      .find((element) => element.dataset.hrQuestion === answerTarget.key);
    if (!target) {
      if (simplified && !detailsOpen) setDetailsOpen(true);
      return;
    }
    for (let group = target.closest("details"); group; group = group.parentElement?.closest("details")) group.open = true;
    target.scrollIntoView({ block: "nearest" });
    const input = target.querySelector("input:not([type=hidden]):not(:disabled), select:not(:disabled), button:not(:disabled)");
    (input || target).focus({ preventScroll: true });
    setAnswerTarget(null);
  }, [answerTarget, kind, editing, hasRecordedRule, simplified, detailsOpen]);
  useEffect(() => {
    if (preview && revealPreview.current) {
      previewHeading.current?.scrollIntoView({ block: "start" });
      revealPreview.current = false;
    }
  }, [preview]);

  function familyStatus(key, showDate = false) {
    const planned = overview.planned[key];
    const active = overview.active[key];
    const programming = simplified && isDisabledHrRule(key, planned?.values)
      ? key === "clockRules" ? "Calcul standard programmé" : "Désactivation programmée" : "Programmé";
    const saved = [active && (isDisabledHrRule(key, active.values) ? key === "clockRules" ? "Calcul standard" : "Désactivé" : "En vigueur"), planned &&
      (showDate ? `${programming} à partir du ${formatHrDate(planned.date)}` : programming)].filter(Boolean);
    const status = overview.statuses[key];
    const label = key === "clockRules" && status.status === "not_applicable" ? "Calcul standard prêt à programmer" : labels[status.status];
    if (!saved.length) return label;
    return editableKinds.includes(key) && status.status !== "unconfigured"
      ? [...saved, `Brouillon · ${label}`].join(" · ") : saved.join(" · ");
  }
  const edit = (next, key = kind) => update({ ...working.current, families: { ...working.current.families, [key]: next } });
  const go = (stepIndex) => {
    setResetFamily(null);
    setDetailsOpen(false);
    setAnswerTarget(null);
    return update({ ...working.current, step: stepIndex });
  };
  function goToAnswer(stepIndex, key, fieldKey) {
    go(stepIndex);
    setAnswerTarget({ kind: key, key: fieldKey });
  }

  function startEditing(resume) {
    const seeded = prefillFamily(kind, resume ? working.current.families[kind] : null, overview.prefill?.[kind]);
    setResetFamily(null);
    setEditableKinds((current) => [...current, kind]);
    edit(seeded || emptyFamily);
  }

  function keepRecorded() {
    setEditableKinds((current) => current.filter((key) => key !== kind));
    setPreview(null);
    setConfirmed(false);
  }

  function answer(key, value) {
    const answers = { ...(working.current.families[kind]?.answers || {}) };
    if (value === undefined) delete answers[key];
    else answers[key] = value;
    if (key === "categories") delete answers.reviewCategories;
    edit({ mode: "on", answers });
  }

  function acceptProposals(key) {
    const current = working.current.families[key] || emptyFamily;
    const proposals = hrPreparedAnswers(key, current, simplified && !hasRule(key) ? conventionModel : null);
    if (!Object.keys(proposals).length) return;
    edit({ mode: key === "clockRules" ? "on" : current.mode, answers: { ...current.answers, ...proposals } }, key);
  }

  function chooseSetup(path, convention = working.current.setup?.convention || null) {
    const modelVersion = convention === "hcr" ? working.current.setup?.modelVersion || overview.model.version : null;
    const setup = { path, convention, modelVersion };
    setDetailsOpen(false);
    setAnswerTarget(null);
    setSetupScreen(hrSetupScreen({ ...overview, setup, revision: 1 }));
    return update({ ...working.current, setup });
  }

  async function previewAnswers(effects) {
    if (!await queue.current) return;
    const { data } = await axios.post(`${base}/draft/preview`, { revision: revision.current, effects, editableKinds }, auth());
    setPreview(data);
    setConfirmed(false);
  }

  function compare() {
    const effective = Object.fromEntries(hrSteps.map(([key]) => {
      const plannedDate = overview.planned[key]?.date;
      const saved = working.current.effects[key] || plannedDate;
      return [key, saved && saved >= overview.minimumDate ? saved : compatibleDate(key, hrProposedEffectMinimum(overview, key))];
    }));
    revealPreview.current = true;
    return perform(() => previewAnswers(effective));
  }

  function changeDate(key, date) {
    if (date < overview.minimumDate) return;
    const effects = { ...preview.effects, [key]: date };
    update({ ...working.current, effects });
    return perform(() => previewAnswers(effects));
  }

  function apply() {
    return perform(async () => {
      const { data } = await axios.post(`${base}/draft/apply`, {
        revision: revision.current, token: preview.token, effects: preview.effects, confirmed, editableKinds,
      }, auth());
      const count = data.batch.kinds.length;
      setResult(count === 1 ? "1 règle programmée. Sa date est indiquée dans le récapitulatif."
        : `${count} règles programmées. Leurs dates sont indiquées dans le récapitulatif.`);
      setPreview(null);
      setConfirmed(false);
      await load();
      await refreshHistory();
      onApplied?.();
    });
  }

  function restoreScheduled() {
    return perform(async () => {
      await axios.post(`${base}/${restore.id}/restore`, { confirmed: true }, auth());
      setRestore(null);
      setPreview(null);
      setResult("Les règles précédentes ont été rétablies.");
      await load();
      await refreshHistory();
      onApplied?.();
    });
  }

  const canCompare = Object.entries(overview?.statuses || {}).some(([key, { status }]) =>
    (!hasRule(key) || editableKinds.includes(key)) && ["confirmed", "not_applicable"].includes(status));
  const { configured, scheduled, applied, disabled: deactivated, upcoming, remaining, total: progress } = hrProgress(overview || undefined);
  const migration = overview?.migration;
  const overlap = migration?.lastImport && preview?.rules.some(({ action, effect }) => action === "apply" && effect <= migration.lastImport.to);
  const balanceOverlap = migration?.importedLeaveThrough && preview?.rules.some(({ kind, action, effect }) =>
    kind === "leaveRules" && action === "apply" && effect <= migration.importedLeaveThrough);
  const progressLabel = `${progress} familles traitées. ${applied.length} en vigueur, ${upcoming.length} avec une version programmée, ${deactivated.length} désactivées, ${remaining.length} à compléter`;
  const readySteps = simplified ? hrSteps.filter(([key]) => hrDraftStepReady(overview, key, editableKinds.includes(key))).length : 0;
  const currentReady = simplified && hrDraftStepReady(overview, kind, editing);
  const trigger = <button ref={opener} type="button"
    className={className || `${button} inline-flex items-center gap-2 ${!admin ? "border-blue/20 text-blue max-mobile:px-2 max-mobile:text-xs" : ""}`}
    disabled={disabled} onClick={() => open()}>
    <Settings2 size={16} className="shrink-0" aria-hidden="true" /> {admin ? "Configurer avec Gusto" : "Configuration RH guidée"}
  </button>;

  return <>
    {admin ? trigger : <aside aria-label="Configuration RH" className={`flex min-w-0 flex-wrap items-center gap-2 ${placementClassName || ""}`}>
      {overview && <details ref={progressDetails} className="group relative min-w-0">
        <summary className="grid min-h-10 cursor-pointer list-none content-center gap-1 rounded-lg px-1.5 py-1 text-xs font-semibold hover:bg-darkBlue/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue [&::-webkit-details-marker]:hidden"
          aria-label={`Configuration RH · ${progress}/${hrSteps.length}. ${progressLabel}. Voir le détail`}>
          <span className="flex items-center gap-1.5">Configuration RH · {progress}/{hrSteps.length}
            <ChevronDown size={13} className="shrink-0 text-darkBlue/60 group-open:rotate-180" aria-hidden="true" />
          </span>
          <span className="flex h-1 w-full overflow-hidden rounded-full bg-darkBlue/10" aria-hidden="true">
            <span className="bg-blue" style={{ width: `${configured.length / hrSteps.length * 100}%` }} />
            <span className="bg-blue/35" style={{ width: `${scheduled.length / hrSteps.length * 100}%` }} />
          </span>
        </summary>
        <div className="z-30 mt-2 w-72 max-w-[calc(100vw-3rem)] rounded-xl border border-darkBlue/15 bg-white p-2 text-sm shadow-lg mobile:absolute midTablet:right-0">
          <p className="px-3 py-1 text-xs text-darkBlue/75">{progress} familles traitées sur {hrSteps.length}. Une famille peut avoir une règle en vigueur et une prochaine version programmée.</p>
          {[[applied, "En vigueur"], [upcoming, "Programmés"], [deactivated, "Désactivations enregistrées"], [remaining, "À compléter"]].map(([families, title]) =>
            families.length > 0 && <section key={title} aria-label={title} className="p-1">
              <p className="px-2 py-1 text-xs font-semibold text-darkBlue/70">{title} · {families.length}</p>
              {families.map(([key, name]) => <button key={key} type="button" onClick={() => open(key)}
                className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-darkBlue/5">
                {name}
                {title === "Désactivations enregistrées" && key === "clockRules" && <span className="block text-xs text-darkBlue/65">Calcul standard de la Pointeuse</span>}
                {title === "Programmés" && <span className="block text-xs text-darkBlue/65">
                  {isDisabledHrRule(key, overview.planned[key].values) ? "Désactivation à partir du " : "Prochaine version à partir du "}
                  {formatHrDate(overview.planned[key].date)}
                </span>}
                {blockedKinds.includes(key) && <span className="block text-xs text-darkBlue/65">À traiter pour exporter cette période</span>}
              </button>)}
            </section>)}
        </div>
      </details>}
      {trigger}
    </aside>}
    {typeof document !== "undefined" && createPortal(<dialog ref={dialog} aria-labelledby={titleId} {...backdrop}
      className="m-auto max-h-[94dvh] w-[calc(100%-1rem)] max-w-[56rem] overflow-hidden rounded-2xl border-0 bg-white p-0 text-darkBlue shadow-xl backdrop:bg-darkBlue/40">
      <div className="flex max-h-[94dvh] min-w-0 flex-col mobile:max-h-[90dvh]">
      <header className="shrink-0 border-b border-darkBlue/10 bg-white px-4 py-3 mobile:px-5">
        <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><h2 id={titleId} className="text-lg font-semibold leading-tight mobile:text-xl">{copy.title}</h2>
          {overview && <p className="text-sm">{admin ? "Brouillon de l’établissement" : "Brouillon RH"} · {overview.target.name}</p>}
          {!simplified && <p className="mt-1 text-xs text-darkBlue/70">{copy.intro}</p>}
        </div>
        <button type="button" className={closeButton} aria-label="Fermer le brouillon" disabled={busy} onClick={close}><X size={18} aria-hidden="true" /></button>
        </div>
        {draft && !setupScreen && (simplified ? <nav className="mt-3 grid gap-2" aria-label="Progression du parcours simplifié">
          <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-blue">{kind ? `Étape ${step + 1} sur ${hrSteps.length}` : "Dernière étape"}</p>
              <p className="text-sm font-semibold">{hrSteps[step]?.[1] || "Récapitulatif"}</p>
            </div>
            <label className="flex flex-wrap items-center gap-1.5 text-xs font-medium">
              Aller à une étape
              <select aria-label="Aller à une étape" className={`${field} !w-auto max-w-full`} value={step} onChange={(event) => go(Number(event.target.value))} disabled={busy}>
                {hrSteps.map(([key, title], index) => <option key={key} value={index}>{title}</option>)}
                <option value={hrSteps.length}>Récapitulatif</option>
              </select>
            </label>
          </div>
          <div className="flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-darkBlue/10" role="progressbar"
              aria-label="Familles prêtes dans ce parcours" aria-valuenow={readySteps} aria-valuemax={hrSteps.length}>
              <div className="h-full rounded-full bg-blue" style={{ width: `${readySteps / hrSteps.length * 100}%` }} />
            </div>
            <span className="shrink-0 text-xs text-darkBlue/70">{readySteps}/{hrSteps.length} prêtes</span>
          </div>
        </nav> : <div className="mt-2">
          <label className="flex items-center gap-2 text-xs font-semibold min-[720px]:hidden">Étape
            <select className={field} value={step} onChange={(event) => go(Number(event.target.value))} disabled={busy}>
              {hrSteps.map(([key, title], index) => <option key={key} value={index}>{title} · {familyStatus(key)}</option>)}
              <option value={hrSteps.length}>Récapitulatif</option>
            </select>
          </label>
          <nav aria-label="Étapes de configuration RH" className="hidden flex-wrap gap-1.5 min-[720px]:flex">
            {hrSteps.map(([key, title], index) => <button key={key} type="button" className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium ${step === index ? "border-blue/35 bg-[#eff5ff] text-[#254f98]" : "border-darkBlue/10 hover:bg-darkBlue/5"}`} disabled={busy}
              aria-current={step === index ? "step" : undefined} onClick={() => go(index)}>
              {title} · {familyStatus(key)}
            </button>)}
            <button type="button" className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium ${step === hrSteps.length ? "border-blue/35 bg-[#eff5ff] text-[#254f98]" : "border-darkBlue/10 hover:bg-darkBlue/5"}`} disabled={busy} aria-current={step === hrSteps.length ? "step" : undefined}
              onClick={() => go(hrSteps.length)}>Récapitulatif</button>
          </nav>
        </div>)}
      </header>
      <div ref={scrollBody} className="min-h-0 min-w-0 overflow-y-auto overscroll-contain bg-[#f7f9fc]">
      <div className="grid min-w-0 gap-4 px-4 py-4 mobile:px-5">
        {busy && !draft && <p role="status">Chargement du brouillon…</p>}
        {error && <HrNotice tone="error" title="Configuration RH à vérifier">
          <p className="mb-2">{error}</p>
          {conflict ? <button type="button" className={button} disabled={pending > 0 || busy} onClick={() =>
            perform(() => load())}>Recharger la version enregistrée</button> :
            <button type="button" className={button} disabled={pending > 0 || busy} onClick={() => {
              if (!working.current) return perform(() => load());
              queue.current = Promise.resolve(true);
              setError("");
              return save(working.current);
            }}>Réessayer l’enregistrement</button>}
        </HrNotice>}
        {result && <HrNotice tone="success" title={result} />}
        {draft && setupScreen && <HrSetupChoices screen={setupScreen} model={overview.model} busy={busy || pending > 0 || conflict}
          onSimplified={() => chooseSetup("simplified", null)} onCustom={() => chooseSetup("custom")}
          onConvention={(convention) => chooseSetup("simplified", convention)} onBack={() => setSetupScreen("paths")} />}
        {draft && !setupScreen && <>
          {(conventionModel || overview.missingKinds.length > 0 && overview.model) && <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-darkBlue/75">
            <p>{conventionModel ? <>{conventionModel.label} · IDCC {conventionModel.idcc} · {simplified ? "Configuration simplifiée" : "Configuration personnalisée"}</>
              : draft.setup?.convention === "other" ? "Autre convention collective · Configuration personnalisée" : "Configuration personnalisée"}</p>
            {(conventionModel || overview.missingKinds.length > 0) && <button type="button" className="font-semibold text-blue underline" disabled={busy || pending > 0 || conflict}
              onClick={() => simplified ? chooseSetup("custom") : conventionModel ? chooseSetup("simplified") : setSetupScreen("convention")}>
              {simplified ? "Passer à la configuration personnalisée" : conventionModel ? "Passer à la configuration simplifiée" : "Préparer les règles manquantes selon la convention"}
            </button>}
          </div>}
          {step < hrSteps.length ? <>
            {hasRule(kind) && <section className="grid gap-2" aria-label="Réglages enregistrés">
              {!editing && <h3 className="text-lg font-semibold">{hrSteps[step][1]}</h3>}
              <RecordedRules kind={kind} active={overview.active[kind]} scheduled={overview.scheduled?.[kind] || [overview.planned[kind]].filter(Boolean)} />
              {editing ? <button type="button" className={button} disabled={busy} onClick={keepRecorded}>Conserver le réglage enregistré</button>
                : <div className="flex flex-wrap gap-2">
                  {draft.families[kind] && <button type="button" className={button} disabled={busy || pending > 0 || conflict}
                    onClick={() => startEditing(true)}>Reprendre le brouillon de modification</button>}
                  <button type="button" className={button} disabled={busy || pending > 0 || conflict} onClick={() => {
                    if (draft.families[kind]) setResetFamily(kind);
                    else startEditing(false);
                  }}>{draft.families[kind] ? "Repartir de la règle enregistrée" : "Modifier ce réglage"}</button>
                </div>}
              {!editing && resetFamily === kind && <HrNotice title="Repartir de la règle enregistrée">
                <p>Les réponses du brouillon de cette famille seront remplacées par les valeurs enregistrées.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className={button} disabled={busy || pending > 0 || conflict} onClick={() => startEditing(false)}>Remplacer le brouillon de cette famille</button>
                  <button type="button" className={button} onClick={() => setResetFamily(null)}>Annuler</button>
                </div>
              </HrNotice>}
            </section>}
            {(!hasRule(kind) || editing) && (
              <FamilyStep key={kind} step={step} family={family} active={overview.active[kind] || overview.planned[kind]} admin={admin} copy={copy}
                model={conventionModel} simplified={simplified} detailsOpen={detailsOpen} onDetails={() => setDetailsOpen(!detailsOpen)}
                onMode={(mode) => edit({ mode, answers: family.answers })} onAnswer={answer}
                onAcceptProposals={() => acceptProposals(kind)}
                onAccept={(patch) => edit({ mode: "on", answers: { ...working.current.families[kind]?.answers, ...patch } })} />
            )}
          </> : <section className="grid gap-2" aria-label={copy.summary}>
            <h3 className="text-lg font-semibold">{copy.summary}</h3>
            <p className="text-sm text-darkBlue/75">{copy.schedule}</p>
            {migration?.lastImport && <p className="text-sm text-darkBlue/75">
              Dernière période Skello importée du {formatHrDate(migration.lastImport.from)} au {formatHrDate(migration.lastImport.to)}.
              Les nouvelles dates sont proposées après cet historique.
            </p>}
            {hrSteps.map(([key, title], index) => {
              const status = overview.statuses[key];
              const candidate = draft.families[key] || emptyFamily;
              const recorded = !editableKinds.includes(key) && (overview.planned[key] || overview.active[key]);
              const review = simplified && !recorded ? hrFamilyReview(key, candidate, status, hasRule(key) ? null : conventionModel) : null;
              const actions = recorded ? [] : review?.actions ?? hrAnswerActions(key, candidate, status);
              const modelFields = hrModelFields(key, conventionModel);
              const proposalCount = Object.keys(review?.prepared || {}).length;
              const answersByOrigin = !simplified && candidate.mode === "on" && Object.entries(candidate.answers).reduce((groups, [fieldKey, item]) => {
                if (item.status === "confirmed") {
                  const origin = item.origin === "model" ? modelFields[fieldKey]?.origin : "custom";
                  if (origin) (groups[origin] ??= []).push(hrFieldLabels[fieldKey] || "Repas dus");
                }
                return groups;
              }, {});
              const actionList = (items) => <ul className="grid gap-1">{items.map(({ key: fieldKey, message }) => <li key={fieldKey}>
                <button type="button" disabled={busy} className="text-left text-sm font-medium text-blue underline"
                  onClick={() => goToAnswer(index, key, fieldKey)}>{message}</button>
              </li>)}</ul>;
              return <div key={key} className="min-w-0 space-y-2 rounded-xl border border-darkBlue/10 bg-white px-3 py-2.5">
                <button type="button" onClick={() => go(index)} disabled={busy}
                  className="grid w-full gap-1 text-left hover:text-blue mobile:grid-cols-2">
                  <strong>{title}</strong>
                  <span className="text-sm">{simplified && !recorded && status.status === "not_applicable" && key !== "clockRules"
                    ? "Désactivée · prête à programmer" : familyStatus(key, true)}</span>
                </button>
                {recorded && <p className="text-xs text-darkBlue/70">{hrRecordedOrigin(recorded.imported)} · Conservée</p>}
                {proposalCount > 0 && <div className="flex flex-wrap items-center gap-2 rounded-lg bg-[#edf3fc] px-3 py-2">
                  <span className="mr-auto text-sm font-medium">{proposalCount === 1 ? "1 valeur proposée" : `${proposalCount} valeurs proposées`} par Gusto · À confirmer</span>
                  {key === "overtime" && <p className="w-full text-xs text-darkBlue/75">{overtimeScope}</p>}
                  <button type="button" className={button} disabled={busy} onClick={() => go(index)}>Voir les propositions</button>
                  <button type="button" className={primary} disabled={busy || pending > 0} onClick={() => acceptProposals(key)}>Retenir les règles proposées</button>
                </div>}
                {review && (review.counts.confirmed > 0 || review.counts.custom > 0) && <p className="text-xs text-darkBlue/75">
                  {[
                    review.counts.confirmed > 0 && `${review.counts.confirmed} ${review.counts.confirmed === 1 ? "valeur Gusto confirmée" : "valeurs Gusto confirmées"}`,
                    review.counts.custom > 0 && `${review.counts.custom} ${review.counts.custom === 1 ? "valeur personnalisée" : "valeurs personnalisées"}`,
                  ].filter(Boolean).join(" · ")}
                </p>}
                {!recorded && answersByOrigin && Object.keys(answersByOrigin).length > 0 && <details className="text-xs text-darkBlue/75">
                  <summary className="cursor-pointer text-blue">Origine des réponses enregistrées dans le brouillon</summary>
                  <ul className="mt-1 space-y-1">{Object.entries(answersByOrigin).map(([origin, fields]) => <li key={origin}><strong>{hrOriginLabels[origin]}</strong> · {fields.join(", ")}</li>)}</ul>
                </details>}
                {actions.length > 0 && actionList(actions.slice(0, 3))}
                {actions.length > 3 && <details>
                  <summary className="cursor-pointer text-sm text-blue">Voir les autres réponses à compléter</summary>
                  {actionList(actions.slice(3))}
                </details>}
                {status.invalid && !actions.length && (!hasRule(key) || editableKinds.includes(key)) &&
                  <p className="text-xs text-[#815120]">Ouvrez cette famille et vérifiez les valeurs avant de programmer la règle.</p>}
              </div>;
            })}
            {(simplified || migration?.importedLeaveThrough) && <details className="text-sm text-darkBlue/75">
              <summary className="cursor-pointer font-semibold text-blue">Soldes et réglages individuels</summary>
              <p className="mt-1">Vérifiez les volumes contractuels et les éventuels soldes de départ dans la fiche de chaque salarié.
                {migration?.importedLeaveThrough && ` Des soldes Skello ont déjà été repris, avec une date de solde allant jusqu’au ${formatHrDate(migration.importedLeaveThrough)}. Vérifiez leur date et leur unité avant toute nouvelle saisie.`}
              </p>
            </details>}
            <button type="button" className={primary} disabled={busy || pending > 0 || conflict || !canCompare} onClick={compare}>
              Voir les règles et les dates proposées
            </button>
          </section>}
          {blockedKinds.length > 0 && <HrNotice tone="warning" title="Export à débloquer">Le Rapport RH indique les réglages ou les corrections nécessaires pour cette période.</HrNotice>}
          {preview && <section ref={previewHeading} className="scroll-mt-2">
            <h3 className="mb-2 text-base font-semibold">Règles et dates à confirmer</h3>
            {overlap && <HrNotice tone="warning" title="Une date recoupe l’historique Skello">
              Vérifiez les dates avant de programmer les règles. La dernière période importée se termine le {formatHrDate(migration.lastImport.to)}.
            </HrNotice>}
            {balanceOverlap && <HrNotice tone="warning" title="Vérifiez la date de démarrage des congés">
              Le démarrage proposé précède ou coïncide avec un solde Skello repris au {formatHrDate(migration.importedLeaveThrough)}.
            </HrNotice>}
            <Comparison preview={preview} minimum={overview.minimumDate} busy={busy} onDate={changeDate} />
          </section>}

          {step === hrSteps.length && history.length > 0 && <details className="rounded-xl border border-darkBlue/10 p-3">
            <summary className="cursor-pointer font-semibold">Historique de configuration</summary>
            <ul className="mt-2 grid gap-2">{history.map((batch) => <li key={batch.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>{batch.effect} · {batch.kinds.map((key) => hrSteps.find(([kind]) => key === kind)?.[1]).join(", ")}{batch.restoredAt && " · Restauré"}</span>
              {batch.canRestore && <button type="button" className={button} disabled={busy} onClick={() => setRestore(batch)}>Annuler cette programmation</button>}
            </li>)}</ul>
          </details>}
          {restore && <div className="grid gap-2 rounded-lg bg-darkBlue/5 p-3 text-sm">
            <p>{copy.restore} {restore.effect} ?</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={button} onClick={() => setRestore(null)}>Annuler</button>
              <button type="button" className={primary} disabled={busy} onClick={restoreScheduled}>Rétablir les règles précédentes</button>
            </div>
          </div>}

        </>}
      </div>
      </div>
      {draft && <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t border-darkBlue/10 bg-white px-4 py-2.5 mobile:px-5">
          {preview?.token && <div className="flex w-full flex-wrap items-center justify-between gap-2 border-b border-darkBlue/10 pb-2">
            <label className="flex min-w-0 items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy}
              onChange={(event) => setConfirmed(event.target.checked)} /> {copy.confirm}</label>
            <button type="button" className={primary} disabled={!confirmed || busy || pending > 0} onClick={apply}>Programmer les règles confirmées</button>
          </div>}
            {!setupScreen && step > 0 && <button type="button" className={button} disabled={busy} onClick={() => go(step - 1)}>Précédent</button>}
            {!setupScreen && step < hrSteps.length && <button type="button" className={primary} disabled={busy} onClick={() => go(step + 1)}>
              {step === hrSteps.length - 1 ? "Voir le récapitulatif" : simplified && !currentReady ? "Continuer plus tard" : "Étape suivante"}
            </button>}
            <button type="button" className={button} disabled={busy} onClick={close}>Fermer le brouillon</button>
            <span role="status" className="ml-auto text-xs text-darkBlue/70">{pending ? "Enregistrement du brouillon…" : !error && (draft && revision.current ? "Brouillon à jour" : "")}</span>
          </footer>}
      </div>
    </dialog>, document.body)}
  </>;
}
