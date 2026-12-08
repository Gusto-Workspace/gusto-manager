const { isDeepStrictEqual } = require("node:util");
const Draft = require("../../models/hr-configuration-draft.model");
const Import = require("../../models/hr-configuration-import.model");
const Input = require("../../models/personnel-report-input.model");
const SkelloImport = require("../../models/skello-import.model");
const { isValidDateKey, toLocalDateKey } = require("./time-clock.service");
const { validAbsences } = require("./personnel-report-counters.service");
const { usesOptionalMealAmount, withStoredMealAmount } = require("./personnel-report-pay.service");
const { FORMAT, VERSION, guidedOriginPath, kinds, definitions, disabledRules, portableValues, HrConfigurationError } = require("./hr-configuration-format.service");
const { destination, futureDate, previewImport, applyImport, settings } = require("./hr-configuration-import.service");
const { currentHrModel, hrModel, modelField } = require("./hr-convention-model.service");

const isRecord = (value) => value && Object.getPrototypeOf(value) === Object.prototype;
const booleans = ["enhanced", "structuralMonthly", "countHolidays", "plannedNightGross", "excludeHolidays", "preserveCarry"];
const numbers = ["roundMinutes", "ordinary", "firstEnd", "secondEnd", "firstRate", "secondRate", "lastRate", "complementBand",
  "complementFirstRate", "complementLastRate", "workdays", "paidLeaveDays", "nightRate", "sundayRate", "holidayRate", "referenceMonth", "quantity", "amount"];
const nullable = ["paidLeaveDays", "nightRate", "sundayRate", "holidayRate", "amount", "planningAttribution", "weekdays"];
const choices = {
  source: ["planning", "validated", "hybrid"], planningAttribution: ["shiftStart"], pause: ["clocked", "plannedMinimum", "plannedFallback"],
  unit: ["workdays", "businessDays"], mode: ["combined", "indemnities", "tickets", "basket"], basis: ["days", "monthly", "service", "criteria"],
};

