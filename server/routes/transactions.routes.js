const express = require("express");
const router = express.Router();

const authenticateToken = require("../middleware/authentificate-token");
const {
  authorizeRestaurantAccess,
} = require("../middleware/authorize-restaurant-access");

// MODELS
const RestaurantModel = require("../models/restaurant.model");
const ReservationModel = require("../models/reservation.model");
const TakeAwayOrderModel = require("../models/take-away-order.model");
const GiftCardOrderModel = require("../models/gift-card-order.model");
const {
  MODULES,
  parsePeriod,
  monthlyPeriod,
  parseModules,
  readFinancialTransactions,
} = require("../services/billing/transaction-financials.service");
const {
  readOnSiteOrders,
  monthlyActivitySeries,
  ON_SITE_NOTES,
} = require("../services/take-away/take-away-sales.service");
const {
  renderTransactionsExport,
} = require("../services/pdf/render-transactions-export.service");

// CRYPTO
const { decryptApiKey } = require("../services/shared/encryption.service");
const {
  extractReservationSnapshotFromStripeMetadata,
} = require("../services/reservations/reservation-bank-hold-metadata.service");

const { requestGiftRefund } = require("../services/gift-cards/gift-card-refund.service");

function buildFullName(firstName, lastName) {
  return `${String(firstName || "").trim()} ${String(lastName || "").trim()}`.trim();
}

function getStripePaymentIntentId(value) {
  if (!value) return "";
  if (typeof value === "string") return String(value).trim();
  if (typeof value === "object" && value.id) return String(value.id).trim();
  return "";
}

function getStripePaymentIntentObject(value) {
  return value && typeof value === "object" ? value : null;
}

function getStripeMetadataValue(charge, key) {
  const chargeMetadataValue = String(charge?.metadata?.[key] || "").trim();
  if (chargeMetadataValue) return chargeMetadataValue;

  const paymentIntent = getStripePaymentIntentObject(charge?.payment_intent);
  return String(paymentIntent?.metadata?.[key] || "").trim();
}

function getStripeTransactionType(charge) {
  return getStripeMetadataValue(charge, "type");
}

function getStripeReservationId(charge) {
  return getStripeMetadataValue(charge, "reservationId");
}

function isReservationBankHoldTransaction(charge) {
  return getStripeTransactionType(charge).startsWith("reservation_bank_hold_");
}

function isStripeGiftCardTransaction(charge, expectedRestaurantId = "") {
  const transactionType = getStripeTransactionType(charge);
  if (transactionType !== "gift_card") return false;

  const metadataRestaurantId = getStripeMetadataValue(charge, "restaurantId");
  return (
    !expectedRestaurantId ||
    !metadataRestaurantId ||
    metadataRestaurantId === String(expectedRestaurantId)
  );
}

function isStripeTakeAwayTransaction(charge, expectedRestaurantId = "") {
  if (getStripeTransactionType(charge) !== "takeaway_order") return false;
  const metadataRestaurantId = getStripeMetadataValue(charge, "restaurantId");
  return (
    !expectedRestaurantId ||
    (metadataRestaurantId &&
      metadataRestaurantId === String(expectedRestaurantId))
  );
}

async function isTakeAwayRefundTarget(charge) {
  if (getStripeTransactionType(charge) === "takeaway_order") return true;
  const paymentIntentId = getStripePaymentIntentId(charge?.payment_intent);
  if (!paymentIntentId) return false;
  return Boolean(
    await TakeAwayOrderModel.exists({ stripePaymentIntentId: paymentIntentId }),
  );
}

function isMissingStripePaymentIntentError(error) {
  const code = String(error?.code || error?.raw?.code || "").toLowerCase();
  const message = String(
    error?.raw?.message || error?.message || "",
  ).toLowerCase();

  return (
    code === "resource_missing" || message.includes("no such payment_intent")
  );
}

function getStripeCustomerLabel(charge) {
  const billingName = String(charge?.billing_details?.name || "").trim();
  if (billingName) return billingName;

  const customerObject =
    charge?.customer && typeof charge.customer === "object"
      ? charge.customer
      : null;
  const customerName = String(customerObject?.name || "").trim();
  if (customerName) return customerName;

  const customerEmail = String(
    customerObject?.email || charge?.billing_details?.email || "",
  ).trim();
  if (customerEmail) return customerEmail;

  const customerId = typeof charge?.customer === "string" ? charge.customer.trim() : "";
  if (!customerId || customerId.startsWith("cus_")) return "";

  return customerId;
}

function getChargeRefundedAt(charge) {
  const refunds =
    charge?.refunds && Array.isArray(charge.refunds.data)
      ? charge.refunds.data
      : [];

  const latestRefund = refunds.reduce((latest, refund) => {
    const currentCreated = Number(refund?.created || 0);
    const latestCreated = Number(latest?.created || 0);
    return currentCreated > latestCreated ? refund : latest;
  }, null);

  return latestRefund?.created ? Number(latestRefund.created) : null;
}

function isUnknownCustomerLabel(value) {
  const normalized = String(value || "")
    .trim()
    .toLowerCase();
  return (
    !normalized ||
    normalized === "non renseigné" ||
    normalized === "not provided"
  );
}

function choosePreferredTransaction(existingTransaction, incomingTransaction) {
  if (!existingTransaction) return incomingTransaction;
  if (!incomingTransaction) return existingTransaction;

  if (
    isUnknownCustomerLabel(existingTransaction?.customer) &&
    !isUnknownCustomerLabel(incomingTransaction?.customer)
  ) {
    return incomingTransaction;
  }

  if (!existingTransaction?.reservation && incomingTransaction?.reservation) {
    return incomingTransaction;
  }

  if (!existingTransaction?.bankHold && incomingTransaction?.bankHold) {
    return incomingTransaction;
  }

  if (
    !existingTransaction?.takeAwayOrder &&
    incomingTransaction?.takeAwayOrder
  ) {
    return incomingTransaction;
  }

  if (!existingTransaction?.refundedAt && incomingTransaction?.refundedAt) {
    return incomingTransaction;
  }

  return existingTransaction;
}

