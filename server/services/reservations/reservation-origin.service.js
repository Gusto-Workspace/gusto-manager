function normalizeReservationOrigin(value) {
  if (value == null) return "";
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw) return "";
  if (!/^https:\/\/[^/?#@\\\s]+\/?$/i.test(raw)) return null;
  return URL.parse(raw)?.origin ?? null;
}

function resolveReservationOrigin(restaurant) {
  const configuredOrigin = restaurant?.reservationOrigin;
  if (configuredOrigin) {
    const origin = normalizeReservationOrigin(configuredOrigin);
    // The local module uses the HTTP origin already allowed by develop.
    if (origin === "https://localhost:8006" &&
        ["development", "test"].includes(process.env.NODE_ENV)) {
      return "http://localhost:8006";
    }
    return origin || "";
  }

  const website = String(restaurant?.website || "").trim();
  if (!website) return "";
  return (URL.parse(website) || URL.parse(`https://${website}`))?.origin || "";
}

function resolveReservationRedirectBase(restaurant, suppliedUrl, { legacyBaseUrl = false } = {}) {
  const raw = String(suppliedUrl || "").trim();
  if (!restaurant?.reservationOrigin) {
    return legacyBaseUrl ? raw : new URL(raw).origin;
  }

  const origin = resolveReservationOrigin(restaurant);
  const supplied = /^https?:\/\//i.test(raw) ? URL.parse(raw) : null;
  if (!origin || (raw && (!supplied || supplied.origin !== origin || supplied.username || supplied.password))) {
    throw Object.assign(new Error("L’origine de redirection ne correspond pas à l’origine de réservation du restaurant."), { status: 400 });
  }
  return origin;
}

module.exports = {
  normalizeReservationOrigin,
  resolveReservationOrigin,
  resolveReservationRedirectBase,
};
