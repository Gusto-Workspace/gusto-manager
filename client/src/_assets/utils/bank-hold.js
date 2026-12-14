import { format } from "date-fns";
import {
  getReservationServiceClock,
  getReservationServiceBucket,
} from "./reservation-service-time";
import { getReservationDayHoursForDate } from "./reservation-quick-slot-closure";

export function holdFields(hold) {
  const schedule = hold?.schedule;
  const expired =
    schedule && schedule.end < getReservationServiceClock().dateKey;
  return {
    minGuests: hold?.min_guests ?? 1,
    mode: !hold?.enabled || expired ? "off" : schedule ? "period" : "always",
    start: schedule?.start || "",
    end: schedule?.end || "",
    services: schedule?.services || ["all"],
  };
}

export function previewBankHold(restaurant, date, time, guests) {
  const { mode, start, end, services, minGuests } = holdFields(
    restaurant?.reservationsSettings?.bank_hold,
  );
  if (!(Number(guests) >= minGuests)) return false;
  if (mode !== "period") return mode === "always";
  if (!date || !time) return false;
  const key = format(date, "yyyy-MM-dd");
  if (key < start || key > end) return false;
  if (
    services.includes("all") ||
    services.includes(getReservationServiceBucket(time))
  )
    return true;
  const day = getReservationDayHoursForDate({ restaurant, date });
  return (
    !day?.isClosed &&
    (day?.hours || []).some(
      ({ open, close }) =>
        services.includes(open + "-" + close) &&
        (open < close
          ? time >= open && time <= close
          : time >= open || time <= close),
    )
  );
}
