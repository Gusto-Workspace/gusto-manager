const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { BSON } = require("mongodb");

async function isolate(t) {
  const { mongoUri } = require("../commercial/isolated-environment.cjs");
  const dbName = "gusto_commercial_render_" + new mongoose.Types.ObjectId();
  await mongoose.connect(mongoUri, { dbName, monitorCommands: true, serverSelectionTimeoutMS: 3000 });
  const { db } = mongoose.connection;
  let verified = false;
  t.after(async () => {
    try {
      if (verified) await db.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });
  const hello = await db.admin().command({ hello: 1 });
  assert.equal(hello.me, new URL(mongoUri).host);
  assert.equal(hello.setName, "gustoCommercialRecette");
  assert.equal(db.databaseName, dbName);
  verified = true;
  return db;
}

async function measure(label, action) {
  const client = mongoose.connection.getClient();
  const stats = { reads: 0, writes: 0, bytes: 0 };
  function track({ commandName, command }) {
    if (["find", "aggregate", "distinct", "getMore", "listIndexes"].includes(commandName)) stats.reads++;
    else if (["update", "findAndModify", "delete", "insert"].includes(commandName)) stats.writes++;
    else return;
    stats.bytes += BSON.calculateObjectSize(command);
  }
  client.on("commandStarted", track);
  try {
    await action();
  } finally {
    client.off("commandStarted", track);
  }
  console.log("BENCH", label, stats);
  return stats;
}
module.exports = { isolate, measure };