function buildGiftPurchaseMap(purchases = []) {
  const map = new Map();

  for (const purchase of Array.isArray(purchases) ? purchases : []) {
    const paymentIntentId = String(purchase?.paymentIntentId || "").trim();
    if (!paymentIntentId) continue;

    map.set(paymentIntentId, {
      purchaseId: String(purchase?._id || "").trim(),
      value: Number(purchase?.value || 0),
      description: String(purchase?.description || "").trim(),
      purchaseCode: String(purchase?.purchaseCode || "").trim(),
      validUntil: purchase?.validUntil || null,
      refundPending: purchase.refundPending === true,
      refundedAt: purchase.refundedAt,
      giftCardStatus: String(purchase?.status || "").trim(),
      beneficiaryFirstName: String(purchase?.beneficiaryFirstName || "").trim(),
      beneficiaryLastName: String(purchase?.beneficiaryLastName || "").trim(),
      buyerFirstName: String(purchase?.buyerFirstName || "").trim(),
      buyerLastName: String(purchase?.buyerLastName || "").trim(),
      sender: String(purchase?.sender || "").trim(),
      sendEmail: String(purchase?.sendEmail || "").trim(),
      senderPhone: String(purchase?.senderPhone || "").trim(),
      createdAt: purchase?.created_at || null,
    });
  }

  return map;
}

function normalizeReservationForTransaction(reservation) {
  return {
    reservationId: String(reservation?._id || "").trim(),
    customerFirstName: String(reservation?.customerFirstName || "").trim(),
    customerLastName: String(reservation?.customerLastName || "").trim(),
    customerEmail: String(reservation?.customerEmail || "").trim(),
    customerPhone: String(reservation?.customerPhone || "").trim(),
    numberOfGuests: Number(reservation?.numberOfGuests || 0),
    reservationDate: reservation?.reservationDate || null,
    reservationTime: String(reservation?.reservationTime || "").trim(),
    commentary: String(reservation?.commentary || "").trim(),
    reservationStatus: String(reservation?.status || "").trim(),
    table: reservation?.table || null,
    bankHold: reservation?.bankHold || {},
  };
}

function mergeReservationSnapshots(primaryReservation, fallbackReservation) {
  if (primaryReservation && fallbackReservation) {
    return {
      ...fallbackReservation,
      ...primaryReservation,
      bankHold:
        primaryReservation?.bankHold || fallbackReservation?.bankHold || {},
      table: primaryReservation?.table || fallbackReservation?.table || null,
    };
  }

  return primaryReservation || fallbackReservation || null;
}

async function buildReservationPaymentMaps({
  restaurantId,
  paymentIntentIds = [],
  reservationIds = [],
}) {
  const normalizedPaymentIntentIds = Array.from(
    new Set(
      (Array.isArray(paymentIntentIds) ? paymentIntentIds : [])
        .map((value) => String(value || "").trim())
        .filter(Boolean),
    ),
  );
  const normalizedReservationIds = Array.from(
    new Set(
      (Array.isArray(reservationIds) ? reservationIds : [])
        .map((value) => String(value || "").trim())
        .filter(Boolean),
    ),
  );

  if (!normalizedPaymentIntentIds.length && !normalizedReservationIds.length) {
    return {
      byPaymentIntent: new Map(),
      byReservationId: new Map(),
    };
  }

  const filters = [];
  if (normalizedPaymentIntentIds.length) {
    filters.push({
      "bankHold.paymentIntentId": { $in: normalizedPaymentIntentIds },
    });
  }
  if (normalizedReservationIds.length) {
    filters.push({ _id: { $in: normalizedReservationIds } });
  }

  const reservations = await ReservationModel.find({
    restaurant_id: restaurantId,
    $or: filters,
  })
    .select(
      "customerFirstName customerLastName customerEmail customerPhone numberOfGuests reservationDate reservationTime commentary status table bankHold",
    )
    .lean();

  const byPaymentIntent = new Map();
  const byReservationId = new Map();

  for (const reservation of reservations) {
    const paymentIntentId = String(
      reservation?.bankHold?.paymentIntentId || "",
    ).trim();
    const reservationId = String(reservation?._id || "").trim();
    const normalizedReservation =
      normalizeReservationForTransaction(reservation);

    if (paymentIntentId) {
      byPaymentIntent.set(paymentIntentId, normalizedReservation);
    }
    if (reservationId) {
      byReservationId.set(reservationId, normalizedReservation);
    }
  }

  return {
    byPaymentIntent,
    byReservationId,
  };
}

function normalizeTakeAwayOrderForTransaction(order) {
  return {
    orderId: String(order?._id || "").trim(),
    orderNumber: String(order?.orderNumber || "").trim(),
    customerFirstName: String(order?.customerFirstName || "").trim(),
    customerLastName: String(order?.customerLastName || "").trim(),
    customerEmail: String(order?.customerEmail || "").trim(),
    customerPhone: String(order?.customerPhone || "").trim(),
    fulfillmentMode: String(order?.fulfillmentMode || "").trim(),
    scheduledFor: order?.scheduledFor || null,
    orderStatus: String(order?.status || "").trim(),
    paymentStatus: String(order?.paymentStatus || "").trim(),
    total: Number(order?.total || 0),
    refundedAmountCents: Number(order?.refundedAmountCents || 0),
    remainingAmountCents: order?.remainingAmountCents ?? null,
    refundedAt: order?.refundedAt || null,
    stripeRefundId: String(order?.stripeRefundId || "").trim(),
  };
}

async function buildTakeAwayPaymentMaps({
  restaurantId,
  paymentIntentIds = [],
  orderIds = [],
}) {
  const filters = [];
  const normalizedPaymentIntentIds = Array.from(
    new Set(
      paymentIntentIds
        .map((value) => String(value || "").trim())
        .filter(Boolean),
    ),
  );
  const normalizedOrderIds = Array.from(
    new Set(
      orderIds.map((value) => String(value || "").trim()).filter(Boolean),
    ),
  );
  if (normalizedPaymentIntentIds.length) {
    filters.push({
      stripePaymentIntentId: { $in: normalizedPaymentIntentIds },
    });
  }
  if (normalizedOrderIds.length) {
    filters.push({ _id: { $in: normalizedOrderIds } });
  }
  if (!filters.length) {
    return { byPaymentIntent: new Map(), byOrderId: new Map() };
  }

  const orders = await TakeAwayOrderModel.find({
    restaurant_id: restaurantId,
    $or: filters,
  })
    .select(
      "orderNumber customerFirstName customerLastName customerEmail customerPhone fulfillmentMode scheduledFor status paymentStatus total refundedAmountCents remainingAmountCents refundedAt stripeRefundId stripePaymentIntentId",
    )
    .lean();
  const byPaymentIntent = new Map();
  const byOrderId = new Map();
  for (const order of orders) {
    const normalized = normalizeTakeAwayOrderForTransaction(order);
    const paymentIntentId = String(order?.stripePaymentIntentId || "").trim();
    if (paymentIntentId) byPaymentIntent.set(paymentIntentId, normalized);
    if (normalized.orderId) byOrderId.set(normalized.orderId, normalized);
  }
  return { byPaymentIntent, byOrderId };
}

