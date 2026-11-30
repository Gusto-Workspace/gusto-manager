const { randomUUID } = require("node:crypto");
const express = require("express");
const stripe = require("stripe")(process.env.STRIPE_API_SECRET_KEY, { timeout: 20000 });
const { sendAccountEmail, hasAccountEmailEvent } = require("../services/shared/account-email.service");
const Operation = require("../models/billing-operation.model");
const {
  stripeId, terminalSubscription, subscriptionsCache, invalidateBillingReads,
  invoiceSubscriptionId, invoiceMatchesSubscription, invoicePaymentState, loadInvoicePayments,
} = require("../services/billing/stripe-restaurant-invoices.service");
const {
  withBillingLease, billingDashboardUrl, resolveSubscription, currentPaymentMethodId, applySepaUpdate,
} = require("../services/billing/stripe-billing-actions.service");

const router = express.Router();
const EVENT_RETENTION_MS = 35 * 86400000;
const ALERT_RETRY_DELAYS = [15000, 120000, 600000];
const alertEvents = new Set([
  "invoice.payment_failed", "invoice.payment_action_required", "invoice.marked_uncollectible",
  "invoice.overdue", "customer.subscription.deleted", "mandate.updated", "payment_method.detached",
]);
const refreshEvents = new Set([
  "customer.subscription.created", "customer.subscription.updated", "invoice.updated",
  "invoice.paid", "invoice.voided",
]);
const clean = (value) => String(value || "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);
const date = (seconds) => new Date(seconds * 1000).toLocaleString("fr-FR", { timeZone: "Europe/Paris" });

async function notify({ key, event, context, title, reason, invoice, paymentMethodId }) {
  const { restaurant, subscription } = context;
  if (!restaurant) return;
  const deliveryId = `notice:${key}`;
  await withBillingLease(deliveryId, {
    kind: paymentMethodId ? "billing_method_alert" : "billing_alert",
    restaurantId: restaurant._id, subscriptionId: subscription.id, invoiceId: invoice?.id, paymentMethodId,
    ...(!paymentMethodId && { expiresAt: new Date(Date.now() + EVENT_RETENTION_MS) }),
  }, async (delivery) => {
    if (paymentMethodId && !delivery.emailAttemptedAt) invalidateBillingReads();
    const email = process.env.BILLING_ALERT_EMAIL?.trim();
    if (!email || !process.env.BREVO_API_KEY) {
      console.warn("[billing-alert] Envoi désactivé", event.id);
      return;
    }
    const url = billingDashboardUrl(subscription.id, invoice?.id);
    const owner = await require("../models/owner.model").findById(restaurant.owner_id).select("firstname lastname").lean();
    const ownerName = subscription.metadata?.payerOwnerName || [owner?.firstname, owner?.lastname].filter(Boolean).join(" ");
    const amount = invoice?.amount_remaining > 0 ? new Intl.NumberFormat("fr-FR", {
      style: "currency", currency: invoice.currency,
    }).format(invoice.amount_remaining / 100) : "";
    const lines = [
      ["Restaurant", restaurant.name], ["Client", ownerName], ["Date", date(event.created)],
      ["Facture", invoice?.number], ["Montant restant dû", amount], ["Motif Stripe", reason],
      ["Prochaine tentative", invoice?.nextPaymentAttempt ? date(invoice.nextPaymentAttempt) : ""],
    ];
    const idempotencyKey = delivery.emailIdempotencyKey || randomUUID();
    const tag = `billing-${idempotencyKey}`;
    // Brevo's idempotency expires after 30 minutes. Check delivery logs
    // before any replay of a request whose outcome is still uncertain.
    if (delivery.emailAttemptedAt && Date.now() - delivery.emailAttemptedAt.getTime() >= 29 * 60000) {
      if (await hasAccountEmailEvent(tag)) return;
      await Operation.updateOne({ _id: deliveryId }, { $set: { emailErrorCode: "delivery_unconfirmed" } });
      throw Object.assign(new Error("Statut Brevo à vérifier avant la reprise."), { code: "delivery_unconfirmed" });
    }
    if (!delivery.emailAttemptedAt) {
      await Operation.updateOne({ _id: deliveryId }, {
        $set: { emailAttemptedAt: new Date(), emailIdempotencyKey: idempotencyKey },
      });
    }
    try {
      await sendAccountEmail({
        email,
        subject: `Gusto Manager – ${title}`,
        htmlContent: `<p>${clean(title)}</p><ul>${lines.filter(([, value]) => value).map(([label, value]) =>
          `<li><strong>${label}</strong> · ${clean(value)}</li>`).join("")}</ul><p><a href="${clean(url.href)}">Ouvrir la fiche dans Gusto Manager</a></p>`,
        headers: { idempotencyKey },
        tags: [tag],
      });
    } catch (error) {
      if (error.response?.body?.code === "duplicate_parameter") return;
      const status = Number(error.status || error.response?.status);
      const rawCode = error.response?.body?.code || error.code;
      const emailErrorCode = /^[a-zA-Z0-9_-]+$/.test(rawCode || "") ? rawCode : "brevo_error";
      await Operation.updateOne({ _id: deliveryId }, {
        $set: { emailErrorCode },
        ...(status >= 400 && status < 500 && status !== 408 && {
          $unset: { emailAttemptedAt: "" },
        }),
      });
      throw Object.assign(new Error("L’envoi de l’alerte Brevo a échoué."), { code: emailErrorCode });
    }
  });
}

async function handleAlert(event) {
  const object = event.data.object;
  if (event.type.startsWith("invoice.")) {
    const invoice = await stripe.invoices.retrieve(object.id);
    const subscriptionId = invoiceSubscriptionId(invoice);
    if (!subscriptionId || !["open", "uncollectible"].includes(invoice.status) ||
        (event.type.startsWith("invoice.payment_") && invoice.attempt_count !== object.attempt_count)) return;
    const context = await resolveSubscription(subscriptionId);
    if (!context.restaurant || !invoiceMatchesSubscription(invoice, context.subscription, context.restaurantId)) return;
    const payments = await loadInvoicePayments({ invoice: invoice.id });
    const state = invoicePaymentState(invoice, payments.get(invoice.id), context.subscription);
    if (state.status === "processing" || !state.amount_remaining ||
        (!state.needsAttention && event.type !== "invoice.payment_action_required")) return;
    await notify({
      key: `invoice:${invoice.id}:${state.attemptToken}`, event, context, invoice: state,
      title: event.type === "invoice.payment_action_required" ? "Validation du paiement requise"
        : state.status === "failed" ? "Échec du prélèvement" : "Facture à régulariser",
      reason: state.failureReason,
    });
    return;
  }
  if (event.type === "customer.subscription.deleted") {
    if (event.request?.idempotency_key?.startsWith("gusto-cancel-")) return;
    const context = await resolveSubscription(object.id);
    if (!terminalSubscription(context.subscription) ||
        (context.subscription.metadata?.gustoScheduledCancellation === "true" &&
          context.subscription.cancellation_details?.reason === "cancellation_requested")) return;
    const details = context.subscription.cancellation_details;
    await notify({
      key: `canceled:${object.id}`, event, context, title: "Abonnement annulé",
      reason: [details?.reason, details?.feedback, details?.comment].filter(Boolean).join(" · "),
      invoice: context.subscription.latest_invoice?.amount_remaining > 0
        ? invoicePaymentState(context.subscription.latest_invoice) : null,
    });
    return;
  }
  const detached = event.type === "payment_method.detached";
  const mandate = detached ? null : await stripe.mandates.retrieve(object.id);
  if (!detached && mandate?.status !== "inactive") return;
  const methodId = detached ? object.id : stripeId(mandate.payment_method);
  if (!methodId) return;
  const method = await stripe.paymentMethods.retrieve(methodId);
  if (detached && stripeId(method.customer)) return;
  const customerId = stripeId(method.customer) || stripeId(event.data.previous_attributes?.customer);
  const { byId } = await subscriptionsCache.get();
  for (const { subscription, restaurantId } of byId.values()) {
    if (!restaurantId || terminalSubscription(subscription)) continue;
    if (customerId && stripeId(subscription.customer) !== customerId) continue;
    if (!stripeId(subscription.default_payment_method) && !customerId) continue;
    if (await currentPaymentMethodId(subscription) !== methodId) continue;
    const context = await resolveSubscription(subscription.id);
    const invoice = context.subscription.latest_invoice;
    await notify({
      key: `method:${subscription.id}:${methodId}`, event, context, paymentMethodId: methodId,
      title: detached ? "Moyen de paiement détaché" : "Mandat SEPA inactif",
      invoice: invoice?.id ? invoicePaymentState(invoice) : null,
      reason: detached ? "" : "Statut Stripe du mandat : inactive",
    });
  }
}

function deliverBillingAlert(event, attempt = 0) {
  return withBillingLease(`event:${event.id}`, { kind: event.type }, () => handleAlert(event)).catch((error) => {
    if (error.statusCode === 409) return; // Another delivery owns the lease.
    console.error("[billing-alert]", event.type, event.id, error.code || error.name);
    const delay = ALERT_RETRY_DELAYS[attempt];
    if (delay && error.code !== "delivery_unconfirmed") {
      setTimeout(() => void deliverBillingAlert(event, attempt + 1), delay).unref();
    }
  });
}

async function resumeBillingAlerts() {
  const cutoff = new Date(Date.now() - 29 * 86400000);
  const pending = await Operation.find({ kind: { $in: [...alertEvents] }, completedAt: null, createdAt: { $gte: cutoff } })
    .sort({ createdAt: 1 }).limit(100).select("_id leaseUntil").lean();
  for (const { _id, leaseUntil } of pending) {
    try {
      const event = await stripe.events.retrieve(_id.slice("event:".length));
      if (!alertEvents.has(event.type)) continue;
      const remainingLease = leaseUntil ? leaseUntil.getTime() - Date.now() : 0;
      if (remainingLease > 0) {
        setTimeout(() => void deliverBillingAlert(event), remainingLease + 1000).unref();
      } else {
        await deliverBillingAlert(event);
      }
    } catch (error) {
      console.error("[billing-alert-resume]", _id, error.code || error.name);
    }
  }
}

router.post("/stripe/billing-webhook", express.raw({ type: "application/json", limit: "1mb" }), async (req, res) => {
  const secret = process.env.STRIPE_BILLING_WEBHOOK_SECRET;
  if (!secret) return res.sendStatus(503);
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, req.headers["stripe-signature"], secret);
    const live = /^(sk|rk)_live_/.test(process.env.STRIPE_API_SECRET_KEY || "");
    if (event.livemode !== live || event.account) return res.sendStatus(400);
  } catch {
    return res.sendStatus(400);
  }
  const sepaComplete = event.type === "setup_intent.succeeded" &&
    event.data.object.metadata?.gustoBillingFlow === "sepa_inline";
  try {
    if (alertEvents.has(event.type)) {
      // Persist before acknowledging. Brevo never runs on the Stripe response path.
      const receipt = await Operation.findOneAndUpdate({ _id: `event:${event.id}` }, { $setOnInsert: {
        kind: event.type, expiresAt: new Date(Date.now() + EVENT_RETENTION_MS),
      } }, { upsert: true, new: true });
      res.sendStatus(200);
      if (!receipt.completedAt) {
        if (event.type !== "mandate.updated" && event.type !== "payment_method.detached") invalidateBillingReads();
        void deliverBillingAlert(event);
      }
      return;
    }
    if (!sepaComplete) {
      if (refreshEvents.has(event.type) &&
          (!event.type.startsWith("invoice.") || invoiceSubscriptionId(event.data.object))) invalidateBillingReads();
      if (event.type === "payment_intent.processing") {
        const { data } = await stripe.invoicePayments.list({
          payment: { type: "payment_intent", payment_intent: event.data.object.id },
          limit: 1, expand: ["data.invoice"],
        });
        if (data.some((payment) => invoiceSubscriptionId(payment.invoice))) invalidateBillingReads();
      }
      return res.sendStatus(200);
    }
    const setup = event.data.object;
    await withBillingLease(`event:${event.id}`, { kind: event.type },
      () => applySepaUpdate(setup.id, setup.metadata.subscriptionId), { retentionMs: EVENT_RETENTION_MS });
    return res.sendStatus(200);
  } catch (error) {
    console.error("[billing-webhook]", event.type, event.id, error.code || error.statusCode || error.name);
    return res.sendStatus(503);
  }
});

module.exports = router;
module.exports.resumeBillingAlerts = resumeBillingAlerts;
