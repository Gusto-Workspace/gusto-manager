const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const express = require("express");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

const uri = process.env.GUSTO_COMMERCIAL_TEST_MONGO_URI;
test("les URL de réservation suivent la configuration enregistrée dans MongoDB", {
  skip: !uri && "Replica set local requis",
}, async (t) => {
  const { mongoUri, messages } = require("../commercial/isolated-environment.cjs");
  process.env.BREVO_API_KEY = "fixture-reservation-origin";
  process.env.ENCRYPTION_SECRET = require("node:crypto").randomBytes(16).toString("hex");
  const stripeModule = require.resolve("stripe");
  const fixtureStripe = require(stripeModule);
  require.cache[stripeModule].exports = function Stripe() { return fixtureStripe(); };
  const dbName = "gusto_commercial_origin_" + new mongoose.Types.ObjectId();
  await mongoose.connect(mongoUri, { dbName, serverSelectionTimeoutMS: 5000 });
  let server, verified = false;
  t.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    try {
      if (verified) await mongoose.connection.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  assert.equal(hello.me, new URL(mongoUri).host);
  assert.equal(hello.setName, "gustoCommercialRecette");
  assert.equal(mongoose.connection.db.databaseName, dbName);
  verified = true;

  require("../../models/menu.model");
  const Restaurant = require("../../models/restaurant.model");
  const Owner = require("../../models/owner.model");
  const Admin = require("../../models/admin.model");
  const Reservation = require("../../models/reservation.model");
  const { signAdminToken } = require("../../middleware/authenticate-admin");
  const { encryptApiKey } = require("../../services/shared/encryption.service");
  const { createReservationManageToken } = require("../../services/reservations/reservation-manage-token.service");
  const reservations = require("../../routes/reservations.routes");
  const sendReminders = require("../../services/cron-job/reservation-reminders.service");
  const ownerId = new mongoose.Types.ObjectId();
  const adminId = new mongoose.Types.ObjectId();
  await Owner.collection.insertOne({
    _id: ownerId, firstname: "Test", lastname: "Fictif", email: "owner@example.invalid",
    password: "unused", phoneNumber: "0102030405", restaurants: [], stripeCustomerId: "cus_fixture",
  });
  const admin = { _id: adminId, role: "admin", status: "ACTIVE", sessionVersion: 0 };
  await Admin.collection.insertOne(admin);
  const adminToken = signAdminToken(admin);

  const app = express();
  app.use(express.json(), reservations, require("../../routes/admin/restaurants.routes"));
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "https://booking.example";
  const website = "https://restaurant.example";
  const restaurantData = {
    name: "Restaurant de recette", website, phone: "0102030405", email: "restaurant@example.invalid",
    address: { line1: "1 rue de Test", zipCode: "75001", city: "Paris" },
    options: { reservations: true },
    opening_hours: ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"]
      .map((day) => ({ day, hours: [{ open: "18:00", close: "23:00" }] })),
  };
  async function request(path, { method = "POST", body, token, status } = {}) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${json.message || ""}`);
    return json;
  }
  const create = (value, status = 201, token = adminToken) => request("/admin/add-restaurant", {
    token, status, body: { restaurantData: { ...restaurantData, ...value }, existingOwnerId: String(ownerId) },
  });
  await create({ reservationOrigin: `${origin}/reservations` }, 400);
  const { restaurant } = await create({ reservationOrigin: " https://BOOKING.example/ " });
  const id = restaurant._id;
  assert.equal(restaurant.reservationOrigin, origin);
  const ownerToken = jwt.sign({ role: "owner", id: String(ownerId), restaurantId: id }, process.env.JWT_SECRET);
  const employeeToken = jwt.sign({ role: "employee", id: String(new mongoose.Types.ObjectId()), restaurantId: id }, process.env.JWT_SECRET);
  const edit = (value, status = 200, token = adminToken) => request(`/admin/restaurants/${id}`, {
    method: "PUT", token, status, body: { restaurantData: { ...restaurantData, ...value }, existingOwnerId: String(ownerId) },
  });
  await edit({ reservationOrigin: "https://changed.example" }, 403, ownerToken);
  await edit({ reservationOrigin: "https://changed.example" }, 403, employeeToken);
  await edit({ reservationOrigin: "https://changed.example" });
  assert.equal((await Restaurant.findById(id)).reservationOrigin, "https://changed.example");
  await edit({ reservationOrigin: "http://changed.example" }, 400);
  await edit({});
  assert.equal((await Restaurant.findById(id)).reservationOrigin, "https://changed.example");
  await edit({ reservationOrigin: "" });
  assert.equal((await Restaurant.findById(id)).reservationOrigin, undefined);
  await edit({ reservationOrigin: origin });

  await Restaurant.updateOne({ _id: id }, {
    $set: {
      stripeSecretKey: encryptApiKey("fixture-key"),
      "reservationsSettings.auto_accept": true,
      "reservationsSettings.bank_hold": { enabled: true, min_guests: 2, amount_per_person: 10 },
      "reservationsSettings.waitlist": { enabled: true, public_enabled: true, auto_promote_enabled: true },
    },
  });

  const date = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const fixture = {
    reservationDate: date, reservationTime: "19:00", numberOfGuests: 2,
    customerFirstName: "Test", customerLastName: "Fictif", customerEmail: "guest@example.invalid",
  };
  const submit = (body, status = 200) => request(`/restaurants/${id}/reservations`, { body: { ...fixture, ...body }, status });
  await submit({ idempotencyKey: "bad", returnUrl: website }, 400);
  assert.equal(await Reservation.countDocuments({ restaurant_id: id }), 0);
  const pending = await submit({ idempotencyKey: "public", returnUrl: `${origin}/reservations` });
  const cardPath = (reservationId) => `/reservations/${reservationId}/bank-hold`;
  assert.equal(pending.redirectUrl, origin + cardPath(pending.reservationId));
  assert.equal((await submit({ idempotencyKey: "public", returnUrl: origin })).redirectUrl, pending.redirectUrl);
  await submit({ idempotencyKey: "public", returnUrl: website }, 400);
  const retry = (baseUrl, status = 200) => request(cardPath(pending.reservationId) + "/retry", { body: { baseUrl }, status });
  assert.equal((await retry(origin)).url, pending.redirectUrl);
  await retry(website, 400);

  await request(`/dashboard/restaurants/${id}/reservations`, {
    token: ownerToken, body: { ...fixture, requestBankHold: true, returnUrl: website }, status: 400,
  });
  const dashboard = await request(`/dashboard/restaurants/${id}/reservations`, {
    token: ownerToken, body: { ...fixture, reservationTime: "19:30", requestBankHold: true }, status: 201,
  });
  assert.equal(dashboard.redirectUrl, origin + cardPath(dashboard.reservationId));
  assert.ok(messages.some((message) => message.htmlContent.includes(dashboard.redirectUrl)));

  const confirmed = await submit({ reservationTime: "20:00", numberOfGuests: 1, returnUrl: origin }, 201);
  const confirmedId = confirmed.reservation._id;
  const manage = `/reservations/${confirmedId}`;
  const manageUrl = `${origin}${manage}/manage?token=`;
  for (let attempt = 0; attempt < 20 && !messages.some((message) => message.htmlContent.includes(manageUrl)); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(messages.some((message) => message.htmlContent.includes(manageUrl)));
  messages.length = 0;
  await Reservation.updateOne({ _id: confirmedId }, { $set: { reminder24hDueAt: new Date() } });
  await sendReminders();
  assert.ok(messages.some((message) => message.htmlContent.includes(manageUrl)));

  const token = createReservationManageToken(confirmedId);
  const moved = await request(`${manage}?token=${encodeURIComponent(token)}`, {
    method: "PUT", body: { numberOfGuests: 2, reservationTime: "20:30" }, status: 200,
  });
  assert.equal(moved.redirectUrl, origin + cardPath(confirmedId));
  assert.ok(messages.some((message) => message.htmlContent.includes(moved.redirectUrl)));

  const waiting = await Reservation.create({
    ...fixture, reservationDate: new Date(date), reservationTime: "21:00", restaurant_id: id, status: "Waitlist",
  });
  const promotion = await reservations.triggerWaitlistAutoPromotionForReservationSlot(waiting);
  assert.equal(promotion.promoted, true, JSON.stringify(promotion));
  const offer = messages.at(-1).htmlContent.match(/href="([^"]+\/waitlist-offer\/[^"]+)"/);
  const offerUrl = new URL(offer[1]);
  assert.equal(offerUrl.origin, origin);
  const offerToken = offerUrl.pathname.split("/").at(-1);
  const accepted = await request(`/reservations/waitlist-offers/${offerToken}/accept`, { status: 200 });
  assert.equal(accepted.redirectUrl, origin + cardPath(waiting._id));

  await edit({ reservationOrigin: "https://localhost:8006" });
  const delayed = await submit({
    reservationDate: new Date(Date.now() + 8 * 86400000).toISOString().slice(0, 10),
    idempotencyKey: "delayed-local",
    returnUrl: "http://localhost:8006/reservations",
  });
  assert.equal(delayed.redirectUrl, "http://localhost:8006" + cardPath(delayed.reservationId));
  assert.equal((await Reservation.findById(delayed.reservationId)).bankHold.flow, "scheduled");

  await edit({ reservationOrigin: "" });
  assert.equal((await retry("https://legacy.example")).url, "https://legacy.example" + cardPath(pending.reservationId));
  assert.equal((await submit({ idempotencyKey: "public", returnUrl: website })).redirectUrl, website + cardPath(pending.reservationId));

  await Restaurant.updateOne({ _id: id }, { $set: { "reservationsSettings.auto_accept": false } });
  const manual = await submit({ numberOfGuests: 1 }, 201);
  assert.equal(manual.reservation.status, "Pending");
  await request(`/restaurants/${id}/reservations/${manual.reservation._id}/status`, {
    method: "PUT", token: ownerToken, body: { status: "Confirmed" }, status: 200,
  });
  assert.ok(messages.some((message) => message.htmlContent.includes(`${website}/reservations/${manual.reservation._id}/manage?token=`)));
});
