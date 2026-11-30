const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const { EventEmitter } = require("node:events");
const jwt = require("jsonwebtoken");

process.env.STRIPE_API_SECRET_KEY = "sk_test_billing_fixture";
process.env.STRIPE_BILLING_WEBHOOK_SECRET = "whsec_billing_fixture";
process.env.BILLING_ALERT_EMAIL = "admin@example.invalid";
process.env.BREVO_API_KEY = "fixture";
process.env.APP_URL = "https://gusto.example.invalid";
process.env.JWT_SECRET = "fixture";
process.env.STRIPE_CALLSENSE_FIXED_PRICE_ID = "price_fixture_callsense_fixed";
process.env.STRIPE_CALLSENSE_METERED_PRICE_ID = "price_fixture_callsense_metered";
process.env.STRIPE_CALLSENSE_METER_ID = "mtr_fixture_callsense";

const stripePath = require.resolve("stripe");
const { webhooks } = require("stripe")(process.env.STRIPE_API_SECRET_KEY);
const restaurantId = "507f1f77bcf86cd799439011";
const otherRestaurantId = "507f1f77bcf86cd799439012";
const ownerId = "507f1f77bcf86cd799439013";
const previousOwnerId = "507f1f77bcf86cd799439014";
const actorId = "507f1f77bcf86cd799439015";
const now = Math.floor(Date.now() / 1000);
const restaurants = [
  { _id: restaurantId, name: "Établissement du Marché", stripeCustomerId: "cus_fixture" },
  { _id: otherRestaurantId, name: "Établissement des Arts", stripeCustomerId: "cus_other" },
];
const payer = { _id: ownerId, firstname: "Élodie", lastname: "Martin", email: "owner@example.invalid", toString: () => ownerId };
const records = new Map();
const notices = [];
const emailAttempts = [];
let subscriptions, invoices, intents, methods, setups, subscriptionWrites, payCalls, allowPay;
let emailFailure, emailEventFound;

function query(value) {
  return {
    select() { return this; },
    populate() { return this; },
    sort() { return this; },
    lean: async () => value,
    then: (resolve) => Promise.resolve(value).then(resolve),
  };
}

function pages(items) {
  return Object.assign(Promise.resolve({ data: items, has_more: false }), {
    async *[Symbol.asyncIterator]() { yield* items; },
    autoPagingToArray: async () => items,
  });
}

const stripe = {
  webhooks,
  products: { retrieve: async () => ({ id: "prod_plan", name: "Abonnement Gusto", metadata: { kind: "plan" } }) },
  customers: { retrieve: async (id) => ({ id, metadata: { restaurant_id: restaurants.find((r) => r.stripeCustomerId === id)?._id } }) },
  subscriptions: {
    list: ({ status, customer }) => pages(subscriptions.filter((sub) =>
      (!customer || sub.customer === customer) && (status === "all" || sub.status !== "canceled"))),
    retrieve: async (id) => structuredClone(subscriptions.find((sub) => sub.id === id)),
    update: async (id, patch) => {
      subscriptionWrites.push({ id, patch });
      const target = subscriptions.find((sub) => sub.id === id);
      Object.assign(target, { ...patch, metadata: { ...target.metadata, ...patch.metadata } });
      return target;
    },
    cancel: async (id) => {
      const target = subscriptions.find((sub) => sub.id === id);
      Object.assign(target, { status: "canceled", ended_at: now, cancel_at_period_end: false });
      return target;
    },
  },
  invoices: {
    list: ({ status, customer, subscription }) => pages(invoices.filter((item) =>
      (!status || item.status === status) && (!customer || item.customer === customer) &&
      (!subscription || item.parent.subscription_details.subscription === subscription))),
    retrieve: async (id) => structuredClone(invoices.find((item) => item.id === id)),
    pay: async (id, params, options) => {
      payCalls.push({ id, params, options });
      await allowPay;
      intents[id] = { ...intents[id], latest_charge: `py_retry_${payCalls.length}`, status: "processing", created: now };
      return invoices.find((item) => item.id === id);
    },
  },
  invoicePayments: {
    list: ({ invoice }) => pages(Object.entries(intents).filter(([id]) => !invoice || id === invoice)
      .map(([id, intent]) => ({ invoice: id, status: "open", payment: { payment_intent: intent } }))),
  },
  paymentMethods: {
    retrieve: async (id) => methods[id],
    list: ({ customer }) => pages(Object.values(methods).filter((method) => method.customer === customer)),
  },
  setupIntents: {
    list: ({ payment_method }) => pages([{ status: "succeeded", mandate: `mandate_${payment_method}` }]),
    create: async (params) => {
      assert.equal(params.customer, "cus_fixture");
      assert.equal(params.usage, "off_session");
      assert.equal(params.payment_method_configuration, undefined);
      assert.deepEqual(params.allowed_payment_method_types, ["sepa_debit"]);
      assert.equal(params.automatic_payment_methods, undefined);
      const id = `seti_inline_${setups.size}`;
      const setup = { id, customer: params.customer, metadata: params.metadata,
        client_secret: `${id}_secret_fixture`, status: "requires_payment_method" };
      setups.set(id, setup);
      return setup;
    },
    retrieve: async (id) => setups.get(id),
  },
  mandates: {
    retrieve: async (id) => ({
      id, status: id.endsWith("pm_old") ? "inactive" : "active", type: "multi_use", payment_method: id.slice(8),
      customer_acceptance: { type: "online", accepted_at: now },
    }),
  },
};
require.cache[stripePath].exports = () => stripe;