async function retrieveChargeFromPaymentIntent({
  stripeInstance,
  paymentIntentId,
}) {
  if (!paymentIntentId) return null;

  const paymentIntent = await stripeInstance.paymentIntents.retrieve(
    paymentIntentId,
    {
      expand: [
        "latest_charge.balance_transaction",
        "latest_charge.customer",
        "latest_charge.refunds",
      ],
    },
  );

  if (!paymentIntent) {
    return null;
  }

  const latestCharge = paymentIntent?.latest_charge;
  if (latestCharge && typeof latestCharge === "object") {
    return {
      paymentIntent,
      charge: latestCharge,
      balanceTransaction:
        latestCharge?.balance_transaction &&
        typeof latestCharge.balance_transaction === "object"
          ? latestCharge.balance_transaction
          : null,
    };
  }

  const latestChargeId = String(latestCharge || "").trim();
  if (!latestChargeId) {
    return { paymentIntent, charge: null, balanceTransaction: null };
  }

  const charge = await stripeInstance.charges.retrieve(latestChargeId, {
    expand: ["balance_transaction", "customer", "refunds"],
  });

  return {
    paymentIntent,
    charge,
    balanceTransaction:
      charge?.balance_transaction &&
      typeof charge.balance_transaction === "object"
        ? charge.balance_transaction
        : null,
  };
}

async function fetchCapturedBankHoldFallbackTransactions({
  stripeInstance,
  restaurantId,
  excludedPaymentIntentIds = [],
  limit = 10,
}) {
  const fallbackLimit = Math.max(1, Number(limit) || 10);
  const excludedIds = Array.from(
    new Set(
      excludedPaymentIntentIds
        .map((value) => String(value || "").trim())
        .filter(Boolean),
    ),
  );
  const paymentIntentFilter = { $exists: true, $ne: "" };
  if (excludedIds.length) paymentIntentFilter.$nin = excludedIds;

  const reservations = await ReservationModel.find({
    restaurant_id: restaurantId,
    "bankHold.enabled": true,
    "bankHold.status": "captured",
    "bankHold.paymentIntentId": paymentIntentFilter,
  })
    .select(
      "customerFirstName customerLastName customerEmail customerPhone numberOfGuests reservationDate reservationTime commentary status table bankHold",
    )
    .sort({
      "bankHold.capturedAt": -1,
      _id: -1,
    })
    .limit(fallbackLimit)
    .lean();

  const formattedTransactions = await Promise.all(
    reservations.map(async (reservation) => {
      const paymentIntentId = String(
        reservation?.bankHold?.paymentIntentId || "",
      ).trim();
      if (!paymentIntentId) return null;

      try {
        const stripePaymentData = await retrieveChargeFromPaymentIntent({
          stripeInstance,
          paymentIntentId,
        });
        const paymentIntent = stripePaymentData?.paymentIntent || null;
        const charge = stripePaymentData?.charge || null;
        const balanceTransaction =
          stripePaymentData?.balanceTransaction || null;

        if (
          !paymentIntent ||
          String(paymentIntent.status || "") !== "succeeded"
        ) {
          return null;
        }

        const chargeId = String(charge?.id || "").trim();
        const normalizedReservation =
          normalizeReservationForTransaction(reservation);

        return formatChargeForDashboard({
          charge: {
            ...(charge || {}),
            amount: charge?.amount ?? paymentIntent.amount,
            amount_captured: charge?.amount_captured ?? paymentIntent.amount_received,
            id:
              chargeId ||
              `captured-bank-hold-${normalizedReservation.reservationId || paymentIntentId}`,
            payment_intent:
              (charge?.payment_intent &&
              typeof charge.payment_intent === "object"
                ? charge.payment_intent
                : paymentIntent) ||
              charge?.payment_intent ||
              paymentIntentId,
            metadata: {
              ...(paymentIntent?.metadata || {}),
              ...(charge?.metadata || {}),
              reservationId:
                String(charge?.metadata?.reservationId || "").trim() ||
                normalizedReservation.reservationId,
              type:
                String(charge?.metadata?.type || "").trim() ||
                "reservation_bank_hold_payment",
            },
            created:
              charge?.created ||
              Math.floor(
                new Date(
                  reservation?.bankHold?.capturedAt || reservation?.updatedAt,
                ).getTime() / 1000,
              ) ||
              0,
            status: String(
              charge?.status || paymentIntent?.status || "",
            ).trim(),
            refunded: Boolean(charge?.refunded),
            receipt_url: String(charge?.receipt_url || "").trim(),
            payment_method_details: charge?.payment_method_details || {},
          },
          expectedRestaurantId: String(restaurantId),
          balanceTransaction,
          giftPurchaseByPaymentIntent: new Map(),
          reservationByPaymentIntent: new Map([
            [paymentIntentId, normalizedReservation],
          ]),
          reservationById: new Map([
            [normalizedReservation.reservationId, normalizedReservation],
          ]),
        });
      } catch (error) {
        console.error(
          "[payments-dashboard-bank-hold-fallback-error]",
          paymentIntentId,
          error?.raw?.message || error?.message || error,
        );
        return null;
      }
    }),
  );

  return formattedTransactions
    .filter(Boolean)
    .sort((left, right) => Number(right?.date || 0) - Number(left?.date || 0))
    .slice(0, fallbackLimit);
}

async function fetchGiftPurchaseFallbackTransactions({
  stripeInstance,
  purchasesGiftCards = [],
  excludedPaymentIntentIds = [],
  limit = 10,
}) {
  const fallbackLimit = Math.max(1, Number(limit) || 10);
  const excludedIds = new Set(
    excludedPaymentIntentIds
      .map((value) => String(value || "").trim())
      .filter(Boolean),
  );
  const purchases = (
    Array.isArray(purchasesGiftCards) ? purchasesGiftCards : []
  )
    .filter((purchase) => {
      const paymentIntentId = String(purchase?.paymentIntentId || "").trim();
      return paymentIntentId && !excludedIds.has(paymentIntentId);
    })
    .sort((left, right) => {
      const leftDate = new Date(
        left?.created_at || left?.createdAt || 0,
      ).getTime();
      const rightDate = new Date(
        right?.created_at || right?.createdAt || 0,
      ).getTime();
      return rightDate - leftDate;
    })
    .slice(0, fallbackLimit);

  if (!purchases.length) return [];

  const giftPurchaseByPaymentIntent = buildGiftPurchaseMap(purchases);
  const formattedTransactions = await Promise.all(
    purchases.map(async (purchase) => {
      const paymentIntentId = String(purchase.paymentIntentId).trim();

      try {
        const stripePaymentData = await retrieveChargeFromPaymentIntent({
          stripeInstance,
          paymentIntentId,
        });
        const paymentIntent = stripePaymentData?.paymentIntent || null;
        const charge = stripePaymentData?.charge || null;

        if (!paymentIntent || paymentIntent.status !== "succeeded" || !charge) {
          return null;
        }

        const purchaseCreatedAt = new Date(
          purchase?.created_at || purchase?.createdAt || 0,
        ).getTime();

        return formatChargeForDashboard({
          charge: {
            ...charge,
            payment_intent: charge.payment_intent || paymentIntent,
            created:
              charge.created ||
              (Number.isFinite(purchaseCreatedAt)
                ? Math.floor(purchaseCreatedAt / 1000)
                : 0),
            status: charge.status || paymentIntent.status,
          },
          balanceTransaction: stripePaymentData?.balanceTransaction || null,
          giftPurchaseByPaymentIntent,
          reservationByPaymentIntent: new Map(),
          reservationById: new Map(),
        });
      } catch (error) {
        if (!isMissingStripePaymentIntentError(error)) {
          console.error(
            "[payments-dashboard-gift-fallback-error]",
            paymentIntentId,
            error?.raw?.message || error?.message || error,
          );
        }
        return null;
      }
    }),
  );

  return formattedTransactions
    .filter(Boolean)
    .sort((left, right) => Number(right?.date || 0) - Number(left?.date || 0));
}

