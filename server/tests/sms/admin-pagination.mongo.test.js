const test = require("node:test");
const assert = require("node:assert/strict");
const {
  Types: { ObjectId },
} = require("mongoose");
const { isolate } = require("../shared/render-mongo.cjs");

test(
  "SMS admin : pages, filtres, détail, synthèse et périodes",
  {
    skip:
      !process.env.GUSTO_COMMERCIAL_TEST_MONGO_URI &&
      "Replica set local requis",
  },
  async (t) => {
    const db = await isolate(t);
    const app = require("express")();
    const auth = require("../../middleware/authenticate-admin");
    app.use(require("../../routes/admin/sms-reminders.routes"));
    const admin = { _id: new ObjectId(), role: "admin" };
    await db.collection("admins").insertOne(admin);
    const token = auth.signAdminToken(admin);
    const server = app.listen(0, "127.0.0.1");
    await require("node:events").once(server, "listening");
    t.after(() => server.close());
    const url = "http://127.0.0.1:" + server.address().port + "/admin/sms/";
    const read = async (path, status = 200) => {
      const res = await fetch(url + path, {
        headers: { Authorization: "Bearer " + token },
      });
      assert.equal(res.status, status, path);
      return res.json();
    };
    assert.equal((await fetch(url + "jobs")).status, 403);
    const restaurantId = new ObjectId(),
      other = new ObjectId(),
      now = new Date();
    await db.collection("restaurants").insertMany(
      [restaurantId, other].map((_id, i) => ({
        _id,
        name: "Test " + i,
        options: { sms_reminders: true },
      })),
    );
    const jobs = Array.from({ length: 260 }, (_, i) => ({
      _id: new ObjectId(),
      restaurantId: i === 0 ? other : restaurantId,
      reservationId: new ObjectId(),
      occurrenceKey: String(i),
      type: "reservation_reminder",
      scheduledAt: now,
      createdAt: now,
      status: i % 2 ? "delivered" : "scheduled",
      ...(i % 2 ? { sentAt: now, acceptedAt: now, deliveredAt: now } : {}),
      phone: "private",
      message: "private",
    }));
    await db.collection("smsjobs").insertMany(jobs);
    const first = await read("jobs");
    assert.equal(first.jobs.length, 25);
    assert.equal(first.pagination.total, 260);
    const second = await read("jobs?page=2");
    assert.equal(
      new Set([...first.jobs, ...second.jobs].map((j) => j._id)).size,
      50,
    );
    const filtered = await read(
      "jobs?statuses=failed,delivered&restaurantId=" + restaurantId,
    );
    assert.equal(filtered.pagination.total, 130);
    assert.equal(filtered.statusCounts.scheduled, 129);
    assert.equal((await read("jobs?statuses=")).pagination.total, 0);
    assert.equal(
      (await read("jobs?search=" + jobs[0].reservationId)).pagination.total,
      1,
    );
    await read("jobs?statuses=wrong", 400);
    await read("jobs?page=-1", 400);
    await read("jobs?from=2026-02-31", 400);
    const detail = await read("jobs/" + jobs[0]._id);
    assert.equal(detail.job.phone, undefined);
    assert.equal(detail.job.message, undefined);
    const summary = await read("summary");
    assert.equal(summary.sent, 130);
    assert.equal(summary.active, 2);
    assert.equal(summary.scheduled, 130);
    // Une livraison en échec après acceptation ne compte que dans les échecs.
    await db
      .collection("smsjobs")
      .updateOne(
        { _id: jobs[1]._id },
        { $set: { status: "failed", failedAt: now } },
      );
    const updated = await read("summary?restaurantId=" + restaurantId);
    assert.equal(updated.sent, 129);
    assert.equal(updated.failed, 1);
    assert.equal(updated.active, 1);
    assert.equal((await read("jobs?incidents=1")).pagination.total, 1);
    const period = {
      restaurantId,
      stripeSubscriptionId: "test",
      periodStart: new Date(+now - 100000),
      periodEnd: new Date(+now + 100000),
      includedCredits: 100,
      consumedCredits: 108,
      overageCredits: 8,
      overageAmount: 0.8,
    };
    await db.collection("smsusageperiods").insertMany([
      period,
      {
        ...period,
        _id: new ObjectId(),
        periodStart: new Date(+now - 300000),
        periodEnd: new Date(+now - 100000),
      },
    ]);
    const { usage } = await read("usage");
    assert.equal(usage.length, 2);
    assert.equal(usage[1].consumedCredits, 0);
    assert.equal(usage[0].overageCredits, 8);
    assert.equal(usage[0].stripeSubscriptionId, undefined);
    assert.equal((await read("usage?period=history")).usage.length, 1);
  },
);
