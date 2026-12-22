const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { Types } = require("mongoose");
const { isolate, measure } = require("./render-mongo.cjs");

test("SSE : droits frais par connexion et par heartbeat", {
  skip: !process.env.GUSTO_COMMERCIAL_TEST_MONGO_URI && "Replica set local requis",
}, async t => {
  const db = await isolate(t);
  const bus = require("../../services/shared/sse-bus.service");
  const venue = new Types.ObjectId(), owner = new Types.ObjectId();
  const employees = Array.from({ length: 10 }, () => new Types.ObjectId());
  const options = { employees: true, customers: true, reservations: true, take_away: true };
  await db.collection("owners").insertOne({ _id: owner, sessionVersion: 0 });
  await db.collection("employees").insertMany(employees.map(_id => ({
    _id, restaurants: [venue], restaurantProfiles: [{ restaurant: venue, options }],
  })));
  await db.collection("restaurants").insertOne({ _id: venue, owner_id: owner, employees, options });
  let handle, authenticate;
  bus.mountSseRoute({ get(path, auth, handler) { handle = handler; authenticate = auth; } });
  const restaurantId = String(venue);
  const expired = require("jsonwebtoken").sign({ role: "owner", id: String(owner) },
    process.env.JWT_SECRET, { expiresIn: -1 });
  const denied = { status(code) { this.code = code; return this; }, json() {} };
  await authenticate({ headers: { authorization: "Bearer " + expired } }, denied, assert.fail);
  assert.equal(denied.code, 403);
  await handle({ user: { role: "employee", id: String(employees[0]), restaurantId: String(new Types.ObjectId()) },
    params: { restaurantId } }, { ...denied, status(code) { assert.equal(code, 403); return this; } });
  async function connect(role, id) {
    const req = Object.assign(new EventEmitter(), {
      params: { restaurantId }, user: { role, id: String(id), restaurantId, sessionVersion: 0 },
    });
    const res = { locals: {}, set() {}, write() {}, end() { this.closed = true; } };
    const timer = t.mock.method(global, "setInterval", (callback, ms) => {
      assert.equal(ms, 25000);
      res.tick = callback;
    });
    try { await handle(req, res); } finally { timer.mock.restore(); }
    assert.ok(res.tick);
    return { req, res };
  }
  const a = await connect("owner", owner);
  const b = await connect("employee", employees[0]);
  const all = { planning: true, reservations: true, take_away: true, callsense: true };
  assert.deepEqual(b.res.locals.gustoEventModules, all);
  const admin = await measure("SSE owner", a.res.tick);
  const staff = await measure("SSE employee", b.res.tick);
  await db.collection("employees").updateOne({ _id: employees[0] }, {
    $set: { "restaurantProfiles.0.options.customers": false, "restaurantProfiles.0.options.employees": false },
  });
  await db.collection("restaurants").updateOne({ _id: venue }, { $set: { "options.take_away": false } });
  await Promise.all([a.res.tick(), b.res.tick()]);
  assert.deepEqual(a.res.locals.gustoEventModules, { ...all, take_away: false });
  assert.deepEqual(b.res.locals.gustoEventModules, { ...all, take_away: false, planning: false, callsense: false });
  b.req.emit("close");
  const c = await connect("employee", employees[0]);
  await db.collection("employees").updateOne({ _id: employees[0] }, { $inc: { sessionVersion: 1 } });
  await c.res.tick();
  assert.ok(c.res.closed);
  assert.equal(bus._clientsPerRestaurant.get(restaurantId).size, 1);
  await db.collection("owners").deleteOne({ _id: owner });
  await a.res.tick();
  assert.equal(bus._clientsPerRestaurant.size, 0);
  assert.ok(admin.reads <= 3 && staff.reads <= 5);
});

