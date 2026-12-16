const fs = require("node:fs/promises");
const { join, basename, dirname, relative, resolve, isAbsolute } = require("node:path");
const { parseArgs, isDeepStrictEqual } = require("node:util");
const { createHash } = require("node:crypto");
const { MongoClient, BSON } = require("mongodb");
const { parse: parseEnv } = require("dotenv");
const { digest, prepareMigration, validateCandidate, validateV2, verifyPlan } = require("./menus/migration-plan");
const { isolatedTarget, atlasTestTarget, atlasProdTarget, applyMigration, rollbackMigration } = require("./menus/migration-store");

const { EJSON } = BSON;
const atlasOptions = ["atlas-test", "atlas-prod", "confirm-replica-set"];
const flags = ["writers-paused", "allow-live-writes", "atlas-test", "atlas-prod", "merge-identical-fixed-labels"];
const modes = {
  simulate: {
    required: ["menus", "restaurants", "links", "out"],
    optional: ["decisions", "candidate", "merge-identical-fixed-labels", "remove-orphans"],
  },
  validate: { required: ["menus"], optional: ["plan"] },
  apply: {
    required: ["plan", "confirm-db", "approve", "backup"],
    optional: [...atlasOptions, "writers-paused", "allow-live-writes"],
  },
  rollback: { required: ["confirm-db", "approve", "backup", "writers-paused"], optional: atlasOptions },
};

async function readCanonical(file) {
  const raw = JSON.parse(await fs.readFile(file, "utf8"));
  const bson = EJSON.deserialize(raw, { relaxed: false });
  if (!isDeepStrictEqual(EJSON.serialize(bson, { relaxed: false }), raw)) {
    throw new Error(`Expected canonical Extended JSON: ${basename(file)}`);
  }
  return bson;
}

async function externalFile(file) {
  const root = await fs.realpath(join(__dirname, "../../.."));
  const destination = join(await fs.realpath(dirname(resolve(file))), basename(file));
  const rel = relative(root, destination);
  if (!isAbsolute(rel) && rel !== ".." && !rel.startsWith("../")) {
    throw new Error("Write plans and backups outside the Gusto workspace.");
  }
  return destination;
}

async function simulate(values) {
  const snapshot = {
    menus: await readCanonical(values.menus),
    restaurants: await readCanonical(values.restaurants),
    links: await readCanonical(values.links),
  };
  const decisions = values.decisions ? JSON.parse(await fs.readFile(values.decisions, "utf8")) : {};
  const removeOrphans = values["remove-orphans"] ? JSON.parse(await fs.readFile(values["remove-orphans"], "utf8")) : [];
  const result = prepareMigration(snapshot, {
    decisions, removeOrphans, mergeIdenticalFixedLabels: values["merge-identical-fixed-labels"],
  });
  if (result.errors.length) {
    console.error(JSON.stringify({ status: "blocked", errors: result.errors, transformations: result.transformations }, null, 2));
    process.exitCode = 1;
    return;
  }
  const plan = result.plan;
  if (values.candidate) plan.candidate = validateCandidate(await readCanonical(values.candidate), plan);
  const destination = await externalFile(values.out);
  await fs.writeFile(destination, EJSON.stringify(plan, null, 2, { relaxed: false }) + "\n", { flag: "wx", mode: 0o600 });
  console.log(JSON.stringify({
    status: "simulation", approval: digest(plan), transformations: result.transformations,
    ...(plan.removeOrphans && { removeOrphans: plan.removeOrphans }),
  }, null, 2));
}

async function validate(values) {
  const menus = await readCanonical(values.menus);
  const sha256 = createHash("sha256").update(await fs.readFile(values.menus)).digest("hex");
  if (values.plan) validateCandidate(menus, verifyPlan(await readCanonical(values.plan)));
  else validateV2(menus);
  console.log(JSON.stringify({ status: "valid", menus: menus.length, sha256, sourceCompared: Boolean(values.plan) }));
}

async function run(mode, values) {
  if (mode === "simulate") return simulate(values);
  if (mode === "validate") return validate(values);
  const atlasTest = values["atlas-test"];
  const atlasProd = values["atlas-prod"];
  if ((atlasTest && atlasProd) || Boolean(atlasProd) !== Boolean(values["confirm-replica-set"])) {
    throw new Error("Atlas targets are exclusive and PROD requires an exact replica set confirmation.");
  }
  const confirmDb = values["confirm-db"];
  let target;
  if (atlasTest || atlasProd) {
    const settings = parseEnv(await fs.readFile(join(__dirname, "../.env")));
    target = atlasProd
      ? atlasProdTarget(settings.CONNECTION_STRING, confirmDb, values["confirm-replica-set"])
      : atlasTestTarget(settings.CONNECTION_STRING_TEST, settings.CONNECTION_STRING, confirmDb);
  } else {
    target = isolatedTarget(process.env.GUSTO_MENUS_MIGRATION_URI, confirmDb);
  }
  const backupPath = await externalFile(values.backup);
  // Avoid following a backup symlink outside of the operator's confirmed path.
  const existing = await fs.lstat(backupPath).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (existing && (!existing.isFile() || (existing.mode & 0o077) !== 0)) {
    throw new Error("The backup must be a private regular file.");
  }
  const plan = mode === "apply" ? verifyPlan(await readCanonical(values.plan)) : undefined;
  if (plan && digest(plan) !== values.approve) throw new Error("Migration plan fingerprint does not match approval.");
  const client = new MongoClient(target.uri, { serverSelectionTimeoutMS: 5000, readPreference: "primary" });
  try {
    const options = { client, target, approval: values.approve, backupPath, writersPaused: values["writers-paused"] };
    const result = mode === "apply"
      ? await applyMigration({ ...options, plan, allowLiveWrites: values["allow-live-writes"] })
      : await rollbackMigration(options);
    console.log(JSON.stringify(result));
  } finally {
    await client.close();
  }
}

async function main() {
  const [mode, ...args] = process.argv.slice(2);
  if (!Object.hasOwn(modes, mode)) throw new Error("Usage: node scripts/migrate-menus-v2.js simulate|validate|apply|rollback [options]");
  const { required, optional } = modes[mode];
  const options = Object.fromEntries([...required, ...optional].map((key) => [
    key, { type: flags.includes(key) ? "boolean" : "string" },
  ]));
  const { values, tokens } = parseArgs({ args, options, tokens: true });
  if (new Set(tokens.map((token) => token.name)).size !== tokens.length) throw new Error("A command option was provided more than once.");
  for (const key of required) {
    if (!values[key]) throw new Error(`Missing --${key} for ${mode}.`);
  }
  if (mode === "apply" && Boolean(values["writers-paused"]) === Boolean(values["allow-live-writes"])) {
    throw new Error("Specify exactly one of --writers-paused or --allow-live-writes.");
  }
  return run(mode, values);
}

main().catch((error) => {
  // Driver failures can include the endpoint or BSON fragments. Report only
  // the stable driver error identifier and keep document data out of stderr.
  if (error.name.startsWith("Mongo")) console.error(`${error.name} (code ${error.code ?? "unknown"})`);
  else console.error(error.message);
  process.exitCode = 1;
});
