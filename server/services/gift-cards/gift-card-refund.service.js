const Restaurant = require("../../models/restaurant.model");
const Order = require("../../models/gift-card-order.model");
const { decryptApiKey } = require("../shared/encryption.service");
const { broadcastToRestaurant } = require("../shared/sse-bus.service");

function verify(ok) {
  if (!ok)
    throw Object.assign(
      new Error("Rattachement du remboursement non vérifiable."),
      { code: "GIFT_REFUND_MISMATCH", status: 409 },
    );
}

function classifyRefunds(rows, amount) {
  let confirmed = 0,
    pending = 0,
    last = 0;
  for (const row of rows) {
    verify(Number.isSafeInteger(row.amount) && row.amount > 0);
    if (row.status === "succeeded") {
      confirmed += row.amount;
      last = Math.max(last, row.created);
    } else if (["pending", "requires_action"].includes(row.status))
      pending += row.amount;
    else verify(["failed", "canceled"].includes(row.status));
  }
  verify(
    Number.isSafeInteger(amount) && amount > 0 && confirmed + pending <= amount,
  );
  if (confirmed === amount) {
    verify(Number.isFinite(last) && last > 0);
    return { state: "full", refundedAt: new Date(last * 1000) };
  }
  return {
    state:
      confirmed + pending === amount
        ? "pending"
        : confirmed
          ? "partial"
          : "none",
    pending,
  };
}

async function matchPayment({
  restaurantId,
  paymentIntentId,
  chargeId,
  stripeAccountId,
  livemode,
  stripe,
}) {
  verify(
    typeof paymentIntentId === "string" &&
      /^pi_[a-zA-Z0-9_]+$/.test(paymentIntentId),
  );
  const restaurant = await Restaurant.findById(restaurantId)
    .select("stripeSecretKey purchasesGiftCards giftCardSold")
    .lean();
  const matches =
    restaurant?.purchasesGiftCards?.filter(
      (p) => p.paymentIntentId === paymentIntentId,
    ) || [];
  verify(matches.length === 1);
  const card = matches[0];
  const order = await Order.findOne({ restaurantId, paymentIntentId }).lean();
  if (!stripe) {
    verify(restaurant.stripeSecretKey);
    stripe = require("stripe")(decryptApiKey(restaurant.stripeSecretKey));
  }
  const account = await stripe.accounts.retrieve();
  verify(account.id && (!stripeAccountId || account.id === stripeAccountId));
  const charge = await stripe.charges.retrieve(chargeId, {
    expand: ["payment_intent"],
  });
  const pi = charge.payment_intent;
  const meta = pi?.metadata;
  verify(
    charge.id === chargeId &&
      charge.status === "succeeded" &&
      pi?.id === paymentIntentId &&
      typeof charge.livemode === "boolean" &&
      charge.livemode === pi.livemode &&
      (livemode === undefined || charge.livemode === livemode) &&
      meta?.type === "gift_card" &&
      meta.restaurantId === String(restaurantId) &&
      charge.currency === "eur" &&
      charge.amount_captured === card.amount,
  );
  if (order) {
    verify(
      String(order.purchaseId) === String(card._id) &&
        order.purchaseCode === card.purchaseCode &&
        order.amount === charge.amount_captured &&
        order.currency === charge.currency &&
        order.checkoutId === meta.checkoutId &&
        String(order.giftId) === meta.giftId &&
        order.paymentStatus === "succeeded" &&
        order.finalizationStatus === "finalized" &&
        (!order.stripeAccountId || order.stripeAccountId === account.id),
    );
  } else {
    // Une commande moderne manquante ou non finalisée doit être réessayée.
    verify(!meta.checkoutId);
  }
  return { restaurant, card, stripe, charge };
}

