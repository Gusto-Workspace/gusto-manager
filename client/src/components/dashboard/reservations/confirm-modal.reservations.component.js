import { useEffect, useState } from "react";
import axios from "axios";
import { AlertTriangle, CheckCircle2, Trash2, X } from "lucide-react";

const CLOSE_MS = 220;
const euros = (cents) => (cents / 100).toLocaleString("fr-FR", {
  style: "currency", currency: "EUR",
});

function parseCents(value) {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(value.trim());
  return match ? Number(match[1] + (match[2] || "").padEnd(2, "0")) : null;
}

export default function ConfirmModalReservationsComponent(props) {
  const [visible, setVisible] = useState(false);
  const [preview, setPreview] = useState(null);
  const [partial, setPartial] = useState(false);
  const [amount, setAmount] = useState("");
  const isCaptureBankHold = props.actionType === "capture_bank_hold";
  const reservationId = props.reservation?._id;
  useEffect(() => {
    if (!props.isOpen || !isCaptureBankHold) return;
    const controller = new AbortController();
    axios.get(
      `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${props.restaurantId}/reservations/${reservationId}/bank-hold/capture`,
      {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
        signal: controller.signal,
      },
    ).then(({ data }) => setPreview(data)).catch((error) => {
      if (!controller.signal.aborted) setPreview({
        error: error.response?.data?.message || "Vérification Stripe indisponible.",
      });
    });
    return () => controller.abort();
  }, [props.isOpen, isCaptureBankHold, props.restaurantId, reservationId]);

  useEffect(() => {
    if (!props.isOpen) return;
    const raf = requestAnimationFrame(() => setVisible(true));
    return () => cancelAnimationFrame(raf);
  }, [props.isOpen]);

  useEffect(() => {
    if (!props.isOpen) setVisible(false);
  }, [props.isOpen]);

  if (!props.isOpen) return null;

  const firstName = String(props.reservation?.customerFirstName || "").trim();
  const lastName = String(props.reservation?.customerLastName || "").trim();
  const fallbackName = `${firstName} ${lastName}`.trim();
  const name = props.reservation?.customerName || fallbackName || "ce client";

  const isDelete = props.actionType === "delete";
  const isConfirm = props.actionType === "confirm";
  const isFinish =
    props.actionType === "finish" || props.actionType === "finished";
  const isCancel =
    props.actionType === "cancel" || props.actionType === "canceled";
  const isReject =
    props.actionType === "reject" || props.actionType === "rejected";
  const cents = preview?.pendingCents ?? (partial ? parseCents(amount) : preview?.availableCents);
  const valid = Number.isSafeInteger(cents) && cents >= preview?.minimumCents &&
    cents <= preview?.availableCents && (!partial || cents < preview.availableCents);
  const isReleaseBankHold = props.actionType === "release_bank_hold";
  const isNoShow = props.actionType === "no_show";

  // --- UI texts (FR hardcodé) ---
  let title = "Action";
  let content = "Cette action est irréversible.";
  let confirmLabel = "Confirmer";

  if (isDelete) {
    title = "Supprimer la réservation";
    content = `La réservation de ${name} sera supprimée définitivement. Cette action est irréversible.`;
    confirmLabel = props.isProcessing ? "Chargement..." : "Supprimer";
  } else if (isConfirm) {
    title = "Confirmer la réservation";
    content = `La réservation de ${name} sera marquée comme confirmée. Cette action est irréversible.`;
    confirmLabel = props.isProcessing ? "Chargement..." : "Confirmer";
  } else if (isFinish) {
    title = "Terminer la réservation";
    content = `Les clients ont quitté la table et cette réservation sera terminée. Cette action est irréversible.`;
    confirmLabel = props.isProcessing ? "Chargement..." : "Terminer";
  } else if (isCancel) {
    title = "Annuler la réservation";
    content = `La réservation de ${name} sera marquée comme annulée. Vous pouvez la repasser en confirmée si besoin.`;
    confirmLabel = props.isProcessing ? "Chargement..." : "Confirmer";
  } else if (isReject) {
    title = "Refuser la réservation";
    content = `La réservation de ${name} sera marquée comme refusée. Elle sera supprimée automatiquement selon le délai configuré dans les paramètres de réservation (6 mois par défaut). Vous pouvez la repasser en confirmée entre-temps si besoin.`;
    confirmLabel = props.isProcessing ? "Chargement..." : "Refuser";
  } else if (isCaptureBankHold) {
    title = "Prélever l’empreinte bancaire";
    content = preview?.confirmed
      ? "Stripe a déjà confirmé le paiement. Terminez l’enregistrement sans nouveau débit."
      : `Carte de ${name}. Le prélèvement est définitif et libère le solde éventuel.`;
    confirmLabel = props.isProcessing ? "En cours…" : !valid ? "Confirmer"
      : (preview.confirmed ? "Enregistrer " : preview.pendingCents ? "Reprendre " : "Confirmer le débit de ") + euros(cents);
  } else if (isReleaseBankHold) {
    title = "Libérer l’empreinte bancaire";
    content = `L’autorisation bancaire de ${name} sera libérée sans débit. Cette action est irréversible.`;
    confirmLabel = props.isProcessing ? "Chargement..." : "Libérer";
  } else if (isNoShow) {
    title = "Signaler un no-show";
    content = `La réservation de ${name} sera marquée comme no-show et ajoutée aux statistiques de sa fiche client.`;
    confirmLabel = props.isProcessing ? "Chargement..." : "Signaler";
  } else {
    // fallback si actionType inconnu
    title = "Confirmer l’action";
    content = "Cette action est irréversible.";
    confirmLabel = props.isProcessing ? "Chargement..." : "Confirmer";
  }

  if ((isCancel || isNoShow) && props.reservation?.arrivedAt) {
    content += ` ${props.t("arrival.clearOnStatus")}`;
  }

  const Icon = isDelete
    ? Trash2
    : isConfirm || isFinish || isCaptureBankHold
      ? CheckCircle2
      : AlertTriangle;

  const closeIfAllowed = () => {
    if (props.isProcessing) return;
    setVisible(false);
    setTimeout(() => props.onClose?.(), CLOSE_MS);
  };

  return (
    <div className="fixed inset-0 z-[140]" role="dialog" aria-modal="true">
      {/* Overlay */}
      <div
        onClick={closeIfAllowed}
        className={`
          absolute inset-0 bg-darkBlue/35 
          transition-opacity duration-200
          ${visible ? "opacity-100" : "opacity-0"}
        `}
      />

      {/* Modal */}
      <div
        className={`
          absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2
          w-[92vw] max-w-[520px] max-h-[90dvh] overflow-y-auto
          rounded-3xl border border-darkBlue/10 bg-lightGrey
          shadow-[0_25px_80px_rgba(19,30,54,0.25)]
          transform transition-all duration-200
          ${visible ? "scale-100 opacity-100" : "scale-[0.98] opacity-0"}
        `}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 pt-5">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`
                mt-0.5 size-11 min-w-11 rounded-2xl border border-darkBlue/10
                flex items-center justify-center
                ${isDelete ? "bg-red/10" : "bg-darkBlue/5"}
              `}
            >
              <Icon
                className={`size-5 ${isDelete ? "text-red" : "text-darkBlue/70"}`}
              />
            </div>

            <div className="min-w-0">
              <h2 className="text-base font-semibold text-darkBlue leading-tight">
                {title}
              </h2>
              <p className="mt-1 text-sm text-darkBlue/70">{content}</p>
            </div>
          </div>

          <button
            onClick={closeIfAllowed}
            disabled={props.isProcessing}
            className="inline-flex items-center justify-center rounded-full border border-darkBlue/10 bg-white hover:bg-darkBlue/5 transition p-2 disabled:opacity-50"
            aria-label="Fermer"
            type="button"
          >
            <X className="size-4 text-darkBlue/70" />
          </button>
        </div>

        {isCaptureBankHold && (
          <fieldset disabled={props.isProcessing} className="px-5 mt-4 space-y-3 text-sm text-darkBlue">
            {!preview ? <p>Vérification auprès de Stripe…</p> : preview.error ? (
              <p role="alert" className="text-red">{preview.error}</p>
            ) : (
              <>
                <p className="font-semibold">
                  {preview.confirmed ? "Déjà prélevé" : "Montant disponible"} · {euros(preview.availableCents)}
                </p>
                {preview.pendingCents ? (
                  <p>Prélèvement à finaliser de {euros(preview.pendingCents)}.</p>
                ) : (
                  <>
                    <label className="flex items-center gap-2">
                      <input type="radio" name="capture" checked={!partial} onChange={() => setPartial(false)} />
                      Prélever la totalité
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="radio" name="capture" checked={partial} onChange={() => setPartial(true)}
                        disabled={preview.minimumCents >= preview.availableCents} />
                      Prélever partiellement
                    </label>
                    {partial && (
                      <label className="block">
                        Montant en euros
                        <input className="block w-full rounded-xl border p-3 mt-1" inputMode="decimal"
                          value={amount} onChange={(event) => setAmount(event.target.value)} />
                        <span aria-live="polite">
                          {valid ? `Solde libéré après prélèvement · ${euros(preview.availableCents - cents)}`
                            : `De ${euros(preview.minimumCents)} à ${euros(preview.availableCents - 1)}, deux décimales maximum.`}
                        </span>
                      </label>
                    )}
                  </>
                )}
              </>
            )}
          </fieldset>
        )}

        {/* Error */}
        {props.error ? (
          <div className="px-5 mt-4">
            <div className="rounded-2xl border border-red/20 bg-red/10 px-4 py-3 text-sm text-red">
              {props.error}
            </div>
          </div>
        ) : null}

        {/* Footer buttons */}
        <div className="px-5 pb-5 pt-5">
          <div className="flex-row-reverse flex gap-3">
            <button
              className="w-full inline-flex items-center justify-center rounded-2xl border border-darkBlue/10 bg-white hover:bg-darkBlue/5 transition px-4 py-3 text-sm font-semibold text-darkBlue disabled:opacity-60"
              onClick={closeIfAllowed}
              disabled={props.isProcessing}
              type="button"
            >
              Retour
            </button>

            <button
              className={`
                w-full inline-flex items-center justify-center rounded-2xl
                px-4 py-3 text-sm font-semibold text-white shadow-sm
                active:scale-[0.99] transition
                                ${
                                  isDelete || isReleaseBankHold
                                    ? "bg-red hover:bg-red/90"
                                    : "bg-blue hover:bg-blue/90"
                                }
                ${props.isProcessing ? "opacity-70 cursor-not-allowed" : ""}
              `}
              onClick={() => props.onConfirm(isCaptureBankHold ? cents : undefined)}
              disabled={props.isProcessing || (isCaptureBankHold && !valid)}
              type="button"
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
