// Usage: node scripts/reconcile-gift-refunds.js <restaurantId> [--apply] [--live]
// GIFT_AUDIT_MONGO_URI explicit, ENCRYPTION_SECRET from operator environment.
// By default: read only, Stripe Test. Never calls Stripe mutations or email.
const mongoose = require("mongoose");
const Restaurant = require("../models/restaurant.model");
const { decryptApiKey } = require("../services/shared/encryption.service");
const {
  syncRefund,
} = require("../services/gift-cards/gift-card-refund.service");

async function reconcile({
  restaurantId,
  stripe,
  apply = false,
  live = false,
  report = console.log,
}) {
  const restaurant = await Restaurant.findById(restaurantId)
    .select("stripeSecretKey purchasesGiftCards")
    .lean();
  if (!restaurant) throw new Error("Restaurant introuvable");
  if (!stripe) {
    const key = decryptApiKey(restaurant.stripeSecretKey);
    if (!key.startsWith(live ? "sk_live_" : "sk_test_"))
      throw new Error("Mode Stripe incorrect");
    stripe = require("stripe")(key);
  }
  for (const purchase of restaurant.purchasesGiftCards || []) {
    const entry = { purchaseId: String(purchase._id), status: purchase.status };
    try {
      const paymentIntentId = purchase.paymentIntentId;
      if (!paymentIntentId) {
        report({ ...entry, state: "unmatched" });
        continue;
      }
      const payment = await stripe.paymentIntents.retrieve(paymentIntentId);
      if (
        !payment.latest_charge ||
        payment.livemode !== live ||
        payment.id !== paymentIntentId
      ) {
        report({ ...entry, state: "unmatched" });
        continue;
      }
      const input = {
        restaurantId,
        paymentIntentId,
        chargeId: payment.latest_charge,
        stripe,
        livemode: live,
      };
      const result = await syncRefund({ ...input, mode: "audit" });
      const eligible = result.state === "full" && !purchase.refundedAt;
      if (apply && eligible) {
        const verified = await syncRefund({ ...input, mode: "historical" });
        if (verified.state !== "full") throw new Error("État Stripe modifié");
      }
      report({
        ...entry,
        state: result.state,
        pendingCents: result.pending || 0,
        action: eligible ? (apply ? "archived" : "would_archive") : "unchanged",
      });
    } catch (error) {
      if (!["resource_missing", "GIFT_REFUND_MISMATCH"].includes(error.code))
        throw error;
      report({
        ...entry,
        state: error.code === "resource_missing" ? "missing" : "unmatched",
      });
    }
  }
}

async function main() {
  const [id, ...flags] = process.argv.slice(2);
  const uri = process.env.GIFT_AUDIT_MONGO_URI;
  if (
    !uri ||
    !mongoose.isObjectIdOrHexString(id) ||
    flags.some((f) => !["--live", "--apply"].includes(f))
  )
    throw new Error("Configuration invalide");
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
  await reconcile({
    restaurantId: id,
    apply: flags.includes("--apply"),
    live: flags.includes("--live"),
    report: (row) => console.log(JSON.stringify(row)),
  });
}

if (require.main === module)
  main()
    .catch((error) => {
      console.error("Réconciliation interrompue", error.code || error.name);
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
module.exports = { reconcile };
