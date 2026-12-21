import { useDayStatuses } from "@/components/_shared/reservations/day-status-filter";
import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/router";

// I18N
import { useTranslation } from "next-i18next";

// AXIOS
import axios from "axios";

// COMPONENTS
import ConfirmModalReservationsWebapp from "./confirm-modal.reservations.webapp";
import CalendarToolbarReservationsWebapp from "./calendar-toolbar.reservations.webapp";
import CalendarMonthReservationsWebapp from "./calendar-month.reservations.webapp";
import DayToolbarReservationsWebapp from "./day-toolbar.reservations.webapp";
import DayListReservationsWebapp from "./day-list.reservations.webapp";
import FloorPlanDrawerReservationsComponent from "../../reservations/floor-plan-drawer.reservations.component";
import QuickSlotClosuresReservationsComponent from "../../reservations/quick-slot-closures.reservations.component";
import ReservationsPeriodLoadingComponent from "@/components/_shared/reservations/reservations-period-loading.component";
import ReservationsPrintSheet, {
  getReservationsPrintTitle,
  openReservationsPrintDialog,
} from "@/components/_shared/reservations/reservations-print-sheet.component";
import ReservationPrintModal from "@/components/_shared/reservations/reservation-print-modal.component";
import {
  RESERVATION_DISPLAY_STATUS_KEYS,
  createReservationDisplayStatusBuckets,
  createReservationDisplayStatusCounter,
  getReservationDisplayStatus,
  getReservationMonthStatus,
} from "@/components/_shared/reservations/reservation-status.utils";
import { useReservationServiceClosure } from "../../reservations/use-reservation-service-closure.reservations";
import {
  matchesReservationGuestsFilter,
  RESERVATION_SEATS_FILTER_OPTIONS,
} from "../../reservations/reservation-filters.reservations";
import { countReservationCoversByService } from "@/_assets/utils/reservation-service-time";
import { buildQuickClosureSlots } from "@/_assets/utils/reservation-quick-slot-closure";

const EMPTY_RESERVATIONS = [];