async function syncRefund(input) {
  verify(["live", "audit", "historical"].includes(input.mode ?? "live"));
  const { mode = "live", restaurantId, paymentIntentId, chargeId } = input;
  const { restaurant, card, stripe, charge } = await matchPayment(input);
  const rows = [];
  // Lire toutes les pages Stripe, jamais le montant d'un événement isolé.
  for await (const refund of stripe.refunds.list({
    charge: chargeId,
    limit: 100,
  })) {
    verify(
      refund.charge === chargeId &&
        refund.payment_intent === paymentIntentId &&
        refund.currency === charge.currency &&
        (refund.livemode === undefined || refund.livemode === charge.livemode),
    );
    rows.push(refund);
  }
  const result = classifyRefunds(rows, charge.amount_captured);
  if (mode === "audit") return { ...result, held: !!card.refundPending };
  if (mode === "historical" && result.state !== "full") return result;
  const full = result.state === "full",
    pending = result.state === "pending";
  if (card.refundedAt) return { state: "full", refundedAt: card.refundedAt };
  if (!full && pending === Boolean(card.refundPending)) return result;
  const match = {
    _id: card._id,
    paymentIntentId,
    refundedAt: null,
    refundPending: card.refundPending ?? null,
  };
  const filter = {
    _id: restaurantId,
    purchasesGiftCards: { $elemMatch: match },
  };
  const update = pending
    ? { $set: { "purchasesGiftCards.$.refundPending": true } }
    : { $unset: { "purchasesGiftCards.$.refundPending": 1 } };
  if (full) {
    update.$set = {
      "purchasesGiftCards.$.status": "Archived",
      "purchasesGiftCards.$.refundedAt": result.refundedAt,
    };
    if (mode === "live") {
      const sold = restaurant.giftCardSold?.totalSold;
      filter["giftCardSold.totalSold"] =
        sold > 0 ? { $gt: 0 } : { $not: { $gt: 0 } };
      update.$inc = {
        "giftCardSold.totalRefunded": 1,
        ...(sold > 0 ? { "giftCardSold.totalSold": -1 } : {}),
      };
    }
  }
  // Le marqueur, le statut et les deux compteurs sont écrits atomiquement.
  const updated = await Restaurant.findOneAndUpdate(filter, update, {
    new: true,
  })
    .select({
      giftCardSold: 1,
      purchasesGiftCards: { $elemMatch: { _id: card._id } },
    })
    .lean();
  if (!updated) {
    const current = await Restaurant.findOne(
      { _id: restaurantId, "purchasesGiftCards._id": card._id },
      { "purchasesGiftCards.$": 1 },
    ).lean();
    const latest = current?.purchasesGiftCards?.[0];
    if (latest?.refundedAt)
      return { state: "full", refundedAt: latest.refundedAt };
    if (!full && latest && Boolean(latest.refundPending) === pending)
      return result;
    if (!input.retry) return syncRefund({ ...input, retry: true });
    throw new Error("Conflit de synchronisation du remboursement.");
  }
  if (mode === "live")
    broadcastToRestaurant(String(restaurantId), {
      type: full ? "giftcard_refunded" : "giftcard_refund_pending",
      paymentId: chargeId,
      purchaseId: String(card._id),
      status: updated.purchasesGiftCards[0].status,
      refundedAt: result.refundedAt,
      refundPending: pending,
      giftCardStats: updated.giftCardSold,
    });
  // Un événement de résolution peut avoir précédé notre écriture du blocage.
  if (!full && !input.rechecked)
    return syncRefund({ ...input, rechecked: true });
  return result;
}

async function requestGiftRefund(input) {
  const { restaurantId, paymentIntentId, chargeId, stripe } = input;
  const before = await syncRefund({ ...input, mode: "audit" });
  if (before.state === "full" || before.pending) {
    await syncRefund({
      ...input,
      mode: before.state === "full" && !before.held ? "historical" : "live",
    });
    throw Object.assign(new Error("Remboursement déjà effectué ou en cours."), {
      status: 409,
    });
  }
  // Bloquer les actions sensibles avant même la requête bancaire.
  const held = await Restaurant.findOneAndUpdate(
    {
      _id: restaurantId,
      purchasesGiftCards: {
        $elemMatch: {
          paymentIntentId,
          refundedAt: null,
          refundPending: { $ne: true },
        },
      },
    },
    { $set: { "purchasesGiftCards.$.refundPending": true } },
    { new: true },
  )
    .select({ purchasesGiftCards: { $elemMatch: { paymentIntentId } } })
    .lean();
  if (!held)
    throw Object.assign(new Error("Carte indisponible."), { status: 409 });
  broadcastToRestaurant(String(restaurantId), {
    type: "giftcard_refund_pending",
    paymentId: chargeId,
    purchaseId: String(held.purchasesGiftCards[0]._id),
    refundPending: true,
  });
  let refund, result;
  try {
    refund = await stripe.refunds.create({ charge: chargeId });
  } finally {
    // Une erreur réseau ne démontre ni l'absence ni le succès du remboursement.
    // La lecture Stripe décide aussi de la levée de la protection temporaire.
    result = await syncRefund(input);
  }
  return { refund, result };
}

module.exports = { syncRefund, classifyRefunds, requestGiftRefund };
