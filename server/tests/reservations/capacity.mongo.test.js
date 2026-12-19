const test = require("node:test");
const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const mongoose = require("mongoose");
const uri = process.env.GUSTO_COMMERCIAL_TEST_MONGO_URI;
const ObjectId = mongoose.Types.ObjectId;

function nextMessage(child, match = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(fail, 30000);
    function cleanup() {
      clearTimeout(timer);
      child.off("message", receive);
      child.off("exit", fail);
    }
    function fail() {
      cleanup();
      reject(
        new Error(
          "Timed out or API terminated before the expected IPC message",
        ),
      );
    }
    function receive(message) {
      if (!match(message)) return;
      cleanup();
      resolve(message);
    }
    child.on("message", receive);
    child.once("exit", fail);
  });
}

test(
  "capacity across two Express processes",
  { skip: !uri && "Local replica set required" },
  async (t) => {
    assert.equal(process.env.NODE_ENV, "test");
    assert.match(
      uri,
      /^mongodb:\/\/127\.0\.0\.1:\d+\/gusto_commercial_\w+\?replicaSet=gustoCommercialRecette$/,
    );
    const dbName = "gusto_commercial_capacity_" + new ObjectId();
    await mongoose.connect(uri, { dbName });
    const db = mongoose.connection.db;
    const hello = await db.admin().command({ hello: 1 });
    assert.equal(hello.me, new URL(uri).host);
    assert.equal(hello.setName, "gustoCommercialRecette");
    const children = [];
    t.after(async () => {
      for (const child of children)
        if (child.exitCode == null && !child.signalCode) child.kill();
      await db.dropDatabase();
      await mongoose.disconnect();
    });
    async function instance() {
      const child = fork(require.resolve("./capacity-instance.cjs"), [dbName]);
      children.push(child);
      const { port } = await nextMessage(child);
      return { child, url: "http://127.0.0.1:" + port };
    }
    const [a, b] = await Promise.all([instance(), instance()]);
    const date = new Date(Date.now() + 4 * 86400000).toISOString().slice(0, 10);
    const reservations = db.collection("reservations");
    const locks = require("../../models/reservation-day-lock.model").collection;
    async function fixture(mode, auto = false) {
      const id = new ObjectId();
      const settings = {
        same_hours_as_restaurant: true,
        interval: 15,
        auto_accept: auto,
        manage_disponibilities: false,
        slot_cover_limits:
          mode === "service"
            ? []
            : [{ time: "12:15", maxCovers: 8, active: true }],
        max_covers_lunch: mode === "slot" ? null : 20,
      };
      await db.collection("restaurants").insertOne({
        _id: id,
        name: "Fixture",
        options: { reservations: true },
        reservationsSettings: settings,
        opening_hours: [
          "Lundi",
          "Mardi",
          "Mercredi",
          "Jeudi",
          "Vendredi",
          "Samedi",
          "Dimanche",
        ].map((day) => ({
          day,
          hours: [
            { open: "12:00", close: "14:00" },
            { open: "19:00", close: "22:00" },
          ],
        })),
      });
      const filter = { restaurant_id: id };
      const times = mode === "slot" ? ["12:15"] : ["12:00", "12:15", "12:30"];
      await reservations.insertMany(
        times.map((reservationTime) => ({
          ...filter,
          reservationTime,
          reservationDate: new Date(date),
          numberOfGuests: 6,
          status: reservationTime === "12:00" ? "Confirmed" : "Pending",
        })),
      );
      const path = "/restaurants/" + id + "/reservations";
      const post = async (server, name) => {
        const result = await fetch(server.url + path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            customerFirstName: "Test",
            customerLastName: name,
            reservationDate: date,
            reservationTime: "12:15",
            numberOfGuests: 2,
          }),
        });
        return result.status;
      };
      async function verify(label, codes, added = 1) {
        const rows = await reservations.find(filter).toArray();
        const sum = (list) => list.reduce((n, r) => n + r.numberOfGuests, 0);
        const slot = sum(rows.filter((r) => r.reservationTime === "12:15"));
        const total = sum(rows);
        console.log({ mode, label, codes, slot, total });
        assert.equal(slot, 6 + added * 2);
        assert.equal(total, times.length * 6 + added * 2);
        assert.equal(rows.length, times.length + added);
        assert.equal(codes.filter((code) => code === 201).length, added);
        if (added)
          assert.equal(
            rows.find((r) => r.numberOfGuests === 2).status,
            auto ? "Confirmed" : "Pending",
          );
        const usage = await (
          await fetch(
            b.url + "/public" + path + "?from=" + date + "&to=" + date,
          )
        ).json();
        assert.equal(usage.serviceCoverUsage[0].lunch, total);
        assert.equal(
          usage.slotCoverUsage.find((r) => r.time === "12:15").covers,
          slot,
        );
      }
      return { post, verify, filter };
    }

    for (const mode of ["slot", "service", "both"]) {
      for (const auto of [false, true])
        await t.test(mode + " concurrent auto=" + auto, async () => {
          const { post, verify } = await fixture(mode, auto);
          const codes = await Promise.all(
            [a, b, a, b].map((s, i) => post(s, "Guest" + i)),
          );
          await verify("parallel", codes);
          assert.deepEqual(codes.sort(), [201, 409, 409, 409]);
        });
    }
    const delays =
      process.env.GUSTO_CAPACITY_SLOW === "1" ? [12000, 30000, 60000] : [300];
    await t.test("lease takeover", { concurrency: true }, async (group) => {
      const checks = [];
      for (const ms of delays)
        for (const mode of ["slot", "service", "both"]) {
          checks.push(
            group.test(mode + " " + ms, async () => {
              const { post, verify, filter } = await fixture(mode);
              const waiting = nextMessage(
                a.child,
                (msg) => msg.waiting === String(filter.restaurant_id),
              );
              const first = post(a, "Delay" + ms);
              await waiting;
              if (ms < 10000)
                await locks.updateOne(filter, {
                  $set: { lockedUntil: new Date(0) },
                });
              else await delay(10300);
              const second = await post(b, "Second");
              const codes = [await first, second];
              await verify(ms, codes);
              assert.deepEqual(codes, [409, 201]);
            }),
          );
        }
      await Promise.all(checks);
    });
    await t.test("expired without successor", async () => {
      const { post, verify, filter } = await fixture("both");
      const waiting = nextMessage(a.child);
      const first = post(a, "Delay300");
      await waiting;
      await locks.updateOne(filter, { $set: { lockedUntil: new Date(0) } });
      const code = await first;
      assert.equal(code, 409);
      await verify("expired", [code], 0);
    });
    await t.test("takeover after Mongo insert but before commit", async () => {
      const { post, verify, filter } = await fixture("both");
      const waiting = nextMessage(a.child);
      const first = post(a, "Takeover");
      const { inserted } = await waiting;
      assert.ok(inserted);
      await locks.updateOne(filter, {
        $set: {
          owner: "replacement",
          lockedUntil: new Date(Date.now() + 10000),
        },
      });
      a.child.send("resume");
      const code = await first;
      assert.equal(code, 409);
      await verify("replaced", [code], 0);
      assert.equal((await locks.findOne(filter)).owner, "replacement");
    });
    await t.test("rollback after insert", async () => {
      const { post, verify } = await fixture("both");
      await verify("fault", [await post(a, "Fault")], 0);
      await verify("retry", [await post(b, "Retry")]);
    });
    await t.test("dead process", async () => {
      const { post, verify, filter } = await fixture("both");
      const waiting = nextMessage(a.child);
      const interrupted = post(a, "Interrupt").catch(() => 0);
      await waiting;
      a.child.kill("SIGKILL");
      assert.equal(await interrupted, 0);
      await verify("killed", [], 0);
      const lock = await locks.findOne(filter);
      await delay(Math.max(0, lock.lockedUntil - Date.now() + 50));
      await verify("recovery", [await post(b, "Recovery")]);
    });
  },
);
