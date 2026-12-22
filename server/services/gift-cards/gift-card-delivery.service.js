const { randomUUID } = require("node:crypto");
const { isObjectIdOrHexString } = require("mongoose");
const Restaurant = require("../../models/restaurant.model");
const Order = require("../../models/gift-card-order.model");
const Customer = require("../../models/customer.model");
const { sendGiftCardPurchaseEmail } = require("./gift-card-mailer.service");
const {
  MAX_ATTEMPTS,
  LOCK_MAX_AGE_MS,
  normalizeEmail,
  deliveryBlock,
  checkBeforeSend,
} = require("./gift-card-email");

async function buyerDetails(restaurantId, purchase, order) {
  const data = order?.customerData;
  const buyer = {
    firstName: purchase.buyerFirstName || data?.buyerFirstName,
    lastName: purchase.buyerLastName || data?.buyerLastName,
    phone: purchase.senderPhone || data?.buyerPhone,
    email: data?.sendEmail || purchase.sendEmail,
  };
  const customerId = purchase.customer || order?.customerId;
  if (customerId && Object.values(buyer).some((value) => !value)) {
    const customer = await Customer.findOne({
      _id: customerId,
      restaurant_id: restaurantId,
    })
      .select("firstName lastName phone email")
      .lean();
    for (const key of Object.keys(buyer)) buyer[key] ||= customer?.[key];
  }
  return buyer;
}

async function handleDelivery(req, res) {
  const { restaurantId, purchaseId } = req.params;
  if (!isObjectIdOrHexString(purchaseId)) return res.sendStatus(400);
  const scope = { _id: restaurantId, "options.gift_card": true };
  const match = { _id: purchaseId };
  const restaurant = await Restaurant.findOne(
    { ...scope, purchasesGiftCards: { $elemMatch: match } },
    { purchasesGiftCards: { $elemMatch: match } },
  ).lean();
  const purchase = restaurant?.purchasesGiftCards?.[0];
  if (!purchase) return res.status(404).json({ message: "Carte introuvable." });
  const order =
    purchase.paymentIntentId &&
    (await Order.findOne({
      restaurantId,
      purchaseId,
      paymentIntentId: purchase.paymentIntentId,
    }).lean());
  const email = order?.deliveryEmail || purchase.sendEmail || "";
  const now = new Date();
  const block = deliveryBlock(purchase, order);
  const automatic = order?.fulfillment?.email;
  const awaiting =
    automatic?.status === "pending" ||
    automatic?.status === "processing" ||
    (automatic?.status === "failed" && automatic.attempts < MAX_ATTEMPTS);
  const canEdit = !block && automatic?.status !== "processing";
  const canResend = !block && !awaiting;
  const reason =
    block === "refund_pending"
      ? "Remboursement en attente."
      : block
        ? "Renvoi réservé aux cartes valides avec paiement confirmé."
        : awaiting
          ? "Envoi automatique en attente ou en cours."
          : "";
  if (req.method === "GET" || req.method === "HEAD") {
    res.set("Cache-Control", "no-store");
    return res.json({
      email,
      canEdit,
      canResend,
      reason,
      buyer: await buyerDetails(restaurantId, purchase, order),
    });
  }

  const address = normalizeEmail(req.body?.email);
  if (!address)
    return res.status(400).json({ message: "Adresse email invalide." });
  const conflict = () =>
    res
      .status(409)
      .json({ message: "Envoi en cours ou carte modifiée. Rouvrez la carte." });
  if (!canEdit) return conflict();
  // La prise en charge automatique et la correction sont atomiques sur la même commande.
  const current = {
    _id: order._id,
    restaurantId,
    purchaseId,
    paymentStatus: "succeeded",
    finalizationStatus: "finalized",
    deliveryEmail: order.deliveryEmail ?? null,
    "fulfillment.email.status": automatic?.status ?? null,
    $or: [
      { resendLockedAt: null },
      { resendLockedAt: { $lt: new Date(now - LOCK_MAX_AGE_MS) } },
    ],
  };
  if (req.method === "PATCH") {
    if (address !== normalizeEmail(email)) {
      const saved = await Order.updateOne(current, {
        $set: { deliveryEmail: address },
        $unset: { lastResentAt: 1 },
      });
      if (!saved.matchedCount) return conflict();
    }
    return res.json({ email: address });
  }
  if (req.method !== "POST" || !canResend || address !== normalizeEmail(email))
    return conflict();
  const lock = await Order.updateOne(
    {
      ...current,
      paymentIntentId: purchase.paymentIntentId,
      $and: [
        {
          $or: [
            { lastResentAt: null },
            { lastResentAt: { $lt: new Date(now - 30000) } },
          ],
        },
      ],
    },
    { $set: { resendLockedAt: now } },
  );
  if (!lock.matchedCount)
    return res.status(409).json({
      message:
        "Envoi récent ou carte modifiée. Vérifiez l’adresse et patientez 30 secondes.",
    });
  let sent = false;
  try {
    const result = await sendGiftCardPurchaseEmail({
      beforeSend: () => checkBeforeSend(order),
      restaurant: order.restaurantSnapshot,
      purchase: { ...purchase, sendEmail: address },
      message: purchase.message,
      hidePrice: purchase.hidePrice,
      fallbackImageUrl: order.fallbackImageUrl,
      idempotencyKey: randomUUID(),
      allowImageFallback: false,
    });
    if (["ineligible", "refund_pending"].includes(result?.reason))
      return conflict();
    sent = !!result && !result.skipped;
  } catch {
    // Ne jamais exposer le contenu de la réponse du prestataire.
  } finally {
    await Order.updateOne(
      { _id: order._id, restaurantId, purchaseId, resendLockedAt: now },
      {
        $unset: { resendLockedAt: 1 },
        ...(sent ? { $set: { lastResentAt: new Date() } } : {}),
      },
    );
  }
  return sent
    ? res.json({ email: address })
    : res
        .status(502)
        .json({ message: "Envoi non confirmé. Veuillez réessayer." });
}

module.exports = { handleDelivery };
