export const CONFIRMED_RESERVATION_TEXT_CLASS = "text-[#16A34A]";

export const RESERVATION_DISPLAY_STATUS_KEYS = [
  "Waitlist",
  "Pending",
  "Confirmed",
  "Finished",
  "Expired",
  "NoShow",
  "Canceled",
  "Rejected",
];

export function getReservationDisplayStatus(status) {
  switch (String(status || "").trim()) {
    case "Waitlist":
      return "Waitlist";
    case "AwaitingBankHold":
    case "Pending":
      return "Pending";
    case "Confirmed":
    case "Late":
      return "Confirmed";
    case "Finished":
      return "Finished";
    case "Expired":
      return "Expired";
    case "NoShow":
      return "NoShow";
    case "Canceled":
      return "Canceled";
    case "Rejected":
      return "Rejected";
    default:
      return String(status || "").trim() || null;
  }
}

export function getReservationMonthStatus(status) {
  const displayStatus = getReservationDisplayStatus(status);
  return displayStatus === "Rejected" ? "Canceled" : displayStatus;
}

export function getReservationStatusLabel(status) {
  switch (getReservationDisplayStatus(status)) {
    case "Waitlist":
      return "Liste d’attente";
    case "Pending":
      return "En attente";
    case "Confirmed":
      return "Confirmée";
    case "Finished":
      return "Terminée";
    case "Expired":
      return "Expirée";
    case "NoShow":
      return "No-show";
    case "Canceled":
      return "Annulée";
    case "Rejected":
      return "Refusée";
    default:
      return String(status || "").trim() || "-";
  }
}

export function getReservationStatusClassName(status) {
  switch (getReservationDisplayStatus(status)) {
    case "Waitlist":
      return "bg-[#93C5FD40] text-[#2563EB] border-[#60A5FA]";
    case "Pending":
      return "bg-[#93C5FD26] text-[#1D4ED8] border-[#93C5FD]";
    case "Confirmed":
      return `bg-[#22C55E26] ${CONFIRMED_RESERVATION_TEXT_CLASS} border-[#22C55E99]`;
    case "Finished":
      return "bg-[#94A3B826] text-[#64748B] border-[#94A3B899]";
    case "Expired":
      return "bg-[#47556926] text-[#334155] border-[#47556999]";
    case "NoShow":
      return "bg-[#F59E0B1A] text-[#B45309] border-[#F59E0B66]";
    case "Canceled":
    case "Rejected":
      return "bg-red/10 text-red border-red/30";
    default:
      return "bg-darkBlue/5 text-darkBlue/70 border-darkBlue/20";
  }
}

export function createReservationDisplayStatusCounter() {
  return {
    Waitlist: 0,
    Pending: 0,
    Confirmed: 0,
    Finished: 0,
    Expired: 0,
    NoShow: 0,
    Canceled: 0,
    Rejected: 0,
  };
}

export function createReservationDisplayStatusBuckets() {
  return {
    Waitlist: [],
    Pending: [],
    Confirmed: [],
    Finished: [],
    Expired: [],
    NoShow: [],
    Canceled: [],
    Rejected: [],
  };
}

export function filterDayReservations(rows, selectedStatuses) {
  if (selectedStatuses.length === RESERVATION_DISPLAY_STATUS_KEYS.length) return rows;
  return rows.filter(({ status }) =>
    selectedStatuses.includes(getReservationDisplayStatus(status)),
  );
}

export function parseDayStatuses(raw) {
  const all = RESERVATION_DISPLAY_STATUS_KEYS;
  try {
    const saved = JSON.parse(raw);
    if (!Array.isArray(saved)) return all;
    if (!saved.length) return [];
    const valid = all.filter((key) => saved.includes(key));
    return valid.length ? valid : all;
  } catch {
    return all;
  }
}
