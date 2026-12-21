const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const React = require("react");
const {
  buildSlotCoverLimitsSnapshot, normalizeSlotCoverLimitsForForm, mergeSavedLimits,
} = require("../src/components/dashboard/reservations/parameters/slot-cover-limits");
const { renderToStaticMarkup } = require("react-dom/server");
const babel = require("next/dist/compiled/babel/core");
const packages = require("next/dist/compiled/babel-packages");

const filename = require.resolve("../src/components/dashboard/reservations/parameters/slots.parameters.component");
const { code } = babel.transformSync(fs.readFileSync(filename, "utf8"), {
  filename, babelrc: false, configFile: false,
  presets: [[packages.presetReact().default, { runtime: "automatic" }]],
  plugins: [packages.pluginTransformModulesCommonjs().default],
});
const loaded = {};
new Function("require", "exports", code)((name) => {
  if (name.startsWith(".")) return {};
  if (name.startsWith("@/")) return require("../src/_assets/utils/reservation-service-time");
  return require(name);
}, loaded);

test("les limites restent accessibles le lundi fermé ou hors des horaires", () => {
  for (const isClosed of [true, false]) {
    const html = renderToStaticMarkup(React.createElement(loaded.default, {
      register: () => ({}), watch: () => undefined, interval: 15,
      restaurantData: { opening_hours: [{ isClosed, hours: [{ open: "19:05", close: "21:05" }] }] },
      slotCoverLimits: [
        { day: 0, time: "12:07", maxCovers: 8 },
        { time: "00:20", maxCovers: 4 },
        { day: 1, time: "13:03", maxCovers: 5 },
      ],
    }));
    for (const time of ["12:07", "00:20"]) {
      assert.equal(html.split(">" + time + "<").length, 2, time);
    }
    assert.ok(html.includes('value="8"'));
    assert.ok(!html.includes(">13:03<"));
    assert.equal(html.includes(">19:05<"), !isClosed);
    assert.equal(html.split("Activer une capacité max").length - 1, isClosed ? 2 : 11);
    assert.ok(html.includes("Ajouter"));
  }
});

test("un jour fermé sans limites propose uniquement la saisie libre", () => {
  const html = renderToStaticMarkup(React.createElement(loaded.default, {
    register: () => ({}), watch: () => undefined, interval: 15,
    sameHoursAsRestaurant: false, reservationHours: [{ isClosed: true }],
  }));
  assert.ok(html.includes('type="time"'));
  assert.ok(html.includes("Fermé habituellement"));
  assert.ok(!html.includes("Activer une capacité max"));
});

test("les modifications locales des autres jours subsistent sans restaurer les suppressions", () => {
  const global = { day: null, time: "19:00", maxCovers: 10, active: true };
  const monday = { day: 0, time: "02:00", maxCovers: 4, active: true };
  const tuesday = { day: 1, time: "12:00", maxCovers: 8, active: true };
  const old = normalizeSlotCoverLimitsForForm([global, monday, tuesday]);
  assert.equal(old[0].day, null);
  const draft = normalizeSlotCoverLimitsForForm([
    global, monday, { ...global, day: 0 }, { ...tuesday, maxCovers: 9 },
  ]);
  const saved = normalizeSlotCoverLimitsForForm([global, tuesday, { ...global, day: 0, active: false }]);
  const merged = mergeSavedLimits(draft, buildSlotCoverLimitsSnapshot(old), saved);
  assert.deepEqual(merged.map(l => [l.day, l.time, l.maxCovers, l.active]), [
    [null, "19:00", "10", true], [1, "12:00", "9", true], [0, "19:00", "10", false],
  ]);
});