function formatChargeForDashboard({
  charge,
  balanceTransaction = null,
  giftPurchaseByPaymentIntent = new Map(),
  reservationByPaymentIntent = new Map(),
  reservationById = new Map(),
  takeAwayByPaymentIntent = new Map(),
  takeAwayByOrderId = new Map(),
  expectedRestaurantId = "",
}) {
  const balanceTx = balanceTransaction || charge.balance_transaction;
  const paymentIntentId = getStripePaymentIntentId(charge?.payment_intent);
  const reservationId = getStripeReservationId(charge);
  const stripeTransactionType = getStripeTransactionType(charge);
  const isBankHoldTransaction = isReservationBankHoldTransaction(charge);
  const metadataRestaurantId = getStripeMetadataValue(charge, "restaurantId");
  if (
    isBankHoldTransaction && expectedRestaurantId && metadataRestaurantId &&
    metadataRestaurantId !== expectedRestaurantId
  ) {
    return null;
  }
  const isGiftCardTransaction = isStripeGiftCardTransaction(
    charge,
    expectedRestaurantId,
  );
  const isTakeAwayTransaction = isStripeTakeAwayTransaction(
    charge,
    expectedRestaurantId,
  );
  const giftPurchase = giftPurchaseByPaymentIntent.get(paymentIntentId) || null;
  const matchedReservation =
    reservationByPaymentIntent.get(paymentIntentId) ||
    reservationById.get(reservationId) ||
    null;
  const metadataReservation = extractReservationSnapshotFromStripeMetadata(
    (key) => getStripeMetadataValue(charge, key),
  );
  const resolvedReservation = mergeReservationSnapshots(
    matchedReservation,
    metadataReservation,
  );
  const takeAwayOrderId = getStripeMetadataValue(charge, "orderId");
  const takeAwayOrder =
    takeAwayByPaymentIntent.get(paymentIntentId) ||
    takeAwayByOrderId.get(takeAwayOrderId) ||
    null;

  if (
    !giftPurchase &&
    !isGiftCardTransaction &&
    !isBankHoldTransaction &&
    !resolvedReservation &&
    !isTakeAwayTransaction &&
    !takeAwayOrder
  ) {
    return null;
  }

  const fallbackCustomerLabel =
    getStripeCustomerLabel(charge) || "Non renseigné";

  const capturedCents = isBankHoldTransaction || matchedReservation
    ? charge.amount_captured ?? matchedReservation?.bankHold?.capturedAmountCents
    : undefined;
  const commonPayload = {
    id: charge.id,
    paymentIntentId,
    reservationId,
    chargeId: charge.id,
    date: balanceTx?.created || charge.created,
    customer: fallbackCustomerLabel,
    grossAmount: (
      Number(capturedCents ?? balanceTx?.amount ?? charge?.amount ?? 0) / 100
    ).toFixed(2),
    feeAmount: (Number(balanceTx?.fee || 0) / 100).toFixed(2),
    netAmount: (Number(balanceTx?.net || 0) / 100).toFixed(2),
    currency: String(
      balanceTx?.currency || charge?.currency || "eur",
    ).toLowerCase(),
    status: String(charge?.status || ""),
    refunded: Boolean(charge?.refunded),
    refundedAt: getChargeRefundedAt(charge),
    receiptUrl: String(charge?.receipt_url || "").trim(),
    paymentMethodBrand: String(
      charge?.payment_method_details?.card?.brand || "",
    ).trim(),
    paymentMethodLast4: String(
      charge?.payment_method_details?.card?.last4 || "",
    ).trim(),
    stripeTransactionType,
  };

  if (giftPurchase || isGiftCardTransaction) {
    const buyerName = buildFullName(
      giftPurchase?.buyerFirstName,
      giftPurchase?.buyerLastName,
    );

    return {
      ...commonPayload,
      refundPending: Boolean(giftPurchase?.refundPending),
      refunded: !giftPurchase?.refundPending && Boolean(giftPurchase?.refundedAt || charge.refunded),
      refundedAt: giftPurchase?.refundPending ? null :
        giftPurchase?.refundedAt ? Math.floor(new Date(giftPurchase.refundedAt).getTime() / 1000) : commonPayload.refundedAt,
      type: "gift_card_purchase",
      customer: buyerName || fallbackCustomerLabel,
      purchaseCode: giftPurchase?.purchaseCode || "",
      giftPurchase,
      reservation: null,
      bankHold: null,
    };
  }

  if (isTakeAwayTransaction || takeAwayOrder) {
    const customerName = buildFullName(
      takeAwayOrder?.customerFirstName,
      takeAwayOrder?.customerLastName,
    );
    const databaseRefundedAt = takeAwayOrder?.refundedAt
      ? Math.floor(new Date(takeAwayOrder.refundedAt).getTime() / 1000)
      : null;
    const orderNumber =
      takeAwayOrder?.orderNumber ||
      getStripeMetadataValue(charge, "orderNumber");

    return {
      ...commonPayload,
      type: "take_away_order",
      customer: customerName || fallbackCustomerLabel,
      orderNumber,
      refunded:
        commonPayload.refunded || takeAwayOrder?.paymentStatus === "refunded",
      refundedAt: commonPayload.refundedAt || databaseRefundedAt,
      purchaseCode: "",
      giftPurchase: null,
      reservation: null,
      bankHold: null,
      takeAwayOrder: {
        ...(takeAwayOrder || {}),
        orderId: takeAwayOrder?.orderId || takeAwayOrderId,
        orderNumber,
      },
    };
  }

  const reservationCustomerName = buildFullName(
    resolvedReservation?.customerFirstName,
    resolvedReservation?.customerLastName,
  );

  return {
    ...commonPayload,
    type: "bank_hold_capture",
    customer: reservationCustomerName || fallbackCustomerLabel,
    purchaseCode: "",
    giftPurchase: null,
    reservation: resolvedReservation
      ? {
          reservationId: resolvedReservation?.reservationId || "",
          customerFirstName: resolvedReservation?.customerFirstName || "",
          customerLastName: resolvedReservation?.customerLastName || "",
          customerEmail: resolvedReservation?.customerEmail || "",
          customerPhone: resolvedReservation?.customerPhone || "",
          numberOfGuests: resolvedReservation?.numberOfGuests || 0,
          reservationDate: resolvedReservation?.reservationDate || null,
          reservationTime: resolvedReservation?.reservationTime || "",
          reservationStatus: resolvedReservation?.reservationStatus || "",
          commentary: resolvedReservation?.commentary || "",
          table: resolvedReservation?.table || null,
        }
      : null,
    bankHold: {
      ...(matchedReservation?.bankHold || {}),
      paymentIntentId,
      status: String(matchedReservation?.bankHold?.status || "captured"),
      capturedAmountCents: capturedCents,
      amountTotal:
        matchedReservation?.bankHold?.amountTotal ??
        Number((charge?.amount ?? balanceTx?.amount) || 0) / 100,
    },
  };
}