const Restaurant = require("../../models/restaurant.model");
const Operation = require("../../models/billing-operation.model");
const Owner = require("../../models/owner.model");
const Admin = require("../../models/admin.model");
const email = require("../../services/shared/account-email.service");
const { signAccountToken } = require("../../services/shared/account-session.service");
const adminAuth = require("../../middleware/authenticate-admin");
const { mountAdminBillingSseRoute } = require("../../services/shared/sse-bus.service");
const { listRestaurantInvoices, invalidateBillingReads, invoicePaymentState, subscriptionsCache } =
  require("../../services/billing/stripe-restaurant-invoices.service");
const { createInlineSepaSetup, applySepaUpdate, getSubscriptionPaymentOptions,
  selectSubscriptionPaymentMethod, getInvoicePaymentOptions, retryInvoice } =
  require("../../services/billing/stripe-billing-actions.service");

email.sendAccountEmail = async (message) => {
  emailAttempts.push(message);
  if (emailFailure) throw emailFailure;
  notices.push(message);
};
email.hasAccountEmailEvent = async () => emailEventFound;
const webhook = require("../../routes/stripe-billing-webhook.routes");
const adminRoutes = require("../../routes/admin/subscriptions.routes");
const ownerRoutes = require("../../routes/restaurants.routes");

Restaurant.find = (filter) => query(restaurants.filter((item) =>
  !filter._id?.$in || filter._id.$in.includes(item._id)).map((item) => ({ ...item, owner_id: payer })));
Restaurant.findById = (id) => query(restaurants.find((item) => item._id === id) &&
  { ...restaurants.find((item) => item._id === id), owner_id: payer });
Restaurant.findOne = (filter) => query(restaurants.find((item) => item._id === filter._id && filter.owner_id === ownerId));
Restaurant.exists = async (filter) => restaurants.some((item) =>
  typeof filter._id === "string" ? filter._id === item._id && (!filter.owner_id || filter.owner_id === ownerId)
    : filter.stripeCustomerId === item.stripeCustomerId && item._id !== filter._id?.$ne);
Owner.findById = () => query(payer);
Admin.findById = (id) => query(id === actorId ? { _id: id, role: "super-admin", status: "ACTIVE" } : null);

Operation.findOneAndUpdate = async (filter, update) => {
  const record = records.get(filter._id);
  if (filter.$or && record && (record.leaseUntil > new Date() || (filter.completedAt === null && record.completedAt))) {
    throw Object.assign(new Error("duplicate"), { code: 11000 });
  }
  const next = { ...(record || update.$setOnInsert), ...update.$set, _id: filter._id };
  records.set(filter._id, next);
  return next;
};
Operation.updateOne = async (filter, update) => {
  const record = records.get(filter._id);
  if (!record || (filter.lease && record.lease !== filter.lease)) return { matchedCount: 0 };
  Object.assign(record, update.$set);
  Object.keys(update.$unset || {}).forEach((key) => delete record[key]);
  return { matchedCount: 1 };
};
Operation.exists = async ({ _id }) => Boolean(records.get(_id)?.completedAt);
Operation.create = async (item) => { records.set(item._id, { createdAt: new Date(), ...item }); };
Operation.findById = (id) => query(records.get(id));
Operation.findOne = ({ subscriptionId, kind }) => query(
  [...records.values()].findLast((item) => item.subscriptionId === subscriptionId &&
    (kind?.$in ? kind.$in.includes(item.kind) : item.kind === kind)));
