import { previewBankHold } from "@/_assets/utils/bank-hold";
import { useState, useEffect, useMemo } from "react";
import CustomerSuggestions from "../../reservations/customer-suggestions.reservations.component";
import dynamic from "next/dynamic";
import { useRouter } from "next/router";
import useCallReservationPrefill from "@/components/_shared/callsense/use-call-reservation-prefill";

// DATE
import { format } from "date-fns";

// I18N
import { useTranslation } from "next-i18next";

// CALENDAR
const Calendar = dynamic(() => import("react-calendar"), { ssr: false });
import "react-calendar/dist/Calendar.css";

// AXIOS
import axios from "axios";

// SVG
import {
  CommunitySvg,
  UserSvg,
  EmailSvg,
  PhoneSvg,
  CommentarySvg,
  ClockSvg,
  CalendarSvg,
  TableSvg,
} from "../../../_shared/_svgs/_index";
import {
  buildFloorPlanRoomMetaByTableId,
  getDisabledFloorPlanTableIds,
} from "../../reservations/floor-plan.rooms.utils";
import FloorPlanSelectorReservationsComponent from "../../reservations/floor-plan-selector.reservations.component";
import {
  buildReservationDateTime as buildReservationDateTimeFront,
  generateReservationTimeOptions,
  getReservationServiceBucket as getServiceBucketFromTime,
  minutesFromReservationServiceTime,
  sortReservationTimesByServiceOrder,
} from "@/_assets/utils/reservation-service-time";

// LUCIDE
import { Loader2, Save, X, ChevronLeft, List } from "lucide-react";

const OTHER_TABLE_OPTION_VALUE = "__other_table__";

function getExceptionalOpeningForDate(parameters, reservationDate) {
  if (
    !(reservationDate instanceof Date) ||
    Number.isNaN(reservationDate.getTime())
  ) {
    return null;
  }

  const dateKey = format(reservationDate, "yyyy-MM-dd");
  const openings = Array.isArray(parameters?.exceptional_openings)
    ? parameters.exceptional_openings
    : [];

  const opening = openings.find(
    (item) => String(item?.date || "").slice(0, 10) === dateKey,
  );

  if (!opening || !Array.isArray(opening.hours) || opening.hours.length === 0) {
    return null;
  }

  return { day: "exceptional", isClosed: false, hours: opening.hours };
}

function getReservationDayHoursForDate({ restaurant, parameters, date }) {
  const dateKey = format(date, "yyyy-MM-dd");
  const exceptionalClosures = Array.isArray(restaurant?.exceptional_closures)
    ? restaurant.exceptional_closures
    : [];

  if (exceptionalClosures.includes(dateKey)) {
    return { day: "exceptional", isClosed: true, hours: [] };
  }

  const exceptionalOpening = getExceptionalOpeningForDate(parameters, date);
  if (exceptionalOpening) return exceptionalOpening;

  const selectedDay = date.getDay();
  const dayIndex = selectedDay === 0 ? 6 : selectedDay - 1;

  return parameters.same_hours_as_restaurant
    ? restaurant?.opening_hours?.[dayIndex]
    : parameters?.reservation_hours?.[dayIndex];
}

/* ---------------------------------------
   ✅ Simple Modal (inline)
--------------------------------------- */
function InfoModal({ open, title, message, confirmLabel = "OK", onClose }) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[1000]">
      <div
        className="absolute inset-0 bg-black/30"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="absolute inset-0 flex items-center justify-center p-4">
        <div className="w-full max-w-[520px] rounded-3xl border border-darkBlue/10 bg-white/90 shadow-xl backdrop-blur-md">
          <div className="p-5 midTablet:p-6">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-lg font-semibold text-darkBlue">{title}</p>
                <p className="mt-2 text-sm text-darkBlue/70 whitespace-pre-line">
                  {message}
                </p>
              </div>

              <button
                type="button"
                onClick={onClose}
                className="shrink-0 inline-flex items-center justify-center rounded-full border border-darkBlue/10 bg-white/70 hover:bg-darkBlue/5 transition p-2"
                aria-label="Fermer"
              >
                <X className="size-4 text-darkBlue/60" />
              </button>
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center justify-center rounded-2xl px-5 h-11 text-sm font-semibold text-white bg-blue hover:bg-blue/90 active:scale-[0.98] transition"
              >
                {confirmLabel}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function safeArr(value) {
  return Array.isArray(value) ? value : [];
}