async function buildChargeFormattingContext({
  restaurantId,
  purchasesGiftCards = [],
  charges = [],
}) {
  const paymentIntentIds = charges
    .map((charge) => getStripePaymentIntentId(charge?.payment_intent))
    .filter(Boolean);
  const reservationIds = charges
    .map((charge) => getStripeReservationId(charge))
    .filter(Boolean);
  const takeAwayOrderIds = charges
    .map((charge) => getStripeMetadataValue(charge, "orderId"))
    .filter(Boolean);

  const [reservationMaps, takeAwayMaps] = await Promise.all([
    buildReservationPaymentMaps({
      restaurantId,
      paymentIntentIds,
      reservationIds,
    }),
    buildTakeAwayPaymentMaps({
      restaurantId,
      paymentIntentIds,
      orderIds: takeAwayOrderIds,
    }),
  ]);

  return {
    giftPurchaseByPaymentIntent: buildGiftPurchaseMap(purchasesGiftCards),
    expectedRestaurantId: String(restaurantId || ""),
    reservationByPaymentIntent: reservationMaps.byPaymentIntent,
    reservationById: reservationMaps.byReservationId,
    takeAwayByPaymentIntent: takeAwayMaps.byPaymentIntent,
    takeAwayByOrderId: takeAwayMaps.byOrderId,
  };
}

function formatVisibleCharges(charges = [], formattingContext = {}) {
  return (Array.isArray(charges) ? charges : [])
    .map((charge) =>
      formatChargeForDashboard({
        charge,
        ...formattingContext,
      }),
    )
    .filter(Boolean);
}

async function fetchVisibleDashboardCharges({
  stripeInstance,
  restaurantId,
  purchasesGiftCards = [],
  limit = 10,
  startingAfter,
}) {
  const targetCount = Math.max(1, Number(limit) || 10);
  const pageSize = Math.min(100, Math.max(targetCount * 2, 20));

  const charges = [];
  let cursor = startingAfter;
  let lastChargeId = null;
  let hasMore = false;

  while (charges.length < targetCount) {
    const balanceTransactionsList =
      await stripeInstance.balanceTransactions.list({
        limit: pageSize,
        ...(cursor ? { starting_after: cursor } : {}),
        expand: [
          "data.source",
          "data.source.customer",
          "data.source.refunds",
          "data.source.payment_intent",
        ],
      });

    if (!balanceTransactionsList.data.length) {
      hasMore = false;
      break;
    }

    const chargeTransactions = balanceTransactionsList.data.filter(
      (transaction) => transaction?.type === "charge",
    );

    const sourceCharges = chargeTransactions
      .map((transaction) =>
        transaction?.source?.object === "charge" ? transaction.source : null,
      )
      .filter(Boolean);

    const formattingContext = await buildChargeFormattingContext({
      restaurantId,
      purchasesGiftCards,
      charges: sourceCharges,
    });

    for (let index = 0; index < chargeTransactions.length; index += 1) {
      const transaction = chargeTransactions[index];
      lastChargeId = transaction.id;

      const charge =
        transaction?.source?.object === "charge" ? transaction.source : null;
      if (!charge) continue;

      const formatted = formatChargeForDashboard({
        charge,
        balanceTransaction: transaction,
        ...formattingContext,
      });

      if (formatted) {
        charges.push(formatted);
      }

      if (charges.length >= targetCount) {
        hasMore =
          index < chargeTransactions.length - 1 ||
          balanceTransactionsList.has_more;
        break;
      }
    }

    if (charges.length >= targetCount) break;
    if (!balanceTransactionsList.has_more) {
      hasMore = false;
      break;
    }

    cursor =
      balanceTransactionsList.data[balanceTransactionsList.data.length - 1]
        ?.id || null;
    if (!cursor) {
      hasMore = false;
      break;
    }
  }

  const foundPaymentIntentIds = charges
    .map((transaction) => String(transaction?.paymentIntentId || "").trim())
    .filter(Boolean);

  const [fallbackBankHoldCharges, fallbackGiftPurchaseCharges] =
    await Promise.all([
      fetchCapturedBankHoldFallbackTransactions({
        stripeInstance,
        restaurantId,
        excludedPaymentIntentIds: foundPaymentIntentIds,
        limit: targetCount,
      }),
      fetchGiftPurchaseFallbackTransactions({
        stripeInstance,
        purchasesGiftCards,
        excludedPaymentIntentIds: foundPaymentIntentIds,
        limit: targetCount,
      }),
    ]);

  const mergedChargeMap = new Map();

  [...charges, ...fallbackBankHoldCharges, ...fallbackGiftPurchaseCharges]
    .sort((left, right) => Number(right?.date || 0) - Number(left?.date || 0))
    .forEach((transaction) => {
      const transactionId = String(
        transaction?.chargeId || transaction?.id || "",
      ).trim();
      if (!transactionId) return;

      mergedChargeMap.set(
        transactionId,
        choosePreferredTransaction(
          mergedChargeMap.get(transactionId),
          transaction,
        ),
      );
    });

  const mergedCharges = Array.from(mergedChargeMap.values())
    .sort((left, right) => Number(right?.date || 0) - Number(left?.date || 0))
    .slice(0, targetCount);

  return {
    charges: mergedCharges,
    hasMore,
    lastChargeId,
  };
}

