import test from "node:test";
import assert from "node:assert/strict";
import { applyGiftRefund, giftRefundLabel } from "../src/_assets/utils/gift-card-refund.mjs";

test("les archives manuelles gardent leur libellé et les remboursements leur date", () => {
  const refundedAt = "2026-12-22T13:00:00Z";
  assert.equal(giftRefundLabel({ status: "Archived" }), "");
  assert.equal(giftRefundLabel({ status: "Valid", refundedAt }), "");
  assert.equal(giftRefundLabel({ status: "Archived", refundedAt }), "Remboursée");
});

test("une attente levée préserve l'état antérieur et un événement tardif ne réactive pas la carte", () => {
  const card = { _id: "a", status: "Used" };
  const other = { _id: "b", status: "Valid" };
  const data = { _id: "r", purchasesGiftCards: [card, other] };
  const event = { restaurantId: "r", purchaseId: "a", refundPending: true };
  assert.equal(applyGiftRefund(data, { ...event, restaurantId: "other" }), data);
  const pending = applyGiftRefund(data, event);
  assert.equal(giftRefundLabel(pending.purchasesGiftCards[0]), "Remboursement en attente");
  const released = applyGiftRefund(pending, { ...event, refundPending: false });
  assert.equal(released.purchasesGiftCards[0].status, "Used");
  assert.equal(giftRefundLabel(released.purchasesGiftCards[0]), "");
  const done = applyGiftRefund(pending, {
    ...event, status: "Archived", refundedAt: "2026-12-22T13:00:00Z",
    refundPending: false, giftCardStats: { totalRefunded: 1 },
  });
  assert.equal(done.giftCardSold.totalRefunded, 1);
  assert.equal(giftRefundLabel(done.purchasesGiftCards[0]), "Remboursée");
  assert.equal(done.purchasesGiftCards[1], other);
  assert.equal(applyGiftRefund(done, event), done);
});
