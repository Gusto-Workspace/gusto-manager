const { DateTime } = require("luxon");
const {
  minutesFromServiceTime,
} = require("./reservation-service-time.service");

function conflict(message) {
  return Object.assign(new Error(message), {
    status: 409,
    code: "BANK_HOLD_CONFLICT",
  });
}

function bankDate(day, time) {
  const civilDay = DateTime.fromJSDate(new Date(day), { zone: "utc" })
    .plus({ days: minutesFromServiceTime(time) >= 1440 ? 1 : 0 })
    .toISODate();
  const local = DateTime.fromISO(civilDay + "T" + time, {
    zone: "Europe/Paris",
  });
  if (
    !local.isValid ||
    local.toFormat("HH:mm") !== time ||
    local.getPossibleOffsets().length !== 1
  )
    throw conflict(
      "Heure de Paris inexistante ou ambiguë pour l’empreinte. Choisissez un autre créneau.",
    );
  return local.toJSDate();
}

function triggerAt(date, now = new Date()) {
  return new Date(Math.max(+now, +date - 72 * 3600000));
}

// Consultation seule. Aucune opération financière avant validation du créneau et de la version Mongo.
async function reviewMove({ hold, required, date, stripe }) {
  if (hold?.processingLockedAt)
    throw conflict(
      "Empreinte en cours de traitement. Réessayez après sa finalisation.",
    );
  if (hold?.status === "captured")
    throw conflict(
      "Empreinte déjà capturée. Vérifiez le paiement avant tout report.",
    );
  if (!hold?.enabled || ["none", "released"].includes(hold.status))
    return required ? "request" : "keep";
  if (
    hold.status === "card_saved" &&
    hold.flow === "scheduled" &&
    !hold.paymentIntentId
  ) {
    if (!required) return "stop";
    if (!stripe || !hold.setupIntentId)
      throw conflict(
        "Impossible de vérifier la carte enregistrée auprès de Stripe.",
      );
    const setup = await stripe.setupIntents.retrieve(hold.setupIntentId, {
      expand: ["payment_method"],
    });
    const method = setup.payment_method;
    const target = DateTime.fromJSDate(date, { zone: "Europe/Paris" });
    const valid =
      setup.id === hold.setupIntentId &&
      setup.status === "succeeded" &&
      hold.stripeCustomerId &&
      setup.customer === hold.stripeCustomerId &&
      method?.customer === setup.customer &&
      method?.id === hold.stripePaymentMethodId &&
      method.card?.exp_year * 12 + method.card?.exp_month >=
        target.year * 12 + target.month &&
      hold.amountTotal > 0;
    return valid ? "reschedule" : "request";
  }
  if (["authorized", "expired"].includes(hold.status) && hold.paymentIntentId) {
    if (!stripe) throw conflict("Vérification Stripe indisponible.");
    const intent = await stripe.paymentIntents.retrieve(hold.paymentIntentId, {
      expand: ["latest_charge"],
    });
    if (
      intent.id !== hold.paymentIntentId ||
      (hold.stripeCustomerId && intent.customer !== hold.stripeCustomerId)
    )
      throw conflict(
        "Autorisation Stripe incohérente. Vérifiez la réservation.",
      );
    if (intent.status === "canceled") return required ? "request" : "stop";
    if (intent.status !== "requires_capture")
      throw conflict("État Stripe incompatible avec ce report.");
    if (!required) return "release";
    const expires =
      intent.latest_charge?.payment_method_details?.card?.capture_before;
    if (!Number.isFinite(expires))
      throw conflict(
        "Date d’expiration de l’autorisation indisponible chez Stripe.",
      );
    if (
      intent.amount_capturable !== Math.round(hold.amountTotal * 100) ||
      intent.currency !== (hold.currency || "eur")
    )
      throw conflict(
        "Montant Stripe incohérent. Vérifiez l’empreinte avant le report.",
      );
    return expires * 1000 > +date &&
      !hold.moveReleaseTarget &&
      hold.status === "authorized"
      ? "keep"
      : "renew";
  }
  throw conflict(
    "Empreinte en attente ou incertaine. Vérifiez son état dans Stripe avant le report.",
  );
}

async function cancelAuthorization(stripe, paymentIntentId) {
  const intent = await stripe.paymentIntents.cancel(
    paymentIntentId,
    {},
    {
      idempotencyKey: "release-reservation-" + paymentIntentId,
    },
  );
  if (intent.id !== paymentIntentId || intent.status !== "canceled")
    throw conflict("Libération non confirmée par Stripe.");
  return intent;
}

const ReservationModel = require("../../models/reservation.model");
const ReservationDayLockModel = require("../../models/reservation-day-lock.model");
const RESERVATION_DAY_LOCK_HOLD_MS = 10 * 1000;

// Ne compenser que la libération revendiquée par ce report. Une écriture
// déjà validée (même si sa réponse est perdue) a effacé la cible.
async function recordReleasedMoveFailure(existing, target) {
  return ReservationModel.findOneAndUpdate(
    {
      _id: existing._id,
      restaurant_id: existing.restaurant_id,
      "bankHold.paymentIntentId": existing.bankHold.paymentIntentId,
      "bankHold.moveReleaseTarget": target,
      "bankHold.status": existing.bankHold.status,
    },
    {
      $set: {
        "bankHold.enabled": false,
        "bankHold.waived": false,
        "bankHold.status": "released",
        "bankHold.releasedAt": new Date(),
        "bankHold.authorizationScheduledFor": null,
        "bankHold.moveReleaseTarget": null,
        "bankHold.lastError":
          "Report non effectué après libération Stripe. Le créneau initial est sans garantie bancaire. Vérifiez les places et reprenez le report.",
      },
    },
    { new: true },
  );
}

