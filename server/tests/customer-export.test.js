const test = require("node:test");
const assert = require("node:assert/strict");
const { unzipSync, strFromU8 } = require("fflate");
const { normalizeCompany } = require("../services/customers/company.service");
const {
  selection,
  workbook,
  rowsFor,
} = require("../services/customers/customer-export.service");

test("raison sociale facultative, sans réécriture des sigles", () => {
  assert.equal(
    normalizeCompany("  Étoile   &  Cie – SARL  "),
    "Étoile & Cie – SARL",
  );
  for (const empty of [null, undefined, "  "])
    assert.equal(normalizeCompany(empty), "");
  for (const invalid of [{}, ["a"], "a".repeat(161)])
    assert.throws(() => normalizeCompany(invalid));
});
test("sélection bornée au restaurant, dates, réservations, tags et coordonnées", () => {
  const { filter } = selection("r1", {
    companyName: true,
    email: true,
    tag: "regular",
    from: "2026-03-29",
    to: "2026-03-29",
    min: "1",
  });
  assert.equal(filter.restaurant_id, "r1");
  assert.equal(filter.tags, "regular");
  assert.equal(
    +filter.lastReservationAt.$lt - +filter.lastReservationAt.$gte,
    23 * 3600000,
  );
  const autumn = selection("r1", { from: "2026-10-25", to: "2026-10-25" })
    .filter.lastReservationAt;
  assert.equal(autumn.$lt - autumn.$gte, 25 * 3600000);
  assert.equal(
    filter.lastReservationAt.$gte.toISOString(),
    "2026-03-28T23:00:00.000Z",
  );
  for (const f of [
    { restaurant_id: "r2" },
    { email: { $ne: null } },
    { tag: [] },
    { min: "-1" },
    { from: "2026-02-31" },
    { min: 4, max: 1 },
  ])
    assert.throws(() => selection("r1", f));
});
test("XLSX sans formule ni colonne cachée, accents, téléphones et zéros", () => {
  const cols = ["companyName", "phone", "reservations"];
  const rows = rowsFor(
    [
      {
        companyName: "=Été & Cie",
        phone: "+33123456789",
        stats: { reservationsTotal: 3, reservationsCanceled: 3 },
        notes: "secret",
      },
      { phone: "0123456789" },
    ],
    cols,
  );
  assert.equal(rows[1][2], 0);
  assert.equal(rows[2][2], "");
  const xml = strFromU8(unzipSync(workbook(rows))["xl/worksheets/sheet1.xml"]);
  assert.match(xml, /inlineStr/);
  assert.match(xml, /autoFilter/);
  assert.match(xml, /=Été &amp; Cie/);
  assert.match(xml, /\+33123456789/);
  assert.match(xml, /0123456789/);
  assert.doesNotMatch(xml, /<f>|secret/);
  assert.throws(() => rowsFor([], ["notes"]));
  assert.throws(() => rowsFor([], []));
});

test("la société ne sort pas dans les réponses des réservations publiques", () => {
  const {
    omitReservationArrival,
  } = require("../services/reservations/reservation-arrival.service");
  assert.deepEqual(
    omitReservationArrival({
      customerCompanyName: "privé",
      status: "Confirmed",
    }),
    { status: "Confirmed" },
  );
});
