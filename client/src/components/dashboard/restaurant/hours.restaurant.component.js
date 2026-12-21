import { Fragment, useEffect, useState } from "react";

// I18N
import { useTranslation } from "next-i18next";

// DATA
import { daysOfWeeksData } from "@/_assets/data/days-of-week.data";

// AXIOS
import axios from "axios";
import { previewHours, removalWarning, hoursError } from "./hours-preview";

// ICONS
import { Edit, Loader2, Plus, Save, X } from "lucide-react";

// COMPONENTS
import DoubleSkeletonComponent from "../../_shared/skeleton/double-skeleton.component";
import ExceptionalOpeningsRestaurantComponent from "./exceptional-openings.restaurant.component";

export default function HoursRestaurantComponent(props) {
  const { t } = useTranslation("restaurant");

  const [editing, setEditing] = useState(false);
  const [localHours, setLocalHours] = useState([]);
  const [localExceptionalClosures, setLocalExceptionalClosures] = useState([]);
  const [newExceptionalClosure, setNewExceptionalClosure] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const initialHours = daysOfWeeksData.map((day) => {
      const existingHour = props.reservations
        ? props.reservationHours?.find((hour) => hour.day === day)
        : props.openingHours?.find((hour) => hour.day === day);

      return {
        day,
        hours:
          existingHour?.hours?.length > 0
            ? existingHour.hours
            : [{ open: "", close: "" }],
        isClosed: existingHour?.isClosed || false,
      };
    });
    setLocalHours(initialHours);
    setLocalExceptionalClosures(
      Array.isArray(props.exceptionalClosures)
        ? [...props.exceptionalClosures].sort()
        : [],
    );
  }, [
    props.exceptionalClosures,
    props.openingHours,
    props.reservationHours,
    props.reservations,
  ]);

  function handleToggleEdit() {
    setEditing((prev) => !prev);
  }

  useEffect(() => {
    if (props.closeEditing) {
      setEditing(false);
    }
  }, [props.closeEditing]);

  function handleChange(day, index, field, value) {
    setLocalHours((prev) =>
      prev.map((item) => {
        if (item.day === day) {
          const updatedHours = item.hours.map((hour, i) =>
            i === index ? { ...hour, [field]: value } : hour,
          );
          return { ...item, hours: updatedHours, isClosed: false };
        }
        return item;
      }),
    );
  }

  function handleClosedChange(day, isClosed) {
    setLocalHours((prev) =>
      prev.map((item) =>
        item.day === day
          ? {
              ...item,
              isClosed,
              hours: isClosed
                ? [
                    { open: "", close: "" },
                    { open: "", close: "" },
                  ]
                : [{ open: "", close: "" }],
            }
          : item,
      ),
    );
  }

  function handleAddTimeSlot(day) {
    setLocalHours((prev) =>
      prev.map((item) =>
        item.day === day
          ? { ...item, hours: [...item.hours, { open: "", close: "" }] }
          : item,
      ),
    );
  }

  function handleRemoveTimeSlot(day, index) {
    setLocalHours((prev) =>
      prev.map((item) => {
        if (item.day === day) {
          const updatedHours = item.hours.filter((_, i) => i !== index);
          return {
            ...item,
            hours: updatedHours.length > 0 ? updatedHours : [],
            isClosed: updatedHours.length === 0 ? true : item.isClosed,
          };
        }
        return item;
      }),
    );
  }

  function handleAddExceptionalClosure() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newExceptionalClosure)) return;

    setLocalExceptionalClosures((prev) =>
      [...new Set([...prev, newExceptionalClosure])].sort(),
    );
    setNewExceptionalClosure("");
  }

  function handleRemoveExceptionalClosure(date) {
    setLocalExceptionalClosures((prev) =>
      prev.filter((closureDate) => closureDate !== date),
    );
  }

  function formatExceptionalClosure(date) {
    const parsed = new Date(`${date}T12:00:00`);
    if (Number.isNaN(parsed.getTime())) return date;
    return parsed.toLocaleDateString("fr-FR", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  }

  function getLocalDateKey() {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, "0");
    const day = String(today.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  const visibleExceptionalClosures = localExceptionalClosures.filter(
    (date) => date >= getLocalDateKey(),
  );

  const [preview, setPreview] = useState(null);
  const [saveError, setSaveError] = useState("");
  const openingUrl = `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${props.restaurantId}/opening_hours`;
  // L'éditeur à emporter réutilise le formulaire sans prévisualisation des réservations.
  const previewUrl = props.reservations ? props.previewUrl : openingUrl;
  const cleanedHours = localHours.map((dayHour) => {
    const filteredHours = dayHour.hours.filter(
      (hour) => hour.open !== "" || hour.close !== "",
    );
    const isClosed = filteredHours.length === 0 ? true : dayHour.isClosed;
    return {
      ...dayHour,
      hours: filteredHours.length > 0 ? filteredHours : [],
      isClosed,
    };
  });

  const previewBody = JSON.stringify(props.reservations
    ? { previousHours: props.reservationHours || [], parameters: { same_hours_as_restaurant: false, reservation_hours: cleanedHours } }
    : { previousHours: props.openingHours || [], openingHours: cleanedHours });
  const plan = preview?.body === previewBody && preview.url === previewUrl ? preview : null;
  const checking = Boolean(previewUrl && !plan?.ready);

  useEffect(() => {
    setSaveError("");
    setPreview(null);
    if (!editing || !previewUrl) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = await previewHours(previewUrl, JSON.parse(previewBody), controller.signal);
        if (!controller.signal.aborted) {
          setPreview({ ...data, body: previewBody, url: previewUrl, ready: true });
        }
      } catch (error) {
        if (!controller.signal.aborted) setSaveError(hoursError(error));
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [editing, previewBody, previewUrl]);

  async function handleSave() {
    if (checking) return;
    if (props.reservations) {
      // Sauvegarde immédiate côté back via le parent
      try {
        setSaving(true);
        if (typeof props.onSaveReservationHours === "function") {
          await props.onSaveReservationHours(cleanedHours, plan?.version);
        } else if (typeof props.onChange === "function") {
          // fallback possible pour compatibilité
          props.onChange({ hours: cleanedHours });
        }
        setEditing(false);
      } catch (e) {
        setSaveError(hoursError(e));
      } finally {
        setSaving(false);
      }
      return;
    }

    // Mode horaires d'ouverture (non réservations)
    const token = localStorage.getItem("token");

    try {
      setSaving(true);
      const res = await axios.put(
        openingUrl,
        {
          openingHours: cleanedHours,
          hoursVersion: plan.version,
          exceptionalClosures: localExceptionalClosures,
        },
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      );
      props.handleUpdateData?.(res.data.restaurant, plan.removed > 0);
      setEditing(false);
    } catch (error) {
      setSaveError(hoursError(error));
    } finally {
      setSaving(false);
    }
  }

  const sectionCls =
    "bg-white/60 p-2 midTablet:p-6 rounded-2xl border border-darkBlue/10 shadow-sm w-full text-darkBlue flex flex-col gap-4";
  const rowCls =
    "group rounded-xl bg-white/70 border border-darkBlue/10 px-4 py-3 flex flex-col midTablet:flex-row justify-between items-center gap-4";
  const dayLabelCls = "font-semibold text-sm text-darkBlue";
  const timeInputCls =
    "h-9 w-full rounded-lg border border-darkBlue/20 bg-white px-3 text-sm outline-none transition placeholder:text-darkBlue/40";
  const closedBadgeCls =
    "inline-flex items-center justify-center rounded-full bg-darkBlue/5 px-3 py-1 text-xs font-medium text-darkBlue/60";
  const actionBtnBase =
    "inline-flex items-center gap-2 rounded-xl px-3 h-10 text-sm font-semibold transition select-none";
  const actionBtnPrimary =
    "bg-darkBlue text-white canHover:hover:opacity-90 active:scale-[0.98]";
  const actionBtnDanger =
    "bg-red text-white canHover:hover:opacity-90 active:scale-[0.98]";

  return (
    <section className={sectionCls}>
      <div className="flex justify-between items-start w-full gap-6">
        <div className="text-balance">
          <h1 className="font-semibold text-lg text-darkBlue">
            {props.hoursTitle ||
              (props.reservations
                ? t("hours.reservationsTitle", "Horaires des réservations")
                : t("hours.openingTitle", "Horaires d'ouverture"))}
          </h1>
          <p className="text-xs text-darkBlue/60 max-w-md">
            {props.hoursSubtitle ||
              (props.reservations
                ? t(
                    "hours.reservationsSubtitle",
                    "Définissez les créneaux disponibles pour les réservations en ligne.",
                  )
                : t(
                    "hours.openingSubtitle",
                    "Configurez les horaires affichés sur votre site et vos modules.",
                  ))}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {editing && (
            <button
              type="button"
              onClick={() => setEditing(false)}
              disabled={saving}
              className={[
                actionBtnBase,
                actionBtnDanger,
                saving ? "opacity-60 cursor-not-allowed" : "",
              ].join(" ")}
            >
              <X className="size-4" />
              <span className="hidden mobile:inline">
                {t("cancel", "Annuler")}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={editing ? handleSave : handleToggleEdit}
            aria-label={editing ? "Enregistrer les horaires" : "Modifier les horaires"}
            disabled={saving || (editing && checking)}
            className={[
              actionBtnBase,
              editing ? actionBtnPrimary : actionBtnPrimary,
              saving ? "opacity-60 cursor-not-allowed" : "",
            ].join(" ")}
          >
            {saving ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                <span className="hidden mobile:inline">
                  {t("saving", "En cours…")}
                </span>
              </>
            ) : editing ? (
              <>
                <Save className="size-4" />
                <span className="hidden mobile:inline">
                  {t("save", "Enregistrer")}
                </span>
              </>
            ) : (
              <>
                <Edit className="size-4" />
                <span className="hidden mobile:inline">
                  {t("edit", "Éditer")}
                </span>
              </>
            )}
          </button>
        </div>
      </div>

      {editing && plan?.removed > 0 && (
        <p role="status" className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {removalWarning}
        </p>
      )}
      {editing && saveError && <p role="alert" className="text-sm text-red">{saveError}</p>}
      <hr className="opacity-10" />

      <ul className="mt-1 flex flex-col gap-3">
        {localHours.map((dayHour) => (
          <Fragment key={dayHour.day}>
            <li className={rowCls}>
              {/* Jour */}
              <span className={dayLabelCls}>{t(dayHour.day)}</span>

              {/* Contenu horaire */}
              <div className="w-full">
                {props.dataLoading ? (
                  <DoubleSkeletonComponent
                    justify={
                      props.reservations
                        ? "justify-center midTablet:justify-end"
                        : "justify-center"
                    }
                  />
                ) : editing ? (
                  <div className="flex flex-col midTablet:flex-row items-center justify-end gap-3 desktop:gap-6">
                    {dayHour.isClosed ? (
                      <div className="flex items-center gap-1 midTablet:gap-2">
                        <input
                          type="time"
                          value=""
                          disabled
                          className={`${timeInputCls} opacity-50`}
                        />
                        <span className="text-xs text-darkBlue/60 mx-2">
                          {t("hours.to")}
                        </span>
                        <input
                          type="time"
                          value=""
                          disabled
                          className={`${timeInputCls} opacity-50`}
                        />
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <div className="flex flex-col gap-3 midTablet:gap-2">
                          {dayHour.hours.map((hour, index) => (
                            <div
                              key={index}
                              className="relative flex items-center gap-1 midTablet:gap-2 w-full"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  handleRemoveTimeSlot(dayHour.day, index)
                                }
                                className={`text-red bg-red/30 min-w-6 h-6 rounded-full flex items-center justify-center mr-2 ${dayHour.hours.length > 1 ? "block" : "opacity-0 pointer-events-none"}`}
                                aria-label={t("hours.removeTimeSlot")}
                                disabled={saving}
                              >
                                &times;
                              </button>

                              <input
                                type="time"
                                value={hour.open}
                                onChange={(e) =>
                                  handleChange(
                                    dayHour.day,
                                    index,
                                    "open",
                                    e.target.value,
                                  )
                                }
                                disabled={dayHour.isClosed || saving}
                                className={`${timeInputCls} ${
                                  dayHour.isClosed ? "opacity-50" : ""
                                }`}
                              />

                              <span className="text-xs text-darkBlue/70 mx-2">
                                {t("hours.to")}
                              </span>

                              <input
                                type="time"
                                value={hour.close}
                                onChange={(e) =>
                                  handleChange(
                                    dayHour.day,
                                    index,
                                    "close",
                                    e.target.value,
                                  )
                                }
                                disabled={dayHour.isClosed || saving}
                                className={`${timeInputCls} ${
                                  dayHour.isClosed ? "opacity-50" : ""
                                }`}
                              />
                            </div>
                          ))}
                        </div>

                        {/* Bouton pour ajouter une nouvelle plage horaire */}
                        <button
                          type="button"
                          onClick={() => handleAddTimeSlot(dayHour.day)}
                          className="text-violet bg-violet/30 min-w-7 h-7 rounded-full flex items-center justify-center text-sm font-semibold"
                          aria-label={t("hours.addTimeSlot")}
                          disabled={saving}
                        >
                          +
                        </button>
                      </div>
                    )}

                    {/* Checkbox pour fermer le jour entier */}
                    <label className="flex items-center gap-2 text-xs text-darkBlue/80">
                      <input
                        type="checkbox"
                        checked={dayHour.isClosed}
                        onChange={(e) =>
                          handleClosedChange(dayHour.day, e.target.checked)
                        }
                        disabled={saving}
                      />
                      {t("hours.close")}
                    </label>
                  </div>
                ) : (
                  <div className="flex flex-col items-center midTablet:items-end gap-1">
                    {dayHour.isClosed ? (
                      <span className={closedBadgeCls}>{t("hours.close")}</span>
                    ) : (
                      dayHour.hours.map((hour, i) => (
                        <div
                          key={i}
                          className="flex justify-end text-sm text-darkBlue"
                        >
                          {hour.open || "00:00"} — {hour.close || "00:00"}
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </li>
          </Fragment>
        ))}
      </ul>

      {!props.reservations ? (
        <div className="flex flex-col gap-4">
          <ExceptionalOpeningsRestaurantComponent
            restaurantId={props.restaurantId}
            exceptionalOpenings={props.exceptionalOpenings}
            setRestaurantData={props.handleUpdateData}
          />

          <div className="rounded-xl border border-darkBlue/10 bg-white/70 px-4 py-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-darkBlue">
                  Fermetures exceptionnelles
                </h2>
                <p className="text-sm text-darkBlue/60">
                  Fermez le restaurant pour une date précise, sans modifier les
                  horaires habituels.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setEditing(true)}
                disabled={saving}
                className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-darkBlue/10 bg-white text-darkBlue/70 transition hover:bg-darkBlue/5 disabled:cursor-not-allowed disabled:opacity-50"
                aria-label="Ajouter une fermeture exceptionnelle"
                title="Ajouter"
              >
                <Plus className="size-4" />
              </button>
            </div>

            {editing ? (
              <div className="mt-4 flex flex-col gap-2 mobile:flex-row">
                <input
                  type="date"
                  value={newExceptionalClosure}
                  onChange={(event) =>
                    setNewExceptionalClosure(event.target.value)
                  }
                  disabled={saving}
                  className={timeInputCls}
                  aria-label="Date de fermeture exceptionnelle"
                />
                <button
                  type="button"
                  onClick={handleAddExceptionalClosure}
                  disabled={!newExceptionalClosure || saving}
                  className={`${actionBtnBase} ${actionBtnPrimary} justify-center disabled:cursor-not-allowed disabled:opacity-50`}
                >
                  Ajouter
                </button>
              </div>
            ) : null}

            <ul className="mt-4 flex flex-col gap-2">
              {visibleExceptionalClosures.length ? (
                visibleExceptionalClosures.map((date) => (
                  <li
                    key={date}
                    className="flex items-center justify-between gap-3 rounded-lg border border-darkBlue/10 bg-white px-3 py-2"
                  >
                    <span className="text-sm text-darkBlue first-letter:uppercase">
                      {formatExceptionalClosure(date)}
                    </span>
                    {editing ? (
                      <button
                        type="button"
                        onClick={() => handleRemoveExceptionalClosure(date)}
                        disabled={saving}
                        className="inline-flex size-8 items-center justify-center rounded-lg bg-red/10 text-red transition hover:bg-red/20"
                        aria-label={`Supprimer la fermeture du ${formatExceptionalClosure(date)}`}
                        title="Supprimer"
                      >
                        <X className="size-4" />
                      </button>
                    ) : null}
                  </li>
                ))
              ) : (
                <li className="rounded-2xl border border-dashed border-darkBlue/15 bg-white/50 px-4 py-3 text-sm text-darkBlue/50">
                  Aucune fermeture exceptionnelle à venir.
                </li>
              )}
            </ul>
          </div>
        </div>
      ) : null}
    </section>
  );
}
