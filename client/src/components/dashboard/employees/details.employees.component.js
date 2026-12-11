import Link from "next/link";
import { useRouter } from "next/router";
import { useContext, useEffect, useId, useState } from "react";
import axios from "axios";
import { BriefcaseBusiness, CalendarDays, Files, ShieldCheck, UserRound } from "lucide-react";
import { GlobalContext } from "@/contexts/global.context";
import CatalogHeaderDashboardComponent from "../_shared/catalog-header.dashboard.component";
import ModaleEmployeesComponent from "./modale.employees.component";
import DocumentsEmployeeComponent from "./documents.employees.component";
import AccessRightsEmployeesComponent from "./access-rights.employees.component";
import DataEmployeesComponent, { EmployeeEditButton } from "./data.employees.component";
import EmployeeContractDialog from "./employee-contract.employees.component";
import EmployeePin from "./employee-pin.employees.component";
import EmployeeAccountActivation from "./account-activation.employees.component";
import PersonnelReportInputDialog, { personnelReportInputsUrl } from "./personnel-report-input.employees.component";
import { formatReportValue } from "./personnel-report.utils.mjs";
import { parisPlanningDateKey } from "./planning-grid.utils.mjs";
import { applyRosterResponse, directoryPath, employeeDirectoryEntry, employeeProfile } from "./employee-directory.utils.mjs";
import { buildEmployeeDocumentsForm, documentLimit, documentSizeLimit } from "../_shared/employee-documents.utils.mjs";

const tabs = [
  { id: "personal", label: "Informations personnelles", Icon: UserRound },
  { id: "employment", label: "Emploi et contrat", Icon: BriefcaseBusiness },
  { id: "access", label: "Compte et accès", Icon: ShieldCheck },
  { id: "documents", label: "Documents", Icon: Files },
  { id: "activity", label: "Planning et absences", Icon: CalendarDays },
];
const action = "inline-flex min-h-10 items-center gap-2 rounded-lg border border-darkBlue/15 bg-white px-3 text-sm font-semibold hover:bg-lightGrey";

