import { filterDayReservations } from "@/components/_shared/reservations/reservation-status.utils";
// I18N
import { useTranslation } from "next-i18next";
import { useEffect, useMemo, useRef, useState } from "react";

// AXIOS
import axios from "axios";

// COMPONENTS
import CardReservationWebapp from "./card.reservations.webapp";
import ReservationsDrawerComponent from "@/components/_shared/reservations/reservations-drawer.component";
import { CommunitySvg } from "@/components/_shared/_svgs/_index";
import {
  isReservationCountedInCovers,
  sortReservationTimesByServiceOrder,
} from "@/_assets/utils/reservation-service-time";

export default function DayListReservationsWebapp(props) {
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
    setActionError("");
    setDetailsOpen(true);
  };

  const closeDetails = () => {
    setDetailsOpen(false);
    props.clearFocusedReservationId?.();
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

    // ✅ interdit d'édit une canceled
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
    return Object.fromEntries(
      orderedTimes.map((time) => [
        time,
        allReservationsOfDay
          .filter(
            (reservation) =>
              isReservationCountedInCovers(reservation) &&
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

  if (!props.selectedDay) return null;

  const isEmpty = orderedTimes.length === 0;

  return (
    <>
      <div className="flex flex-col gap-6">
        {isEmpty ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <p className="text-lg font-semibold text-darkBlue/70">
              Auncune réservation ce jour-là
            </p>
          </div>
        ) : (
          orderedTimes.map((time) => (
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
                    ? "flex flex-col gap-2"
                    : "flex flex-col gap-2 midTablet:grid midTablet:grid-cols-2 desktop:grid-cols-3 ultraWild:grid-cols-4"
                }
              >
                {byTime[time].map((reservation) => (
                  <CardReservationWebapp
                    key={reservation._id}
                    reservation={reservation}
                    t={t}
                    tablesCatalog={props.tablesCatalog}
                    openModalForAction={props.openModalForAction}
                    handleEditClick={props.handleEditClick}
                    onOpenDetails={openDetails}
                  />
                ))}
              </ul>
            </div>
          ))
        )}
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