function validAnswer(key, value) {
  if (value === null) return nullable.includes(key);
  if (booleans.includes(key) || key === "reviewCategories") return typeof value === "boolean";
  if (numbers.includes(key)) return Number.isFinite(value) && value >= 0 && value <= 1_000_000;
  if (Object.hasOwn(choices, key)) return choices[key].includes(value);
  if (["earlyIn", "lateIn", "earlyOut", "lateOut"].includes(key)) return ["planned", "clocked"].includes(value);
  if (["assimilated", "creditedAbsences"].includes(key)) return validAbsences(value);
  if (key === "weekdays") return Array.isArray(value) && value.length <= 7 && new Set(value).size === value.length &&
    value.every((day) => Number.isInteger(day) && day >= 1 && day <= 7);
  if (key === "categories") return isDeepStrictEqual(portableValues("absenceRules", { categories: value }), { categories: value });
  if (key === "criteria") return Array.isArray(value) && value.length <= 5 && value.every((item) =>
    isRecord(item) && Object.keys(item).length === 4 && ["start", "end"].every((name) => item[name] === null ||
      (typeof item[name] === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(item[name]))) &&
    ["minimum", "maximum"].every((name) => item[name] === null || (Number.isInteger(item[name]) && item[name] >= 0 && item[name] <= 1_000_000)));
  if (key === "start") return isValidDateKey(value);
  if (key === "startMonth") return typeof value === "string" && /^\d{4}-\d{2}$/.test(value) && isValidDateKey(`${value}-01`);
  return ["nightStart", "nightEnd"].includes(key) && typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function validateSetup(setup) {
  if (setup === null) return;
  if (!isRecord(setup) || Object.keys(setup).length !== 3 || !["simplified", "custom"].includes(setup.path) ||
      ![null, "hcr", "other"].includes(setup.convention) ||
      (setup.convention === "hcr" ? !hrModel(setup.modelVersion) : setup.modelVersion !== null)) {
    throw new HrConfigurationError("Parcours ou convention collective invalide.");
  }
}

function validateDraft({ families, step, revision, effects = {}, setup }) {
  validateSetup(setup);
  const model = hrModel(setup?.modelVersion);
  if (!Number.isSafeInteger(revision) || revision < 0 || !Number.isInteger(step) || step < 0 || step > kinds.length ||
      !isRecord(families) || !isRecord(effects) || Object.entries(effects).some(([kind, date]) => !kinds.includes(kind) ||
        !isValidDateKey(date))) throw new HrConfigurationError("Brouillon de configuration RH invalide.");
  for (const [kind, family] of Object.entries(families)) {
    if (!Object.hasOwn(definitions, kind) || !isRecord(family) || Object.keys(family).length !== 2 ||
        !["on", "off", "unknown", null].includes(family.mode) || !isRecord(family.answers)) {
      throw new HrConfigurationError("Famille de questions RH invalide.");
    }
    for (const [key, response] of Object.entries(family.answers)) {
      const allowed = (key !== "enabled" && definitions[kind].includes(key)) || (kind === "absenceRules" && key === "reviewCategories");
      const proposed = modelField(model, kind, key);
      const fromModel = response?.origin === "model" && proposed && isDeepStrictEqual(response.value, proposed.value);
      if (!allowed || !isRecord(response) || (response.status === "to_confirm" ? Object.keys(response).length !== 1 :
        response.status !== "confirmed" || !Object.hasOwn(response, "value") || !validAnswer(key, response.value) ||
          Object.keys(response).length !== (fromModel ? 3 : 2))) {
        throw new HrConfigurationError("Réponse de configuration RH invalide.");
      }
    }
  }
}

function questionnaireRule(kind, family) {
  if (!family?.mode) return { status: "unconfigured", missing: 1, missingFields: ["activation"] };
  if (family.mode === "unknown") return { status: "to_confirm", missing: 1, missingFields: ["activation"] };
  if (family.mode === "off") return { status: "not_applicable", values: disabledRules[kind], missing: 0 };
  const answers = Object.fromEntries(Object.entries(family.answers).filter(([, answer]) => answer.status === "confirmed")
    .map(([key, answer]) => [key, answer.value]));
  let required = definitions[kind].filter((key) => key !== "enabled");
  let values = { ...answers };
  if (kind === "clockRules" || kind === "overtime") values.enabled = true;
  if (kind === "overtime") {
    if (answers.source && answers.source !== "planning") {
      required = required.filter((key) => key !== "planningAttribution");
      values.planningAttribution = null;
    }
    if (answers.nightRate === null) {
      required = required.filter((key) => !["nightStart", "nightEnd", "plannedNightGross"].includes(key));
      Object.assign(values, { nightStart: null, nightEnd: null, plannedNightGross: false });
    }
  }
  if (kind === "rules") {
    required = ["mode"];
    if (answers.mode === "basket") required.push("amount");
    else if (answers.mode) {
      required.push("basis");
      if (answers.mode === "combined") required.push("amount");
      if (["days", "monthly"].includes(answers.basis)) required.push("quantity");
      if (answers.basis === "criteria") required.push("criteria");
    }
    values = Object.fromEntries(required.filter((key) => Object.hasOwn(answers, key)).map((key) => [key, answers[key]]));
    if (Object.hasOwn(answers, "amount")) values.amount = answers.amount;
  }
  if (kind === "absenceRules") {
    required = ["categories", "reviewCategories"];
    values = { categories: answers.categories };
  }
  const missingFields = required.filter((key) => !Object.hasOwn(answers, key) || (key === "reviewCategories" && answers[key] !== true));
  if (missingFields.length) return { status: "to_confirm", missing: missingFields.length, missingFields };
  const normalized = portableValues(kind, values);
  return normalized ? { status: "confirmed", values: normalized, missing: 0 } :
    { status: "to_confirm", missing: 1, invalid: true };
}

function assessment(draft) {
  return Object.fromEntries(kinds.map((kind) => [kind, questionnaireRule(kind, draft?.families[kind])]));
}

function answersFromRule(kind, values) {
  if (isDeepStrictEqual(values, disabledRules[kind])) return { mode: "off", answers: {} };
  const answers = Object.fromEntries(Object.entries(values).filter(([key, value]) => key !== "enabled" && validAnswer(key, value))
    .map(([key, value]) => [key, { status: "confirmed", value }]));
  if (kind === "absenceRules") answers.reviewCategories = { status: "confirmed", value: true };
  return { mode: "on", answers };
}

async function draftOverview({ restaurantId, ownerId }) {
  const restaurant = await destination(restaurantId, undefined, ownerId);
  const [draft, records, lastImport, lastImportedBalance] = await Promise.all([
    Draft.findById(restaurant._id).lean(),
    settings(restaurant),
    SkelloImport.findOne({ restaurant: restaurant._id, status: "complete" }).sort({ to: -1 }).select("from to -_id").lean(),
    Input.findOne({ restaurant: restaurant._id, kind: "leave", source: "skello" }).sort({ date: -1 }).select("date -_id").lean(),
  ]);
  const recordedVersions = new Map();
  const active = {};
  const scheduled = {};
  const today = toLocalDateKey(new Date());
  for (const record of records) {
    const { kind } = record;
    const values = portableValues(kind, record.values);
    if (!values) continue;
    const date = kind === "rules" && record.date !== "-" ? `${record.date}-01` : record.date;
    if (date <= today && active[kind]) continue;
    const version = { date, values, ...(kind === "hoursRules" && { start: values.start }) };
    recordedVersions.set(record._id, { revision: record.revision, version });
    if (date <= today) active[kind] = version;
    else (scheduled[kind] ??= []).unshift(version);
  }
  if (recordedVersions.size) {
    const ids = [...recordedVersions.keys()];
    const batches = await Import.find({ restaurant: restaurant._id, restoredAt: null, "changes.id": { $in: ids } })
      .select("changes.id changes.after.revision changes.origin.path changes.workflow -_id").lean();
    for (const { changes } of batches) {
      for (const { id, after, origin, workflow } of changes) {
        const recorded = recordedVersions.get(id);
        if (recorded && after?.revision === recorded.revision && (workflow === "import" || !workflow && origin?.path !== guidedOriginPath)) {
          recorded.version.imported = true;
        }
      }
    }
  }
  const planned = Object.fromEntries(Object.entries(scheduled).map(([kind, versions]) => [kind, versions[0]]));
  const prefill = Object.fromEntries(kinds.filter((kind) => planned[kind] || active[kind])
    .map((kind) => [kind, answersFromRule(kind, (planned[kind] || active[kind]).values)]));
  const missingKinds = kinds.filter((kind) => !active[kind] && !planned[kind]);
  const setup = draft?.setup || null;
  return { target: { id: String(restaurant._id), name: restaurant.name }, minimumDate: futureDate(),
    revision: draft?.revision || 0, step: draft?.step || 0, families: draft?.families || {}, effects: draft?.effects || {},
    setup, model: hrModel(setup?.modelVersion) || (missingKinds.length ? currentHrModel : null),
    migration: { lastImport, importedLeaveThrough: lastImportedBalance?.date || null },
    statuses: Object.fromEntries(Object.entries(assessment(draft)).map(([kind, { status, missing, invalid, missingFields }]) =>
      [kind, { status, missing, invalid, missingFields }])),
    active, planned, scheduled, prefill, missingKinds, needsSetup: missingKinds.length > 0 };
}

const staleDraft = () => new HrConfigurationError("Ce brouillon a changé dans une autre session. Rechargez-le avant de poursuivre.", 409);

async function saveDraft({ restaurantId, ownerId, draft }) {
  if (!draft || typeof draft !== "object") throw new HrConfigurationError("Brouillon manquant.");
  const restaurant = await destination(restaurantId, undefined, ownerId);
  const previous = await Draft.findById(restaurant._id).select("intents setup").lean();
  const setup = draft.setup === undefined ? previous?.setup || null : draft.setup;
  validateDraft({ ...draft, setup });
  if (previous?.setup?.modelVersion && previous.setup.modelVersion !== setup?.modelVersion) {
    throw new HrConfigurationError("La référence conventionnelle du brouillon a changé. Rechargez-le avant de poursuivre.", 409);
  }
  const enabled = Object.keys(draft.families).filter((kind) => draft.families[kind].mode === "on");
  const configured = enabled.some((kind) => !previous?.intents?.[kind]) ? await settings(restaurant) : [];
  const intents = Object.fromEntries(enabled.filter((kind) =>
    previous?.intents?.[kind] || !configured.some((record) => record.kind === kind))
    .map((kind) => [kind, previous?.intents?.[kind] || futureDate()]));
  try {
    const changed = await Draft.updateOne({ _id: restaurant._id, revision: draft.revision },
      { $set: { step: draft.step, families: draft.families, intents, effects: draft.effects || {}, setup }, $inc: { revision: 1 } },
      { upsert: draft.revision === 0 });
    if (!changed.modifiedCount && !changed.upsertedCount) throw staleDraft();
    return draftOverview({ restaurantId, ownerId });
  } catch (error) {
    if (error.code === 11000) throw staleDraft();
    throw error;
  }
}

async function manualPlan(args) {
  const { editableKinds = [] } = args;
  if (!Array.isArray(editableKinds) || editableKinds.some((kind) => !kinds.includes(kind))) {
    throw new HrConfigurationError("Familles de règles à modifier invalides.");
  }
  const questionnaireEdits = kinds.filter((kind) => editableKinds.includes(kind));
  const restaurant = await destination(args.restaurantId, undefined, args.ownerId);
  const draft = await Draft.findById(restaurant._id).lean();
  if (!draft || draft.revision !== args.revision) throw staleDraft();
  const date = toLocalDateKey(draft.updatedAt);
  const assessed = assessment(draft);
  const model = hrModel(draft.setup?.modelVersion);
  const meals = assessed.rules.values;
  const effect = args.effects?.rules || args.effect;
  if (usesOptionalMealAmount(meals) && draft.families.rules.answers.amount?.status !== "confirmed" && isValidDateKey(effect)) {
    const current = (await settings(restaurant)).find((item) => item.kind === "rules" && item.date <= effect.slice(0, 7));
    const values = { ...meals };
    delete values.amount;
    assessed.rules.values = portableValues("rules", withStoredMealAmount(values, current?.values));
  }
  const rules = Object.fromEntries(Object.entries(assessed).map(([kind, result]) => {
    const confirmed = Boolean(result.values);
    const modelKeys = Object.entries(draft.families[kind]?.answers || {})
      .filter(([key, answer]) => answer.origin === "model" && isDeepStrictEqual(result.values?.[key], answer.value))
      .map(([key]) => key).sort();
    const reason = model && modelKeys.length ? `Choix explicites du restaurant. Modèle ${model.version} · ${modelKeys.join(", ")}.`
      : "Choix explicites du restaurant dans le questionnaire.";
    return [kind, { status: confirmed ? "confirmed" : "to_confirm",
      origin: { system: "gusto", path: guidedOriginPath, consultedOn: date }, values: result.values || null,
      note: result.status === "not_applicable" ? "Dispositif déclaré non applicable par le restaurant."
        : confirmed ? "Choix confirmés dans le questionnaire." : "Réponses à compléter. Les réglages en vigueur seront conservés.",
      ...(confirmed && { review: { on: date, reason } }) }];
  }));
  return { ...args, questionnaireEdits, configuration: { format: FORMAT, version: VERSION, metadata: { source: "gusto", establishment: restaurant.name, collectedOn: date },
    rules, observations: [], questions: [] } };
}

async function previewDraft(args) {
  return previewImport(await manualPlan(args));
}

async function applyDraft(args) {
  const plan = await manualPlan(args);
  return applyImport({ ...plan, beforeApply: async (session) => {
    const lock = await Draft.updateOne({ _id: args.restaurantId, revision: args.revision }, { $inc: { applications: 1 } },
      { session, timestamps: false });
    if (!lock.modifiedCount) throw staleDraft();
  } });
}

module.exports = { questionnaireRule, draftOverview, saveDraft, previewDraft, applyDraft };