Operation.find = ({ kind }) => query([...records.values()].filter((item) => item.kind === kind));

function subscription(id, status, rid, customer, paymentMethod) {
  return {
    id, status, customer, created: now - 3000, default_payment_method: paymentMethod,
    metadata: { restaurantId: rid, payerOwnerId: ownerId }, collection_method: "charge_automatically",
    items: { data: [{ id: "si_plan", price: { id: "price_plan", product: "prod_plan", currency: "eur",
      unit_amount: 16400, recurring: { interval: "month" } }, current_period_end: now + 86400 }] },
  };
}

function invoice(id, status, sub, created = now - 1000) {
  return {
    id, status, created, number: `GUSTO-${id}`, customer: sub.customer, currency: "eur", total: 16400,
    attempted: true, attempt_count: 1, amount_remaining: status === "paid" ? 0 : 16400,
    amount_due: 16400, invoice_pdf: "https://invoice.example.invalid/pdf", collection_method: "charge_automatically",
    parent: { subscription_details: { subscription: sub.id, metadata: { ...sub.metadata } } },
  };
}

beforeEach(() => {
  records.clear();
  notices.length = 0;
  emailAttempts.length = 0;
  emailFailure = null;
  emailEventFound = false;
  const old = subscription("sub_old", "canceled", restaurantId, "cus_fixture", "pm_old");
  old.ended_at = now - 100;
  old.cancellation_details = { reason: "payment_failed" };
  const active = subscription("sub_active", "active", restaurantId, "cus_fixture", "pm_new");
  const legacy = subscription("sub_legacy", "canceled", restaurantId, "cus_legacy", "pm_old");
  const other = subscription("sub_other", "active", otherRestaurantId, "cus_fixture", "pm_other");
  subscriptions = [old, active, legacy, other];
  invoices = [
    invoice("in_old", "open", old), invoice("in_processing", "open", active, now - 50),
    invoice("in_paid", "paid", legacy, now - 2800), invoice("in_other", "paid", other),
  ];
  active.latest_invoice = invoices[1];
  old.latest_invoice = invoices[0];
  intents = {
    in_old: { id: "pi_old", status: "requires_payment_method", last_payment_error: { message: "Fonds insuffisants" } },
    in_processing: { id: "pi_processing", status: "processing", last_payment_error: { message: "Ancien échec" } },
  };
  methods = Object.fromEntries(["pm_old", "pm_new", "pm_replacement", "pm_other"].map((id) => [
    id, { id, customer: "cus_fixture", type: "sepa_debit", sepa_debit: { last4: "4242" } },
  ]));
  setups = new Map();
  subscriptionWrites = [];
  payCalls = [];
  allowPay = Promise.resolve();
  invalidateBillingReads();
});

function routeHandler(router, path, method = "get") {
  return router.stack.find(({ route }) => route?.path === path && route.methods[method]).route.stack.at(-1).handle;
}

