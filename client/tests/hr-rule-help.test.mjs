import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { hrExamples, hrRuleHelp } from "../src/components/dashboard/employees/hr-rule-help.mjs";
import { overtimeHelpExamples, settingsHelp } from "../src/components/dashboard/employees/personnel-settings-help.mjs";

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

test("planning gates the counter on visible eligible employees and renders numeric zero", () => {
  const read = (name) => readFileSync(new URL(`../src/components/dashboard/employees/${name}.employees.component.js`, import.meta.url), "utf8");
  assert.match(read("planning"), /filteredEmployees\.some\(.*hasCounter === true\)/);
  assert.match(read("planning-grid"), /Number\.isFinite\(counter\?\.balance\)/);
  assert.match(read("planning-grid"), /Number\.isFinite\(counter\?\.annualRemaining\)/);
});

test("RH tooltips explain the configured overtime bands and monthly structural basis", () => {
  const hcr = { ordinary: 35, firstEnd: 39, secondEnd: 43, firstRate: 10, secondRate: 20, lastRate: 50,
    complementBand: 10, complementFirstRate: 10, complementLastRate: 25 };
  const standard = overtimeHelpExamples(hcr);
  assert.deepEqual(standard.fullTime, { base: 2100, worked: 2520, bands: [[240, 10], [180, 20], [0, 50]] });
  assert.deepEqual(standard.partTime, { base: 1200, worked: 1440, bands: [[120, 10], [120, 25]] });
  assert.deepEqual(standard.structural, { base: 2100, contract: 2340, weekly: 240, monthly: 1040 });
  assert.match(settingsHelp.structuralProration, /répartit.*jours de travail de référence.*jours compris dans la période/);

  const custom = overtimeHelpExamples({ ...hcr, firstEnd: 37, secondEnd: 40, firstRate: 15, complementBand: 15 });
  assert.deepEqual(custom.fullTime.bands, [[120, 15], [180, 20], [120, 50]]);
  assert.deepEqual(custom.partTime.bands, [[180, 10], [60, 25]]);
  assert.deepEqual(custom.structural, { base: 2100, contract: 2220, weekly: 120, monthly: 520 });
  assert.equal(overtimeHelpExamples({ ...hcr, ordinary: 24 }).partTime, undefined);
  assert.equal(overtimeHelpExamples({ ...hcr, firstEnd: null }).fullTime, undefined);
});
