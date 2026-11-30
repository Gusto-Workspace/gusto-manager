const { randomUUID } = require("node:crypto");
const { setTimeout: wait } = require("node:timers/promises");
const { isObjectIdOrHexString } = require("mongoose");
const stripe = require("stripe")(process.env.STRIPE_API_SECRET_KEY, { timeout: 20000 });
const Restaurant = require("../../models/restaurant.model");
const Operation = require("../../models/billing-operation.model");
const { customerIsDedicatedToRestaurant, invoiceBelongsToCurrentPayerHistory } = require("./stripe-billing.service");
const {
  billingError, stripeId, terminalSubscription, subscriptionsCache, invoiceSubscriptionId,
  invoiceMatchesSubscription, loadInvoicePayments, invoicePaymentState, invalidateBillingReads, restaurantBillingHistoryStart,
} = require("./stripe-restaurant-invoices.service");

const DAY_MS = 86400000;
const SEPA_LOCK_OPTIONS = { once: false, retentionMs: DAY_MS };

async function withBillingLease(id, metadata, work, { once = true, retentionMs } = {}) {
  const lease = randomUUID();
  const now = new Date();
  let acquired;
  try {
    acquired = await Operation.findOneAndUpdate({
      _id: id,
      ...(once && { completedAt: null }),
      $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }],
    }, {
      $setOnInsert: metadata,
      $set: {
        lease, leaseUntil: new Date(now.getTime() + 300000),
        ...(retentionMs && { expiresAt: new Date(now.getTime() + retentionMs) }),
      },
    }, { upsert: true, new: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
    if (once && await Operation.exists({ _id: id, completedAt: { $ne: null } })) return { duplicate: true };
    throw billingError(409, "Cette opération est déjà en cours.");
  }
  try {
    const result = await work(acquired);
    await Operation.updateOne({ _id: id, lease }, {
      $set: { completedAt: new Date() }, $unset: { lease: "", leaseUntil: "" },
    });
    return result;
  } catch (error) {
    await Operation.updateOne({ _id: id, lease }, { $unset: { lease: "", leaseUntil: "" } });
    throw error;
  }
}

function billingDashboardUrl(subscriptionId, invoiceId) {
  const app = URL.parse(process.env.APP_URL || "");
  if (!app || !["https:", "http:"].includes(app.protocol)) {
    throw billingError(503, "Adresse du Dashboard Gusto indisponible.");
  }
  const url = new URL("/dashboard/admin/subscriptions", app);
  url.searchParams.set("subscription", subscriptionId);
  if (invoiceId) url.searchParams.set("invoice", invoiceId);
  return url;
}

async function resolveSubscription(subscriptionId) {
  if (!/^sub_[a-zA-Z0-9_]+$/.test(subscriptionId)) throw billingError(404, "Abonnement introuvable.");
  const subscription = await stripe.subscriptions.retrieve(subscriptionId, { expand: ["latest_invoice"] });
  const restaurantId = subscription.metadata?.restaurantId ||
    (await subscriptionsCache.get()).byId.get(subscriptionId)?.restaurantId;
  const restaurant = isObjectIdOrHexString(restaurantId)
    ? await Restaurant.findById(restaurantId).select("name owner_id stripeCustomerId +billingHistoryVisibleSince").lean() : null;
  return { subscription, restaurantId, restaurant };
}

function canReplaceSepa({ subscription, restaurant }) {
  if (!restaurant || terminalSubscription(subscription) || subscription.collection_method !== "charge_automatically") {
    return false;
  }
  const payer = subscription.metadata?.payerOwnerId;
  const ownerId = String(restaurant.owner_id?._id || restaurant.owner_id || "");
  return subscription.metadata?.payerChangeRequired !== "true" &&
    (!(payer || restaurant.billingHistoryVisibleSince) || payer === ownerId);
}

function assertCanReplaceSepa(context) {
  if (canReplaceSepa(context)) return;
  const { subscription, restaurant } = context;
  if (restaurant && !terminalSubscription(subscription) && subscription.collection_method === "charge_automatically") {
    throw billingError(409, "Effectuez d’abord le changement de payeur de l’abonnement.");
  }
  throw billingError(409, "Le changement de RIB est indisponible pour cet abonnement.");
}