async function runRoute(handler, req) {
  const response = {
    statusCode: 200,
    set() { return this; },
    status(code) { this.statusCode = code; return this; },
    sendStatus(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler({ params: {}, query: {}, headers: {}, user: { id: actorId, role: "super-admin" }, ...req }, response);
  return response;
}

async function stripeEvent(id, type, object, { signature = true, live = false, account } = {}) {
  const payload = JSON.stringify({ id, type, data: { object }, created: now, livemode: live, account });
  const header = signature ? webhooks.generateTestHeaderString({
    payload, secret: process.env.STRIPE_BILLING_WEBHOOK_SECRET,
  }) : "invalid";
  const response = await runRoute(routeHandler(webhook, "/stripe/billing-webhook", "post"),
    { body: Buffer.from(payload), headers: { "stripe-signature": header } });
  await new Promise((resolve) => setImmediate(resolve));
  return response;
}

test("statuts financiers distincts et filtrables, avec une facture annulée encore récupérable", async () => {
  const handler = routeHandler(adminRoutes, "/admin/all-subscriptions");
  const current = await runRoute(handler, { query: { search: "elodie", limit: "1" } });
  assert.equal(current.statusCode, 200);
  assert.equal(current.body.pagination.total, 2);
  assert.deepEqual(current.body.counts, { current: 2, attention: 1, canceled: 2, unlinked: 0 });
  const active = (await runRoute(handler, { query: { search: "marche" } })).body.subscriptions[0];
  assert.equal(active.status, "active");
  assert.equal(active.displayInvoiceStatus, "processing");
  assert.ok(active.nextChargeAt > now);
  const attention = await runRoute(handler, { query: { tab: "attention" } });
  assert.deepEqual(attention.body.invoices.map(({ id }) => id), ["in_old"]);
  const canceled = await runRoute(handler, { query: { tab: "canceled" } });
  assert.ok(canceled.body.subscriptions.some((sub) => sub.id === "sub_old" && sub.canceledAt === now - 100 && !sub.nextChargeAt));
  assert.equal(invoicePaymentState(invoices[2]).status, "paid");
});

test("historique trans-abonnements et trans-clients, sans fuite entre restaurants ni entre payeurs", async () => {
  const history = await listRestaurantInvoices({ restaurantId, owner: ownerId });
  assert.deepEqual(history.map(({ id }) => id), ["in_processing", "in_old", "in_paid"]);
  assert.ok(history.every((item) => item.invoice_pdf));
  assert.deepEqual((await listRestaurantInvoices({ restaurantId: otherRestaurantId, owner: ownerId })).map(({ id }) => id), ["in_other"]);
  invoices[2].parent.subscription_details.metadata.payerOwnerId = previousOwnerId;
  assert.deepEqual((await listRestaurantInvoices({ restaurantId, owner: ownerId })).map(({ id }) => id), ["in_processing", "in_old"]);
  subscriptions.find((sub) => sub.id === "sub_active").status = "canceled";
  invalidateBillingReads();
  const handler = routeHandler(ownerRoutes, "/restaurant-subscription");
  const owner = { id: ownerId, role: "owner" };
  const response = await runRoute(handler, { user: owner, query: { restaurantId } });
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.subscription.amount, 0);
  assert.equal(response.body.subscription.invoices.length, 2);
  assert.equal((await runRoute(handler, { user: { ...owner, id: previousOwnerId }, query: { restaurantId } })).statusCode, 403);
});

test("un ancien abonnement migré est conservé et un transfert historique protège toutes les anciennes factures", async () => {
  const old = subscriptions.find((sub) => sub.id === "sub_legacy");
  const active = subscriptions.find((sub) => sub.id === "sub_active");
  delete old.metadata.restaurantId;
  delete invoices.find((entry) => entry.id === "in_paid").parent.subscription_details.metadata.restaurantId;
  active.metadata.migratedFromSubscriptionId = old.id;
  invoices.push(invoice("in_august", "paid", subscriptions[0], now - 5000),
    invoice("in_september", "paid", subscriptions[0], now - 4000));
  const before = (await listRestaurantInvoices({ restaurantId, owner: ownerId })).map(({ id }) => id);
  assert.deepEqual(before, ["in_processing", "in_old", "in_paid", "in_september", "in_august"]);

  active.metadata.transferTriggeredAt = new Date((now - 100) * 1000).toISOString();
  invalidateBillingReads();
  const after = (await listRestaurantInvoices({ restaurantId, owner: ownerId })).map(({ id }) => id);
  assert.deepEqual(after, ["in_processing"]);
  assert.equal((await listRestaurantInvoices({ restaurantId })).length, 5);
  assert.deepEqual((await getInvoicePaymentOptions(restaurantId, "in_old")).methods, []);
});

test("un mandat d'un autre payeur n’est pas proposé après avoir retrouvé une ancienne facture", async () => {
  invoices[0].parent.subscription_details.metadata.payerOwnerId = previousOwnerId;
  assert.deepEqual((await getInvoicePaymentOptions(restaurantId, "in_old")).methods, []);
});

test("invoice.created est acquitté sans reçu MongoDB ni appel de notification", async () => {
  const old = records.size;
  assert.equal((await stripeEvent("evt_created", "invoice.created", invoices[0])).statusCode, 200);
  assert.equal(records.size, old);
  assert.equal(emailAttempts.length, 0);
});

test("webhooks signés, échec et annulation externe notifiés une seule fois par incident", async () => {
  assert.equal((await stripeEvent("evt_1", "invoice.payment_failed", invoices[0], { signature: false })).statusCode, 400);
  assert.equal((await stripeEvent("evt_1", "invoice.payment_failed", invoices[0], { live: true })).statusCode, 400);
  assert.equal((await stripeEvent("evt_1", "invoice.payment_failed", invoices[0], { account: "acct_connected" })).statusCode, 400);
  for (const eventId of ["evt_1", "evt_1", "evt_2"]) {
    assert.equal((await stripeEvent(eventId, "invoice.payment_failed", invoices[0])).statusCode, 200);
  }
  assert.equal(notices.length, 1);
  assert.equal(notices[0].email, process.env.BILLING_ALERT_EMAIL);
  assert.match(notices[0].htmlContent, /Fonds insuffisants/);
  assert.equal((await stripeEvent("evt_canceled", "customer.subscription.deleted", subscriptions[0])).statusCode, 200);
  assert.equal(notices.length, 2);
  invoices[0].status = "paid";
  invoices[0].amount_remaining = 0;
  await stripeEvent("evt_paid", "invoice.paid", invoices[0]);
  await stripeEvent("evt_late_failure", "invoice.payment_failed", invoices[0]);
  const attention = await runRoute(routeHandler(adminRoutes, "/admin/all-subscriptions"), { query: { tab: "attention" } });
  assert.equal(attention.body.counts.attention, 0);
  assert.equal(notices.length, 2);
});

test("une erreur Brevo suspendue ne retarde pas l'acquittement HTTP ni la création du reçu", async () => {
  const waitForMail = Promise.withResolvers();
  const original = emailAttempts.length;
  const handler = routeHandler(webhook, "/stripe/billing-webhook", "post");
  const payload = JSON.stringify({ id: "evt_queue", type: "invoice.payment_failed", data: { object: invoices[0] }, created: now, livemode: false });
  const header = webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_BILLING_WEBHOOK_SECRET });
  const invoiceRetrieve = stripe.invoices.retrieve;
  stripe.invoices.retrieve = async (id) => {
    await waitForMail.promise;
    return invoiceRetrieve(id);
  };
  try {
    const response = await runRoute(handler, { body: Buffer.from(payload), headers: { "stripe-signature": header } });
    assert.equal(response.statusCode, 200);
    assert.ok(records.get("event:evt_queue")?.expiresAt);
    assert.equal(emailAttempts.length, original);
  } finally {
    stripe.invoices.retrieve = invoiceRetrieve;
    waitForMail.resolve();
    await new Promise((resolve) => setImmediate(resolve));
  }
});

