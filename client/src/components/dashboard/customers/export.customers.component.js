import { useState, useEffect, useRef } from "react";
import axios from "axios";
import { Download, X } from "lucide-react";

const field =
  "w-full min-w-0 mt-1 rounded-xl border border-darkBlue/10 bg-white px-3 py-2";
const primary =
  "inline-flex gap-2 items-center rounded-xl bg-darkBlue px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";

export default function CustomerExport({ restaurantId, source, tag }) {
  const dialog = useRef(null);
  const [filters, setFilters] = useState(null);
  const [preview, setPreview] = useState(null);
  const [columns, setColumns] = useState(null);
  const [format, setFormat] = useState("xlsx");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const url = `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${restaurantId}/customers/export`;
  useEffect(() => {
    if (!filters) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { data } = await axios.post(
          url,
          { format: "preview", filters },
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setPreview(data);
        setColumns((prev) => prev ?? Object.keys(data.columns));
      } catch {
        if (!controller.signal.aborted)
          setError(
            "Sélection indisponible. Vérifiez vos critères et vos droits.",
          );
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [filters, url]);
  function change(values) {
    setError("");
    setPreview((prev) => prev && { ...prev, count: null });
    setFilters(values);
  }
  async function download() {
    setBusy(true);
    setError("");
    try {
      const { data } = await axios.post(
        url,
        { format, filters, columns },
        { responseType: "blob" },
      );
      const anchor = document.createElement("a");
      anchor.href = URL.createObjectURL(data);
      anchor.download = "clients." + format;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(anchor.href), 30000);
      dialog.current?.close();
    } catch {
      setError(
        "Téléchargement impossible. Vérifiez votre sélection et vos droits.",
      );
    } finally {
      setBusy(false);
    }
  }
  const keys = Object.keys(preview?.columns || {});
  return (
    <>
      <button
        className={primary}
        type="button"
        onClick={() => {
          change({ source, tag });
          dialog.current.showModal();
        }}
      >
        <Download size={16} />
        Exporter
      </button>
      <dialog
        ref={dialog}
        onClose={() => setFilters(null)}
        aria-labelledby="customer-export-title"
        className="m-auto w-[94vw] max-w-2xl max-h-[90dvh] rounded-3xl text-sm text-darkBlue backdrop:bg-darkBlue/40"
      >
        <div className="flex items-center justify-between p-5 border-b border-darkBlue/10">
          <h2 className="font-semibold text-lg" id="customer-export-title">
            Exporter le fichier clients
          </h2>
          <button
            type="button"
            aria-label="Fermer"
            onClick={() => dialog.current.close()}
          >
            <X size={20} />
          </button>
        </div>
        {filters && (
          <fieldset disabled={busy} className="min-w-0 space-y-4 p-5">
            <label className="block font-semibold">
              Format
              <select
                className={field}
                value={format}
                onChange={(e) => setFormat(e.target.value)}
              >
                <option value="xlsx">Excel (.xlsx)</option>
                <option value="pdf">PDF (.pdf)</option>
              </select>
            </label>
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">Critères cumulés</h3>
              <button
                type="button"
                className="text-blue"
                onClick={() => change({})}
              >
                Tous les clients
              </button>
            </div>
            <div className="grid gap-3 grid-cols-1 mobile:grid-cols-2">
              {[
                ["source", "Source", preview?.sources],
                ["tag", "Tag", preview?.tags],
              ].map(([key, label, options]) => (
                <label key={key}>
                  {label}
                  <select
                    className={field}
                    value={filters[key] || "all"}
                    onChange={(e) =>
                      change({ ...filters, [key]: e.target.value })
                    }
                  >
                    <option value="all">Tous</option>
                    {Object.entries(options || {}).map(([value, text]) => (
                      <option key={value} value={value}>
                        {text}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              {[
                ["from", "Dernière réservation du", "date"],
                ["to", "Au (inclus)", "date"],
                ["min", "Réservations nettes min.", "number"],
                ["max", "Réservations nettes max.", "number"],
              ].map(([key, label, type]) => (
                <label key={key} className="min-w-0">
                  {label}
                  <input
                    className={field}
                    type={type}
                    min={type === "number" ? 0 : undefined}
                    value={filters[key] || ""}
                    onChange={(e) =>
                      change({ ...filters, [key]: e.target.value })
                    }
                  />
                </label>
              ))}
            </div>
            <div className="flex flex-wrap gap-3">
              {[
                ["email", "e-mail"],
                ["phone", "téléphone"],
                ["companyName", "raison sociale"],
              ].map(([key, label]) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={!!filters[key]}
                    onChange={(e) =>
                      change({ ...filters, [key]: e.target.checked })
                    }
                  />{" "}
                  Avec {label}
                </label>
              ))}
            </div>
            <p className="text-xs text-darkBlue/70">
              Les réservations nettes excluent les annulations. Le consentement
              marketing est inconnu. Vérifiez les autorisations avant tout
              envoi.
            </p>
            <div className="flex justify-between">
              <h3 className="font-semibold">Colonnes</h3>
              <button
                type="button"
                className="text-blue"
                onClick={() =>
                  setColumns(columns?.length === keys.length ? [] : keys)
                }
              >
                {columns?.length === keys.length
                  ? "Tout désélectionner"
                  : "Tout sélectionner"}
              </button>
            </div>
            <div className="grid grid-cols-2 midTablet:grid-cols-3 gap-3">
              {keys.map((key) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={columns?.includes(key) || false}
                    onChange={(e) =>
                      setColumns(
                        keys.filter((k) =>
                          k === key ? e.target.checked : columns.includes(k),
                        ),
                      )
                    }
                  />{" "}
                  {preview.columns[key]}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {error && (
          <p role="alert" className="text-red px-5 pb-3">
            {error}
          </p>
        )}
        <div className="sticky bottom-0 bg-white flex justify-between items-center p-5 border-t border-darkBlue/10">
          <span aria-live="polite">
            {preview?.count == null ? "…" : preview.count + " client(s)"}
          </span>
          <button
            type="button"
            className={primary}
            disabled={busy || !preview?.count || !columns?.length}
            onClick={download}
          >
            {busy ? "Génération…" : "Télécharger"}
          </button>
        </div>
      </dialog>
    </>
  );
}
