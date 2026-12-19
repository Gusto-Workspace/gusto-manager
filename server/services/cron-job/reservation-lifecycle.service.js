const cron = require("node-cron");
const Stripe = require("stripe");

const ReservationModel = require("../../models/reservation.model");
const ReservationDailyTotal = require("../../models/reservation-daily-total.model");
const RestaurantModel = require("../../models/restaurant.model");
const { broadcastToRestaurant } = require("../shared/sse-bus.service");
const { onReservationStatusChanged } = require("../customers/customers.service");
const { decryptApiKey } = require("../shared/encryption.service");
const {
  buildReservationBankHoldStripeMetadata,
} = require("../reservations/reservation-bank-hold-metadata.service");
const { runWaitlistMaintenance } = require("../../routes/reservations.routes");
const { sendQueuedExpirationEmails } = require("../reservations/reservation-expiration-email.service");
const {
  buildReservationDateTime,
  getServiceBucketFromTime,
  isPendingReservationExpired,
} = require("../reservations/reservation-service-time.service");

const DEFAULT_RESERVATION_DELETION_MINUTES = 6 * 30 * 24 * 60;
const TERMINAL_STATUS_DATE_FIELDS = {
  Finished: "finishedAt",
  Expired: "expiredAt",
  Canceled: "canceledAt",
  Rejected: "rejectedAt",
  NoShow: "noShowAt",
};
let lifecycleRunInProgress = false;

function getOccupancyMinutes(restaurant, reservationTime) {
  const parameters = restaurant?.reservationsSettings || {};
  const bucket = getServiceBucketFromTime(reservationTime);
  const rawValue =
    bucket === "lunch"
      ? parameters?.table_occupancy_lunch_minutes
      : parameters?.table_occupancy_dinner_minutes;

  const value = Number(rawValue || 0);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function getDeletionMinutes(restaurant) {
  const parameters = restaurant?.reservationsSettings || {};
  if (parameters?.deletion_duration === true) {
    const value = Number(
      parameters?.deletion_duration_minutes ||
        DEFAULT_RESERVATION_DELETION_MINUTES,
    );
    return Number.isFinite(value) && value > 0
      ? value
      : DEFAULT_RESERVATION_DELETION_MINUTES;
  }

  return DEFAULT_RESERVATION_DELETION_MINUTES;
}

function getCurrentServiceDayEnd(now) {
  return new Date(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999),
  );
}

function groupRestaurantsByDeletionMinutes(restaurants = []) {
  const groups = new Map();
  restaurants.forEach((restaurant) => {
    const deletionMinutes = getDeletionMinutes(restaurant);
    if (!groups.has(deletionMinutes)) groups.set(deletionMinutes, []);
    groups.get(deletionMinutes).push(restaurant._id);
  });
  return groups;
}

function applyActivationFields(reservation, nextStatus) {
  if (nextStatus === "Late") {
    if (!reservation.activatedAt) reservation.activatedAt = new Date();
  } else {
    reservation.activatedAt = null;
  }

  reservation.finishedAt = nextStatus === "Finished" ? new Date() : null;
}

function applyNoShowFields(reservation, nextStatus) {
  reservation.noShowAt = nextStatus === "NoShow" ? new Date() : null;
}

function applyExpiredFields(reservation, nextStatus) {
  reservation.expiredAt = nextStatus === "Expired" ? new Date() : null;
}

async function getRestaurantCached(cache, restaurantId) {
  const key = String(restaurantId || "");
  if (cache.has(key)) return cache.get(key);

  const restaurant = await RestaurantModel.findById(restaurantId).select(
    "name stripeSecretKey reservationsSettings",
  );

  cache.set(key, restaurant || null);
  return restaurant || null;
}

async function broadcastReservationUpdated(reservation) {
  broadcastToRestaurant(String(reservation.restaurant_id), {
    type: "reservation_updated",
    restaurantId: String(reservation.restaurant_id),
    reservation: reservation.toObject ? reservation.toObject() : reservation,
  });
}

