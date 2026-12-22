export function giftRefundLabel(purchase) {
  if (purchase?.status === "Archived" && purchase.refundedAt) return "Remboursée";
  return purchase?.refundPending === true ? "Remboursement en attente" : "";
}

export function applyGiftRefund(restaurant, event) {
  if (!restaurant || !event.purchaseId ||
      (event.restaurantId && String(event.restaurantId) !== String(restaurant._id))) {
    return restaurant;
  }
  const cards = restaurant.purchasesGiftCards || [];
  const card = cards.find((item) => String(item._id) === String(event.purchaseId));
  if (!card || card.refundedAt) return restaurant;
  const confirmed = event.status === "Archived" && event.refundedAt;
  const updated = confirmed
    ? { ...card, status: "Archived", refundedAt: event.refundedAt, refundPending: false }
    : { ...card, refundPending: event.refundPending === true };
  return {
    ...restaurant,
    giftCardSold: event.giftCardStats ?? restaurant.giftCardSold,
    purchasesGiftCards: cards.map((item) => item === card ? updated : item),
  };
}