test("l’absence d’adresse d’alerte ne bloque ni le webhook ni la synchronisation", async (t) => {
  const configured = process.env.BILLING_ALERT_EMAIL;
  t.after(() => { process.env.BILLING_ALERT_EMAIL = configured; });
  delete process.env.BILLING_ALERT_EMAIL;
  assert.equal((await stripeEvent("evt_email_disabled", "invoice.payment_failed", invoices[0])).statusCode, 200);
  assert.equal(emailAttempts.length, 0);
  const count = await runRoute(routeHandler(adminRoutes, "/admin/billing-attention-count"), {});
  assert.equal(count.body.count, 1);
});

test("Brevo peut être rejoué avec la même clé après un échec, sans envoyer aux restaurateurs", async () => {
  emailFailure = Object.assign(new Error("simulated limit"), { status: 429, code: "rate_limited" });
  const retry = () => stripeEvent("evt_email_retry", "invoice.payment_failed", invoices[0]);
  assert.equal((await retry()).statusCode, 200);
  assert.ok([...records.values()].some((record) => record.emailErrorCode === "rate_limited"));
  emailFailure = null;
  assert.equal((await retry()).statusCode, 200);
  assert.equal((await retry()).statusCode, 200);
  assert.equal(emailAttempts.length, 2);
  assert.equal(notices.length, 1);
  assert.equal(emailAttempts[0].headers.idempotencyKey, emailAttempts[1].headers.idempotencyKey);
  assert.match(emailAttempts[0].headers.idempotencyKey, /^[a-f0-9-]{36}$/);
  assert.ok(emailAttempts.every((message) => message.email === process.env.BILLING_ALERT_EMAIL));
});

test("un envoi Brevo incertain est réconcilié par sa trace après la fenêtre de déduplication", async () => {
  emailFailure = Object.assign(new Error("simulated timeout"), { code: "ETIMEDOUT" });
  const retry = () => stripeEvent("evt_email_uncertain", "invoice.payment_failed", invoices[0]);
  assert.equal((await retry()).statusCode, 200);
  const delivery = [...records.values()].find((record) => record.kind === "billing_alert");
  delivery.emailAttemptedAt = new Date(Date.now() - 31 * 60000);
  assert.equal((await retry()).statusCode, 200);
  assert.equal(emailAttempts.length, 1);
  emailEventFound = true;
  assert.equal((await retry()).statusCode, 200);
  assert.equal(emailAttempts.length, 1);
});

