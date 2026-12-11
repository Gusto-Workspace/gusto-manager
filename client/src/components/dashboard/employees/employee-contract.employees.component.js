import { useEffect, useId, useRef, useState } from "react";
import useDialogBackdrop from "../_shared/use-dialog-backdrop";
import { contractTypes } from "./data.employees.component";
import { formatReportValue } from "./personnel-report.utils.mjs";

const button = "inline-flex min-h-10 items-center gap-2 rounded-lg border border-darkBlue/15 bg-white px-3 text-sm font-semibold hover:bg-lightGrey disabled:opacity-50";
const control = "min-h-10 w-full rounded-lg border border-darkBlue/20 bg-white px-3 text-sm";
const fields = [
  ["post", "Poste"], ["contractType", "Type de contrat", "select", contractTypes],
  ["start", "Date de début du contrat", "date"], ["end", "Date de fin comprise, si connue", "date"],
  ["hourlyBasis", "Période du volume horaire", "select", ["week", "month"]],
  ["weeklyHours", "Heures par semaine", "number"], ["monthlyHours", "Heures mensualisées déclarées", "number"],
  ["hourlyRate", "Taux horaire brut (€)", "number"], ["grossSalary", "Salaire mensuel brut (€)", "number"],
  ["transport", "Transport mensuel à reporter (€)", "number"], ["archiveNote", "Note d’archivage du contrat"],
  ["payrollCode", "Matricule dans le logiciel de paie"],
];
const labels = { week: "Semaine", month: "Mois" };
const modes = {
  correction: ["Correction d’une erreur", "Corriger les informations du contrat existant."],
  amendment: ["Avenant au contrat", "Appliquer les nouvelles conditions à partir d’une date."],
  new: ["Nouveau contrat", "Enregistrer une nouvelle période contractuelle."],
};
const contractDates = ["start", "end"];
const formatted = (key, value) => !value && value !== 0 ? "—"
  : contractDates.includes(key) ? formatReportValue(value, "date") : labels[value] || value;

