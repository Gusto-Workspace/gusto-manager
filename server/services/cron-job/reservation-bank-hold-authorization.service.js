const cron = require("node-cron");
const Stripe = require("stripe");

const ReservationModel = require("../../models/reservation.model");
const RestaurantModel = require("../../models/restaurant.model");
const { decryptApiKey } = require("../shared/encryption.service");
const {
  buildReservationBankHoldStripeMetadata,
} = require("../reservations/reservation-bank-hold-metadata.service");

const BATCH_SIZE = 50;
const LOCK_MAX_AGE_MS = 10 * 60 * 1000;

function looksDue(d) {
  return (
    d instanceof Date && !Number.isNaN(d.getTime()) && d.getTime() <= Date.now()
  );
}

function getRestaurantStripeSecretKey(restaurant) {
  const encrypted = String(restaurant?.stripeSecretKey || "").trim();
  if (!encrypted) return null;

  try {
    const decrypted = decryptApiKey(encrypted);
    return String(decrypted || "").trim() || null;
  } catch (e) {
    console.error(
      "[bank-hold-cron] impossible de déchiffrer la clé Stripe du restaurant",
      {
        restaurantId: String(restaurant?._id || ""),
        error: e?.message || e,
      },
    );
    return null;
  }
}

async function lockReservationForBankHold(reservationId) {
  const now = new Date();
  const expiredLock = new Date(now.getTime() - LOCK_MAX_AGE_MS);

  return ReservationModel.findOneAndUpdate(
    {
      _id: reservationId,
      "bankHold.enabled": true,
      "bankHold.flow": "scheduled",
      "bankHold.status": "card_saved",
      "bankHold.authorizationScheduledFor": { $ne: null, $lte: now },
      status: { $in: ["Confirmed", "Pending"] },
      $or: [
        { "bankHold.processingLockedAt": null },
        { "bankHold.processingLockedAt": { $lt: expiredLock } },
      ],
    },
    {
      $set: { "bankHold.processingLockedAt": now },
    },
    { new: true },
  );
}

function currentLock(locked) {
  return {
    _id: locked._id,
    "bankHold.status": "card_saved",
    "bankHold.processingLockedAt": locked.bankHold.processingLockedAt,
  };
}

async function releaseBankHoldLock(locked) {
  await ReservationModel.updateOne(currentLock(locked), {
    $unset: {
      "bankHold.processingLockedAt": 1,
    },
  });
}

async function markBankHoldAuthorized(locked, paymentIntent) {
  await ReservationModel.updateOne(currentLock(locked), {
    $set: {
      "bankHold.paymentIntentId": paymentIntent.id || "",
      "bankHold.status": "authorized",
      "bankHold.authorizationScheduledFor": null,
      "bankHold.authorizedAt": new Date(),
      "bankHold.lastError": "",
    },
    $unset: {
      "bankHold.processingLockedAt": 1,
    },
  });
}

async function markBankHoldFailed(locked, message) {
  await ReservationModel.updateOne(currentLock(locked), {
    $set: {
      "bankHold.status": "failed",
      "bankHold.lastError": String(message || "Autorisation impossible."),
    },
    $unset: {
      "bankHold.processingLockedAt": 1,
    },
  });
}

async function runReservationBankHoldAuthorization() {
  const now = new Date();

  const candidates = await ReservationModel.find({
    "bankHold.enabled": true,
    "bankHold.flow": "scheduled",
    "bankHold.status": "card_saved",
    "bankHold.authorizationScheduledFor": { $ne: null, $lte: now },
    status: { $in: ["Confirmed", "Pending"] },
    "bankHold.stripeCustomerId": { $exists: true, $ne: "" },
    "bankHold.stripePaymentMethodId": { $exists: true, $ne: "" },
  })
    .sort({ "bankHold.authorizationScheduledFor": 1 })
    .limit(BATCH_SIZE);

  if (!candidates.length) return;

  for (const candidate of candidates) {
    const locked = await lockReservationForBankHold(candidate._id);
    if (!locked) continue;
    let attempted = false;

    try {
      if (!looksDue(locked.bankHold?.authorizationScheduledFor)) {
        await releaseBankHoldLock(locked);
        continue;
      }

      const restaurant = await RestaurantModel.findById(
        locked.restaurant_id,
      ).select("name stripeSecretKey");

      if (!restaurant) {
        await markBankHoldFailed(locked, "Restaurant introuvable.");
        continue;
      }

      const stripeSecretKey = getRestaurantStripeSecretKey(restaurant);
      if (!stripeSecretKey) {
        await markBankHoldFailed(
          locked,
          "Clé Stripe du restaurant introuvable.",
        );
        continue;
      }

      const stripe = new Stripe(stripeSecretKey);

      // Stripe peut oublier une clé après 24 h. En cas d'incertitude prolongée
      // exiger une vérification manuelle plutôt que recréer une autorisation.
      const firstAttempt = locked.bankHold.authorizationAttemptedAt;
      if (firstAttempt && Date.now() - firstAttempt.getTime() >= 23 * 3600000) {
        await markBankHoldFailed(
          locked,
          "Vérifiez l’autorisation dans Stripe avant toute nouvelle demande.",
        );
        continue;
      }
      if (!firstAttempt) {
        const saved = await ReservationModel.updateOne(currentLock(locked), {
          $set: { "bankHold.authorizationAttemptedAt": new Date() },
        });
        if (!saved.matchedCount) continue;
      }
      attempted = true;
      const paymentIntent = await stripe.paymentIntents.create(
        {
          amount: Math.round(Number(locked.bankHold?.amountTotal || 0) * 100),
          currency: locked.bankHold?.currency || "eur",
          customer: locked.bankHold?.stripeCustomerId,
          payment_method: locked.bankHold?.stripePaymentMethodId,
          off_session: true,
          confirm: true,
          capture_method: "manual",
          metadata: buildReservationBankHoldStripeMetadata({
            reservation: locked,
            type: "reservation_bank_hold_scheduled_authorization",
          }),
        },
        {
          idempotencyKey:
            "scheduled-" + locked._id + "-" + locked.bankHold.setupIntentId,
        },
      );
      if (paymentIntent.status !== "requires_capture") {
        await markBankHoldFailed(
          locked,
          "Autorisation bancaire non confirmée.",
        );
        continue;
      }

      await markBankHoldAuthorized(locked, paymentIntent);
    } catch (e) {
      console.error(
        "[bank-hold-authorization-error]",
        String(locked?._id),
        e?.raw?.message || e?.message || e,
      );

      // Résultat indéterminé ou persistance interrompue : le verrou empêche
      // un report jusqu'à la reprise idempotente du traitement automatique.
      if (
        attempted &&
        e.type !== "StripeCardError" &&
        e.type !== "StripeInvalidRequestError"
      )
        continue;
      await markBankHoldFailed(
        locked,
        e?.raw?.message || e?.message || "Autorisation impossible.",
      );
    }
  }
}

cron.schedule(
  "*/5 * * * *",
  () => {
    runReservationBankHoldAuthorization().catch((err) =>
      console.error("Bank hold authorization échouée ❌", err),
    );
  },
  { timezone: "Europe/Paris" },
);

console.log(
  "Bank hold authorization programmée toutes les 5 minutes (Europe/Paris)",
);

module.exports = runReservationBankHoldAuthorization;
