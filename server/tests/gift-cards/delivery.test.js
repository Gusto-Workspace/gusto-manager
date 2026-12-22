const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const express = require("express");
const jwt = require("jsonwebtoken");
const { randomUUID } = require("crypto");

// Only run against a fresh database on an explicitly selected loopback port.
const port = process.env.GIFT_TEST_MONGO_PORT;
test("gift delivery and checkout isolation", { skip: !port }, async (t) => {
  assert.match(port, /^\d{4,5}$/);
  process.env.JWT_SECRET = randomUUID();
  await mongoose.connect(
    `mongodb://127.0.0.1:${port}/gift_test_${randomUUID()}`,
  );
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  const Restaurant = require("../../models/restaurant.model");
  const Owner = require("../../models/owner.model");
  const Employee = require("../../models/employee.model");
  const Order = require("../../models/gift-card-order.model");
  const Customer = require("../../models/customer.model");
  const mail = require("../../services/gift-cards/gift-card-mailer.service");
  t.mock.method(require("web-push"), "setVapidDetails", () => {});
  const sent = [];
  let fail = false;
  t.mock.method(mail, "sendGiftCardPurchaseEmail", async (args) => {
    if (fail) throw new Error("offline");
    sent.push(args);
    return { messageId: "test" };
  });
  const app = express();
  app.use(express.json(), require("../../routes/gifts.routes"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const oid = () => new mongoose.Types.ObjectId();
  const rid = oid(),
    pid = oid(),
    owner = oid(),
    staff = oid(),
    other = oid(),
    customer = oid();
  const email = "buyer@example.test",
    next = "new@example.test";
  const purchase = {
    _id: pid,
    status: "Valid",
    validUntil: new Date(Date.now() + 86400000),
    sendEmail: email,
    buyerFirstName: "Camille",
    value: 50,
    amount: 5000,
    paymentIntentId: "pi_test",
    purchaseCode: "ABC123",
    customer,
  };
  await Owner.collection.insertOne({ _id: owner });
  await Employee.collection.insertOne({
    _id: staff,
    restaurantProfiles: [{ restaurant: rid, options: { gift_card: false } }],
  });
  await Restaurant.collection.insertMany([
    {
      _id: rid,
      owner_id: owner,
      employees: [staff],
      options: { gift_card: true },
      purchasesGiftCards: [purchase, { _id: other, status: "Valid", customer }],
    },
    { _id: oid(), owner_id: oid(), options: { gift_card: true } },
  ]);
  await Customer.collection.insertOne({
    _id: customer,
    restaurant_id: rid,
    firstName: "CRM",
    phone: "0100000000",
  });
  const before = await Customer.collection.findOne({ _id: customer });
  await Order.collection.insertOne({
    restaurantId: rid,
    purchaseId: pid,
    paymentIntentId: "pi_test",
    paymentStatus: "succeeded",
    finalizationStatus: "finalized",
    fulfillment: { email: { status: "completed" } },
    customerData: { sendEmail: email },
  });
  const token = (id, role) => jwt.sign({ id, role }, process.env.JWT_SECRET);
  const admin = token(owner, "owner"),
    employee = token(staff, "employee");
  async function call(
    method,
    address,
    auth = admin,
    id = pid,
    restaurant = rid,
  ) {
    return fetch(
      `http://127.0.0.1:${server.address().port}/restaurants/${restaurant}/purchases/${id}/delivery`,
      {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: auth ? "Bearer " + auth : "",
        },
        body: method === "GET" ? undefined : JSON.stringify({ email: address }),
      },
    );
  }
  for (const method of ["GET", "PATCH", "POST"]) {
    assert.equal((await call(method, email, null)).status, 403);
    assert.equal((await call(method, email, employee)).status, 403);
    assert.equal(
      (
        await call(
          method,
          email,
          admin,
          pid,
          (await Restaurant.collection.findOne({ _id: { $ne: rid } }))._id,
        )
      ).status,
      403,
    );
    assert.equal((await call(method, email, admin, oid())).status, 404);
  }
  await Employee.collection.updateOne(
    { _id: staff },
    { $set: { "restaurantProfiles.0.options.gift_card": true } },
  );
  const info = await (await call("GET", null, employee)).json();
  assert.equal(info.buyer.firstName, "Camille");
  assert.equal(info.buyer.phone, "0100000000");
  assert.equal(
    (await (await call("GET", null, admin, other)).json()).canResend,
    false,
  );
  for (const bad of ["bad", "a@b..com", null, ["x@example.test"]])
    assert.equal((await call("PATCH", bad)).status, 400);
  const responses = await Promise.all(
    Array.from({ length: 5 }, () => call("POST", email)),
  );
  assert.equal(responses.filter((r) => r.ok).length, 1);
  assert.match(
    sent[0].idempotencyKey,
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  );
  assert.equal(sent.length, 1);
  assert.equal(
    (await call("PATCH", " NEW@example.test ", employee)).status,
    200,
  );
  assert.equal(sent.length, 1);
  assert.equal((await call("POST", email)).status, 409);
  fail = true;
  assert.equal((await call("POST", next)).status, 502);
  fail = false;
  assert.equal((await call("POST", next)).status, 200);
  assert.deepEqual(
    sent.map((s) => s.purchase.sendEmail),
    [email, next],
  );
  const after = await Restaurant.collection.findOne({ _id: rid });
  assert.equal(after.purchasesGiftCards.length, 2);
  assert.deepEqual(after.purchasesGiftCards[0], purchase);
  const updated = await Order.findOne({ purchaseId: pid });
  assert.equal(updated.deliveryEmail, next);
  assert.ok(updated.lastResentAt);
  assert.equal(updated.resendLockedAt, undefined);
  assert.equal(updated.customerData.sendEmail, email);
  assert.deepEqual(
    await Customer.collection.findOne({ _id: customer }),
    before,
  );
  assert.equal(await Order.countDocuments(), 1);
  assert.equal((await call("POST", next)).status, 409);
  await Restaurant.collection.updateOne(
    { _id: rid },
    { $set: { "options.gift_card": false } },
  );
  for (const method of ["GET", "PATCH", "POST"])
    assert.equal((await call(method, email)).status, 404);
  await Restaurant.collection.updateOne(
    { _id: rid },
    {
      $set: {
        "options.gift_card": true,
        "purchasesGiftCards.0.validUntil": new Date(0),
      },
    },
  );
  assert.equal((await (await call("GET")).json()).canResend, false);
  assert.equal((await call("POST", next)).status, 409);
  await Restaurant.collection.updateOne(
    { _id: rid },
    { $set: { "purchasesGiftCards.0.validUntil": purchase.validUntil } },
  );
  const regular = await Restaurant.findById(rid).lean();
  assert.equal(regular.purchasesGiftCards[0].deliveryEmail, undefined);
  const retry = await Order.findOneAndUpdate(
    { purchaseId: pid },
    {
      $set: {
        "fulfillment.email": { status: "failed", attempts: 1 },
        "fulfillment.notification": { status: "completed" },
        "fulfillment.crm": { status: "completed" },
      },
    },
    { new: true },
  );
  assert.equal((await (await call("GET")).json()).canResend, false);
  assert.equal((await call("PATCH", email)).status, 200);
  assert.equal((await call("PATCH", next)).status, 200);
  assert.equal(sent.length, 2);
  await require("../../services/gift-cards/gift-card-fulfillment.service").processGiftCardOrder(
    retry._id,
  );
  assert.equal(sent.length, 3);
  assert.equal(sent[2].purchase.sendEmail, next);
  assert.equal(
    (await Order.findById(retry._id)).fulfillment.email.status,
    "completed",
  );
  // A refund hold never consumes an automatic attempt or changes the existing status.
  const worker = require("../../services/gift-cards/gift-card-fulfillment.service");
  const statusRequest = (action, auth = admin) =>
    fetch(
      `http://127.0.0.1:${server.address().port}/restaurants/${rid}/purchases/${pid}/${action}`,
      {
        method: action === "delete" ? "DELETE" : "PUT",
        headers: auth ? { Authorization: "Bearer " + auth } : {},
      },
    );
  for (const action of ["use", "validate", "delete"])
    assert.equal((await statusRequest(action, null)).status, 403);
  assert.equal((await statusRequest("use", employee)).status, 200);
  assert.equal((await statusRequest("validate")).status, 200);
  const resetEmail = () =>
    Order.collection.updateOne(
      { purchaseId: pid },
      { $set: { "fulfillment.email": { status: "pending", attempts: 0 } } },
    );
  await Restaurant.collection.updateOne(
    { _id: rid },
    { $set: { "purchasesGiftCards.0.refundPending": true } },
  );
  assert.equal((await call("POST", next)).status, 409);
  assert.equal((await (await call("GET")).json()).canResend, false);
  await resetEmail();
  for (const action of ["use", "validate"]) {
    const res = await fetch(
      `http://127.0.0.1:${server.address().port}/restaurants/${rid}/purchases/${pid}/${action}`,
      { method: "PUT", headers: { Authorization: "Bearer " + admin } },
    );
    assert.equal(res.status, 404);
  }
  await worker.processGiftCardOrder(retry._id);
  assert.equal(sent.length, 3);
  assert.equal((await Order.findById(retry._id)).fulfillment.email.attempts, 0);
  await Restaurant.collection.updateOne(
    { _id: rid },
    { $unset: { "purchasesGiftCards.0.refundPending": 1 } },
  );
  await Order.collection.updateOne(
    { purchaseId: pid },
    { $set: { "fulfillment.email.nextRetryAt": null } },
  );
  await worker.processGiftCardOrder(retry._id);
  assert.equal(sent.length, 4);
  await resetEmail();
  await Restaurant.collection.updateOne(
    { _id: rid },
    {
      $set: {
        "purchasesGiftCards.0.status": "Archived",
        "purchasesGiftCards.0.refundedAt": new Date(),
      },
    },
  );
  await worker.processGiftCardOrder(retry._id);
  assert.equal(sent.length, 4);
  for (const action of ["use", "validate"])
    assert.equal((await statusRequest(action)).status, 404);
  assert.equal((await call("POST", next)).status, 409);
  assert.equal(
    (await Order.findById(retry._id)).fulfillment.email.status,
    "skipped",
  );
  await Restaurant.collection.updateOne(
    { _id: rid },
    { $unset: { "purchasesGiftCards.0.refundedAt": 1 } },
  );
  const giftId = oid();
  await Restaurant.collection.updateOne(
    { _id: rid },
    {
      $set: {
        name: "TEST",
        giftCards: [{ _id: giftId, value: 50, visible: true }],
      },
    },
  );
  for (const extra of [{}, { confirmEmail: " BUYER@example.test " }]) {
    const order =
      await require("../../services/gift-cards/gift-card-order.service").createGiftCardOrder(
        {
          checkoutId: randomUUID(),
          restaurantId: rid,
          giftId,
          customerData: {
            beneficiaryFirstName: "A",
            sendEmail: email,
            ...extra,
          },
        },
      );
    assert.equal(order.amount, 5000);
    const raw = await Order.collection.findOne({ _id: order._id });
    assert.equal(raw.customerData.confirmEmail, undefined);
  }
  for (const status of ["Used", "Expired", "Archived"]) {
    await Restaurant.collection.updateOne(
      { _id: rid },
      { $set: { "purchasesGiftCards.0.status": status } },
    );
    assert.equal((await (await call("GET")).json()).canResend, false);
    assert.equal((await call("POST", next)).status, 409);
  }
  await Restaurant.collection.updateOne(
    { _id: rid },
    { $set: { "purchasesGiftCards.0.status": "Valid" } },
  );
  for (const paymentStatus of ["pending", "failed", "canceled"]) {
    await Order.collection.updateOne(
      { purchaseId: pid },
      { $set: { paymentStatus } },
    );
    assert.equal((await (await call("GET")).json()).canResend, false);
    assert.equal((await call("POST", next)).status, 409);
  }
  const {
    createGiftCardOrder,
  } = require("../../services/gift-cards/gift-card-order.service");
  for (const confirmEmail of ["", next, null]) {
    await assert.rejects(
      createGiftCardOrder({
        checkoutId: randomUUID(),
        restaurantId: rid,
        giftId: oid(),
        customerData: {
          beneficiaryFirstName: "A",
          sendEmail: email,
          confirmEmail,
        },
      }),
      { code: "INVALID_CUSTOMER_DATA" },
    );
  }
});
