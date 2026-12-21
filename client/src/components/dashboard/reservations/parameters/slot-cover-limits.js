function normalizeSlotCoverLimitDay(value) {
  if (value == null || value === "") return null;
  const day = Math.floor(Number(value));
  return Number.isInteger(day) && day >= 0 && day <= 6 ? day : null;
}

export function normalizeSlotCoverLimitsForForm(value = []) {
  if (!Array.isArray(value)) return [];

  return value
    .map((limit, index) => ({
      _id: limit?._id,
      localId: String(limit?._id || `slot-cover-limit-${index}`),
      day: normalizeSlotCoverLimitDay(limit?.day),
      time: String(limit?.time || "").slice(0, 5),
      maxCovers:
        limit?.maxCovers === 0 || limit?.maxCovers
          ? String(limit.maxCovers)
          : "",
      active: limit?.active !== false,
    }))
    .filter((limit) => limit.time || limit.maxCovers);
}

export function buildSlotCoverLimitsPayload(value = []) {
  if (!Array.isArray(value)) return [];

  const byKey = new Map();

  value.forEach((limit) => {
    const time = String(limit?.time || "").slice(0, 5);
    const maxCovers = Math.floor(Number(limit?.maxCovers || 0));

    if (!/^\d{2}:\d{2}$/.test(time) || maxCovers <= 0) return;

    const day = normalizeSlotCoverLimitDay(limit?.day);
    const key = `${day === null ? "all" : day}|${time}`;

    byKey.set(key, {
      ...(limit?._id ? { _id: limit._id } : {}),
      ...(day === null ? {} : { day }),
      time,
      maxCovers,
      active: limit?.active !== false,
    });
  });

  return Array.from(byKey.values()).sort((a, b) => {
    const aDay = Number.isInteger(a.day) ? a.day : 99;
    const bDay = Number.isInteger(b.day) ? b.day : 99;
    if (aDay !== bDay) return aDay - bDay;
    return String(a.time).localeCompare(String(b.time));
  });
}

export function buildSlotCoverLimitsSnapshot(value = []) {
  return JSON.stringify(buildSlotCoverLimitsPayload(value));
}

// Conserver les changements locaux non enregistrés sans réintroduire les limites supprimées.
export function mergeSavedLimits(current, snapshot, saved) {
  const key = l => (l.day ?? "all") + "|" + l.time;
  const before = new Map(JSON.parse(snapshot).map(l => [key(l), l]));
  const draft = new Map(current.map(l => [key(l), l]));
  const result = new Map(saved.map(l => [key(l), l]));
  for (const [id, old] of before) {
    if (!result.has(id) || result.get(id).active !== old.active) draft.delete(id);
    else if (!draft.has(id)) result.delete(id);
  }
  for (const [id, limit] of draft) {
    const old = before.get(id);
    if (!old && result.has(id)) continue;
    if (!old || String(old.maxCovers) !== limit.maxCovers || old.active !== limit.active) {
      result.set(id, limit);
    }
  }
  return [...result.values()];
}

export function applySavedHours(restaurant, {
  snapshot, setSlotCoverLimits, setValue, setReservationHours, setRestaurantData,
}) {
  const settings = restaurant.reservationsSettings;
  const saved = normalizeSlotCoverLimitsForForm(settings.slot_cover_limits);
  const previous = snapshot.slot_cover_limits;
  snapshot.slot_cover_limits = buildSlotCoverLimitsSnapshot(saved);
  setSlotCoverLimits(current => mergeSavedLimits(current, previous, saved));
  setValue("same_hours_as_restaurant", settings.same_hours_as_restaurant);
  setReservationHours(settings.reservation_hours || []);
  setRestaurantData(restaurant);
}
