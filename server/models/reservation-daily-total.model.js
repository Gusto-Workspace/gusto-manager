const mongoose = require("mongoose");

// Only Finished reservations removed by the lifecycle cron contribute here.
const schema = new mongoose.Schema({
  restaurant_id: { type: mongoose.Schema.Types.ObjectId, required: true },
  reservationDate: { type: Date, required: true },
  reservations: { type: Number, required: true },
  guests: { type: Number, required: true },
}, { versionKey: false });

schema.index({ restaurant_id: 1, reservationDate: 1 }, { unique: true });

module.exports = mongoose.model("ReservationDailyTotal", schema);
