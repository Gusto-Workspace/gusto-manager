import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { hrExamples, hrRuleHelp } from "../src/components/dashboard/employees/hr-rule-help.mjs";
import { hrAnswerActions, hrFamilyReview, hrModelFields, hrPreparedAnswers, hrProposedEffectMinimum, hrResumeStep, hrSections, hrSetupScreen, hrSteps, mealAmountHelp, questionsFor } from "../src/components/dashboard/employees/hr-questionnaire.mjs";
import convention from "../../server/services/employees/hr-convention-model.service.js";

test("the six settings families share contextual help with the migration preview", () => {
  for (const family of ["rules", "overtime", "hoursRules", "absenceRules", "leaveRules", "clockRules"]) {
    assert.ok(hrRuleHelp[family].intro);
    assert.ok(hrRuleHelp[family].date);
  }
  assert.match(hrRuleHelp.hoursRules.start, /Fixer le solde.*dimanche précédent/);
  assert.match(hrExamples.hoursRules.enhanced, /3 h majorées à 10 % ajoutent 3 h 18/);
  assert.match(hrRuleHelp.absenceRules.categories, /par jour, même pour une demi-journée/);
  assert.match(hrRuleHelp.clockRules.pause, /en l’absence de pause pointée/);
  assert.match(hrExamples.clockRules.pause, /7 h 40.*7 h 30/);
  assert.match(hrRuleHelp.clockRules.date, /au pointage d’entrée.*déjà commencés gardent leur règle/);
  assert.match(hrRuleHelp.clockRules.disabled, /heures pointées sans arrondi.*pause pointée.*planning/);
  assert.match(hrRuleHelp.rules.amount, /vide.*zéro/i);
});

test("each questionnaire family has its own restaurant and administration wording", () => {
  assert.deepEqual(hrSteps.map(([kind]) => kind), ["clockRules", "overtime", "hoursRules", "leaveRules", "absenceRules", "rules"]);
  for (const [kind, , owner, admin] of hrSteps) {
    assert.match(owner, /vous|vos|votre/i);
    assert.match(admin, /le restaurant/i);
    assert.doesNotMatch(admin, /\b(?:vous|vos|votre)\b/i);
    assert.ok(questionsFor(kind, {}).length > 0);
  }
});

test("les choix conditionnels gardent une place unique dans les groupes des deux parcours", () => {
  const scenarios = [
    ...hrSteps.map(([kind]) => [kind, {}]),
    ["rules", { mode: { value: "combined" }, basis: { value: "criteria" } }],
    ["rules", { mode: { value: "tickets" }, basis: { value: "monthly" } }],
    ["rules", { mode: { value: "basket" } }],
    ["overtime", { source: { value: "planning" }, nightRate: { value: 0 } }],
  ];
  for (const [family, answers] of scenarios) {
    const displayed = hrSections[family].flatMap(({ keys }) => keys);
    for (const { key } of questionsFor(family, answers)) {
      assert.equal(displayed.filter((field) => field === key).length, 1, `${family} · ${key}`);
    }
  }
});

test("le récapitulatif nomme les réponses manquantes et corrige une borne de tranche précise", () => {
  const confirmed = (value) => ({ status: "confirmed", value });
  const family = { mode: "on", answers: { source: confirmed("hybrid"), ordinary: confirmed(35), firstEnd: confirmed(39),
    secondEnd: confirmed(38), nightRate: confirmed(0), nightEnd: confirmed("07:00") } };
  const actions = hrAnswerActions("overtime", family, { status: "to_confirm", missingFields: ["nightStart"] });
  assert.deepEqual(actions.map(({ key }) => key), ["nightStart", "secondEnd"]);
  assert.match(actions[0].message, /début de nuit à renseigner/);
  assert.match(actions[1].message, /deuxième tranche.*après la première/);
  assert.deepEqual(hrAnswerActions("absenceRules", {}, { status: "unconfigured", missingFields: ["activation"] })[0].key, "activation");
  assert.match(mealAmountHelp("tickets"), /détail Excel.*nombre de titres.*reste le même/);
});

