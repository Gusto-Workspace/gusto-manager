import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { Elements } from "@stripe/react-stripe-js";
import { loadStripe } from "@stripe/stripe-js";
import { Loader2, X } from "lucide-react";
import { adminListActionClass } from "../_shared/admin-list.component";
import { getAdminAuthConfig } from "../_shared/utils/admin-auth.utils";
import SepaMandateForm from "./sepa-mandate-form.admin.component";
import { mandateLabel, paymentMethodLabel } from "./billing-display";

const stripeKey = process.env.NEXT_PUBLIC_STRIPE_PUBLIC_KEY;
const primaryAction = "rounded-xl bg-blue px-3 py-2 text-sm font-semibold text-white hover:bg-blue/90 disabled:opacity-60";

export default function PaymentMethodModal({ subscriptionId, onClose, onSaved }) {
  const url = `${process.env.NEXT_PUBLIC_API_URL}/admin/subscriptions/${subscriptionId}`;
  const dialog = useRef(null);
  const stripePromise = useRef(null);
  const [options, setOptions] = useState(null);
  const [selected, setSelected] = useState("");
  const [setup, setSetup] = useState(null);
  const [signedMethod, setSignedMethod] = useState("");
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const busy = pending || confirming;

  useEffect(() => {
    const modal = dialog.current;
    modal.showModal();
    return () => modal.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    axios.get(`${url}/payment-methods`, getAdminAuthConfig({ signal: controller.signal }))
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setOptions(data);
        setSelected(data.currentId || "");
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure.response?.data?.message || "Impossible de charger les moyens de paiement.");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [url]);

  async function perform(action, fallback) {
    setError("");
    setPending(true);
    try {
      await action();
    } catch (failure) {
      setError(failure.response?.data?.message || fallback);
    } finally {
      setPending(false);
    }
  }

  function selectMethod() {
    return perform(async () => {
      await axios.put(`${url}/payment-method`, {
        paymentMethodId: selected, currentId: options.currentId,
      }, getAdminAuthConfig());
      onSaved();
    }, "Impossible de modifier le moyen de paiement.");
  }

  function prepareSetup() {
    if (!stripeKey) {
      setError("Le formulaire Stripe est indisponible.");
      return;
    }
    return perform(async () => {
      const { data } = await axios.post(`${url}/sepa-setup`, {}, getAdminAuthConfig());
      stripePromise.current ||= loadStripe(stripeKey);
      setSetup(data);
    }, "Impossible d’ouvrir le formulaire SEPA.");
  }

  function applySetup() {
    return perform(async () => {
      await axios.post(`${url}/sepa-setup/confirm`, { setupIntentId: setup.setupIntentId }, getAdminAuthConfig());
      onSaved();
    }, "Impossible d’appliquer le mandat confirmé. Réessayez depuis cette fiche.");
  }

  return (
    <dialog ref={dialog} aria-labelledby="billing-payment-method-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(34rem,calc(100%-2rem))] overflow-y-auto rounded-2xl border border-darkBlue/10 bg-white p-4 text-darkBlue shadow-xl backdrop:bg-darkBlue/35">
      <header className="flex items-center justify-between gap-3">
        <h3 id="billing-payment-method-title" className="font-semibold">Modifier le moyen de paiement</h3>
        <button type="button" className={adminListActionClass} onClick={onClose} aria-label="Fermer la modale" disabled={busy}>
          <X className="size-4" />
        </button>
      </header>

      {loading && <p role="status" className="mt-4 flex items-center gap-2 text-sm"><Loader2 className="size-4 animate-spin" /> Chargement des moyens de paiement…</p>}
      {options && (
        <section className="mt-4 space-y-3">
          {options.methods.length ? (
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-semibold">Moyens de paiement enregistrés</legend>
              {options.methods.map((method) => (
                <label key={method.id} className="flex items-start gap-3 rounded-xl border border-darkBlue/10 p-3 text-sm">
                  <input className="mt-1" type="radio" name="saved-payment-method" value={method.id}
                    checked={selected === method.id} disabled={busy || !method.selectable}
                    onChange={() => setSelected(method.id)} />
                  <span className="min-w-0 break-words">
                    <span className="block font-medium">{paymentMethodLabel(method)}</span>
                    <span className="block text-xs text-darkBlue/65">
                      {method.id === options.currentId ? "Moyen actuel · " : ""}{mandateLabel(method)}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
          ) : <p className="text-sm text-darkBlue/70">Aucun moyen enregistré utilisable pour ce restaurant.</p>}
          <button type="button" className={primaryAction} onClick={selectMethod}
            disabled={busy || selected === options.currentId || !options.methods.some((method) => method.selectable && method.id === selected)}>
            Utiliser ce moyen de paiement
          </button>
        </section>
      )}

      <section className="mt-4 space-y-3 border-t border-darkBlue/10 pt-4">
        {setup ? (
          <div>
            <p className="text-sm text-darkBlue/75">Le titulaire doit saisir son IBAN et confirmer lui-même le mandat SEPA présenté par Stripe.</p>
            <Elements stripe={stripePromise.current} options={{ clientSecret: setup.clientSecret, locale: "fr" }}>
              <SepaMandateForm clientSecret={setup.clientSecret}
                onConfirmingChange={setConfirming} paymentMethodId={signedMethod} handleSetupSuccess={(methodId) => {
                  setSignedMethod(methodId);
                  void applySetup();
                }} />
            </Elements>
            {signedMethod && !pending && (
              <button type="button" className={`${adminListActionClass} mt-2`} onClick={applySetup}>Appliquer le mandat confirmé</button>
            )}
          </div>
        ) : <button type="button" className={adminListActionClass} onClick={prepareSetup} disabled={busy || loading}>Ajouter un RIB</button>}
      </section>
      {pending && <p role="status" className="mt-3 flex items-center gap-2 text-sm"><Loader2 className="size-4 animate-spin" /> En cours…</p>}
      {error && <p role="alert" className="mt-3 rounded-xl bg-red/10 p-3 text-sm">{error}</p>}
    </dialog>
  );
}
