import { useEffect, useRef, useState } from "react";
import { ChevronDown, Filter } from "lucide-react";
import { useTranslation } from "next-i18next";
import { RESERVATION_DISPLAY_STATUS_KEYS as statuses, parseDayStatuses } from "./reservation-status.utils";

export function useDayStatuses(restaurantId, userId) {
  const key = restaurantId && userId
    ? `gusto:reservations:statuses:${restaurantId}:${userId}`
    : null;
  const [preference, setPreference] = useState(null);

  useEffect(() => {
    let selected = statuses;
    try {
      if (key) selected = parseDayStatuses(window.localStorage.getItem(key));
    } catch {
      // Storage may be disabled in this browser.
    }
    setPreference({ key, selected });
  }, [key]);

  function update(selected) {
    setPreference({ key, selected });
    try {
      if (key) window.localStorage.setItem(key, JSON.stringify(selected));
    } catch {
      // Keep using the selection in memory.
    }
  }

  return [preference?.key === key ? preference.selected : statuses, update];
}

export default function DayStatusFilter({ selected, onChange, labels, counts, mobile, statuses: options = statuses }) {
  const { t } = useTranslation("reservations");
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const trigger = useRef(null);
  const all = selected.length === options.length;
  const allLabel = t("list.status.allStatuses", "Tous les statuts");
  const summary = all ? allLabel
    : !selected.length ? t("list.status.none", "Aucun statut")
    : selected.length === 1 ? labels[selected[0]]
    : t("list.status.multiple", { count: selected.length });

  useEffect(() => {
    if (!open) return;
    function dismiss(event) {
      if (!root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);

  function toggle(key) {
    if (key === "All") onChange(all ? [] : options);
    else onChange(selected.includes(key)
      ? selected.filter((item) => item !== key)
      : [...selected, key]);
  }

  return (
    <div
      ref={root}
      className="relative min-w-0 text-sm text-darkBlue"
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          setOpen(false);
          trigger.current.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`flex items-center gap-2 rounded-2xl border px-3 ${mobile ? "h-11 w-full" : "h-10 w-48 shadow-sm"} ${all ? "border-darkBlue/10 bg-white" : "border-blue bg-blue/10 font-semibold text-blue"}`}
      >
        {!mobile && <Filter className="size-4 shrink-0 opacity-60" />}
        <span className="sr-only">{t("list.status.filter", "Filtrer par statut")} </span>
        <span className="truncate">{summary}</span>
        <ChevronDown className="ml-auto size-4 shrink-0" />
      </button>
      {open && (
        <div className={`absolute top-full z-50 mt-1 max-h-[50dvh] w-56 overflow-y-auto rounded-2xl border border-darkBlue/10 bg-white p-1 shadow-lg ${mobile ? "left-0" : "right-0"}`}>
          {["All", ...options].map((key) => (
            <label key={key} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-xl px-3 hover:bg-darkBlue/5">
              <input
                type="checkbox"
                className="size-4 accent-darkBlue"
                checked={key === "All" ? all : selected.includes(key)}
                ref={key === "All" ? (node) => {
                  if (node) node.indeterminate = !all && selected.length > 0;
                } : undefined}
                onChange={() => toggle(key)}
              />
              {key === "All" ? allLabel : labels[key]}
              <span className="ml-auto text-darkBlue/60">{counts ? counts[key] || 0 : "—"}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