async function transitionReservationStatus({ reservation, nextStatus }) {
  const prevStatus = String(reservation?.status || "");
  if (!reservation?._id || prevStatus === nextStatus) return false;

  if (nextStatus === "Expired") {
    const now = new Date();
    const updated = await ReservationModel.findOneAndUpdate(
      { _id: reservation._id, status: prevStatus },
      { $set: { status: "Expired", expiredAt: now, expirationEmailQueuedAt: now, activatedAt: null, finishedAt: null, noShowAt: null, reminder24hDueAt: null, reminder24hSentAt: null, reminder24hLockedAt: null } },
      { new: true },
    );
    if (!updated) return false;
    if (updated.customer) await onReservationStatusChanged(updated.customer, updated, prevStatus, nextStatus);
    await broadcastReservationUpdated(updated);
    return true;
  }

  reservation.status = nextStatus;
  applyActivationFields(reservation, nextStatus);
  applyNoShowFields(reservation, nextStatus);
  applyExpiredFields(reservation, nextStatus);
  reservation.reminder24hDueAt = null;
  reservation.reminder24hSentAt = null;
  reservation.reminder24hLockedAt = null;

  await reservation.validate();
  const updatedReservation = await ReservationModel.findOneAndUpdate(
    {
      _id: reservation._id,
      status: prevStatus,
      "bankHold.processingLockedAt": null,
      "bankHold.moveReleaseTarget": null,
      "bankHold.manualOperation": null,
      reservationDate: reservation.reservationDate,
      reservationTime: reservation.reservationTime,
    },
    reservation.getChanges(),
    { new: true },
  );
  if (!updatedReservation) return false;

  if (updatedReservation.customer) {
    await onReservationStatusChanged(
      updatedReservation.customer,
      updatedReservation,
      prevStatus,
      nextStatus,
    );
  }

  await broadcastReservationUpdated(updatedReservation);

  return true;
}

async function expirePendingReservation(reservation) {
  const expiredAt = new Date();
  const updatedReservation = await ReservationModel.findOneAndUpdate(
    {
      _id: reservation._id,
      status: "Pending",
      reservationDate: reservation.reservationDate,
      reservationTime: reservation.reservationTime,
      pendingExpiresAt: reservation.pendingExpiresAt ?? null,
      "bankHold.processingLockedAt": null,
      "bankHold.moveReleaseTarget": null,
      "bankHold.manualOperation": null,
    },
    {
      $set: {
        status: "Expired",
        activatedAt: null,
        finishedAt: null,
        expiredAt,
        expirationEmailQueuedAt: expiredAt,
        noShowAt: null,
        reminder24hDueAt: null,
        reminder24hSentAt: null,
        reminder24hLockedAt: null,
      },
    },
    { new: true },
  );

  if (!updatedReservation) return false;

  if (updatedReservation.customer) {
    await onReservationStatusChanged(
      updatedReservation.customer,
      updatedReservation,
      "Pending",
      "Expired",
    );
  }

  await broadcastReservationUpdated(updatedReservation);
  return true;
}

function getRestaurantStripeSecretKey(restaurant) {
  const encrypted = String(restaurant?.stripeSecretKey || "").trim();
  if (!encrypted) return null;

  try {
    const decrypted = decryptApiKey(encrypted);
    return String(decrypted || "").trim() || null;
  } catch (error) {
    console.error("[reservation-lifecycle] stripe secret decrypt failed", {
      restaurantId: String(restaurant?._id || ""),
      error: error?.message || error,
    });
    return null;
  }
}

async function persistCapturedBankHoldSnapshot({ reservation, restaurant }) {
  if (
    String(reservation?.bankHold?.status || "") !== "captured" ||
    !String(reservation?.bankHold?.paymentIntentId || "").trim()
  ) {
    return;
  }

  const stripeSecretKey = getRestaurantStripeSecretKey(restaurant);
  if (!stripeSecretKey) return;

  try {
    const stripe = new Stripe(stripeSecretKey);
    const bankHoldMetadata = buildReservationBankHoldStripeMetadata({
      reservation,
      type: "reservation_bank_hold_payment",
    });

    const paymentIntent = await stripe.paymentIntents.update(
      String(reservation.bankHold.paymentIntentId).trim(),
      { metadata: bankHoldMetadata },
    );

    const latestChargeId = String(paymentIntent?.latest_charge || "").trim();
    if (latestChargeId) {
      await stripe.charges.update(latestChargeId, {
        metadata: bankHoldMetadata,
      });
    }
  } catch (error) {
    console.error(
      "[reservation-lifecycle] impossible de persister le snapshot avant suppression",
      {
        reservationId: String(reservation?._id || ""),
        error: error?.raw?.message || error?.message || error,
      },
    );
  }
}