export default function EmployeeContractDialog({ edit, selected, title, onClose, onSave, onAdministrativeSave }) {
  const ref = useRef(null);
  const id = useId();
  const amendment = selected?.kind === "amendment";
  const initial = selected ? { ...selected.values, ...(amendment ? {} : { start: selected.date }) }
    : { ...(edit.current || edit.legacy), ...(edit.current && { monthlyHours: edit.current.declaredMonthlyHours }),
      payrollCode: edit.payrollCode };
  const [values, setValues] = useState(initial);
  const [qualifying, setQualifying] = useState(false);
  const [mode, setMode] = useState("");
  const [date, setDate] = useState("");
  const [until, setUntil] = useState(amendment ? selected.values.until || "" : "");
  const [label, setLabel] = useState(amendment ? selected.values.label || "" : "");
  const [closePrevious, setClosePrevious] = useState(false);
  const [newEnd, setNewEnd] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const backdrop = useDialogBackdrop(() => { if (!saving) onClose(); });
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  const included = fields.filter(([key]) => amendment
    ? !["start", "end", "contractType", "payrollCode", "archiveNote"].includes(key)
    : !selected || key !== "payrollCode");
  const changed = included.filter(([key]) => (values[key] ?? null) !== (initial[key] ?? null));
  const terms = changed.filter(([key]) => key !== "payrollCode");
  const changes = Object.fromEntries(terms.map(([key]) => [key, values[key] ?? null]));
  const amendmentChanged = amendment && ((selected.values.until || "") !== until || (selected.values.label || "") !== label);
  const availableModes = Object.entries(modes).filter(([key]) => selected ? key === "correction"
    : key === "correction" ? terms.length > 0
      : key !== "amendment" || (terms.every(([term]) =>
        !["contractType", "archiveNote", ...contractDates].includes(term) && changes[term] != null)));
  const selectedMode = mode;

  function showQualification() {
    setError("");
    setDate(changes.start ?? "");
    setMode("");
    setClosePrevious(false);
    setNewEnd(changes.end ?? "");
    setQualifying(true);
  }

  async function submit(event) {
    event.preventDefault();
    setError("");
    if (!qualifying && (terms.length || amendmentChanged)) {
      showQualification();
      return;
    }
    if (qualifying && !selectedMode) return;
    setSaving(true);
    try {
      const payrollCode = changed.some(([key]) => key === "payrollCode") ? values.payrollCode || "" : undefined;
      if (!qualifying) {
        await onAdministrativeSave({ payrollCode });
      } else {
        const newTerms = Object.fromEntries(Object.entries(changes).filter(([key]) => key !== "start"));
        const payload = { token: edit.token, changes: selectedMode === "new" ? { ...newTerms, end: newEnd || null } : changes,
          mode: selectedMode, ...(selectedMode !== "correction" && { date }), payrollCode,
          ...(selectedMode === "new" && { closePrevious }),
          ...((selectedMode === "amendment" || amendment) && { until: until || null, label: label || null }),
          ...(selected && { target: { kind: selected.kind, date: selected.date } }) };
        await onSave(payload);
      }
      onClose();
    } catch (failure) {
      setError(failure.response?.data?.message || "Impossible d’enregistrer la modification.");
    } finally {
      setSaving(false);
    }
  }

  return <dialog ref={ref} {...backdrop} aria-labelledby={id}
    className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-[46rem] overflow-auto rounded-xl border border-darkBlue/15 bg-white text-darkBlue shadow-xl backdrop:bg-darkBlue/50">
    <form onSubmit={submit} className="grid gap-4 p-5">
      <h2 id={id} className="text-xl font-semibold">{qualifying ? "Modification du contrat" : title}</h2>
      {qualifying ? <>
        {terms.length > 0 && <ul className="divide-y divide-darkBlue/10 text-sm">
          {terms.map(([key, label]) => <li key={key} className="grid gap-1 py-2 midTablet:grid-cols-3">
            <span className="font-semibold">{label}</span>
            <span>Avant · {formatted(key, initial[key])}</span>
            <span>Après · {formatted(key, values[key])}</span>
          </li>)}
        </ul>}
        <fieldset className="grid gap-2">
          <legend className="mb-2 font-semibold">Quelle est la nature de cette modification ?</legend>
          {availableModes.map(([key, [label, help]]) => <label key={key} className="flex items-start gap-3 rounded-lg border border-darkBlue/15 p-3">
            <input type="radio" name="nature" value={key} checked={selectedMode === key} disabled={saving}
              onChange={() => { setMode(key); setError(""); }} className="mt-1 accent-blue" />
            <span className="grid text-sm"><strong>{label}</strong><span>{help}</span></span>
          </label>)}
        </fieldset>
        {selectedMode === "correction" && <p className="rounded-lg bg-lightGrey p-3 text-sm">La correction peut modifier les résultats des périodes antérieures concernées.</p>}
        {["amendment", "new"].includes(selectedMode) && <label className="grid gap-1 text-sm font-semibold">
          {selectedMode === "new" ? "Début du nouveau contrat" : "Date d’effet de l’avenant"}
          <input className={control} type="date" required value={date} onChange={(event) => setDate(event.target.value)} />
        </label>}
        {selectedMode === "amendment" && <>
          <label className="grid gap-1 text-sm font-semibold">Fin de l’avenant comprise, si temporaire
            <input className={control} type="date" min={date || undefined} value={until} onChange={(event) => setUntil(event.target.value)} />
          </label>
          <label className="grid gap-1 text-sm font-semibold">Libellé de l’avenant
            <input className={control} value={label} maxLength={120} required={!terms.length} onChange={(event) => setLabel(event.target.value)} />
          </label>
        </>}
        {selectedMode === "new" && <>
          <label className="grid gap-1 text-sm font-semibold">
            Fin du nouveau contrat comprise, si connue
            <input className={control} type="date" min={date || undefined} value={newEnd}
              onChange={(event) => setNewEnd(event.target.value)} />
          </label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={closePrevious} onChange={(event) => setClosePrevious(event.target.checked)} />
            Clore le contrat précédent la veille du nouveau s’il est encore en cours
          </label>
        </>}
      </> : <>
        <div className="grid gap-3 midTablet:grid-cols-2">
          {included.map(([key, label, type, options]) => <label key={key} className="grid gap-1 text-sm font-semibold">
            {label}
            {type === "select" ? <select className={control} value={values[key] ?? ""} onChange={(event) => setValues({ ...values, [key]: event.target.value || null })}>
              <option value="">Non renseigné</option>
              {values[key] && !options.includes(values[key]) && <option value={values[key]}>{values[key]}</option>}
              {options.map((option) => <option key={option} value={option}>{labels[option] || option}</option>)}
            </select> : <input className={control} type={type || "text"} value={values[key] ?? ""}
              maxLength={({ payrollCode: 64, post: 120, archiveNote: 300 })[key]} step={type === "number" ? "0.01" : undefined} min={type === "number" ? 0 : undefined}
              onChange={(event) => setValues({ ...values, [key]: event.target.value === "" ? null
                : type === "number" ? Number(event.target.value) : event.target.value })} />}
          </label>)}
          {amendment && <label className="grid gap-1 text-sm font-semibold">
            Fin de l’avenant comprise, si temporaire
            <input className={control} type="date" min={selected.date} value={until} onChange={(event) => setUntil(event.target.value)} />
          </label>}
          {amendment && <label className="grid gap-1 text-sm font-semibold">Libellé de l’avenant
            <input className={control} value={label} maxLength={120} onChange={(event) => setLabel(event.target.value)} />
          </label>}
        </div>
        {!selected && <button className="justify-self-start text-sm font-semibold text-blue underline" type="button" onClick={showQualification}>
          Enregistrer une autre période contractuelle
        </button>}
      </>}
      {error && <p role="alert" className="text-sm text-red">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button className={button} type="button" disabled={saving} onClick={() => qualifying ? setQualifying(false) : onClose()}>
          {qualifying ? "Retour" : "Annuler"}
        </button>
        {qualifying && <button className={button} type="button" disabled={saving} onClick={onClose}>Annuler</button>}
        <button type="submit" disabled={saving || (qualifying ? !selectedMode : !changed.length && !amendmentChanged)}
          className="min-h-10 rounded-lg bg-blue px-3 text-sm font-semibold text-white disabled:opacity-50">
          {qualifying ? "Confirmer et enregistrer" : "Enregistrer"}
        </button>
      </div>
    </form>
  </dialog>;
}
