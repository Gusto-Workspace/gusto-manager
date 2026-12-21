const { getReservationHoursSource, isValidHHmm } = require("./reservation-service-closure.service");
const { getDayDepartureTimes } = require("./reservation-quick-slot-closure.service");

// L'ordre des plages, leurs identifiants Mongo et les heures d'un jour fermé
// ne constituent pas une modification des horaires applicables.
function ranges(day) {
  if (day?.isClosed || !Array.isArray(day?.hours)) return "";
  return [...new Set(day.hours
    .filter(r => isValidHHmm(r?.open) && isValidHHmm(r?.close) && r.open !== r.close)
    .map(r => r.open + "-" + r.close))].sort().join(",");
}

function reconcile(restaurant, openingHours, settings) {
  const before = getReservationHoursSource(restaurant);
  const after = getReservationHoursSource({ opening_hours: openingHours }, settings);
  const limits = settings?.slot_cover_limits || [];
  if (!limits.length) return { limits, removed: 0 };
  const changed = new Map();
  for (let day = 0; day < 7; day++) {
    const next = ranges(after?.[day]);
    if (!next || next === ranges(before?.[day])) continue;
    // Un changement d'intervalle seul ou deux services adjacents équivalents
    // ne doivent pas effacer une limite prévue pour une ouverture exceptionnelle.
    if (Number(settings?.interval) > 0 && Number(settings?.interval) < 1) {
      throw Object.assign(new Error("Intervalle de réservation invalide."), { statusCode: 400 });
    }
    const times = getDayDepartureTimes(after[day], settings);
    const previous = getDayDepartureTimes(before?.[day], settings);
    if (times.length && times.join() !== previous.join()) changed.set(day, new Set(times));
  }
  if (!changed.size) return { limits, removed: 0 };

  const globals = new Map(limits.filter(l => l.day == null && l.active !== false)
    .map(l => [l.time, l]));
  const result = [];
  let removed = 0;
  for (const limit of limits) {
    if (!changed.has(limit.day) || limit.active === false ||
        changed.get(limit.day).has(limit.time)) {
      result.push(limit);
      continue;
    }
    removed++;
    // Même désactivation que dans l'éditeur pour ne pas réactiver une règle globale.
    if (globals.has(limit.time)) result.push({ ...limit, active: false });
  }
  for (const [day, times] of changed) {
    for (const [time, global] of globals) {
      if (limits.some(l => l.day === day && l.time === time) ||
          times.has(time)) continue;
      result.push({ day, time, maxCovers: global.maxCovers, active: false });
      removed++;
    }
  }
  return { limits: result, removed };
}

const conflict = {
  code: "RESERVATION_HOURS_CONFLICT",
  message: "Les horaires ou les capacités ont changé. Recharge la page avant de réessayer.",
};

function previewOrConflict(req, res, restaurant, plan) {
  const version = restaurant.__v ?? null;
  const previous = req.body.previousHours;
  // L'éditeur des horaires spécifiques n'est ouvert que si cette source est active.
  const sourceChanged = req.body.parameters && restaurant.reservationsSettings?.same_hours_as_restaurant;
  const source = req.body.parameters
    ? restaurant.reservationsSettings?.reservation_hours
    : restaurant.opening_hours;
  if (Array.isArray(previous) && (sourceChanged ||
      previous.map(ranges).join("|") !== (source || []).map(ranges).join("|"))) {
    res.status(409).json(conflict);
    return true;
  }
  if (req.method === "POST") {
    res.json({ removed: plan.removed, version });
    return true;
  }
  if (Object.hasOwn(req.body, "hoursVersion") && req.body.hoursVersion !== version) {
    res.status(409).json(conflict);
    return true;
  }
  return false;
}

module.exports = { reconcile, previewOrConflict, conflict };