async function deleteReservation({ reservation, restaurantCache }) {
  if (!reservation?._id) return false;

  const restaurant = await getRestaurantCached(
    restaurantCache,
    reservation.restaurant_id,
  );
  if (restaurant) {
    await persistCapturedBankHoldSnapshot({
      reservation,
      restaurant,
    });
  }

  const dateField = TERMINAL_STATUS_DATE_FIELDS[reservation.status];
  const filter = {
    _id: reservation._id,
    restaurant_id: reservation.restaurant_id,
    status: reservation.status,
    [dateField]: reservation[dateField],
    updatedAt: reservation.updatedAt ?? null,
    "bankHold.processingLockedAt": null,
    "bankHold.moveReleaseTarget": null,
    "bankHold.manualOperation": null,
  };
  // The conditional delete claims the contribution exactly once, even across workers.
  const deleted = reservation.status === "Finished"
    ? await ReservationModel.db.transaction(async (session) => {
        const row = await ReservationModel.findOneAndDelete(filter, { session }).lean();
        if (!row) return false;
        if (!(row.reservationDate instanceof Date) || !Number.isFinite(row.numberOfGuests)) {
          throw new Error("Cannot archive incomplete reservation totals");
        }
        const serviceDay = new Date(row.reservationDate);
        serviceDay.setUTCHours(0, 0, 0, 0);
        await ReservationDailyTotal.updateOne(
          { restaurant_id: row.restaurant_id, reservationDate: serviceDay },
          { $inc: { reservations: 1, guests: row.numberOfGuests } },
          { upsert: true, session },
        );
        return true;
      }, { writeConcern: { w: "majority" } })
    : await ReservationModel.findOneAndDelete(filter);
  if (!deleted) return false;

  broadcastToRestaurant(String(reservation.restaurant_id), {
    type: "reservation_deleted",
    restaurantId: String(reservation.restaurant_id),
    reservationId: String(reservation._id),
  });

  return true;
}

