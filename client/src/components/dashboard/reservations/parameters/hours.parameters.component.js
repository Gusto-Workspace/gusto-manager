import { useState } from "react";
import { previewHours, removalWarning, hoursError } from "../../restaurant/hours-preview";

// AXIOS
import axios from "axios";

// ICONS
import { CalendarDays } from "lucide-react";

// COMPONENTS
import HoursRestaurantComponent from "../../restaurant/hours.restaurant.component";
import ExceptionalOpeningsRestaurantComponent from "../../restaurant/exceptional-openings.restaurant.component";

export default function HoursParametersComponent({
  onHoursSaved,
  same_hours_as_restaurant,

  // Data
  restaurantId,
  reservationHours,
  exceptionalOpenings,
  setExceptionalOpenings,
  setRestaurantData,

  // Context flags
  dataLoading,
  closeEditing,
  showExceptionalOpenings = false,
  savePresentation = "full",
}) {
  const card = "rounded-3xl border border-darkBlue/10 bg-white/70 shadow-sm";
  const cardInner = "px-2 py-4 mobile:p-4 midTablet:p-6";
  const sectionTitle =
    "text-base font-semibold text-darkBlue flex items-center gap-2";
  const hint = "text-sm text-darkBlue/60";
  const divider = "h-px bg-darkBlue/10 my-4";

  const toggleWrap = "inline-flex items-center gap-2 select-none";
  const toggleBase =
    "relative inline-flex h-8 w-14 items-center rounded-full border transition";
  const toggleOn = "bg-blue border-blue/40";
  const toggleOff = "bg-darkBlue/10 border-darkBlue/10";
  const toggleDot =
    "absolute top-1/2 -translate-y-1/2 h-6 w-6 rounded-full bg-white shadow-sm transition";
  const toggleDotOn = "translate-x-7";
  const toggleDotOff = "translate-x-1";

  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url = `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${restaurantId}/reservations/parameters`;
  const useRestaurant = pending?.same ?? same_hours_as_restaurant;

  async function saveHours(parameters, hoursVersion) {
    const response = await axios.put(url, { parameters, hoursVersion }, {
      headers: { Authorization: "Bearer " + localStorage.getItem("token") },
    });
    onHoursSaved(response.data.restaurant);
  }

  async function changeSource(same, preview = null) {
    setPending(null);
    setError("");
    if (same === same_hours_as_restaurant) return;
    setBusy(true);
    try {
      const parameters = { same_hours_as_restaurant: same };
      const plan = preview || await previewHours(url, { parameters });
      if (!preview && plan.removed) {
        setPending({ same, plan });
        return;
      }
      await saveHours(parameters, plan.version);
    } catch (e) {
      setError(hoursError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={card}>
      <div className={cardInner}>
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className={sectionTitle}>
              <CalendarDays className="size-4 shrink-0 opacity-60" />
              Heures de réservation
            </p>

            <p className={hint}>
              {useRestaurant
                ? "Utilise les horaires du restaurant."
                : "Définis des horaires spécifiques aux réservations."}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <label className={toggleWrap}>
              <span
                className={[
                  toggleBase,
                  useRestaurant ? toggleOn : toggleOff,
                ].join(" ")}
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  id="same_hours_as_restaurant"
                  aria-label="Utiliser les horaires du restaurant"
                  checked={Boolean(useRestaurant)}
                  disabled={busy}
                  onChange={event => changeSource(event.target.checked)}
                />
                <span
                  className={[
                    toggleDot,
                    useRestaurant ? toggleDotOn : toggleDotOff,
                  ].join(" ")}
                />
              </span>
            </label>
          </div>
        </div>

        {error && <p role="alert" className="mt-3 text-sm text-red">{error}</p>}
        {pending && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <p role="status" className="text-sm text-amber-800">{removalWarning}</p>
            <button type="button" className="rounded-xl bg-darkBlue px-3 py-2 text-sm text-white"
              onClick={() => changeSource(pending.same, pending.plan)}>
              Enregistrer
            </button>
          </div>
        )}
        {!same_hours_as_restaurant && !pending && !busy && (
          <>
            <div className={divider} />
            <HoursRestaurantComponent
              restaurantId={restaurantId}
              dataLoading={dataLoading}
              closeEditing={closeEditing}
              reservations
              reservationHours={reservationHours}
              previewUrl={url}
              onSaveReservationHours={(hours, version) =>
                saveHours({ same_hours_as_restaurant: false, reservation_hours: hours }, version)
              }
            />
          </>
        )}

        {showExceptionalOpenings ? (
          <>
            <div className={divider} />
            <div id="reservation-parameters-exceptional-openings" tabIndex={-1}>
              <ExceptionalOpeningsRestaurantComponent
                restaurantId={restaurantId}
                exceptionalOpenings={exceptionalOpenings}
                setExceptionalOpenings={setExceptionalOpenings}
                setRestaurantData={setRestaurantData}
                savePresentation={savePresentation}
                embedded
              />
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