async function currentPaymentMethodId(subscription) {
  const defaultId = stripeId(subscription.default_payment_method);
  if (defaultId || subscription.default_source) return defaultId;
  const customer = await stripe.customers.retrieve(stripeId(subscription.customer));
  return stripeId(customer.invoice_settings?.default_payment_method);
}

async function describePaymentMethod(paymentMethod, customerId) {
  if (!paymentMethod || !customerId) return null;
  const method = typeof paymentMethod === "string" ? await stripe.paymentMethods.retrieve(paymentMethod) : paymentMethod;
  if (stripeId(method.customer) !== customerId) return null;
  let mandate;
  if (method.type === "sepa_debit") {
    for await (const setup of stripe.setupIntents.list({
      customer: customerId, payment_method: method.id, limit: 20,
    })) {
      if (setup.status !== "succeeded" || !setup.mandate) continue;
      mandate = await stripe.mandates.retrieve(stripeId(setup.mandate));
      break;
    }
    if (!mandate) {
      for await (const charge of stripe.charges.list({ customer: customerId, limit: 50 })) {
        if (stripeId(charge.payment_method) !== method.id) continue;
        const id = stripeId(charge.payment_method_details?.sepa_debit?.mandate);
        if (!id) continue;
        mandate = await stripe.mandates.retrieve(id);
        break;
      }
    }
  }
  return {
    id: method.id, type: method.type, created: method.created, last4: method.sepa_debit?.last4 || method.card?.last4,
    holder: method.billing_details?.name, mandateStatus: mandate?.status || "",
    mandateId: mandate?.type === "multi_use" && stripeId(mandate.payment_method) === method.id ? mandate.id : "",
  };
}

function isActiveSepaMethod(method) {
  return method?.type === "sepa_debit" && method.mandateStatus === "active" && Boolean(method.mandateId);
}

async function subscriptionPaymentMethods({ subscription, restaurant, restaurantId }) {
  const customerId = stripeId(subscription.customer);
  const [customer, { byId }] = await Promise.all([
    stripe.customers.retrieve(customerId), subscriptionsCache.get(),
  ]);
  const dedicated = customerIsDedicatedToRestaurant(customer, restaurantId) &&
    ![...byId.values()].some((entry) => stripeId(entry.subscription.customer) === customerId &&
      entry.restaurantId !== restaurantId) &&
    !await Restaurant.exists({ stripeCustomerId: customerId, _id: { $ne: restaurantId } });
  const defaultId = stripeId(subscription.default_payment_method);
  const history = [...byId.values()].filter((entry) => entry.restaurantId === restaurantId &&
    stripeId(entry.subscription.customer) === customerId &&
    entry.subscription.metadata?.payerOwnerId === String(restaurant.owner_id) &&
    entry.subscription.metadata?.payerChangeRequired !== "true");
  const associatedIds = new Set([defaultId, ...history.map((entry) => stripeId(entry.subscription.default_payment_method))]);
  if (!dedicated) {
    // On shared Stripe customers, only reuse methods explicitly associated
    // with this restaurant and payer.
    const methods = await Promise.all([...associatedIds].filter(Boolean)
      .map((id) => describePaymentMethod(id, customerId)));
    return methods.filter(Boolean);
  }
  const cutoff = restaurant.billingHistoryVisibleSince
    ? Math.floor(new Date(restaurant.billingHistoryVisibleSince).getTime() / 1000) : 0;
  const methods = [];
  for await (const method of stripe.paymentMethods.list({ customer: customerId, limit: 100 })) {
    if (method.id !== defaultId && (Number(method.created || 0) < cutoff ||
        !invoiceBelongsToCurrentPayerHistory({ subscription, invoice: method }))) continue;
    methods.push(method);
  }
  return (await Promise.all(methods.map((method) => describePaymentMethod(method, customerId)))).filter(Boolean);
}

async function getSubscriptionPaymentOptions(subscriptionId) {
  const context = await resolveSubscription(subscriptionId);
  assertCanReplaceSepa(context);
  const [methods, currentId] = await Promise.all([
    subscriptionPaymentMethods(context), currentPaymentMethodId(context.subscription),
  ]);
  return {
    currentId,
    methods: methods.map((method) => {
      const { mandateId, ...details } = method;
      return { ...details, selectable: isActiveSepaMethod(method) };
    }),
  };
}

