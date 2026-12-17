const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const Restaurant = require("../../models/restaurant.model");
const GiftOrder = require("../../models/gift-card-order.model");
const TakeAwayOrder = require("../../models/take-away-order.model");
const Employee = require("../../models/employee.model");
const Reservation = require("../../models/reservation.model");

// Synthetic claims, database fixtures and read-only Stripe stub; no env file,
// network listener, live Stripe key or real payment operation is involved.
process.env.JWT_SECRET = "dashboard-financial-tests-only";
const sessionPath = require.resolve("../../services/shared/account-session.service");
require.cache[sessionPath] = {
  id: sessionPath,
  filename: sessionPath,
  loaded: true,
  exports: { ...require(sessionPath), isAccountSessionValid: async (user) => user.id !== "revoked" },
};
const cryptoPath = require.resolve("../../services/shared/encryption.service");
require.cache[cryptoPath] = {
  id: cryptoPath,
  filename: cryptoPath,
  loaded: true,
  exports: { decryptApiKey: () => "sk_test_fixture" },
};
let stripeReads = 0;
let movements = [];
let onSiteOrders = [];
let payoutOrders = [];
let payoutOrderQueries = [];
let onSiteQueries = [];
let stripeError = null;
let searchEnabled = false;
let capturedBankHold = false;
const searches = [];
const stripePath = require.resolve("stripe");
require.cache[stripePath] = {
  id: stripePath,
  filename: stripePath,
  loaded: true,
  exports: () => ({
    balanceTransactions: {
      list: async () => {
        stripeReads += 1;
        if (stripeError) throw stripeError;
        return { data: movements, has_more: false };
      },
    },
    paymentIntents: {
      search: searchEnabled
        ? async ({ query }) => {
            searches.push(query);
            return {
              data: [
                {
                  id: "pi_search",
                  status: "succeeded",
                  amount_received: 5000,
                  metadata: {
                    restaurantId: query.includes("'gift_card'")
                      ? otherId
                      : restaurantId,
                    type: query.includes("'gift_card'")
                      ? "gift_card"
                      : "takeaway_order",
                  },
                },
              ],
            };
          }
        : undefined,
    },
    charges: { search: searchEnabled ? async () => ({ data: [] }) : undefined },
  }),
};

const restaurantId = "aaaaaaaaaaaaaaaaaaaaaaaa";
const otherId = "bbbbbbbbbbbbbbbbbbbbbbbb";
const restaurants = {
  [restaurantId]: {
    _id: restaurantId,
    name: "Restaurant A",
    owner_id: "owner-a",
    employees: [
      {
        _id: "employee-a",
        restaurantProfiles: [
          { restaurant: restaurantId, options: { dashboard: true } },
        ],
      },
      {
        _id: "employee-no-dashboard",
        restaurantProfiles: [
          { restaurant: restaurantId, options: { dashboard: false } },
        ],
      },
    ],
    options: { gift_card: false, take_away: false },
    stripeSecretKey: "fixture",
    purchasesGiftCards: [
      { paymentIntentId: "pi_historical", purchaseCode: "GC-OLD" },
    ],
  },
  [otherId]: {
    _id: otherId,
    name: "Restaurant B",
    owner_id: "owner-b",
    employees: [],
    stripeSecretKey: "fixture",
    purchasesGiftCards: [],
  },
};
function query(value) {
  return {
    select() {
      return this;
    },
    populate() {
      return this;
    },
    lean: async () => value,
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    },
  };
}
Restaurant.findById = (id) => query(restaurants[id] || null);
GiftOrder.exists = async () => null;
TakeAwayOrder.exists = async (filter) =>
  filter.restaurant_id === restaurantId ? { _id: "order-paid" } : null;
Reservation.exists = async (filter) =>
  capturedBankHold && filter.restaurant_id === restaurantId &&
  filter["bankHold.status"] === "captured";
GiftOrder.find = (filter) => {
  assert.ok(filter.restaurantId);
  return query([]);
};
TakeAwayOrder.find = (filter) => {
  assert.ok(filter.restaurant_id);
  if (filter.paymentMethod === "on_site") {
    onSiteQueries.push(filter);
    return query(
      onSiteOrders.filter(
        (order) => order.restaurant_id === filter.restaurant_id,
      ),
    );
  }
  if (filter.$or) {
    payoutOrderQueries.push(filter);
    const ids = filter.$or.find((item) => item.stripePaymentIntentId)?.stripePaymentIntentId.$in || [];
    return query(payoutOrders.filter((order) => order.restaurant_id === filter.restaurant_id && ids.includes(order.stripePaymentIntentId)));
  }
  return query([]);
};
Employee.findById = () => query(null);
const router = require("../../routes/transactions.routes");