function EmployeePayroll({ restaurantId, employeeId, employeeName, employee, profile, onSave }) {
  const [dialog, setDialog] = useState(null);
  const [contractDialog, setContractDialog] = useState(null);
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  const [revision, setRevision] = useState(0);
  const [operation, setOperation] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    axios.get(`${process.env.NEXT_PUBLIC_API_URL}/restaurants/${restaurantId}/employees/reports/profile/${employeeId}`,
      { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setSummary(data);
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [restaurantId, employeeId, revision]);

  function open(kind, date) {
    setSaved(false);
    setDialog({ kind, date });
  }

  const { balances = [], remuneration = {}, history = [], regimes = {}, contractEdit, currentContract, leaveStatus, annualClosingAvailable } = summary || {};
  const rawStart = profile?.snapshot?.dateOnPost === undefined ? employee.dateOnPost : profile.snapshot.dateOnPost;
  const legacyStart = contractEdit ? contractEdit.legacy.start : rawStart ? parisPlanningDateKey(new Date(rawStart)) : null;
  const showExtra = /^extra$/i.test(profile?.employment?.contractType || "") || regimes.extra;
  const seasonal = contractEdit?.legacy.contractType === "CDD saisonnier" ||
    history.some(({ values }) => values.contractType === "CDD saisonnier");
  const partTime = (contractEdit?.current?.weeklyHours > 0 && contractEdit.current.weeklyHours < 35) ||
    (contractEdit?.current?.monthlyHours > 0 && contractEdit.current.monthlyHours < 151.67);
  const operations = [
    ["leave", "Reprendre les soldes de congés"],
    ...(regimes.hours || annualClosingAvailable ? [["hoursEntry", "Ajuster les heures ou les récupérations"]] : []),
    ["restEntry", "Reprendre ou ajuster un droit individuel"],
    ["holidayRight", "Qualifier ou régulariser un jour férié garanti"],
    ["restRule", seasonal ? "Reprendre l’ancienneté saisonnière ou régler les repos"
      : regimes.restRule ? "Modifier la règle de RTT ou de repos de nuit" : "Activer les RTT ou le repos de nuit"],
    ...(regimes.pastDayForfait && !regimes.dayForfait ? [["dayEntry", "Corriger une journée d’un ancien forfait"]] : []),
    ...(!showExtra || regimes.annual || regimes.dayForfait ? [
      ["annual", regimes.annual ? "Modifier le suivi annuel des heures" : "Activer l’annualisation"],
      ["dayForfait", regimes.dayForfait ? "Modifier le forfait en jours" : "Enregistrer un forfait en jours"],
    ] : []),
  ];
  const amounts = [["Taux horaire brut", remuneration.hourlyRate, "€/h"],
    ["Salaire mensuel brut", remuneration.grossSalary, "€"], ["Volume contractuel mensualisé", remuneration.monthlyHours, "h"]];
  const balanceValue = (value, unit) => value === null ? "Indisponible" :
    unit === "days" ? `${formatReportValue(value, "number")} j` : formatReportValue(value, unit);

  const contractHistory = <details className="px-4 pb-4 text-sm midTablet:px-5">
          <summary className="cursor-pointer font-semibold">Historique des contrats et avenants</summary>
          <ul className="mt-3 divide-y divide-darkBlue/10">
            {legacyStart && !history.some(({ kind, date }) => kind === "contractPeriod" && date === contractEdit?.legacy.start) &&
              <li className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{formatReportValue(String(legacyStart).slice(0, 10), "date")} · {profile?.employment?.contractType || "Contrat"} · Contrat enregistré dans la fiche</span>
                {contractEdit && <button type="button" className="text-blue underline" onClick={() => setContractDialog({ title: "Contrat enregistré dans la fiche",
                  selected: { kind: "legacy", date: contractEdit.legacy.start, values: contractEdit.legacy } })}>Modifier</button>}
              </li>}
            {history.map(({ kind, date, values }) => <li key={`${kind}:${date}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>{[formatReportValue(date, "date"), (values.end || values.until) && `au ${formatReportValue(values.end || values.until, "date")}`,
                kind === "amendment" ? values.label || "Avenant" : values.contractType,
                values.weeklyHours != null && `${formatReportValue(values.weeklyHours, "hours")}/sem.`,
                values.hourlyRate != null && `${formatReportValue(values.hourlyRate, "number")} €/h`,
                values.grossSalary != null && `${formatReportValue(values.grossSalary, "number")} €/mois`]
                .filter(Boolean).join(" · ")}</span>
              {contractEdit && <button type="button" className="text-blue underline" onClick={() => setContractDialog({
                title: kind === "amendment" ? "Avenant au contrat" : "Contrat", selected: { kind, date, values } })}
                aria-label={`Modifier ${kind === "amendment" ? "l’avenant" : "le contrat"} du ${formatReportValue(date, "date")}`}>Modifier</button>}
            </li>)}
          </ul>
          {summary && !history.length && !legacyStart && <p className="my-2 text-darkBlue/70">Aucun contrat daté ni avenant enregistré.</p>}
        </details>;
  const leaveExplanation = {
    unconfigured: "Calcul automatique des congés désactivé.",
    needsOpening: "Les droits acquis avant l’activation du compteur sont inconnus. Reprenez le solde de départ une seule fois.",
    missingContract: "La date de début du contrat est requise pour calculer le solde.",
    unknownDuration: "Le solde dépend d’une durée d’absence manquante.",
    outside: "Cette date est hors de la période couverte par le compteur.",
    recorded: "Solde repris de l’historique.",
    skello: "Solde repris de l’export Skello.",
  }[leaveStatus];
  return (
    <div className="grid gap-4">
      <DataEmployeesComponent section="employment" employee={employee} profile={profile}
        onEdit={() => setContractDialog({ title: "Emploi et contrat" })} editDisabled={!contractEdit}
        currentContract={contractEdit?.current || (currentContract ? {} : null)} history={contractHistory} />
      {error && <div role="alert" className="px-4 py-2 text-sm text-red">Les données RH de la fiche sont momentanément indisponibles.
        <button type="button" className="ml-2 underline" onClick={() => setRevision((value) => value + 1)}>Réessayer</button></div>}
      <section className="overflow-hidden rounded-xl border border-darkBlue/10 bg-white">
        <header className="flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-darkBlue/10 px-4 py-3 midTablet:px-5">
          <h2 className="text-lg font-semibold">Rémunération</h2>
          <EmployeeEditButton disabled={!contractEdit} onClick={() => setContractDialog({ title: "Rémunération" })} />
        </header>
        <dl className="grid gap-2 p-4 text-sm midTablet:grid-cols-3 midTablet:p-5">
          {amounts.map(([label, value, unit]) => <div key={label}><dt className="text-darkBlue/70">{label}</dt>
            <dd className="font-medium">{value == null ? "—" : `${formatReportValue(value, "number")} ${unit}`}</dd></div>)}
        </dl>
        {showExtra && <button type="button" className={`${action} justify-self-start`} onClick={() => open("extraEngagement")}>Gérer les vacations</button>}
      </section>
      <section className="grid gap-3 rounded-xl border border-darkBlue/10 bg-white p-4 midTablet:p-5">
        <h2 className="text-lg font-semibold">Compteurs et droits</h2>
        <dl className="grid gap-2 text-sm midTablet:grid-cols-3">
          {balances.map(({ key, label, value, unit }) => <div key={key}>
            <dt className="text-darkBlue/70">{label}</dt>
            <dd className="font-medium">{balanceValue(value, unit)}</dd>
          </div>)}
        </dl>
        {leaveExplanation && <p className="text-sm text-darkBlue/70">{leaveExplanation} {leaveStatus === "needsOpening" && <button type="button" className="font-semibold text-blue underline" onClick={() => open("leave")}>Renseigner le solde initial</button>}</p>}
        {regimes.dayForfait && <button type="button" className={`${action} justify-self-start`} onClick={() => open("dayEntry")}>Déclarer une journée ou demi-journée</button>}
        <details className="text-sm">
          <summary className="cursor-pointer font-semibold">Gérer les compteurs et régimes</summary>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="grid gap-1">
              Opération
              <select className="min-h-10 rounded-lg border border-darkBlue/20 bg-white px-2" value={operation}
                onChange={(event) => setOperation(event.target.value)}>
                <option value="">Choisir une opération</option>
                {operations.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <button type="button" className={`${action} disabled:opacity-50`} disabled={!operation}
              onClick={() => open(operation, ({ annual: regimes.annual, dayForfait: regimes.dayForfait, restRule: regimes.restRule })[operation])}>Ouvrir</button>
          </div>
        </details>
        {saved && <p role="status" className="text-sm text-[#146144]">Données enregistrées.</p>}
      </section>
      {dialog && <PersonnelReportInputDialog kind={dialog.kind} initialDate={dialog.date}
        baseUrl={personnelReportInputsUrl(restaurantId, employeeId)} employeeName={employeeName} onClose={() => setDialog(null)}
        seasonal={seasonal} annual={annualClosingAvailable} partTime={partTime}
        onSaved={() => { setDialog(null); setSaved(true); setRevision((value) => value + 1); }} />}
      {contractDialog && <EmployeeContractDialog edit={contractEdit} {...contractDialog}
        onClose={() => setContractDialog(null)}
        onAdministrativeSave={async (changes) => {
          await onSave(changes);
          setSaved(true);
          setRevision((value) => value + 1);
        }}
        onSave={async (payload) => {
          await axios.post(`${process.env.NEXT_PUBLIC_API_URL}/restaurants/${restaurantId}/employees/reports/profile/${employeeId}/contract-change`, payload);
          setSaved(true);
          setRevision((value) => value + 1);
        }} />}
    </div>
  );
}

function EmployeeDocuments({ baseUrl, employeeName }) {
  const [docs, setDocs] = useState([]);
  const [stored, setStored] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [toDelete, setToDelete] = useState(null);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setLoadError("");
    axios.get(`${baseUrl}/documents`, { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setStored(data.documents || []); })
      .catch(() => {
        if (!controller.signal.aborted) {
          setStored(null);
          setLoadError("Impossible de charger les documents.");
        }
      });
    return () => controller.abort();
  }, [baseUrl, attempt]);

  function selectDocuments(event, category) {
    const files = Array.from(event.target.files);
    event.target.value = "";
    if (!files.length) return;
    if (files.length + docs.length > documentLimit || files.some((file) => !file.size || file.size > documentSizeLimit)) {
      setUploadError("Choisissez au maximum 10 fichiers non vides, de 10 Mo chacun.");
      return;
    }
    setUploadError("");
    setDocs((current) => [...current, ...files.map((file) => ({
      file, title: file.name.replace(/\.[^.]+$/, "").slice(0, 30), category: category || "uncategorized", visibility: "internal",
    }))]);
  }

  async function uploadDocuments() {
    if (uploading || !docs.length) return;
    setUploading(true);
    setUploadError("");
    setNotice("");
    try {
      const { data } = await axios.post(`${baseUrl}/documents`, buildEmployeeDocumentsForm(docs));
      setStored(data.documents || []);
      setDocs([]);
      return true;
    } catch (failure) {
      setUploadError(failure.response?.data?.message || "Impossible d’ajouter les documents. Réessayez.");
      return false;
    } finally {
      setUploading(false);
    }
  }

  async function editDocument(id, metadata) {
    try {
      const { data } = await axios.patch(`${baseUrl}/documents/${encodeURIComponent(id)}`, metadata);
      setStored(data.documents || []);
      setNotice("");
    } catch (failure) {
      if (failure.response?.status === 409) setAttempt((value) => value + 1);
      throw failure;
    }
  }

  async function deleteDocument() {
    if (!toDelete) return;
    setDeleting(true);
    setError("");
    try {
      const { data } = await axios.delete(`${baseUrl}/documents/${encodeURIComponent(toDelete.public_id)}`);
      setStored(data.documents || []);
      setToDelete(null);
      setNotice("Document supprimé du dossier.");
    } catch (failure) {
      setError(failure.response?.data?.message || "Impossible de retirer le document.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="grid gap-3">
      {notice && <p role="status" className="rounded-lg bg-white p-3 text-sm text-[#146144]">{notice}</p>}
      <DocumentsEmployeeComponent
        docs={docs}
        baseUrl={baseUrl}
        employeeName={employeeName}
        currentDocuments={stored || []}
        loading={stored === null && !loadError}
        error={loadError}
        uploadError={uploadError}
        onCancelUploads={() => { setDocs([]); setUploadError(""); }}
        onRetry={() => setAttempt((value) => value + 1)}
        isUploadingDocs={uploading}
        onDocsChange={selectDocuments}
        onSaveDocs={uploadDocuments}
        onEditDoc={editDocument}
        confirmDeleteDoc={(document) => { setNotice(""); setError(""); setToDelete(document); }}
        removeSelectedDoc={(index) => setDocs((current) => current.filter((_, item) => item !== index))}
        onDocMetadataChange={(index, changes) => setDocs((current) => current.map((doc, item) => item === index ? { ...doc, ...changes } : doc))}
        canShare
      />
      {toDelete && (
        <ModaleEmployeesComponent
          docToDelete={toDelete}
          setDocToDelete={setToDelete}
          onDeleteDoc={deleteDocument}
          isDeletingDocId={deleting ? toDelete.public_id : null}
          deleteError={error}
        />
      )}
    </div>
  );
}

function EmployeeActivity({ employeeId, restaurantId, leaveRequests }) {
  const pending = (leaveRequests || []).filter((request) => request.status === "pending").length;
  const query = { employeeId, restaurantId };
  return (
    <section className="grid gap-4 overflow-hidden rounded-xl border border-darkBlue/10 bg-white p-4 midTablet:p-5">
      <header className="-mx-4 -mt-4 flex min-h-16 items-center border-b border-darkBlue/10 px-4 py-3 midTablet:-mx-5 midTablet:-mt-5 midTablet:px-5">
        <h2 className="flex min-h-10 items-center text-lg font-semibold">Planning et absences</h2>
      </header>
      <div className="grid gap-3">
        <p className="text-sm text-darkBlue/70">{pending ? `${pending} demande${pending > 1 ? "s" : ""} de congé en attente.` : "Aucune demande de congé en attente."}</p>
        <div className="flex flex-wrap gap-2">
          <Link href={{ pathname: `${directoryPath}/planning`, query }} className={action}>Voir son planning</Link>
          <Link href={{ pathname: `${directoryPath}/planning/days-off`, query }} className={action}>Voir ses demandes de congé</Link>
          <Link href={{ pathname: `${directoryPath}/time-clock`, query: { employeeId } }} className={action}>Voir le pointage</Link>
        </div>
      </div>
    </section>
  );
}

export default function DetailsEmployeesComponent({ employeeId }) {
  const { restaurantContext } = useContext(GlobalContext);
  const { restaurantData: restaurant, setRestaurantData } = restaurantContext;
  const restaurantId = restaurant._id;
  const router = useRouter();
  const tabsId = useId();
  const employee = [...(restaurant.employees || []), ...(restaurant.accountants || [])].find((item) => String(item._id) === String(employeeId));
  const baseUrl = `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${restaurantId}/employees/${employeeId}`;
  const visibleTabs = employee?.accountType === "accountant" ? tabs.slice(0, 1) : tabs;
  const selected = visibleTabs.find(({ id }) => id === router.query.tab)?.id || "personal";


  const returnToDirectory = () => router.push(directoryPath);

  if (!employee) return (
    <CatalogHeaderDashboardComponent
      title="Fiche indisponible dans ce restaurant"
      onBack={returnToDirectory}
      backLabel="Retour à la liste des salariés"
    />
  );

  const entry = employeeDirectoryEntry(employee, restaurantId);
  const profile = employeeProfile(employee, restaurantId);
  const workforce = entry.accountType === "employee";
  const viewer = restaurantContext.userConnected;

  async function save(changes) {
    const { data } = await axios.patch(baseUrl, changes);
    setRestaurantData((previous) => applyRosterResponse(previous, restaurantId, data.restaurant));
  }

  function selectTab(id) {
    const query = { employeeId, ...(id !== "personal" && { tab: id }) };
    router.replace({ pathname: router.pathname, query }, undefined, { shallow: true, scroll: false });
  }

  function handleTabKey(event, index) {
    const last = visibleTabs.length - 1;
    const positions = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index === 0 ? last : index - 1, Home: 0, End: last };
    if (!Object.hasOwn(positions, event.key)) return;
    event.preventDefault();
    const { id } = visibleTabs[positions[event.key]];
    selectTab(id);
    document.getElementById(`${tabsId}-tab-${id}`)?.focus();
  }

  function panel(id) {
    return { id: `${tabsId}-panel-${id}`, role: "tabpanel", "aria-labelledby": `${tabsId}-tab-${id}`, hidden: selected !== id };
  }

  return (
    <section className="grid min-w-0 gap-4">
      <header>
        <CatalogHeaderDashboardComponent
          title={<span className="[overflow-wrap:anywhere]">{entry.name}</span>}
          subtitle={workforce ? entry.post || "Salarié" : "Comptable"}
          onBack={returnToDirectory}
          backLabel="Retour à la liste des salariés"
        />
      </header>

      <div role="tablist" aria-label="Fiche salarié" className="flex flex-wrap gap-x-2 border-b border-darkBlue/10">
        {visibleTabs.map(({ id, label, Icon }, index) => (
          <button key={id} type="button" role="tab" id={`${tabsId}-tab-${id}`} aria-selected={selected === id}
            aria-controls={`${tabsId}-panel-${id}`} tabIndex={selected === id ? 0 : -1}
            onClick={() => selectTab(id)} onKeyDown={(event) => handleTabKey(event, index)}
            className={`-mb-px inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-t border-b-2 px-2 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue midTablet:gap-2 midTablet:px-3 midTablet:text-sm ${selected === id ? "border-blue bg-blue/5 text-blue" : "border-transparent text-darkBlue/70 hover:bg-white"}`}>
            <Icon size={16} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>

      <div {...panel("personal")}><DataEmployeesComponent section="personal" employee={employee} profile={profile} onSave={save} /></div>
      {workforce && <>
        <div {...panel("employment")}><div className="grid gap-4">
          {selected === "employment" && <EmployeePayroll key={baseUrl} restaurantId={restaurantId} employeeId={employeeId}
            employeeName={entry.name} employee={employee} profile={profile} onSave={save} />}
        </div></div>
        <div {...panel("access")}>
          <div className="grid gap-4">
            {selected === "access" && <EmployeeAccountActivation key={`${entry.id}:${entry.email}`}
              entry={entry} endpoint={`${baseUrl}/account-activation`} canActivate={viewer?.role === "owner"}
              onEditPersonal={() => selectTab("personal")} onDelivery={(delivery) => {
                setRestaurantData((previous) => String(previous?._id) === String(restaurantId) ? {
                  ...previous, employees: previous.employees.map((member) =>
                    String(member._id) === entry.id && member.email === entry.email
                      ? { ...member, loginStatus: { active: true, hasPassword: true, delivery } }
                      : member),
                } : previous);
              }} />}
            <AccessRightsEmployeesComponent options={profile?.options} onSave={save} hasEmail={Boolean(entry.email)} />
            {selected === "access" && (viewer?.role === "owner" || viewer?.role === "employee") && (
              <EmployeePin key={`${viewer.id}:${viewer.role}:${viewer.superAdminSessionId || ""}`}
                restaurantId={restaurantId} employeeId={employeeId}
                canReveal={viewer.role === "owner"} />
            )}
          </div>
        </div>
        <div {...panel("documents")}>{selected === "documents" && <EmployeeDocuments key={baseUrl} baseUrl={baseUrl} employeeName={entry.name} />}</div>
        <div {...panel("activity")}>
          <EmployeeActivity employeeId={employeeId} restaurantId={restaurantId} leaveRequests={employee.leaveRequests ?? profile?.leaveRequests} />
        </div>
      </>}
    </section>
  );
}