export default function ListReservationsWebapp(props) {
  const { t } = useTranslation("reservations");
  const router = useRouter();

  const selectedDayKey =
    typeof router.query.day === "string" ? router.query.day : null;
  const focusedReservationId =
    typeof router.query.reservationId === "string"
      ? router.query.reservationId
      : null;
  const focusedNotificationId =
    typeof router.query.notificationId === "string"
      ? router.query.notificationId
      : null;

  /* ---------- States (général) ---------- */
  const [isConfirmationModalOpen, setIsConfirmationModalOpen] = useState(false);
  const [selectedReservation, setSelectedReservation] = useState(null);
  const [actionType, setActionType] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState(null);

  const [uncontrolledCurrentMonth, setUncontrolledCurrentMonth] = useState(() =>
    startOfMonth(new Date()),
  );
  const currentMonth = props.currentMonth || uncontrolledCurrentMonth;
  const setCurrentMonth = props.setCurrentMonth || setUncontrolledCurrentMonth;
  const [selectedDay, setSelectedDay] = useState(null);
  const [selectedStatuses, setSelectedStatuses] = useDayStatuses(
    props.restaurantData?._id,
    props.userId,
  );
  const [minSeatsFilter, setMinSeatsFilter] = useState(0);
  const [printMode, setPrintMode] = useState("day");
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);

  const calendarSearchRef = useRef(null);
  const daySearchRef = useRef(null);

  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [disableDayClick, setDisableDayClick] = useState(false);
  const [isFloorPlanDrawerOpen, setIsFloorPlanDrawerOpen] = useState(false);
  const [isQuickSlotDrawerOpen, setIsQuickSlotDrawerOpen] = useState(false);
  const [isFloorPlanPinned, setIsFloorPlanPinned] = useState(false);
  const autoMarkedNotificationRef = useRef(null);
  const restaurantId = props.restaurantData?._id
    ? String(props.restaurantData._id)
    : "";
  const cachedReservations = props.getCachedReservationsMonth
    ? props.getCachedReservationsMonth(currentMonth, restaurantId)
    : props.reservations || EMPTY_RESERVATIONS;
  const activePeriodReady = Array.isArray(cachedReservations);
  const activeReservations = activePeriodReady
    ? cachedReservations
    : EMPTY_RESERVATIONS;
  const floorPlanPinnedStorageKey = restaurantId
    ? `gusto:reservations:floor-plan-pinned:${restaurantId}`
    : "";
  const showPinnedFloorPlan = Boolean(selectedDay && isFloorPlanPinned);
  const {
    serviceClosureState,
    serviceFullSaving,
    serviceFullError,
    handleToggleServiceFull,
  } = useReservationServiceClosure({
    restaurantData: props.restaurantData,
    setRestaurantData: props.setRestaurantData,
  });
  const quickClosureSlots = useMemo(
    () =>
      selectedDay
        ? buildQuickClosureSlots(props.restaurantData, selectedDay)
        : [],
    [props.restaurantData, selectedDay],
  );
  const closedSlotCount = quickClosureSlots.filter(
    (slot) => slot.closed,
  ).length;

  const closeKeyboardOnly = useCallback(() => {
    setDisableDayClick(true);

    calendarSearchRef.current?.blur?.();
    daySearchRef.current?.blur?.();
    setIsKeyboardOpen(false);

    window.setTimeout(() => {
      setDisableDayClick(false);
    }, 400);
  }, []);

  const statusList = RESERVATION_DISPLAY_STATUS_KEYS;
  const dayStatusTabs = ["All", ...statusList];

  const statusTranslations = {
    All: t("list.status.all", "Toutes"),
    Waitlist: t("list.status.waitlist", "Liste d’attente"),
    Pending: t("list.status.pending", "En attente"),
    Confirmed: t("list.status.confirmed", "Confirmées"),
    Finished: t("list.status.finished", "Terminées"),
    Expired: t("list.status.expired", "Expirées"),
    NoShow: t("list.status.noShow", "No-shows"),
    Canceled: t("list.status.canceled", "Annulées"),
    Rejected: t("list.status.rejected", "Refusées"),
  };

  useEffect(() => {
    if (!selectedDayKey) {
      setSelectedDay(null);
      return;
    }

    const [y, m, d] = selectedDayKey.split("-").map(Number);
    if (!y || !m || !d) return;

    // midi pour éviter bugs fuseaux
    const nextSelectedDay = new Date(y, m - 1, d, 12, 0, 0, 0);
    setSelectedDay(nextSelectedDay);
    setCurrentMonth(startOfMonth(nextSelectedDay));
  }, [selectedDayKey, setCurrentMonth]);

  useEffect(() => {
    if (!restaurantId) return;
    const currentMonthKey = `${currentMonth.getFullYear()}-${pad2(
      currentMonth.getMonth() + 1,
    )}`;
    if (selectedDayKey && !selectedDayKey.startsWith(currentMonthKey)) return;
    props.ensureReservationsMonth?.(currentMonth, {
      restaurantId,
      prefetchAdjacent: true,
    });
  }, [
    currentMonth,
    props.ensureReservationsMonth,
    restaurantId,
    selectedDayKey,
  ]);

  useEffect(() => {
    if (!floorPlanPinnedStorageKey) {
      setIsFloorPlanPinned(false);
      return;
    }

    try {
      setIsFloorPlanPinned(
        localStorage.getItem(floorPlanPinnedStorageKey) === "true",
      );
    } catch {
      setIsFloorPlanPinned(false);
    }
  }, [floorPlanPinnedStorageKey]);

  const setFloorPlanPinnedPreference = useCallback(
    (nextValue) => {
      const next = Boolean(nextValue);
      setIsFloorPlanPinned(next);

      if (next) setIsFloorPlanDrawerOpen(false);
      if (!floorPlanPinnedStorageKey) return;

      try {
        localStorage.setItem(
          floorPlanPinnedStorageKey,
          next ? "true" : "false",
        );
      } catch {}
    },
    [floorPlanPinnedStorageKey],
  );

  const clearFocusedReservationId = useCallback(() => {
    if (!router.isReady) return;

    const nextQuery = { ...router.query };
    delete nextQuery.reservationId;
    delete nextQuery.notificationId;

    router.replace(
      {
        pathname: router.pathname,
        query: nextQuery,
      },
      undefined,
      { shallow: true, scroll: false },
    );
  }, [router]);

  const goBackToCalendar = useCallback(() => {
    if (!router.isReady) {
      setSelectedDay(null);
      return;
    }

    const nextQuery = { ...router.query };
    delete nextQuery.day;
    delete nextQuery.reservationId;
    delete nextQuery.notificationId;

    setSelectedDay(null);


    router.replace(
      {
        pathname: router.pathname,
        query: nextQuery,
      },
      undefined,
      { shallow: true, scroll: false },
    );
  }, [router]);

  /* =========================================================
   * Utilitaires date/heure
   * =======================================================*/
  function pad2(n) {
    return String(n).padStart(2, "0");
  }
  function startOfMonth(d) {
    return new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0);
  }
  function endOfMonth(d) {
    return new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999);
  }
  function toDateKey(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
  function getReservationDateTime(reservation) {
    const date = new Date(reservation.reservationDate);
    if (Number.isNaN(date.getTime())) return null;
    const time = String(reservation.reservationTime || "");
    const [hours = "00", minutes = "00"] = time.split(":");
    date.setHours(parseInt(hours, 10), parseInt(minutes, 10), 0, 0);
    return date;
  }
  function capitalizeFirst(s) {
    if (!s) return s;
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  useEffect(() => {
    if (!focusedReservationId) return;
    if (!activeReservations.length) return;

    const reservation = activeReservations.find(
      (item) => String(item?._id) === String(focusedReservationId),
    );
    if (!reservation) return;

    const reservationDateTime = getReservationDateTime(reservation);
    if (!reservationDateTime) return;

    setCurrentMonth(startOfMonth(reservationDateTime));
    setSelectedDay(
      new Date(
        reservationDateTime.getFullYear(),
        reservationDateTime.getMonth(),
        reservationDateTime.getDate(),
        12,
        0,
        0,
        0,
      ),
    );

  }, [focusedReservationId, activeReservations, setCurrentMonth]);

  useEffect(() => {
    if (!focusedNotificationId) {
      autoMarkedNotificationRef.current = null;
      return;
    }

    if (autoMarkedNotificationRef.current === focusedNotificationId) return;
    if (typeof props.markNotificationRead !== "function") return;

    autoMarkedNotificationRef.current = focusedNotificationId;
    Promise.resolve(props.markNotificationRead(focusedNotificationId)).catch(
      () => {
        autoMarkedNotificationRef.current = null;
      },
    );
  }, [focusedNotificationId, props.markNotificationRead]);

  /* =========================================================
   * Agrégats calendrier (pack par jour) + surbrillance recherche
   * =======================================================*/
  const monthGridDays = useMemo(() => {
    const monthStart = startOfMonth(currentMonth);
    const monthEnd = endOfMonth(currentMonth);
    const term = searchTerm.trim().toLowerCase();

    // Index par jour + comptage des matches de la recherche
    const dayAgg = {};
    activeReservations.forEach((r) => {
      const dt = getReservationDateTime(r);
      if (!dt) return;
      if (dt < monthStart || dt > monthEnd) return;
      if (!matchesReservationGuestsFilter(r, minSeatsFilter)) return;

      const key = toDateKey(dt);
      if (!dayAgg[key]) {
        dayAgg[key] = {
          date: new Date(dt),
          total: 0,
          byStatus: createReservationDisplayStatusCounter(),
          matchTotal: 0,
          matchByStatus: createReservationDisplayStatusCounter(),
        };
      }

      dayAgg[key].total += 1;
      const s = getReservationMonthStatus(r.status);
      if (dayAgg[key].byStatus[s] != null) {
        dayAgg[key].byStatus[s] += 1;
      }

      if (term) {
        const hay =
          `${r.customerName || ""} ${r.customerEmail || ""} ${r.customerPhone || ""} ${r.code || ""}`.toLowerCase();

        if (hay.includes(term)) {
          dayAgg[key].matchTotal += 1;

          if (dayAgg[key].matchByStatus[s] != null) {
            dayAgg[key].matchByStatus[s] += 1;
          }
        }
      }
    });

    // Construire une grille complète du mois (lundi → dimanche)
    const firstWeekday = new Date(monthStart).getDay(); // 0=dim...6=sam
    const leading = (firstWeekday + 6) % 7; // nb de cases avant le 1er du mois
    const last = new Date(monthEnd);
    const lastWeekday = last.getDay();
    const trailing = (7 - ((lastWeekday + 6) % 7) - 1 + 7) % 7; // nb de cases après le dernier jour

    const gridStart = new Date(monthStart);
    gridStart.setDate(gridStart.getDate() - leading);
    const gridEnd = new Date(monthEnd);
    gridEnd.setDate(gridEnd.getDate() + trailing);

    const days = [];
    for (
      let d = new Date(gridStart);
      d <= gridEnd;
      d.setDate(d.getDate() + 1)
    ) {
      const k = toDateKey(d);
      const inMonth = d.getMonth() === currentMonth.getMonth();
      const agg = dayAgg[k];
      days.push({
        date: new Date(d),
        key: k,
        inMonth,
        total: agg?.total || 0,
        byStatus: agg?.byStatus || createReservationDisplayStatusCounter(),
        matchTotal: agg?.matchTotal || 0,
        matchByStatus:
          agg?.matchByStatus || createReservationDisplayStatusCounter(),
      });
    }
    return days;
  }, [activeReservations, currentMonth, searchTerm, minSeatsFilter]);

  /* =========================================================
   * Données vue Jour (réservations du jour + par statut)
   * -> le filtre de recherche RESTE actif en drill-down
   * =======================================================*/
  const dayData = useMemo(() => {
    if (!selectedDay) {
      return {
        byStatus: {
          All: [],
          ...createReservationDisplayStatusBuckets(),
        },
        counts: {
          All: 0,
          ...createReservationDisplayStatusCounter(),
        },
        serviceCovers: { lunch: 0, dinner: 0 },
        reservations: [],
      };
    }

    const key = toDateKey(selectedDay);
    const term = searchTerm.trim().toLowerCase();

    const reservationsOfDay = activeReservations.filter((r) => {
      const dt = getReservationDateTime(r);
      return dt && toDateKey(dt) === key;
    });
    const serviceCovers = countReservationCoversByService(reservationsOfDay);

    // Liste filtrée et triée pour TOUTES
    const filteredSorted = reservationsOfDay
      .filter((r) => {
        if (!matchesReservationGuestsFilter(r, minSeatsFilter)) return false;

        if (term) {
          const hay =
            `${r.customerName || ""} ${r.customerEmail || ""} ${r.customerPhone || ""} ${r.code || ""}`.toLowerCase();
          if (!hay.includes(term)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const A = getReservationDateTime(a)?.getTime() || 0;
        const B = getReservationDateTime(b)?.getTime() || 0;
        return A - B;
      });

    const by = {
      All: filteredSorted.slice(),
      ...createReservationDisplayStatusBuckets(),
    };

    filteredSorted.forEach((r) => {
      const displayStatus = getReservationDisplayStatus(r.status);
      if (by[displayStatus]) by[displayStatus].push(r);
    });

    const counts = Object.fromEntries(
      dayStatusTabs.map((s) => [s, by[s].length]),
    );

    return {
      byStatus: by,
      counts,
      serviceCovers,
      reservations: reservationsOfDay,
    };
  }, [activeReservations, selectedDay, searchTerm, minSeatsFilter]);

  /* =========================================================
   * Navigation / actions
   * =======================================================*/
  function handleAddClick() {
    const date = selectedDay && [selectedDay.getFullYear(), String(selectedDay.getMonth() + 1).padStart(2, "0"), String(selectedDay.getDate()).padStart(2, "0")].join("-");
    router.push({ pathname: "/dashboard/webapp/reservations/add", query: date ? { date } : {} });
  }
  function handleParametersClick() {
    router.push(`/dashboard/webapp/reservations/parameters`);
  }
  function handlePrint(mode) {
    flushSync(() => {
      setIsPrintModalOpen(false);
      setPrintMode(mode);
    });
    const previousTitle = document.title;
    document.title = getReservationsPrintTitle(selectedDay, mode);
    const restoreTitle = () => {
      document.title = previousTitle;
      window.removeEventListener("afterprint", restoreTitle);
    };
    window.addEventListener("afterprint", restoreTitle);
    openReservationsPrintDialog();
  }
  function handleEditClick(reservation) {
    router.push(
      `/dashboard/webapp/reservations/add?reservationId=${reservation._id}`,
    );
  }
  function openModalForAction(reservation, action) {
    setSelectedReservation(reservation);
    setActionType(action);
    setIsConfirmationModalOpen(true);
  }
  function closeModal() {
    setSelectedReservation(null);
    setActionType(null);
    setIsConfirmationModalOpen(false);
    setError(null);
  }

  function handleOpenFloorPlanDrawer() {
    setIsFloorPlanDrawerOpen(true);
  }

  function handleCloseFloorPlanDrawer() {
    setIsFloorPlanDrawerOpen(false);
  }

  const updateReservationStatus = useCallback(
    (newStatus) => {
      if (!selectedReservation) return;
      setIsProcessing(true);
      setError(null);
      const token = localStorage.getItem("token");
      axios
        .put(
          `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${props.restaurantData?._id}/reservations/${selectedReservation._id}/status`,
          { status: newStatus },
          {
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
          },
        )
        .then((response) => {
          if (response.data?.reservation) {
            props.applyReservationUpdate?.(response.data.reservation);
          }
          closeModal();
        })
        .catch((error) => {
          console.error(`Error updating status to ${newStatus}:`, error);

          const status = error?.response?.status;
          const apiCode = error?.response?.data?.code;
          const apiMsg = error?.response?.data?.message;

          // ✅ Conflit de créneau / table (cas typique quand 2 résas sur le même slot)
          if (status === 409) {
            // si ton backend renvoie un code explicite
            if (apiCode === "NO_TABLE_AVAILABLE") {
              setError(
                "Ce créneau n’est plus disponible (aucune table libre).",
              );
              return;
            }

            // sinon on fallback sur un message clair
            setError(
              apiMsg ||
                "Ce créneau n’est plus disponible (table déjà occupée).",
            );
            return;
          }

          // ✅ Session / token
          if (status === 401 || status === 403) {
            setError("Session expirée. Reconnecte-toi.");
            return;
          }

          // ✅ fallback générique
          setError(
            apiMsg ||
              "Une erreur est survenue lors de la mise à jour du statut de la réservation.",
          );
        })
        .finally(() => {
          setIsProcessing(false);
        });
    },
    [selectedReservation, props.restaurantData, props.applyReservationUpdate],
  );

  function deleteReservation() {
    if (!selectedReservation) return;
    setIsProcessing(true);
    setError(null);
    const token = localStorage.getItem("token");
    axios
      .delete(
        `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${props.restaurantData?._id}/reservations/${selectedReservation._id}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
        },
      )
      .then(() => {
        props.removeReservationFromCache?.(selectedReservation._id);
        closeModal();
      })
      .catch((error) => {
        console.error("Error deleting reservation:", error);
        setError(
          "Une erreur est survenue lors de la suppression de la réservation.",
        );
      })
      .finally(() => {
        setIsProcessing(false);
      });
  }

  function captureBankHold(amountCents) {
    if (!selectedReservation) return;

    setIsProcessing(true);
    setError(null);

    const token = localStorage.getItem("token");

    axios
      .post(
        `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${props.restaurantData?._id}/reservations/${selectedReservation._id}/bank-hold/capture`,
        { amountCents },
        {
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
        },
      )
      .then((response) => {
        if (response.data?.reservation) {
          props.applyReservationUpdate?.(response.data.reservation);
        }
        closeModal();
      })
      .catch((error) => {
        console.error("Error capturing bank hold:", error);
        setError(
          error?.response?.data?.message ||
            "Une erreur est survenue lors de la capture de l’empreinte bancaire.",
        );
      })
      .finally(() => {
        setIsProcessing(false);
      });
  }

  function releaseBankHold() {
    if (!selectedReservation) return;

    setIsProcessing(true);
    setError(null);

    const token = localStorage.getItem("token");

    axios
      .post(
        `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${props.restaurantData?._id}/reservations/${selectedReservation._id}/bank-hold/release`,
        {},
        {
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
        },
      )
      .then((response) => {
        if (response.data?.reservation) {
          props.applyReservationUpdate?.(response.data.reservation);
        }
        closeModal();
      })
      .catch((error) => {
        console.error("Error releasing bank hold:", error);
        setError(
          error?.response?.data?.message ||
            "Une erreur est survenue lors de la libération de l’empreinte bancaire.",
        );
      })
      .finally(() => {
        setIsProcessing(false);
      });
  }

  function handleConfirmAction(amountCents) {
    if (!selectedReservation) return;

    if (actionType === "delete") {
      deleteReservation();
      return;
    }

    if (actionType === "finish" || actionType === "finished") {
      updateReservationStatus("Finished");
      return;
    }

    if (actionType === "confirm") {
      updateReservationStatus("Confirmed");
      return;
    }

    if (actionType === "cancel" || actionType === "canceled") {
      updateReservationStatus("Canceled");
      return;
    }

    if (actionType === "reject" || actionType === "rejected") {
      updateReservationStatus("Rejected");
      return;
    }

    if (actionType === "no_show") {
      updateReservationStatus("NoShow");
      return;
    }

    if (actionType === "capture_bank_hold") {
      captureBankHold(amountCents);
      return;
    }

    if (actionType === "release_bank_hold") {
      releaseBankHold();
      return;
    }

    console.warn("Unknown actionType in handleConfirmAction:", actionType);
  }

  const keepFocus = (ref) => {
    if (!ref?.current) return;
    requestAnimationFrame(() => {
      if (ref.current) {
        const el = ref.current;
        const end = el.value?.length ?? 0;
        el.focus();
        try {
          el.setSelectionRange(end, end);
        } catch {}
      }
    });
  };

  useEffect(() => {
    if (!isKeyboardOpen) return;

    const handler = (e) => {
      const target = e.target;

      const cal = calendarSearchRef.current;
      const day = daySearchRef.current;

      if (cal && (target === cal || cal.contains(target))) return;
      if (day && (target === day || day.contains(target))) return;

      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === "function") {
        e.stopImmediatePropagation();
      }

      closeKeyboardOnly();
    };

    window.addEventListener("touchstart", handler, {
      capture: true,
      passive: false,
    });
    window.addEventListener("pointerdown", handler, {
      capture: true,
      passive: false,
    });
    window.addEventListener("mousedown", handler, {
      capture: true,
      passive: false,
    });

    return () => {
      window.removeEventListener("touchstart", handler, { capture: true });
      window.removeEventListener("pointerdown", handler, { capture: true });
      window.removeEventListener("mousedown", handler, { capture: true });
    };
  }, [isKeyboardOpen, closeKeyboardOnly]);

  function handleSearchChangeCalendar(event) {
    setSearchTerm(event.target.value);
  }

  function handleSearchChangeDay(event) {
    setSearchTerm(event.target.value);
  }

  const calendarStatusList = statusList;

  return (
    <section className="flex flex-col gap-6">
      {serviceFullError ? (
        <p className="rounded-2xl border border-red/20 bg-red/5 px-4 py-3 text-sm text-red">
          {serviceFullError}
        </p>
      ) : null}

      {!selectedDay ? (
        <>
          <CalendarToolbarReservationsWebapp
            capitalizeFirst={capitalizeFirst}
            currentMonth={currentMonth}
            handleParametersClick={handleParametersClick}
            handleAddClick={handleAddClick}
            setCurrentMonth={setCurrentMonth}
            startOfMonth={startOfMonth}
            setSelectedDay={setSelectedDay}
            calendarSearchRef={calendarSearchRef}
            searchTerm={searchTerm}
            handleSearchChangeCalendar={handleSearchChangeCalendar}
            setSearchTerm={setSearchTerm}
            restaurantData={props.restaurantData}
            setIsKeyboardOpen={setIsKeyboardOpen}
            minSeatsFilter={minSeatsFilter}
            setMinSeatsFilter={setMinSeatsFilter}
            seatsFilterOptions={RESERVATION_SEATS_FILTER_OPTIONS}
            serviceFullActive={serviceClosureState.closed}
            serviceFullAutomatic={serviceClosureState.automatic}
            hasCurrentService={Boolean(serviceClosureState.currentService)}
            serviceFullSaving={serviceFullSaving}
            onToggleServiceFull={handleToggleServiceFull}
          />
          {activePeriodReady ? (
            <CalendarMonthReservationsWebapp
              monthGridDays={monthGridDays}
              toDateKey={toDateKey}
              searchTerm={searchTerm}
              setSelectedDay={setSelectedDay}
              selectedDay={selectedDay}
              statusList={calendarStatusList}
              disableDayClick={disableDayClick}
              isKeyboardOpen={isKeyboardOpen}
            />
          ) : (
            <ReservationsPeriodLoadingComponent />
          )}
        </>
      ) : (
        <>
          <DayToolbarReservationsWebapp
            selectedDay={selectedDay}
            setSelectedDay={setSelectedDay}
            handleBack={goBackToCalendar}
            handleParametersClick={handleParametersClick}
            handleAddClick={handleAddClick}
            setSearchTerm={setSearchTerm}
            calendarSearchRef={calendarSearchRef}
            keepFocus={keepFocus}
            selectedStatuses={selectedStatuses}
            setSelectedStatuses={setSelectedStatuses}
            statusTranslations={statusTranslations}
            dayData={dayData}
            daySearchRef={daySearchRef}
            searchTerm={searchTerm}
            handleSearchChangeDay={handleSearchChangeDay}
            setIsKeyboardOpen={setIsKeyboardOpen}
            handleOpenFloorPlanDrawer={handleOpenFloorPlanDrawer}
            hideFloorPlanButtonOnDesktop={showPinnedFloorPlan}
            floorPlanPinned={isFloorPlanPinned}
            onToggleFloorPlanPinned={() =>
              setFloorPlanPinnedPreference(!isFloorPlanPinned)
            }
            minSeatsFilter={minSeatsFilter}
            setMinSeatsFilter={setMinSeatsFilter}
            seatsFilterOptions={RESERVATION_SEATS_FILTER_OPTIONS}
            onOpenQuickSlotClosures={() => setIsQuickSlotDrawerOpen(true)}
            closedSlotCount={closedSlotCount}
            onOpenPrintModal={() => setIsPrintModalOpen(true)}
          />
          {activePeriodReady ? (
            <div
              className={
                showPinnedFloorPlan
                  ? "grid grid-cols-1 gap-6 min-[1024px]:grid-cols-2 min-[1024px]:items-start"
                  : "block"
              }
            >
              <div className="min-w-0">
                <QuickSlotClosuresReservationsComponent
                  open={isQuickSlotDrawerOpen}
                  onClose={() => setIsQuickSlotDrawerOpen(false)}
                  selectedDay={selectedDay}
                  restaurantData={props.restaurantData}
                  setRestaurantData={props.setRestaurantData}
                  slots={quickClosureSlots}
                />
                <DayListReservationsWebapp
                  selectedDay={selectedDay}
                  dayData={dayData}
                  selectedStatuses={selectedStatuses}
                  handleEditClick={handleEditClick}
                  openModalForAction={openModalForAction}
                  applyReservationUpdate={props.applyReservationUpdate}
                  focusedReservationId={focusedReservationId}
                  clearFocusedReservationId={clearFocusedReservationId}
                  restaurantId={props.restaurantData?._id}
                  tablesCatalog={
                    props.restaurantData?.reservationsSettings?.tables
                  }
                  compactRows={showPinnedFloorPlan}
                />
              </div>

              {showPinnedFloorPlan ? (
                <div className="hidden min-[1024px]:sticky min-[1024px]:top-6 min-[1024px]:block min-[1024px]:max-h-[calc(100vh-3rem)] min-[1024px]:min-h-[680px]">
                  <FloorPlanDrawerReservationsComponent
                    variant="panel"
                    open
                    restaurantId={props.restaurantData?._id}
                    restaurantData={props.restaurantData}
                    reservations={activeReservations}
                    selectedDay={selectedDay}
                    floorPlanPinned={isFloorPlanPinned}
                    onToggleFloorPlanPinned={() =>
                      setFloorPlanPinnedPreference(false)
                    }
                  />
                </div>
              ) : null}
            </div>
          ) : (
            <ReservationsPeriodLoadingComponent />
          )}
        </>
      )}

      <ConfirmModalReservationsWebapp
        isOpen={isConfirmationModalOpen}
        onClose={closeModal}
        key={`${props.restaurantData?._id}-${selectedReservation?._id}-${actionType}-${isConfirmationModalOpen}`}
        restaurantId={props.restaurantData?._id}
        onConfirm={handleConfirmAction}
        actionType={actionType}
        reservation={selectedReservation}
        isProcessing={isProcessing}
        error={error}
        t={t}
      />

      <FloorPlanDrawerReservationsComponent
        open={isFloorPlanDrawerOpen}
        onClose={handleCloseFloorPlanDrawer}
        restaurantId={props.restaurantData?._id}
        restaurantData={props.restaurantData}
        reservations={activeReservations}
        selectedDay={selectedDay}
        floorPlanPinned={isFloorPlanPinned}
        onToggleFloorPlanPinned={() =>
          setFloorPlanPinnedPreference(!isFloorPlanPinned)
        }
      />

      <ReservationsPrintSheet
        selectedDay={selectedDay}
        reservations={dayData.reservations}
        mode={printMode}
        tablesCatalog={props.restaurantData?.reservationsSettings?.tables}
      />

      {isPrintModalOpen ? (
        <ReservationPrintModal
          onClose={() => setIsPrintModalOpen(false)}
          onSelect={handlePrint}
        />
      ) : null}
    </section>
  );
}
