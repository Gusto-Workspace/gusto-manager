import { useEffect, useRef, useState, useCallback } from "react";
import { useRouter } from "next/router";

// AXIOS
import axios from "axios";

// JWT
import { jwtDecode } from "jwt-decode";
import { createAuthenticatedEventSource } from "@/_assets/utils/authenticated-events";
import { mergeReservationArrival } from "@/_assets/utils/reservation-arrival";
import { applyGiftRefund } from "@/_assets/utils/gift-card-refund.mjs";
import { isTakeAwayOrderVisible } from "@/_assets/utils/take-away-visibility";
import useAccountProfile from "./use-account-profile";
import useMenuList from "./use-menu-list";

const EMPTY_UNREAD_BY_MODULE = {
  reservations: 0,
  gift_cards: 0,
  employees: 0,
  my_planning: 0,
  take_away: 0,
};

const TAKE_AWAY_PERIOD_CACHE_LIMIT = 9;
const TAKE_AWAY_MUTATION_OVERRIDE_LIMIT = 500;
const ACCOUNTANT_DOCUMENTS_CACHE_TTL_MS = 5 * 60 * 1000;
const ACCOUNTANT_DOCUMENTS_CACHE_LIMIT = 200;

function inferRequiredModuleFromPath(pathname = "") {
  if (pathname.startsWith("/dashboard/webapp/reservations")) return "reservations";
  if (pathname.startsWith("/dashboard/webapp/gift-cards")) return "gift_cards";
  if (pathname.startsWith("/dashboard/webapp/take-away")) return "take_away";
  if (pathname.startsWith("/dashboard/webapp/time-clock")) return "employees";
  return null;
}

function buildAccountantDocumentsCacheKey(restaurantId, employeeId) {
  if (!restaurantId || !employeeId) return null;
  return `${String(restaurantId)}:${String(employeeId)}`;
}

function countUnreadTotal(byModule = {}) {
  return Object.values(byModule).reduce(
    (total, value) => total + (Number(value) || 0),
    0,
  );
}

function mergeRealtimeReservation(prevReservation, nextReservation) {
  if (!prevReservation) return nextReservation;
  if (!nextReservation) return prevReservation;

  return mergeReservationArrival(
    {
      ...prevReservation,
      ...nextReservation,
      customerName: nextReservation.customerName || prevReservation.customerName,
      customerSummary:
        nextReservation.customerSummary || prevReservation.customerSummary,
    },
    prevReservation,
  );
}

function rememberReservationArrival(updates, reservationId, arrival) {
  if (!arrival?.arrivalRevision) return false;
  const previous = updates.get(reservationId) || {};
  const latest = mergeReservationArrival(previous, arrival);
  if (latest === previous) return false;
  updates.set(reservationId, latest);
  return true;
}

function padReservationDatePart(value) {
  return String(value).padStart(2, "0");
}

function toReservationDateKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  return `${date.getFullYear()}-${padReservationDatePart(
    date.getMonth() + 1,
  )}-${padReservationDatePart(date.getDate())}`;
}

function getReservationMonthRange(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  const fromDate = new Date(date.getFullYear(), date.getMonth(), 1);
  const toDate = new Date(date.getFullYear(), date.getMonth() + 1, 0);
  return {
    from: toReservationDateKey(fromDate),
    to: toReservationDateKey(toDate),
  };
}

function getReservationDateKeyFromPayload(reservation) {
  const raw = reservation?.reservationDate;
  if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10);
  }
  return toReservationDateKey(raw);
}

function isReservationInRange(reservation, from, to) {
  const dateKey = getReservationDateKeyFromPayload(reservation);
  return Boolean(dateKey && dateKey >= from && dateKey <= to);
}

function getTakeAwayOrderDateKey(order) {
  return toReservationDateKey(order?.scheduledFor);
}

function isTakeAwayOrderInRange(order, from, to) {
  if (!isTakeAwayOrderVisible(order)) return false;
  const dateKey = getTakeAwayOrderDateKey(order);
  return Boolean(dateKey && dateKey >= from && dateKey <= to);
}

function getTakeAwayOrderRestaurantId(order, fallback = "") {
  const value = order?.restaurant_id || order?.restaurantId || fallback;
  return value?._id ? String(value._id) : String(value || "");
}

function compareTakeAwayOrders(a, b) {
  return (
    new Date(b.scheduledFor) - new Date(a.scheduledFor) ||
    new Date(b.createdAt || 0) - new Date(a.createdAt || 0) ||
    String(b._id).localeCompare(String(a._id))
  );
}

function trimOldestMapEntries(map, limit) {
  while (map.size > limit) {
    const oldestKey = map.keys().next().value;
    map.delete(oldestKey);
  }
}

function getRestaurantReadParams(pathname = "") {
  return String(pathname).startsWith("/dashboard/webapp/reservations")
    ? { scope: "reservations" }
    : undefined;
}