function getOccupancyMinutesFront(parameters, reservationTime) {
  const bucket = getServiceBucketFromTime(reservationTime);
  const v =
    bucket === "lunch"
      ? parameters?.table_occupancy_lunch_minutes
      : parameters?.table_occupancy_dinner_minutes;

  const n = Number(v || 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function isBlockingReservationFront(r) {
  if (!r) return false;
  if (r.status === "Waitlist") {
    const state = String(r?.waitlistOffer?.state || "").trim();
    const expiresAt = r?.waitlistOffer?.offerExpiresAt
      ? new Date(r.waitlistOffer.offerExpiresAt).getTime()
      : null;
    return (
      state === "offered" &&
      Number.isFinite(expiresAt) &&
      expiresAt > Date.now()
    );
  }

  if (
    !["AwaitingBankHold", "Pending", "Confirmed", "Late"].includes(
      r.status,
    )
  )
    return false;

  if (r.status === "AwaitingBankHold") {
    const bankHoldEnabled = Boolean(r?.bankHold?.enabled);
    const bankHoldExpiresAt = r?.bankHold?.expiresAt
      ? new Date(r.bankHold.expiresAt).getTime()
      : null;

    if (
      bankHoldEnabled &&
      Number.isFinite(bankHoldExpiresAt) &&
      bankHoldExpiresAt <= Date.now()
    ) {
      return false;
    }

    return true;
  }

  if (r.status !== "Pending") return true;

  const bankHoldEnabled = Boolean(r?.bankHold?.enabled);
  const bankHoldExpiresAt = r?.bankHold?.expiresAt
    ? new Date(r.bankHold.expiresAt).getTime()
    : null;

  if (
    bankHoldEnabled &&
    Number.isFinite(bankHoldExpiresAt) &&
    bankHoldExpiresAt <= Date.now()
  ) {
    return false;
  }

  if (!r.pendingExpiresAt) return true;
  return new Date(r.pendingExpiresAt).getTime() > Date.now();
}

function requiredTableSizeFromGuestsFront(n) {
  const g = Number(n || 0);
  if (g <= 0) return 0;
  return g % 2 === 0 ? g : g + 1;
}

function getEligibleSingleTableSeatSizesFromGuestsFront(n) {
  const g = Number(n || 0);
  if (!Number.isFinite(g) || g <= 0) return [];
  if (g === 1) return [1, 2];
  return [requiredTableSizeFromGuestsFront(g)];
}

function getRequiredCombinedTableSizeFromGuestsFront(n) {
  const g = Number(n || 0);
  if (!Number.isFinite(g) || g <= 1) return 0;
  return requiredTableSizeFromGuestsFront(g);
}

function getMinimumSingleTableSeatsFromGuestsFront(n) {
  const g = Number(n || 0);
  if (!Number.isFinite(g) || g <= 0) return 0;
  if (g <= 3) return g;
  return g % 2 === 0 ? g - 1 : g;
}

function getMaximumSingleTableSeatsFromGuestsFront(n) {
  const g = Number(n || 0);
  if (!Number.isFinite(g) || g <= 0) return 0;
  if (g === 1) return 2;
  if (g === 2) return 4;
  return 0;
}

function normalizeBookingPriorityFront(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function sortTablesByPriorityFront(tables = []) {
  return [...tables].sort((a, b) => {
    const pa = normalizeBookingPriorityFront(a?.bookingPriority);
    const pb = normalizeBookingPriorityFront(b?.bookingPriority);

    if (pa !== pb) return pb - pa;

    return String(a?.name || "").localeCompare(String(b?.name || ""), "fr", {
      sensitivity: "base",
      numeric: true,
    });
  });
}

function normalizeTableIdListFront(values = []) {
  return Array.from(
    new Set(
      (Array.isArray(values) ? values : [])
        .map((value) => String(value || "").trim())
        .filter(Boolean),
    ),
  );
}

function getConfiguredTableIdsFront(tableLike) {
  if (!tableLike || typeof tableLike !== "object") return [];

  const tableIds = normalizeTableIdListFront(tableLike.tableIds);
  if (tableIds.length > 0) return tableIds;

  if (tableLike._id) {
    return [String(tableLike._id)];
  }

  return [];
}

function buildCombinedTableSelectionKeyFront(tableIds = []) {
  const ids = normalizeTableIdListFront(tableIds).sort();
  return ids.length > 1 ? `combo:${ids.join("+")}` : ids[0] || "";
}

function getConfiguredTableSelectionKeyFront(tableLike) {
  return buildCombinedTableSelectionKeyFront(
    getConfiguredTableIdsFront(tableLike),
  );
}

function buildSingleTableOptionFront(tableDef) {
  const id = String(tableDef?._id || "");

  return {
    ...tableDef,
    _id: id,
    tableIds: id ? [id] : [],
    selectionKey: id,
    kind: "single",
  };
}

function buildCombinedTableOptionFront(tableA, tableB) {
  const pair = [tableA, tableB].filter(Boolean).sort((a, b) =>
    String(a?.name || "").localeCompare(String(b?.name || ""), "fr", {
      sensitivity: "base",
      numeric: true,
    }),
  );

  const tableIds = normalizeTableIdListFront(pair.map((table) => table?._id));
  const selectionKey = buildCombinedTableSelectionKeyFront(tableIds);

  return {
    _id: selectionKey,
    tableIds,
    name: pair.map((table) => String(table?.name || "")).join(" + "),
    seats: pair.reduce((sum, table) => sum + Number(table?.seats || 0), 0),
    bookingPriority: pair.reduce(
      (sum, table) =>
        sum + normalizeBookingPriorityFront(table?.bookingPriority),
      0,
    ),
    kind: "combo",
    componentTables: pair.map((table) => ({
      _id: String(table?._id || ""),
      name: String(table?.name || ""),
      seats: Number(table?.seats || 0),
    })),
  };
}

function computeCapacityStateFront({
  blockingReservations,
  overlaps,
  eligibleTables,
  blockedTableIds = new Set(),
}) {
  const capacity = eligibleTables.length;
  const eligibleSeatSizes = new Set(
    eligibleTables
      .map((table) => Number(table?.seats))
      .filter((value) => Number.isFinite(value) && value > 0),
  );

  const eligibleIds = new Set(
    eligibleTables.map((table) => getConfiguredTableSelectionKeyFront(table)),
  );
  const eligibleByName = new Map(
    eligibleTables.map((table) => [
      String(table?.name || "")
        .trim()
        .toLowerCase(),
      getConfiguredTableSelectionKeyFront(table),
    ]),
  );

  const reservedIds = new Set();
  blockedTableIds.forEach((id) => reservedIds.add(String(id)));
  let unassignedCount = 0;

  blockingReservations.forEach((reservation) => {
    if (!reservation?.table) return;
    if (!overlaps(reservation)) return;

    if (reservation.table.source === "configured") {
      const selectionKey = getConfiguredTableSelectionKeyFront(
        reservation.table,
      );
      const reservationIds = getConfiguredTableIdsFront(reservation.table);

      if (selectionKey && eligibleIds.has(selectionKey)) {
        reservedIds.add(selectionKey);
        return;
      }

      const normalizedName = String(reservation.table.name || "")
        .trim()
        .toLowerCase();
      const mappedId = normalizedName
        ? eligibleByName.get(normalizedName)
        : null;
      if (mappedId) {
        reservedIds.add(mappedId);
        return;
      }

      if (
        eligibleSeatSizes.has(Number(reservation.table.seats)) &&
        reservationIds.length <= 1
      ) {
        unassignedCount += 1;
      }
      return;
    }

    if (reservation.table.source === "manual") {
      const name = String(reservation.table.name || "").trim();
      if (name && eligibleSeatSizes.has(Number(reservation.table.seats))) {
        unassignedCount += 1;
      }
    }
  });

  return { capacity, reservedIds, unassignedCount };
}

function isConfiguredTableFreeFront({
  tableDef,
  blockingReservations,
  overlaps,
  blockedTableIds = new Set(),
}) {
  const targetIds = getConfiguredTableIdsFront(tableDef);
  if (targetIds.length === 0) return false;

  const targetIdSet = new Set(targetIds);
  const targetName = String(tableDef?.name || "");

  if (targetIds.some((targetId) => blockedTableIds.has(targetId))) {
    return false;
  }

  return !blockingReservations.find((reservation) => {
    if (!reservation?.table) return false;
    if (!overlaps(reservation)) return false;

    const reservationIds = getConfiguredTableIdsFront(reservation.table);
    const sharesTable =
      reservationIds.length > 0 &&
      reservationIds.some((reservationId) => targetIdSet.has(reservationId));
    const sameName =
      reservationIds.length === 0 &&
      String(reservation.table.name || "") === targetName;

    return sharesTable || sameName;
  });
}

function getEligibleSingleTablesFront({
  parameters,
  singleSeatSizes = [],
  allowLargerSingleTables = false,
  minimumSingleSeats = 0,
  maximumSingleSeats = 0,
}) {
  const disabledTableIds = getDisabledFloorPlanTableIds(parameters);
  const allowedSeats = new Set(
    (Array.isArray(singleSeatSizes) ? singleSeatSizes : [])
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value > 0),
  );
  const minSeats = Number(minimumSingleSeats || 0);
  const maxSeats = Number(maximumSingleSeats || 0);
  const pool = (
    Array.isArray(parameters?.tables) ? parameters.tables : []
  ).filter((table) => {
    const tableSeats = Number(table?.seats);
    const seatsMatch =
      allowLargerSingleTables && Number.isFinite(minSeats) && minSeats > 0
        ? tableSeats >= minSeats &&
          (!Number.isFinite(maxSeats) ||
            maxSeats <= 0 ||
            tableSeats <= maxSeats)
        : allowedSeats.has(tableSeats);

    return seatsMatch && !disabledTableIds.has(String(table?._id || "").trim());
  });

  return sortTablesByPriorityFront(pool).map(buildSingleTableOptionFront);
}

function getEligibleCombinedTablesFront({ parameters, requiredSize }) {
  const disabledTableIds = getDisabledFloorPlanTableIds(parameters);
  const tables = (
    Array.isArray(parameters?.tables) ? parameters.tables : []
  ).filter((table) => !disabledTableIds.has(String(table?._id || "").trim()));
  const catalogById = new Map(
    tables.map((table) => [String(table?._id || ""), table]),
  );
  const seenPairs = new Set();
  const combos = [];

  for (const table of tables) {
    const tableId = String(table?._id || "");
    if (!tableId) continue;

    const relatedIds = normalizeTableIdListFront(table?.combinableWith);

    for (const relatedId of relatedIds) {
      if (relatedId === tableId) continue;

      const other = catalogById.get(relatedId);
      if (!other?._id) continue;

      const otherLinks = normalizeTableIdListFront(other?.combinableWith);
      if (!otherLinks.includes(tableId)) continue;

      const pairKey = [tableId, relatedId].sort().join("+");
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);

      const combinedSeats =
        Number(table?.seats || 0) + Number(other?.seats || 0);

      if (combinedSeats !== Number(requiredSize)) continue;

      combos.push(buildCombinedTableOptionFront(table, other));
    }
  }

  return sortTablesByPriorityFront(combos);
}

function getAvailableConfiguredTableOptionsFront({
  parameters,
  singleSeatSizes = [],
  comboSeatSize = 0,
  allowLargerSingleTables = false,
  minimumSingleSeats = 0,
  maximumSingleSeats = 0,
  blockingReservations,
  overlaps,
  blockedTableIds = new Set(),
}) {
  const singleOptions = getEligibleSingleTablesFront({
    parameters,
    singleSeatSizes,
    allowLargerSingleTables,
    minimumSingleSeats,
    maximumSingleSeats,
  });

  const singleState = computeCapacityStateFront({
    blockingReservations,
    overlaps,
    eligibleTables: singleOptions,
    blockedTableIds,
  });

  const freeSingleOptions = singleOptions.filter((tableDef) =>
    isConfiguredTableFreeFront({
      tableDef,
      blockingReservations,
      overlaps,
      blockedTableIds,
    }),
  );

  if (
    singleState.capacity > 0 &&
    singleState.reservedIds.size + singleState.unassignedCount <
      singleState.capacity &&
    freeSingleOptions.length > 0
  ) {
    return {
      mode: "single",
      options: freeSingleOptions,
      singleState,
    };
  }

  if (singleState.unassignedCount > 0) {
    return {
      mode: "blocked_by_unassigned",
      options: [],
      singleState,
    };
  }

  if (!comboSeatSize) {
    return {
      mode: "none",
      options: [],
      singleState,
    };
  }

  const comboOptions = getEligibleCombinedTablesFront({
    parameters,
    requiredSize: comboSeatSize,
  });

  const freeComboOptions = comboOptions.filter((tableDef) =>
    isConfiguredTableFreeFront({
      tableDef,
      blockingReservations,
      overlaps,
      blockedTableIds,
    }),
  );

  return {
    mode: freeComboOptions.length > 0 ? "combo" : "none",
    options: freeComboOptions,
    singleState,
  };
}

function getBlockedTableIdsFront(parameters, reservationDate, reservationTime) {
  const ranges = Array.isArray(parameters?.table_blocked_ranges)
    ? parameters.table_blocked_ranges
    : [];

  const occupancyMinutes = getOccupancyMinutesFront(
    parameters,
    reservationTime,
  );
  const candidateStart = buildReservationDateTimeFront(
    reservationDate,
    reservationTime,
  );

  if (!candidateStart) return new Set();

  const candidateEnd = new Date(
    candidateStart.getTime() + Math.max(1, occupancyMinutes) * 60 * 1000,
  );

  const ids = new Set();

  ranges.forEach((range) => {
    const start = new Date(range.startAt).getTime();
    const end = new Date(range.endAt).getTime();

    if (!Number.isFinite(start) || !Number.isFinite(end)) return;

    if (candidateStart.getTime() < end && candidateEnd.getTime() > start) {
      ids.add(String(range.tableId));
    }
  });

  return ids;
}

function getReservationDayIndexFront(reservationDate) {
  if (!(reservationDate instanceof Date)) return null;
  if (Number.isNaN(reservationDate.getTime())) return null;
  const jsDay = reservationDate.getDay();
  return jsDay === 0 ? 6 : jsDay - 1;
}

function hasSlotCoverLimitDayFront(limit) {
  return (
    Number.isInteger(limit?.day) &&
    Number(limit.day) >= 0 &&
    Number(limit.day) <= 6
  );
}

function getActiveSlotCoverLimitFront(
  parameters,
  reservationTime,
  reservationDate,
) {
  const time = String(reservationTime || "").slice(0, 5);
  const limits = Array.isArray(parameters?.slot_cover_limits)
    ? parameters.slot_cover_limits
    : [];
  const dayIndex = getReservationDayIndexFront(reservationDate);
  const matchingTimeLimits = limits.filter(
    (entry) => String(entry?.time || "").slice(0, 5) === time,
  );
  const exactDayLimit =
    Number.isInteger(dayIndex) &&
    matchingTimeLimits.find(
      (entry) =>
        hasSlotCoverLimitDayFront(entry) && Number(entry.day) === dayIndex,
    );
  const fallbackLimit = matchingTimeLimits.find(
    (entry) => !hasSlotCoverLimitDayFront(entry),
  );
  const limit = exactDayLimit || fallbackLimit;

  if (exactDayLimit && exactDayLimit.active === false) return null;

  const maxCovers = Math.floor(Number(limit?.maxCovers || 0));

  if (
    !limit ||
    limit.active === false ||
    !/^\d{2}:\d{2}$/.test(time) ||
    maxCovers <= 0
  ) {
    return null;
  }

  return { time, maxCovers };
}

function isSlotCoverCapacityAvailableFront({
  parameters,
  reservations = [],
  reservationDate,
  reservationTime,
  numberOfGuests,
  excludeReservationId = null,
}) {
  const slotLimit = getActiveSlotCoverLimitFront(
    parameters,
    reservationTime,
    reservationDate,
  );
  const service = getServiceBucketFromTime(reservationTime);
  const serviceMaxCovers = Math.floor(
    Number(
      service === "lunch"
        ? parameters?.max_covers_lunch
        : parameters?.max_covers_dinner,
    ),
  );
  const hasServiceLimit =
    Number.isFinite(serviceMaxCovers) && serviceMaxCovers > 0;
  if (!slotLimit && !hasServiceLimit) return true;

  const formattedSelectedDate = format(reservationDate, "yyyy-MM-dd");
  const dayReservations = (Array.isArray(reservations) ? reservations : [])
    .filter((reservation) => {
      if (!isBlockingReservationFront(reservation)) return false;
      if (
        excludeReservationId &&
        String(reservation?._id) === String(excludeReservationId)
      ) {
        return false;
      }

      const reservationDay = format(
        new Date(reservation?.reservationDate),
        "yyyy-MM-dd",
      );
      return reservationDay === formattedSelectedDate;
    });
  const requestedCovers = Math.max(0, Number(numberOfGuests || 0));

  if (slotLimit) {
    const usedSlotCovers = dayReservations
      .filter(
        (reservation) =>
          String(reservation?.reservationTime || "").slice(0, 5) ===
          slotLimit.time,
      )
      .reduce(
        (sum, reservation) =>
          sum + Math.max(0, Number(reservation?.numberOfGuests || 0)),
        0,
      );

    if (usedSlotCovers + requestedCovers > slotLimit.maxCovers) return false;
  }

  if (!hasServiceLimit) return true;

  const usedServiceCovers = dayReservations
    .filter(
      (reservation) =>
        getServiceBucketFromTime(reservation?.reservationTime) === service,
    )
    .reduce(
      (sum, reservation) =>
        sum + Math.max(0, Number(reservation?.numberOfGuests || 0)),
      0,
    );

  return usedServiceCovers + requestedCovers <= serviceMaxCovers;
}

export default function AddReservationComponent(props) {
  const { t } = useTranslation("reservations");
  const router = useRouter();
  const reservations = Array.isArray(props.reservations)
    ? props.reservations
    : [];

  const isEditing = !!props.reservation;

  const manageDisponibilities =
    props.restaurantData?.reservationsSettings?.manage_disponibilities;

  const subtitle = isEditing
    ? t("buttons.edit", "Modifier une réservation")
    : t("buttons.add", "Ajouter une réservation");
  const reservationParameters =
    props.restaurantData?.reservationsSettings || {};
  const catalogTables = safeArr(reservationParameters?.tables);
  const activeFloorPlanRooms = safeArr(
    reservationParameters?.floorplan?.rooms,
  ).filter((room) => room?.enabled !== false);
  const catalogTableIds = useMemo(() => {
    return new Set(
      catalogTables
        .map((table) => String(table?._id || "").trim())
        .filter(Boolean),
    );
  }, [catalogTables]);
  const roomsWithPlacedTables = useMemo(() => {
    return activeFloorPlanRooms.filter((room) =>
      safeArr(room?.objects).some(
        (obj) =>
          obj?.type === "table" &&
          catalogTableIds.has(String(obj?.tableRefId || "").trim()),
      ),
    );
  }, [activeFloorPlanRooms, catalogTableIds]);
  const showFloorPlanSelector = roomsWithPlacedTables.length > 0;
  const structuredTableAssignmentEnabled = manageDisponibilities
    ? catalogTables.length > 0
    : showFloorPlanSelector;
  const allowManualTableFallbackOption =
    structuredTableAssignmentEnabled && !manageDisponibilities;

  const [reservationData, setReservationData] = useState({
    reservationDate: new Date(),
    reservationTime: "",
    numberOfGuests: "",
    customerFirstName: "",
    customerLastName: "",
    customerEmail: "",
    customerPhone: "",
    commentary: "",
    table: "",
    requestBankHold: Boolean(
      props.restaurantData?.reservationsSettings?.bank_hold?.enabled,
    ),
  });
  useEffect(() => {
    if (isEditing || !router.isReady || typeof router.query.date !== "string") return;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(router.query.date);
    if (!match) return;
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (date.getFullYear() !== Number(match[1]) || date.getMonth() !== Number(match[2]) - 1 || date.getDate() !== Number(match[3])) return;
    setReservationData((previous) => ({ ...previous, reservationDate: date }));
  }, [isEditing, router.isReady, router.query.date]);
  const cancelCallPrefill = useCallReservationPrefill(
    props.restaurantData?._id, isEditing, setReservationData,
  );

  const [availableTimes, setAvailableTimes] = useState([]);
  const [availableTables, setAvailableTables] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasUserChangedSlot, setHasUserChangedSlot] = useState(false);
  const [hasUserChangedTable, setHasUserChangedTable] = useState(false);
  const [tableInputMode, setTableInputMode] = useState(
    structuredTableAssignmentEnabled ? "configured" : "manual",
  );
  const [tableSelectionInfo, setTableSelectionInfo] = useState("");

  // ✅ Modal states
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTitle, setModalTitle] = useState("");
  const [modalMsg, setModalMsg] = useState("");
  const [postModalRedirect, setPostModalRedirect] = useState(false);

  const bankHoldFeatureEnabled = previewBankHold(
    props.restaurantData, reservationData.reservationDate, reservationData.reservationTime,
    reservationData.numberOfGuests,
  );

  const shouldRequestBankHold =
    !isEditing &&
    bankHoldFeatureEnabled &&
    Boolean(reservationData.requestBankHold);

  const closeModal = () => {
    setModalOpen(false);
    if (postModalRedirect) {
      setPostModalRedirect(false);
      router.push("/dashboard/webapp/reservations");
    }
  };

  useEffect(() => {
    if (!props.restaurantData?._id || !reservationData.reservationDate) return;
    props.ensureReservationsMonth?.(reservationData.reservationDate, {
      restaurantId: props.restaurantData._id,
      prefetchAdjacent: false,
    });
  }, [
    props.ensureReservationsMonth,
    props.restaurantData?._id,
    reservationData.reservationDate,
  ]);

  useEffect(() => {
    if (!props.reservation) return;

    const r = props.reservation;

    let tableValue = "";
    let nextTableInputMode = structuredTableAssignmentEnabled
      ? "configured"
      : "manual";

    if (structuredTableAssignmentEnabled && r?.table?.source === "configured") {
      tableValue = getConfiguredTableSelectionKeyFront(r.table);
      nextTableInputMode = "configured";
    } else if (r?.table?.source === "configured") {
      tableValue = String(r?.table?.name || "").trim();
      nextTableInputMode = "manual";
    } else if (r?.table?.source === "manual") {
      tableValue = String(r?.table?.name || "").trim();
      nextTableInputMode = "manual";
    }

    setReservationData({
      reservationDate: r.reservationDate
        ? new Date(r.reservationDate)
        : new Date(),
      reservationTime: r.reservationTime || "",
      numberOfGuests: r.numberOfGuests || 1,
      customerFirstName: r.customerFirstName || "",
      customerLastName: r.customerLastName || "",
      customerEmail: r.customerEmail || "",
      customerPhone: r.customerPhone || "",
      commentary: r.commentary || "",
      table: tableValue,
      requestBankHold: false,
    });
    setTableInputMode(nextTableInputMode);
    setTableSelectionInfo("");
    setHasUserChangedSlot(false);
    setHasUserChangedTable(false);
  }, [
    props.reservation,
    structuredTableAssignmentEnabled,
    props.restaurantData?.reservationsSettings?.tables,
  ]);

  useEffect(() => {
    if (props.reservation) return;

    setTableInputMode((prev) => {
      if (!structuredTableAssignmentEnabled) return "manual";
      return prev === "manual" ? "manual" : "configured";
    });
  }, [props.reservation, structuredTableAssignmentEnabled]);

  useEffect(() => {
    if (
      !props?.restaurantData?.reservationsSettings ||
      !reservationData.reservationDate
    )
      return;

    const parameters = props.restaurantData.reservationsSettings;
    const dayHours = getReservationDayHoursForDate({
      restaurant: props.restaurantData,
      parameters,
      date: reservationData.reservationDate,
    });

    // -----------------------------
    // Si fermé => aucun créneau
    // -----------------------------
    if (!dayHours || dayHours?.isClosed) {
      setAvailableTimes([]);
      setIsLoading(false);
      return;
    }

    // -----------------------------
    // Génère les créneaux (base)
    // -----------------------------
    if (Array.isArray(dayHours.hours) && dayHours.hours.length > 0) {
      const interval = parameters.interval || 30;

      let allAvailableTimes = sortReservationTimesByServiceOrder(
        dayHours.hours.flatMap(({ open, close }) =>
          generateReservationTimeOptions(open, close, interval),
        ),
      );

      allAvailableTimes = allAvailableTimes.filter((time) =>
        isSlotCoverCapacityAvailableFront({
          parameters,
          reservations,
          reservationDate: reservationData.reservationDate,
          reservationTime: time,
          numberOfGuests: reservationData.numberOfGuests,
          excludeReservationId: isEditing ? props.reservation?._id : null,
        }),
      );

      // -----------------------------
      // ✅ Filtre dispo basé sur capacité (si manage ON)
      // (aligné backend: pool éligible + overlap + manual unassigned)
      // -----------------------------
      if (parameters.manage_disponibilities) {
        const guests = Number(reservationData.numberOfGuests || 0);
        const singleSeatSizes =
          getEligibleSingleTableSeatSizesFromGuestsFront(guests);
        const comboSeatSize =
          getRequiredCombinedTableSizeFromGuestsFront(guests);

        if (singleSeatSizes.length > 0) {
          const formattedSelectedDate = format(
            reservationData.reservationDate,
            "yyyy-MM-dd",
          );

          const dayReservations = reservations.filter((r) => {
            const resDate = new Date(r.reservationDate);
            const formattedResDate = format(resDate, "yyyy-MM-dd");
            if (formattedResDate !== formattedSelectedDate) return false;
            if (!isBlockingReservationFront(r)) return false;
            if (isEditing && String(r._id) === String(props.reservation?._id))
              return false;
            return true;
          });

          allAvailableTimes = allAvailableTimes.filter((time) => {
            const candidateStart = minutesFromReservationServiceTime(time);
            const durCandidate = getOccupancyMinutesFront(parameters, time);
            const candidateEnd = candidateStart + durCandidate;
            const blockedTableIds = getBlockedTableIdsFront(
              parameters,
              reservationData.reservationDate,
              time,
            );

            const overlaps = (r) => {
              const rTime = String(r.reservationTime || "").slice(0, 5);
              const rStart = minutesFromReservationServiceTime(rTime);
              const rDur = getOccupancyMinutesFront(parameters, rTime);
              const rEnd = rStart + rDur;

              if (durCandidate > 0 && rDur > 0) {
                return candidateStart < rEnd && candidateEnd > rStart;
              }
              return rTime === String(time).slice(0, 5);
            };

            return (
              getAvailableConfiguredTableOptionsFront({
                parameters,
                singleSeatSizes,
                comboSeatSize,
                blockingReservations: dayReservations,
                overlaps,
                blockedTableIds,
              }).options.length > 0
            );
          });
        }
      }

      setAvailableTimes(allAvailableTimes);
    } else {
      setAvailableTimes([]);
    }

    setIsLoading(false);
  }, [
    reservationData.reservationDate,
    reservationData.numberOfGuests,
    props.restaurantData.opening_hours,
    props.restaurantData?.reservationsSettings?.reservation_hours,
    props.restaurantData?.reservationsSettings?.interval,
    props.restaurantData?.reservationsSettings?.slot_cover_limits,
    props.restaurantData?.reservationsSettings?.max_covers_lunch,
    props.restaurantData?.reservationsSettings?.max_covers_dinner,
    props.restaurantData?.reservationsSettings?.table_blocked_ranges,
    props.restaurantData.reservationsSettings.manage_disponibilities,
    props.restaurantData.reservationsSettings.same_hours_as_restaurant,
    props.restaurantData.reservationsSettings.tables,
    reservations,
    isEditing,
    props.reservation,
  ]);

  useEffect(() => {
    const parameters = props.restaurantData.reservationsSettings;

    if (!structuredTableAssignmentEnabled) {
      setAvailableTables([]);
      return;
    }

    if (
      !reservationData.numberOfGuests ||
      !reservationData.reservationDate ||
      !reservationData.reservationTime
    ) {
      setAvailableTables([]);
      return;
    }

    const guests = Number(reservationData.numberOfGuests || 0);
    const singleSeatSizes =
      getEligibleSingleTableSeatSizesFromGuestsFront(guests);
    const comboSeatSize = getRequiredCombinedTableSizeFromGuestsFront(guests);
    const minimumSingleSeats =
      getMinimumSingleTableSeatsFromGuestsFront(guests);
    const maximumSingleSeats =
      getMaximumSingleTableSeatsFromGuestsFront(guests);
    if (!singleSeatSizes.length) {
      setAvailableTables([]);
      return;
    }

    const formattedSelectedDate = format(
      reservationData.reservationDate,
      "yyyy-MM-dd",
    );

    const candidateTime = String(reservationData.reservationTime || "").slice(
      0,
      5,
    );

    const candidateStart = minutesFromReservationServiceTime(candidateTime);
    const durCandidate = getOccupancyMinutesFront(parameters, candidateTime);
    const candidateEnd = candidateStart + durCandidate;
    const blockedTableIds = getBlockedTableIdsFront(
      parameters,
      reservationData.reservationDate,
      candidateTime,
    );

    const overlaps = (r) => {
      const rTime = String(r.reservationTime || "").slice(0, 5);
      const rStart = minutesFromReservationServiceTime(rTime);
      const rDur = getOccupancyMinutesFront(parameters, rTime);
      const rEnd = rStart + rDur;

      if (durCandidate > 0 && rDur > 0) {
        return candidateStart < rEnd && candidateEnd > rStart;
      }
      return rTime === candidateTime;
    };

    // réservations du jour + bloquantes (en excluant la réservation éditée)
    const dayBlocking = reservations.filter((r) => {
      const resDate = new Date(r.reservationDate);
      const formattedResDate = format(resDate, "yyyy-MM-dd");
      if (formattedResDate !== formattedSelectedDate) return false;
      if (!isBlockingReservationFront(r)) return false;
      if (isEditing && String(r._id) === String(props.reservation?._id))
        return false;
      return true;
    });

    const availableConfig = getAvailableConfiguredTableOptionsFront({
      parameters,
      singleSeatSizes,
      comboSeatSize,
      allowLargerSingleTables: !parameters.manage_disponibilities,
      minimumSingleSeats,
      maximumSingleSeats,
      blockingReservations: dayBlocking,
      overlaps,
      blockedTableIds,
    });

    setAvailableTables(availableConfig.options);
  }, [
    reservationData.reservationDate,
    reservationData.reservationTime,
    reservationData.numberOfGuests,
    isEditing,
    props.reservation,
    reservations,
    props.restaurantData?.reservationsSettings,
    structuredTableAssignmentEnabled,
  ]);

  useEffect(() => {
    const parameters = props.restaurantData?.reservationsSettings;

    const hasPickedSlot =
      Boolean(reservationData.numberOfGuests) &&
      Boolean(reservationData.reservationDate) &&
      Boolean(reservationData.reservationTime);

    if (!structuredTableAssignmentEnabled) return;
    if (tableInputMode === "manual") return;

    if (!hasPickedSlot) {
      if (parameters?.manage_disponibilities && reservationData.table) {
        setReservationData((p) => ({ ...p, table: "" }));
      }
      return;
    }

    if (parameters?.manage_disponibilities) {
      if (isEditing && !hasUserChangedSlot && reservationData.table) return;

      if (!availableTables || availableTables.length === 0) {
        if (!isEditing && reservationData.table) {
          setReservationData((p) => ({ ...p, table: "" }));
        }
        return;
      }

      const current = String(reservationData.table || "");
      const stillValid = availableTables.some((t) => String(t._id) === current);

      if (current && stillValid) return;

      const nextId = String(availableTables[0]._id);
      if (current !== nextId) {
        setReservationData((p) => ({ ...p, table: nextId }));
      }
      return;
    }

    const current = String(reservationData.table || "");
    if (!current) return;

    const stillValid = availableTables.some((t) => String(t._id) === current);
    if (stillValid) {
      if (tableSelectionInfo) {
        setTableSelectionInfo("");
      }
      return;
    }

    if (isEditing && !hasUserChangedSlot && !hasUserChangedTable) {
      return;
    }

    setReservationData((prev) => ({ ...prev, table: "" }));
    setTableSelectionInfo(
      "La table précédemment sélectionnée n’est plus disponible pour ce créneau. Choisissez-en une autre ou laissez le champ vide.",
    );
  }, [
    availableTables,
    isEditing,
    hasUserChangedSlot,
    hasUserChangedTable,
    reservationData.numberOfGuests,
    reservationData.reservationDate,
    reservationData.reservationTime,
    reservationData.table,
    props.restaurantData?.reservationsSettings,
    structuredTableAssignmentEnabled,
    tableInputMode,
    tableSelectionInfo,
  ]);

  function handleDateChange(selectedDate) {
    setHasUserChangedSlot(true);
    setReservationData((prevData) => ({
      ...prevData,
      reservationDate: selectedDate,
      reservationTime: "",
      table:
        structuredTableAssignmentEnabled && tableInputMode !== "manual"
          ? ""
          : prevData.table,
    }));
    if (structuredTableAssignmentEnabled && tableInputMode !== "manual") {
      setHasUserChangedTable(true);
      setTableSelectionInfo("");
    }
  }

  function disableClosedDays({ date, view }) {
    if (view !== "month") return false;

    const parameters = props.restaurantData.reservationsSettings;
    const dayHours = getReservationDayHoursForDate({
      restaurant: props.restaurantData,
      parameters,
      date,
    });

    return dayHours?.isClosed ?? true;
  }

  function handleInputChange(e) {
    const { name, value, type, checked } = e.target;
    if (["customerFirstName", "customerLastName", "customerEmail", "customerPhone"].includes(name)) {
      cancelCallPrefill();
    }

    if (name === "numberOfGuests") setHasUserChangedSlot(true);

    if (name === "table") {
      setHasUserChangedTable(true);
      setTableSelectionInfo("");
    }

    setReservationData((prevData) => ({
      ...prevData,
      [name]: type === "checkbox" ? checked : value,
      ...(name === "numberOfGuests"
        ? {
            reservationTime: "",
            table:
              structuredTableAssignmentEnabled && tableInputMode !== "manual"
                ? ""
                : prevData.table,
          }
        : {}),
    }));
  }

  function selectCustomer(customerFields) {
    cancelCallPrefill();
    setReservationData((previous) => ({ ...previous, ...customerFields }));
  }

  function handleStructuredTableChange(e) {
    const nextValue = String(e.target.value || "");

    if (nextValue === OTHER_TABLE_OPTION_VALUE) {
      setTableInputMode("manual");
      setHasUserChangedTable(true);
      setTableSelectionInfo("");
      setReservationData((prevData) => ({
        ...prevData,
        table: "",
      }));
      return;
    }

    setTableInputMode("configured");
    setHasUserChangedTable(true);
    setTableSelectionInfo("");
    setReservationData((prevData) => ({
      ...prevData,
      table: nextValue,
    }));
  }

  function handleManualTableChange(e) {
    setTableInputMode("manual");
    handleInputChange(e);
  }

  function handleBackToTableList() {
    setTableInputMode("configured");
    setHasUserChangedTable(true);
    setTableSelectionInfo("");
    setReservationData((prevData) => ({
      ...prevData,
      table: "",
    }));
  }

  async function handleFormSubmit(e) {
    e.preventDefault();
    setError(null);

    if (!reservationData.reservationTime) {
      setError(t("errors.selectTime"));
      return;
    }

    if (
      !String(reservationData.customerFirstName || "").trim() &&
      !String(reservationData.customerLastName || "").trim()
    ) {
      setError("Renseignez au moins le prénom ou le nom du client.");
      return;
    }

    if (
      shouldRequestBankHold &&
      !String(reservationData.customerEmail || "").trim()
    ) {
      setError(
        "L’adresse email du client est obligatoire pour envoyer le lien d’empreinte bancaire.",
      );
      return;
    }

    setIsSubmitting(true);

    const updatedData = { ...reservationData };

    // auto => prend la 1ère table dispo côté front (mais backend recheck)
    if (!isEditing && manageDisponibilities && !updatedData.table) {
      updatedData.table = availableTables?.[0]?._id
        ? String(availableTables[0]._id)
        : null;
    }

    const formattedDate = format(updatedData.reservationDate, "yyyy-MM-dd");
    const formattedTime = updatedData.reservationTime;

    // ✅ EDIT: si slot NON modifié => on envoie seulement les champs "non-slot"
    let reservationPayload;

    let slotChanged = hasUserChangedSlot;
    let tableChanged = hasUserChangedTable;

    const tableModeForPayload = !structuredTableAssignmentEnabled
      ? String(updatedData.table || "").trim()
        ? "manual"
        : "empty"
      : tableInputMode === "manual"
        ? String(updatedData.table || "").trim()
          ? "manual"
          : "empty"
        : String(updatedData.table || "").trim()
          ? "configured"
          : "empty";

    if (
      manageDisponibilities &&
      hasPickedSlot &&
      !updatedData.table &&
      Array.isArray(tablesForSelect) &&
      tablesForSelect.length > 0 &&
      (!isEditing || slotChanged || tableChanged)
    ) {
      const forced = String(tablesForSelect[0]._id);
      updatedData.table = forced;

      setReservationData((prev) => ({ ...prev, table: forced }));

      tableChanged = true;
    }

    if (isEditing && !slotChanged && !tableChanged) {
      reservationPayload = {
        customerFirstName: updatedData.customerFirstName,
        customerLastName: updatedData.customerLastName,
        customerEmail: updatedData.customerEmail,
        customerPhone: updatedData.customerPhone,
        commentary: updatedData.commentary,
      };
    } else if (isEditing && !slotChanged && tableChanged) {
      reservationPayload = {
        customerFirstName: updatedData.customerFirstName,
        customerLastName: updatedData.customerLastName,
        customerEmail: updatedData.customerEmail,
        customerPhone: updatedData.customerPhone,
        commentary: updatedData.commentary,
        table: updatedData.table,
        tableMode: tableModeForPayload,
      };
    } else {
      // slot modifié => payload complet
      reservationPayload = {
        reservationDate: formattedDate,
        reservationTime: formattedTime,
        numberOfGuests: updatedData.numberOfGuests,
        customerFirstName: updatedData.customerFirstName,
        customerLastName: updatedData.customerLastName,
        customerEmail: updatedData.customerEmail,
        customerPhone: updatedData.customerPhone,
        commentary: updatedData.commentary,
        table: updatedData.table,
        tableMode: tableModeForPayload,
      };

      if (!isEditing) {
        reservationPayload.requestBankHold = shouldRequestBankHold;
        if (!props.restaurantData?.reservationOrigin) {
          reservationPayload.returnUrl = `${String(
            props.restaurantData?.website ||
              process.env.NEXT_PUBLIC_SITE_URL ||
              "",
          ).replace(/\/+$/, "")}/reservations/bank-hold/finalize`;
        }
      }
    }

    try {
      const token = localStorage.getItem("token");
      let response;

      if (isEditing) {
        response = await axios.put(
          `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${props.restaurantData._id}/reservations/${props.reservation._id}`,
          reservationPayload,
          {
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
          },
        );
      } else {
        response = await axios.post(
          `${process.env.NEXT_PUBLIC_API_URL}/dashboard/restaurants/${props.restaurantData._id}/reservations`,
          { ...reservationPayload, table: updatedData.table },
          {
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
          },
        );
      }

      const { reservation, tableReassigned, tableChange } = response.data || {};

      if (reservation) props.applyReservationUpdate?.(reservation);

      // ✅ MODALE: table réassignée
      if (tableReassigned && !response.data?.bankHoldRequested) {
        const oldName = tableChange?.oldTableName || "la table initiale";
        const newName = tableChange?.newTableName || "une autre table";
        setModalTitle("Table réassignée");
        setModalMsg(
          `La table "${oldName}" n’est plus disponible à ce créneau.\nLa réservation a été automatiquement basculée sur "${newName}".`,
        );
        setPostModalRedirect(true);
        setModalOpen(true);
        return; // on attend la fermeture de la modale pour redirect
      }

      const { bankHoldRequested, emailSent, redirectUrl } = response.data || {};

      if (bankHoldRequested) {
        setModalTitle("Validation de carte nécessaire");
        const action = emailSent
          ? "Un e-mail de validation a été envoyé au client."
          : redirectUrl
            ? "Échec de l’envoi. Transmettez ce lien au client avant l’expiration de la demande " + redirectUrl
            : "Échec de l’envoi. Renvoyez le lien depuis la réservation.";
        setModalMsg(
          (isEditing ? "Le nouveau créneau" : "La réservation") +
            " reste en attente de validation de la carte. " + action +
            (tableReassigned ? " Nouvelle table " + tableChange?.newTableName : ""),
        );
        setPostModalRedirect(true);
        setModalOpen(true);
        return;
      }

      router.push("/dashboard/webapp/reservations");
    } catch (err) {
      // ✅ Cas “aucune table dispo” => backend 409 avec code
      const code = err?.response?.data?.code;
      if (code === "NO_TABLE_AVAILABLE") {
        setModalTitle("Aucune table disponible");
        setModalMsg(
          "Aucune table n’est disponible pour ce créneau.\nVous devez contacter le client pour proposer un autre horaire ou une autre date.",
        );
        setPostModalRedirect(false);
        setModalOpen(true);
        return;
      }

      if (code === "SLOT_COVER_CAPACITY_EXCEEDED") {
        setModalTitle("Créneau complet");
        setModalMsg(
          "Ce créneau est complet en nombre de couverts. Vous pouvez proposer un autre horaire au client.",
        );
        setPostModalRedirect(false);
        setModalOpen(true);
        return;
      }

      if (code === "SERVICE_COVER_CAPACITY_EXCEEDED") {
        setModalTitle("Service complet");
        setModalMsg(
          err?.response?.data?.message ||
            "La capacité maximale de ce service est atteinte. Vous pouvez proposer un autre service ou une autre date au client.",
        );
        setPostModalRedirect(false);
        setModalOpen(true);
        return;
      }

      setError(
        err.response?.data?.message ||
          "Une erreur est survenue lors de la soumission de la réservation.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  function formatTimeDisplay(reservationTime) {
    const [hour, minute] = reservationTime.split(":");
    return `${hour}h${minute}`;
  }

  function handleTimeSelect(reservationTime) {
    setHasUserChangedSlot(true);
    setReservationData((prevData) => ({
      ...prevData,
      reservationTime,
      table:
        structuredTableAssignmentEnabled && tableInputMode !== "manual"
          ? isEditing
            ? prevData.table
            : ""
          : prevData.table,
    }));

    if (structuredTableAssignmentEnabled && tableInputMode !== "manual") {
      setTableSelectionInfo("");
    }
  }

  const canPickTime = Boolean(reservationData.numberOfGuests);
  const canSubmit = Boolean(reservationData.reservationTime) && !isSubmitting;

  const reservationDateLabel = reservationData?.reservationDate
    ? new Intl.DateTimeFormat("fr-FR", {
        weekday: "short",
        day: "2-digit",
        month: "short",
        year: "numeric",
      }).format(reservationData.reservationDate)
    : "";

  const hasPickedSlot =
    Boolean(reservationData.numberOfGuests) &&
    Boolean(reservationData.reservationDate) &&
    Boolean(reservationData.reservationTime);

  const currentTableOption = useMemo(() => {
    if (
      !isEditing ||
      !structuredTableAssignmentEnabled ||
      tableInputMode === "manual" ||
      hasUserChangedSlot
    ) {
      return null;
    }

    const selectionKey = String(reservationData.table || "");
    if (!selectionKey) return null;

    const exists = (availableTables || []).some(
      (table) => String(table._id) === selectionKey,
    );
    if (exists) return null;

    const tableIds = getConfiguredTableIdsFront(props.reservation?.table);

    return {
      _id: selectionKey,
      tableIds,
      name: props.reservation?.table?.name || "Table actuelle",
      seats: props.reservation?.table?.seats || null,
      kind: tableIds.length > 1 ? "combo" : "single",
    };
  }, [
    isEditing,
    structuredTableAssignmentEnabled,
    tableInputMode,
    hasUserChangedSlot,
    props.reservation,
    availableTables,
    reservationData.table,
  ]);

  const tablesForSelect = currentTableOption
    ? [currentTableOption, ...(availableTables || [])]
    : availableTables || [];

  const tableRoomMetaMap = useMemo(() => {
    return buildFloorPlanRoomMetaByTableId(
      props.restaurantData?.reservationsSettings?.floorplan?.rooms || [],
    );
  }, [props.restaurantData?.reservationsSettings?.floorplan?.rooms]);

  const tablesForSelectWithRoom = useMemo(() => {
    return (tablesForSelect || []).map((table) => {
      const roomEntries = getConfiguredTableIdsFront(table)
        .map((id) => tableRoomMetaMap.get(String(id)))
        .filter(Boolean);

      const roomNames = Array.from(
        new Set(
          roomEntries.map((entry) =>
            entry?.enabled === false
              ? `${entry.roomName} (désactivée)`
              : entry.roomName,
          ),
        ),
      );

      let roomName = "Autres tables";
      if (roomNames.length === 1) {
        roomName = roomNames[0];
      } else if (roomNames.length > 1) {
        roomName = "Combinaisons";
      }

      return {
        ...table,
        roomName,
      };
    });
  }, [tablesForSelect, tableRoomMetaMap]);

  const groupedTablesForSelect = useMemo(() => {
    const groupsMap = new Map();

    // ordre réel des salles dans le floorplan
    const roomOrder =
      props.restaurantData?.reservationsSettings?.floorplan?.rooms?.map(
        (room) => String(room?.name || "").trim() || "Salle sans nom",
      ) || [];

    tablesForSelectWithRoom.forEach((table) => {
      const roomName = String(table?.roomName || "Autres tables");

      if (!groupsMap.has(roomName)) {
        groupsMap.set(roomName, []);
      }

      groupsMap.get(roomName).push(table);
    });

    const groups = Array.from(groupsMap.entries()).map(([label, tables]) => ({
      label,
      tables,
    }));

    groups.sort((a, b) => {
      const ia = roomOrder.indexOf(a.label);
      const ib = roomOrder.indexOf(b.label);

      const aKnown = ia !== -1;
      const bKnown = ib !== -1;

      if (aKnown && bKnown) return ia - ib;
      if (aKnown) return -1;
      if (bKnown) return 1;

      if (a.label === "Autres tables") return 1;
      if (b.label === "Autres tables") return -1;

      return a.label.localeCompare(b.label, "fr");
    });

    return groups;
  }, [
    tablesForSelectWithRoom,
    props.restaurantData?.reservationsSettings?.floorplan?.rooms,
  ]);

  useEffect(() => {
    if (!manageDisponibilities) return;
    if (!hasPickedSlot) return;

    const list = Array.isArray(tablesForSelect) ? tablesForSelect : [];
    if (list.length !== 1) return;

    const onlyId = list[0]?._id ? String(list[0]._id) : "";
    if (!onlyId) return;

    // si aucune table enregistrée dans le state => on force
    if (!reservationData.table) {
      setReservationData((prev) => ({ ...prev, table: onlyId }));
      setHasUserChangedTable(true); // pour que l’edit envoie `table`
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manageDisponibilities, hasPickedSlot, tablesForSelect]);

  if (isLoading) {
    return (
      <section className="flex items-center justify-center flex-1">
        <div className="inline-flex items-center gap-2 rounded-2xl border border-darkBlue/10 bg-white/70 px-4 py-3 text-sm text-darkBlue/70">
          <Loader2 className="size-4 animate-spin" />
          <span className="italic">{t("messages.loading")}</span>
        </div>
      </section>
    );
  }

  return (
    <>
      {/* ✅ MODALE */}
      <InfoModal
        open={modalOpen}
        title={modalTitle}
        message={modalMsg}
        confirmLabel="Compris"
        onClose={closeModal}
      />

      <section className="flex flex-col gap-4">
        <div className="bg-lightGrey">
          <div className="flex items-center justify-between gap-3 h-[50px]">
            <button
              onClick={() => router.push("/dashboard/webapp/reservations")}
              className="shrink-0 inline-flex items-center justify-center rounded-full border border-darkBlue/10 bg-white/70 hover:bg-darkBlue/5 transition p-3"
              aria-label={t("calendar.back", "Retour au calendrier")}
              title={t("calendar.back", "Retour au calendrier")}
            >
              <ChevronLeft className="size-5 text-darkBlue/70" />
            </button>

            <div className="min-w-0 flex-1 flex items-center gap-2">
              <div className="min-w-0">
                <p className="text-xl font-semibold text-darkBlue truncate">
                  {subtitle}
                </p>
                <p className="text-sm text-darkBlue/50 truncate">
                  {reservationDateLabel ? `${reservationDateLabel}` : ""}
                </p>
              </div>
            </div>
          </div>
        </div>

        <form onSubmit={handleFormSubmit} className="flex flex-col gap-4">
          {/* 1) Nombre de personnes */}
          <div className="w-full midTablet:max-w-[550px] rounded-3xl border border-darkBlue/10 bg-white/70 shadow-sm p-4 midTablet:p-6">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="inline-flex items-center gap-2 text-base font-semibold text-darkBlue">
                <CommunitySvg width={20} height={20} className="opacity-50" />
                <span>{t("labels.add.guests")}</span>
              </div>
              <span className="text-xs text-darkBlue/50">
                {t("messages.guestsHint", "Étape 1")}
              </span>
            </div>

            <div className="w-full mt-4 grid grid-cols-1">
              <input
                type="number"
                id="numberOfGuests"
                name="numberOfGuests"
                min={1}
                value={reservationData.numberOfGuests}
                onWheel={(e) => e.target.blur()}
                onChange={handleInputChange}
                required
                className="h-11 w-full rounded-2xl border border-darkBlue/10 bg-white/80 px-4 text-base outline-none transition placeholder:text-darkBlue/40 focus:border-blue/60 focus:ring-2 focus:ring-blue/20"
              />
            </div>
          </div>

          {/* 2) Date */}
          <div className="rounded-3xl border border-darkBlue/10 bg-white/70 shadow-sm p-4 midTablet:p-6">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="inline-flex items-center gap-2 text-base font-semibold text-darkBlue">
                <CalendarSvg width={20} height={20} className="opacity-50" />
                <span>{t("labels.add.date")}</span>
              </div>
              <span className="text-xs text-darkBlue/50">
                {t("messages.dateHintStep", "Étape 2")}
              </span>
            </div>

            <div className="mt-4 rounded-2xl border border-darkBlue/10 bg-white/80 p-2">
              <Calendar
                onChange={handleDateChange}
                value={reservationData.reservationDate}
                view="month"
                locale="fr-FR"
                tileDisabled={disableClosedDays}
                className="drop-shadow-sm"
              />
            </div>
          </div>

          {/* 3) Créneau */}
          <div className="rounded-3xl border border-darkBlue/10 bg-white/70 shadow-sm p-4 midTablet:p-6">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="inline-flex items-center gap-2 text-base font-semibold text-darkBlue">
                <ClockSvg width={20} height={20} className="opacity-50" />
                <span>{t("labels.add.time")}</span>
              </div>
              <span className="text-xs text-darkBlue/50">
                {t("messages.timeHintStep", "Étape 3")}
              </span>
            </div>

            <div className="mt-4">
              {!canPickTime ? (
                <div className="rounded-2xl border border-darkBlue/10 bg-white/70 p-4 text-sm text-darkBlue/60">
                  {t(
                    "messages.guestsFirst",
                    "Renseignez d’abord le nombre de personnes pour voir les créneaux.",
                  )}
                </div>
              ) : availableTimes.length > 0 ? (
                <div className="grid grid-cols-5 midTablet:grid-cols-6 gap-2">
                  {availableTimes.map((reservationTime) => {
                    const selected =
                      reservationData.reservationTime === reservationTime;
                    return (
                      <button
                        type="button"
                        key={reservationTime}
                        onClick={() => handleTimeSelect(reservationTime)}
                        className={[
                          "inline-flex items-center justify-center",
                          "h-10 px-4 rounded-lg midTablet:rounded-xl text-sm font-semibold",
                          "border transition",
                          selected
                            ? "bg-blue text-white border-blue shadow-sm"
                            : "bg-white/80 text-darkBlue border-darkBlue/10 hover:bg-darkBlue/5",
                        ].join(" ")}
                        aria-pressed={selected}
                      >
                        {formatTimeDisplay(reservationTime)}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-2xl border border-darkBlue/10 bg-white/70 p-4 text-sm text-darkBlue/60">
                  {t("labels.add.close")}
                </div>
              )}
            </div>
          </div>

          {/* Informations Client et Table */}
          <div className="rounded-3xl border border-darkBlue/10 bg-white/70 shadow-sm p-4 midTablet:p-6">
            <div className="grid grid-cols-1 midTablet:grid-cols-2 gap-6 midTablet:gap-8">
              <div className="flex flex-col gap-3">
                <label
                  htmlFor="customerName"
                  className="text-base font-semibold text-darkBlue inline-flex items-center gap-2"
                >
                  <UserSvg width={20} height={20} className="opacity-50" />
                  Informations client
                </label>
                <div className="flex gap-2">
                  <CustomerSuggestions restaurantId={props.restaurantData?._id} query={reservationData.customerFirstName} field="firstName" disabled={isEditing} onSelect={selectCustomer}>
                  <input
                    type="text"
                    name="customerFirstName"
                    placeholder="Prénom"
                    value={reservationData.customerFirstName}
                    onChange={handleInputChange}
                    className="h-11 w-full rounded-2xl border border-darkBlue/10 bg-white/80 px-4 text-base outline-none transition placeholder:text-darkBlue/40 focus:border-blue/60 focus:ring-2 focus:ring-blue/20"
                  />
                  </CustomerSuggestions>
                  <CustomerSuggestions restaurantId={props.restaurantData?._id} query={reservationData.customerLastName} field="lastName" disabled={isEditing} onSelect={selectCustomer}>
                  <input
                    type="text"
                    name="customerLastName"
                    placeholder="Nom"
                    value={reservationData.customerLastName}
                    onChange={handleInputChange}
                    className="h-11 w-full rounded-2xl border border-darkBlue/10 bg-white/80 px-4 text-base outline-none transition placeholder:text-darkBlue/40 focus:border-blue/60 focus:ring-2 focus:ring-blue/20"
                  />
                  </CustomerSuggestions>
                </div>
              </div>

              <div className="relative flex flex-col gap-3">
                <label
                  htmlFor="customerEmail"
                  className="text-base font-semibold text-darkBlue inline-flex items-center gap-2"
                >
                  <EmailSvg width={20} height={20} className="opacity-50" />
                  {t("labels.add.email")}
                </label>
                <CustomerSuggestions restaurantId={props.restaurantData?._id} query={reservationData.customerEmail} field="email" disabled={isEditing} onSelect={selectCustomer}>
                <input
                  type="email"
                  id="customerEmail"
                  name="customerEmail"
                  value={reservationData.customerEmail}
                  onChange={handleInputChange}
                  required={shouldRequestBankHold}
                  className="h-11 w-full rounded-2xl border border-darkBlue/10 bg-white/80 px-4 text-base outline-none transition placeholder:text-darkBlue/40 focus:border-blue/60 focus:ring-2 focus:ring-blue/20"
                />
                </CustomerSuggestions>
                <p className="text-[11px] ml-2 pt-1 text-darkBlue/55 absolute bottom-1 translate-y-full">
                  *Requis pour les rappels de réservation et les empreintes
                  bancaires
                </p>
              </div>

              <div className="flex flex-col gap-3">
                <label
                  htmlFor="customerPhone"
                  className="text-base font-semibold text-darkBlue inline-flex items-center gap-2"
                >
                  <PhoneSvg width={20} height={20} className="opacity-50" />
                  {t("labels.add.phone")}
                </label>
                <CustomerSuggestions restaurantId={props.restaurantData?._id} query={reservationData.customerPhone} field="phone" disabled={isEditing} onSelect={selectCustomer}>
                <input
                  type="tel"
                  id="customerPhone"
                  name="customerPhone"
                  value={reservationData.customerPhone}
                  onChange={handleInputChange}
                  className="h-11 w-full rounded-2xl border border-darkBlue/10 bg-white/80 px-4 text-base outline-none transition placeholder:text-darkBlue/40 focus:border-blue/60 focus:ring-2 focus:ring-blue/20"
                />
                </CustomerSuggestions>
              </div>

              <div className="flex flex-col gap-3">
                <label
                  htmlFor="table"
                  className="text-base font-semibold text-darkBlue inline-flex items-center gap-2"
                >
                  <TableSvg width={20} height={20} className="opacity-50" />
                  {t("labels.add.table")}
                </label>

                {structuredTableAssignmentEnabled ? (
                  tableInputMode === "manual" ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        id="table"
                        name="table"
                        value={reservationData.table}
                        onChange={handleManualTableChange}
                        placeholder="Saisir une table temporaire"
                        required={Boolean(manageDisponibilities)}
                        className="h-11 w-full rounded-2xl border border-darkBlue/10 bg-white/80 px-4 text-base outline-none transition placeholder:text-darkBlue/40 focus:border-blue/60 focus:ring-2 focus:ring-blue/20"
                      />

                      <button
                        type="button"
                        onClick={handleBackToTableList}
                        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-darkBlue/10 bg-white/80 text-darkBlue/60 transition hover:bg-darkBlue/5 hover:text-darkBlue"
                        aria-label="Choisir dans la liste"
                        title="Choisir dans la liste"
                      >
                        <List className="size-4" />
                      </button>
                    </div>
                  ) : (
                    <select
                      id="table"
                      name="table"
                      value={reservationData.table}
                      onChange={handleStructuredTableChange}
                      required={Boolean(hasPickedSlot && manageDisponibilities)}
                      className="h-11 w-full rounded-2xl border border-darkBlue/10 bg-white/80 px-4 text-base outline-none transition focus:border-blue/60 focus:ring-2 focus:ring-blue/20"
                    >
                      <option value="">
                        {manageDisponibilities
                          ? "Sélectionner une table"
                          : "Aucune table attribuée"}
                      </option>

                      {hasPickedSlot && tablesForSelect.length > 0
                        ? groupedTablesForSelect.map((group) => (
                            <optgroup key={group.label} label={group.label}>
                              {group.tables.map((table) => (
                                <option key={table._id} value={table._id}>
                                  {table.name
                                    ? `${table.name} · ${table.seats} places${
                                        table.kind === "combo"
                                          ? " (combinaison)"
                                          : ""
                                      }`
                                    : `Table de ${table.seats} places`}
                                </option>
                              ))}
                            </optgroup>
                          ))
                        : null}

                      {allowManualTableFallbackOption ? (
                        <option value={OTHER_TABLE_OPTION_VALUE}>Autre</option>
                      ) : null}
                    </select>
                  )
                ) : (
                  <input
                    type="text"
                    id="table"
                    name="table"
                    value={reservationData.table}
                    onChange={handleInputChange}
                    className="h-11 w-full rounded-2xl border border-darkBlue/10 bg-white/80 px-4 text-base outline-none transition placeholder:text-darkBlue/40 focus:border-blue/60 focus:ring-2 focus:ring-blue/20"
                  />
                )}

                {tableSelectionInfo ? (
                  <p className="text-sm text-orange">{tableSelectionInfo}</p>
                ) : structuredTableAssignmentEnabled && !hasPickedSlot ? (
                  <p className="text-sm text-darkBlue/60">
                    Choisissez un créneau pour voir les tables disponibles.
                  </p>
                ) : null}
              </div>
            </div>
          </div>

          {showFloorPlanSelector ? (
            <FloorPlanSelectorReservationsComponent
              reservationParameters={reservationParameters}
              tablesCatalog={catalogTables}
              reservations={reservations}
              selectedDate={reservationData.reservationDate}
              selectedTime={reservationData.reservationTime}
              availableTables={tablesForSelect}
              selectedTableValue={
                tableInputMode === "manual" ? "" : reservationData.table
              }
              onSelectTableValue={(nextValue) => {
                setTableInputMode("configured");
                setHasUserChangedTable(true);
                setTableSelectionInfo("");
                setReservationData((prevData) => ({
                  ...prevData,
                  table: nextValue,
                }));
              }}
            />
          ) : null}

          {!isEditing && bankHoldFeatureEnabled && (
            <div className="rounded-2xl border border-darkBlue/10 bg-white/60 p-4">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  name="requestBankHold"
                  checked={Boolean(reservationData.requestBankHold)}
                  onChange={handleInputChange}
                  className="mt-1 h-4 w-4 rounded border-darkBlue/20"
                />
                <div className="flex flex-col gap-1">
                  <span className="text-base font-semibold text-darkBlue">
                    Demander une empreinte bancaire
                  </span>
                  <span className="text-sm text-darkBlue/60">
                    Si cette option reste cochée, le client recevra un email
                    pour valider sa carte bancaire avant confirmation définitive
                    de la réservation.
                  </span>
                </div>
              </label>
            </div>
          )}

          {/* Commentaire */}
          <div className="rounded-3xl border border-darkBlue/10 bg-white/70 shadow-sm p-4 midTablet:p-6">
            <div className="flex flex-col gap-3">
              <label
                htmlFor="commentary"
                className="text-base font-semibold text-darkBlue inline-flex items-center gap-2"
              >
                <CommentarySvg width={20} height={20} className="opacity-50" />
                {t("labels.add.commentary")}
              </label>

              <textarea
                id="commentary"
                name="commentary"
                value={reservationData.commentary}
                onChange={handleInputChange}
                rows={5}
                className="w-full rounded-2xl border border-darkBlue/10 bg-white/80 px-4 py-3 text-base outline-none transition placeholder:text-darkBlue/40 focus:border-blue/60 focus:ring-2 focus:ring-blue/20 resize-none"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-2xl border border-red/20 bg-red/5 px-4 py-3 text-sm text-red">
              {error}
            </div>
          )}

          <div className="flex flex-col midTablet:flex-row items-stretch midTablet:items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => router.push("/dashboard/webapp/reservations")}
              className="inline-flex items-center justify-center gap-2 rounded-2xl border border-darkBlue/10 bg-white/70 hover:bg-darkBlue/5 transition px-5 h-11 text-sm font-semibold text-darkBlue"
            >
              <X className="size-4 text-darkBlue/60" />
              {t("buttons.cancel")}
            </button>

            <button
              type="submit"
              disabled={!canSubmit || isLoading || isSubmitting}
              className={[
                "inline-flex items-center justify-center gap-2 rounded-2xl px-5 h-11",
                "text-sm font-semibold text-white",
                "bg-blue hover:bg-blue/90 active:scale-[0.98] transition",
                !canSubmit || isLoading || isSubmitting
                  ? "opacity-50 cursor-not-allowed"
                  : "",
              ].join(" ")}
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  {t("buttons.loading")}
                </>
              ) : (
                <>
                  <Save className="size-4" />
                  {isEditing ? t("buttons.update") : t("buttons.validate")}
                </>
              )}
            </button>
          </div>
        </form>
      </section>
    </>
  );
}