test("un mandat inactif déclenche une alerte sur l’abonnement qui l’utilise", async () => {
  subscriptions[1].default_payment_method = "pm_old";
  assert.equal((await stripeEvent("evt_mandate", "mandate.updated", {
    id: "mandate_pm_old", status: "inactive",
  })).statusCode, 200);
  assert.equal(notices.length, 1);
  assert.match(notices[0].subject, /Mandat SEPA inactif/);
  const handler = routeHandler(adminRoutes, "/admin/all-subscriptions");
  const alerts = await runRoute(handler, { query: { status: "attention" } });
  assert.deepEqual(alerts.body.subscriptions.map(({ paymentMethodAlert }) => paymentMethodAlert), [true]);
  subscriptions[1].default_payment_method = "pm_new";
  await stripeEvent("evt_replaced_method", "customer.subscription.updated", subscriptions[1]);
  assert.equal((await runRoute(handler, { query: { status: "attention" } })).body.subscriptions.length, 0);
});

test("la modale applique directement un mandat existant et refuse les mandats inactifs ou non rattachés", async () => {
  const active = subscriptions.find((sub) => sub.id === "sub_active");
  const old = subscriptions.find((sub) => sub.id === "sub_old");
  const args = { paymentMethodId: "pm_replacement", currentId: "pm_new", actorId };
  const shared = await getSubscriptionPaymentOptions(active.id);
  assert.deepEqual(shared.methods.map(({ id, selectable }) => ({ id, selectable })), [
    { id: "pm_new", selectable: true }, { id: "pm_old", selectable: false },
  ]);
  await assert.rejects(selectSubscriptionPaymentMethod(active.id, { ...args, paymentMethodId: "pm_other" }), { statusCode: 409 });

  subscriptions.find((sub) => sub.id === "sub_other").customer = "cus_other";
  methods.pm_other.customer = "cus_other";
  invalidateBillingReads();
  const options = await getSubscriptionPaymentOptions(active.id);
  assert.equal(options.currentId, "pm_new");
  assert.ok(options.methods.some(({ id, selectable }) => id === "pm_replacement" && selectable));
  assert.ok(options.methods.every((method) => !Object.hasOwn(method, "mandateId")));
  await assert.rejects(selectSubscriptionPaymentMethod(active.id, { ...args, paymentMethodId: "pm_old" }), { statusCode: 409 });
  await selectSubscriptionPaymentMethod(active.id, args);
  assert.deepEqual(subscriptionWrites, [{ id: active.id, patch: {
    default_payment_method: "pm_replacement", proration_behavior: "none",
  } }]);
  assert.equal(old.default_payment_method, "pm_old");
  assert.equal(setups.size + payCalls.length, 0);
  await assert.rejects(selectSubscriptionPaymentMethod(active.id, args), /a changé/);
});