function awaitingMove(existing, plan, expiresAt) {
  const hold = existing.bankHold;
  return {
    status: "AwaitingBankHold",
    pendingExpiresAt: null,
    bankHold: {
      enabled: true,
      flow: plan.flow,
      amountPerPerson: plan.amountPerPerson,
      amountTotal: plan.amountTotal,
      currency: "eur",
      status: plan.initialBankHoldStatus,
      authorizationScheduledFor: plan.authorizationScheduledFor,
      expiresAt,
      previousPaymentIntentId:
        hold?.paymentIntentId || hold?.previousPaymentIntentId,
      resumeStatus: existing.status === "Pending" ? "Pending" : "Confirmed",
    },
  };
}

async function renewReservationDayLock(lock) {
  if (!lock) return;
  const now = new Date();
  const renewed = await ReservationDayLockModel.updateOne(
    {
      restaurant_id: lock.restaurantId,
      reservationDate: lock.reservationDate,
      owner: lock.owner,
      lockedUntil: { $gt: now },
    },
    { $set: { lockedUntil: new Date(+now + RESERVATION_DAY_LOCK_HOLD_MS) } },
  );
  if (!renewed.matchedCount)
    throw conflict(
      "Le contrôle de disponibilité a expiré. Réessayez le même report pour revérifier les places et l’empreinte.",
    );
}

// L'opération en cours exclut le report et l'opération inverse. Une reprise
// utilise la même clé Stripe si la réponse ou l'écriture Mongo a été perdue.
async function claimManualBankHold(reservation, operation, captureCents) {
  const guard = {
    _id: reservation._id,
    restaurant_id: reservation.restaurant_id,
    updatedAt: reservation.updatedAt ?? null,
    "bankHold.status": "authorized",
    "bankHold.paymentIntentId": reservation.bankHold.paymentIntentId,
    "bankHold.moveReleaseTarget": null,
    "bankHold.processingLockedAt": null,
    "bankHold.manualOperation": { $in: [null, operation] },
  };
  const claim = { "bankHold.manualOperation": operation };
  if (captureCents != null) {
    // Une reprise après une réponse perdue doit rejouer exactement le même montant.
    guard["bankHold.pendingCaptureCents"] = reservation.bankHold.pendingCaptureCents ?? null;
    claim["bankHold.pendingCaptureCents"] = captureCents;
  }
  const result = await ReservationModel.updateOne(guard, { $set: claim });
  if (!result.matchedCount)
    throw conflict(
      "Opération bancaire en cours ou réservation modifiée. Rechargez la réservation.",
    );
  reservation.$where = {
    restaurant_id: reservation.restaurant_id,
    ...claim,
    "bankHold.paymentIntentId": reservation.bankHold.paymentIntentId,
  };
  reservation.bankHold.manualOperation = null;
  reservation.markModified("bankHold.manualOperation");
  if (captureCents != null) {
    reservation.bankHold.pendingCaptureCents = null;
    reservation.markModified("bankHold.pendingCaptureCents");
  }
}

async function runManualBankHold(reservation, stripe, operation, execute, captureCents) {
  await claimManualBankHold(reservation, operation, captureCents);
  try {
    return await execute();
  } catch (error) {
    // Une réponse perdue n’est pas une preuve d’échec. Ne lever le verrou
    // qu’après confirmation de l’état réel de cette même autorisation.
    const intent = await stripe.paymentIntents.retrieve(
      reservation.bankHold.paymentIntentId,
    );
    if (intent.id !== reservation.bankHold.paymentIntentId) throw error;
    if (operation === "capture" && intent.status === "succeeded") return intent;
    if (operation === "release" && intent.status === "canceled") return intent;
    const expired = intent.status === "canceled";
    if (
      expired ||
      intent.status === "succeeded" ||
      (intent.status === "requires_capture" &&
        [400, 402, 404].includes(error.statusCode))
    ) {
      const status = expired
        ? "expired"
        : intent.status === "succeeded"
          ? "captured"
          : "authorized";
      await ReservationModel.updateOne(
        { _id: reservation._id, ...reservation.$where },
        {
          $set: {
            "bankHold.manualOperation": null,
            "bankHold.pendingCaptureCents": null,
            "bankHold.status": status,
            ...(status === "captured" && intent.amount_received > 0 && {
              "bankHold.capturedAmountCents": intent.amount_received,
              "bankHold.captureMode": intent.amount_received < intent.amount ? "partial" : "full",
            }),
          },
        },
      );
    }
    throw error;
  }
}

module.exports = {
  recordReleasedMoveFailure,
  bankDate,
  triggerAt,
  reviewMove,
  cancelAuthorization,
  conflict,
  awaitingMove,
  renewReservationDayLock,
  runManualBankHold,
  RESERVATION_DAY_LOCK_HOLD_MS,
};
