const test = require("node:test");
const assert = require("node:assert/strict");
const {
  holdApplies,
  validSchedule,
} = require("../../services/reservations/bank-hold-schedule.service");
const schedule = {
  start: "2027-03-28",
  end: "2027-03-28",
  services: ["dinner"],
};
const enabled = { enabled: true, schedule };
const hours = {
  hours: [
    { open: "15:00", close: "16:00" },
    { open: "20:00", close: "01:00" },
  ],
};
const now = new Date("2026-11-15");
const applies = (config, day, time, clock = now) =>
  holdApplies(config, new Date(day), time, hours, clock);

test("le seuil se cumule avec les dates et services de Paris", () => {
  const appliesTo = (config, guests, time = "17:00", day = schedule.start) =>
    holdApplies({ ...config, min_guests: 6 }, day, time, hours, now, guests);
  for (const guests of [4, 6, 10]) {
    const required = guests >= 6;
    assert.equal(appliesTo({ enabled: false }, guests), false);
    assert.equal(appliesTo({ enabled: true }, guests, "12:00", "2027-03-29"), required);
    assert.equal(appliesTo(enabled, guests), required);
    assert.equal(appliesTo(enabled, guests, "05:59"), required);
    assert.equal(appliesTo(enabled, guests, "06:00"), false);
    assert.equal(appliesTo(enabled, guests, "16:59"), false);
    assert.equal(appliesTo(enabled, guests, "20:00", "2027-03-29"), false);
    assert.equal(appliesTo({ enabled: true, schedule: { ...schedule, services: ["15:00-16:00"] } }, guests, "15:30"), required);
  }
});

test("anciennes configurations permanentes et désactivées", () => {
  assert.equal(applies({ enabled: true }, "2027-03-29", "12:00"), true);
  assert.equal(applies({ enabled: false }, "2027-03-28", "21:00"), false);
});
test("date métier, un jour, midi, soir, nuit et expiration Paris", () => {
  for (const [day, time, result] of [
    ["2027-03-27", "20:00", false],
    ["2027-03-28", "12:00", false],
    ["2027-03-28", "20:00", true],
    ["2027-03-28", "00:30", true],
    ["2027-03-29", "20:00", false],
  ])
    assert.equal(applies(enabled, day, time), result);
  assert.equal(
    applies(enabled, schedule.end, "00:30", new Date("2027-03-28T22:15Z")),
    true,
  );
  assert.equal(
    applies(enabled, schedule.end, "20:00", new Date("2027-03-29T04:00Z")),
    false,
  );
});
test("bornes inclusives, tous et services configurés y compris exceptionnels", () => {
  const config = {
    enabled: true,
    schedule: { ...schedule, end: "2027-10-31", services: ["all"] },
  };
  for (const day of [schedule.start, "2027-06-01", "2027-10-31"])
    assert.equal(applies(config, day, "13:00"), true);
  config.schedule.services = ["15:00-16:00", "20:00-01:00"];
  for (const time of ["15:30", "00:30"])
    assert.equal(applies(config, schedule.start, time), true);
  assert.equal(applies(config, schedule.start, "12:00"), false);
  assert.equal(
    holdApplies(config, new Date(schedule.start), "15:30", { hours: [] }, now),
    false,
  );
});
test("refuse dates impossibles, services inexistants ou vides", () => {
  assert.equal(validSchedule(schedule, [hours]), true);
  assert.equal(
    validSchedule({ ...schedule, services: ["15:00-16:00"] }, [hours]),
    true,
  );
  for (const invalid of [
    { start: "2027-02-29" },
    { end: "2027-03-27" },
    { services: [] },
    { services: ["autre"] },
    { services: ["all", "lunch"] },
  ])
    assert.equal(validSchedule({ ...schedule, ...invalid }, [hours]), false);
});
