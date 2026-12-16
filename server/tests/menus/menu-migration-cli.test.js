const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdtempSync, writeFileSync, readFileSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { BSON, ObjectId } = require("mongodb");

const command = join(__dirname, "../../scripts/migrate-menus-v2.js");
const cli = (...args) => spawnSync(process.execPath, [command, ...args], { encoding: "utf8" });

test("CLI simulates offline, protects the plan file from overwrites and validates its V2 candidate", (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "gusto-menu-cli-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const { EJSON } = BSON;
  const menu = { _id: new ObjectId(), restaurant_id: new ObjectId(), name: "Fictif", type: "custom" };
  const menus = join(tmp, "menus.json");
  const restaurants = join(tmp, "restaurants.json");
  const links = join(tmp, "links.json");
  const out = join(tmp, "plan.json");
  writeFileSync(menus, EJSON.stringify([menu], { relaxed: false }));
  writeFileSync(restaurants, EJSON.stringify([{ _id: menu.restaurant_id, menus: [menu._id] }], { relaxed: false }));
  writeFileSync(links, "[]");
  const args = ["simulate", "--menus", menus, "--restaurants", restaurants, "--links", links, "--out", out];
  const result = cli(...args);
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.match(summary.approval, /^[a-f0-9]{64}$/);
  const raw = readFileSync(out, "utf8");
  assert.notEqual(cli(...args).status, 0);
  assert.equal(readFileSync(out, "utf8"), raw);
  const candidate = join(tmp, "candidate.json");
  writeFileSync(candidate, EJSON.stringify(EJSON.parse(raw, { relaxed: false }).candidate, { relaxed: false }));
  assert.equal(cli("validate", "--menus", candidate).status, 0);
  assert.notEqual(cli("apply", "--plan", out).status, 0);
  const writeArgs = ["rollback", "--confirm-db", "gusto-manager", "--approve", summary.approval,
    "--backup", join(tmp, "backup.json"), "--writers-paused"];
  for (const flags of [["--atlas-prod"], ["--atlas-test", "--atlas-prod", "--confirm-replica-set", "test"]]) {
    const refused = cli(...writeArgs, ...flags);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /exact replica set confirmation/i);
  }
});