function request({
  endpoint = "export-pdf",
  method = "POST",
  id = restaurantId,
  user = { role: "owner", id: "owner-a" },
  body = { from: "2026-10-01", to: "2026-10-13", modules: ["gift_card"] },
  query: params = {},
  path,
} = {}) {
  return new Promise((resolve, reject) => {
    const headers = {};
    const req = {
      method,
      url: path || `/owner/restaurants/${id}/payments/${endpoint}`,
      headers: user
        ? { authorization: `Bearer ${jwt.sign(user, process.env.JWT_SECRET)}` }
        : {},
      body,
      query: params,
    };
    const res = {
      statusCode: 200,
      status(value) {
        this.statusCode = value;
        return this;
      },
      set(name, value) {
        headers[name] = value;
        return this;
      },
      json(value) {
        resolve({ status: this.statusCode, body: value, headers });
        return this;
      },
      send(value) {
        resolve({ status: this.statusCode, body: value, headers });
        return this;
      },
    };
    router.handle(req, res, (error) =>
      error ? reject(error) : reject(new Error("Route did not respond")),
    );
  });
}

test("payouts join charges and refunds to orders in one restaurant-scoped query", async () => {
  const charge = (id, paymentIntent, name) => ({ object: "charge", id, payment_intent: paymentIntent, billing_details: { name } });
  movements = [
    { id: "txn1", type: "charge", amount: 3250, fee: 74, net: 3176, created: 123, source: charge("ch1", "pi_take", null) },
    { id: "txn2", type: "refund", amount: -100, fee: 0, net: -100, created: 124, source: { object: "refund", charge: charge("ch2", { id: "pi_take" }, null) } },
    { id: "txn3", type: "charge", amount: 100, fee: 1, net: 99, created: 125, source: charge("ch3", "pi_empty", null) },
    { id: "txn4", type: "charge", amount: 200, fee: 2, net: 198, created: 126, source: charge("ch4", "pi_gift", "Acheteur cadeau") },
    { id: "txn5", type: "charge", amount: 300, fee: 3, net: 297, created: 127, source: charge("ch5", "pi_other", null) },
  ];
  payoutOrders = [
    { _id: "order1", restaurant_id: restaurantId, stripePaymentIntentId: "pi_take", customerFirstName: "  Jeanne ", customerLastName: "Dupont" },
    { _id: "order2", restaurant_id: restaurantId, stripePaymentIntentId: "pi_empty" },
    { _id: "order3", restaurant_id: otherId, stripePaymentIntentId: "pi_other", customerFirstName: "Secret" },
  ];
  payoutOrderQueries = [];
  const result = await request({ method: "GET", path: `/owner/restaurants/${restaurantId}/payouts/po_test/payments` });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.payoutTransactions.map((tx) => tx.customer), ["Jeanne Dupont", "Jeanne Dupont", "Non renseigné", "Acheteur cadeau", "Non renseigné"]);
  assert.equal(payoutOrderQueries.length, 1);
  assert.equal(payoutOrderQueries[0].restaurant_id, restaurantId);
  assert.deepEqual(result.body.payoutTransactions[0], { id: "txn1", type: "charge", grossAmount: "32.50", feeAmount: "0.74", netAmount: "31.76", date: 123, customer: "Jeanne Dupont" });
  movements = [];
  payoutOrders = [];
});

test("all financial routes require a token and isolate restaurant ownership before Stripe reads", async () => {
  for (const [endpoint, method] of [
    ["export-pdf", "POST"],
    ["export-modules", "GET"],
    ["monthly-sales", "GET"],
  ]) {
    const before = stripeReads;
    assert.equal((await request({ endpoint, method, user: null })).status, 403);
    assert.equal(
      (await request({ endpoint, method, id: otherId })).status,
      403,
    );
    assert.equal(
      (
        await request({
          endpoint,
          method,
          user: { role: "owner", id: "revoked" },
        })
      ).status,
      403,
    );
    assert.equal(stripeReads, before);
  }
});

