// Separate API process. No outbound traffic or real credentials.
const { mongoUri } = require("../commercial/isolated-environment.cjs");
const mongoose = require("mongoose");
const express = require("express");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
require("../../models/menu.model");
const Reservation = require("../../models/reservation.model");
const Lock = require("../../models/reservation-day-lock.model");

async function start() {
  await mongoose.connect(mongoUri, { dbName: process.argv[2] });
  const app = express();
  app.use(express.json(), require("../../routes/reservations.routes"));
  await Promise.all([Reservation.init(), Lock.init()]);
  const collection = Reservation.collection;
  const insert = collection.insertOne;
  let pauseAfterWrite = true;
  collection.insertOne = async function (doc, options) {
    const name = doc.customerLastName;
    if (name.startsWith("Delay") || name === "Interrupt") {
      process.send({ waiting: String(doc.restaurant_id) });
      await delay(name === "Interrupt" ? 90000 : Number(name.slice(5)));
    }
    const result = await insert.call(this, doc, options);
    if (name === "Takeover" && pauseAfterWrite) {
      pauseAfterWrite = false;
      process.send({ inserted: true });
      await once(process, "message");
    }
    if (name === "Fault") throw new Error("Injected failure after insert");
    return result;
  };
  const server = app.listen(0, "127.0.0.1", () =>
    process.send({ port: server.address().port }),
  );
}
start().catch((error) => {
  console.error(error);
  process.exit(1);
});
