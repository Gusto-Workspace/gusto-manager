import { jwtDecode } from "jwt-decode";
import { getAdminToken } from "../_shared/utils/admin-auth.utils";
import { JOB_STATUS_LABELS } from "./sms-job-labels.admin.utils";
import {
  format,
  startOfMonth,
  endOfMonth,
  subMonths,
  subDays,
  parseISO,
} from "date-fns";
export const statuses = Object.keys(JOB_STATUS_LABELS);
export const defaults = {
  restaurantId: "",
  module: "",
  statuses,
  period: "month",
};
export const periods = {
  month: "Mois en cours",
  today: "Aujourd’hui",
  week: "7 derniers jours",
  previous: "Mois précédent",
  all: "Toutes les dates",
  custom: "Dates personnalisées",
};
export function dates({ period, from, to }) {
  const today = parseISO(
    new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(
      new Date(),
    ),
  );
  const month = period === "previous" ? subMonths(today, 1) : today;
  const iso = (date) => format(date, "yyyy-MM-dd");
  if (period === "all") return {};
  if (period === "custom") return { from: from || "", to: to || "" };
  if (period === "week" || period === "today")
    return {
      from: iso(subDays(today, period === "week" ? 6 : 0)),
      to: iso(today),
    };
  return { from: iso(startOfMonth(month)), to: iso(endOfMonth(month)) };
}
function storageKey() {
  return "gusto:admin:sms:" + jwtDecode(getAdminToken()).id;
}
export function preferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey()));
    if (
      !saved ||
      !Array.isArray(saved.statuses) ||
      !saved.statuses.every((key) => statuses.includes(key)) ||
      !Object.hasOwn(periods, saved.period) ||
      !["", "take_away", "reservations"].includes(saved.module) ||
      !/^(?:[a-f0-9]{24})?$/.test(saved.restaurantId)
    )
      return defaults;
    return { ...defaults, ...saved, statuses: [...new Set(saved.statuses)] };
  } catch {
    return defaults;
  }
}
export function savePreferences({
  statuses,
  period,
  restaurantId,
  module: channel,
}) {
  try {
    localStorage.setItem(
      storageKey(),
      JSON.stringify({
        statuses,
        period: period === "custom" ? "month" : period,
        restaurantId,
        module: channel,
      }),
    );
  } catch {
    /* Storage disabled */
  }
}
