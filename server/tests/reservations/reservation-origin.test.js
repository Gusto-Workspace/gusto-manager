const test = require("node:test");
const assert = require("node:assert/strict");
const Restaurant = require("../../models/restaurant.model");

const dedicated = {
  website: "https://restaurant.example/menu",
  reservationOrigin: "https://booking.example",
};

test("Restaurant valide une origine HTTPS facultative", () => {
  const field = "reservationOrigin";
  const errorFor = (value) => new Restaurant({ [field]: value }).validateSync()?.errors[field];

  assert.equal(errorFor(undefined), undefined);
  assert.equal(errorFor(""), undefined);
  assert.equal(errorFor(dedicated.reservationOrigin), undefined);
  for (const invalid of [
    "http://localhost:8006", "https://booking.example/reservations",
    "https://booking.example/?", "https://booking.example/#",
    "https://staff@booking.example", "booking.example", "https://booking.example\\path",
  ]) {
    assert.ok(errorFor(invalid), invalid);
  }
});

test("origine dédiée, suppression et replis historiques", () => {
  const {
    normalizeReservationOrigin, resolveReservationOrigin, resolveReservationRedirectBase,
  } = require("../../services/reservations/reservation-origin.service");

  assert.equal(normalizeReservationOrigin(" https://BOOKING.example:443/ "), dedicated.reservationOrigin);
  assert.equal(normalizeReservationOrigin(" "), "");
  assert.equal(resolveReservationOrigin(dedicated), dedicated.reservationOrigin);
  assert.equal(resolveReservationOrigin({ ...dedicated, reservationOrigin: "" }), "https://restaurant.example");
  assert.equal(resolveReservationOrigin({ website: "restaurant.example/menu" }), "https://restaurant.example");
  assert.equal(resolveReservationOrigin({}), "");
  assert.equal(resolveReservationRedirectBase({}, "https://legacy.example/form"), "https://legacy.example");
  assert.equal(resolveReservationRedirectBase({}, "https://legacy.example/path", { legacyBaseUrl: true }), "https://legacy.example/path");
});

test("la destination est configurée côté serveur et les origines étrangères sont refusées", () => {
  const { resolveReservationRedirectBase } = require("../../services/reservations/reservation-origin.service");

  assert.equal(resolveReservationRedirectBase(dedicated), dedicated.reservationOrigin);
  assert.equal(resolveReservationRedirectBase(dedicated, "https://booking.example/form"), dedicated.reservationOrigin);
  for (const invalid of [
    dedicated.website, "https://booking.example.other.example", "http://booking.example",
    "https://booking.example:444", "https://user@booking.example", "blob:https://booking.example/1",
    "http://localhost:8006", "invalid",
  ]) {
    assert.throws(() => resolveReservationRedirectBase(dedicated, invalid), { status: 400 });
  }
});

test("la recette locale utilise le port module déjà admis par le CORS de develop", () => {
  const { resolveReservationOrigin, resolveReservationRedirectBase } = require("../../services/reservations/reservation-origin.service");
  const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "test";
    const local = { ...dedicated, reservationOrigin: "https://localhost:8006" };
    assert.equal(resolveReservationOrigin(local), "http://localhost:8006");
    assert.equal(resolveReservationRedirectBase(local, "http://localhost:8006/reservations"), "http://localhost:8006");
    assert.throws(() => resolveReservationRedirectBase(local, "http://localhost:8002"), { status: 400 });
    process.env.NODE_ENV = "production";
    assert.equal(resolveReservationOrigin(local), "https://localhost:8006");
    assert.throws(() => resolveReservationRedirectBase(local, "http://localhost:8006"), { status: 400 });
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

test("les emails de confirmation et de rappel lient la gestion à l’origine résolue", async (t) => {
  const brevo = require("sib-api-v3-sdk");
  const { sendReservationEmail } = require("../../services/reservations/reservations-mailer.service");
  const { verifyReservationManageToken } = require("../../services/reservations/reservation-manage-token.service");
  const delivered = [];
  const OriginalApi = brevo.TransactionalEmailsApi;
  brevo.TransactionalEmailsApi = class {
    async sendTransacEmail(message) { delivered.push(message); }
  };
  t.after(() => { brevo.TransactionalEmailsApi = OriginalApi; });
  const previous = { BREVO_API_KEY: process.env.BREVO_API_KEY, JWT_SECRET: process.env.JWT_SECRET };
  process.env.BREVO_API_KEY = "reservation-origin-test";
  process.env.JWT_SECRET = "reservation-origin-test";
  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  const reservation = { _id: "resa-test", customerEmail: "booking@example.invalid", numberOfGuests: 2 };
  for (const type of ["confirmed", "reminder24h"]) {
    for (const [restaurant, origin] of [
      [dedicated, "https://booking.example"],
      [{ website: dedicated.website }, "https://restaurant.example"],
    ]) {
      await sendReservationEmail(type, { restaurant, reservation });
      const link = new URL(delivered.at(-1).htmlContent.match(/href="([^"]+\/manage\?token=[^"]+)"/)[1]);
      assert.equal(link.origin, origin);
      assert.equal(link.pathname, "/reservations/resa-test/manage");
      assert.equal(verifyReservationManageToken(link.searchParams.get("token"), reservation._id), true);
    }
  }
});
