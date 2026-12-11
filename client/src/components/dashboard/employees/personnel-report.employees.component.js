import useDialogBackdrop from "../_shared/use-dialog-backdrop";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import axios from "axios";
import { BriefcaseBusiness, CalendarDays, CalendarOff, ChevronDown, ChevronLeft, ChevronRight, Clock3, Download, FileSpreadsheet, Pencil, Search, TrendingUp, Wallet, X } from "lucide-react";
import CatalogHeaderDashboardComponent from "../_shared/catalog-header.dashboard.component";
import { directoryPath } from "./employee-directory.utils.mjs";
import { reportColumnPresentation, reportGroupLabels, formatReportValue, formatReportWeek, formatReportWeekSlice, isReportPeriod, moveReportPeriod, reportMonth, reportPeriodLabel, visibleReportColumns, weeklyReportPresentation } from "./personnel-report.utils.mjs";
import PersonnelReportInputDialog, { personnelReportInputsUrl } from "./personnel-report-input.employees.component";
import { TIME_CLOCK_REFRESH_EVENT, TIME_CLOCK_STORAGE_KEY } from "../time-clock/time-clock.utils";

const control = "inline-flex min-h-10 min-w-0 items-center gap-2 rounded-lg border border-darkBlue/15 bg-white px-3 text-sm text-darkBlue";
const button = `${control} justify-center font-semibold hover:bg-lightGrey disabled:opacity-50`;
const identityCell = "sticky left-0 border-r border-[#dbe5f4] px-3 text-left";
const metricCell = "min-w-[7.25rem] border-r border-[#e5ebf6] px-3 text-right tabular-nums";
const initialGroups = { time: true, absence: true };
const groupStyle = {
  contract: { Icon: BriefcaseBusiness, header: "border-[#44886c] bg-[#e2f2ea] text-[#205f4a]", subheader: "bg-[#f1f8f4]" },
  salary: { Icon: Wallet, header: "border-[#8f69bb] bg-[#efe8fa] text-[#60418b]", subheader: "bg-[#f7f3fc]" },
  time: { Icon: Clock3, header: "border-[#4b74cd] bg-[#e3edff] text-[#244b95]", subheader: "bg-[#f0f5ff]" },
  premium: { Icon: TrendingUp, header: "border-[#cb8a40] bg-[#fff0d9] text-[#815120]", subheader: "bg-[#fff7ea]" },
  absence: { Icon: CalendarOff, header: "border-[#bc6983] bg-[#f9e6ee] text-[#873751]", subheader: "bg-[#fff3f7]" },
  compensation: { Icon: Wallet, header: "border-[#398c93] bg-[#e1f2f4] text-[#27656d]", subheader: "bg-[#f0f9fa]" },
  leave: { Icon: CalendarDays, header: "border-[#658c59] bg-[#e8f2e6] text-[#3f6634]", subheader: "bg-[#f4f8f2]" },
  annual: { Icon: TrendingUp, header: "border-[#4b74cd] bg-[#e3edff] text-[#244b95]", subheader: "bg-[#f0f5ff]" },
  skello: { Icon: FileSpreadsheet, header: "border-[#398c93] bg-[#e1f2f4] text-[#27656d]", subheader: "bg-[#f0f9fa]" },
};
const leaveStatusLabels = {
  needsOpening: "Solde d’ouverture requis",
  missingContract: "Date de début du contrat à renseigner",
  unknownDuration: "Durée de l’absence à préciser",
};

function ReportDialog({ title, description, onClose, children }) {
  const ref = useRef(null);
  const backdrop = useDialogBackdrop(onClose);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog ref={ref} aria-label={title}
      {...backdrop}
      className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-2xl rounded-2xl bg-white p-0 text-darkBlue shadow-xl backdrop:bg-darkBlue/45">
      <header className="sticky top-0 flex items-start justify-between gap-3 border-b border-darkBlue/10 bg-[#f3f7ff] p-4 midTablet:p-5">
        <div>
          <h2 className="text-lg font-semibold">{title}</h2>
          {description && <p className="mt-1 text-sm text-darkBlue/70">{description}</p>}
        </div>
        <button type="button" aria-label="Fermer" onClick={onClose} className={`${button} shrink-0 px-2`}><X size={17} /></button>
      </header>
      <div className="p-4 midTablet:p-5">{children}</div>
    </dialog>
  );
}

