import SmsStatusBadge from "./sms-status-badge.admin.component";
import { useEffect, useState } from "react";
import {
  ChevronRight,
  ChevronLeft,
  RefreshCw,
  RotateCcw,
  Send,
  Clock,
  TriangleAlert,
  Store,
  MessageSquare,
  ChartColumn,
  Settings2,
} from "lucide-react";
import PageHeader from "../_shared/page-header.admin.component";
import {
  AdminListFilters,
  AdminListTable,
  adminListSelectClass,
  adminListActionClass,
  adminListRowClass,
} from "../_shared/admin-list.component";
import SimpleSkeletonComponent from "@/components/_shared/skeleton/simple-skeleton.component";
import DayStatusFilter from "@/components/_shared/reservations/day-status-filter";
import SmsTechnical from "./sms-technical.admin.component";
import SmsDetails from "./sms-details.admin.component";
import SmsUsage from "./sms-usage.admin.component";
import { useSmsRead } from "./sms-read.admin";
import {
  preferences,
  savePreferences,
  defaults,
  dates,
  periods,
  statuses,
} from "./sms-filters.admin";
import {
  JOB_STATUS_LABELS,
  formatSmsConsumedCredits,
  formatSmsDiagnostic,
  formatSmsTrackingDate,
  getSmsJobTracking,
  formatSmsBillingStatus,
} from "./sms-job-labels.admin.utils";

const cards = [
  ["sent", "SMS envoyés", Send, "bg-blue/10 text-blue", "Acceptés et livrés"],
  [
    "scheduled",
    "SMS programmés",
    Clock,
    "bg-violet/10 text-violet",
    "Date prévue",
  ],
  [
    "failed",
    "Échecs d’envoi",
    TriangleAlert,
    "bg-red/15 text-[#be382f]",
    "Date d’échec",
  ],
  [
    "active",
    "Restaurants actifs",
    Store,
    "bg-green/15 text-[#207647]",
    "Option SMS aujourd’hui",
  ],
];
const tabs = [
  ["jobs", "Rappels SMS", MessageSquare],
  ["usage", "Consommation", ChartColumn],
  ["tech", "Technique", Settings2],
];
const sections = [
  ["incidents", "Incidents"],
  ["senders", "Expéditeurs"],
  ["destination-policies", "Destinations"],
];

function Nav({ items, value, onChange }) {
  return (
    <div className="grid grid-cols-3 gap-1 rounded-2xl border border-darkBlue/10 bg-white/50 p-1 shadow-sm midTablet:flex midTablet:w-fit">
      {items.map(([key, label, Icon]) => (
        <button
          key={key}
          aria-pressed={key === value}
          onClick={() => onChange(key)}
          className={
            "flex min-w-0 flex-col items-center justify-center gap-2 rounded-xl py-2.5 text-[11px] font-semibold midTablet:flex-row midTablet:px-5 midTablet:text-sm " +
            (key === value
              ? "bg-white text-blue shadow-sm"
              : "text-darkBlue/65 hover:bg-white/70")
          }
        >
          {Icon && <Icon size={17} />}
          {label}
        </button>
      ))}
    </div>
  );
}

function Jobs({ jobs, open, incidents }) {
  const columns = [
    { label: "Restaurant" },
    { label: "Événement" },
    { label: "Suivi" },
    { label: "Statut", className: "w-40" },
    {
      label: incidents ? "Diagnostic" : "Crédits",
      className: incidents ? "" : "w-24",
    },
    { label: "Détail", className: "w-20" },
  ];
  return (
    <AdminListTable columns={columns}>
      {jobs.map((job) => {
        const tracking = getSmsJobTracking(job);
        const ref = job.orderNumber || job.reservationId || job.takeAwayOrderId;
        return (
          <tr
            key={job._id}
            className={
              adminListRowClass +
              " relative cursor-pointer grid-cols-[1fr_auto]"
            }
            onClick={() => open(job._id)}
          >
            <td className="break-words font-semibold">{job.restaurantName}</td>
            <td className="col-start-1 break-words">
              {job.eventLabel}
              <small className="block text-xs text-darkBlue/55" title={ref}>
                {job.module === "take_away" ? "Commande · " : ""}
                {ref?.length > 16 ? "…" + ref.slice(-10) : ref}
              </small>
            </td>
            <td className="col-start-1">
              {tracking?.value
                ? formatSmsTrackingDate(tracking.value, job.restaurantTimezone)
                : "—"}
            </td>
            <td className="col-start-2 row-start-1">
              <SmsStatusBadge status={job.status} />
            </td>
            <td className="col-start-1 break-words">
              {incidents ? (
                <>
                  <span>
                    {formatSmsDiagnostic(
                      job.skipReason || job.failureReason || job.failureCode,
                    )}
                  </span>
                  <small className="block text-darkBlue/60">
                    Tentatives · {job.attempts ?? "—"}
                    <br />
                    Stripe · {formatSmsBillingStatus(job.stripeUsageState)}
                  </small>
                </>
              ) : (
                <>
                  <span className="tablet:hidden">Crédits · </span>
                  {formatSmsConsumedCredits(job)}
                </>
              )}
            </td>
            <td className="col-start-2 row-start-2 text-right">
              <button
                className={adminListActionClass}
                aria-label={"Détail du SMS · " + job.restaurantName}
              >
                <ChevronRight size={16} />
              </button>
            </td>
          </tr>
        );
      })}
    </AdminListTable>
  );
}

