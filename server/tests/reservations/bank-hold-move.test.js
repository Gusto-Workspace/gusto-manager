const test = require("node:test");
const assert = require("node:assert/strict");
const {
  reviewMove,
  bankDate,
  triggerAt,
} = require("../../services/reservations/bank-hold-move.service");
const date = bankDate("2027-03-28", "20:00");
const saved = {
  enabled: true,
  flow: "scheduled",
  status: "card_saved",
  setupIntentId: "seti",
  stripeCustomerId: "cus",
  stripePaymentMethodId: "pm",
  amountTotal: 40,
};
const active = { ...saved, status: "authorized", paymentIntentId: "pi" };
const setup = {
  id: "seti",
  status: "succeeded",
  customer: "cus",
  payment_method: {
    id: "pm",
    customer: "cus",
    card: { exp_year: 2028, exp_month: 1 },
  },
};
const pi = {
  id: "pi",
  status: "requires_capture",
  amount_capturable: 4000,
  currency: "eur",
  customer: "cus",
  latest_charge: {
    payment_method_details: { card: { capture_before: +date / 1000 + 60 } },
  },
};
const stripe = {
  setupIntents: { retrieve: async () => setup },
  paymentIntents: { retrieve: async () => pi },
};
const review = (hold, required = true, api = stripe) =>
  reviewMove({ hold, required, date, stripe: api });
test("heure de Paris, décalage d’été et échéance de 72 h réelles", () => {
  assert.equal(date.toISOString(), "2027-03-28T18:00:00.000Z");
  assert.equal(
    triggerAt(date, new Date(0)).toISOString(),
    "2027-03-25T18:00:00.000Z",
  );
  assert.equal(
    bankDate("2027-10-30", "00:30").toISOString(),
    "2027-10-30T22:30:00.000Z",
  );
  assert.throws(() => bankDate("2027-03-27", "02:30"));
  assert.throws(() => bankDate("2027-10-30", "02:30"));
});
test("aucune empreinte, validation client uniquement si requise", async () => {
  assert.equal(await review(null, false), "keep");
  assert.equal(await review(null), "request");
});
test("carte validée, hors période, carte détachée, traitement concurrent", async () => {
  assert.equal(await review(saved), "reschedule");
  assert.equal(await review(saved, false, {}), "stop");
  assert.equal(
    await review(saved, true, {
      setupIntents: { retrieve: async () => ({ ...setup, customer: "other" }) },
    }),
    "request",
  );
  await assert.rejects(
    review({ ...saved, processingLockedAt: new Date() }),
    /traitement/,
  );
});
test("autorisation valable, libération, renouvellement, capture et échec Stripe", async () => {
  assert.equal(await review(active), "keep");
  assert.equal(await review(active, false), "release");
  const withIntent = (p) => ({
    paymentIntents: { retrieve: async () => ({ ...pi, ...p }) },
  });
  assert.equal(
    await review(
      active,
      true,
      withIntent({
        latest_charge: {
          payment_method_details: {
            card: { capture_before: +date / 1000 - 1 },
          },
        },
      }),
    ),
    "renew",
  );
  assert.equal(
    await review(active, true, withIntent({ status: "canceled" })),
    "request",
  );
  await assert.rejects(
    review(active, true, withIntent({ latest_charge: null })),
    /expiration/,
  );
  await assert.rejects(
    review(active, true, withIntent({ status: "succeeded" })),
    /Stripe/,
  );
  await assert.rejects(review(active, false, null), /Stripe/);
  await assert.rejects(review({ ...active, status: "captured" }), /capturée/);
});

const {
  recordReleasedMoveFailure,
  runManualBankHold,
  renewReservationDayLock,
  awaitingMove,
} = require("../../services/reservations/bank-hold-move.service");
const Reservation = require("../../models/reservation.model");
const DayLock = require("../../models/reservation-day-lock.model");

test("échec après libération : avertir sans déplacer le créneau ni écraser une autre empreinte", async (t) => {
  const existing = { _id: "r", restaurant_id: "restaurant", bankHold: active };
  const target = date.toISOString();
  t.mock.method(Reservation, "findOneAndUpdate", async (filter, update) => {
    assert.deepEqual(filter, {
      _id: "r",
      restaurant_id: "restaurant",
      "bankHold.paymentIntentId": "pi",
      "bankHold.moveReleaseTarget": target,
      "bankHold.status": "authorized",
    });
    const fields = update.$set;
    assert.ok(Object.keys(fields).every((key) => key.startsWith("bankHold.")));
    assert.equal(fields["bankHold.status"], "released");
    assert.equal(fields["bankHold.enabled"], false);
    assert.equal(fields["bankHold.waived"], false);
    assert.equal(fields["bankHold.authorizationScheduledFor"], null);
    assert.equal(fields["bankHold.moveReleaseTarget"], null);
    assert.match(fields["bankHold.lastError"], /sans garantie bancaire/);
    return null;
  });
  assert.equal(await recordReleasedMoveFailure(existing, target), null);
  assert.equal(Reservation.findOneAndUpdate.mock.callCount(), 1);
});