async function selectSubscriptionPaymentMethod(subscriptionId, { paymentMethodId, currentId, actorId }) {
  return withBillingLease(`sepa-lock:${subscriptionId}`, { kind: "sepa_lock", subscriptionId }, async () => {
    const context = await resolveSubscription(subscriptionId);
    assertCanReplaceSepa(context);
    const previousPaymentMethodId = await currentPaymentMethodId(context.subscription);
    if (previousPaymentMethodId !== currentId) {
      throw billingError(409, "Le moyen de paiement a changé. Rouvrez la liste pour sélectionner un mandat.");
    }
    const methods = await subscriptionPaymentMethods(context);
    const method = methods.find((item) => item.id === paymentMethodId);
    if (!isActiveSepaMethod(method)) throw billingError(409, "Ce moyen de paiement ne dispose pas d’un mandat SEPA utilisable pour cet abonnement.");
    if (method.id === previousPaymentMethodId) return;

    const operationId = `sepa-selection:${randomUUID()}`;
    await Operation.create({
      _id: operationId, kind: "sepa_selection", subscriptionId, restaurantId: context.restaurantId,
      previousPaymentMethodId, paymentMethodId: method.id, actorId,
    });
    await stripe.subscriptions.update(subscriptionId, {
      default_payment_method: method.id,
      proration_behavior: "none",
    }, { idempotencyKey: operationId });
    invalidateBillingReads();
    await Operation.updateOne({ _id: operationId }, { $set: { completedAt: new Date() } });
  }, SEPA_LOCK_OPTIONS);
}

async function createInlineSepaSetup(subscriptionId, actorId) {
  return withBillingLease(`sepa-lock:${subscriptionId}`, { kind: "sepa_lock", subscriptionId }, async () => {
    const context = await resolveSubscription(subscriptionId);
    assertCanReplaceSepa(context);
    const { subscription, restaurant, restaurantId } = context;
    const previousPaymentMethodId = await currentPaymentMethodId(subscription);
    const setup = await stripe.setupIntents.create({
      customer: stripeId(subscription.customer),
      usage: "off_session",
      allowed_payment_method_types: ["sepa_debit"],
      metadata: { gustoBillingFlow: "sepa_inline", subscriptionId },
    });
    await Operation.create({
      _id: `setup:${setup.id}`, kind: "sepa_inline", restaurantId,
      subscriptionId, actorId, payerOwnerId: String(restaurant.owner_id), previousPaymentMethodId,
      expiresAt: new Date(Date.now() + 35 * DAY_MS),
    });
    return { clientSecret: setup.client_secret, setupIntentId: setup.id };
  }, SEPA_LOCK_OPTIONS);
}