test("le formulaire intégré attend le consentement et applique une seule fois le mandat confirmé en concurrence", async (t) => {
  const active = subscriptions.find((sub) => sub.id === "sub_active");
  const originalItems = structuredClone(active.items);
  await assert.rejects(createInlineSepaSetup("sub_old", actorId), { statusCode: 409 });
  const first = await createInlineSepaSetup("sub_active", actorId);
  const second = await createInlineSepaSetup("sub_active", actorId);
  assert.ok(second.clientSecret);
  assert.equal(await applySepaUpdate(second.setupIntentId, "sub_other"), false);
  assert.equal(await applySepaUpdate(second.setupIntentId, "sub_active"), false);

  const method = methods.pm_replacement;
  const mandate = await stripe.mandates.retrieve("mandate_pm_replacement");
  Object.assign(setups.get(first.setupIntentId), { status: "succeeded", payment_method: method, mandate });
  assert.equal(await applySepaUpdate(first.setupIntentId, "sub_active"), false);
  const current = setups.get(second.setupIntentId);
  Object.assign(current, {
    status: "succeeded", payment_method: method,
    mandate: { ...mandate, customer_acceptance: { type: "offline" } },
  });
  assert.equal(await applySepaUpdate(second.setupIntentId, "sub_active"), false);
  assert.equal(subscriptionWrites.length, 0);

  current.mandate = mandate;
  assert.equal((await stripeEvent("evt_setup_legacy", "setup_intent.succeeded", { ...current, metadata: {} })).statusCode, 200);
  assert.equal(subscriptionWrites.length, 0);
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const update = stripe.subscriptions.update;
  t.mock.method(stripe.subscriptions, "update", async (...args) => {
    started.resolve();
    await release.promise;
    return update(...args);
  });
  const confirm = routeHandler(adminRoutes, "/admin/subscriptions/:subscriptionId/sepa-setup/confirm", "post");
  const confirmation = runRoute(confirm, { params: { subscriptionId: active.id }, body: { setupIntentId: current.id } });
  await started.promise;
  const delivery = stripeEvent("evt_setup_inline", "setup_intent.succeeded", current);
  await new Promise((resolve) => setImmediate(resolve));
  release.resolve();
  assert.equal((await confirmation).statusCode, 204);
  assert.equal((await delivery).statusCode, 200);
  for (const id of ["evt_setup_inline", "evt_setup_inline", "evt_setup_again"]) {
    assert.equal((await stripeEvent(id, "setup_intent.succeeded", current)).statusCode, 200);
  }
  assert.deepEqual(subscriptionWrites, [{ id: "sub_active", patch: {
    default_payment_method: method.id, proration_behavior: "none",
    metadata: { gustoSepaSetupId: second.setupIntentId },
  } }]);
  assert.deepEqual(active.items, originalItems);
  assert.equal(subscriptions.find((sub) => sub.id === "sub_old").default_payment_method, "pm_old");
  assert.deepEqual((await getInvoicePaymentOptions(restaurantId, "in_old")).methods.map((entry) => entry.id), ["pm_replacement"]);
  assert.equal(payCalls.length, 0);
});

test("une facture d’origine est relancée une fois, avec contrôles de montant, mandat et tentatives Stripe", async () => {
  const { invoice: original } = await getInvoicePaymentOptions(restaurantId, "in_old");
  const args = { restaurantId, invoiceId: "in_old", paymentMethodId: "pm_new", amountRemaining: 16400, attemptToken: original.attemptToken, actorId };
  const operationId = `pay:in_old:${original.attemptToken}`;
  await assert.rejects(retryInvoice({ ...args, restaurantId: otherRestaurantId }), { statusCode: 404 });
  await assert.rejects(retryInvoice({ ...args, paymentMethodId: "pm_other" }), { statusCode: 409 });
  assert.ok(records.get(operationId).expiresAt instanceof Date);
  await assert.rejects(retryInvoice({ ...args, amountRemaining: 1 }), { statusCode: 409 });
  await assert.rejects(retryInvoice({ ...args, attemptToken: "ancien" }), { statusCode: 409 });
  invoices[0].next_payment_attempt = now + 100;
  await assert.rejects(retryInvoice(args), /automatique/);
  invoices[0].next_payment_attempt = null;
  const paymentStarted = Promise.withResolvers();
  allowPay = paymentStarted.promise;
  const first = retryInvoice(args);
  while (!payCalls.length) await new Promise((resolve) => setImmediate(resolve));
  try {
    await assert.rejects(retryInvoice(args), { statusCode: 409 });
  } finally {
    paymentStarted.resolve();
  }
  assert.equal((await first).invoice.status, "processing");
  assert.equal(records.get(operationId).expiresAt, undefined);
  assert.equal(payCalls.length, 1);
  assert.deepEqual(payCalls[0], {
    id: "in_old", params: { payment_method: "pm_new", mandate: "mandate_pm_new", off_session: true },
    options: { idempotencyKey: `gusto-invoice-in_old-${original.attemptToken}` },
  });
  await assert.rejects(retryInvoice(args), /déjà en cours/);
  intents.in_old.status = "requires_payment_method";
  assert.equal(invoices[0].attempt_count, 1);
  await assert.rejects(retryInvoice(args), /tentative a changé/);
  const { invoice: retried } = await getInvoicePaymentOptions(restaurantId, "in_old");
  assert.notEqual(retried.attemptToken, original.attemptToken);
  assert.equal((await retryInvoice({ ...args, attemptToken: retried.attemptToken })).invoice.status, "processing");
  assert.equal(payCalls.length, 2);
});

