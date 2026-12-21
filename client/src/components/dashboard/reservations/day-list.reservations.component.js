import { filterDayReservations } from "@/components/_shared/reservations/reservation-status.utils";
import axios from "axios";

// I18N
import { useTranslation } from "next-i18next";
import { useEffect, useMemo, useRef, useState } from "react";

// COMPONENTS
import CardReservationComponent from "./card.reservations.component";
import ReservationsDrawerComponent from "@/components/_shared/reservations/reservations-drawer.component";
import { CommunitySvg } from "@/components/_shared/_svgs/_index";
import {
  isReservationCountedInCovers,
  sortReservationTimesByServiceOrder,
} from "@/_assets/utils/reservation-service-time";

export default function DayListReservationsComponent(props) {
  const { t } = useTranslation("reservations");

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [selectedReservationId, setSelectedReservationId] = useState(null);
  const selectedReservation = props.dayData?.reservations?.find(
    (reservation) => reservation._id === selectedReservationId,
  );
  const [actionError, setActionError] = useState("");
  const autoOpenedReservationRef = useRef(null);

  const allReservationsOfDay = useMemo(
    () => props?.dayData?.byStatus?.All || [],
    [props?.dayData?.byStatus],
  );
  const list = useMemo(
    () => filterDayReservations(allReservationsOfDay, props.selectedStatuses),
    [allReservationsOfDay, props.selectedStatuses],
  );

  const openDetails = (reservation) => {
    setSelectedReservationId(reservation._id);
    setActionError(""); // reset quand on ouvre
    setDetailsOpen(true);
  };

  const closeDetails = () => {
    const scrollY = typeof window !== "undefined" ? window.scrollY || 0 : 0;
    setDetailsOpen(false);
    props.clearFocusedReservationId?.();

    if (typeof window !== "undefined") {
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: scrollY, left: 0, behavior: "auto" });
      });
    }
  };

  useEffect(() => {
    const focusedReservationId = props?.focusedReservationId;

    if (!focusedReservationId) {
      autoOpenedReservationRef.current = null;
      return;
    }

    if (autoOpenedReservationRef.current === focusedReservationId) return;

    const targetReservation = allReservationsOfDay.find(
      (reservation) =>
        String(reservation?._id) === String(focusedReservationId),
    );

    if (!targetReservation) return;

    autoOpenedReservationRef.current = focusedReservationId;
    openDetails(targetReservation);
  }, [allReservationsOfDay, props?.focusedReservationId]);

  // Actions depuis le drawer
  const handleDrawerAction = async (reservation, actionType) => {
    setActionError("");
    if (!reservation) return;

    // ✅ interdit d'édit une réservation annulée / refusée
    if (
      actionType === "edit" &&
      ["Canceled", "Rejected"].includes(reservation.status)
    ) {
      setActionError(
        "Impossible de modifier une réservation annulée. Repasse-la en confirmée d’abord.",
      );
      return; // ✅ drawer reste ouvert, message dedans
    }

    // ✅ restore canceled -> confirmed (avec vérif backend)
    if (actionType === "restore_confirmed") {
      try {
        const token = localStorage.getItem("token");
        if (!token) {
          setActionError("Session expirée. Reconnecte-toi.");
          return; // ✅ drawer reste ouvert
        }

        const rid =
          reservation.restaurant_id ||
          props?.restaurantId ||
          props?.dayData?.restaurantId;

        if (!rid) {
          setActionError("Restaurant introuvable (rid manquant).");
          return; // ✅ drawer reste ouvert
        }

        const response = await axios.put(
          `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${rid}/reservations/${reservation._id}/status`,
          { status: "Confirmed" },
        );
        if (response.data?.reservation) {
          props.applyReservationUpdate?.(response.data.reservation);
        }

        // ✅ succès -> réponse locale immédiate, SSE idempotent ensuite
        closeDetails();
        return;
      } catch (e) {
        // ✅ slot plus dispo -> afficher DANS le drawer
        const msg =
          e?.response?.status === 409
            ? "Le créneau n’est plus disponible."
            : "Erreur lors de la remise en confirmé.";
        setActionError(msg);
        return; // ✅ drawer reste ouvert
      }
    }

    // edit normal
    if (actionType === "edit") {
      closeDetails();
      props.handleEditClick(reservation);
      return;
    }

    if (
      actionType === "capture_bank_hold" ||
      actionType === "release_bank_hold"
    ) {
      closeDetails();
      props.openModalForAction(reservation, actionType);
      return;
    }

    closeDetails();
    props.openModalForAction(reservation, actionType);
  };

  // ✅ Memo safe (même si list est vide)
  const { orderedTimes, byTime } = useMemo(() => {
    const map = {};
    list.forEach((r) => {
      const tkey = String(r.reservationTime || "--:--").slice(0, 5);
      if (!map[tkey]) map[tkey] = [];
      map[tkey].push(r);
    });

    const times = sortReservationTimesByServiceOrder(Object.keys(map));
    return { orderedTimes: times, byTime: map };
  }, [list]);

  const guestsByTime = useMemo(() => {
    const countedReservations = allReservationsOfDay.filter(
      isReservationCountedInCovers,
    );

    return Object.fromEntries(
      orderedTimes.map((time) => [
        time,
        countedReservations
          .filter(
            (reservation) =>
              String(reservation?.reservationTime || "--:--").slice(0, 5) ===
              time,
          )
          .reduce(
            (total, reservation) =>
              total + Math.max(0, Number(reservation?.numberOfGuests || 0)),
            0,
          ),
      ]),
    );
  }, [allReservationsOfDay, orderedTimes]);

  // ✅ EARLY RETURN APRES LES HOOKS
  if (!props.selectedDay) return null;

  if (!list.length) {
    return (
      <>
        <div className="p-6 bg-white bg-opacity-70 drop-shadow-sm rounded-lg w-full mx-auto text-center">
          <p className="italic">{t("list.card.empty")}</p>
        </div>

        <ReservationsDrawerComponent
          open={detailsOpen && Boolean(selectedReservation)}
          onClose={closeDetails}
          reservation={selectedReservation}
          t={t}
          onAction={handleDrawerAction}
          errorMessage={actionError}
          tablesCatalog={props.tablesCatalog}
          restaurantId={props.restaurantId}
        />
      </>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-6">
        {orderedTimes.map((time) => (
          <div key={time} className="flex flex-col gap-3">
            <div className="relative flex items-center gap-3">
              <div className="h-px flex-1 bg-darkBlue/10" />

              <div className="inline-flex items-center gap-2 rounded-full border border-darkBlue/10 bg-white shadow-sm px-4 py-1.5">
                <span className="text-sm font-semibold text-darkBlue tracking-wide">
                  {time}
                </span>
                <span className="h-4 w-px bg-darkBlue/10" />
                <span className="text-xs text-darkBlue/60">
                  {byTime[time].length}
                </span>
                <span className="text-xs text-darkBlue/35">-</span>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-darkBlue/60">
                  <CommunitySvg width={14} height={14} className="opacity-50" />
                  {guestsByTime[time] || 0}
                </span>
              </div>

              <div className="h-px flex-1 bg-darkBlue/10" />
            </div>

            <ul
              className={
                props.compactRows
                  ? "flex flex-col gap-2 midTablet:grid midTablet:grid-cols-2 min-[1024px]:flex min-[1024px]:flex-col"
                  : "flex flex-col gap-2 midTablet:grid midTablet:grid-cols-2 desktop:grid-cols-3 ultraWild:grid-cols-4"
              }
            >
              {byTime[time].map((reservation) => (
                <CardReservationComponent
                  key={reservation._id}
                  reservation={reservation}
                  t={t}
                  tablesCatalog={props.tablesCatalog}
                  openModalForAction={props.openModalForAction}
                  handleEditClick={props.handleEditClick}
                  onOpenDetails={openDetails}
                  responsiveInlineLayout={props.compactRows}
                />
              ))}
            </ul>
          </div>
        ))}
      </div>

      <ReservationsDrawerComponent
        open={detailsOpen && Boolean(selectedReservation)}
        onClose={closeDetails}
        reservation={selectedReservation}
        t={t}
        onAction={handleDrawerAction}
        errorMessage={actionError}
        tablesCatalog={props.tablesCatalog}
        restaurantId={props.restaurantId}
      />
    </>
  );
}
