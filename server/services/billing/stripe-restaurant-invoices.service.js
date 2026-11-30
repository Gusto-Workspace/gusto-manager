const { isObjectIdOrHexString } = require("mongoose");
const { createHash } = require("node:crypto");
const stripe = require("stripe")(process.env.STRIPE_API_SECRET_KEY);
const Restaurant = require("../../models/restaurant.model");
const { cachedStripeRead, listAllStripeInvoices, listAllStripeSubscriptions } = require("./stripe-admin.service");
const { ADMIN_BILLING_CHANNEL, broadcastToRestaurant } = require("../shared/sse-bus.service");
const { customerIsDedicatedToRestaurant, getSubscriptionVisibleHistoryStartAt, retrieveStripeCustomer } = require("./stripe-billing.service");

const stripeId = (value) => typeof value === "string" ? value : value?.id || "";
const terminalSubscription = (subscription) => ["canceled", "incomplete_expired"].includes(subscription?.status);
const invoiceSubscriptionId = (invoice) => stripeId(invoice?.parent?.subscription_details?.subscription || invoice?.subscription);

function billingError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

async function loadSubscriptionIndex() {
  const subscriptions = await listAllStripeSubscriptions({
    status: "all",
    expand: ["data.latest_invoice"],
  });
  const unlabelledCustomers = [...new Set(subscriptions
    .filter((sub) => !sub.metadata?.restaurantId)
    .map((sub) => stripeId(sub.customer)))].filter(Boolean);
  const matches = unlabelledCustomers.length ? await Restaurant.find(
    { stripeCustomerId: { $in: unlabelledCustomers } }, "_id stripeCustomerId",
  ).lean() : [];
  const restaurantsByCustomer = new Map();
  for (const restaurant of matches) {
    const id = restaurant.stripeCustomerId;
    restaurantsByCustomer.set(id, restaurantsByCustomer.has(id) ? null : restaurant);
  }
  const dedicatedRestaurants = new Map();
  await Promise.all([...restaurantsByCustomer].map(async ([customerId, restaurant]) => {
    if (!restaurant) return;
    const customer = await retrieveStripeCustomer(customerId);
    if (!customerIsDedicatedToRestaurant(customer, restaurant._id)) return;
    if (subscriptions.some((sub) => stripeId(sub.customer) === customerId &&
      sub.metadata?.restaurantId && sub.metadata.restaurantId !== String(restaurant._id))) return;
    dedicatedRestaurants.set(customerId, String(restaurant._id));
  }));

  const byId = new Map();
  const byRestaurant = new Map();
  const successors = new Map();
  for (const subscription of subscriptions) {
    const restaurantId = subscription.metadata?.restaurantId || dedicatedRestaurants.get(stripeId(subscription.customer)) || "";
    byId.set(subscription.id, { subscription, restaurantId });
    const predecessor = subscription.metadata?.migratedFromSubscriptionId;
    if (predecessor) successors.set(predecessor, successors.has(predecessor) ? null : subscription.id);
  }

  // Legacy migrations may have left the predecessor without restaurant
  // metadata. Follow only an unambiguous Stripe link back from a known restaurant.
  const linked = [...byId.values()].filter(({ restaurantId }) => isObjectIdOrHexString(restaurantId));
  for (const entry of linked) {
    const predecessor = byId.get(entry.subscription.metadata?.migratedFromSubscriptionId);
    if (predecessor && !predecessor.restaurantId && terminalSubscription(predecessor.subscription) &&
        successors.get(predecessor.subscription.id) === entry.subscription.id) {
      predecessor.restaurantId = entry.restaurantId;
      linked.push(predecessor);
    }
  }
  for (const { restaurantId, subscription } of byId.values()) {
    if (!isObjectIdOrHexString(restaurantId)) continue;
    if (!byRestaurant.has(restaurantId)) byRestaurant.set(restaurantId, []);
    byRestaurant.get(restaurantId).push(subscription);
  }
  return { byId, byRestaurant };
}

const subscriptionsCache = cachedStripeRead(loadSubscriptionIndex);

function invoiceMatchesSubscription(invoice, subscription, restaurantId) {
  const snapshotRestaurant = invoice.parent?.subscription_details?.metadata?.restaurantId;
  return invoiceSubscriptionId(invoice) === subscription.id &&
    Boolean(stripeId(invoice.customer)) &&
    stripeId(invoice.customer) === stripeId(subscription.customer) &&
    (!snapshotRestaurant || snapshotRestaurant === restaurantId);
}

async function loadInvoicePayments(options) {
  const payments = new Map();
  for await (const payment of stripe.invoicePayments.list({
    limit: 100, ...options, expand: ["data.payment.payment_intent"],
  })) {
    const id = stripeId(payment.invoice) || options.invoice;
    if (!payments.has(id)) payments.set(id, []);
    payments.get(id).push(payment);
  }
  return payments;
}

