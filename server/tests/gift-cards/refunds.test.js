const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { randomUUID } = require("node:crypto");
const {
  classifyRefunds,
  syncRefund,
  requestGiftRefund,
} = require("../../services/gift-cards/gift-card-refund.service");
const paymentIntentId = "pi_fixture",
  chargeId = "ch_fixture",
  stripeAccountId = "acct_fixture";
const make = (amount, status = "succeeded") => ({
  amount,
  status,
  created: 1700000000,
  charge: chargeId,
  currency: "eur",
  payment_intent: paymentIntentId,
});
test("only successful cumulative refunds archive a gift", () => {
  for (const [rows, state] of [
    [[], "none"],
    [[make(2500)], "partial"],
    [[make(2500), make(5000)], "full"],
    [[make(7500, "pending")], "pending"],
    [[make(2500), make(5000, "requires_action")], "pending"],
    [[make(7500, "failed")], "none"],
    [[make(7500, "canceled")], "none"],
    [[make(2500), make(5000, "failed")], "partial"],
  ]) {
    assert.equal(classifyRefunds(rows, 7500).state, state);
  }
});
const port = process.env.GIFT_TEST_MONGO_PORT;
test(
  "parallel refund deliveries, isolation and historical simulation",
  { skip: !port },
  async (t) => {
    assert.match(port, /^\d{4,5}$/);
    await mongoose.connect(
      `mongodb://127.0.0.1:${port}/gift_test_${randomUUID()}`,
    );
    t.after(async () => {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    });
    const R = require("../../models/restaurant.model"),
      G = require("../../models/gift-card-order.model");
    const restaurantId = new mongoose.Types.ObjectId(),
      purchaseId = new mongoose.Types.ObjectId(),
      giftId = new mongoose.Types.ObjectId();
    const card = {
      _id: purchaseId,
      status: "Valid",
      paymentIntentId,
      value: 75,
      amount: 7500,
      purchaseCode: "TEST",
      validUntil: new Date(Date.now() + 86400000),
    };
    await R.collection.insertOne({
      _id: restaurantId,
      giftCardSold: { totalSold: 2, totalRefunded: 0 },
      purchasesGiftCards: [card],
    });
    await G.collection.insertOne({
      restaurantId,
      purchaseId,
      paymentIntentId,
      giftId,
      checkoutId: "checkout-A",
      purchaseCode: "TEST",
      stripeAccountId,
      amount: 7500,
      currency: "eur",
      paymentStatus: "succeeded",
      finalizationStatus: "finalized",
    });
    let rows = [];
    const stripe = {
      accounts: { retrieve: async () => ({ id: stripeAccountId }) },
      charges: {
        retrieve: async () => ({
          id: chargeId,
          amount_captured: 7500,
          currency: "eur",
          status: "succeeded",
          livemode: false,
          payment_intent: {
            id: paymentIntentId,
            livemode: false,
            metadata: {
              type: "gift_card",
              restaurantId: String(restaurantId),
              checkoutId: "checkout-A",
              giftId: String(giftId),
            },
          },
        }),
      },
      refunds: {
        list: async function* () {
          yield* rows;
        },
      },
    };
    const sync = (extra) =>
      syncRefund({
        restaurantId,
        paymentIntentId,
        chargeId,
        stripeAccountId,
        livemode: false,
        stripe,
        ...extra,
      });
    const get = async () => R.collection.findOne({ _id: restaurantId });
    for (const extra of [
      { stripeAccountId: "acct_other" },
      { livemode: true },
      { restaurantId: new mongoose.Types.ObjectId() },
      { paymentIntentId: "pi_other" },
    ])
      await assert.rejects(sync(extra));
    let created = 0;
    stripe.refunds.create = async () => {
      assert.equal((await get()).purchasesGiftCards[0].refundPending, true);
      created++;
      rows = [make(7500, "pending")];
      return rows[0];
    };
    const request = () =>
      requestGiftRefund({ restaurantId, paymentIntentId, chargeId, stripe });
    await Promise.allSettled([request(), request()]);
    assert.equal(created, 1);
    await sync();
    assert.equal((await get()).purchasesGiftCards[0].refundPending, true);
    assert.equal((await get()).giftCardSold.totalRefunded, 0);
    for (const status of ["Used", "Expired", "Archived", "Valid"]) {
      await R.collection.updateOne(
        { _id: restaurantId },
        {
          $set: {
            "purchasesGiftCards.0.status": status,
            "purchasesGiftCards.0.refundPending": true,
          },
        },
      );
      rows = [make(7500, status === "Expired" ? "canceled" : "failed")];
      await sync();
      const updated = (await get()).purchasesGiftCards[0];
      assert.equal(updated.status, status);
      assert.ok(!updated.refundPending);
    }
    rows = [make(2500)];
    await sync();
    assert.equal((await get()).purchasesGiftCards[0].status, "Valid");
    stripe.refunds.create = async () => {
      rows.push(make(5000));
      await Promise.all([sync(), sync()]);
      return rows[1];
    };
    await request();
    assert.deepEqual((await get()).giftCardSold, {
      totalSold: 1,
      totalRefunded: 1,
    });
    await R.collection.updateOne(
      { _id: restaurantId },
      {
        $set: {
          purchasesGiftCards: [card],
          giftCardSold: { totalSold: 2, totalRefunded: 0 },
        },
      },
    );
    assert.equal((await sync({ mode: "audit" })).state, "full");
    assert.equal((await get()).purchasesGiftCards[0].status, "Valid");
    await Promise.all(Array.from({ length: 10 }, () => sync()));
    const final = await get();
    assert.deepEqual(final.giftCardSold, { totalSold: 1, totalRefunded: 1 });
    assert.equal(final.purchasesGiftCards[0].status, "Archived");
    assert.ok(final.purchasesGiftCards[0].refundedAt instanceof Date);
    rows = [make(7500, "pending")];
    await sync();
    assert.deepEqual(await get(), final);
    await R.collection.updateOne(
      { _id: restaurantId },
      { $set: { purchasesGiftCards: [card] } },
    );
    rows = [make(7500)];
    const { reconcile } = require("../../scripts/reconcile-gift-refunds");
    const reports = [];
    stripe.paymentIntents = {
      retrieve: async () => ({
        id: paymentIntentId,
        latest_charge: chargeId,
        livemode: false,
      }),
    };
    const args = { restaurantId, stripe, report: (row) => reports.push(row) };
    await reconcile(args);
    assert.equal(reports[0].action, "would_archive");
    assert.equal((await get()).purchasesGiftCards[0].status, "Valid");
    await reconcile({ ...args, apply: true });
    await reconcile({ ...args, apply: true });
    assert.equal(reports.at(-1).action, "unchanged");
    assert.deepEqual((await get()).giftCardSold, final.giftCardSold);
    assert.equal((await get()).purchasesGiftCards[0].status, "Archived");
  },
);