export default function RestaurantContext() {
  const router = useRouter();

  const [restaurantData, setRestaurantData] = useState(null);
  const [callSenseEvents, setCallSenseEvents] = useState({});
  const [callSenseCountRevision, setCallSenseCountRevision] = useState(0);
  const [planningRevision, setPlanningRevision] = useState(0);
  const [planningStateRevision, setPlanningStateRevision] = useState(0);
  const [callSenseReadEvent, setCallSenseReadEvent] = useState({});
  const [callSenseReconnect, setCallSenseReconnect] = useState(0);
  const [callSenseIdentityChange, setCallSenseIdentityChange] = useState(null);
  const [reservationsList, setReservationsList] = useState([]);
  const [activePeriodLoading, setActivePeriodLoading] = useState(false);
  const [takeAwayOrdersList, setTakeAwayOrdersList] = useState([]);
  const [activeTakeAwayPeriodLoading, setActiveTakeAwayPeriodLoading] =
    useState(false);
  const [userConnected, setUserConnected] = useState(null);
  const [restaurantsList, setRestaurantsList] = useState([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [closeEditing, setCloseEditing] = useState(false);
  const [isAuth, setIsAuth] = useState(false);
  const accountProfileState = useAccountProfile(isAuth ? userConnected : null);
  const loadMenus = ["/dashboard", "/dashboard/dishes", "/dashboard/menus", "/dashboard/menus/add"].includes(router.pathname);
  const menuList = useMenuList(restaurantData, isAuth ? userConnected : null, loadMenus);

  const [unreadCounts, setUnreadCounts] = useState({
    total: 0,
    byModule: EMPTY_UNREAD_BY_MODULE,
  });

  // ✅ Liste de notifications (pour le drawer)
  const [notifications, setNotifications] = useState([]);
  const [notificationsNextCursor, setNotificationsNextCursor] = useState(null);
  const [notificationsNextCursorByModule, setNotificationsNextCursorByModule] =
    useState({
      all: null,
      reservations: null,
      gift_cards: null,
      employees: null,
      take_away: null,
    });
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const lastNotificationsSyncRef = useRef(0);

  // ✅ si tu veux garder tes variables existantes (compat UI)
  const newReservationsCount = unreadCounts.byModule.reservations || 0;
  const newGiftPurchasesCount = unreadCounts.byModule.gift_cards || 0;
  const newLeaveRequestsCount = unreadCounts.byModule.employees || 0;

  const hasFetchedDashboardDataRef = useRef(false);
  const sseRef = useRef(null);
  const employeeRestaurantSelectionRef = useRef(null);
  const currentPathRef = useRef("");
  const customersCacheRef = useRef(new Map());
  const customerDetailsRequestsRef = useRef(new Map());
  const reservationPeriodsCacheRef = useRef(new Map());
  const reservationPeriodRequestsRef = useRef(new Map());
  const reservationMutationOverridesRef = useRef(new Map());
  const reservationArrivalUpdatesRef = useRef(new Map());
  const activeReservationPeriodRef = useRef(null);
  const takeAwayPeriodsCacheRef = useRef(new Map());
  const takeAwayPeriodRequestsRef = useRef(new Map());
  const takeAwayPendingUpdatesRef = useRef(new Set());
  const takeAwayMutationOverridesRef = useRef(new Map());
  const activeTakeAwayPeriodRef = useRef(null);
  const takeAwayCacheGenerationRef = useRef(0);
  const accountantDocumentsCacheRef = useRef(new Map());
  const accountantDocumentsRequestsRef = useRef(new Map());
  const accountantDocumentsCacheGenerationRef = useRef(0);
  const accountantDocumentsUserIdRef = useRef(null);
  const currentRestaurantIdRef = useRef(null);

  useEffect(() => {
    currentPathRef.current = router.pathname || "";
  }, [router.pathname]);

  useEffect(() => {
    currentRestaurantIdRef.current = restaurantData?._id
      ? String(restaurantData._id)
      : null;
  }, [restaurantData?._id]);

  const syncAccountantDocumentsUser = useCallback((accountantId) => {
    const nextUserId = accountantId
      ? `accountant:${String(accountantId)}`
      : null;
    const previousUserId = accountantDocumentsUserIdRef.current;

    if (previousUserId !== nextUserId) {
      if (previousUserId !== null) {
        accountantDocumentsCacheRef.current.clear();
        accountantDocumentsRequestsRef.current.clear();
        accountantDocumentsCacheGenerationRef.current += 1;
      }
      accountantDocumentsUserIdRef.current = nextUserId;
    }
  }, []);

  useEffect(() => {
    syncAccountantDocumentsUser(
      userConnected?.role === "accountant" ? userConnected.id : null,
    );
  }, [
    userConnected?.id,
    userConnected?.role,
    syncAccountantDocumentsUser,
  ]);

  const peekAccountantDocumentsCache = useCallback(
    ({ restaurantId, employeeId, accountantId } = {}) => {
      const cacheKey = buildAccountantDocumentsCacheKey(
        restaurantId,
        employeeId,
      );
      if (!cacheKey) return null;
      if (
        accountantId &&
        accountantDocumentsUserIdRef.current &&
        accountantDocumentsUserIdRef.current !==
          `accountant:${String(accountantId)}`
      ) {
        return null;
      }

      const cached = accountantDocumentsCacheRef.current.get(cacheKey);
      return cached ? cached.documents : null;
    },
    [],
  );

  const fetchAccountantDocumentsCached = useCallback(
    async ({ restaurantId, employeeId, accountantId, force = false } = {}) => {
      syncAccountantDocumentsUser(accountantId);
      const cacheKey = buildAccountantDocumentsCacheKey(
        restaurantId,
        employeeId,
      );
      if (!cacheKey) return [];

      const cached = accountantDocumentsCacheRef.current.get(cacheKey);
      if (
        !force &&
        cached &&
        Date.now() - cached.updatedAt < ACCOUNTANT_DOCUMENTS_CACHE_TTL_MS
      ) {
        return cached.documents;
      }

      const inFlight = accountantDocumentsRequestsRef.current.get(cacheKey);
      if (inFlight) return inFlight;

      const token =
        typeof window !== "undefined" ? localStorage.getItem("token") : null;
      const cacheGeneration = accountantDocumentsCacheGenerationRef.current;
      const requestUrl = `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${restaurantId}/employees/${employeeId}/documents`;

      const requestPromise = axios
        .get(requestUrl, {
          ...(token
            ? { headers: { Authorization: `Bearer ${token}` } }
            : {}),
        })
        .then(({ data }) => {
          if (
            cacheGeneration !== accountantDocumentsCacheGenerationRef.current
          ) {
            return [];
          }

          const latestCached =
            accountantDocumentsCacheRef.current.get(cacheKey);

          // Un upload terminé pendant ce GET reste prioritaire sur sa réponse.
          if (latestCached && latestCached !== cached) {
            return latestCached.documents;
          }

          const documents = Array.isArray(data?.documents)
            ? data.documents
            : [];
          accountantDocumentsCacheRef.current.set(cacheKey, {
            documents,
            updatedAt: Date.now(),
          });
          trimOldestMapEntries(
            accountantDocumentsCacheRef.current,
            ACCOUNTANT_DOCUMENTS_CACHE_LIMIT,
          );
          return documents;
        })
        .finally(() => {
          if (
            accountantDocumentsRequestsRef.current.get(cacheKey) ===
            requestPromise
          ) {
            accountantDocumentsRequestsRef.current.delete(cacheKey);
          }
        });

      accountantDocumentsRequestsRef.current.set(cacheKey, requestPromise);
      return requestPromise;
    },
    [syncAccountantDocumentsUser],
  );

  const updateAccountantDocumentsCache = useCallback(
    ({ restaurantId, employeeId, documents, accountantId } = {}) => {
      const cacheKey = buildAccountantDocumentsCacheKey(
        restaurantId,
        employeeId,
      );
      if (!cacheKey) return;
      if (
        accountantId &&
        accountantDocumentsUserIdRef.current !==
          `accountant:${String(accountantId)}`
      ) {
        return;
      }

      accountantDocumentsCacheRef.current.set(cacheKey, {
        documents: Array.isArray(documents) ? documents : [],
        updatedAt: Date.now(),
      });
      trimOldestMapEntries(
        accountantDocumentsCacheRef.current,
        ACCOUNTANT_DOCUMENTS_CACHE_LIMIT,
      );
    },
    [],
  );

  // ---------------------------
  // Notifications helpers (NEW)
  // ---------------------------

  const fetchNotifications = useCallback(
    async ({
      restaurantId = null,
      module = null,
      unreadOnly = false,
      limit = 30,
      cursor = null,
      reset = true,
    } = {}) => {
      const token =
        typeof window !== "undefined" ? localStorage.getItem("token") : null;
      const rid = restaurantId || restaurantData?._id;

      if (!token || !rid) return;

      const nextCursorKey = module || "all";

      if (reset) {
        if (!module) setNotificationsNextCursor(null);
        setNotificationsNextCursorByModule((prev) => ({
          ...prev,
          [nextCursorKey]: null,
        }));
      }

      setNotificationsLoading(true);

      try {
        const requestUrl = `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${rid}/notifications`;
        const { data } = await axios.get(requestUrl, {
          headers: { Authorization: `Bearer ${token}` },
          params: {
            limit,
            unreadOnly: unreadOnly ? "true" : "false",
            ...(module ? { module } : {}),
            ...(cursor ? { cursor } : {}),
          },
        });

        const items = Array.isArray(data?.notifications)
          ? data.notifications
          : [];
        const next = data?.nextCursor ?? null;

        if (!module) setNotificationsNextCursor(next);
        setNotificationsNextCursorByModule((prev) => ({
          ...prev,
          [nextCursorKey]: next,
        }));

        setNotifications((prev) => {
          if (reset) return items;

          const map = new Map(prev.map((n) => [String(n._id), n]));
          for (const n of items) map.set(String(n._id), n);

          return Array.from(map.values()).sort(
            (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
          );
        });

        lastNotificationsSyncRef.current = Date.now();
      } catch (e) {
        console.warn("Failed to fetch notifications list", e);
      } finally {
        setNotificationsLoading(false);
      }
    },
    [restaurantData?._id],
  );

  const fetchUnreadCounts = useCallback(async (token, rid) => {
    if (!token || !rid) return;

    const requestUrl = `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${rid}/notifications/unread-counts`;

    try {
      const { data } = await axios.get(requestUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });

      // attendu : { total, byModule: { reservations, gift_cards, employees } }
      setUnreadCounts({
        total: data?.total ?? 0,
        byModule: {
          reservations: data?.byModule?.reservations ?? 0,
          gift_cards: data?.byModule?.gift_cards ?? 0,
          employees: data?.byModule?.employees ?? 0,
          take_away: data?.byModule?.take_away ?? 0,
        },
      });
    } catch (e) {
      console.warn("Failed to fetch unread notifications counts", e);
      // en cas d'erreur -> on garde l'état précédent
    }
  }, []);

  function bumpUnreadLocal(moduleKey) {
    if (!moduleKey) return;

    setUnreadCounts((prev) => {
      const nextBy = {
        ...EMPTY_UNREAD_BY_MODULE,
        ...(prev?.byModule || {}),
      };
      nextBy[moduleKey] = (nextBy[moduleKey] || 0) + 1;

      const total = countUnreadTotal(nextBy);

      return { total, byModule: nextBy };
    });
  }

  const markNotificationRead = useCallback(
    async (notifId) => {
      const token =
        typeof window !== "undefined" ? localStorage.getItem("token") : null;
      const rid = restaurantData?._id;
      if (!token || !rid || !notifId) return;

      try {
        const { data } = await axios.post(
          `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${rid}/notifications/${notifId}/read`,
          {},
          { headers: { Authorization: `Bearer ${token}` } },
        );

        const updated = data?.notification;

        setNotifications((prev) =>
          prev.map((n) =>
            String(n._id) === String(notifId)
              ? updated
                ? updated
                : { ...n, read: true, readAt: new Date() }
              : n,
          ),
        );
      } catch (e) {
        console.warn("Failed to mark notification read", e);
      }
    },
    [restaurantData?._id],
  );

  const markAllRead = useCallback(
    async (module = null) => {
      const token =
        typeof window !== "undefined" ? localStorage.getItem("token") : null;
      const rid = restaurantData?._id;
      if (!token || !rid) return;

      try {
        await axios.post(
          `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${rid}/notifications/read-all`,
          {},
          {
            headers: { Authorization: `Bearer ${token}` },
            params: module ? { module } : {},
          },
        );

        setNotifications((prev) =>
          prev.map((n) => {
            if (n.read) return n;
            if (module && n.module !== module) return n;
            return { ...n, read: true, readAt: n.readAt || new Date() };
          }),
        );
      } catch (e) {
        console.warn("Failed to mark all notifications read", e);
      }
    },
    [restaurantData?._id],
  );

  const loadReservationPeriod = useCallback(
    async ({
      tokenOverride = null,
      restaurantId = null,
      from,
      to,
      force = false,
      activate = true,
    } = {}) => {
      const token =
        tokenOverride ||
        (typeof window !== "undefined" ? localStorage.getItem("token") : null);
      const rid = restaurantId || restaurantData?._id;

      if (!token || !rid || !from || !to) {
        if (activate) {
          setReservationsList([]);
          setActivePeriodLoading(false);
        }

        return [];
      }

      const period = {
        restaurantId: String(rid),
        from: String(from),
        to: String(to),
      };
      const canActivate = () =>
        !currentRestaurantIdRef.current ||
        currentRestaurantIdRef.current === period.restaurantId;
      const isActivePeriod = () => {
        const active = activeReservationPeriodRef.current;
        return (
          active?.restaurantId === period.restaurantId &&
          active?.from === period.from &&
          active?.to === period.to
        );
      };
      const cacheKey = `${period.restaurantId}:${period.from}:${period.to}`;
      const cached = reservationPeriodsCacheRef.current.get(cacheKey);

      if (activate && canActivate()) {
        activeReservationPeriodRef.current = period;
      }

      if (!force && cached) {
        if (activate && canActivate() && isActivePeriod()) {
          setReservationsList(cached.reservations);
          setActivePeriodLoading(false);
        }
        return cached.reservations;
      }

      const inFlight = reservationPeriodRequestsRef.current.get(cacheKey);
      if (!force && inFlight) {
        if (activate && canActivate() && isActivePeriod()) {
          setActivePeriodLoading(true);
        }
        const reservations = await inFlight;
        if (activate && reservations && canActivate() && isActivePeriod()) {
          setReservationsList(reservations);
        }
        if (activate && canActivate() && isActivePeriod()) {
          setActivePeriodLoading(false);
        }
        return reservations;
      }

      const requestUrl = `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${rid}/reservations`;

      if (activate) setActivePeriodLoading(true);

      const requestPromise = (async () => {
        try {
          const { data } = await axios.get(requestUrl, {
            headers: { Authorization: `Bearer ${token}` },
            params: { from: period.from, to: period.to },
          });

          let reservations = Array.isArray(data?.reservations)
            ? data.reservations
            : [];

          if (
            reservationPeriodRequestsRef.current.get(cacheKey) !==
            requestPromise
          ) {
            return null;
          }

          reservationMutationOverridesRef.current.forEach(
            (override, reservationId) => {
              const loaded = reservations.find(
                (item) => String(item?._id) === reservationId,
              );
              reservations = reservations.filter(
                (item) => String(item?._id) !== reservationId,
              );
              if (
                override &&
                isReservationInRange(override, period.from, period.to)
              ) {
                reservations.unshift(mergeReservationArrival(override, loaded));
              }
            },
          );
          reservations = reservations.map((reservation) =>
            mergeReservationArrival(
              reservation,
              reservationArrivalUpdatesRef.current.get(String(reservation._id)),
            ),
          );

          reservationPeriodsCacheRef.current.set(cacheKey, {
            ...period,
            reservations,
          });

          return reservations;
        } catch (e) {
          console.warn("Failed to fetch reservations list", e);
          return null;
        }
      })().finally(() => {
        if (
          reservationPeriodRequestsRef.current.get(cacheKey) === requestPromise
        ) {
          reservationPeriodRequestsRef.current.delete(cacheKey);
          if (activate && isActivePeriod()) setActivePeriodLoading(false);
        }
      });

      reservationPeriodRequestsRef.current.set(cacheKey, requestPromise);
      const reservations = await requestPromise;
      if (activate && reservations && canActivate() && isActivePeriod()) {
        setReservationsList(reservations);
      }
      return reservations;
    },
    [restaurantData?._id],
  );

  const ensureReservationsMonth = useCallback(
    async (date = new Date(), options = {}) => {
      const range = getReservationMonthRange(date);
      if (!range) return null;

      const reservations = await loadReservationPeriod({
        ...options,
        restaurantId: options.restaurantId || restaurantData?._id,
        ...range,
      });

      if (reservations && options.prefetchAdjacent !== false) {
        const sourceDate = date instanceof Date ? date : new Date(date);
        const adjacentDates = [
          new Date(sourceDate.getFullYear(), sourceDate.getMonth() - 1, 1),
          new Date(sourceDate.getFullYear(), sourceDate.getMonth() + 1, 1),
        ];

        window.setTimeout(() => {
          adjacentDates.forEach((adjacentDate) => {
            const adjacentRange = getReservationMonthRange(adjacentDate);
            loadReservationPeriod({
              ...options,
              restaurantId: options.restaurantId || restaurantData?._id,
              ...adjacentRange,
              activate: false,
              force: false,
            });
          });
        }, 0);
      }

      return reservations;
    },
    [loadReservationPeriod, restaurantData?._id],
  );

  const getCachedReservationsMonth = useCallback(
    (date = new Date(), restaurantId = null) => {
      const range = getReservationMonthRange(date);
      const rid = String(restaurantId || restaurantData?._id || "");
      if (!range || !rid) return null;

      const cacheKey = `${rid}:${range.from}:${range.to}`;
      const cached = reservationPeriodsCacheRef.current.get(cacheKey);
      return cached ? cached.reservations : null;
    },
    [restaurantData?._id],
  );

  const ensureReservationsDay = useCallback(
    async (date = new Date(), options = {}) => {
      const dateKey = toReservationDateKey(date);
      if (!dateKey) return null;
      const restaurantId = String(
        options.restaurantId || restaurantData?._id || "",
      );
      const coveringPeriod = Array.from(
        reservationPeriodsCacheRef.current.values(),
      ).find(
        (entry) =>
          entry.restaurantId === restaurantId &&
          entry.from <= dateKey &&
          entry.to >= dateKey,
      );

      return loadReservationPeriod({
        ...options,
        restaurantId,
        from: coveringPeriod?.from || dateKey,
        to: coveringPeriod?.to || dateKey,
      });
    },
    [loadReservationPeriod, restaurantData?._id],
  );

  const applyReservationUpdate = useCallback((reservation) => {
    if (!reservation?._id) return;
    const reservationId = String(reservation._id);
    const arrivalUpdates = reservationArrivalUpdatesRef.current;
    rememberReservationArrival(arrivalUpdates, reservationId, reservation);
    reservation = mergeReservationArrival(
      reservation,
      arrivalUpdates.get(reservationId),
    );
    reservationMutationOverridesRef.current.set(reservationId, reservation);
    if (reservationMutationOverridesRef.current.size > 500) {
      const oldestKey = reservationMutationOverridesRef.current
        .keys()
        .next().value;
      reservationMutationOverridesRef.current.delete(oldestKey);
    }

    reservationPeriodsCacheRef.current.forEach((entry, key) => {
      const previous = (entry.reservations || []).find(
        (item) => String(item?._id) === reservationId,
      );
      const withoutReservation = (entry.reservations || []).filter(
        (item) => String(item?._id) !== reservationId,
      );
      const nextReservations = isReservationInRange(
        reservation,
        entry.from,
        entry.to,
      )
        ? [mergeRealtimeReservation(previous, reservation), ...withoutReservation]
        : withoutReservation;

      reservationPeriodsCacheRef.current.set(key, {
        ...entry,
        reservations: nextReservations,
      });
    });

    const activePeriod = activeReservationPeriodRef.current;
    if (!activePeriod) return;
    setReservationsList((current) => {
      const list = Array.isArray(current) ? current : [];
      const previous = list.find((item) => String(item?._id) === reservationId);
      const withoutReservation = list.filter(
        (item) => String(item?._id) !== reservationId,
      );
      if (
        !isReservationInRange(reservation, activePeriod.from, activePeriod.to)
      ) {
        return withoutReservation;
      }
      return [
        mergeRealtimeReservation(previous, reservation),
        ...withoutReservation,
      ];
    });
  }, []);

  const applyReservationArrival = useCallback((arrival, restaurantId) => {
    if (String(currentRestaurantIdRef.current) !== String(restaurantId)) return;
    const reservationId = String(arrival?.reservationId || "");
    if (!reservationId) return;
    const updates = reservationArrivalUpdatesRef.current;
    if (!rememberReservationArrival(updates, reservationId, arrival)) return;

    const applyToList = (reservations) =>
      reservations.map((reservation) =>
        String(reservation?._id) === reservationId
          ? mergeReservationArrival(reservation, arrival)
          : reservation,
      );
    reservationPeriodsCacheRef.current.forEach((entry, key) => {
      reservationPeriodsCacheRef.current.set(key, {
        ...entry,
        reservations: applyToList(entry.reservations),
      });
    });
    setReservationsList((current) => applyToList(current || []));
  }, []);

  const removeReservationFromCache = useCallback((reservationId) => {
    const id = String(reservationId || "");
    if (!id) return;
    reservationArrivalUpdatesRef.current.delete(id);
    reservationMutationOverridesRef.current.set(id, null);

    reservationPeriodsCacheRef.current.forEach((entry, key) => {
      reservationPeriodsCacheRef.current.set(key, {
        ...entry,
        reservations: (entry.reservations || []).filter(
          (item) => String(item?._id) !== id,
        ),
      });
    });
    setReservationsList((current) =>
      (Array.isArray(current) ? current : []).filter(
        (item) => String(item?._id) !== id,
      ),
    );
  }, []);

  const loadTakeAwayOrderPeriod = useCallback(
    async ({
      restaurantId = null,
      from,
      to,
      force = false,
      activate = true,
    } = {}) => {
      const token =
        typeof window !== "undefined" ? localStorage.getItem("token") : null;
      const rid = String(restaurantId || restaurantData?._id || "");

      if (!token || !rid || !from || !to) {
        if (activate) {
          setTakeAwayOrdersList([]);
          setActiveTakeAwayPeriodLoading(false);
        }
        return [];
      }

      const period = { restaurantId: rid, from: String(from), to: String(to) };
      const requestGeneration = takeAwayCacheGenerationRef.current;
      const canActivate = () =>
        !currentRestaurantIdRef.current ||
        currentRestaurantIdRef.current === period.restaurantId;
      const cacheKey = `${period.restaurantId}:${period.from}:${period.to}`;
      const isActivePeriod = () => {
        const active = activeTakeAwayPeriodRef.current;
        return (
          active?.restaurantId === period.restaurantId &&
          active?.from === period.from &&
          active?.to === period.to
        );
      };

      if (activate && canActivate()) activeTakeAwayPeriodRef.current = period;

      const cached = takeAwayPeriodsCacheRef.current.get(cacheKey);
      if (!force && cached) {
        if (activate && canActivate() && isActivePeriod()) {
          setTakeAwayOrdersList(cached.orders);
          setActiveTakeAwayPeriodLoading(false);
        }
        return cached.orders;
      }

      const inFlight = takeAwayPeriodRequestsRef.current.get(cacheKey);
      if (!force && inFlight) {
        if (activate && canActivate() && isActivePeriod()) {
          setActiveTakeAwayPeriodLoading(true);
        }
        const orders = await inFlight;
        if (activate && orders && canActivate() && isActivePeriod()) {
          setTakeAwayOrdersList(orders);
          setActiveTakeAwayPeriodLoading(false);
        }
        return orders;
      }

      if (activate && canActivate()) setActiveTakeAwayPeriodLoading(true);

      // Keep every mutation observed during this read, even if the bounded
      // long-lived override cache rolls over while several pages are loading.
      const pendingUpdates = {
        restaurantId: rid,
        orders: new Map(takeAwayMutationOverridesRef.current),
      };
      takeAwayPendingUpdatesRef.current.add(pendingUpdates);
      const requestPromise = (async () => {
        try {
          const ordersById = new Map();
          let cursor = null;
          do {
            const { data } = await axios.get(
              `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${rid}/take-away/orders`,
              {
                headers: { Authorization: `Bearer ${token}` },
                params: {
                  dateFrom: period.from, dateTo: period.to, limit: 200,
                  pagination: "cursor", ...(cursor ? { cursor } : {}),
                },
              },
            );
            if (
              requestGeneration !== takeAwayCacheGenerationRef.current ||
              !canActivate() ||
              takeAwayPeriodRequestsRef.current.get(cacheKey) !== requestPromise
            ) return null;
            const pagination = data?.pagination;
            if (
              !Array.isArray(data?.orders) ||
              typeof pagination?.hasMore !== "boolean" ||
              (pagination.hasMore && (
                !/^[a-f\d]{24}$/i.test(pagination.nextCursor || "") ||
                (cursor && pagination.nextCursor >= cursor) ||
                data.orders.length === 0
              ))
            ) throw new Error("Invalid Take-away pagination response");
            data.orders.forEach((order) => {
              if (isTakeAwayOrderVisible(order)) ordersById.set(String(order._id), order);
            });
            cursor = pagination.hasMore ? pagination.nextCursor : null;
          } while (cursor);

          pendingUpdates.orders.forEach((override, orderId) => {
            const overrideOrder = override?.order || override;
            const overrideRestaurantId =
              override?.restaurantId ||
              getTakeAwayOrderRestaurantId(overrideOrder);
            if (overrideRestaurantId !== period.restaurantId) return;
            ordersById.delete(String(orderId));
            if (
              overrideOrder &&
              isTakeAwayOrderInRange(overrideOrder, period.from, period.to)
            ) {
              ordersById.set(String(orderId), overrideOrder);
            }
          });

          const orders = Array.from(ordersById.values()).sort(compareTakeAwayOrders);

          takeAwayPeriodsCacheRef.current.set(cacheKey, {
            ...period,
            orders,
          });
          trimOldestMapEntries(
            takeAwayPeriodsCacheRef.current,
            TAKE_AWAY_PERIOD_CACHE_LIMIT,
          );
          return orders;
        } catch (error) {
          console.warn("Failed to fetch Take-away orders", error);
          return null;
        }
      })().finally(() => {
        takeAwayPendingUpdatesRef.current.delete(pendingUpdates);
        if (
          takeAwayPeriodRequestsRef.current.get(cacheKey) === requestPromise
        ) {
          takeAwayPeriodRequestsRef.current.delete(cacheKey);
          if (activate && canActivate() && isActivePeriod()) {
            setActiveTakeAwayPeriodLoading(false);
          }
        }
      });

      takeAwayPeriodRequestsRef.current.set(cacheKey, requestPromise);
      const orders = await requestPromise;
      if (activate && orders && canActivate() && isActivePeriod()) {
        setTakeAwayOrdersList(orders);
      }
      return orders;
    },
    [restaurantData?._id],
  );

  const ensureTakeAwayOrdersMonth = useCallback(
    async (date = new Date(), options = {}) => {
      const range = getReservationMonthRange(date);
      if (!range) return null;

      const orders = await loadTakeAwayOrderPeriod({
        ...options,
        restaurantId: options.restaurantId || restaurantData?._id,
        ...range,
      });

      if (orders && options.prefetchAdjacent !== false) {
        const sourceDate = date instanceof Date ? date : new Date(date);
        const adjacentDates = [
          new Date(sourceDate.getFullYear(), sourceDate.getMonth() - 1, 1),
          new Date(sourceDate.getFullYear(), sourceDate.getMonth() + 1, 1),
        ];

        window.setTimeout(() => {
          adjacentDates.forEach((adjacentDate) => {
            loadTakeAwayOrderPeriod({
              ...options,
              restaurantId: options.restaurantId || restaurantData?._id,
              ...getReservationMonthRange(adjacentDate),
              activate: false,
              force: false,
            });
          });
        }, 0);
      }

      return orders;
    },
    [loadTakeAwayOrderPeriod, restaurantData?._id],
  );

  const getCachedTakeAwayOrdersMonth = useCallback(
    (date = new Date(), restaurantId = null) => {
      const range = getReservationMonthRange(date);
      const rid = String(restaurantId || restaurantData?._id || "");
      if (!range || !rid) return null;
      return (
        takeAwayPeriodsCacheRef.current.get(`${rid}:${range.from}:${range.to}`)
          ?.orders || null
      );
    },
    [restaurantData?._id],
  );

  const applyTakeAwayOrderUpdate = useCallback((order, restaurantId = "") => {
    if (!order?._id) return;
    const orderId = String(order._id);
    const rid = getTakeAwayOrderRestaurantId(
      order,
      restaurantId || currentRestaurantIdRef.current,
    );
    if (!rid) return;
    if (order.deletedAt) {
      customersCacheRef.current.clear();
      customerDetailsRequestsRef.current.clear();
    }
    // A delayed SSE or HTTP response cannot undo a logical deletion.
    const previousOverride = takeAwayMutationOverridesRef.current.get(orderId);
    const deletedDuringRead = Array.from(takeAwayPendingUpdatesRef.current).some(
      (pending) => pending.restaurantId === rid && pending.orders.get(orderId)?.order?.deletedAt,
    );
    if ((previousOverride?.order?.deletedAt || deletedDuringRead) && !order.deletedAt) return;
    takeAwayMutationOverridesRef.current.set(orderId, {
      order,
      restaurantId: rid,
    });
    takeAwayPendingUpdatesRef.current.forEach((pending) => {
      if (pending.restaurantId === rid) {
        pending.orders.set(orderId, { order, restaurantId: rid });
      }
    });
    trimOldestMapEntries(
      takeAwayMutationOverridesRef.current,
      TAKE_AWAY_MUTATION_OVERRIDE_LIMIT,
    );

    takeAwayPeriodsCacheRef.current.forEach((entry, key) => {
      if (entry.restaurantId !== rid) return;
      const previous = (entry.orders || []).find(
        (item) => String(item?._id) === orderId,
      );
      const withoutOrder = (entry.orders || []).filter(
        (item) => String(item?._id) !== orderId,
      );
      const orders = isTakeAwayOrderInRange(order, entry.from, entry.to)
        ? [{ ...previous, ...order }, ...withoutOrder].sort(compareTakeAwayOrders)
        : withoutOrder;
      takeAwayPeriodsCacheRef.current.set(key, { ...entry, orders });
    });

    const activePeriod = activeTakeAwayPeriodRef.current;
    if (!activePeriod || activePeriod.restaurantId !== rid) return;
    setTakeAwayOrdersList((current) => {
      const list = Array.isArray(current) ? current : [];
      const previous = list.find((item) => String(item?._id) === orderId);
      const withoutOrder = list.filter((item) => String(item?._id) !== orderId);
      if (!isTakeAwayOrderInRange(order, activePeriod.from, activePeriod.to)) {
        return withoutOrder;
      }
      return [{ ...previous, ...order }, ...withoutOrder].sort(compareTakeAwayOrders);
    });
  }, []);

  const isTakeAwayOrderDeleted = useCallback((orderId) => Boolean(
    takeAwayMutationOverridesRef.current.get(String(orderId))?.order?.deletedAt,
  ), []);

  const reconnectRealtime = useCallback(() => {
    if (sseRef.current) {
      try {
        sseRef.current.close();
      } catch {}
      sseRef.current = null;
    }

    const restaurantId = restaurantData?._id;
    const role = userConnected?.role;

    if (!restaurantId || !role) return;
    if (role === "accountant") return;

    const url = `${process.env.NEXT_PUBLIC_API_URL}/events/${restaurantId}`;
    const es = createAuthenticatedEventSource(url);
    sseRef.current = es;
    let connected = false;
    es.onopen = () => {
      setCallSenseReconnect((value) => value + 1);
      const period = activeReservationPeriodRef.current;
      if (connected && period?.restaurantId === String(restaurantId)) {
        reservationMutationOverridesRef.current.clear();
        void loadReservationPeriod({ ...period, force: true, activate: true });
      }
      connected = true;
    };

    es.onmessage = (evt) => {
      try {
        const payload = JSON.parse(evt.data);
        if (
          String(currentRestaurantIdRef.current || "") !== String(restaurantId)
        ) {
          return;
        }
        const payloadRestaurantId = String(
          payload?.restaurantId || payload?.notification?.restaurantId || "",
        );
        if (
          payloadRestaurantId &&
          payloadRestaurantId !== String(restaurantId)
        ) {
          return;
        }

        if (payload.type === "planning_changed") setPlanningRevision((previous) => previous + 1);
        if (payload.type === "planning_state_changed") setPlanningStateRevision((previous) => previous + 1);
        if (String(payload.type).startsWith("leave_request_") && String(payload.employeeId) === String(userConnected?.id)) {
          window.dispatchEvent(new CustomEvent("leaveRequestAdded", { detail: { restaurantId } }));
        }

        if (payload.type === "notification_created" && payload.notification) {
          const n = payload.notification;

          bumpUnreadLocal(n.module);

          setNotifications((prev) => {
            const id = String(n._id);
            if (prev.some((x) => String(x._id) === id)) return prev;
            return [n, ...prev].slice(0, 60);
          });
        }

        if (payload.type === "callsense_updated" && payload.call) {
          setCallSenseCountRevision((value) => value + 1);
          setCallSenseEvents((previous) => {
            const old = previous[payload.call.id];
            const ranks = { incoming: 0, initiated: 1, ringing: 2, answered: 3, completed: 4, missed: 4, failed: 4, busy: 4, canceled: 4 };
            if (old && (new Date(old.updatedAt) > new Date(payload.call.updatedAt) ||
              (ranks[old.status] || 0) > (ranks[payload.call.status] || 0))) return previous;
            const next = { ...previous, [payload.call.id]: payload.call };
            const keys = Object.keys(next);
            if (keys.length > 100) delete next[keys[0]];
            return next;
          });
        }

        if (payload.type === "callsense_status_changed") {
          setCallSenseReconnect((value) => value + 1);
        }
        if (payload.type === "callsense_customer_changed") setCallSenseIdentityChange({ restaurantId, phones: payload.phones || [], at: Date.now(), nonce: Math.random() });

        if (payload.type === "callsense_missed_read") {
          setCallSenseCountRevision((value) => value + 1);
          setCallSenseReadEvent((previous) => {
            const key = `${restaurantId}:${payload.callId || "all"}`;
            const next = { ...previous, [key]: payload };
            const keys = Object.keys(next);
            if (keys.length > 100) delete next[keys[0]];
            return next;
          });
        }

        if (payload.type === "leave_request_created") {
          setRestaurantData((prev) => {
            if (!prev) return prev;
            const empId = String(payload.employeeId);
            const lr = payload.leaveRequest;
            return {
              ...prev,
              employees: (prev.employees || []).map((e) => {
                if (String(e._id) !== empId) return e;
                const existing = e.leaveRequests || [];
                const already = existing.some(
                  (r) => String(r._id) === String(lr._id),
                );
                if (already) return e;
                return { ...e, leaveRequests: [...existing, lr] };
              }),
            };
          });
        }

        if (payload.type === "leave_request_updated") {
          setRestaurantData((prev) => {
            if (!prev) return prev;

            const employeeId = String(payload.employeeId || "");
            const leaveRequest = payload.leaveRequest;
            const nextShifts = Array.isArray(payload.shifts)
              ? payload.shifts
              : null;

            return {
              ...prev,
              employees: (prev.employees || []).map((employee) => {
                if (String(employee?._id) !== employeeId) {
                  return employee;
                }

                const currentLeaveRequests = Array.isArray(
                  employee.leaveRequests,
                )
                  ? employee.leaveRequests
                  : [];
                const hasLeaveRequest = currentLeaveRequests.some(
                  (request) =>
                    String(request?._id) === String(leaveRequest?._id),
                );

                return {
                  ...employee,
                  leaveRequests: hasLeaveRequest
                    ? currentLeaveRequests.map((request) =>
                        String(request?._id) === String(leaveRequest?._id)
                          ? { ...request, ...leaveRequest }
                          : request,
                      )
                    : leaveRequest
                      ? [...currentLeaveRequests, leaveRequest]
                      : currentLeaveRequests,
                  shifts: nextShifts || employee.shifts || [],
                };
              }),
            };
          });
        }

        if (payload.type === "leave_request_deleted") {
          setRestaurantData((prev) => {
            if (!prev) return prev;

            const employeeId = String(payload.employeeId || "");
            const leaveRequestId = String(payload.leaveRequestId || "");
            const nextShifts = Array.isArray(payload.shifts)
              ? payload.shifts
              : null;

            return {
              ...prev,
              employees: (prev.employees || []).map((employee) => {
                if (String(employee?._id) !== employeeId) {
                  return employee;
                }

                return {
                  ...employee,
                  leaveRequests: (employee.leaveRequests || []).filter(
                    (request) => String(request?._id) !== leaveRequestId,
                  ),
                  shifts: nextShifts || employee.shifts || [],
                };
              }),
            };
          });
        }

        if (payload.type === "employee_updated" && payload.employee) {
          const nextEmployee = payload.employee;
          const employeeId = String(nextEmployee?._id || "");

          if (employeeId) {
            setRestaurantData((prev) => {
              if (!prev) return prev;

              const employees = Array.isArray(prev.employees)
                ? prev.employees
                : [];

              if (
                !employees.some(
                  (employee) => String(employee?._id) === employeeId,
                )
              ) {
                return prev;
              }

              return {
                ...prev,
                employees: employees.map((employee) =>
                  String(employee?._id) === employeeId
                    ? nextEmployee
                    : employee,
                ),
              };
            });

            setUserConnected((prev) => {
              if (!prev || String(prev.id) !== employeeId) return prev;
              return {
                ...prev,
                firstname:
                  nextEmployee.firstname !== undefined
                    ? nextEmployee.firstname
                    : prev.firstname,
                lastname:
                  nextEmployee.lastname !== undefined
                    ? nextEmployee.lastname
                    : prev.lastname,
                email:
                  nextEmployee.email !== undefined
                    ? nextEmployee.email
                    : prev.email,
                phone:
                  nextEmployee.phone !== undefined
                    ? nextEmployee.phone
                    : prev.phone,
                profilePictureUrl:
                  nextEmployee?.profilePicture?.url || prev.profilePictureUrl,
              };
            });
          }
        }

        if (payload.type === "reservation_created" && payload.reservation) {
          const r = payload.reservation;

          customersCacheRef.current.clear();
          customerDetailsRequestsRef.current.clear();
          applyReservationUpdate(r);
        }

        if (payload.type === "reservation_updated" && payload.reservation) {
          const r = payload.reservation;

          customersCacheRef.current.clear();
          customerDetailsRequestsRef.current.clear();
          applyReservationUpdate(r);
        }

        if (payload.type === "reservation_arrival_updated") {
          applyReservationArrival(payload, restaurantId);
        }

        if (payload.type === "reservation_deleted" && payload.reservationId) {
          const deletedId = String(payload.reservationId);

          customersCacheRef.current.clear();
          customerDetailsRequestsRef.current.clear();
          removeReservationFromCache(deletedId);
        }

        if (
          ["takeaway_order_created", "takeaway_order_updated"].includes(
            payload.type,
          ) &&
          payload.order
        ) {
          customersCacheRef.current.clear();
          customerDetailsRequestsRef.current.clear();
          applyTakeAwayOrderUpdate(payload.order, payload.restaurantId);
        }

        if (payload.type === "takeaway_order_deleted" && payload.orderId) {
          applyTakeAwayOrderUpdate({
            _id: payload.orderId,
            restaurant_id: payload.restaurantId,
            deletedAt: new Date().toISOString(),
          }, payload.restaurantId);
        }

        if (payload.type === "takeaway_orders_deleted" && Array.isArray(payload.orderIds)) {
          payload.orderIds.forEach((orderId) => applyTakeAwayOrderUpdate({
            _id: orderId, restaurant_id: payload.restaurantId,
            deletedAt: new Date().toISOString(),
          }, payload.restaurantId));
        }

        if (payload.type === "takeaway_availability_updated") {
          setRestaurantData((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              takeAwaySettings: {
                ...(prev.takeAwaySettings || {}),
                blockedDates: Array.isArray(payload.blockedDates)
                  ? payload.blockedDates
                  : prev.takeAwaySettings?.blockedDates || [],
              },
            };
          });
        }

        if (
          payload.type === "reservation_settings_updated" &&
          payload.reservationsSettings
        ) {
          setRestaurantData((prev) => {
            if (!prev) return prev;
            if (
              payload.restaurantId &&
              String(payload.restaurantId) !== String(prev._id)
            ) {
              return prev;
            }

            return {
              ...prev,
              reservationsSettings: payload.reservationsSettings,
            };
          });
        }

        if (payload.type === "giftcard_refunded" || payload.type === "giftcard_refund_pending") {
          setRestaurantData((prev) => applyGiftRefund(prev, payload));
        }

        if (payload.type === "giftcard_purchased" && payload.purchase) {
          setRestaurantData((prev) => {
            if (!prev) return prev;
            const list = prev.purchasesGiftCards || [];
            const id = String(payload.purchase._id);
            const exists = list.some((x) => String(x._id) === id);
            if (exists) return prev;
            return {
              ...prev,
              purchasesGiftCards: [...list, payload.purchase],
            };
          });
        }

        if (payload.type === "notification_read") {
          const id = String(payload.notificationId);
          const moduleKey = payload.module;

          setNotifications((prev) =>
            prev.map((n) =>
              String(n._id) === id
                ? { ...n, read: true, readAt: new Date() }
                : n,
            ),
          );

          setUnreadCounts((prev) => {
            const nextBy = { ...EMPTY_UNREAD_BY_MODULE, ...prev.byModule };
            if (moduleKey && nextBy[moduleKey] > 0) nextBy[moduleKey] -= 1;

            const total = countUnreadTotal(nextBy);
            return { total, byModule: nextBy };
          });
        }

        if (payload.type === "notifications_read_all") {
          const mod = payload.module;
          const eligible = (n) => (!mod || n.module === mod) &&
            (!payload.publicOnly || !n.recipientEmployeeId) &&
            (!payload.recipientEmployeeId || n.recipientEmployeeId === payload.recipientEmployeeId);

          setNotifications((prev) =>
            prev.map((n) =>
              !n.read && eligible(n)
                ? { ...n, read: true, readAt: new Date() }
                : n,
            ),
          );

          setUnreadCounts((prev) => {
            const nextBy = {
              ...(mod ? prev.byModule : EMPTY_UNREAD_BY_MODULE),
            };
            if (mod) nextBy[mod] = 0;
            else if (payload.recipientEmployeeId) Object.assign(nextBy, prev.byModule, { my_planning: 0 });
            else if (payload.publicOnly) nextBy.my_planning = prev.byModule.my_planning || 0;
            const total = countUnreadTotal(nextBy);
            return { total, byModule: nextBy };
          });
        }
      } catch (e) {
        console.warn("Bad SSE payload", e);
      }
    };

    es.onerror = () => {
      // Le client SSE authentifié gère la reconnexion.
    };
  }, [
    applyTakeAwayOrderUpdate,
    applyReservationArrival,
    applyReservationUpdate,
    loadReservationPeriod,
    removeReservationFromCache,
    restaurantData?._id,
    userConnected?.id,
    userConnected?.role,
  ]);

  // --------------------------------------------------------
  // SSE: keep real-time injections + NEW notification events
  // --------------------------------------------------------

  useEffect(() => {
    reconnectRealtime();

    return () => {
      if (sseRef.current) {
        try {
          sseRef.current.close();
        } catch {}
        sseRef.current = null;
      }
    };
  }, [reconnectRealtime]);

  // ---------------------------
  // Misc helpers
  // ---------------------------

  function buildCustomersCacheKey({
    rid,
    page,
    limit,
    query,
    tag,
    source,
    showSourceFilter,
  }) {
    return JSON.stringify({
      rid: String(rid || ""),
      page: Number(page || 1),
      limit: Number(limit || 30),
      query: String(query || ""),
      tag: String(tag || "all"),
      source: showSourceFilter ? String(source || "all") : "all",
    });
  }

  function invalidateCustomersCache(rid) {
    const id = String(rid || "");
    if (!id) return;

    for (const k of customersCacheRef.current.keys()) {
      try {
        const obj = JSON.parse(k);
        if (String(obj.rid) === id) customersCacheRef.current.delete(k);
      } catch {}
    }

    for (const k of customerDetailsRequestsRef.current.keys()) {
      try {
        const obj = JSON.parse(k);
        if (String(obj.rid) === id) {
          customerDetailsRequestsRef.current.delete(k);
        }
      } catch {}
    }
  }

  function pruneCustomersCache(max = 50) {
    const map = customersCacheRef.current;
    if (map.size <= max) return;

    // supprime les plus vieux (ts le plus petit)
    const entries = Array.from(map.entries()).sort(
      (a, b) => (a[1]?.ts || 0) - (b[1]?.ts || 0),
    );
    const toRemove = entries.slice(0, Math.max(0, map.size - max));
    for (const [k] of toRemove) map.delete(k);
  }

  const fetchCustomersCached = useCallback(
    async ({
      rid,
      page = 1,
      limit = 30,
      query = "",
      tag = "all",
      source = "all",
      showSourceFilter = false,
      ttlMs = 60_000,
      force = false,
    } = {}) => {
      const token =
        typeof window !== "undefined" ? localStorage.getItem("token") : null;
      if (!token || !rid) return null;

      const key = buildCustomersCacheKey({
        rid,
        page,
        limit,
        query,
        tag,
        source,
        showSourceFilter,
      });

      const now = Date.now();
      const cached = customersCacheRef.current.get(key);

      if (!force && cached && now - cached.ts < ttlMs) {
        return cached.data; // ✅ cache hit
      }

      const { data } = await axios.get(
        `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${rid}/customers`,
        {
          headers: { Authorization: `Bearer ${token}` },
          params: {
            page,
            limit,
            ...(query ? { query } : {}),
            ...(tag && tag !== "all" ? { tag } : {}),
            ...(showSourceFilter && source !== "all" ? { source } : {}),
          },
        },
      );

      customersCacheRef.current.set(key, { ts: now, data });
      pruneCustomersCache(50);
      return data;
    },
    [],
  );

  const fetchCustomerDetailsCached = useCallback(
    async ({ rid, customerId, ttlMs = 60_000, force = false } = {}) => {
      const token =
        typeof window !== "undefined" ? localStorage.getItem("token") : null;
      if (!token || !rid || !customerId) return null;

      const key = JSON.stringify({
        rid: String(rid),
        type: "details",
        customerId: String(customerId),
      });
      const now = Date.now();
      const cached = customersCacheRef.current.get(key);

      if (!force && cached && now - cached.ts < ttlMs) {
        return cached.data;
      }

      const inFlight = customerDetailsRequestsRef.current.get(key);
      if (!force && inFlight) return inFlight;

      const requestPromise = axios
        .get(
          `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${rid}/customers/${customerId}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            params: {
              resaPage: 1,
              resaLimit: 6,
              giftPage: 1,
              giftLimit: 40,
              takeAwayPage: 1,
              takeAwayLimit: 40,
            },
          },
        )
        .then(({ data }) => {
          if (customerDetailsRequestsRef.current.get(key) === requestPromise) {
            customersCacheRef.current.set(key, { ts: Date.now(), data });
            pruneCustomersCache(50);
          }
          return data;
        })
        .finally(() => {
          if (customerDetailsRequestsRef.current.get(key) === requestPromise) {
            customerDetailsRequestsRef.current.delete(key);
          }
        });

      customerDetailsRequestsRef.current.set(key, requestPromise);
      return requestPromise;
    },
    [],
  );

  // ✅ peek synchro (évite skeleton si cache hit)
  function peekCustomersCache({
    rid,
    page = 1,
    limit = 30,
    query = "",
    tag = "all",
    source = "all",
    showSourceFilter = false,
    ttlMs = 60_000,
  } = {}) {
    if (!rid) return null;

    const key = buildCustomersCacheKey({
      rid,
      page,
      limit,
      query,
      tag,
      source,
      showSourceFilter,
    });

    const cached = customersCacheRef.current.get(key);
    if (!cached) return null;

    const now = Date.now();
    if (now - cached.ts >= ttlMs) return null;

    return cached.data;
  }

  const handleInvalidToken = useCallback(() => {
    employeeRestaurantSelectionRef.current = null;
    setRestaurantsList([]);
    setRestaurantData(null);
    setReservationsList([]);
    setActivePeriodLoading(false);
    setTakeAwayOrdersList([]);
    setActiveTakeAwayPeriodLoading(false);
    customersCacheRef.current.clear();
    customerDetailsRequestsRef.current.clear();
    reservationPeriodsCacheRef.current.clear();
    reservationPeriodRequestsRef.current.clear();
    reservationMutationOverridesRef.current.clear();
    reservationArrivalUpdatesRef.current.clear();
    activeReservationPeriodRef.current = null;
    takeAwayPeriodsCacheRef.current.clear();
    takeAwayPeriodRequestsRef.current.clear();
    takeAwayMutationOverridesRef.current.clear();
    activeTakeAwayPeriodRef.current = null;
    takeAwayCacheGenerationRef.current += 1;
    accountantDocumentsCacheRef.current.clear();
    accountantDocumentsRequestsRef.current.clear();
    accountantDocumentsCacheGenerationRef.current += 1;
    accountantDocumentsUserIdRef.current = null;
    currentRestaurantIdRef.current = null;
    setUserConnected(null);
    setNotifications([]);
    setNotificationsNextCursor(null);
    setNotificationsNextCursorByModule({
      all: null,
      reservations: null,
      gift_cards: null,
      employees: null,
      take_away: null,
    });
    setNotificationsLoading(false);
    setIsAuth(false);

    // ✅ stop le loader (sinon splash infini)
    setDataLoading(false);

    localStorage.removeItem("token");

    // ✅ reset counts
    setUnreadCounts({
      total: 0,
      byModule: EMPTY_UNREAD_BY_MODULE,
    });

    const path = typeof window !== "undefined" ? window.location.pathname : "";

    if (path.startsWith("/dashboard/login")) {
      router.replace("/dashboard/login");
      return;
    }

    const returnTo =
      typeof window !== "undefined"
        ? window.location.pathname +
          window.location.search +
          window.location.hash
        : "/dashboard";

    router.replace(`/dashboard/login?redirect=${encodeURIComponent(returnTo)}`);
  }, [router]);

  // ---------------------------
  // Fetch restaurant data
  // ---------------------------
  const fetchRestaurantData = useCallback(async (token, restaurantId) => {
    setDataLoading(true);

    let role = null;
    try {
      role = jwtDecode(token)?.role || null;
    } catch {}

    try {
      setNotifications([]);
      setNotificationsNextCursor(null);
      setNotificationsNextCursorByModule({
        all: null,
        reservations: null,
        gift_cards: null,
        employees: null,
        take_away: null,
      });
      setNotificationsLoading(false);

      if (role === "accountant") {
        const requestUrl = `${process.env.NEXT_PUBLIC_API_URL}/accountants/me`;
        const response = await axios.get(requestUrl, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const { restaurant, restaurants } = response.data || {};

        setRestaurantsList(restaurants || []);
        setRestaurantData(restaurant || null);
        setUnreadCounts({
          total: 0,
          byModule: EMPTY_UNREAD_BY_MODULE,
        });
        return;
      }

      if (role === "employee") {
        const requestUrl = `${process.env.NEXT_PUBLIC_API_URL}/employees/me`;

        const response = await axios.get(requestUrl, {
          headers: { Authorization: `Bearer ${token}` },
          params: getRestaurantReadParams(currentPathRef.current),
        });

        const { restaurant, restaurants } = response.data || {};
        const rid = restaurant?._id ? String(restaurant._id) : null;

        setRestaurantsList(restaurants || []);
        setRestaurantData(restaurant || null);

        if (restaurant?._id) {
          fetchUnreadCounts(token, rid);
        } else {
          setUnreadCounts({
            total: 0,
            byModule: EMPTY_UNREAD_BY_MODULE,
          });
        }

        return;
      }

      const requestUrl = `${process.env.NEXT_PUBLIC_API_URL}/owner/restaurants/${restaurantId}`;

      const response = await axios.get(requestUrl, {
        headers: { Authorization: `Bearer ${token}` },
        params: getRestaurantReadParams(currentPathRef.current),
      });

      const restaurant = response.data.restaurant;
      const rid = String(restaurant._id);

      setRestaurantData(restaurant);

      if (role === "owner") {
        fetchUnreadCounts(token, rid);
      } else {
        setUnreadCounts({
          total: 0,
          byModule: EMPTY_UNREAD_BY_MODULE,
        });
      }
    } catch (error) {
      if (error.response?.status === 403) {
        handleInvalidToken();
      } else {
        console.error(
          "Erreur lors de la récupération des données du restaurant:",
          error,
        );
      }
    } finally {
      setDataLoading(false);
    }
  }, [fetchUnreadCounts, handleInvalidToken]);

  const fetchRestaurantsList = useCallback(() => {
    const token = localStorage.getItem("token");

    if (!token) {
      handleInvalidToken();
      return;
    }

    let decodedToken;
    try {
      decodedToken = jwtDecode(token);
    } catch (error) {
      console.error("Invalid token:", error);
      handleInvalidToken();
      return;
    }

    const role = decodedToken.role;
    if (!decodedToken.id || !role) {
      console.error("Invalid token payload:", decodedToken);
      handleInvalidToken();
      return;
    }

    setDataLoading(true);

    // ----- OWNER -----
    if (role === "owner") {
      const requestUrl = `${process.env.NEXT_PUBLIC_API_URL}/owner/restaurants`;

      axios
        .get(requestUrl, {
          headers: { Authorization: `Bearer ${token}` },
          params: { ownerId: decodedToken.id },
        })
        .then((response) => {
          const restaurants = response.data.restaurants || [];

          setRestaurantsList(restaurants);

          if (!restaurants.length) {
            setRestaurantData(null);
            setReservationsList([]);
            setDataLoading(false);

            setIsAuth(true);
            return;
          }

          const requiredModule = inferRequiredModuleFromPath(currentPathRef.current);

          let selectedRestaurantId = decodedToken.restaurantId;

          if (!selectedRestaurantId && requiredModule) {
            const eligible = restaurants.find(
              (r) => r?.options?.[requiredModule] === true,
            );
            if (eligible?._id) selectedRestaurantId = eligible._id;
          }

          if (!selectedRestaurantId) selectedRestaurantId = restaurants[0]._id;

          fetchRestaurantData(token, selectedRestaurantId);
          setIsAuth(true);
        })
        .catch((error) => {
          if (error.response?.status === 403) {
            handleInvalidToken();
          } else {
            console.error(
              "Erreur lors de la récupération des restaurants (owner):",
              error,
            );
            setDataLoading(false);
          }
        });

      return;
    }

    // ----- EMPLOYEE -----
    if (role === "employee") {
      const requestUrl = `${process.env.NEXT_PUBLIC_API_URL}/employees/me`;

      axios
        .get(requestUrl, {
          headers: { Authorization: `Bearer ${token}` },
        })
        .then(async (res) => {
          const { restaurant, restaurants } = res.data;
          const rid = restaurant?._id ? String(restaurant._id) : null;

          setRestaurantsList(restaurants || []);
          setRestaurantData(restaurant || null);

          // ✅ notifications counts aussi pour employee
          if (restaurant?._id) {
            fetchUnreadCounts(token, rid);
          } else {
            setUnreadCounts({
              total: 0,
              byModule: EMPTY_UNREAD_BY_MODULE,
            });
          }

          // ✅ reset liste notifs (propre)
          setNotifications([]);
          setNotificationsNextCursor(null);
          setNotificationsNextCursorByModule({
            all: null,
            reservations: null,
            gift_cards: null,
            employees: null,
            take_away: null,
          });
          setNotificationsLoading(false);

          setIsAuth(true);
          setDataLoading(false);
        })
        .catch((error) => {
          if (error.response?.status === 403) {
            handleInvalidToken();
          } else {
            console.error(
              "Erreur lors de la récupération des restaurants (employee):",
              error,
            );
            setDataLoading(false);
          }
        });

      return;
    }

    // ----- ACCOUNTANT -----
    if (role === "accountant") {
      const requestUrl = `${process.env.NEXT_PUBLIC_API_URL}/accountants/me`;

      axios
        .get(requestUrl, {
          headers: { Authorization: `Bearer ${token}` },
        })
        .then((res) => {
          const { restaurant, restaurants } = res.data || {};
          setRestaurantsList(restaurants || []);
          setRestaurantData(restaurant || null);
          setUnreadCounts({
            total: 0,
            byModule: EMPTY_UNREAD_BY_MODULE,
          });
          setIsAuth(true);
          setDataLoading(false);
        })
        .catch((error) => {
          if (error.response?.status === 403) {
            handleInvalidToken();
          } else {
            console.error(
              "Erreur lors de la récupération de l'espace comptable:",
              error,
            );
            setDataLoading(false);
          }
        });

      return;
    }

    console.warn("Unknown role in token:", role);
    handleInvalidToken();
  }, [fetchRestaurantData, fetchUnreadCounts, handleInvalidToken]);

  function handleRestaurantSelect(restaurantId) {
    const token = localStorage.getItem("token");
    if (!token) return;

    let decoded;
    try {
      decoded = jwtDecode(token);
    } catch (err) {
      console.error("Invalid token:", err);
      handleInvalidToken();
      return;
    }

    const role = decoded.role;
    setDataLoading(true);

    setCloseEditing(true);
    customersCacheRef.current.clear();
    customerDetailsRequestsRef.current.clear();
    reservationPeriodsCacheRef.current.clear();
    reservationPeriodRequestsRef.current.clear();
    reservationMutationOverridesRef.current.clear();
    reservationArrivalUpdatesRef.current.clear();
    activeReservationPeriodRef.current = null;
    takeAwayPeriodsCacheRef.current.clear();
    takeAwayPeriodRequestsRef.current.clear();
    takeAwayMutationOverridesRef.current.clear();
    activeTakeAwayPeriodRef.current = null;
    takeAwayCacheGenerationRef.current += 1;
    currentRestaurantIdRef.current = String(restaurantId);
    setActivePeriodLoading(false);
    setReservationsList([]);
    setActiveTakeAwayPeriodLoading(false);
    setTakeAwayOrdersList([]);

    // ----- OWNER -----
    if (role === "owner") {
      const requestUrl = `${process.env.NEXT_PUBLIC_API_URL}/owner/change-restaurant`;
      axios
        .post(
          requestUrl,
          { restaurantId },
          { headers: { Authorization: `Bearer ${token}` } },
        )
        .then((response) => {
          const { token: updatedToken } = response.data;
          localStorage.setItem("token", updatedToken);
          fetchRestaurantData(updatedToken, restaurantId);
          setCloseEditing(false);
        })
        .catch((error) => {
          if (error.response?.status === 403) {
            handleInvalidToken();
          } else {
            console.error(
              "Erreur lors de la sélection du restaurant (owner):",
              error,
            );
            setDataLoading(false);
            setCloseEditing(false);
          }
        });
      return;
    }

    // ----- EMPLOYEE -----
    if (role === "employee") {
      const requestUrl = `${process.env.NEXT_PUBLIC_API_URL}/employees/change-restaurant`;
      const selection = {};
      employeeRestaurantSelectionRef.current = selection;
      axios
        .post(
          requestUrl,
          { restaurantId },
          { headers: { Authorization: `Bearer ${token}` } },
        )
        .then((response) => {
          if (employeeRestaurantSelectionRef.current !== selection) return;
          const { token: updatedToken } = response.data;
          localStorage.setItem("token", updatedToken);
          setUserConnected(jwtDecode(updatedToken));
          setRestaurantData(null);

          const employeeRequestUrl = `${process.env.NEXT_PUBLIC_API_URL}/employees/me`;
          axios
            .get(employeeRequestUrl, {
              headers: { Authorization: `Bearer ${updatedToken}` },
            })
            .then(async (res) => {
              if (employeeRestaurantSelectionRef.current !== selection) return;
              employeeRestaurantSelectionRef.current = null;
              const { restaurant, restaurants } = res.data;
              const rid = restaurant?._id
                ? String(restaurant._id)
                : String(restaurantId);
              setRestaurantsList(restaurants || []);
              setRestaurantData(restaurant || null);
              currentRestaurantIdRef.current = restaurant?._id ? rid : null;

              // ✅ reset drawer list
              setNotifications([]);
              setNotificationsNextCursor(null);
              setNotificationsNextCursorByModule({
                all: null,
                reservations: null,
                gift_cards: null,
                employees: null,
                take_away: null,
              });
              setNotificationsLoading(false);

              // ✅ refresh counts for new restaurant
              if (restaurant?._id) {
                fetchUnreadCounts(updatedToken, rid);
              } else {
                setUnreadCounts({
                  total: 0,
                  byModule: EMPTY_UNREAD_BY_MODULE,
                });
              }

              setDataLoading(false);

              setCloseEditing(false);
            })
            .catch((err) => {
              if (employeeRestaurantSelectionRef.current !== selection) return;
              employeeRestaurantSelectionRef.current = null;
              console.error(
                "Erreur lors de la récupération des données employé après changement de resto:",
                err,
              );
              setDataLoading(false);

              setCloseEditing(false);
            });
        })
        .catch((error) => {
          if (employeeRestaurantSelectionRef.current !== selection) return;
          employeeRestaurantSelectionRef.current = null;
          if (error.response?.status === 403) {
            handleInvalidToken();
          } else {
            console.error(
              "Erreur lors de la sélection du restaurant (employee):",
              error,
            );
            currentRestaurantIdRef.current = decoded.restaurantId ? String(decoded.restaurantId) : null;
            setDataLoading(false);
            setCloseEditing(false);
          }
        });
      return;
    }

    // ----- ACCOUNTANT -----
    if (role === "accountant") {
      // Ne jamais laisser les données de l'ancien établissement visibles
      // pendant la rotation du JWT et le chargement du restaurant suivant.
      setRestaurantData(null);
      const requestUrl = `${process.env.NEXT_PUBLIC_API_URL}/user/select-restaurant`;
      axios
        .post(
          requestUrl,
          { token, restaurantId },
          { headers: { Authorization: `Bearer ${token}` } },
        )
        .then(async (response) => {
          const updatedToken = response.data.token;
          localStorage.setItem("token", updatedToken);
          setUserConnected(jwtDecode(updatedToken));
          await fetchRestaurantData(updatedToken, restaurantId);
          setDataLoading(false);
          setCloseEditing(false);
          router.replace("/dashboard/accountant");
        })
        .catch((error) => {
          if (error.response?.status === 403) {
            handleInvalidToken();
          } else {
            console.error("Erreur sélection restaurant comptable:", error);
            setDataLoading(false);
            setCloseEditing(false);
          }
        });
      return;
    }

    setDataLoading(false);

    setCloseEditing(false);
  }

  async function refetchCurrentRestaurant({
    reconnectSSE = false,
    syncNotifications = true,
  } = {}) {
    const token =
      typeof window !== "undefined" ? localStorage.getItem("token") : null;
    const rid = restaurantData?._id;

    if (!token || !rid) return;

    const path = typeof window !== "undefined" ? window.location.pathname : "";
    if (!path.startsWith("/dashboard")) return;
    if (path.startsWith("/dashboard/login")) return;

    let decoded = null;
    try {
      decoded = jwtDecode(token);
    } catch (err) {
      console.error("Invalid token during refetch:", err);
      handleInvalidToken();
      return;
    }

    const role = decoded?.role;
    try {
      setDataLoading(true);

      if (role === "owner") {
        const requestUrl = `${process.env.NEXT_PUBLIC_API_URL}/owner/restaurants/${rid}`;

        const response = await axios.get(requestUrl, {
          headers: { Authorization: `Bearer ${token}` },
          params: getRestaurantReadParams(currentPathRef.current),
        });

        const restaurant = response?.data?.restaurant || null;

        setRestaurantData(restaurant);

        if (restaurant?._id) {
          await fetchUnreadCounts(token, String(restaurant._id));

          if (syncNotifications) {
            await fetchNotifications({
              restaurantId: String(restaurant._id),
              reset: true,
            });
          }
        }
      } else if (role === "employee") {
        const requestUrl = `${process.env.NEXT_PUBLIC_API_URL}/employees/me`;

        const res = await axios.get(requestUrl, {
          headers: { Authorization: `Bearer ${token}` },
        });

        const { restaurant, restaurants } = res.data || {};

        setRestaurantsList(restaurants || []);
        setRestaurantData(restaurant || null);

        if (restaurant?._id) {
          await fetchUnreadCounts(token, String(restaurant._id));

          if (syncNotifications) {
            await fetchNotifications({
              restaurantId: String(restaurant._id),
              reset: true,
            });
          }
        } else {
          setUnreadCounts({
            total: 0,
            byModule: EMPTY_UNREAD_BY_MODULE,
          });
        }
      } else if (role === "accountant") {
        const requestUrl = `${process.env.NEXT_PUBLIC_API_URL}/accountants/me`;
        const res = await axios.get(requestUrl, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const { restaurant, restaurants } = res.data || {};
        setRestaurantsList(restaurants || []);
        setRestaurantData(restaurant || null);
        setUnreadCounts({
          total: 0,
          byModule: EMPTY_UNREAD_BY_MODULE,
        });
      }

      if (reconnectSSE) {
        reconnectRealtime();
      }
    } catch (error) {
      if (error.response?.status === 403) {
        handleInvalidToken();
      } else {
        console.error("Erreur lors du refetch du restaurant:", error);
      }
    } finally {
      setDataLoading(false);
    }
  }

  async function resyncAfterForeground({ hard = false } = {}) {
    const activeReservationPeriod = activeReservationPeriodRef.current;
    const activeTakeAwayPeriod = activeTakeAwayPeriodRef.current;
    const shouldRefreshReservations = Boolean(
      activeReservationPeriod &&
        String(currentPathRef.current || "").includes("/reservations"),
    );
    const shouldRefreshTakeAway = Boolean(
      activeTakeAwayPeriod &&
        String(currentPathRef.current || "").includes("/take-away"),
    );

    if (shouldRefreshReservations) {
      // Un retour au premier plan peut arriver après la suspension du SSE.
      // Les overrides protègent normalement les mutations temps réel contre une
      // réponse HTTP plus ancienne, mais ils ne doivent pas écraser ici la
      // nouvelle lecture autoritative du serveur.
      reservationMutationOverridesRef.current.clear();

      const activeCacheKey = `${activeReservationPeriod.restaurantId}:${activeReservationPeriod.from}:${activeReservationPeriod.to}`;
      reservationPeriodsCacheRef.current.forEach((_entry, cacheKey) => {
        if (cacheKey !== activeCacheKey) {
          reservationPeriodsCacheRef.current.delete(cacheKey);
        }
      });
    }

    if (shouldRefreshTakeAway) {
      takeAwayMutationOverridesRef.current.forEach((override, orderId) => {
        if (!override?.order?.deletedAt) takeAwayMutationOverridesRef.current.delete(orderId);
      });
      const activeCacheKey = `${activeTakeAwayPeriod.restaurantId}:${activeTakeAwayPeriod.from}:${activeTakeAwayPeriod.to}`;
      takeAwayPeriodsCacheRef.current.forEach((_entry, cacheKey) => {
        if (cacheKey !== activeCacheKey) {
          takeAwayPeriodsCacheRef.current.delete(cacheKey);
        }
      });
    }

    await refetchCurrentRestaurant({
      reconnectSSE: true,
      syncNotifications: true,
    });

    if (shouldRefreshReservations) {
      await loadReservationPeriod({
        restaurantId: activeReservationPeriod.restaurantId,
        from: activeReservationPeriod.from,
        to: activeReservationPeriod.to,
        force: true,
        activate: true,
      });
    }

    if (shouldRefreshTakeAway) {
      await loadTakeAwayOrderPeriod({
        restaurantId: activeTakeAwayPeriod.restaurantId,
        from: activeTakeAwayPeriod.from,
        to: activeTakeAwayPeriod.to,
        force: true,
        activate: true,
      });
    }

    if (!hard) return;
  }

  function logout() {
    employeeRestaurantSelectionRef.current = null;
    localStorage.removeItem("token");
    setUserConnected(null);

    if (sseRef.current) {
      sseRef.current.close();
      sseRef.current = null;
    }

    setUnreadCounts({
      total: 0,
      byModule: EMPTY_UNREAD_BY_MODULE,
    });

    setRestaurantData(null);
    setReservationsList([]);
    setActivePeriodLoading(false);
    setTakeAwayOrdersList([]);
    setActiveTakeAwayPeriodLoading(false);
    customersCacheRef.current.clear();
    customerDetailsRequestsRef.current.clear();
    reservationPeriodsCacheRef.current.clear();
    reservationPeriodRequestsRef.current.clear();
    reservationMutationOverridesRef.current.clear();
    reservationArrivalUpdatesRef.current.clear();
    activeReservationPeriodRef.current = null;
    takeAwayPeriodsCacheRef.current.clear();
    takeAwayPeriodRequestsRef.current.clear();
    takeAwayMutationOverridesRef.current.clear();
    activeTakeAwayPeriodRef.current = null;
    takeAwayCacheGenerationRef.current += 1;
    accountantDocumentsCacheRef.current.clear();
    accountantDocumentsRequestsRef.current.clear();
    accountantDocumentsCacheGenerationRef.current += 1;
    accountantDocumentsUserIdRef.current = null;
    currentRestaurantIdRef.current = null;
    setRestaurantsList([]);
    setNotifications([]);
    setNotificationsNextCursor(null);
    setNotificationsNextCursorByModule({
      all: null,
      reservations: null,
      gift_cards: null,
      employees: null,
      take_away: null,
    });
    setNotificationsLoading(false);
    setIsAuth(false);
    router.replace("/dashboard/login");
  }

  // ----------------------------------------
  // Bootstrap fetch on dashboard navigation
  // ----------------------------------------
  useEffect(() => {
    const handleRouteChangeComplete = (url) => {
      if (!url.startsWith("/dashboard")) return;
      if (url.startsWith("/dashboard/admin")) return;
      if (url.startsWith("/dashboard/login")) return;
      if (/^\/dashboard\/seller(?:[/?#]|$)/.test(url)) return;

      if (!hasFetchedDashboardDataRef.current) {
        fetchRestaurantsList();
        hasFetchedDashboardDataRef.current = true;
      }
    };

    router.events.on("routeChangeComplete", handleRouteChangeComplete);
    return () => {
      router.events.off("routeChangeComplete", handleRouteChangeComplete);
    };
  }, [router.events, fetchRestaurantsList]);

  useEffect(() => {
    const path = router.pathname;

    if (!path.startsWith("/dashboard")) return;
    if (path.startsWith("/dashboard/admin")) return;
    if (path.startsWith("/dashboard/login")) return;
    if (/^\/dashboard\/seller(?:\/|$)/.test(path)) return;

    if (!hasFetchedDashboardDataRef.current) {
      fetchRestaurantsList();
      hasFetchedDashboardDataRef.current = true;
    }
  }, [router.pathname, fetchRestaurantsList]);

  useEffect(() => {
    const token = localStorage.getItem("token");
    if (!token) return;

    try {
      const decoded = jwtDecode(token);
      if (decoded) {
        setUserConnected(decoded);
        setIsAuth(true);
      }
    } catch (err) {
      console.error("Token invalide :", err);
      handleInvalidToken();
    }
  }, [router.pathname, handleInvalidToken]);

  return {
    restaurantData,
    menuList,
    planningRevision,
    planningStateRevision,
    callSenseEvents,
    callSenseCountRevision,
    callSenseReadEvent,
    callSenseReconnect,
    callSenseIdentityChange,
    setRestaurantData,
    reservationsList,
    setReservationsList,
    reservationsLoading: activePeriodLoading,
    activePeriodLoading,
    takeAwayOrdersList,
    takeAwayOrdersLoading: activeTakeAwayPeriodLoading,
    userConnected,
    setUserConnected,
    ...accountProfileState,
    restaurantsList,
    dataLoading,
    setDataLoading,
    setRestaurantsList,
    handleRestaurantSelect,
    fetchRestaurantsList,
    fetchRestaurantData,
    ensureReservationsMonth,
    ensureReservationsDay,
    getCachedReservationsMonth,
    loadReservationPeriod,
    applyReservationUpdate,
    applyReservationArrival,
    removeReservationFromCache,
    ensureTakeAwayOrdersMonth,
    getCachedTakeAwayOrdersMonth,
    loadTakeAwayOrderPeriod,
    applyTakeAwayOrderUpdate,
    isTakeAwayOrderDeleted,
    logout,
    setCloseEditing,
    closeEditing,
    isAuth,
    setIsAuth,
    newReservationsCount,
    newLeaveRequestsCount,
    newGiftPurchasesCount,
    unreadCounts,
    notifications,
    notificationsNextCursor,
    notificationsNextCursorByModule,
    notificationsLoading,
    fetchNotifications,
    lastNotificationsSyncRef,
    markNotificationRead,
    markAllRead,
    refetchCurrentRestaurant,
    reconnectRealtime,
    resyncAfterForeground,
    fetchCustomersCached,
    fetchCustomerDetailsCached,
    invalidateCustomersCache,
    peekCustomersCache,
    peekAccountantDocumentsCache,
    fetchAccountantDocumentsCached,
    updateAccountantDocumentsCache,
  };
}