test("HCR prépare uniquement les réponses absentes et distingue modèle et pratiques Gusto", () => {
  const { currentHrModel: model } = convention;
  const family = { mode: "on", answers: { ordinary: { status: "confirmed", value: 34 }, firstRate: { status: "to_confirm" } } };
  const prepared = hrPreparedAnswers("overtime", family, model);
  assert.equal(hrModelFields("overtime", model).secondRate.origin, "reference");
  assert.equal(hrModelFields("overtime", model).countHolidays.origin, "gusto");
  assert.deepEqual(prepared.secondRate, { status: "confirmed", origin: "model", value: 20 });
  for (const key of ["ordinary", "firstRate", "creditedAbsences", "holidayRate", "source"]) assert.equal(prepared[key], undefined);
  assert.deepEqual(hrPreparedAnswers("rules", { mode: null, answers: {} }, model), {});
  assert.deepEqual(hrPreparedAnswers("clockRules", { mode: "off", answers: {} }, model), {});
  assert.deepEqual(hrPreparedAnswers("clockRules", { mode: "unknown", answers: {} }, model), {});
  assert.equal(hrModelFields("clockRules", model).earlyIn.value, "clocked");
});

test("le récapitulatif HCR distingue les propositions, les décisions et les valeurs différées", () => {
  const { currentHrModel: model } = convention;
  const family = { mode: "on", answers: {
    ordinary: { status: "confirmed", origin: "model", value: 35 },
    firstEnd: { status: "confirmed", value: 40 },
    secondEnd: { status: "to_confirm" },
  } };
  const status = { status: "to_confirm", missingFields: ["source", "secondEnd", "firstRate", "secondRate"] };
  const review = hrFamilyReview("overtime", family, status, model);
  assert.deepEqual(review.counts, { confirmed: 1, custom: 1 });
  assert.deepEqual(review.actions.map(({ key }) => key), ["source", "secondEnd"]);
  assert.match(review.actions[1].message, /proposition différée à confirmer/);
  assert.equal(review.prepared.firstRate.value, 10);
  assert.equal(review.prepared.secondEnd, undefined);
  assert.deepEqual(hrFamilyReview("overtime", family, status, null).actions, hrAnswerActions("overtime", family, status));
});

test("la reprise simplifiée avance vers la première étape utile et conserve les règles enregistrées", () => {
  const overview = {
    step: 0, active: { clockRules: {} }, planned: { hoursRules: {} },
    statuses: { overtime: { status: "confirmed" }, absenceRules: { status: "not_applicable" } },
  };
  assert.equal(hrResumeStep(overview), 3);
  assert.equal(hrResumeStep({ ...overview, step: 5 }), 5);
  assert.equal(hrResumeStep({ ...overview, step: 6 }), 3);
  overview.active.leaveRules = {};
  overview.planned.rules = {};
  assert.equal(hrResumeStep(overview), hrSteps.length);
});

test("le choix initial laisse place au brouillon et les propositions de dates suivent l’historique", () => {
  const overview = { model: convention.currentHrModel, revision: 0, missingKinds: hrSteps.map(([kind]) => kind) };
  assert.equal(hrSetupScreen(overview), "paths");
  assert.equal(hrSetupScreen({ ...overview, revision: 2 }), null);
  assert.equal(hrSetupScreen({ ...overview, missingKinds: ["rules"] }), null);
  assert.equal(hrSetupScreen({ ...overview, missingKinds: [] }), null);
  assert.equal(hrSetupScreen({ ...overview, revision: 1, setup: { path: "simplified", convention: null } }), "convention");
  assert.equal(hrSetupScreen({ ...overview, revision: 1, setup: { path: "simplified", convention: "other" } }), "other");
  assert.equal(hrSetupScreen({ ...overview, revision: 1, setup: { path: "custom", convention: "hcr" } }), null);
  const migration = { minimumDate: "2026-12-09", migration: { lastImport: { to: "2026-12-31" }, importedLeaveThrough: "2027-01-31" } };
  assert.equal(hrProposedEffectMinimum(migration, "overtime"), "2027-01-01");
  assert.equal(hrProposedEffectMinimum(migration, "leaveRules"), "2027-02-01");
  assert.equal(hrProposedEffectMinimum({ minimumDate: "2026-12-09" }, "rules"), "2026-12-09");
});

test("planning gates the counter on visible eligible employees and renders numeric zero", () => {
  const read = (name) => readFileSync(new URL(`../src/components/dashboard/employees/${name}.employees.component.js`, import.meta.url), "utf8");
  assert.match(read("planning"), /filteredEmployees\.some\(.*hasCounter === true\)/);
  assert.match(read("planning-grid"), /Number\.isFinite\(counter\?\.balance\)/);
  assert.match(read("planning-grid"), /Number\.isFinite\(counter\?\.annualRemaining\)/);
});