async function applySepaUpdate(setupIntentId, subscriptionId) {
  if (typeof setupIntentId !== "string" || !/^seti_[a-zA-Z0-9_]+$/.test(setupIntentId)) return false;
  const record = await Operation.findById(`setup:${setupIntentId}`).lean();
  if (!record || record.kind !== "sepa_inline" || record.subscriptionId !== subscriptionId) return false;
  async function confirm() {
    const [latest, setup, context] = await Promise.all([
      Operation.findOne({ subscriptionId, kind: { $in: ["sepa_inline", "sepa_selection"] } })
        .sort({ createdAt: -1, _id: -1 }).lean(),
      stripe.setupIntents.retrieve(setupIntentId, { expand: ["mandate", "payment_method"] }),
      resolveSubscription(subscriptionId),
    ]);
    const { subscription, restaurant, restaurantId } = context;
    const method = setup?.payment_method;
    const mandate = setup?.mandate;
    if (latest?._id !== record._id || setup?.status !== "succeeded" || method?.type !== "sepa_debit" ||
        mandate?.status !== "active" || mandate.type !== "multi_use" ||
        mandate.customer_acceptance?.type !== "online" || !mandate.customer_acceptance.accepted_at ||
        mandate.customer_acceptance.accepted_at * 1000 >= record.createdAt.getTime() + 3600000 ||
        stripeId(mandate.payment_method) !== method.id || stripeId(subscription.customer) !== stripeId(setup.customer) ||
        stripeId(method.customer) !== stripeId(setup.customer) ||
        restaurantId !== String(record.restaurantId) || String(restaurant?.owner_id) !== record.payerOwnerId) return false;

    if (subscription.metadata?.gustoSepaSetupId !== setup.id) {
      try { assertCanReplaceSepa(context); } catch (error) { if (error.statusCode === 409) return false; throw error; }
      if (await currentPaymentMethodId(subscription) !== record.previousPaymentMethodId) return false;
      await stripe.subscriptions.update(subscriptionId, {
        default_payment_method: method.id,
        proration_behavior: "none",
        metadata: { gustoSepaSetupId: setup.id },
      }, { idempotencyKey: `gusto-sepa-${setup.id}` });
    }
    await Operation.updateOne({ _id: record._id }, {
      $set: { completedAt: new Date(), paymentMethodId: method.id }, $unset: { expiresAt: "" },
    });
    invalidateBillingReads();
    return true;
  }

  const lockId = `sepa-lock:${subscriptionId}`;
  const metadata = { kind: "sepa_lock", subscriptionId };
  // The admin confirmation and Stripe callback can arrive together.
  for (const delay of [250, 500, 1000, 2000]) {
    try {
      return await withBillingLease(lockId, metadata, confirm, SEPA_LOCK_OPTIONS);
    } catch (error) {
      if (error.statusCode !== 409) throw error;
      await wait(delay);
    }
  }
  return withBillingLease(lockId, metadata, confirm, SEPA_LOCK_OPTIONS);
}

async function invoiceContext(restaurantId, invoiceId) {
  if (!isObjectIdOrHexString(restaurantId) || !/^in_[a-zA-Z0-9_]+$/.test(invoiceId)) {
    throw billingError(404, "Facture introuvable pour ce restaurant.");
  }
  const invoice = await stripe.invoices.retrieve(invoiceId);
  const subId = invoiceSubscriptionId(invoice);
  if (!subId) throw billingError(404, "Facture introuvable pour ce restaurant.");
  const context = await resolveSubscription(subId);
  if (!context.restaurant || context.restaurantId !== restaurantId ||
      !invoiceMatchesSubscription(invoice, context.subscription, restaurantId)) {
    throw billingError(404, "Facture introuvable pour ce restaurant.");
  }
  const payments = await loadInvoicePayments({ invoice: invoiceId });
  return { ...context, invoice, state: invoicePaymentState(invoice, payments.get(invoiceId), context.subscription) };
}

function assertInvoicePayable({ invoice, state }) {
  if (state.status === "processing") throw billingError(409, "Un paiement est déjà en cours de traitement.");
  if (state.nextPaymentAttempt) throw billingError(409, "Une nouvelle tentative automatique est déjà programmée par Stripe.");
  if (!state.payable || !["open", "uncollectible"].includes(invoice.status) || invoice.currency !== "eur") {
    throw billingError(409, "Cette facture ne peut plus être prélevée via SEPA.");
  }
}

async function invoicePaymentMethods({ restaurantId, restaurant, invoice, subscription }) {
  const customer = stripeId(invoice.customer);
  const [{ byRestaurant, byId }, stripeCustomer] = await Promise.all([
    subscriptionsCache.get(), stripe.customers.retrieve(customer),
  ]);
  const subscriptions = byRestaurant.get(restaurantId) || [];
  const cutoff = restaurantBillingHistoryStart(subscriptions, restaurant.billingHistoryVisibleSince);
  const payer = String(restaurant.owner_id || "");
  const invoicePayer = invoice.parent?.subscription_details?.metadata?.payerOwnerId || subscription.metadata?.payerOwnerId;
  if (!payer || (invoicePayer && invoicePayer !== payer) || (cutoff && invoice.created < cutoff) ||
      subscription.metadata?.payerChangeRequired === "true") return [];
  const candidates = subscriptions.filter((item) =>
    item.id !== subscription.id && !terminalSubscription(item) &&
    stripeId(item.customer) === customer && item.metadata?.payerChangeRequired !== "true" &&
    ((!cutoff && !item.metadata?.payerOwnerId) || item.metadata?.payerOwnerId === payer));
  const customerDefault = customerIsDedicatedToRestaurant(stripeCustomer, restaurantId) &&
    ![...byId.values()].some((entry) => stripeId(entry.subscription.customer) === customer && entry.restaurantId !== restaurantId) &&
    !await Restaurant.exists({ stripeCustomerId: customer, _id: { $ne: restaurantId } })
    ? stripeId(stripeCustomer.invoice_settings?.default_payment_method) : "";
  const methodIds = [...new Set([
    stripeId(invoice.default_payment_method),
    ...candidates.map((item) => stripeId(item.default_payment_method)),
    stripeId(subscription.default_payment_method),
    customerDefault,
  ])].filter(Boolean);
  const methods = await Promise.all(methodIds.map((id) => describePaymentMethod(id, customer)));
  return methods.filter((method) => isActiveSepaMethod(method) && (!cutoff || method.created >= cutoff));
}