test("employee membership and dashboard permission are enforced, including for exports", async () => {
  const before = stripeReads;
  assert.equal(
    (
      await request({
        user: {
          role: "employee",
          id: "employee-no-dashboard",
          restaurantId,
          options: { dashboard: false },
        },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request({
        user: {
          role: "employee",
          id: "unlisted",
          restaurantId,
          options: { dashboard: true },
        },
      })
    ).status,
    403,
  );
  assert.equal(stripeReads, before);
  const allowed = await request({
    user: {
      role: "employee",
      id: "employee-a",
      restaurantId,
      options: { dashboard: true },
    },
  });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers["Content-Type"], "application/pdf");
});

test("historical paid modules remain selectable when both subscription flags are off", async () => {
  capturedBankHold = true;
  const result = await request({ endpoint: "export-modules", method: "GET" });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.modules, ["gift_card", "take_away"]);
  assert.equal(result.body.hasBankHoldPayments, true);
});

test("full and partial captures display the captured amount only for the matching restaurant", () => {
  const { formatChargeForDashboard } = require("../../routes/transactions.routes");
  for (const [captured, amount] of [[4500, "45.00"], [1750, "17.50"]]) {
    const charge = {
      id: "ch_bank_hold",
      amount: 4500,
      amount_captured: captured,
      status: "succeeded",
      metadata: { type: "reservation_bank_hold_payment", restaurantId },
    };
    const payment = formatChargeForDashboard({ charge, expectedRestaurantId: restaurantId });
    assert.equal(payment.type, "bank_hold_capture");
    assert.equal(payment.grossAmount, amount);
    assert.equal(payment.bankHold.capturedAmountCents, captured);
    assert.equal(formatChargeForDashboard({ charge, expectedRestaurantId: otherId }), null);
  }
});

