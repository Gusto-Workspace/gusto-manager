import { useEffect, useState } from "react";
import { getReservationServiceClock } from "@/_assets/utils/reservation-service-time";
import { CreditCard, Save, Check, Loader2, Info } from "lucide-react";

export default function BankHoldParametersComponent({
  register,
  setValue,
  error,
  watch,
  errors,
  saveUI,
  onSave,
  stripeReady = false,
  savePresentation = "full",
}) {
  const hold = watch("hold");
  const [today, setToday] = useState(
    () => getReservationServiceClock().dateKey,
  );
  useEffect(() => {
    const interval = setInterval(
      () => setToday(getReservationServiceClock().dateKey),
      60000,
    );
    return () => clearInterval(interval);
  }, []);
  const expired =
    hold.end && hold.end < today && !saveUI?.dirty && hold.mode !== "always";
  const mode = expired ? "off" : hold.mode;
  const enabled = mode !== "off";
  const options = [
    ["all", "Tous les services"],
    ["lunch", "Midi (6 h à 17 h)"],
    ["dinner", "Soir (17 h à 6 h)"],
  ];
  const legacy = hold.services.filter((key) => !options.some(([value]) => value === key));
  function toggleService(key, checked) {
    const other = hold.services.filter((v) => v !== "all" && v !== key && !legacy.includes(v));
    setValue(
      "hold.services",
      key === "all" ? ["all"] : checked ? [...other, key] : other,
    );
  }

  const card = "rounded-3xl border border-darkBlue/10 bg-white/70 shadow-sm";
  const cardInner = "px-2 py-4 mobile:p-4 midTablet:p-6";
  const sectionTitle =
    "text-base font-semibold text-darkBlue flex items-center gap-2";
  const hint = "text-sm text-darkBlue/60";
  const divider = "h-px bg-darkBlue/10 my-4";

  const inputBase =
    "h-11 w-full rounded-2xl border border-darkBlue/10 bg-white/80 px-4 text-base outline-none transition placeholder:text-darkBlue/35 focus:border-blue/60 focus:ring-2 focus:ring-blue/20 disabled:opacity-50";

  const saveBtnBase =
    "inline-flex items-center gap-2 rounded-xl px-3 h-10 text-sm font-semibold transition";
  const saveBtnPrimary =
    "bg-darkBlue text-white hover:opacity-90 active:scale-[0.98]";
  const saveBtnDone =
    "bg-white text-darkBlue border border-darkBlue opacity-60";
  const showSaveButton = saveUI?.dirty || saveUI?.saving || saveUI?.saved;

  return (
    <div className={card}>
      <div className={cardInner}>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className={sectionTitle}>
              <CreditCard className="size-4 shrink-0 opacity-60" />
              Empreinte bancaire
            </p>
            <p className={hint}>
              Demander une carte bancaire pour sécuriser les réservations.
            </p>
          </div>

          {showSaveButton && (
            <button
              type="button"
              onClick={onSave}
              disabled={saveUI?.saving || saveUI?.saved}
              className={[
                savePresentation === "icon"
                  ? "inline-flex h-10 min-w-10 items-center justify-center rounded-xl transition"
                  : saveBtnBase,
                saveUI?.saved ? saveBtnDone : saveBtnPrimary,
                saveUI?.saving ? "opacity-60 cursor-not-allowed" : "",
              ].join(" ")}
              aria-label="Enregistrer"
              title="Enregistrer"
            >
              {savePresentation === "icon" ? (
                saveUI?.saving ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : saveUI?.saved ? (
                  <Check className="size-4" />
                ) : (
                  <Save className="size-4" />
                )
              ) : saveUI?.saving ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Enregistrement…
                </>
              ) : saveUI?.saved ? (
                <>
                  <Check className="size-4" />
                  Enregistré
                </>
              ) : (
                <>
                  <Save className="size-4" />
                  Enregistrer
                </>
              )}
            </button>
          )}
        </div>

        <div className={divider} />

        <div className="grid grid-cols-1 midTablet:grid-cols-2 gap-3">
          <div className="rounded-2xl border border-darkBlue/10 bg-white/60 p-3 h-fit">
            <label className="block font-semibold text-darkBlue">
              Activation
              <select
                className={inputBase + " mt-2 font-normal"}
                value={mode}
                onChange={(e) => setValue("hold.mode", e.target.value)}
              >
                <option value="off">Désactivées</option>
                <option value="always" disabled={!stripeReady}>
                  Activées en permanence
                </option>
                <option value="period" disabled={!stripeReady}>
                  Activées sur une période
                </option>
              </select>
            </label>
            {expired && (
              <p className={hint}>
                Programmation terminée le{" "}
                {hold.end.split("-").reverse().join("/")}.
              </p>
            )}
            {mode === "period" && (
              <div className="mt-3 flex flex-col gap-3 text-sm">
                <label>
                  Début inclus
                  <input
                    type="date"
                    min={today}
                    className={inputBase}
                    {...register("hold.start")}
                  />
                </label>
                <label>
                  Fin incluse
                  <input
                    type="date"
                    min={hold.start || today}
                    className={inputBase}
                    {...register("hold.end")}
                  />
                </label>
                <fieldset className="grid gap-2">
                  <legend className="font-semibold mb-2">
                    Services concernés
                  </legend>
                  {legacy.length > 0 && (
                    <p className="mb-2 text-sm text-amber-800">
                      Anciens horaires conservés ({legacy.join(", ")}). Modifier les services remplacera ces horaires.
                    </p>
                  )}
                  {options.map(([key, label]) => (
                    <label key={key} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={hold.services.includes(key)}
                        onChange={(event) =>
                          toggleService(key, event.target.checked)
                        }
                      />
                      {label}
                    </label>
                  ))}
                </fieldset>
                <p className={hint}>
                  Les heures après minuit restent rattachées au service de la
                  veille.
                </p>
              </div>
            )}
            {error && (
              <p role="alert" className="mt-2 text-sm text-red">
                {error}
              </p>
            )}
            {!stripeReady ? (
              <div className="mt-3 rounded-2xl border border-blue/15 bg-blue/5 px-3 py-3 text-sm text-darkBlue/70">
                <div className="flex items-start gap-2">
                  <Info className="mt-0.5 size-4 shrink-0 text-blue" />
                  <p>
                    Pour activer l’empreinte bancaire, veuillez contacter le
                    service client afin de configurer l&apos;option.
                  </p>
                </div>
              </div>
            ) : null}
          </div>

          <div className="rounded-2xl border border-darkBlue/10 bg-white/60 p-3">
            <label className="mb-4 block font-semibold text-darkBlue">
              Demander une empreinte bancaire à partir de
              <span className="mt-2 flex items-center gap-2 font-normal">
                <input type="number" min="1" step="1" className={inputBase + " w-24"}
                  {...register("hold.minGuests", { valueAsNumber: true, min: 1 })}
                  disabled={!enabled || !stripeReady} />
                personnes
              </span>
            </label>
            <p className="font-semibold text-darkBlue">
              Montant par personne (€)
            </p>
            <p className="text-xs text-darkBlue/50 mt-1">
              Exemple : 10 € par personne pour une table de 4 = 40 €.
            </p>

            <div className="mt-3">
              <input
                type="number"
                min="0"
                step="0.01"
                disabled={!enabled || !stripeReady}
                onWheel={(e) => e.currentTarget.blur()}
                className={inputBase}
                {...register("bank_hold_amount_per_person", {
                  required: enabled,
                  min: 0,
                  valueAsNumber: true,
                })}
              />

              {errors?.bank_hold_amount_per_person && (
                <p className="mt-2 text-xs text-red">
                  Veuillez saisir un montant valide.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
