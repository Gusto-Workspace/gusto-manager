const test = require("node:test");
const assert = require("node:assert/strict");
const { Types } = require("mongoose");
const { isolate, measure } = require("./render-mongo.cjs");

test("Workers périodiques sur replica set TEST", {
  skip: !process.env.GUSTO_COMMERCIAL_TEST_MONGO_URI && "Replica set local requis",
}, async t => {
  const db = await isolate(t);
  const { messages, emailFixture } = require("../commercial/isolated-environment.cjs");
  const Reservation = require("../../models/reservation.model");
  const Restaurant = require("../../models/restaurant.model");
  const venues = [60, 120].map(minutes => ({
    _id: new Types.ObjectId(), name: "Test", reservationsSettings: {
      deletion_duration: true, deletion_duration_minutes: minutes,
    },
  }));
  await Restaurant.collection.insertMany(venues);
  await Reservation.init();
  const restaurant_id = venues[0]._id;
  const ago = minutes => new Date(Date.now() - minutes * 60000);

  await t.test("rappel invalide : pas de verrou, reprise après correction et erreur temporaire", async () => {
    process.env.BREVO_API_KEY = "fixture";
    const run = require("../../services/cron-job/reservation-reminders.service");
    const id = new Types.ObjectId();
    await Reservation.collection.insertOne({
      _id: id, restaurant_id, status: "Confirmed", reminder24hDueAt: ago(80),
      customerEmail: "invalide", reservationTime: "19:00", reservationDate: ago(-1440),
    });
    const stats = await measure("reminder invalid", run);
    assert.equal(messages.length, 0);
    await Reservation.collection.updateOne({ _id: id }, { $set: { customerEmail: " test@example.invalid " } });
    emailFixture.fail = true;
    try { await run(); } finally { emailFixture.fail = false; }
    assert.equal((await Reservation.findById(id)).reminder24hSentAt, null);
    await Promise.all([run(), run()]);
    assert.equal(messages.length, 1);
    assert.ok((await Reservation.findById(id)).reminder24hSentAt);
    assert.equal(stats.writes, 0);
    const batch = Array.from({ length: 51 }, (_, i) => ({
      restaurant_id, status: "Confirmed", reminder24hDueAt: ago(90 - i),
      reservationTime: "19:00", reservationDate: ago(-1440),
      customerEmail: i === 50 ? "valid@example.invalid" : "invalide",
    }));
    await Reservation.collection.insertMany(batch);
    await run();
    assert.equal(messages.length, 2);
  });

  await t.test("deux durées de conservation, mêmes échéances, cinq recherches", async () => {
    const run = require("../../services/cron-job/reservation-lifecycle.service");
    const rows = venues.map(v => ({
      _id: new Types.ObjectId(), restaurant_id: v._id, status: "Canceled", canceledAt: ago(90),
    }));
    await Reservation.collection.insertMany(rows);
    await run();
    assert.equal(await Reservation.exists({ _id: rows[0]._id }), null);
    assert.ok(await Reservation.exists({ _id: rows[1]._id }));
    const stats = await measure("lifecycle", run);
    assert.ok(stats.reads <= 13);
  });

  await t.test("CRM : aucune reprise à vide pour une annulation en ligne non réglée", async () => {
    require("../../models/owner.model");
    require("../../models/employee.model");
    const { replayPendingTakeAwayEffects } = require("../../services/take-away/take-away.service");
    const orders = db.collection("takeawayorders");
    const row = {
      _id: new Types.ObjectId(), restaurant_id, customer: new Types.ObjectId(),
      securityVersion: 1, financialVersion: 1, source: "public", paymentMethod: "online",
      paymentStatus: "failed", status: "canceled", pendingCrmPrevStatus: "pending",
      pendingCrmNextStatus: "canceled", crmRecordedAt: null,
      pendingCrmAdjustmentIds: ["test-adjustment"],
    };
    await orders.insertOne(row);
    const stats = await measure("CRM unpaid", replayPendingTakeAwayEffects);
    assert.deepEqual(await orders.findOne({ _id: row._id }), row);
    assert.equal(stats.reads, 1);
    await orders.updateOne({ _id: row._id }, { $set: { crmRecordedAt: new Date() } });
    const replay = await replayPendingTakeAwayEffects();
    assert.equal(replay.checked, 1);
    assert.equal((await orders.findOne({ _id: row._id })).pendingCrmNextStatus, "");
    assert.equal((await replayPendingTakeAwayEffects()).checked, 0);
  });

  await t.test("CallSense : pas de vérification des index à vide, contrôle obligatoire dès activation", async () => {
    const { runWorker } = require("../../services/callsense/callsense-metering.service");
    const Consumption = require("../../models/callsense/callsense-consumption.model");
    await Consumption.init();
    const stats = await measure("CallSense idle", runWorker);
    await db.collection("callsenseconfigs").insertOne({
      restaurantId: restaurant_id, commercial: { meteringFrom: ago(5), meteringEnabled: true },
      managedByOnboarding: true, provisioningStatus: "ready_for_test",
    });
    const active = await measure("CallSense configured", runWorker);
    assert.equal(active.reads, 2);
    assert.equal(stats.reads, 1);
    await Consumption.collection.dropIndex("identifier_1");
    await assert.rejects(runWorker(), /Index uniques/);
  });
});
