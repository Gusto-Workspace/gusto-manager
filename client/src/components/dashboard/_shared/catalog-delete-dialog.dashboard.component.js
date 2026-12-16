import { useEffect, useId, useRef } from "react";
import { Trash2, X } from "lucide-react";
import { useTranslation } from "next-i18next";

export default function CatalogDeleteDialog({ title, name, onCancel, onConfirm, pending = false }) {
  const { t } = useTranslation("common");
  const dialogRef = useRef(null);
  const cancelRef = useRef(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    cancelRef.current?.focus();
    return () => { if (dialog.open) dialog.close(); };
  }, []);

  function cancel() {
    if (!pending) onCancel();
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      className="w-[94vw] max-w-[430px] max-h-[90dvh] rounded-2xl border border-[#e0e5ef] bg-white p-0 text-[#263248] shadow-[0_16px_70px_#17243b42] backdrop:bg-[#18243b5c]"
      onCancel={(event) => { event.preventDefault(); cancel(); }}
      onClick={(event) => { if (event.target === event.currentTarget) cancel(); }}
    >
      <div className="grid gap-4 p-[19px]">
        <header className="flex items-start justify-between gap-2">
          <h2 id={titleId} className="flex items-center gap-[11px] text-lg font-semibold leading-tight">
            <span className="grid h-[39px] w-[39px] shrink-0 place-items-center rounded-xl bg-[#fcecee] text-[#b52e3e]">
              <Trash2 size={19} aria-hidden="true" />
            </span>
            {title}
          </h2>
          <button type="button" aria-label={t("deleteConfirmation.close")} disabled={pending} onClick={cancel}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[#5b6b82] hover:bg-[#f3f6fd] focus-visible:outline-blue disabled:opacity-45">
            <X size={16} aria-hidden="true" />
          </button>
        </header>
        <div id={descriptionId} className="grid gap-[7px] text-sm text-[#637086]">
          {name?.trim() && (
            <strong className="rounded-lg border border-[#e6e8f0] bg-[#f6f7fa] px-3 py-2.5 font-semibold text-[#263248] [overflow-wrap:anywhere]">{name}</strong>
          )}
          <p>{t("deleteConfirmation.warning")}</p>
        </div>
        <div className="mt-0.5 flex flex-wrap justify-end gap-2 border-t border-[#e6e8f0] pt-[13px]">
          <button type="button" ref={cancelRef} onClick={cancel} disabled={pending}
            className="min-h-10 rounded-lg border border-[#e0e5ef] bg-white px-3 text-[13px] hover:bg-[#f3f6fd] focus-visible:outline-blue disabled:opacity-45">
            {t("deleteConfirmation.cancel")}
          </button>
          <button type="button" onClick={onConfirm} disabled={pending}
            className="min-h-10 rounded-lg bg-[#b92b3a] px-3 text-[13px] font-semibold text-white hover:bg-[#9f2031] focus-visible:outline-blue disabled:opacity-45">
            {t(pending ? "deleteConfirmation.pending" : "deleteConfirmation.confirm")}
          </button>
        </div>
      </div>
    </dialog>
  );
}