function invoicePaymentState(invoice, payments = [], subscription) {
  const openPayments = payments.filter((payment) => payment.status === "open");
  const intents = [invoice.payment_intent, ...openPayments.map((payment) => payment.payment?.payment_intent)]
    .filter((intent) => intent && typeof intent === "object")
    .sort((a, b) => Number(b.created || 0) - Number(a.created || 0));
  const error = intents.find((intent) => intent.last_payment_error)?.last_payment_error;
  const inFlight = openPayments.some((payment) => !payment.payment?.payment_intent?.status) ||
    intents.some((intent) => ["processing", "succeeded", "requires_capture"].includes(intent.status));
  const remaining = Number(invoice.amount_remaining ?? invoice.amount_due ?? 0);
  let status = invoice.status;
  if (["open", "uncollectible"].includes(status) && remaining > 0) {
    if (inFlight) status = "processing";
    else if (status === "uncollectible") status = "uncollectible";
    else if (intents.some((intent) => intent.status === "requires_action")) status = "action_required";
    else if (error || (invoice.attempted && invoice.attempt_count > 0 &&
      invoice.collection_method === "charge_automatically")) status = "failed";
    else if (invoice.due_date && invoice.due_date * 1000 <= Date.now()) status = "overdue";
    else if (terminalSubscription(subscription) && !invoice.next_payment_attempt) status = "outstanding";
  }
  const needsAttention = remaining > 0 && ["failed", "overdue", "uncollectible", "action_required", "outstanding"].includes(status);
  // Stripe can reuse the same PaymentIntent without incrementing attempt_count
  // during a manual retry. Its latest charge changes when it actually tries again.
  const attempts = [...new Set(intents.map((intent) => `${intent.id}:${stripeId(intent.latest_charge)}`))].sort();
  const attemptToken = createHash("sha256").update(JSON.stringify([invoice.attempt_count, attempts])).digest("hex").slice(0, 32);
  return {
    id: invoice.id,
    number: invoice.number,
    created: invoice.created,
    amount_due: invoice.amount_due,
    amount_remaining: remaining,
    amount_paid: invoice.amount_paid,
    total: invoice.total,
    currency: invoice.currency,
    status,
    attemptToken,
    needsAttention,
    payable: needsAttention && status !== "action_required" && !invoice.next_payment_attempt && invoice.currency === "eur",
    nextPaymentAttempt: invoice.next_payment_attempt || 0,
    failureReason: needsAttention ? error?.message || invoice.last_finalization_error?.message || "" : "",
    invoice_pdf: invoice.invoice_pdf,
    hosted_invoice_url: invoice.hosted_invoice_url,
    sourceSubscriptionId: invoiceSubscriptionId(invoice),
  };
}

const invoicePaymentsCache = cachedStripeRead(() => loadInvoicePayments({ status: "open" }));
const outstandingCache = cachedStripeRead(async () => {
  const [[open, uncollectible], payments] = await Promise.all([
    Promise.all(["open", "uncollectible"].map((status) => listAllStripeInvoices({ status }))),
    invoicePaymentsCache.get(),
  ]);
  return { invoices: [...open, ...uncollectible], payments };
});

function invalidateBillingReads() {
  subscriptionsCache.invalidate();
  outstandingCache.invalidate();
  invoicePaymentsCache.invalidate();
  broadcastToRestaurant(ADMIN_BILLING_CHANNEL, { type: "billing_attention_changed" });
}

async function listRestaurantInvoices({ restaurantId, owner, historyVisibleSince }) {
  const { byRestaurant } = await subscriptionsCache.get();
  const subscriptions = byRestaurant.get(String(restaurantId)) || [];
  if (!subscriptions.length) return [];
  const cutoff = owner ? restaurantBillingHistoryStart(subscriptions, historyVisibleSince) : 0;
  const byId = new Map(subscriptions.map((subscription) => [subscription.id, subscription]));
  const customers = [...new Set(subscriptions.map((sub) => stripeId(sub.customer)))].filter(Boolean);
  const payments = await invoicePaymentsCache.get();
  const results = await Promise.all(customers.map(async (customer) => {
    const invoices = [];
    for await (const invoice of stripe.invoices.list({ customer, limit: 100 })) {
      const subscription = byId.get(invoiceSubscriptionId(invoice));
      if (!subscription || !invoiceMatchesSubscription(invoice, subscription, String(restaurantId))) continue;
      if (owner) {
        const payer = subscription.metadata?.payerOwnerId;
        const snapshotPayer = invoice.parent?.subscription_details?.metadata?.payerOwnerId;
        if (snapshotPayer && snapshotPayer !== String(owner)) continue;
        if (payer && payer !== String(owner)) continue;
        if (cutoff && invoice.created < cutoff) continue;
        if (invoice.status === "draft") continue;
      }
      invoices.push(invoicePaymentState(invoice, payments.get(invoice.id), subscription));
    }
    return invoices;
  }));
  return [...new Map(results.flat().map((invoice) => [invoice.id, invoice])).values()]
    .sort((a, b) => b.created - a.created || b.id.localeCompare(a.id));
}

function restaurantBillingHistoryStart(subscriptions, historyVisibleSince) {
  const restaurantCutoff = Math.ceil(new Date(historyVisibleSince || 0).getTime() / 1000) || 0;
  return subscriptions.reduce((cutoff, subscription) => Math.max(cutoff, getSubscriptionVisibleHistoryStartAt(subscription)), restaurantCutoff);
}

module.exports = {
  billingError, stripeId, terminalSubscription, invoiceSubscriptionId, invoiceMatchesSubscription,
  invoicePaymentState, loadInvoicePayments, listRestaurantInvoices, invalidateBillingReads,
  subscriptionsCache, outstandingCache, restaurantBillingHistoryStart,
};
