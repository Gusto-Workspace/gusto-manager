const test = require("node:test");
const assert = require("node:assert/strict");
const { Types } = require("mongoose");
const { isolate, measure } = require("../shared/render-mongo.cjs");

test("SMS : 2 restaurants, 24 réservations, 14 rappels stables", {
  skip: !process.env.GUSTO_COMMERCIAL_TEST_MONGO_URI && "Replica set local requis",
}, async t => {
  const db = await isolate(t);
  const { runSmsReminderWorker, syncAllFutureSmsJobs, syncReservationSmsJob } = require("../../services/sms/sms-reminder.service");
  const Job = require("../../models/sms-job.model");
  const venues = [0, 1].map(() => ({
    _id: new Types.ObjectId(), options: { sms_reminders: true },
    reservationsSettings: { smsReminder: { enabled: true, delayMinutes: 1440, deliveryMode: "eco" } },
  }));
  const reservationDate = new Date(Date.now() + 2 * 86400000);
  const bookings = venues.flatMap(({ _id }) => Array.from({ length: 12 }, (_, i) => ({
    _id: new Types.ObjectId(), restaurant_id: _id, reservationDate, reservationTime: "19:00",
    status: "Confirmed", customerEmail: i < 7 ? "" : "test@example.invalid",
  })));
  await db.collection("restaurants").insertMany(venues);
  const reservations = db.collection("reservations");
  await reservations.insertMany(bookings);
  await Job.init();
  await runSmsReminderWorker();
  const snapshot = () => Job.find().sort("_id").select("status updatedAt").lean();
  const before = await snapshot();
  assert.equal(before.length, 24);
  assert.equal(before.filter(j => j.status === "scheduled").length, 14);
  const stats = await measure("SMS x3", async () => {
    for (let i = 0; i < 3; i++) await runSmsReminderWorker();
  });
  assert.deepEqual(await snapshot(), before);
  assert.ok(stats.reads <= 60 && stats.writes <= 12);

  const first = { reservationId: bookings[0]._id };
  const old = await Job.findOne(first);
  await reservations.updateOne({ _id: first.reservationId }, { $set: { reservationTime: "20:00" } });
  await Promise.all([syncAllFutureSmsJobs(), syncAllFutureSmsJobs()]);
  assert.equal((await Job.findById(old._id)).status, "cancelled");
  assert.equal(await Job.countDocuments({ ...first, status: "scheduled" }), 1);
  const next = await Job.findOne({ ...first, status: "scheduled" });
  await db.collection("restaurants").updateOne({ _id: venues[0]._id }, { $set: { "reservationsSettings.smsReminder.delayMinutes": 1380 } });
  await syncAllFutureSmsJobs({ force: true });
  assert.equal(+(await Job.findById(next._id)).scheduledAt, +next.scheduledAt + 3600000);
  await reservations.updateOne({ _id: first.reservationId }, { $set: { status: "Canceled" } });
  await runSmsReminderWorker();
  assert.equal((await Job.findById(next._id)).status, "cancelled");
  assert.equal(await Job.countDocuments({ restaurantId: venues[1]._id, status: "scheduled" }), 7);
  // The competing worker inserted and claimed the occurrence after our batch read.
  const booking = bookings[12];
  for (const [status, skipReason] of [["processing", ""], ["cancelled", "module_disabled"]]) {
    const job = await Job.findOneAndUpdate({ reservationId: booking._id },
      { $set: { status, skipReason } }, { new: true });
    await syncReservationSmsJob(booking, venues[1], new Date(), { jobs: [], force: true });
    const preserved = await Job.findById(job._id);
    assert.equal(preserved.status, status);
    assert.equal(+preserved.updatedAt, +job.updatedAt);
  }
});