async function getInvoicePaymentOptions(restaurantId, invoiceId) {
  const context = await invoiceContext(restaurantId, invoiceId);
  assertInvoicePayable(context);
  const methods = await invoicePaymentMethods(context);
  return { invoice: context.state, methods: methods.map(({ mandateId, ...method }) => method) };
}

async function retryInvoice({ restaurantId, invoiceId, paymentMethodId, amountRemaining, attemptToken, actorId }) {
  const context = await invoiceContext(restaurantId, invoiceId);
  assertInvoicePayable(context);
  if (context.state.attemptToken !== attemptToken) throw billingError(409, "La tentative a changé. Vérifiez de nouveau la facture.");
  const operationId = `pay:${invoiceId}:${attemptToken}`;
  const result = await withBillingLease(operationId, {
    kind: "invoice_payment", restaurantId, invoiceId, actorId, subscriptionId: context.subscription.id,
    expiresAt: new Date(Date.now() + DAY_MS),
  }, async (operation) => {
    if (operation.stripeSubmittedAt && (operation.paymentMethodId !== paymentMethodId ||
        Date.now() - operation.stripeSubmittedAt.getTime() >= 23 * 3600000)) {
      throw billingError(409, "Une relance a déjà été transmise. Vérifiez son résultat dans Stripe avant toute nouvelle tentative.");
    }
    const methods = await invoicePaymentMethods(context);
    const method = methods.find((item) => item.id === paymentMethodId);
    if (!method) throw billingError(409, "Ce mandat SEPA ne permet pas de prélever cette facture.");
    const fresh = await invoiceContext(restaurantId, invoiceId);
    assertInvoicePayable(fresh);
    if (fresh.state.attemptToken !== attemptToken ||
        String(fresh.restaurant.owner_id) !== String(context.restaurant.owner_id) ||
        !Number.isSafeInteger(amountRemaining) || fresh.state.amount_remaining !== amountRemaining) {
      throw billingError(409, "Le solde ou la tentative a changé. Vérifiez de nouveau la facture.");
    }
    const submitted = await Operation.updateOne({
      _id: operationId, lease: operation.lease, leaseUntil: { $gt: new Date() },
    }, {
      $set: { stripeSubmittedAt: operation.stripeSubmittedAt || new Date(), paymentMethodId: method.id },
      $unset: { expiresAt: "" },
    });
    if (!submitted.matchedCount) {
      throw billingError(409, "La relance n’est plus réservée. Vérifiez de nouveau la facture.");
    }
    try {
      const paid = await stripe.invoices.pay(invoiceId, {
        payment_method: method.id, mandate: method.mandateId, off_session: true,
      }, { idempotencyKey: `gusto-invoice-${invoiceId}-${attemptToken}` });
      const payments = await loadInvoicePayments({ invoice: invoiceId });
      return { invoice: invoicePaymentState(paid, payments.get(invoiceId), fresh.subscription) };
    } finally {
      invalidateBillingReads();
    }
  });
  if (result.duplicate) throw billingError(409, "Une relance a déjà été effectuée pour cette tentative.");
  return result;
}

module.exports = {
  withBillingLease, billingDashboardUrl, resolveSubscription, currentPaymentMethodId, describePaymentMethod,
  canReplaceSepa, createInlineSepaSetup, applySepaUpdate,
  getSubscriptionPaymentOptions, selectSubscriptionPaymentMethod, getInvoicePaymentOptions, retryInvoice,
};