test("SSE diffusion : profils, ciblage RH, reconnexion et facturation admin", {
  skip: !process.env.GUSTO_COMMERCIAL_TEST_MONGO_URI && "Replica set local requis",
}, async t => {
  const db = await isolate(t);
  const jwt = require("jsonwebtoken");
  const bus = require("../../services/shared/sse-bus.service");
  const { signAdminToken } = require("../../middleware/authenticate-admin");
  const id = n => new Types.ObjectId(n.toString(16).padStart(24, "0"));
  const venue = id(1), other = id(2), owner = id(3);
  const admin = { _id: id(4), role: "admin", status: "ACTIVE", sessionVersion: 0 };
  const employees = Array.from({ length: 10 }, (_, i) => id(10 + i));
  const [manager, member, peer] = employees;
  const options = { employees: true, customers: true, reservations: true, take_away: true };
  await db.collection("admins").insertOne(admin);
  await db.collection("owners").insertOne({ _id: owner, sessionVersion: 0 });
  await db.collection("restaurants").insertOne({ _id: venue, owner_id: owner, employees, options });
  await db.collection("employees").insertMany(employees.map((_id, i) => ({
    _id, restaurants: [venue, other], restaurantProfiles: [
      { restaurant: other, options },
      { restaurant: venue, options: i === 0 ? options : i === 1 ? { take_away: true } : {} },
    ],
  })));
  const routes = new Map();
  const app = { get(path, auth, handle) { routes.set(path, { auth, handle }); } };
  bus.mountSseRoute(app);
  bus.mountAdminBillingSseRoute(app);
  const trace = [];
  async function connect(role, account) {
    const billing = role === "admin";
    const { auth, handle } = routes.get(billing ? "/api/admin/billing-events" : "/api/events/:restaurantId");
    const restaurantId = String(venue);
    const token = billing ? signAdminToken(admin) : jwt.sign({
      role, id: String(account), restaurantId, sessionVersion: 0,
    }, process.env.JWT_SECRET);
    const req = Object.assign(new EventEmitter(), {
      params: { restaurantId }, headers: { authorization: "Bearer " + token },
    });
    const lines = [];
    trace.push(lines);
    const res = Object.assign(new EventEmitter(), {
      locals: {}, set() {}, write(line) { lines.push(line); },
      end() { this.writableEnded = true; this.emit("close"); },
    });
    const timer = t.mock.method(global, "setInterval", (tick, ms) => {
      assert.equal(ms, 25000);
      res.tick = tick;
    });
    try {
      await measure("open " + role, () => auth(req, res, () => handle(req, res)));
    } finally { timer.mock.restore(); }
    assert.ok(res.tick);
    return { req, res, lines };
  }
  const a = await connect("owner", owner);
  const b = await connect("employee", manager);
  const c = await connect("employee", member);
  const d = await connect("employee", peer);
  const e = await connect("admin", admin._id);
  for (const [label, client] of Object.entries({ owner: a, manager: b, member: c, peer: d, billing: e })) {
    await measure("heartbeat " + label, client.res.tick);
  }
  const send = payload => bus.broadcastToRestaurant(venue, payload);
  const shifts = [{ note: "published" }, { note: "private", requiresPlanningPublication: true }];
  const events = [
    { type: "takeaway_created" }, { type: "callsense_status_changed" },
    { type: "reservation_arrival_updated" },
    { type: "reservation_updated", reservation: { arrivedAt: "arrival", arrivalRevision: 1, bankHold: { paymentIntentId: "hidden" } } },
    { type: "planning_state_changed" },
    { type: "planning_changed", employeeIds: [String(member)] },
    { type: "employee_updated", employee: { _id: String(member), shifts, restaurantProfiles: [{ shifts }] } },
    { type: "leave_request_updated", employeeId: String(member), shifts },
    { type: "notification", notification: { type: "leave_request_created" } },
    { type: "target", recipientEmployeeId: String(member) },
  ];
  events.forEach(send);
  bus.broadcastToRestaurant(other, { type: "other_venue" });
  bus.broadcastToRestaurant(bus.ADMIN_BILLING_CHANNEL, { type: "billing" });
  const payloads = client => client.lines.filter(line => line.startsWith("data:")).map(line => JSON.parse(line.slice(6)));
  assert.deepEqual(payloads(a), events.slice(0, -1));
  assert.deepEqual(payloads(b), payloads(a));
  assert.deepEqual(payloads(c).map(p => p.type), [
    "takeaway_created", "reservation_updated", "planning_changed", "employee_updated", "leave_request_updated", "target",
  ]);
  assert.deepEqual(payloads(c)[2], { type: "planning_changed" });
  assert.deepEqual(payloads(d).map(p => p.type), ["reservation_updated", "employee_updated"]);
  assert.doesNotMatch(c.lines.join(""), /private|arrival|hidden/);
  assert.doesNotMatch(d.lines.join(""), /private|published|restaurantProfiles|arrival|hidden/);
  assert.deepEqual(payloads(e), [{ type: "billing" }]);
  await db.collection("restaurants").updateOne({ _id: venue }, { $set: { "options.customers": false },
    $pull: { employees: member } });
  await Promise.all([a.res.tick(), b.res.tick(), c.res.tick()]);
  send(events[1]);
  send(events[0]);
  assert.equal(payloads(a).length, 11); // Owners retain CallSense access.
  assert.equal(payloads(b).length, 10);
  assert.equal(payloads(c).length, 6);
  c.req.emit("close");
  const reconnect = await connect("employee", member);
  assert.equal(reconnect.res.locals.gustoEventModules.take_away, false);
  await db.collection("employees").updateOne({ _id: member }, { $pull: { restaurants: venue } });
  await db.collection("admins").updateOne({ _id: admin._id }, { $inc: { sessionVersion: 1 } });
  await Promise.all([reconnect.res.tick(), e.res.tick()]);
  for (const client of [reconnect, e]) {
    assert.ok(client.res.writableEnded);
    assert.match(client.lines.at(-1), /auth_error/);
  }
  for (const client of [a, b, d]) client.req.emit("close");
  assert.equal(bus._clientsPerRestaurant.size, 0);
  console.log("SSE trace", require("node:crypto").createHash("sha256").update(JSON.stringify(trace)).digest("hex"));
});