test("le renouvellement préserve Pending jusqu’à validation par le restaurant", () => {
  for (const status of ["Pending", "Confirmed", "Late"]) {
    const next = awaitingMove(
      { status, bankHold: active },
      {
        flow: "scheduled",
        amountPerPerson: 20,
        amountTotal: 40,
        initialBankHoldStatus: "setup_pending",
      },
      date,
    );
    assert.equal(next.status, "AwaitingBankHold");
    assert.equal(
      next.bankHold.resumeStatus,
      status === "Pending" ? "Pending" : "Confirmed",
    );
    assert.equal(next.bankHold.previousPaymentIntentId, "pi");
    assert.equal(next.bankHold.paymentIntentId, undefined);
    assert.equal(next.pendingExpiresAt, null);
  }
});

test("l’autorisation expirée ou le refus certain libère le verrou, le résultat inconnu le conserve", async (t) => {
  const writes = [];
  t.mock.method(Reservation, "updateOne", async (filter, change) => {
    writes.push({ filter, change });
    return { matchedCount: 1 };
  });
  for (const [status, code, expected] of [
    ["canceled", 400, "expired"],
    ["requires_capture", 402, "authorized"],
    ["requires_capture", 503, null],
  ]) {
    writes.length = 0;
    const r = new Reservation({ bankHold: active });
    const stripe = {
      paymentIntents: { retrieve: async () => ({ id: "pi", status }) },
    };
    await assert.rejects(
      runManualBankHold(r, stripe, "capture", async () => {
        throw Object.assign(new Error("refus"), { statusCode: code });
      }),
      /refus/,
    );
    assert.equal(writes.length, expected ? 2 : 1);
    if (expected) {
      assert.equal(writes[1].filter["bankHold.paymentIntentId"], "pi");
      assert.equal(writes[1].change.$set["bankHold.status"], expected);
      assert.equal(writes[1].change.$set["bankHold.manualOperation"], null);
    }
  }
});

test("capture partielle, un timeout est réconcilié uniquement sur la même autorisation", async (t) => {
  const r = new Reservation({ bankHold: active });
  const result = { ...pi, status: "succeeded", amount_received: 2012, amount_capturable: 0 };
  const writes = [];
  t.mock.method(Reservation, "updateOne", async (filter, update) => {
    writes.push({ filter, update });
    return { matchedCount: 1 };
  });
  const api = { paymentIntents: { retrieve: async () => result } };
  const captured = await runManualBankHold(r, api, "capture", async () => {
    throw new Error("timeout");
  }, 2012);
  assert.equal(captured.amount_received, 2012);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].filter["bankHold.pendingCaptureCents"], null);
  assert.equal(writes[0].update.$set["bankHold.pendingCaptureCents"], 2012);
  assert.equal(r.$where["bankHold.pendingCaptureCents"], 2012);
  assert.equal(r.bankHold.pendingCaptureCents, null);
  assert.equal(r.bankHold.amountTotal, 40);
});

test("aucune opération financière en cas de report concurrent", async (t) => {
  t.mock.method(Reservation, "updateOne", async () => ({ matchedCount: 0 }));
  let called = false;
  await assert.rejects(
    runManualBankHold(
      new Reservation({ bankHold: active }),
      stripe,
      "capture",
      async () => {
        called = true;
      },
    ),
    /en cours/,
  );
  assert.equal(called, false);
});

test("Stripe lent, seul le détenteur d’un verrou de capacité encore valide peut finaliser", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-01T10:00Z") });
  const lock = {
    owner: "original",
    restaurantId: "resto",
    reservationDate: date,
  };
  let until = Date.now() + 10000;
  t.mock.method(DayLock, "updateOne", async (filter, update) => {
    assert.equal(filter.restaurant_id, lock.restaurantId);
    assert.equal(filter.reservationDate, date);
    const ok = filter.owner === "original" && until > +filter.lockedUntil.$gt;
    if (ok) until = +update.$set.lockedUntil;
    return { matchedCount: ok ? 1 : 0 };
  });
  t.mock.timers.tick(8500);
  await renewReservationDayLock(lock);
  assert.equal(until - Date.now(), 10000);
  await assert.rejects(
    renewReservationDayLock({ ...lock, owner: "concurrent" }),
    /disponibilité/,
  );
  t.mock.timers.tick(10001);
  await assert.rejects(renewReservationDayLock(lock), /disponibilité/);
});