function WeekClassification({ hours, presentation }) {
  const { breakdown, paidAbsences, contractWeek } = hours;
  const rows = [["Volume contractuel de la semaine", contractWeek]];
  if (breakdown) {
    rows.push(["Heures de travail comptées pour les tranches", breakdown.worked],
      ["Absences comptées pour les tranches", breakdown.credited]);
    if (!breakdown.credited && !breakdown.needsReview) {
      rows.push(["Travail inclus dans le volume contractuel", Math.min(breakdown.worked, breakdown.target)]);
    }
    const labels = { extra: "Heures supplémentaires au-delà du contrat", structural: "Heures supplémentaires prévues au contrat", complement: "Heures complémentaires" };
    for (const [key, duration] of Object.entries(breakdown.bands)) {
      const [, category, rate] = /^(extra|structural|complement)(\d+)$/.exec(key);
      rows.push([`${labels[category]} · ${rate} %`, duration]);
    }
  }
  if (paidAbsences && !paidAbsences.incomplete) rows.push(["Absences indemnisées par l’employeur", paidAbsences.employer],
    ["Absences indemnisées par un tiers", paidAbsences.thirdParty]);
  return <section className="mb-4">
    <h3 className="mb-2 font-semibold">Répartition hebdomadaire</h3>
    <dl className="divide-y divide-darkBlue/10">{rows.map(([label, minutes]) => <div key={label} className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
      <dt>{label}</dt><dd className="shrink-0 font-semibold tabular-nums">{formatReportValue(minutes, "minutes")}</dd></div>)}</dl>
    {(!breakdown || breakdown.needsReview) && <p className="mt-1 text-sm">
      {presentation.reason || (presentation.bandsSource ? "Valeurs des tranches indisponibles pour cette semaine." : "Aucune règle de majoration appliquée cette semaine.")}
    </p>}
    {paidAbsences?.incomplete && <p className="mt-1 text-sm">Vérifiez le payeur et la durée des absences prises en compte.</p>}
  </section>;
}