test("une relance déjà transmise et dont la fenêtre d’idempotence a expiré est bloquée", async () => {
  const { invoice } = await getInvoicePaymentOptions(restaurantId, "in_old");
  const id = `pay:in_old:${invoice.attemptToken}`;
  records.set(id, { _id: id, kind: "invoice_payment", paymentMethodId: "pm_new",
    stripeSubmittedAt: new Date(Date.now() - 24 * 3600000) });
  await assert.rejects(retryInvoice({ restaurantId, invoiceId: "in_old", paymentMethodId: "pm_new",
    attemptToken: invoice.attemptToken, amountRemaining: 16400, actorId }), { statusCode: 409 });
  assert.equal(payCalls.length, 0);
});

test("permissions et arrêt programmé conservés", async () => {
  const paymentRoutes = adminRoutes.stack.map((layer) => layer.route).filter((item) =>
    item && /^\/admin\/subscriptions\/:subscriptionId\/(payment-methods?|sepa-setup(?:\/confirm)?)$/.test(item.path));
  assert.equal(paymentRoutes.length, 4);
  for (const route of paymentRoutes) {
    assert.equal(route.stack[0].handle, adminAuth.requireSuperAdmin, route.path);
  }
  const token = adminAuth.signAdminToken({ _id: actorId, role: "super-admin", sessionVersion: 0 });
  let allowed = false;
  await runRoute((req, res) => adminAuth(req, res, () => adminAuth.requireSuperAdmin(req, res, () => { allowed = true; })),
    { headers: { authorization: `Bearer ${token}` } });
  assert.equal(allowed, true);
  for (const role of ["admin", "owner", "employee", "seller"]) {
    const result = await runRoute((req, res) => adminAuth.requireSuperAdmin(req, res, () => assert.fail()), { user: { role } });
    assert.equal(result.statusCode, 403);
  }
  const owner = signAccountToken({ id: ownerId, role: "owner" });
  assert.equal((await runRoute((req, res) => adminAuth(req, res, () => assert.fail()),
    { headers: { authorization: `Bearer ${owner}` } })).statusCode, 403);
  const expired = jwt.sign({ id: actorId, role: "super-admin", sessionVersion: 0, exp: 1 },
    process.env.JWT_SECRET, { audience: "gusto-manager:admin", issuer: "gusto-manager" });
  assert.equal((await runRoute((req, res) => adminAuth(req, res, () => assert.fail()), {
    headers: { authorization: `Bearer ${expired}` }, query: { subscription: "sub_active", invoice: "in_old" },
  })).statusCode, 403);
  const handler = routeHandler(adminRoutes, "/admin/subscriptions/:subscriptionId/cancel", "post");
  const request = (mode) => runRoute(handler, { params: { subscriptionId: "sub_active" }, body: { mode } });
  assert.equal((await request("period_end")).body.cancellation.cancelAtPeriodEnd, true);
  assert.equal((await request("resume")).body.cancellation.cancelAtPeriodEnd, false);
  assert.equal((await request("immediate")).body.cancellation.status, "canceled");
  assert.equal((await subscriptionsCache.get()).byId.get("sub_active").subscription.status, "canceled");
});

test("le compteur du menu réutilise le flux SSE et disparaît après paiement", async (t) => {
  const countHandler = routeHandler(adminRoutes, "/admin/billing-attention-count");
  assert.equal((await runRoute(countHandler, {})).body.count, 1);
  let streamAuth;
  let openStream;
  mountAdminBillingSseRoute({ get(path, auth, open) {
    assert.equal(path, "/api/admin/billing-events");
    streamAuth = auth;
    openStream = open;
  } });
  const seller = adminAuth.signAdminToken({ _id: actorId, role: "seller", sessionVersion: 0 });
  assert.equal((await runRoute((req, res) => streamAuth(req, res, () => assert.fail()), {
    headers: { authorization: `Bearer ${seller}` },
  })).statusCode, 403);

  const token = adminAuth.signAdminToken({ _id: actorId, role: "super-admin", sessionVersion: 0 });
  const frames = [];
  const response = Object.assign(new EventEmitter(), {
    set() {},
    write(frame) { frames.push(frame); },
  });
  t.after(() => response.emit("close"));
  const request = { headers: { authorization: `Bearer ${token}` } };
  await streamAuth(request, response, () => openStream(request, response));
  invoices[0].status = "paid";
  invoices[0].amount_remaining = 0;
  assert.equal((await stripeEvent("evt_settled", "invoice.paid", invoices[0])).statusCode, 200);
  assert.equal((await runRoute(countHandler, {})).body.count, 0);
  assert.deepEqual(frames.map((line) => line.trim()), [
    ": connected",
    'data: {"type":"billing_attention_changed"}',
  ]);
});
