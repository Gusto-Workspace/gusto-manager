const { DateTime } = require("luxon");
const {
  getCurrentReservationServiceDay,
  getServiceBucketFromTime,
  isTimeWithinServiceRange,
} = require("./reservation-service-time.service");

function validDate(day) {
  return (
    typeof day === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    DateTime.fromISO(day, { zone: "Europe/Paris" }).isValid
  );
}

function validSchedule(schedule, days) {
  const { start, end, services } = schedule || {};
  if (
    !validDate(start) ||
    !validDate(end) ||
    start > end ||
    !Array.isArray(services) ||
    !services.length
  )
    return false;
  if (services.includes("all")) return services.length === 1;
  const options = new Set(["lunch", "dinner"]);
  for (const day of days) {
    if (day?.isClosed) continue;
    for (const range of day?.hours || [])
      options.add(range.open + "-" + range.close);
  }
  return services.every((service) => options.has(service));
}

function holdApplies(config, date, time, dayHours, now = new Date(), guests = 1) {
  if (!config?.enabled || guests < (config.min_guests ?? 1)) return false;
  if (!config.schedule) return true;
  const { start, end, services } = config.schedule;
  // La date de réservation représente le jour de début du service à minuit UTC.
  const key = new Date(date).toISOString().slice(0, 10);
  if (
    !start ||
    !end ||
    key < start ||
    key > end ||
    getCurrentReservationServiceDay(now) > end
  )
    return false;
  return (
    services.includes("all") ||
    services.includes(getServiceBucketFromTime(time)) ||
    (!dayHours?.isClosed &&
      (dayHours?.hours || []).some(
        ({ open, close }) =>
          services.includes(open + "-" + close) &&
          isTimeWithinServiceRange(time, open, close),
      ))
  );
}

module.exports = { holdApplies, validSchedule };
