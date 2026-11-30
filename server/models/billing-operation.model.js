const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  _id: String,
  kind: { type: String, required: true },
  restaurantId: mongoose.Schema.Types.ObjectId,
  subscriptionId: String,
  invoiceId: String,
  actorId: String,
  payerOwnerId: String,
  previousPaymentMethodId: String,
  paymentMethodId: String,
  lease: String,
  leaseUntil: Date,
  completedAt: Date,
  expiresAt: Date,
  stripeSubmittedAt: Date,
  emailAttemptedAt: Date,
  emailIdempotencyKey: String,
  emailErrorCode: String,
}, { timestamps: true });

schema.index({ kind: 1, subscriptionId: 1, createdAt: -1, _id: -1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("BillingOperation", schema);