function Failure({ request }) {
  return (
    <p role="alert" className="rounded-xl bg-white p-4 text-sm">
      {request.error}{" "}
      <button className={adminListActionClass} onClick={request.reload}>
        Réessayer
      </button>
    </p>
  );
}

export default function SmsMonitoringAdminComponent() {
  const [tab, setTab] = useState("jobs");
  const [section, setSection] = useState("incidents");
  const [filters, setFilters] = useState(preferences);
  const [search, setSearch] = useState("");
  const [pages, setPages] = useState({ jobs: 1, usage: 1, incidents: 1 });
  const [usage, setUsage] = useState({
    period: "current",
    state: "",
    restaurantId: "",
  });
  const [id, open] = useState(null);
  const [venue, setVenue] = useState(null);
  const view = tab === "tech" ? section : tab;
  const incidents = view === "incidents";
  const page = pages[view];
  function setPage(value) {
    setPages((prev) => ({ ...prev, [view]: value }));
  }
  function change(patch) {
    const next = { ...filters, ...patch };
    setFilters(next);
    savePreferences(next);
    setPages((prev) => ({ ...prev, jobs: 1 }));
  }
  useEffect(() => {
    if (search === (filters.search || "")) return;
    const timer = setTimeout(() => {
      setFilters((prev) => ({ ...prev, search }));
      setPages((prev) => ({ ...prev, jobs: 1 }));
    }, 300);
    return () => clearTimeout(timer);
  }, [search, filters.search]);
  const range = dates(filters);
  const invalid = range.from && range.to && range.from > range.to;
  const scope = { restaurantId: filters.restaurantId, ...range };
  const summary = useSmsRead("summary", scope, !invalid);
  const list = useSmsRead(
    "jobs",
    {
      ...scope,
      page: pages.jobs,
      limit: 25,
      module: filters.module,
      statuses: filters.statuses.join(","),
      search: filters.search || "",
    },
    tab === "jobs" && !invalid,
  );
  const periodsRead = useSmsRead(
    "usage",
    { ...usage, page: pages.usage },
    view === "usage",
  );
  const issues = useSmsRead(
    "jobs",
    { incidents: 1, page: pages.incidents },
    incidents,
  );
  const senders = useSmsRead("senders", {}, view === "senders");
  const policies = useSmsRead(
    "destination-policies",
    {},
    view === "destination-policies",
  );
  const request = {
    jobs: list,
    usage: periodsRead,
    incidents: issues,
    senders,
    "destination-policies": policies,
  }[view];
  const info = request.data?.pagination;
  useEffect(() => {
    if (info && info.page > info.totalPages)
      setPages((prev) => ({ ...prev, [view]: info.totalPages }));
  }, [info, view]);
  const counts = list.data?.statusCounts;
  const restaurants = summary.data?.restaurants || [];
  const restaurantName = restaurants.find(
    (r) => r._id === filters.restaurantId,
  )?.name;
  function reset() {
    setSearch("");
    setVenue(null);
    change({ ...defaults, search: "", from: "", to: "" });
  }
  function changeUsage(patch) {
    setUsage({ ...usage, ...patch });
    setPage(1);
  }
  const periodLabel =
    filters.period === "custom"
      ? [range.from || "…", range.to || "…"].join(" – ")
      : periods[filters.period];
  return (
    <section className="mx-auto grid min-w-0 max-w-[1640px] grid-cols-1 gap-4">
      <PageHeader
        title="Rappels SMS"
        subtitle="Suivi des envois et des crédits"
        action={
          <button
            className={adminListActionClass + " midTablet:px-4 midTablet:py-3"}
            aria-label="Actualiser"
            disabled={summary.loading || request.loading}
            onClick={() => {
              summary.reload();
              request.reload();
            }}
          >
            <RefreshCw
              size={16}
              className={request.loading ? "animate-spin" : ""}
            />
            <span className="hidden midTablet:inline">Actualiser</span>
          </button>
        }
      />
      {summary.error ? (
        <Failure request={summary} />
      ) : (
        <div className="grid grid-cols-2 gap-3 tablet:grid-cols-4">
          {cards.map(([key, label, Icon, color, hint]) => (
            <div
              key={key}
              className="relative min-w-0 rounded-2xl border border-darkBlue/10 bg-white p-3 shadow-sm midTablet:p-5"
            >
              <div className="flex items-center justify-between gap-1">
                <p className="text-xs font-medium text-darkBlue/75 midTablet:text-sm">
                  {label}
                </p>
                <span
                  className={
                    "hidden size-9 shrink-0 place-items-center rounded-xl mobile:grid " +
                    color
                  }
                >
                  <Icon size={18} />
                </span>
              </div>
              <strong className="my-1 block overflow-hidden text-3xl font-semibold tabular-nums">
                {summary.loading ? (
                  <SimpleSkeletonComponent height="h-8" />
                ) : (
                  (summary.data?.[key]?.toLocaleString("fr-FR") ?? "—")
                )}
              </strong>
              <p className="text-xs text-darkBlue/60">
                {hint}
                {key !== "active" ? " · " + periodLabel : ""}
              </p>
            </div>
          ))}
        </div>
      )}
      {filters.restaurantId && (
        <p className="text-sm">
          Synthèse · {restaurantName || "Restaurant sélectionné"}{" "}
          <button
            className="text-blue"
            onClick={() => {
              setVenue(null);
              change({ restaurantId: "" });
            }}
          >
            Tous les restaurants
          </button>
        </p>
      )}
      <Nav items={tabs} value={tab} onChange={setTab} />
      {tab === "tech" && (
        <Nav items={sections} value={section} onChange={setSection} />
      )}
      {tab === "jobs" && (
        <>
          <div className="[&>div]:flex-wrap [&>div>div:first-child]:min-w-[170px] max-[767px]:[&>div]:grid max-[767px]:[&>div]:grid-cols-2 max-[767px]:[&>div>div:first-child]:col-span-2 max-[767px]:[&>div>input]:col-span-2 max-[767px]:[&>div>select]:px-1">
            <AdminListFilters
              search={search}
              onSearch={setSearch}
              label="Rechercher une référence exacte"
              placeholder="Référence exacte…"
            >
              <input
                list="sms-restaurants"
                aria-label="Restaurant"
                placeholder="Tous les restaurants"
                className={adminListSelectClass + " midTablet:w-48"}
                value={venue ?? restaurantName ?? ""}
                onChange={(e) => {
                  const text = e.target.value;
                  const match = restaurants.find((r) => r.name === text);
                  setVenue(text);
                  if (!text || match)
                    change({ restaurantId: match?._id || "" });
                }}
                onFocus={(e) => e.target.select()}
                onBlur={() => setVenue(null)}
              />
              <datalist id="sms-restaurants">
                {restaurants.map((r) => (
                  <option key={r._id} value={r.name} />
                ))}
              </datalist>
              <DayStatusFilter
                mobile
                statuses={statuses}
                labels={JOB_STATUS_LABELS}
                selected={filters.statuses}
                onChange={(statuses) => change({ statuses })}
                counts={
                  counts
                    ? {
                        ...counts,
                        All: Object.values(counts).reduce((a, b) => a + b, 0),
                      }
                    : null
                }
              />
              <select
                aria-label="Date programmée"
                className={adminListSelectClass}
                value={filters.period}
                onChange={(e) => change({ period: e.target.value })}
              >
                {Object.entries(periods).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                aria-label="Module"
                className={adminListSelectClass}
                value={filters.module}
                onChange={(e) => change({ module: e.target.value })}
              >
                <option value="">Tous les modules</option>
                <option value="reservations">Réservations</option>
                <option value="take_away">Vente à emporter</option>
              </select>
              <button
                className={adminListActionClass + " h-11"}
                onClick={reset}
                title="Réinitialiser les filtres"
                aria-label="Réinitialiser les filtres"
              >
                <RotateCcw size={17} />
                <span className="midTablet:hidden">Réinitialiser</span>
              </button>
            </AdminListFilters>
          </div>
          {filters.period === "custom" && (
            <div className="flex flex-wrap gap-3">
              {["from", "to"].map((key) => (
                <label key={key}>
                  {key === "from" ? "Du " : "au "}
                  <input
                    className={adminListSelectClass}
                    type="date"
                    value={filters[key] || ""}
                    onChange={(e) => change({ [key]: e.target.value })}
                  />
                </label>
              ))}
            </div>
          )}
          <p className="text-xs text-darkBlue/60">
            {invalid
              ? "La date de fin précède le début."
              : "Filtre par date programmée (Paris) · Suivi en heure locale du restaurant · Créations les plus récentes en premier"}
          </p>
        </>
      )}
      {view === "usage" && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto text-lg font-semibold">
              Consommation mensuelle
            </h2>
            <select
              aria-label="Restaurant facturé"
              className={adminListSelectClass}
              value={usage.restaurantId}
              onChange={(e) => changeUsage({ restaurantId: e.target.value })}
            >
              <option value="">Tous les restaurants</option>
              {restaurants.map((r) => (
                <option key={r._id} value={r._id}>
                  {r.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Période de facturation"
              className={adminListSelectClass}
              value={usage.period}
              onChange={(e) => changeUsage({ period: e.target.value })}
            >
              <option value="current">Période en cours</option>
              <option value="history">Périodes précédentes</option>
            </select>
            <select
              aria-label="État de consommation"
              className={adminListSelectClass}
              value={usage.state}
              onChange={(e) => changeUsage({ state: e.target.value })}
            >
              <option value="">Tous les états</option>
              <option value="active">Option active</option>
              <option value="zero">Sans consommation</option>
              <option value="overage">En dépassement</option>
            </select>
          </div>
          <p className="text-sm text-darkBlue/65">
            9,90 € par mois · 100 crédits inclus · 0,10 € par crédit
            supplémentaire. Un SMS peut utiliser plusieurs crédits selon sa
            longueur et sa destination.
          </p>
        </>
      )}
      {incidents && (
        <p className="text-sm text-darkBlue/70">
          Échecs et résultats à vérifier · Envois et comptabilisation Stripe ·
          Toutes les dates
        </p>
      )}
      {request.loading ? (
        <div
          className="grid gap-6 rounded-2xl bg-white p-6"
          role="status"
          aria-label="Chargement"
        >
          {[1, 2, 3, 4].map((i) => (
            <SimpleSkeletonComponent key={i} />
          ))}
        </div>
      ) : request.error ? (
        <Failure request={request} />
      ) : !request.data ? null : info?.total === 0 ? (
        <div className="rounded-2xl bg-white p-10 text-center text-sm">
          Aucun résultat pour cette sélection.{" "}
          {view === "jobs" && (
            <button className={adminListActionClass} onClick={reset}>
              Réinitialiser
            </button>
          )}
        </div>
      ) : view === "usage" ? (
        <SmsUsage usage={request.data.usage} />
      ) : info ? (
        <Jobs jobs={request.data.jobs} open={open} incidents={incidents} />
      ) : (
        <SmsTechnical
          key={view}
          resource={request}
          senders={view === "senders"}
        />
      )}
      {info && (
        <nav
          aria-label="Pagination"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-darkBlue/10 bg-white/60 p-3 text-sm"
        >
          <span>
            {info.total} résultat{info.total > 1 ? "s" : ""}
          </span>
          <div className="flex items-center gap-3">
            <button
              className={adminListActionClass}
              aria-label="Précédent"
              disabled={!info.hasPrevPage}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft size={16} />
            </button>
            Page {page} / {info.totalPages}
            <button
              className={adminListActionClass}
              aria-label="Suivant"
              disabled={!info.hasNextPage}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </nav>
      )}
      {id && <SmsDetails id={id} onClose={() => open(null)} />}
    </section>
  );
}
