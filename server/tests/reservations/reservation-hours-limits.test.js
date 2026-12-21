const test = require("node:test");
const assert = require("node:assert/strict");
const { reconcile } = require("../../services/reservations/reservation-hours-limits.service");

const closed = { isClosed: true, hours: [] };
const service = (open, close) => ({ open, close });
const lunch = { hours: [service("12:00", "14:00")] };
const late = { hours: [service("19:00", "02:00")] };
const limits = ["02:00", "12:00", "12:15", "12:30", "19:00"].map((time, i) =>
  ({ day: 0, time, maxCovers: [4, 8, 6, 10, 12][i] }));
const tuesday = { day: 1, time: "03:00", maxCovers: 5 };
const settings = { same_hours_as_restaurant: true, interval: 15,
  slot_cover_limits: [...limits, tuesday] };
const restaurant = { opening_hours: [closed, lunch], reservationsSettings: settings };

test("ouverture, réduction, extension, fermeture, service de nuit", () => {
  const change = (before, after) => reconcile(
    { ...restaurant, opening_hours: [before, lunch] }, [after, lunch], settings);
  const expected = [...limits.slice(1, 4), tuesday];
  assert.deepEqual(change(closed, lunch).limits, expected);
  assert.deepEqual(change({ hours: [...lunch.hours, ...late.hours] }, lunch).limits, expected);
  assert.deepEqual(change({ hours: [service("12:15", "12:30")] }, lunch).limits, expected);
  assert.deepEqual(change(lunch, late).limits, [limits[0], limits[4], tuesday]);
  assert.equal(change(lunch, closed).removed, 0);
  assert.equal(change(lunch, lunch).removed, 0);
  assert.equal(change(lunch, { hours: [service("12:00", "13:00"), service("13:00", "14:00")] }).removed, 0);
  assert.deepEqual(change(closed, { hours: [service("12:15", "12:30")] }).limits,
    [limits[2], limits[3], tuesday]);
  assert.deepEqual(change(closed, { hours: [service("12:05", "14:05")] }).limits, [tuesday]);
});

test("source, ordre des services, exceptions et intervalle seul", () => {
  const specific = { ...settings, same_hours_as_restaurant: false, reservation_hours: [lunch, lunch] };
  assert.equal(reconcile(restaurant, restaurant.opening_hours, specific).removed, 2);
  assert.equal(reconcile({ ...restaurant, reservationsSettings: specific }, [late, lunch], specific).removed, 0);
  assert.equal(reconcile(restaurant, restaurant.opening_hours, {
    ...settings, interval: 60, exceptional_openings: [lunch],
  }).removed, 0);
  const hours = [...lunch.hours, ...late.hours];
  assert.equal(reconcile({ ...restaurant, opening_hours: [{ hours }, lunch] },
    [{ hours: [...hours].reverse() }, lunch], settings).removed, 0);
});

test("une règle globale reste intacte pour les autres jours sans réactivation implicite", () => {
  const global = { time: "19:00", maxCovers: 10, day: null };
  for (const entries of [[global], [global, limits[4]]]) {
    const result = reconcile(restaurant, [lunch, lunch], { ...settings, slot_cover_limits: entries });
    assert.equal(result.removed, 1);
    assert.deepEqual(result.limits, [global, { ...entries.at(-1), active: false, day: 0 }]);
  }
});