// RECUPERER TOUS LES PAIEMENTS STRIPE (10 par 10)
router.get(
  "/owner/restaurants/:id/payments",
  authenticateToken,
  authorizeRestaurantAccess({ paramName: "id" }),
  async (req, res) => {
    const { id } = req.params;
    const { limit = 10, starting_after } = req.query;

    try {
      const restaurant = await RestaurantModel.findById(id).select(
        "stripeSecretKey purchasesGiftCards",
      );
      if (!restaurant || !restaurant.stripeSecretKey) {
        return res
          .status(404)
          .json({ message: "Clé Stripe introuvable pour ce restaurant." });
      }

      const stripeInstance = require("stripe")(
        decryptApiKey(restaurant.stripeSecretKey),
      );

      const { charges, hasMore, lastChargeId } =
        await fetchVisibleDashboardCharges({
          stripeInstance,
          restaurantId: id,
          purchasesGiftCards: restaurant?.purchasesGiftCards,
          limit,
          startingAfter: starting_after,
        });

      return res.status(200).json({
        charges,
        has_more: hasMore,
        last_charge_id: lastChargeId,
      });
    } catch (error) {
      console.error("Erreur lors de la récupération des transactions :", error);
      return res.status(500).json({ message: "Erreur interne du serveur" });
    }
  },
);

// RECHERCHE DE PAIEMENTS PAR NOM/PRÉNOM
router.get(
  "/owner/restaurants/:id/payments/search",
  authenticateToken,
  authorizeRestaurantAccess({ paramName: "id" }),
  async (req, res) => {
    const { id } = req.params;
    const { query, limit = 100 } = req.query;

    if (!query) {
      return res.status(400).json({
        message: "Veuillez fournir un nom ou un prénom pour la recherche.",
      });
    }

    try {
      // 1) Récupération du restaurant et de sa clé Stripe
      const restaurant = await RestaurantModel.findById(id).select(
        "stripeSecretKey purchasesGiftCards",
      );
      if (!restaurant || !restaurant.stripeSecretKey) {
        return res
          .status(404)
          .json({ message: "Clé Stripe introuvable pour ce restaurant." });
      }

      const stripeInstance = require("stripe")(
        decryptApiKey(restaurant.stripeSecretKey),
      );

      const { charges: allCharges } = await fetchVisibleDashboardCharges({
        stripeInstance,
        restaurantId: id,
        purchasesGiftCards: restaurant?.purchasesGiftCards,
        limit,
      });

      // 3) Filtrer sur le nom client réellement affiché
      const lowerQuery = query.toLowerCase();
      const charges = allCharges.filter((charge) =>
        `${charge?.customer || ""} ${charge?.orderNumber || ""}`
          .toLowerCase()
          .includes(lowerQuery),
      );

      // 5) Retour au client
      return res.status(200).json({
        charges,
        has_more: false,
        count: charges.length,
      });
    } catch (error) {
      console.error("Erreur lors de la recherche des paiements :", error);
      return res.status(500).json({ message: "Erreur interne du serveur" });
    }
  },
);

// Récupérer les virements Stripe (payouts)
router.get(
  "/owner/restaurants/:id/payouts",
  authenticateToken,
  authorizeRestaurantAccess({ paramName: "id" }),
  async (req, res) => {
    const { id } = req.params;
    const { limit = 10, starting_after } = req.query;

    try {
      const restaurant = await RestaurantModel.findById(id);
      if (!restaurant || !restaurant.stripeSecretKey) {
        return res
          .status(404)
          .json({ message: "Clé Stripe introuvable pour ce restaurant." });
      }

      const stripeInstance = require("stripe")(
        decryptApiKey(restaurant.stripeSecretKey),
      );

      // Liste paginée des virements
      const payoutsList = await stripeInstance.payouts.list({
        limit: Number(limit),
        starting_after,
      });

      // Formatage
      const payouts = payoutsList.data.map((payout) => {
        return {
          id: payout.id,
          arrivalDate: payout.arrival_date, // timestamp UNIX
          amount: (payout.amount / 100).toFixed(2),
          currency: payout.currency,
          status: payout.status,
        };
      });

      return res.status(200).json({
        payouts,
        has_more: payoutsList.has_more,
        last_payout_id:
          payouts.length > 0 ? payouts[payouts.length - 1].id : null,
      });
    } catch (error) {
      console.error("Erreur lors de la récupération des virements :", error);
      return res.status(500).json({ message: "Erreur interne du serveur" });
    }
  },
);

// Récupérer les transactions associées à un payout
router.get(
  "/owner/restaurants/:id/payouts/:payoutId/payments",
  authenticateToken,
  authorizeRestaurantAccess({ paramName: "id" }),
  async (req, res) => {
    const { id, payoutId } = req.params;
    const { limit = 10, starting_after } = req.query;

    try {
      const restaurant = await RestaurantModel.findById(id);
      if (!restaurant || !restaurant.stripeSecretKey) {
        return res
          .status(404)
          .json({ message: "Clé Stripe introuvable pour ce restaurant." });
      }

      const stripeInstance = require("stripe")(
        decryptApiKey(restaurant.stripeSecretKey),
      );

      const balanceTxList = await stripeInstance.balanceTransactions.list({
        limit: Number(limit),
        starting_after,
        payout: payoutId,
        expand: ["data.source", "data.source.charge"],
      });

      // Filtrer pour retirer la transaction de type "payout" elle-même
      const filteredTx = balanceTxList.data.filter(
        (tx) => tx.type !== "payout",
      );

      // Balance transaction sources are Charges (or Refunds containing a
      // Charge); their PaymentIntent links them to the restaurant's order.
      const charges = filteredTx.map((tx) =>
        tx.source?.object === "charge" ? tx.source :
          tx.source?.object === "refund" && tx.source.charge?.object === "charge"
            ? tx.source.charge : null,
      );
      const takeAwayMaps = await buildTakeAwayPaymentMaps({
        restaurantId: id,
        paymentIntentIds: charges.map((charge) =>
          getStripePaymentIntentId(charge?.payment_intent),
        ),
      });

      const payoutTransactions = filteredTx.map((tx, index) => {
        let customerName = "Non renseigné";

        if (tx.source?.object === "charge") {
          customerName = tx.source.billing_details?.name || "Non renseigné";
        } else if (tx.source?.object === "refund") {
          const refundedCharge = tx.source.charge;
          if (refundedCharge?.object === "charge") {
            customerName =
              refundedCharge.billing_details?.name || "Non renseigné";
          }
        }

        const charge = charges[index];
        if (customerName === "Non renseigné" || !String(customerName).trim()) {
          customerName = getStripeCustomerLabel(charge) || "Non renseigné";
        }
        const order = takeAwayMaps.byPaymentIntent.get(
          getStripePaymentIntentId(charge?.payment_intent),
        );
        const orderName = buildFullName(order?.customerFirstName, order?.customerLastName);
        if (orderName) customerName = orderName;

        return {
          id: tx.id,
          type: tx.type,
          grossAmount: (tx.amount / 100).toFixed(2),
          feeAmount: (tx.fee / 100).toFixed(2),
          netAmount: (tx.net / 100).toFixed(2),
          date: tx.created,
          customer: customerName,
        };
      });

      return res.status(200).json({
        payoutTransactions,
        has_more: balanceTxList.has_more,
        last_tx_id:
          payoutTransactions.length > 0
            ? payoutTransactions[payoutTransactions.length - 1].id
            : null,
      });
    } catch (error) {
      console.error(
        "Erreur lors de la récupération des transactions d'un payout :",
        error,
      );
      return res.status(500).json({ message: "Erreur interne du serveur" });
    }
  },
);

