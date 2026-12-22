import { useContext, useEffect, useRef, useState } from "react";
import axios from "axios";
import { Mail, Pencil, Phone, Send, User } from "lucide-react";
import { GlobalContext } from "@/contexts/global.context";

const panel =
  "mt-4 rounded-2xl bg-white/60 border border-darkBlue/10 shadow-sm p-4 text-sm text-darkBlue/80";
const button =
  "inline-flex items-center justify-center gap-2 rounded-xl border border-darkBlue/15 bg-darkBlue/5 text-darkBlue/75 hover:bg-darkBlue/10 transition px-4 py-3 text-sm font-semibold disabled:opacity-50";
const headers = () => ({
  Authorization: `Bearer ${localStorage.getItem("token")}`,
});

export default function PurchaseDelivery({ purchaseId, blocked }) {
  const { restaurantContext } = useContext(GlobalContext);
  const restaurantId = restaurantContext.restaurantData?._id;
  const url = `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${restaurantId}/purchases/${purchaseId}/delivery`;
  const [details, setDetails] = useState(null);
  const [mode, setMode] = useState("");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    setDetails(null);
    setError("");
    axios
      .get(url, { headers: headers(), signal: controller.signal })
      .then(({ data }) => setDetails(data))
      .catch(() => {
        if (!controller.signal.aborted)
          setError("Impossible de charger les coordonnées. Rouvrez la carte.");
      });
    return () => controller.abort();
  }, [url]);

  if (!details)
    return (
      <p className={panel} role="status">
        {error || "Chargement des coordonnées…"}
      </p>
    );
  const { email, buyer, canEdit, canResend, reason } = details;
  const editing = mode === "edit";
  function changeMode(value) {
    setDraft(email);
    setMode(value);
    setError("");
    setNotice("");
  }

  async function submit(event) {
    event.preventDefault();
    if (pending.current) return;
    const address = (editing ? draft : email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || address.includes("..")) {
      setError("Saisissez une adresse email valide.");
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const { data } = await axios({
        url,
        method: editing ? "patch" : "post",
        data: { email: address },
        headers: headers(),
      });
      if (editing) {
        setDetails({ ...details, email: data.email });
      }
      changeMode("");
      setNotice(
        editing
          ? "Adresse enregistrée. Aucun renvoi déclenché."
          : "Envoi accepté par le service de messagerie.",
      );
    } catch (err) {
      setError(
        err.response?.data?.message ||
          "Opération non confirmée. Vérifiez la carte avant de réessayer.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <section className={panel}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-darkBlue/50">Email de réception</p>
          {!mode && !blocked && canEdit && (
            <button
              type="button"
              className="flex items-center gap-1 text-xs text-darkBlue/60 hover:text-darkBlue"
              onClick={() => changeMode("edit")}
            >
              <Pencil size={14} />
              Modifier
            </button>
          )}
        </div>
        <div className="flex items-start gap-2 my-3">
          <Mail className="size-4 shrink-0 mt-0.5 text-darkBlue/40" />
          <p className="min-w-0 break-all">{email || "Non renseigné"}</p>
        </div>
        {mode ? (
          <form onSubmit={submit} noValidate>
            {editing ? (
              <label className="block text-xs text-darkBlue/50">
                Nouvelle adresse email
                <input
                  type="email"
                  autoComplete="off"
                  required
                  maxLength={254}
                  value={draft}
                  disabled={busy}
                  onChange={(event) => {
                    setDraft(event.target.value);
                    setError("");
                  }}
                  className="mt-1 w-full text-base tablet:text-sm text-darkBlue/80 border border-darkBlue/20 rounded-xl p-2.5 bg-white"
                />
              </label>
            ) : (
              <p>
                Confirmer le renvoi à{" "}
                <span className="break-all">{email}</span> ?
              </p>
            )}
            <div className="flex flex-wrap gap-2 mt-3">
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() => changeMode("")}
              >
                Annuler
              </button>
              <button
                type="submit"
                className="rounded-xl px-4 py-2.5 bg-blue text-white font-semibold disabled:opacity-60"
                disabled={busy}
              >
                {editing
                  ? busy
                    ? "Enregistrement…"
                    : "Enregistrer"
                  : busy
                    ? "Envoi…"
                    : "Confirmer le renvoi"}
              </button>
            </div>
          </form>
        ) : !blocked && canResend && email ? (
          <button
            type="button"
            className={button + " w-full"}
            onClick={() => changeMode("confirm")}
          >
            <Send size={15} />
            Renvoyer la carte cadeau
          </button>
        ) : null}
        {reason && <p className="mt-2 text-xs text-darkBlue/70">{reason}</p>}
        {error && (
          <p role="alert" className="mt-2 text-red">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="mt-2 text-green">
            {notice}
          </p>
        )}
      </section>
      <section className={panel}>
        <p className="text-xs text-darkBlue/50 mb-3">Coordonnées de l’acheteur</p>
        <div className="flex flex-col gap-3">
          {[
            ["Nom", buyer.lastName, User],
            ["Prénom", buyer.firstName, User],
            ["Téléphone", buyer.phone, Phone],
            ["Email", buyer.email, Mail],
          ].map(([label, value, Icon]) => (
            <div key={label} className="flex items-start gap-2">
              <Icon className="size-4 shrink-0 mt-0.5 text-darkBlue/40" />
              <p className="min-w-0 break-words">{label} : {value || "—"}</p>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