function ReportHoursDetails({ detail, columns, onClose }) {
  const { employee, hours, week, status } = detail;
  const presentation = weeklyReportPresentation(hours, status);
  return (
    <ReportDialog title={week ? `Détail des heures · ${week.label}` : "Détail des heures de la période"}
      description={`${employee.firstname} ${employee.lastname}${week ? ` · ${formatReportWeek(week)}` : ""}`} onClose={onClose}>
      {week && <>
        <dl className="mb-3 grid gap-2 min-[450px]:grid-cols-2">
          <div className="rounded-lg bg-[#f6f8fc] p-3">
            <dt className="text-sm font-semibold">Heures retenues dans la période</dt>
            <dd className="mt-1 font-semibold tabular-nums">{formatWeekWork(hours)}</dd>
            <dd className="mt-1 text-xs text-darkBlue/75">
              {formatReportWeekSlice(week.periodFrom, week.periodTo)}
            </dd>
          </div>
          <div className="rounded-lg bg-[#eaf1ff] p-3">
            <dt className="text-sm font-semibold">Heures retenues sur la semaine entière</dt>
            <dd className="mt-1 font-semibold tabular-nums">{formatReportValue(hours.workedWeek, "minutes")}</dd>
            <dd className="mt-1 text-xs text-darkBlue/75">{formatReportWeekSlice(week.from, week.to)}</dd>
          </div>
        </dl>
        {hours.workInPeriodIncomplete && <p className="mb-3 text-sm text-darkBlue/80">Certains services de la période restent à vérifier.</p>}
        {presentation.usedForBands != null && <p className="mb-3 text-sm text-darkBlue/80">
          Total utilisé pour les tranches {formatReportValue(presentation.usedForBands, "minutes")} · {presentation.bandsSource}
          {hours.breakdown?.credited > 0 && " et absences comptées pour les tranches"}
        </p>}
        <WeekClassification hours={hours} presentation={presentation} />
      </>}
      <dl className="grid grid-cols-1 gap-2 mobile:grid-cols-2">
        {columns.map((definition) => {
          const { key, label, type } = reportColumnPresentation(definition);
          return (
          <div key={key} className={`rounded-lg px-3 py-2 ${["planned", "paid", "worked"].includes(key) ? "bg-[#eaf1ff]" : "bg-[#f6f8fc]"}`}>
            <dt className="text-xs font-semibold text-darkBlue/70">{label}</dt>
            <dd className="mt-1 font-semibold tabular-nums">{formatReportValue(hours[key], type)}</dd>
          </div>
        ); })}
      </dl>
      {week && <p className="mt-3 text-xs text-darkBlue/65">Les valeurs ci-dessus couvrent les jours sélectionnés. Les totaux ci-dessous couvrent le lundi au dimanche.</p>}
      {hours.plannedWeek != null && <p className="mt-2 text-sm text-darkBlue/75">
        Total planifié du lundi au dimanche {formatReportValue(hours.plannedWeek, "minutes")}
      </p>}
      {hours.plannedWeekCredit > 0 && <p className="mt-2 text-sm text-darkBlue/75">
        Absences prises en compte sur la semaine {formatReportValue(hours.plannedWeekCredit, "minutes")}
      </p>}
      {presentation.different && <p className="mt-2 text-sm text-darkBlue/75">
        Total de suivi de la semaine {formatReportValue(hours.retainedWeek, "minutes")} · {presentation.trackingSource} et absences prises en compte
      </p>}
      {hours.plannedWeekSurplus > 0 && <p className="mt-2 text-sm text-darkBlue/75">
        Dépassement du contrat sur la semaine selon le planning {formatReportValue(hours.plannedWeekSurplus, "minutes")}
      </p>}
      {hours.historicalWeek > 0 && <p className="mt-2 text-sm text-darkBlue/75">
        Services historiques retenus sur la semaine {formatReportValue(hours.historicalWeek, "minutes")}
        {hours.historicalOverlap && " · La source Skello cumule des services qui se chevauchent."}
      </p>}
      {hours.timedSicknessWeek > 0 && <p className="mt-2 text-sm text-darkBlue/75">
        Arrêts maladie à horaires {formatReportValue(hours.timedSicknessWeek, "minutes")}
      </p>}
      {hours.exceptional != null && <p className="mt-2 text-sm text-darkBlue/75">
        Heures supplémentaires ou complémentaires de la période {formatReportValue(hours.exceptional, "minutes")}
      </p>}
      {hours.counterVariation != null && <p className="mt-2 text-sm text-darkBlue/75">
        Variation du compteur sur la semaine {formatReportValue(hours.counterVariation, "minutes")}
      </p>}
      {hours.requiresCorrection && <p className="mt-2 text-sm font-semibold text-[#815120]">Heures rémunérées à compléter dans la Pointeuse.</p>}
      {hours.provisional && <p className="mt-2 text-xs font-semibold text-[#815120]">Un pointage est encore en cours.</p>}
    </ReportDialog>
  );
}

function formatWeekWork(hours) {
  if (hours?.workedInPeriod == null || (hours.workInPeriodIncomplete && hours.workedInPeriod === 0)) return "—";
  const value = formatReportValue(hours.workedInPeriod / 60, "hours");
  return hours.workInPeriodIncomplete ? `${value} disponibles` : value;
}

function WeekCell({ column, hours, status, employee, onOpen }) {
  const value = formatWeekWork(hours);
  return (
    <button type="button" aria-label={`Détail ${column.label} pour ${employee.firstname} ${employee.lastname}`}
      title="Voir les heures dans la période, le total de la semaine et les majorations"
      onClick={() => onOpen({ employee, hours: hours || {}, status, week: column.week })}
      className="ml-auto grid w-full justify-items-end rounded-md px-2 py-1 text-[#244b95] hover:bg-[#dbe9ff] focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue">
      <span className={`font-semibold ${value === "—" ? "text-darkBlue/60" : "text-darkBlue"}`}>{value}</span>
      {status?.partialPeriod && <>
        <span className="whitespace-nowrap text-xs">{formatReportWeekSlice(column.week.periodFrom, column.week.periodTo)}</span>
        <span className="text-xs text-darkBlue/65">Semaine partielle</span>
      </>}
      {hours?.workInPeriodIncomplete && <span className="text-xs text-darkBlue/70">Services à vérifier</span>}
    </button>
  );
}

