import { holdFields } from "@/_assets/utils/bank-hold";
import {
  useContext,
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";

// CONTEXT
import { GlobalContext } from "@/contexts/global.context";
import { useCallSense } from "@/components/_shared/callsense/callsense-context";
import { isCallSenseAvailableForRestaurant } from "@/components/_shared/callsense/callsense-availability";

// I18N
import { useTranslation } from "next-i18next";

// REACT HOOK FORM
import { useForm } from "react-hook-form";

// ICONS
import { Loader2, Menu } from "lucide-react";

// AXIOS
import axios from "axios";

// COMPONENTS
import RangesParametersComponent from "../../reservations/parameters/ranges.parameters.component";
import HoursParametersComponent from "../../reservations/parameters/hours.parameters.component";
import SlotsParametersComponent from "../../reservations/parameters/slots.parameters.component";
import AutomationsParametersComponent from "../../reservations/parameters/automations.parameters.component";
import EmailsParametersComponent from "../../reservations/parameters/emails.parameters.component";
import SmartParametersComponent from "../../reservations/parameters/smart.parameters.component";
import FloorPlanParametersComponent from "../../reservations/parameters/floor-plan.parameters.component";
import SidebarReservationsWebapp from "../_shared/sidebar.webapp";
import PushNotificationsSettingsWebapp from "../_shared/push-notifications-settings.webapp";
import BankHoldParametersComponent from "../../reservations/parameters/bank-hold.parameters.component";
import WaitlistParametersComponent from "../../reservations/parameters/waitlist.parameters.component";
import SmsRemindersReservationsComponent from "../../_shared/reservations/sms-reminders.reservations.component";
import CallSenseUsageReservationsComponent from "../../_shared/reservations/callsense-usage.reservations.component";
import {
  getSmartAvailabilitySetupState,
  SMART_AVAILABILITY_SETUP_ERROR_MESSAGE,
} from "../../reservations/parameters/smart-availability.guard";
import {
  areReservationEmailTemplatesEqual,
  buildReservationEmailTemplatesPayload,
  buildReservationEmailTemplatesState,
} from "../../../_shared/reservations/email-templates.reservations";
import { getReservationStatusLabel } from "@/components/_shared/reservations/reservation-status.utils";
import ParametersSearchReservationsComponent from "../../reservations/parameters-search.reservations.component";

const DEFAULT_DELETION_DURATION_MINUTES = 6 * 30 * 24 * 60;
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

// Helpers
const statusLabel = (status) => {
  const s = String(status || "").trim();
  if (!s) return "";
  if (s === "NoShow") return "No-show";
  return getReservationStatusLabel(s);
};

function fmtShortFR(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("fr-FR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function shallowEqual(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  for (const k of ak) {
    if (String(a[k]) !== String(b[k])) return false;
  }
  return true;
}

const WAITLIST_CLEANUP_DELAY_OPTIONS = [60, 120, 360, 720, 1440, 2880, 10080];

function normalizeWaitlistCleanupDelay(value) {
  const delay = Number(value ?? 1440);
  return WAITLIST_CLEANUP_DELAY_OPTIONS.includes(delay) ? delay : 1440;
}

function buildEmailsSectionSnapshot({
  templates,
  notifyRestaurantOnNewPublicReservation = false,
}) {
  return {
    templates: buildReservationEmailTemplatesState(templates),
    notify_restaurant_on_new_public_reservation: Boolean(
      notifyRestaurantOnNewPublicReservation,
    ),
  };
}

function areEmailsSectionSnapshotsEqual(left, right) {
  if (!left || !right) return false;

  return (
    Boolean(left.notify_restaurant_on_new_public_reservation) ===
      Boolean(right.notify_restaurant_on_new_public_reservation) &&
    areReservationEmailTemplatesEqual(left.templates, right.templates)
  );
}

function normalizeSlotCoverLimitDay(value) {
  const day = Math.floor(Number(value));
  return Number.isInteger(day) && day >= 0 && day <= 6 ? day : null;
}

function normalizeSlotCoverLimitsForForm(value = []) {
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

function buildSlotCoverLimitsPayload(value = []) {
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

function buildSlotCoverLimitsSnapshot(value = []) {
  return JSON.stringify(buildSlotCoverLimitsPayload(value));
}

export default function ParametersReservationComponent(props) {
  const { t } = useTranslation(["reservations", "restaurant"]);
  const { restaurantContext } = useContext(GlobalContext);
  const callSense = useCallSense();
  const parameterRestaurantId = props.restaurantData?._id || restaurantContext.restaurantData?._id;
  const callSenseAvailable = isCallSenseAvailableForRestaurant(callSense, parameterRestaurantId);

  const {
    register,
    watch,
    setValue,
    setFocus,
    trigger,
    reset,
    formState: { errors },
  } = useForm({
    shouldUnregister: false,
    defaultValues: {
      same_hours_as_restaurant: true,

      // Créneaux
      auto_accept: true,
      interval: "30",
      pending_duration_minutes: 120,
      pending_duration_unlimited: false,
      refuse_public_reservations_during_service: false,
      max_covers_lunch: "",
      max_covers_dinner: "",

      // Empreinte bancaire
      hold: holdFields(),
      bank_hold_amount_per_person: 0,

      // Automatisations
      auto_finish_reservations: false,

      deletion_duration: false,
      deletion_duration_minutes: DEFAULT_DELETION_DURATION_MINUTES,

      waitlist_enabled: false,
      waitlist_public_enabled: false,
      waitlist_auto_promote_enabled: false,
      waitlist_auto_cleanup_enabled: false,
      waitlist_auto_cleanup_delay_minutes: 1440,
      waitlist_public_offer_delay_minutes: 60,

      // Gestion intelligente
      manage_disponibilities: false,

      // Durée d’occupation
      table_occupancy_lunch_minutes: "",
      table_occupancy_dinner_minutes: "",
    },
  });

  const [reservationHours, setReservationHours] = useState([]);
  const [exceptionalOpenings, setExceptionalOpenings] = useState([]);
  const [slotCoverLimits, setSlotCoverLimits] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [manualTablesNeedingAssignment, setManualTablesNeedingAssignment] =
    useState(0);
  const [manualToFix, setManualToFix] = useState([]);
  const [manualToFixLoading, setManualToFixLoading] = useState(false);
  const [manualToFixError, setManualToFixError] = useState("");

  const [
    unassignedReservationsNeedingAssignment,
    setUnassignedReservationsNeedingAssignment,
  ] = useState(0);
  const [unassignedToFix, setUnassignedToFix] = useState([]);
  const [unassignedToFixLoading, setUnassignedToFixLoading] = useState(false);
  const [unassignedToFixError, setUnassignedToFixError] = useState("");

  const [tablesCatalog, setTablesCatalog] = useState([]);
  const [emailTemplates, setEmailTemplates] = useState(
    buildReservationEmailTemplatesPayload(),
  );
  const [
    notifyRestaurantOnNewPublicReservation,
    setNotifyRestaurantOnNewPublicReservation,
  ] = useState(false);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const openSidebar = () => setSidebarOpen(true);
  const closeSidebar = () => setSidebarOpen(false);

  // UX errors (pas RHF)
  const [durationError, setDurationError] = useState({
    lunch: false,
    dinner: false,
  });
  const [smartAvailabilityError, setSmartAvailabilityError] = useState("");

  const blockedRanges = useMemo(() => {
    const r = props.restaurantData?.reservationsSettings?.blocked_ranges || [];
    return Array.isArray(r) ? r : [];
  }, [props.restaurantData?.reservationsSettings?.blocked_ranges]);

  const smartAvailabilitySetup = useMemo(
    () =>
      getSmartAvailabilitySetupState({
        tablesCatalog,
        floorplanRooms:
          props.restaurantData?.reservationsSettings?.floorplan?.rooms,
      }),
    [
      tablesCatalog,
      props.restaurantData?.reservationsSettings?.floorplan?.rooms,
    ],
  );

  async function fetchManualTablesToFix() {
    try {
      setManualToFixLoading(true);
      setManualToFixError("");

      const token = localStorage.getItem("token");
      const restaurantId = props.restaurantData?._id;
      if (!restaurantId) return;

      const res = await axios.get(
        `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${restaurantId}/reservations/manual-tables`,
        { headers: { Authorization: `Bearer ${token}` } },
      );

      setManualToFix(
        Array.isArray(res.data?.reservations) ? res.data.reservations : [],
      );
    } catch (e) {
      console.error("Error fetching manual tables to fix:", e);
      setManualToFixError(
        e?.response?.data?.message ||
          "Impossible de récupérer la liste des réservations à corriger.",
      );
    } finally {
      setManualToFixLoading(false);
    }
  }

  async function fetchUnassignedTablesToFix() {
    try {
      setUnassignedToFixLoading(true);
      setUnassignedToFixError("");

      const token = localStorage.getItem("token");
      const restaurantId = props.restaurantData?._id;
      if (!restaurantId) return;

      const res = await axios.get(
        `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${restaurantId}/reservations/unassigned-tables`,
        { headers: { Authorization: `Bearer ${token}` } },
      );

      setUnassignedToFix(
        Array.isArray(res.data?.reservations) ? res.data.reservations : [],
      );
    } catch (e) {
      console.error("Error fetching unassigned tables to fix:", e);
      setUnassignedToFixError(
        e?.response?.data?.message ||
          "Impossible de récupérer la liste des réservations sans table.",
      );
    } finally {
      setUnassignedToFixLoading(false);
    }
  }

  // -----------------------------
  // ✅ “Save per section” state
  // -----------------------------
  const initialSnapRef = useRef({
    hours: null,
    slots: null,
    bank_hold: null,
    waitlist: null,
    automations: null,
    emails: null,
    smart: null,
  });

  const [sectionUI, setSectionUI] = useState({
    hours: { dirty: false, saving: false, saved: false },
    slots: { dirty: false, saving: false, saved: false },
    bank_hold: { dirty: false, saving: false, saved: false },
    waitlist: { dirty: false, saving: false, saved: false },
    automations: { dirty: false, saving: false, saved: false },
    emails: { dirty: false, saving: false, saved: false },
    smart: { dirty: false, saving: false, saved: false },
  });

  const markSectionDirty = (key, nextDirty) => {
    setSectionUI((prev) => {
      const p = prev[key] || { dirty: false, saving: false, saved: false };
      const dirty = Boolean(nextDirty);

      // si ça redevient clean, on enlève saved aussi
      if (!dirty) {
        return { ...prev, [key]: { ...p, dirty: false, saved: false } };
      }

      // si on devient dirty, on enlève "saved"
      return { ...prev, [key]: { ...p, dirty: true, saved: false } };
    });
  };

  const setSaving = (key, saving) => {
    setSectionUI((prev) => ({
      ...prev,
      [key]: { ...prev[key], saving: Boolean(saving) },
    }));
  };

  const setSaved = (key, saved) => {
    setSectionUI((prev) => ({
      ...prev,
      [key]: {
        ...prev[key],
        saved: Boolean(saved),
        dirty: saved ? false : prev[key].dirty,
      },
    }));
  };

  // Init avant paint : lors d'une navigation interne, les paramètres déjà en
  // mémoire ne doivent pas produire un écran "Chargement…" intermédiaire.
  useIsomorphicLayoutEffect(() => {
    if (restaurantContext?.restaurantData) {
      const parameters = restaurantContext.restaurantData.reservationsSettings;
      const normalizedEmailTemplates = buildReservationEmailTemplatesPayload(
        parameters.email_templates,
      );

      const nextLunch =
        parameters?.table_occupancy_lunch_minutes === 0 ||
        parameters?.table_occupancy_lunch_minutes
          ? String(parameters.table_occupancy_lunch_minutes)
          : "";

      const nextDinner =
        parameters?.table_occupancy_dinner_minutes === 0 ||
        parameters?.table_occupancy_dinner_minutes
          ? String(parameters.table_occupancy_dinner_minutes)
          : "";
      const nextMaxCoversLunch = parameters?.max_covers_lunch
        ? String(parameters.max_covers_lunch)
        : "";
      const nextMaxCoversDinner = parameters?.max_covers_dinner
        ? String(parameters.max_covers_dinner)
        : "";

      const nextAutoFinishEnabled = Boolean(
        parameters?.auto_finish_reservations,
      );
      const waitlist = parameters?.waitlist || {};
      const waitlistActive = Boolean(
        waitlist.enabled || waitlist.public_enabled,
      );
      const waitlistCleanupActive =
        waitlistActive && Boolean(waitlist.auto_cleanup_enabled);
      const nextSlotCoverLimits = normalizeSlotCoverLimitsForForm(
        parameters.slot_cover_limits,
      );

      reset({
        same_hours_as_restaurant: parameters.same_hours_as_restaurant ?? true,

        auto_accept: parameters.auto_accept ?? true,
        interval: String(parameters.interval ?? "30"),
        pending_duration_minutes: parameters.pending_duration_minutes ?? 120,
        pending_duration_unlimited:
          parameters.pending_duration_unlimited === true,
        refuse_public_reservations_during_service:
          parameters.refuse_public_reservations_during_service ?? false,
        max_covers_lunch: nextMaxCoversLunch,
        max_covers_dinner: nextMaxCoversDinner,

        hold: holdFields(parameters?.bank_hold),
        bank_hold_amount_per_person:
          parameters?.bank_hold?.amount_per_person ?? 0,

        auto_finish_reservations: nextAutoFinishEnabled,

        deletion_duration: parameters.deletion_duration ?? false,
        deletion_duration_minutes:
          parameters.deletion_duration_minutes ??
          DEFAULT_DELETION_DURATION_MINUTES,

        waitlist_enabled: waitlistActive,
        waitlist_public_enabled: waitlistActive,
        waitlist_auto_promote_enabled: waitlist.auto_promote_enabled ?? false,
        waitlist_auto_cleanup_enabled: waitlistCleanupActive,
        waitlist_auto_cleanup_delay_minutes: normalizeWaitlistCleanupDelay(
          waitlist.auto_cleanup_delay_minutes,
        ),
        waitlist_public_offer_delay_minutes:
          waitlist.public_offer_delay_minutes ?? 60,

        manage_disponibilities: parameters.manage_disponibilities ?? false,

        table_occupancy_lunch_minutes: nextLunch,
        table_occupancy_dinner_minutes: nextDinner,
      });

      setReservationHours(parameters.reservation_hours || []);
      setExceptionalOpenings(parameters.exceptional_openings || []);
      setSlotCoverLimits(nextSlotCoverLimits);
      setIsLoading(false);
      setDurationError({ lunch: false, dinner: false });
      setTablesCatalog(parameters.tables || []);
      setEmailTemplates(normalizedEmailTemplates);
      setNotifyRestaurantOnNewPublicReservation(
        parameters?.notify_restaurant_on_new_public_reservation ?? false,
      );

      // Snapshot initial par section (utilisé pour détecter dirty)
      const snap = {
        hours: {
          same_hours_as_restaurant: parameters.same_hours_as_restaurant ?? true,
        },
        slots: {
          auto_accept: parameters.auto_accept ?? true,
          interval: String(parameters.interval ?? "30"),
          pending_duration_minutes: parameters.pending_duration_minutes ?? 120,
          pending_duration_unlimited:
            parameters.pending_duration_unlimited === true,
          refuse_public_reservations_during_service:
            parameters.refuse_public_reservations_during_service ?? false,
          max_covers_lunch: nextMaxCoversLunch,
          max_covers_dinner: nextMaxCoversDinner,
          slot_cover_limits: buildSlotCoverLimitsSnapshot(
            nextSlotCoverLimits,
          ),
        },
        bank_hold: {
          hold: JSON.stringify(holdFields(parameters?.bank_hold)),
          bank_hold_amount_per_person:
            parameters?.bank_hold?.amount_per_person ?? 0,
        },
        waitlist: {
          waitlist_enabled: waitlist.enabled ?? false,
          waitlist_public_enabled: waitlist.public_enabled ?? false,
          waitlist_auto_promote_enabled: waitlist.auto_promote_enabled ?? false,
          waitlist_auto_cleanup_enabled: waitlistCleanupActive,
          waitlist_auto_cleanup_delay_minutes:
            waitlist.auto_cleanup_delay_minutes ?? 1440,
          waitlist_public_offer_delay_minutes:
            waitlist.public_offer_delay_minutes ?? 60,
        },
        automations: {
          auto_finish_reservations: nextAutoFinishEnabled,
          deletion_duration: parameters.deletion_duration ?? false,
          deletion_duration_minutes:
            parameters.deletion_duration_minutes ??
            DEFAULT_DELETION_DURATION_MINUTES,
          table_occupancy_lunch_minutes: nextLunch,
          table_occupancy_dinner_minutes: nextDinner,
        },
        emails: buildEmailsSectionSnapshot({
          templates: normalizedEmailTemplates,
          notifyRestaurantOnNewPublicReservation:
            parameters?.notify_restaurant_on_new_public_reservation ?? false,
        }),
        smart: {
          manage_disponibilities: parameters.manage_disponibilities ?? false,
        },
      };
      initialSnapRef.current = snap;

      // reset UI states
      setSectionUI({
        hours: { dirty: false, saving: false, saved: false },
        slots: { dirty: false, saving: false, saved: false },
        bank_hold: { dirty: false, saving: false, saved: false },
        waitlist: { dirty: false, saving: false, saved: false },
        automations: { dirty: false, saving: false, saved: false },
        emails: { dirty: false, saving: false, saved: false },
        smart: { dirty: false, saving: false, saved: false },
      });
    }
  }, [restaurantContext.restaurantData?._id, reset]);

  // Watch values (pour dirty detection)
  const same_hours_as_restaurant = watch("same_hours_as_restaurant");
  const manage_disponibilities = watch("manage_disponibilities");
  const deletion_duration = watch("deletion_duration");
  const auto_finish_reservations = watch("auto_finish_reservations");
  const auto_accept = watch("auto_accept");
  const refuse_public_reservations_during_service = watch(
    "refuse_public_reservations_during_service",
  );

  const interval = watch("interval");
  const pending_duration_minutes = watch("pending_duration_minutes");
  const pending_duration_unlimited = watch("pending_duration_unlimited");
  const max_covers_lunch = watch("max_covers_lunch");
  const max_covers_dinner = watch("max_covers_dinner");
  const deletion_duration_minutes = watch("deletion_duration_minutes");
  const hold = watch("hold");
  const bank_hold_enabled = hold?.mode === "always" || hold?.mode === "period";
  const holdSnapshot = JSON.stringify(hold);
  const [holdError, setHoldError] = useState("");
  const bank_hold_amount_per_person = watch("bank_hold_amount_per_person");
  const waitlist_enabled = watch("waitlist_enabled");
  const waitlist_public_enabled = watch("waitlist_public_enabled");
  const waitlist_auto_promote_enabled = watch("waitlist_auto_promote_enabled");
  const waitlist_auto_cleanup_enabled = watch("waitlist_auto_cleanup_enabled");
  const waitlist_auto_cleanup_delay_minutes = watch(
    "waitlist_auto_cleanup_delay_minutes",
  );
  const waitlist_public_offer_delay_minutes = watch(
    "waitlist_public_offer_delay_minutes",
  );
  const table_occupancy_lunch_minutes = watch("table_occupancy_lunch_minutes");
  const table_occupancy_dinner_minutes = watch(
    "table_occupancy_dinner_minutes",
  );
  const stripeReady = restaurantContext.restaurantData?.stripeReady ?? Boolean(
    String(
      props.restaurantData?.stripeSecretKey ||
        restaurantContext.restaurantData?.stripeSecretKey ||
        "",
    ).trim(),
  );

  // Detect dirty per section
  useEffect(() => {
    const snap = initialSnapRef.current?.hours;
    if (!snap) return;

    const next = {
      same_hours_as_restaurant: Boolean(same_hours_as_restaurant),
    };
    markSectionDirty("hours", !shallowEqual(snap, next));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [same_hours_as_restaurant]);

  useEffect(() => {
    const snap = initialSnapRef.current?.slots;
    if (!snap) return;

    const next = {
      auto_accept: Boolean(auto_accept),
      interval: String(interval ?? ""),
      pending_duration_minutes: Number(pending_duration_minutes ?? 0),
      pending_duration_unlimited: Boolean(pending_duration_unlimited),
      refuse_public_reservations_during_service: Boolean(
        refuse_public_reservations_during_service,
      ),
      max_covers_lunch: String(max_covers_lunch ?? ""),
      max_covers_dinner: String(max_covers_dinner ?? ""),
      slot_cover_limits: buildSlotCoverLimitsSnapshot(slotCoverLimits),
    };
    markSectionDirty("slots", !shallowEqual(snap, next));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    auto_accept,
    interval,
    pending_duration_minutes,
    pending_duration_unlimited,
    refuse_public_reservations_during_service,
    max_covers_lunch,
    max_covers_dinner,
    slotCoverLimits,
  ]);

  useEffect(() => {
    const snap = initialSnapRef.current?.bank_hold;
    if (!snap) return;

    const next = {
      hold: holdSnapshot,
      bank_hold_amount_per_person: Number(bank_hold_amount_per_person ?? 0),
    };
    markSectionDirty("bank_hold", !shallowEqual(snap, next));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holdSnapshot, bank_hold_amount_per_person]);

  useEffect(() => {
    const snap = initialSnapRef.current?.waitlist;
    if (!snap) return;

    const next = {
      waitlist_enabled: Boolean(waitlist_enabled),
      waitlist_public_enabled: Boolean(waitlist_public_enabled),
      waitlist_auto_promote_enabled: Boolean(waitlist_auto_promote_enabled),
      waitlist_auto_cleanup_enabled: Boolean(waitlist_auto_cleanup_enabled),
      waitlist_auto_cleanup_delay_minutes: Number(
        waitlist_auto_cleanup_delay_minutes ?? 0,
      ),
      waitlist_public_offer_delay_minutes: Number(
        waitlist_public_offer_delay_minutes ?? 0,
      ),
    };
    markSectionDirty("waitlist", !shallowEqual(snap, next));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    waitlist_enabled,
    waitlist_public_enabled,
    waitlist_auto_promote_enabled,
    waitlist_auto_cleanup_enabled,
    waitlist_auto_cleanup_delay_minutes,
    waitlist_public_offer_delay_minutes,
  ]);

  useEffect(() => {
    const snap = initialSnapRef.current?.automations;
    if (!snap) return;

    const next = {
      auto_finish_reservations: Boolean(auto_finish_reservations),
      deletion_duration: Boolean(deletion_duration),
      deletion_duration_minutes: Number(deletion_duration_minutes ?? 0),
      table_occupancy_lunch_minutes: String(
        table_occupancy_lunch_minutes ?? "",
      ),
      table_occupancy_dinner_minutes: String(
        table_occupancy_dinner_minutes ?? "",
      ),
    };
    markSectionDirty("automations", !shallowEqual(snap, next));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    auto_finish_reservations,
    deletion_duration,
    deletion_duration_minutes,
    table_occupancy_lunch_minutes,
    table_occupancy_dinner_minutes,
  ]);

  useEffect(() => {
    const snap = initialSnapRef.current?.emails;
    if (!snap) return;

    markSectionDirty(
      "emails",
      !areEmailsSectionSnapshotsEqual(
        snap,
        buildEmailsSectionSnapshot({
          templates: emailTemplates,
          notifyRestaurantOnNewPublicReservation,
        }),
      ),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emailTemplates, notifyRestaurantOnNewPublicReservation]);

  useEffect(() => {
    const snap = initialSnapRef.current?.smart;
    if (!snap) return;

    const next = { manage_disponibilities: Boolean(manage_disponibilities) };
    markSectionDirty("smart", !shallowEqual(snap, next));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manage_disponibilities]);

  useEffect(() => {
    if (smartAvailabilitySetup.canEnable || !manage_disponibilities) {
      setSmartAvailabilityError("");
    }
  }, [smartAvailabilitySetup.canEnable, manage_disponibilities]);

  useEffect(() => {
    if (isLoading) return;
    if (!initialSnapRef.current?.smart) return;
    if (!sectionUI.smart?.dirty) return;
    if (sectionUI.smart?.saving) return;

    const timer = setTimeout(() => {
      saveSection("smart");
    }, 150);

    return () => clearTimeout(timer);
  }, [
    isLoading,
    manage_disponibilities,
    sectionUI.smart?.dirty,
    sectionUI.smart?.saving,
  ]);

  useEffect(() => {
    if (isLoading) return;
    if (!initialSnapRef.current?.hours) return;
    if (!sectionUI.hours?.dirty) return;
    if (sectionUI.hours?.saving) return;

    const timer = setTimeout(() => {
      saveSection("hours");
    }, 150);

    return () => clearTimeout(timer);
  }, [
    isLoading,
    same_hours_as_restaurant,
    sectionUI.hours?.dirty,
    sectionUI.hours?.saving,
  ]);

  const subtitle = t("reservations:buttons.parameters", "Paramètres");

  // Pré-remplissage métier si vide
  useEffect(() => {
    const lunch = (watch("table_occupancy_lunch_minutes") ?? "").toString();
    const dinner = (watch("table_occupancy_dinner_minutes") ?? "").toString();

    if (
      (auto_finish_reservations || manage_disponibilities) &&
      !lunch &&
      !dinner
    ) {
      setValue("table_occupancy_lunch_minutes", "90");
      setValue("table_occupancy_dinner_minutes", "120");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto_finish_reservations, manage_disponibilities]);

  // -----------------------------
  // ✅ Partial save (section only)
  // -----------------------------
  async function saveSection(sectionKey) {
    try {
      const restaurantId = props.restaurantData?._id;
      if (!restaurantId) return false;

      if (sectionKey === "smart") {
        const manageNext = Boolean(manage_disponibilities);

        if (manageNext && !smartAvailabilitySetup.canEnable) {
          setSmartAvailabilityError(SMART_AVAILABILITY_SETUP_ERROR_MESSAGE);
          setValue("manage_disponibilities", false, {
            shouldDirty: false,
            shouldTouch: false,
          });
          return false;
        }

        setSmartAvailabilityError("");
      }

      const token = localStorage.getItem("token");
      const currentParams =
        restaurantContext?.restaurantData?.reservationsSettings || {};

      setSaving(sectionKey, true);

      // Build partial + merge (safe)
      let partial = {};

      if (sectionKey === "hours") {
        partial = {
          same_hours_as_restaurant: Boolean(same_hours_as_restaurant),
          reservation_hours: Boolean(same_hours_as_restaurant)
            ? restaurantContext.restaurantData?.opening_hours
            : reservationHours,
          exceptional_openings: exceptionalOpenings,
        };
      }

      if (sectionKey === "slots") {
        const capacitiesValid = await trigger([
          "max_covers_lunch",
          "max_covers_dinner",
        ]);
        if (!capacitiesValid) {
          setSaving(sectionKey, false);
          return false;
        }

        const aa = Boolean(auto_accept);
        partial = {
          auto_accept: aa,
          interval: Number(interval),
          pending_duration_unlimited: Boolean(
            pending_duration_unlimited,
          ),
          pending_duration_minutes: aa
            ? currentParams.pending_duration_minutes || 120
            : Number(pending_duration_minutes),
          refuse_public_reservations_during_service: Boolean(
            refuse_public_reservations_during_service,
          ),
          max_covers_lunch:
            String(max_covers_lunch ?? "").trim() === ""
              ? null
              : Math.floor(Number(max_covers_lunch)),
          max_covers_dinner:
            String(max_covers_dinner ?? "").trim() === ""
              ? null
              : Math.floor(Number(max_covers_dinner)),
          slot_cover_limits: buildSlotCoverLimitsPayload(slotCoverLimits),
        };
      }

      if (sectionKey === "bank_hold") {
        setHoldError("");
        const bhe = Boolean(bank_hold_enabled);
        const amount = Number(bank_hold_amount_per_person || 0);
        if (!Number.isSafeInteger(hold.minGuests) || hold.minGuests < 1) {
          setHoldError("Le seuil doit être un nombre entier positif.");
          return;
        }

        partial = {
          bank_hold: {
            enabled: bhe,
            min_guests: hold.minGuests,
            schedule: hold.mode === "period"
              ? {start:hold.start, end:hold.end, services:hold.services}
              : null,
            amount_per_person: bhe ? amount : 0,
          },
        };
      }

      if (sectionKey === "waitlist") {
        const waitlistActive = Boolean(waitlist_enabled);
        partial = {
          waitlist: {
            enabled: waitlistActive,
            public_enabled: waitlistActive,
            auto_promote_enabled: waitlistActive
              ? Boolean(waitlist_auto_promote_enabled)
              : false,
            auto_cleanup_enabled: waitlistActive
              ? Boolean(waitlist_auto_cleanup_enabled)
              : false,
            auto_cleanup_delay_minutes: Math.max(
              1,
              Number(waitlist_auto_cleanup_delay_minutes || 1440),
            ),
            public_offer_delay_minutes: Math.max(
              1,
              Number(waitlist_public_offer_delay_minutes || 60),
            ),
          },
        };
      }

      if (sectionKey === "smart") {
        const manageNext = Boolean(manage_disponibilities);
        const tablesToSave = manageNext
          ? Array.isArray(tablesCatalog)
            ? tablesCatalog
            : []
          : currentParams.tables || [];

        partial = {
          manage_disponibilities: manageNext,
          tables: tablesToSave,
        };
      }

      if (sectionKey === "automations") {
        // Durées (midi/soir) : mêmes règles que ton submit
        const lunchRaw = (table_occupancy_lunch_minutes ?? "")
          .toString()
          .trim();
        const dinnerRaw = (table_occupancy_dinner_minutes ?? "")
          .toString()
          .trim();

        const lunchHas = lunchRaw !== "" && Number(lunchRaw) >= 1;
        const dinnerHas = dinnerRaw !== "" && Number(dinnerRaw) >= 1;

        const mustHaveDurations = Boolean(
          auto_finish_reservations || manage_disponibilities,
        );
        const shouldStoreDurations =
          mustHaveDurations || (lunchHas && dinnerHas);

        if (mustHaveDurations) {
          const lunchMissing = !lunchHas;
          const dinnerMissing = !dinnerHas;

          if (lunchMissing || dinnerMissing) {
            setDurationError({ lunch: lunchMissing, dinner: dinnerMissing });
            setFocus(
              lunchMissing
                ? "table_occupancy_lunch_minutes"
                : "table_occupancy_dinner_minutes",
            );
            setSaving(sectionKey, false);
            return false;
          }

          setDurationError({ lunch: false, dinner: false });
        } else {
          const bothEmpty = lunchRaw === "" && dinnerRaw === "";
          const bothFilled = lunchHas && dinnerHas;

          if (!bothEmpty && !bothFilled) {
            setDurationError({ lunch: !lunchHas, dinner: !dinnerHas });
            setFocus(
              !lunchHas
                ? "table_occupancy_lunch_minutes"
                : "table_occupancy_dinner_minutes",
            );
            setSaving(sectionKey, false);
            return false;
          }

          setDurationError({ lunch: false, dinner: false });
        }

        partial = {
          auto_finish_reservations: Boolean(auto_finish_reservations),
          deletion_duration: Boolean(deletion_duration),
          deletion_duration_minutes: Boolean(deletion_duration)
            ? Number(deletion_duration_minutes)
            : DEFAULT_DELETION_DURATION_MINUTES,
          table_occupancy_lunch_minutes: shouldStoreDurations
            ? Number(lunchRaw)
            : null,
          table_occupancy_dinner_minutes: shouldStoreDurations
            ? Number(dinnerRaw)
            : null,
        };
      }

      if (sectionKey === "emails") {
        const nextEmailTemplates =
          buildReservationEmailTemplatesPayload(emailTemplates);
        partial = {
          email_templates: nextEmailTemplates,
          notify_restaurant_on_new_public_reservation: Boolean(
            notifyRestaurantOnNewPublicReservation,
          ),
        };
      }

      const response = await axios.put(
        `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${restaurantId}/reservations/parameters`,
        { parameters: partial },
        { headers: { Authorization: `Bearer ${token}` } },
      );

      props.setRestaurantData(response.data.restaurant);

      // manual tables warning (si backend renvoie)
      const count = Number(response?.data?.manualTablesNeedingAssignment || 0);
      setManualTablesNeedingAssignment(count);

      const unassignedCount = Number(
        response?.data?.unassignedReservationsNeedingAssignment || 0,
      );
      setUnassignedReservationsNeedingAssignment(unassignedCount);

      if (sectionKey === "hours") {
        initialSnapRef.current.hours = {
          same_hours_as_restaurant: Boolean(same_hours_as_restaurant),
        };
      }
      if (sectionKey === "slots") {
        initialSnapRef.current.slots = {
          auto_accept: Boolean(auto_accept),
          interval: String(interval ?? ""),
          pending_duration_minutes: Number(pending_duration_minutes ?? 0),
          pending_duration_unlimited: Boolean(
            pending_duration_unlimited,
          ),
          refuse_public_reservations_during_service: Boolean(
            refuse_public_reservations_during_service,
          ),
          max_covers_lunch: String(max_covers_lunch ?? ""),
          max_covers_dinner: String(max_covers_dinner ?? ""),
          slot_cover_limits: buildSlotCoverLimitsSnapshot(slotCoverLimits),
        };
      }
      if (sectionKey === "bank_hold") {
        initialSnapRef.current.bank_hold = {
          hold: holdSnapshot,
          bank_hold_amount_per_person: Number(bank_hold_amount_per_person ?? 0),
        };
      }
      if (sectionKey === "waitlist") {
        const savedWaitlist =
          response?.data?.restaurant?.reservationsSettings?.waitlist ||
          partial.waitlist ||
          {};
        initialSnapRef.current.waitlist = {
          waitlist_enabled: Boolean(savedWaitlist.enabled),
          waitlist_public_enabled: Boolean(savedWaitlist.public_enabled),
          waitlist_auto_promote_enabled: Boolean(
            savedWaitlist.auto_promote_enabled,
          ),
          waitlist_auto_cleanup_enabled: Boolean(
            savedWaitlist.auto_cleanup_enabled,
          ),
          waitlist_auto_cleanup_delay_minutes: Number(
            savedWaitlist.auto_cleanup_delay_minutes ?? 1440,
          ),
          waitlist_public_offer_delay_minutes: Number(
            savedWaitlist.public_offer_delay_minutes ?? 60,
          ),
        };
      }
      if (sectionKey === "smart") {
        initialSnapRef.current.smart = {
          manage_disponibilities: Boolean(manage_disponibilities),
        };
      }
      if (sectionKey === "automations") {
        initialSnapRef.current.automations = {
          auto_finish_reservations: Boolean(auto_finish_reservations),
          deletion_duration: Boolean(deletion_duration),
          deletion_duration_minutes: Number(deletion_duration_minutes ?? 0),
          table_occupancy_lunch_minutes: String(
            table_occupancy_lunch_minutes ?? "",
          ),
          table_occupancy_dinner_minutes: String(
            table_occupancy_dinner_minutes ?? "",
          ),
        };
      }
      if (sectionKey === "emails") {
        const savedEmailTemplates = buildReservationEmailTemplatesState(
          response?.data?.restaurant?.reservationsSettings?.email_templates ||
            partial.email_templates,
        );
        const savedNotifyRestaurantOnNewPublicReservation = Boolean(
          response?.data?.restaurant?.reservationsSettings
            ?.notify_restaurant_on_new_public_reservation ??
            partial.notify_restaurant_on_new_public_reservation,
        );
        setEmailTemplates(savedEmailTemplates);
        setNotifyRestaurantOnNewPublicReservation(
          savedNotifyRestaurantOnNewPublicReservation,
        );
        initialSnapRef.current.emails = buildEmailsSectionSnapshot({
          templates: savedEmailTemplates,
          notifyRestaurantOnNewPublicReservation:
            savedNotifyRestaurantOnNewPublicReservation,
        });
      }

      setSaved(sectionKey, true);
      return true;
    } catch (error) {
      if (sectionKey === "smart") {
        const apiCode = String(error?.response?.data?.code || "").trim();

        if (apiCode === "SMART_AVAILABILITY_SETUP_REQUIRED") {
          setSmartAvailabilityError(
            error?.response?.data?.message ||
              SMART_AVAILABILITY_SETUP_ERROR_MESSAGE,
          );
          setValue("manage_disponibilities", false, {
            shouldDirty: false,
            shouldTouch: false,
          });
        }
      }

      if (sectionKey === "bank_hold") {
        setHoldError(error.response?.data?.message || "Enregistrement impossible.");
      } else {
        console.error("Erreur sauvegarde paramètres réservation :", error);
      }
      return false;
    } finally {
      setSaving(sectionKey, false);
    }
  }

  if (isLoading) {
    return (
      <section className="flex items-center justify-center flex-1">
        <div className="inline-flex items-center gap-2 rounded-2xl border border-darkBlue/10 bg-white/70 px-4 py-3 text-sm text-darkBlue/70">
          <Loader2 className="size-4 shrink-0 animate-spin" />
          <span className="italic">
            {t("reservations:messages.loading", "Chargement…")}
          </span>
        </div>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-4">
      <SidebarReservationsWebapp
        open={sidebarOpen}
        onClose={closeSidebar}
        title="Réservations"
      />

      <div className="flex flex-col gap-3 bg-lightGrey midTablet:min-h-[50px] midTablet:flex-row midTablet:items-center midTablet:justify-between">
        <div className="flex h-[50px] min-w-0 items-center gap-3">
          <button
            onClick={openSidebar}
            className="shrink-0 inline-flex items-center justify-center rounded-full border border-darkBlue/10 bg-white/50 hover:bg-darkBlue/5 transition p-3"
            aria-label="Menu"
            title="Menu"
          >
            <Menu className="size-5 text-darkBlue/70" />
          </button>

          <div className="min-w-0 flex-1 flex items-center gap-2">
            <p className="text-xl font-semibold text-darkBlue truncate">
              {subtitle}
            </p>
          </div>
        </div>

        <ParametersSearchReservationsComponent webapp callSenseAvailable={callSenseAvailable} />
      </div>

      <form className="flex flex-col gap-4">
        {/* --- Bloc: Ranges --- */}
        <div id="reservation-parameters-pauses" tabIndex={-1}>
          <RangesParametersComponent
            restaurantId={props.restaurantData?._id}
            blockedRanges={blockedRanges}
            setRestaurantData={props.setRestaurantData}
          />
        </div>

        {/* --- Bloc: Heures --- */}
        <div id="reservation-parameters-hours" tabIndex={-1}>
          <HoursParametersComponent
            register={register}
            same_hours_as_restaurant={same_hours_as_restaurant}
            restaurantId={props.restaurantData?._id}
            reservationHours={reservationHours}
            setReservationHours={setReservationHours}
            exceptionalOpenings={exceptionalOpenings}
            setExceptionalOpenings={setExceptionalOpenings}
            setRestaurantData={props.setRestaurantData}
            dataLoading={restaurantContext.dataLoading}
            closeEditing={restaurantContext.closeEditing}
            showExceptionalOpenings
            savePresentation="icon"
          />
        </div>

        {/* --- Bloc: Créneaux --- */}
        <div id="reservation-parameters-slots" tabIndex={-1}>
          <SlotsParametersComponent
            register={register}
            watch={watch}
            setValue={setValue}
            errors={errors}
            auto_accept={auto_accept}
            restaurantData={props.restaurantData || restaurantContext.restaurantData}
            sameHoursAsRestaurant={same_hours_as_restaurant}
            reservationHours={reservationHours}
            interval={interval}
            slotCoverLimits={slotCoverLimits}
            onSlotCoverLimitsChange={setSlotCoverLimits}
            saveUI={sectionUI.slots}
            onSave={() => saveSection("slots")}
            savePresentation="icon"
          />
        </div>

        {/* --- Bloc: Empreinte bancaire --- */}
        <div id="reservation-parameters-bank-hold" tabIndex={-1}>
          <BankHoldParametersComponent
            setValue={setValue}
            error={holdError}
            register={register}
            watch={watch}
            errors={errors}
            stripeReady={stripeReady}
            saveUI={sectionUI.bank_hold}
            onSave={() => saveSection("bank_hold")}
            savePresentation="icon"
          />
        </div>
        <div id="reservation-parameters-waitlist" tabIndex={-1}>
          <WaitlistParametersComponent
            register={register}
            watch={watch}
            setValue={setValue}
            saveUI={sectionUI.waitlist}
            onSave={() => saveSection("waitlist")}
            savePresentation="icon"
          />
        </div>

        {/* --- Bloc: Automatisations --- */}
        <div id="reservation-parameters-automations" tabIndex={-1}>
          <AutomationsParametersComponent
          register={register}
          setValue={setValue}
          auto_finish_reservations={auto_finish_reservations}
          deletion_duration={deletion_duration}
          durationError={durationError}
          saveUI={sectionUI.automations}
          onSave={() => saveSection("automations")}
          savePresentation="icon"
          />
        </div>
        <div id="reservation-parameters-emails" tabIndex={-1}>
          <EmailsParametersComponent
          templates={emailTemplates}
          savedTemplates={initialSnapRef.current?.emails?.templates}
          onTemplatesChange={setEmailTemplates}
          notifyRestaurantOnNewPublicReservation={
            notifyRestaurantOnNewPublicReservation
          }
          onNotifyRestaurantOnNewPublicReservationChange={
            setNotifyRestaurantOnNewPublicReservation
          }
          restaurantName={props.restaurantData?.name}
          restaurantEmail={props.restaurantData?.email}
          bankHoldEnabled={Boolean(bank_hold_enabled)}
          saveUI={sectionUI.emails}
          onSave={() => saveSection("emails")}
          savePresentation="icon"
          />
        </div>

        <div id="reservation-parameters-sms" tabIndex={-1}>
          <SmsRemindersReservationsComponent
            restaurantData={props.restaurantData}
            savePresentation="icon"
          />
        </div>

        {callSenseAvailable && <div id="reservation-parameters-callsense" tabIndex={-1}>
          <CallSenseUsageReservationsComponent restaurantData={props.restaurantData || restaurantContext.restaurantData} revision={restaurantContext.callSenseCountRevision} reconnect={restaurantContext.callSenseReconnect} />
        </div>}

        {/* --- Bloc: Gestion intelligente + tables --- */}
        <div id="reservation-parameters-availability" tabIndex={-1}>
          <SmartParametersComponent
          register={register}
          manage_disponibilities={manage_disponibilities}
          smartAvailabilitySetup={smartAvailabilitySetup}
          smartAvailabilityError={smartAvailabilityError}
          manualTablesNeedingAssignment={manualTablesNeedingAssignment}
          manualToFixLoading={manualToFixLoading}
          manualToFixError={manualToFixError}
          manualToFix={manualToFix}
          fetchManualTablesToFix={fetchManualTablesToFix}
          unassignedReservationsNeedingAssignment={
            unassignedReservationsNeedingAssignment
          }
          unassignedToFixLoading={unassignedToFixLoading}
          unassignedToFixError={unassignedToFixError}
          unassignedToFix={unassignedToFix}
          fetchUnassignedTablesToFix={fetchUnassignedTablesToFix}
          fmtShortFR={fmtShortFR}
          statusLabel={statusLabel}
          />
        </div>
        <div id="reservation-parameters-tables" tabIndex={-1}>
          <FloorPlanParametersComponent
          restaurantId={props.restaurantData?._id}
          setRestaurantData={props.setRestaurantData}
          tablesCatalog={tablesCatalog}
          onTablesCatalogUpdated={(nextTables) => {
            setTablesCatalog(Array.isArray(nextTables) ? nextTables : []);
          }}
          savePresentation="icon"
          />
        </div>
      </form>

      <PushNotificationsSettingsWebapp module="reservations" />
    </section>
  );
}
