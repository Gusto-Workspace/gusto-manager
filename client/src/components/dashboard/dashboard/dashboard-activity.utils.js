function normalizeOrigin(value) {
  const url = value?.trim();
  if (!url) return "";
  try {
    const parsed = new URL(url.includes("://") ? url : `https://${url}`);
    return ["http:", "https:"].includes(parsed.protocol) ? parsed.origin : "";
  } catch {
    return "";
  }
}

export function hasStandaloneReservationPage({ website, reservationOrigin } = {}) {
  const origin = normalizeOrigin(reservationOrigin);
  return Boolean(origin && origin !== normalizeOrigin(website));
}

export function showOnlineTransactions(options, bankHold, hasBankHoldPayments) {
  return Boolean(
    options?.gift_card ||
    options?.take_away ||
    (options?.reservations && bankHold?.enabled === true) ||
    hasBankHoldPayments
  );
}