async function runReservationLifecycleCron() {
  if (lifecycleRunInProgress) {
    return { skipped: true, reason: "previous-run-active" };
  }
  lifecycleRunInProgress = true;

  const now = new Date();
  const restaurantCache = new Map();

  try {
    const lifecycleRestaurantIds = await ReservationModel.distinct(
      "restaurant_id",
      {
        status: {
          $in: [
            "Confirmed",
            "Pending",
            "Late",
            "Waitlist",
            "Finished",
            "Canceled",
            "Rejected",
            "NoShow",
          ],
        },
      },
    );
    const lifecycleRestaurants = await RestaurantModel.find({
      _id: { $in: lifecycleRestaurantIds },
    })
      .select("_id name stripeSecretKey reservationsSettings")
      .lean();

    lifecycleRestaurants.forEach((restaurant) => {
      restaurantCache.set(String(restaurant._id), restaurant);
    });

    const autoFinishRestaurantIds = lifecycleRestaurants
      .filter(
        (restaurant) =>
          restaurant?.reservationsSettings?.auto_finish_reservations === true,
      )
      .map((restaurant) => restaurant._id);
    const autoFinishReservations = await ReservationModel.find({
      restaurant_id: { $in: autoFinishRestaurantIds },
      status: { $in: ["Confirmed", "Late"] },
      reservationDate: { $lte: getCurrentServiceDayEnd(now) },
    }).select(
      "_id restaurant_id customer customerFirstName customerLastName customerEmail customerPhone numberOfGuests reservationDate reservationTime status activatedAt finishedAt reminder24hDueAt reminder24hSentAt reminder24hLockedAt",
    );

    for (const reservation of autoFinishReservations) {
      const restaurant = await getRestaurantCached(
        restaurantCache,
        reservation.restaurant_id,
      );
      if (!restaurant?.reservationsSettings?.auto_finish_reservations) continue;

      const occupancyMinutes = getOccupancyMinutes(
        restaurant,
        reservation.reservationTime,
      );
      if (!occupancyMinutes) continue;

      const reservationStart = buildReservationDateTime(
        reservation.reservationDate,
        reservation.reservationTime,
      );
      if (!reservationStart) continue;

      const finishThreshold = new Date(
        reservationStart.getTime() + occupancyMinutes * 60 * 1000,
      );

      if (now >= finishThreshold) {
        await transitionReservationStatus({
          reservation,
          nextStatus: "Finished",
        });
      }
    }

    const expiredWaitlistReservations = await ReservationModel.find({
      status: "Waitlist",
      reservationDate: { $lte: getCurrentServiceDayEnd(now) },
    }).select(
      "_id restaurant_id customer customerFirstName customerLastName reservationDate reservationTime status activatedAt finishedAt expiredAt reminder24hDueAt reminder24hSentAt reminder24hLockedAt",
    );

    for (const reservation of expiredWaitlistReservations) {
      const reservationStart = buildReservationDateTime(
        reservation.reservationDate,
        reservation.reservationTime,
      );
      if (!reservationStart || now < reservationStart) continue;

      await transitionReservationStatus({
        reservation,
        nextStatus: "Expired",
      });
    }

    const expiredPendingReservations = await ReservationModel.find({
      status: "Pending",
      $or: [
        { pendingExpiresAt: { $ne: null, $lte: now } },
        { reservationDate: { $lte: getCurrentServiceDayEnd(now) } },
      ],
    }).select(
      "_id restaurant_id customer customerFirstName customerLastName reservationDate reservationTime status pendingExpiresAt activatedAt finishedAt expiredAt reminder24hDueAt reminder24hSentAt reminder24hLockedAt",
    );

    for (const reservation of expiredPendingReservations) {
      if (
        !isPendingReservationExpired({
          pendingExpiresAt: reservation.pendingExpiresAt,
          reservationDate: reservation.reservationDate,
          reservationTime: reservation.reservationTime,
          now,
        })
      ) {
        continue;
      }

      await expirePendingReservation(reservation);
    }

    const deletionGroups =
      groupRestaurantsByDeletionMinutes(lifecycleRestaurants);
    const dueByStatus = new Map(
      Object.keys(TERMINAL_STATUS_DATE_FIELDS).map((status) => [status, []]),
    );

    for (const [deletionMinutes, restaurantIds] of deletionGroups) {
      const cutoff = new Date(now.getTime() - deletionMinutes * 60 * 1000);

      for (const [status, dateField] of Object.entries(
        TERMINAL_STATUS_DATE_FIELDS,
      )) {
        const dueReservations = await ReservationModel.find({
          restaurant_id: { $in: restaurantIds },
          status,
          [dateField]: { $lte: cutoff },
          $nor: [{ expirationEmailQueuedAt: { $ne: null }, expirationEmailSentAt: null, expirationEmailStatus: { $in: ["pending", "processing", null] } }],
        }).select(
          `_id restaurant_id customerFirstName customerLastName customerEmail customerPhone numberOfGuests reservationDate reservationTime status ${dateField} bankHold updatedAt`,
        );

        dueByStatus.get(status).push(...dueReservations);
      }
    }

    let firstDeletionError;
    for (const reservations of dueByStatus.values()) {
      for (const reservation of reservations) {
        try {
          await deleteReservation({ reservation, restaurantCache });
        } catch (error) {
          // A failed transfer must not starve other restaurants or expiration emails.
          firstDeletionError ??= error;
        }
      }
    }

    await RestaurantModel.updateMany(
      { "reservationsSettings.blocked_ranges.endAt": { $lte: now } },
      {
        $pull: {
          "reservationsSettings.blocked_ranges": { endAt: { $lte: now } },
        },
      },
    );

    await runWaitlistMaintenance();
    await sendQueuedExpirationEmails();
    if (firstDeletionError) throw firstDeletionError;
  } finally {
    lifecycleRunInProgress = false;
  }
}

cron.schedule(
  "* * * * *",
  () => {
    runReservationLifecycleCron().catch((error) =>
      console.error("[reservation-lifecycle-cron-error]", error),
    );
  },
  { timezone: "Europe/Paris" },
);

console.log(
  "Reservation lifecycle cron programmé toutes les minutes (Europe/Paris)",
);

module.exports = runReservationLifecycleCron;
