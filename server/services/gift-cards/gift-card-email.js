const Restaurant = require("../../models/restaurant.model");

function deliveryBlock(purchase, order) {
  if (
    !purchase ||
    purchase.status !== "Valid" ||
    purchase.refundedAt ||
    !(purchase.validUntil >= new Date()) ||
    !purchase.purchaseCode ||
    !purchase.paymentIntentId ||
    purchase.paymentIntentId !== order?.paymentIntentId ||
    order.paymentStatus !== "succeeded" ||
    order.finalizationStatus !== "finalized"
  )
    return "ineligible";
  return purchase.refundPending ? "refund_pending" : null;
}

// Relecture après génération du PDF, au dernier moment avant l'appel à Brevo.
async function checkBeforeSend(order) {
  const match = { _id: order.purchaseId };
  const restaurant = await Restaurant.findOne(
    { _id: order.restaurantId, "purchasesGiftCards._id": order.purchaseId },
    { purchasesGiftCards: { $elemMatch: match } },
  ).lean();
  return deliveryBlock(restaurant?.purchasesGiftCards?.[0], order);
}

function normalizeEmail(value) {
  if (typeof value !== "string") return "";
  const email = value.trim().toLowerCase();
  if (email.length > 254 || email.includes("..") || email.includes(".@"))
    return "";
  return /^[a-z0-9!#$%&'*+/=?^_`{|}~-][a-z0-9.!#$%&'*+/=?^_`{|}~-]{0,63}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(
    email,
  )
    ? email
    : "";
}

module.exports = {
  normalizeEmail,
  deliveryBlock,
  checkBeforeSend,
  MAX_ATTEMPTS: 8,
  LOCK_MAX_AGE_MS: 10 * 60 * 1000,
};