test("dates and modules are validated before Stripe, empty and combined PDFs are valid", async () => {
  const before = stripeReads;
  assert.equal(
    (
      await request({
        body: { from: "2026-02-30", to: "2026-10-13", modules: ["gift_card"] },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await request({
        body: { from: "2026-10-01", to: "2026-10-13", modules: [] },
      })
    ).status,
    400,
  );
  assert.equal(stripeReads, before);
  const result = await request({
    body: {
      from: "2026-10-01",
      to: "2026-10-13",
      modules: ["gift_card", "take_away"],
    },
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.subarray(0, 5).toString(), "%PDF-");
  assert.match(result.headers["Content-Disposition"], /2026-10-01-2026-10-13/);
});

test("monthly endpoint preserves gift default and exposes both currencies/modules without unrelated charges", async () => {
  const ch = (id, type, scope = restaurantId) => ({
    id,
    object: "charge",
    paid: true,
    captured: true,
    status: "succeeded",
    payment_intent: { id: `pi_${id}`, metadata: { type, restaurantId: scope } },
  });
  const created = Math.floor(Date.now() / 1000);
  movements = [
    {
      id: "txn_gift",
      type: "charge",
      source: ch("ch_gift", "gift_card"),
      amount: 5000,
      fee: 100,
      net: 4900,
      currency: "eur",
      created,
    },
    {
      id: "txn_ta",
      type: "charge",
      source: ch("ch_ta", "takeaway_order"),
      amount: 2000,
      fee: 100,
      net: 1900,
      currency: "eur",
      created,
    },
    {
      id: "txn_wrong",
      type: "charge",
      source: ch("ch_wrong", "gift_card", otherId),
      amount: 90000,
      fee: 100,
      net: 89900,
      currency: "eur",
      created,
    },
  ];
  const result = await request({ endpoint: "monthly-sales", method: "GET" });
  assert.equal(result.status, 200);
  assert.equal(result.body.monthlySales.length, 6);
  assert.equal(result.body.monthlySales.at(-1).total, 49);
  const all = await request({
    endpoint: "monthly-sales",
    method: "GET",
    query: { module: "all" },
  });
  assert.equal(
    all.body.seriesByModule.take_away[0].monthlySales.at(-1).total,
    19,
  );
});

test("Stripe-only history is discovered with scoped metadata searches and no full-account scan", async () => {
  searchEnabled = true;
  const before = stripeReads;
  const result = await request({
    endpoint: "export-modules",
    method: "GET",
    id: otherId,
    user: { role: "owner", id: "owner-b" },
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.modules, ["gift_card"]);
  assert.equal(stripeReads, before);
  assert.equal(searches.length, 3);
  assert.ok(
    searches.every(
      (query) =>
        query.includes(otherId) && query.includes("status:'succeeded'"),
    ),
  );
  searchEnabled = false;
});

test("monthly activity includes retained on-site orders once and leaves gift defaults and exports Stripe-only", async () => {
  onSiteQueries = [];
  onSiteOrders = [
    {
      _id: "site-a",
      restaurant_id: restaurantId,
      paymentMethod: "on_site",
      paymentStatus: "not_required",
      status: "completed",
      createdAt: new Date(),
      total: 50,
      remainingAmountCents: 3000,
      currency: "eur",
    },
    {
      _id: "site-other",
      restaurant_id: otherId,
      paymentMethod: "on_site",
      paymentStatus: "not_required",
      status: "confirmed",
      createdAt: new Date(),
      total: 900,
      currency: "eur",
    },
  ];
  try {
    const gift = await request({ endpoint: "monthly-sales", method: "GET" });
    assert.equal(gift.body.monthlySales.at(-1).total, 49);
    assert.equal(onSiteQueries.length, 0);
    const all = await request({
      endpoint: "monthly-sales",
      method: "GET",
      query: { module: "all" },
    });
    assert.equal(all.status, 200);
    const point = all.body.seriesByModule.take_away[0].monthlySales.at(-1);
    assert.equal(point.onlineNet, 19);
    assert.equal(point.onSiteOrders, 30);
    assert.equal(point.total, 49);
    assert.equal(
      all.body.seriesByModule.gift_card[0].monthlySales.at(-1).total,
      49,
    );
    assert.equal(all.body.seriesByModule.take_away[0].onlineAvailable, true);
    assert.ok(
      all.body.notes.some((note) =>
        note.includes("ne constitue pas un montant encaissé"),
      ),
    );
    assert.equal(onSiteQueries[0].restaurant_id, restaurantId);
    assert.equal(
      onSiteQueries[0].createdAt.$gte.getTime(),
      all.body.period.start * 1000,
    );
    assert.equal(
      onSiteQueries[0].createdAt.$lt.getTime(),
      all.body.period.end * 1000,
    );
    assert.equal(all.headers["Cache-Control"], "private, max-age=60");

    const queriesBeforeExport = onSiteQueries.length;
    const pdf = await request({
      body: { from: "2026-10-01", to: "2026-10-26", modules: ["take_away"] },
    });
    assert.equal(pdf.status, 200);
    assert.equal(pdf.body.subarray(0, 5).toString(), "%PDF-");
    assert.equal(onSiteQueries.length, queriesBeforeExport);
  } finally {
    onSiteOrders = [];
  }
});

test("on-site-only restaurants work without Stripe and explicitly mark online data unavailable", async () => {
  const previousKey = restaurants[otherId].stripeSecretKey;
  restaurants[otherId].stripeSecretKey = "";
  onSiteOrders = [
    {
      _id: "site-only",
      restaurant_id: otherId,
      paymentMethod: "on_site",
      paymentStatus: "not_required",
      status: "confirmed",
      createdAt: new Date(),
      total: 25,
      currency: "eur",
    },
  ];
  try {
    const before = stripeReads;
    const result = await request({
      endpoint: "monthly-sales",
      method: "GET",
      id: otherId,
      user: { role: "owner", id: "owner-b" },
      query: { module: "take_away" },
    });
    assert.equal(result.status, 200);
    assert.equal(stripeReads, before);
    assert.equal(result.body.monthlySales.at(-1).onSiteOrders, 25);
    assert.equal(result.body.monthlySales.at(-1).total, 25);
    assert.equal(
      result.body.seriesByModule.take_away[0].onlineAvailable,
      false,
    );
    assert.equal(result.body.currency, "eur");
    const all = await request({
      endpoint: "monthly-sales",
      method: "GET",
      id: otherId,
      user: { role: "owner", id: "owner-b" },
      query: { module: "all" },
    });
    assert.equal(all.body.seriesByModule.gift_card[0].onlineAvailable, false);
    assert.equal(
      all.body.seriesByModule.take_away[0].monthlySales.at(-1).total,
      25,
    );
  } finally {
    restaurants[otherId].stripeSecretKey = previousKey;
    onSiteOrders = [];
  }
});

test("a configured but failing Stripe source never returns a misleading partial activity total", async () => {
  stripeError = new Error("Fixture provider unavailable");
  try {
    const result = await request({
      endpoint: "monthly-sales",
      method: "GET",
      query: { module: "take_away" },
    });
    assert.equal(result.status, 502);
    assert.equal(result.body.seriesByModule, undefined);
  } finally {
    stripeError = null;
  }
});