function ReportTable({ report, open, toggle, onEdit, owner }) {
  const groups = report.groups.map((group) => ({ ...group, label: reportGroupLabels[group.id] || group.label,
    visible: visibleReportColumns(group, open[group.id]).map((column) => reportColumnPresentation(column, group.id)),
    style: groupStyle[group.id] || groupStyle.time }));
  const [hoursDetail, setHoursDetail] = useState(null);
  return (
    <>
      <div className="max-h-[68vh] max-w-full overflow-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue"
      tabIndex={0} role="region" aria-label="Tableau du rapport RH, défilement horizontal">
      <table className="w-full min-w-max border-separate border-spacing-0 text-sm">
        <caption className="sr-only">Indicateurs RH par salarié</caption>
        <thead>
          <tr className="font-semibold">
            <th rowSpan={2} scope="col" className={`${identityCell} top-0 z-30 min-w-[9rem] border-b border-b-[#dbe5f4] bg-white font-semibold text-[#244b95] midTablet:min-w-[12rem]`}>Salarié</th>
            {groups.map((group) => {
              const { Icon, header } = group.style;
              return (
                <th key={group.id} colSpan={group.visible.length} scope="colgroup"
                  className={`sticky top-0 z-20 h-12 border-t-2 border-r text-left ${header}`}>
                  <button type="button" aria-expanded={Boolean(open[group.id])} onClick={() => toggle(group.id)}
                    className="flex h-[46px] w-full items-center gap-2 whitespace-nowrap px-3 text-left text-xs font-bold hover:bg-white/45 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue">
                    <Icon size={15} aria-hidden="true" />{group.label}
                    <ChevronDown size={15} aria-hidden="true" className={`ml-auto ${open[group.id] ? "rotate-180" : ""}`} />
                  </button>
                </th>
              );
            })}
          </tr>
          <tr>
            {groups.flatMap((group) => group.visible.map((column) => (
              <th key={`${group.id}:${column.key}`} scope="col" title={column.hint || (column.unavailable ? "Indicateur non disponible dans Gusto" : undefined)}
                className={`${metricCell} sticky top-12 z-10 max-w-[10rem] border-b border-[#dbe5f4] py-2 text-xs font-semibold text-darkBlue/80 ${group.style.subheader}`}>
                {column.label}{column.unavailable && <sup className="ml-0.5" aria-hidden="true">*</sup>}
                {column.week && <span className="mt-0.5 block whitespace-nowrap text-[10px] font-normal text-darkBlue/65">{formatReportWeek(column.week)}</span>}
                {column.weekLabel && <span className="mt-0.5 block text-[10px] font-normal text-darkBlue/70">{column.weekLabel}</span>}
              </th>
            )))}
          </tr>
        </thead>
        <tbody>
          {report.rows.map(({ employee, values, weeklyHours, weekStatus, former, provisional, mealDays = [], leaveStatus, notes = [], contractRates = [] }, index) => (
            <tr key={employee.id} className="group odd:bg-white even:bg-[#f6f9fe] hover:bg-[#edf4ff]">
              <th scope="row" className={`${identityCell} z-[5] max-w-[13rem] border-b border-[#e5ebf6] py-2.5 font-semibold group-hover:bg-[#edf4ff] ${index % 2 ? "bg-[#f6f9fe]" : "bg-white"}`}>
                <div className="flex items-center gap-2">
                  <span className="hidden size-8 shrink-0 place-items-center rounded-full bg-[#e6edff] text-xs text-[#244b95] midTablet:grid" aria-hidden="true">
                    {`${employee.firstname?.[0] || ""}${employee.lastname?.[0] || ""}`.toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    {former ? <span className="block break-words">{employee.firstname} {employee.lastname}</span> :
                      <Link href={`${directoryPath}/${employee.id}`} className="block break-words hover:text-blue hover:underline">
                        {employee.firstname} {employee.lastname}
                      </Link>}
                    {(former || provisional || employee.post || values.weeklyHours != null) && (
                      <span className="mt-0.5 flex flex-wrap items-center gap-1 text-xs font-normal text-darkBlue/65">
                        {[former ? "Ancien salarié" : employee.post, provisional ? "Pointage en cours" : null].filter(Boolean).join(" · ")}
                        {values.weeklyHours != null && <span className="rounded bg-[#e8effb] px-1.5 text-[10px] font-semibold text-[#244b95]">{formatReportValue(values.weeklyHours, "hours")}</span>}
                      </span>
                    )}
                    {contractRates.length > 0 && <details className="mt-1 text-xs font-normal">
                      <summary className="cursor-pointer font-medium text-blue">Conditions par période</summary>
                      <ul className="grid gap-1 pt-1">{contractRates.map(({ from, to, hourlyRate, weeklyHours, contractType }) =>
                        <li key={from}>{[formatReportValue(from, "date"), formatReportValue(to, "date"),
                          contractType, weeklyHours != null && `${formatReportValue(weeklyHours, "hours")}/sem.`,
                          hourlyRate != null && `${formatReportValue(hourlyRate, "number")} €/h`].filter(Boolean).join(" · ")}</li>)}</ul>
                    </details>}
                    {[false, true].map((informational) => {
                      const items = notes.filter(({ level }) => (level === "info") === informational);
                      const label = informational ? "Information" : "À vérifier";
                      return items.length > 0 && <details key={label} className="mt-1 text-xs font-normal">
                        <summary className="cursor-pointer font-medium text-blue">{label}</summary>
                        <ul className="grid gap-1 pt-1">{items.map(({ section, date, sessionId, message }) => {
                          const link = informational ? null
                            : section === "clock" ? { pathname: `${directoryPath}/time-clock`,
                              query: { from: report.from, to: report.to, employeeId: employee.id, date, sessionId } }
                              : section === "contract" ? former ? null : `${directoryPath}/${employee.id}`
                                : owner && section !== "meals" ? { pathname: `${directoryPath}/settings`, query: { section: section === "rules" ? "report" : section } } : null;
                          return <li key={message}>{link ? <Link className="text-blue underline" href={link}>{message}</Link> : message}</li>;
                        })}</ul>
                      </details>;
                    })}
                  </div>
                  {["planned", "gross", "paid"].some((key) => values[key] != null) && (
                    <button type="button" aria-label={`Voir les heures de ${employee.firstname} ${employee.lastname} sur la période`}
                      title="Détail des heures de la période" className="grid size-7 shrink-0 place-items-center rounded-md text-[#244b95] hover:bg-[#dbe9ff]"
                      onClick={() => setHoursDetail({ employee, hours: { ...values, provisional } })}><Clock3 size={14} /></button>
                  )}
                </div>
              </th>
              {groups.flatMap((group) => group.visible.map((column) => {
                const value = formatReportValue(values[column.key], column.decimal ? "decimalHours" : column.type);
                const editable = !former && column.edit && (column.edit !== "meals" || mealDays.some((day) =>
                  day.mode === "combined" && day.date <= report.today));
                return <td key={`${group.id}:${column.key}`}
                  className={`${metricCell} border-b border-[#e5ebf6] py-2 ${column.week ? "bg-[#edf4ff]/55 px-1" : ""} ${values[column.key] == null ? "text-darkBlue/40" : ""}`}>
                  {column.week
                    ? <WeekCell column={column} employee={employee} hours={weeklyHours?.[column.key]} status={weekStatus?.[column.key]} onOpen={setHoursDetail} />
                    : column.key === "leaveAvailable" && leaveStatusLabels[leaveStatus] && !former
                      ? <Link href={{ pathname: `${directoryPath}/${employee.id}`, query: { tab: "employment" } }}
                        className="text-xs font-medium text-blue hover:underline">{leaveStatusLabels[leaveStatus]}</Link>
                      : column.key === "premiums" && values.overtimeNeedsReview
                        ? <span className="text-xs font-medium text-[#815120]" title="Le contrat à temps partiel atteint le seuil du temps plein. Vérifiez la semaine avec votre comptable.">Seuil du temps plein atteint</span>
                      : editable ? <button type="button" className="inline-flex min-h-7 items-center gap-2 rounded px-1.5 hover:bg-[#dbe9ff]"
                      aria-label={`Modifier ${column.label} pour ${employee.firstname} ${employee.lastname}`}
                      onClick={() => onEdit({ kind: column.edit, employee, mealDays, today: report.today })}>
                      {value}<Pencil size={12} className="text-darkBlue/65" aria-hidden="true" />
                    </button> : value}
                </td>;
              }))}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      {hoursDetail && <ReportHoursDetails detail={hoursDetail} columns={report.hoursColumns} onClose={() => setHoursDetail(null)} />}
    </>
  );
}

function PeriodFields({ from, to, onChange }) {
  const [error, setError] = useState("");
  function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const start = fields.get("from");
    const end = fields.get("to");
    if (!isReportPeriod(start, end)) {
      setError("Choisissez une période valide de 92 jours maximum.");
      return;
    }
    setError("");
    onChange({ from: start, to: end });
  }
  return (
    <form onSubmit={submit} className="flex min-w-0 flex-wrap items-center gap-2">
      <label className="flex min-w-0 items-center gap-2 text-xs font-semibold">Du
        <input type="date" name="from" required defaultValue={from} className={control} />
      </label>
      <label className="flex min-w-0 items-center gap-2 text-xs font-semibold">Au
        <input type="date" name="to" required defaultValue={to} className={control} />
      </label>
      <button type="submit" className={button}>Afficher</button>
      {error && <span role="alert" className="w-full text-xs text-red">{error}</span>}
    </form>
  );
}

export default function PersonnelReport({ restaurantId, owner = false }) {
  const router = useRouter();
  const { from: routeFrom, to: routeTo } = router.query;
  const { from, to } = isReportPeriod(routeFrom, routeTo) ? { from: routeFrom, to: routeTo } : reportMonth();
  const [search, setSearch] = useState("");
  const [querySearch, setQuerySearch] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [post, setPost] = useState("");
  const [openGroups, setOpenGroups] = useState(initialGroups);
  const [request, setRequest] = useState(null);
  const [retry, setRetry] = useState(0);
  const [edit, setEdit] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const exportRequest = useRef(null);
  const endpoint = `${process.env.NEXT_PUBLIC_API_URL}/restaurants/${restaurantId}/employees/reports`;
  const requestKey = JSON.stringify([from, to, querySearch, employeeId, post, retry]);
  const current = request?.key === requestKey ? request : null;
  const report = current?.report;
  const options = request?.options || [];
  const posts = [...new Set(options.map((item) => item.post).filter(Boolean))].sort((a, b) => a.localeCompare(b, "fr"));

  useEffect(() => {
    const timer = setTimeout(() => setQuerySearch(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => () => exportRequest.current?.abort(), []);

  useEffect(() => {
    function refreshAfterClockChange(event) {
      if (event.type !== "storage" || event.key === TIME_CLOCK_STORAGE_KEY) setRetry((value) => value + 1);
    }
    window.addEventListener(TIME_CLOCK_REFRESH_EVENT, refreshAfterClockChange);
    window.addEventListener("storage", refreshAfterClockChange);
    return () => {
      window.removeEventListener(TIME_CLOCK_REFRESH_EVENT, refreshAfterClockChange);
      window.removeEventListener("storage", refreshAfterClockChange);
    };
  }, []);

  useEffect(() => {
    if (!router.isReady) return undefined;
    const controller = new AbortController();
    setExportError("");
    axios.get(endpoint, { params: { from, to, search: querySearch, employeeId, post }, signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setRequest({ key: requestKey, report: data, options: data.options });
      }).catch((failure) => {
        if (!controller.signal.aborted) {
          setRequest({ key: requestKey, error: failure.response?.data?.message || "Impossible de charger le rapport RH.", options: [] });
        }
      });
    return () => controller.abort();
  }, [endpoint, router.isReady, from, to, querySearch, employeeId, post, requestKey]);

  function changePeriod(period) {
    router.push({ pathname: router.pathname, query: period }, undefined, { shallow: true, scroll: false });
  }

  async function exportExcel() {
    if (!report || exportRequest.current || search.trim() !== querySearch) return;
    const controller = new AbortController();
    exportRequest.current = controller;
    setExporting(true);
    setExportError("");
    try {
      const response = await axios.post(`${endpoint}/export/excel`, { from, to, search: querySearch, employeeId, post },
        { responseType: "blob", signal: controller.signal });
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      const filename = /filename="([^"]+)"/.exec(response.headers["content-disposition"] || "")?.[1];
      link.href = url;
      link.download = filename || `rapport-rh-${from}-au-${to}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) {
      if (controller.signal.aborted) return;
      const body = failure.response?.data;
      const message = body instanceof Blob ? await body.text().then((value) => JSON.parse(value).message).catch(() => "") : "";
      if (failure.response?.status === 409) setRetry((value) => value + 1);
      setExportError(message || "Impossible de télécharger le rapport Excel. Réessayez.");
    } finally {
      if (!controller.signal.aborted) {
        exportRequest.current = null;
        setExporting(false);
      }
    }
  }

  return (
    <section className="grid min-w-0 gap-4">
      <CatalogHeaderDashboardComponent title="Rapport RH" onBack={() => router.push(directoryPath)} backLabel="Retour à la gestion du personnel"
        actions={<div className="flex flex-wrap gap-2">
          {owner && <Link className={button} href={`${directoryPath}/settings`}>Paramètres</Link>}
          <button type="button" className={button} disabled={!report || exporting || search.trim() !== querySearch} onClick={exportExcel}>
            <Download size={16} aria-hidden="true" />{exporting ? "Téléchargement…" : "Télécharger Excel"}
          </button>
        </div>}
      />
      <div className="grid min-w-0 gap-3 rounded-xl border border-darkBlue/10 bg-white p-3 midTablet:p-4">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" aria-label="Période précédente" title="Période précédente" className={button}
              onClick={() => changePeriod(moveReportPeriod({ from, to }, -1))}><ChevronLeft size={16} aria-hidden="true" /></button>
            <span className="flex items-center gap-2 px-1 text-sm font-semibold"><CalendarDays size={16} aria-hidden="true" />{reportPeriodLabel({ from, to })}</span>
            <button type="button" aria-label="Période suivante" title="Période suivante" className={button}
              onClick={() => changePeriod(moveReportPeriod({ from, to }, 1))}><ChevronRight size={16} aria-hidden="true" /></button>
            <button type="button" className={button} onClick={() => changePeriod(reportMonth())}>Ce mois</button>
          </div>
          <PeriodFields key={`${from}:${to}`} from={from} to={to} onChange={changePeriod} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-[min(100%,14rem)] flex-1">
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-3 text-darkBlue/55" />
            <input type="search" aria-label="Rechercher un salarié" placeholder="Nom, poste ou matricule" value={search}
              onChange={(event) => setSearch(event.target.value.slice(0, 120))} className={`${control} w-full pl-9`} />
          </label>
          <select aria-label="Filtrer par salarié" value={employeeId} onChange={(event) => setEmployeeId(event.target.value)} className={`${control} max-w-full`}>
            <option value="">Tous les salariés</option>
            {employeeId && !options.some((item) => item.id === employeeId) && <option value={employeeId}>Salarié sélectionné</option>}
            {options.map((item) => <option value={item.id} key={item.id}>{item.firstname} {item.lastname}{item.former ? " (ancien)" : ""}</option>)}
          </select>
          <select aria-label="Filtrer par poste" value={post} onChange={(event) => setPost(event.target.value)} className={`${control} max-w-full`}>
            <option value="">Tous les postes</option>
            {post && !posts.includes(post) && <option value={post}>{post}</option>}
            {posts.map((value) => <option value={value} key={value}>{value}</option>)}
          </select>
          {(employeeId || post || search) && <button type="button" className={button}
            onClick={() => { setEmployeeId(""); setPost(""); setSearch(""); setQuerySearch(""); }}>Effacer les filtres</button>}
        </div>
          {report?.weeks.length > 0 && (
          <p className="text-xs font-semibold text-[#244b95]">
            {report.weeks.length === 1
              ? `Semaine ${report.weeks[0].label.slice(1)}`
              : `Semaines ${report.weeks[0].label.slice(1)} à ${report.weeks.at(-1).label.slice(1)}`}
          </p>
        )}
      </div>
      {exportError && <p className="text-sm text-red" role="alert">{exportError}</p>}
      {report?.rows.length > 0 && <p className="px-1 text-xs text-darkBlue/70">
        <strong>—</strong> Indisponible <span className="mx-1" aria-hidden="true">·</span> <strong>0</strong> Valeur calculée ou saisie
      </p>}
      <div className="min-w-0 overflow-hidden rounded-xl border border-darkBlue/10 bg-white">
        {!current ? <p role="status" className="px-4 py-8 text-sm text-darkBlue/70">Chargement du rapport…</p> :
          current.error ? (
            <div className="flex flex-wrap items-center gap-3 p-4">
              <p role="alert" className="text-sm text-red">{current.error}</p>
              <button type="button" className={button} onClick={() => setRetry((value) => value + 1)}>Réessayer</button>
            </div>
          ) : report.rows.length ? <ReportTable report={report} open={openGroups} onEdit={setEdit} owner={owner}
            toggle={(group) => setOpenGroups((state) => ({ ...state, [group]: !state[group] }))} /> :
            <p role="status" className="px-4 py-8 text-center text-sm text-darkBlue/70">Aucun salarié pour cette période et ces filtres.</p>}
      </div>
      {report?.rows.length > 0 && (
        <details className="rounded-xl border border-darkBlue/10 bg-white px-4 py-3 text-sm text-darkBlue/75">
          <summary className="cursor-pointer font-semibold">Lire les chiffres du rapport</summary>
          <ul className="mt-2 grid list-disc gap-1 pl-5">
            <li>Dans le planning, un service figure au jour de son début. Le détail des pointages répartit les heures sur les jours concernés.</li>
            <li>Ouvrez une semaine pour voir le total affiché et les heures utilisées pour les tranches. La source des tranches est indiquée dans le détail. Incluez le dimanche pour afficher le total complet.</li>
            <li>Les heures retenues pour la paie incluent les corrections et les pauses déduites. Certaines sont encore en attente de validation.</li>
            <li>Les colonnes par motif comptent les événements. Une absence de trois jours peut compter comme un seul événement.</li>
            <li>En mode mixte, confirmez les repas en traitant les services. Le rapport permet une correction de la journée, y compris à zéro.</li>
            <li>Les tranches utilisent la semaine entière pour calculer le dépassement. L’export présente les dépassements de la période sélectionnée, ou la variation du compteur si ce suivi est actif.</li>
            <li>Les jours disponibles tiennent compte des congés futurs approuvés jusqu’à la fin de la période affichée.</li>
            <li>Le tiret indique une valeur indisponible. Zéro indique une valeur calculée ou saisie.</li>
          </ul>
        </details>
      )}
      {edit && <PersonnelReportInputDialog kind={edit.kind}
        baseUrl={personnelReportInputsUrl(restaurantId, edit.employee?.id)}
        employeeName={edit.employee && `${edit.employee.firstname} ${edit.employee.lastname}`}
        from={from} to={to} mealDays={edit.mealDays}
        initialDate={edit.kind === "meals" ? edit.mealDays.find((day) =>
          day.mode === "combined" && (day.due || day.works) && day.taken == null && day.date <= edit.today)?.date :
          edit.kind === "hoursEntry" ? to : from.slice(0, 7)}
        onClose={() => { setEdit(null); requestAnimationFrame(() => edit.opener?.focus()); }} onSaved={({ keepOpen }) => {
          if (!keepOpen) setEdit(null);
          setRetry((value) => value + 1);
        }} />}
    </section>
  );
}