// Résumé rapide des ventes de cartes cadeaux (lecture DB uniquement)
router.get(
  "/owner/restaurants/:id/payments/summary",
  authenticateToken,
  authorizeRestaurantAccess({ paramName: "id" }),
  async (req, res) => {
    const { id } = req.params;

    try {
      const restaurant =
        await RestaurantModel.findById(id).select("giftCardSold");
      if (!restaurant) {
        return res.status(404).json({ message: "Restaurant not found." });
      }

      const stats = restaurant.giftCardSold || {
        totalSold: 0,
        totalRefunded: 0,
      };

      return res.status(200).json({
        totalSold: stats.totalSold,
        totalRefunded: stats.totalRefunded,
      });
    } catch (error) {
      console.error("Erreur summary-fast :", error);
      return res.status(500).json({ message: "Erreur interne du serveur" });
    }
  },
);

// Stripe financial sources for the chart and PDF. Existing payment/refund flows
// stay independent. Dashboard permission also applies to inactive-module history.
async function loadFinancialRestaurant(id) {
  const restaurant = await RestaurantModel.findById(id)
    .select("name stripeSecretKey purchasesGiftCards")
    .lean();
  if (!restaurant)
    throw Object.assign(new Error("Restaurant introuvable."), { status: 404 });
  return restaurant;
}

function financialStripe(restaurant) {
  if (!restaurant.stripeSecretKey)
    throw Object.assign(
      new Error("Clé Stripe introuvable pour ce restaurant."),
      { status: 404 },
    );
  return require("stripe")(decryptApiKey(restaurant.stripeSecretKey), {
    timeout: 15000,
    maxNetworkRetries: 1,
  });
}

function financialError(res, error) {
  console.error("[transactions-financials]", error?.message);
  return res
    .status(error.status || 502)
    .json({
      message: error.status
        ? error.message
        : "Impossible de récupérer les données financières Stripe. Réessayez.",
    });
}

// Discover local paid histories first; only scan Stripe for modules absent from
// local history (e.g. deleted purchases). No current subscription flag is used.
const moduleDiscoveryCache = new Map();
router.get(
  "/owner/restaurants/:id/payments/export-modules",
  authenticateToken,
  authorizeRestaurantAccess({ paramName: "id", requiredOption: "dashboard" }),
  async (req, res) => {
    try {
      res.set("Cache-Control", "private, no-store");
      const restaurant = await loadFinancialRestaurant(req.params.id);
      if (!restaurant.stripeSecretKey)
        return res.json({ modules: [], hasBankHoldPayments: false });
      const cached = moduleDiscoveryCache.get(String(restaurant._id));
      if (cached && cached.expires > Date.now())
        return res.json(cached.history);
      const [gift, takeAway, bankHoldCapture] = await Promise.all([
        GiftCardOrderModel.exists({
          restaurantId: restaurant._id,
          paymentStatus: "succeeded",
          paymentIntentId: { $regex: "^pi_" },
        }),
        TakeAwayOrderModel.exists({
          restaurant_id: restaurant._id,
          stripePaymentIntentId: { $regex: "^pi_" },
          $or: [
            { paidAt: { $ne: null } },
            { paymentStatus: { $in: ["paid", "refunded"] } },
          ],
        }),
        ReservationModel.exists({
          restaurant_id: restaurant._id,
          "bankHold.status": "captured",
          "bankHold.paymentIntentId": { $regex: "^pi_" },
        }),
      ]);
      const found = new Set();
      if (
        gift ||
        restaurant.purchasesGiftCards?.some((purchase) =>
          /^(pi_|ch_)/.test(purchase.paymentIntentId || ""),
        )
      )
        found.add("gift_card");
      if (takeAway) found.add("take_away");
      const missing = MODULES.filter((module) => !found.has(module));
      if (bankHoldCapture) found.add("bank_hold_capture");
      const missingTypes = missing.map((module) => [
        module, module === "gift_card" ? "gift_card" : "takeaway_order",
      ]);
      if (!bankHoldCapture) {
        missingTypes.push(["bank_hold_capture", "reservation_bank_hold_payment"]);
      }
      if (missingTypes.length) {
        const stripe = financialStripe(restaurant);
        // Indexed Stripe metadata searches avoid re-reading the entire account
        // history on every dashboard visit. Local histories cover search delay.
        if (stripe.paymentIntents?.search && stripe.charges?.search) {
          for (const [module, type] of missingTypes) {
            const query = `metadata['restaurantId']:'${restaurant._id}' AND metadata['type']:'${type}' AND status:'succeeded'`;
            const intents = await stripe.paymentIntents.search({
              query,
              limit: 1,
            });
            const paid = intents.data.some(
              (intent) =>
                intent.status === "succeeded" &&
                intent.amount_received > 0 &&
                String(intent.metadata?.restaurantId) ===
                  String(restaurant._id) &&
                intent.metadata?.type === type,
            );
            if (paid) {
              found.add(module);
              continue;
            }
            const charges = await stripe.charges.search({ query, limit: 1 });
            if (
              charges.data.some(
                (charge) =>
                  charge.status === "succeeded" &&
                  charge.paid &&
                charge.captured &&
                (module !== "bank_hold_capture" || charge.amount_captured > 0) &&
                  String(charge.metadata?.restaurantId) ===
                    String(restaurant._id) &&
                  charge.metadata?.type === type,
              )
            )
              found.add(module);
          }
        } else if (missing.length) {
          const { rows } = await readFinancialTransactions({
            stripe,
            restaurant,
            modules: missing,
            stopWhenModulesFound: true,
          });
          rows.forEach((row) => found.add(row.module));
        }
      }
      const history = {
        modules: MODULES.filter((module) => found.has(module)),
        hasBankHoldPayments: found.has("bank_hold_capture"),
      };
      if (moduleDiscoveryCache.size >= 100)
        moduleDiscoveryCache.delete(moduleDiscoveryCache.keys().next().value);
      moduleDiscoveryCache.set(String(restaurant._id), {
        history,
        expires: Date.now() + 60000,
      });
      return res.json(history);
    } catch (error) {
      return financialError(res, error);
    }
  },
);

router.post(
  "/owner/restaurants/:id/payments/export-pdf",
  authenticateToken,
  authorizeRestaurantAccess({ paramName: "id", requiredOption: "dashboard" }),
  async (req, res) => {
    try {
      const period = parsePeriod(req.body?.from, req.body?.to);
      const modules = parseModules(req.body?.modules);
      const restaurant = await loadFinancialRestaurant(req.params.id);
      const { rows, notes } = await readFinancialTransactions({
        stripe: financialStripe(restaurant),
        restaurant,
        period,
        modules,
      });
      const pdf = await renderTransactionsExport({
        restaurantName: restaurant.name,
        period,
        modules,
        rows,
        notes,
      });
      res.set("Cache-Control", "private, no-store");
      res.set("Content-Type", "application/pdf");
      res.set(
        "Content-Disposition",
        `attachment; filename="transactions-${req.params.id}-${period.from}-${period.to}.pdf"`,
      );
      return res.send(pdf);
    } catch (error) {
      return financialError(res, error);
    }
  },
);

// Six Paris calendar months, including the current month; zero-filled series.
router.get(
  "/owner/restaurants/:id/payments/monthly-sales",
  authenticateToken,
  authorizeRestaurantAccess({ paramName: "id", requiredOption: "dashboard" }),
  async (req, res) => {
    try {
      const modules =
        req.query.module === "all"
          ? MODULES
          : parseModules(req.query.module, ["gift_card"]);
      const period = monthlyPeriod();
      const restaurant = await loadFinancialRestaurant(req.params.id);
      const includeOnSite = modules.includes("take_away");
      const onlineAvailable = Boolean(restaurant.stripeSecretKey);
      const [{ rows, notes }, onSiteOrders] = await Promise.all([
        !onlineAvailable && includeOnSite
          ? {
              rows: [],
              notes: [
                "Aucune clé Stripe configurée : données en ligne indisponibles.",
              ],
            }
          : readFinancialTransactions({
              stripe: financialStripe(restaurant),
              restaurant,
              period,
              modules,
            }),
        includeOnSite ? readOnSiteOrders(req.params.id, period) : [],
      ]);
      const seriesByModule = monthlyActivitySeries(
        rows,
        onSiteOrders,
        period,
        modules,
      );
      for (const series of Object.values(seriesByModule).flat())
        series.onlineAvailable = onlineAvailable;
      const selected = seriesByModule[modules[0]];
      res.set("Cache-Control", "private, max-age=60");
      return res.json({
        seriesByModule,
        period,
        notes: includeOnSite ? [...notes, ...ON_SITE_NOTES] : notes,
        monthlySales: selected.length === 1 ? selected[0].monthlySales : [],
        currency: selected.length === 1 ? selected[0].currency : null,
      });
    } catch (error) {
      return financialError(res, error);
    }
  },
);

// Rembourser un paiement
router.post(
  "/owner/restaurants/:id/payments/refund",
  authenticateToken,
  authorizeRestaurantAccess({ paramName: "id", ownerOnly: true }),
  async (req, res) => {
    const { id } = req.params; // restaurant ID
    const { paymentId } = req.body; // ID du paiement (charge.id)

    if (!/^ch_[A-Za-z0-9]+$/.test(String(paymentId || ""))) {
      return res
        .status(400)
        .json({ message: "Identifiant de paiement invalide." });
    }

    try {
      const restaurant = await RestaurantModel.findById(id).select(
        "stripeSecretKey purchasesGiftCards giftCardSold",
      );
      if (!restaurant || !restaurant.stripeSecretKey) {
        return res
          .status(404)
          .json({ message: "Clé Stripe introuvable pour ce restaurant." });
      }

      const stripeInstance = require("stripe")(
        decryptApiKey(restaurant.stripeSecretKey),
      );

      const charge = await stripeInstance.charges.retrieve(paymentId, { expand: ["payment_intent"] });
      const paymentIntentId = getStripePaymentIntentId(charge?.payment_intent);
      const sourceRestaurant = getStripeMetadataValue(charge, "restaurantId");
      if (sourceRestaurant && sourceRestaurant !== String(id)) {
        return res.status(403).json({ success: false, message: "Paiement hors établissement." });
      }
      if (await isTakeAwayRefundTarget(charge)) {
        return res.status(409).json({
          message:
            "Une commande à emporter doit être annulée ou refusée depuis le module Vente à emporter.",
        });
      }
      const giftPurchaseByPaymentIntent = buildGiftPurchaseMap(
        restaurant?.purchasesGiftCards,
      );
      const refundedGiftPurchase =
        giftPurchaseByPaymentIntent.get(paymentIntentId) || null;

      if (refundedGiftPurchase || getStripeTransactionType(charge)==="gift_card") {
        const input={restaurantId:id, paymentIntentId, chargeId:paymentId, stripe:stripeInstance};
        const {refund,result}=await requestGiftRefund(input);
        return res.json({
          success:result.state==="full"||result.state==="pending",
          transactionType:"gift_card_purchase",
          refunded:result.state==="full",
          refundPending:result.state==="pending",
          refundedAt:result.refundedAt ? Math.floor(result.refundedAt.getTime()/1000):null,
          refund,
        });
      }
      const refund = await stripeInstance.refunds.create({ charge: paymentId });
      return res.status(200).json({
        success: true,
        message: "Remboursement effectué avec succès",
        transactionType: "bank_hold_capture",
        refundedAt: refund?.created || null,
        refund,
      });
    } catch (error) {
      console.error("Erreur lors du remboursement :", error?.code);
      return res.status(error?.status === 409 ? 409 : 500).json({
        success: false,
        message: "Remboursement non confirmé. Vérifiez la transaction.",
      });
    }
  },
);

module.exports = router;
module.exports.formatChargeForDashboard = formatChargeForDashboard;
module.exports.isTakeAwayRefundTarget = isTakeAwayRefundTarget;
