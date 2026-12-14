import { useRouter } from "next/router";
import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { useTranslation } from "next-i18next";
import { AlertTriangle, ChevronLeft, ChevronRight, Eye, Loader2, Plus, Store } from "lucide-react";

import SimpleSkeletonComponent from "@/components/_shared/skeleton/simple-skeleton.component";
import DoubleSkeletonComponent from "@/components/_shared/skeleton/double-skeleton.component";
import InvoicesDrawerSubscriptionsComponent from "./invoices-drawer-subscriptions.admin.component";
import { getAdminAuthConfig } from "../_shared/utils/admin-auth.utils";
import PageHeaderAdminComponent from "../_shared/page-header.admin.component";
import {
  AdminListFilters, AdminListTable, adminListActionClass, adminListIconClass, adminListRowClass, adminListSelectClass,
} from "../_shared/admin-list.component";
import { BillingBadge, formatBillingCurrency, formatBillingDate, isClosedSubscription } from "./billing-display";

const tabs = [
  ["current", "Abonnements en cours"],
  ["attention", "À régulariser"],
  ["canceled", "Abonnements annulés"],
];
const statusOptions = {
  current: [
    ["active", "Actifs"], ["trialing", "En essai"], ["past_due", "En retard"],
    ["unpaid", "Impayés"], ["incomplete", "Incomplets"], ["paused", "En pause"],
    ["scheduled", "Arrêts programmés"], ["attention", "Avec alerte"],
  ],
  attention: [["failed", "Paiements échoués"], ["overdue", "Échues"], ["outstanding", "Impayées"],
    ["action_required", "Action requise"], ["uncollectible", "Irrécouvrables"]],
  canceled: [["canceled", "Annulés"], ["incomplete_expired", "Expirés"]],
};
const subscriptionColumns = [
  { label: "Restaurant et propriétaire", className: "w-[27%]" },
  { label: "Abonnement", className: "w-[21%]" },
  { label: "Montant et échéance", className: "w-[20%]" },
  { label: "Statuts", className: "w-[23%]" },
  { label: "Actions", className: "text-right" },
];
const invoiceColumns = [
  { label: "Restaurant et propriétaire", className: "w-[27%]" },
  { label: "Facture", className: "w-[21%]" },
  { label: "Restant dû", className: "w-[20%]" },
  { label: "Statut de la facture", className: "w-[23%]" },
  { label: "Actions", className: "text-right" },
];

function SubscriptionListRow({ subscription: sub, invoice, onOpen }) {
  const restaurant = (invoice || sub).restaurantName || "Restaurant non rattaché";
  const owner = (invoice || sub).displayOwnerName;
  const scheduled = sub && !isClosedSubscription(sub) && Boolean(sub.cancelAt || sub.cancelAtPeriodEnd);
  const date = sub && (isClosedSubscription(sub) ? sub.canceledAt : scheduled ? sub.cancelAt : sub.nextChargeAt);
  const dateLabel = isClosedSubscription(sub)
    ? sub.status === "incomplete_expired" ? "Expiré le" : "Annulé le"
    : scheduled ? "Arrêt le" : "Prélèvement le";
  return (
    <tr className={`${adminListRowClass} grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]`}>
      <td className="col-span-2 row-start-1 block min-w-0 tablet:table-cell">
        <button type="button" onClick={onOpen} className="flex max-w-full items-center gap-2 text-left hover:text-blue">
          <span className={adminListIconClass}><Store className="size-4" aria-hidden="true" /></span>
          <span className="min-w-0">
            <span className="block break-words font-semibold">{restaurant}</span>
            {owner && <span className="block break-words text-xs text-darkBlue/70">{owner}</span>}
          </span>
        </button>
      </td>
      <td className="row-start-2 block min-w-0 break-words tablet:table-cell">
        <span className="block font-medium">{invoice ? invoice.number || "Facture" : sub.plan?.name || "—"}</span>
        <span className="block text-xs text-darkBlue/70">
          {invoice ? formatBillingDate(invoice.created) : `${sub.addonCount || 0} module${sub.addonCount === 1 ? "" : "s"} supplémentaire${sub.addonCount === 1 ? "" : "s"}`}
        </span>
      </td>
      <td className="row-start-2 block min-w-0 break-words tablet:table-cell">
        <span className="block font-medium">
          {invoice ? formatBillingCurrency(invoice.amount_remaining / 100, invoice.currency)
            : `${formatBillingCurrency(sub.monthlyAmount ?? sub.totalAmount, sub.totalCurrency)} / mois`}
        </span>
        {date ? <span className="block text-xs text-darkBlue/70">{dateLabel} {formatBillingDate(date)}</span> : null}
      </td>
      <td className="col-span-3 row-start-3 block min-w-0 tablet:table-cell">
        {invoice ? <BillingBadge status={invoice.status} /> : (
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            <span className="flex flex-wrap items-center gap-1 text-xs text-darkBlue/70"><span>Abonnement</span><BillingBadge kind="subscription" status={sub.status} scheduled={scheduled} /></span>
            <span className="flex flex-wrap items-center gap-1 text-xs text-darkBlue/70"><span>Facture</span><BillingBadge status={sub.displayInvoiceStatus} /></span>
            {sub.invoiceAttentionCount > 0 && <span className="text-xs font-semibold text-darkBlue/85">{sub.invoiceAttentionCount} à régulariser</span>}
            {sub.paymentMethodAlert && <span className="text-xs font-semibold text-darkBlue/85">Moyen de paiement à vérifier</span>}
          </div>
        )}
      </td>
      <td className="col-start-3 row-start-1 block justify-self-end text-right tablet:table-cell">
        <button type="button" onClick={onOpen} className={adminListActionClass}
          aria-label={invoice ? `Voir la régularisation de ${invoice.number || restaurant}` : `Voir l’abonnement de ${restaurant}`}>
          <Eye className="size-4 text-darkBlue/70" />
        </button>
      </td>
    </tr>
  );
}

export default function ListSubscriptionsAdminComponent(props) {
  const { t } = useTranslation("admin");
  const router = useRouter();
  const [filters, setFilters] = useState(() => ({
    tab: "current", search: "", status: "", sort: "", ...props.query,
  }));
  const pendingSearch = useRef(null);
  const { tab, search, status, sort } = filters;
  const pagination = props.pagination || {};
  const currentPage = pagination.page || 1;
  const totalPages = pagination.totalPages || 1;
  const totalSubscriptions = props.counts?.current ?? pagination.total ?? 0;
  const showInvoices = tab === "attention";
  const rows = (showInvoices ? props.attentionInvoices : props.ownersSubscriptionsList) || [];
  const selectedId = typeof router.query.subscription === "string" ? router.query.subscription : "";
  const selectedInvoice = typeof router.query.invoice === "string" ? router.query.invoice : "";
  const [detail, setDetail] = useState(null);
  const [detailVersion, setDetailVersion] = useState(0);

  const [subscriptionToCancel, setSubscriptionToCancel] = useState(null);
  const [cancelMode, setCancelMode] = useState("period_end");
  const [cancelLoading, setCancelLoading] = useState(false);
  const [cancelError, setCancelError] = useState("");
  const [resumeLoadingId, setResumeLoadingId] = useState(null);
  const [listActionError, setListActionError] = useState("");

  useEffect(() => () => clearTimeout(pendingSearch.current), []);
  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    axios.get(`${process.env.NEXT_PUBLIC_API_URL}/admin/subscription-invoices/${encodeURIComponent(selectedId)}`,
      getAdminAuthConfig({ signal: controller.signal }))
      .then(({ data }) => {
        if (!controller.signal.aborted) setDetail({ ...data, id: selectedId, version: detailVersion });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setDetail({
          id: selectedId, version: detailVersion,
          error: error.response?.data?.message || "Impossible de charger la fiche d’abonnement.",
        });
      });
    return () => controller.abort();
  }, [selectedId, detailVersion]);

  function changeFilters(changes, delay = 0) {
    clearTimeout(pendingSearch.current);
    const next = { ...filters, ...changes, page: 1 };
    setFilters(next);
    const fetch = () => props.refreshSubscriptions?.(next);
    if (delay) pendingSearch.current = setTimeout(fetch, delay);
    else fetch();
  }

  function selectSubscription(subscriptionId, invoiceId) {
    const query = { ...router.query };
    delete query.subscription;
    delete query.invoice;
    if (subscriptionId) query.subscription = subscriptionId;
    if (invoiceId) query.invoice = invoiceId;
    setDetail(null);
    setListActionError("");
    router.replace({ pathname: router.pathname, query }, undefined, { shallow: true, scroll: false });
  }

  function refreshDetail() {
    setDetailVersion((version) => version + 1);
    props.refreshSubscriptions?.({ ...filters, page: currentPage });
  }

  function openCancelModal(subscription) {
    setSubscriptionToCancel(subscription);
    setCancelMode(subscription.cancelAtPeriodEnd || subscription.cancelAt ? "immediate" : "period_end");
    setCancelError("");
    setListActionError("");
  }

  function closeCancelModal() {
    if (cancelLoading) return;
    setSubscriptionToCancel(null);
    setCancelError("");
    setCancelMode("period_end");
  }

  async function confirmCancelSubscription() {
    if (!subscriptionToCancel?.id) return;
    setCancelLoading(true);
    setCancelError("");
    try {
      await axios.post(`${process.env.NEXT_PUBLIC_API_URL}/admin/subscriptions/${subscriptionToCancel.id}/cancel`,
        { mode: cancelMode }, getAdminAuthConfig());
      setSubscriptionToCancel(null);
      selectSubscription();
      props.refreshSubscriptions?.({ ...filters, page: currentPage });
    } catch (error) {
      setCancelError(error.response?.data?.message || "Impossible d’arrêter cet abonnement.");
    } finally {
      setCancelLoading(false);
    }
  }

  async function resumeScheduledCancellation(subscriptionId) {
    setResumeLoadingId(subscriptionId);
    setListActionError("");
    try {
      await axios.post(`${process.env.NEXT_PUBLIC_API_URL}/admin/subscriptions/${subscriptionId}/cancel`,
        { mode: "resume" }, getAdminAuthConfig());
      refreshDetail();
    } catch (error) {
      setListActionError(error.response?.data?.message || "Impossible d’annuler l’arrêt programmé.");
    } finally {
      setResumeLoadingId(null);
    }
  }

  function changePage(page) {
    clearTimeout(pendingSearch.current);
    props.refreshSubscriptions?.({ ...filters, page });
  }

  const cancelEffectiveAt = subscriptionToCancel?.cancelAt || subscriptionToCancel?.currentPeriodEnd;
  const fmtStripeDate = formatBillingDate;
  const selectedDetail = detail?.id === selectedId ? detail : null;
  const selectedSub = selectedDetail?.subscription || props.ownersSubscriptionsList?.find((item) => item.id === selectedId);

  return (
    <section className="relative flex min-w-0 flex-col gap-4">
      <PageHeaderAdminComponent
        title={t("nav.subscriptions")}
        subtitle={`${totalSubscriptions} abonnement${totalSubscriptions === 1 ? "" : "s"}`}
        action={
          <button type="button" aria-label="Créer un abonnement"
            onClick={() => router.push("/dashboard/admin/subscriptions/add")}
            className="inline-flex size-11 items-center justify-center rounded-2xl border border-blue/10 bg-[linear-gradient(180deg,#5F94FF_0%,#3978FF_100%)] text-white shadow-[0_14px_30px_rgba(57,120,255,0.22)] transition hover:scale-[1.01] hover:shadow-[0_18px_34px_rgba(57,120,255,0.28)] active:scale-[0.98]"
          ><Plus className="size-4" /></button>
        }
      />

      <div className="grid grid-cols-3 gap-1 rounded-2xl border border-darkBlue/10 bg-white/50 p-1.5 shadow-sm midTablet:flex" aria-label="Rubriques des abonnements" role="group">
        {tabs.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={tab === key}
            onClick={() => key !== tab && changeFilters({ tab: key, status: "", sort: "" })}
            className={`flex min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-1.5 py-2 text-xs font-semibold transition midTablet:flex-row midTablet:gap-2 midTablet:px-3.5 midTablet:text-sm ${tab === key ? "bg-white text-darkBlue shadow-sm" : "text-darkBlue/65 hover:bg-white/70"}`}>
            <span>{label}</span>
            <span className={`rounded-lg px-1.5 py-0.5 text-xs ${key === "attention" && props.counts?.attention ? "bg-red/15 text-darkBlue" : "bg-darkBlue/5"}`}>
              {props.counts?.[key] ?? "—"}
            </span>
          </button>
        ))}
      </div>

      <AdminListFilters search={search} onSearch={(value) => changeFilters({ search: value }, 250)}
        placeholder={showInvoices ? "Restaurant, propriétaire ou facture…" : "Rechercher par restaurant ou propriétaire…"}
        label={showInvoices ? "Rechercher une facture" : "Rechercher un abonnement"}>
        <select value={status} onChange={(event) => changeFilters({ status: event.target.value })}
          aria-label="Filtrer par statut" className={adminListSelectClass}>
          <option value="">Tous les statuts</option>
          {statusOptions[tab].map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select value={sort} onChange={(event) => changeFilters({ sort: event.target.value })}
          aria-label="Trier la liste" className={adminListSelectClass}>
          <option value="">{showInvoices ? "Plus anciennes d’abord" : tab === "canceled" ? "Annulations récentes" : "Restaurant (A–Z)"}</option>
          {tab === "current" ? <option value="date">Prochains prélèvements</option> : <option value="restaurant">Restaurant (A–Z)</option>}
        </select>
      </AdminListFilters>

      <div aria-busy={props.loading}>
        {props.loading ? (
          <div className="flex flex-col gap-3 rounded-2xl border border-darkBlue/10 bg-white/50 p-5 shadow-sm">
            <DoubleSkeletonComponent justify="justify-start" />
            <SimpleSkeletonComponent />
            <SimpleSkeletonComponent />
          </div>
        ) : props.loadError || !rows.length ? (
          <div className="rounded-xl border border-darkBlue/10 bg-white/50 p-6 text-center shadow-sm">
            <div className="mx-auto mb-3 grid size-11 place-items-center rounded-2xl bg-darkBlue/5"><AlertTriangle className="size-5 text-darkBlue/60" /></div>
            <p className="text-sm text-darkBlue/70" role={props.loadError ? "alert" : undefined}>
              {props.loadError || (search || status ? "Aucun résultat pour ces critères."
                : showInvoices ? "Aucune facture à régulariser." : "Aucun abonnement dans cette rubrique.")}
            </p>
            {props.loadError || search || status ? <button type="button" onClick={() => props.loadError ? changePage(currentPage) : changeFilters({ search: "", status: "", sort: "" })}
              className="mt-3 text-sm font-semibold text-blue hover:underline">{props.loadError ? "Réessayer" : "Réinitialiser les filtres"}</button> : null}
          </div>
        ) : (
          <AdminListTable columns={showInvoices ? invoiceColumns : subscriptionColumns}>
            {rows.map((row) => <SubscriptionListRow key={row.id}
              subscription={showInvoices ? null : row} invoice={showInvoices ? row : null}
              onOpen={() => showInvoices ? selectSubscription(row.sourceSubscriptionId, row.id) : selectSubscription(row.id)} />)}
          </AdminListTable>
        )}
        {tab === "canceled" && props.counts?.unlinked > 0 && (
          <p className="mt-2 text-xs text-darkBlue/65">{props.counts.unlinked} abonnement(s) historique(s) sans rattachement certain à un restaurant.</p>
        )}
        {!props.loading && !props.loadError && totalPages > 1 && (
          <nav aria-label="Pagination" className="mt-4 flex items-center justify-between gap-2 rounded-2xl border border-darkBlue/10 bg-white/60 px-3 py-3 shadow-sm">
            <button type="button" aria-label="Précédent" onClick={() => changePage(currentPage - 1)} disabled={!pagination.hasPrevPage} className={adminListActionClass}>
              <ChevronLeft className="size-4" /><span className="hidden mobile:inline">Précédent</span>
            </button>
            <p className="text-center text-sm text-darkBlue/65">Page {currentPage} / {totalPages}</p>
            <button type="button" aria-label="Suivant" onClick={() => changePage(currentPage + 1)} disabled={!pagination.hasNextPage} className={adminListActionClass}>
              <span className="hidden mobile:inline">Suivant</span><ChevronRight className="size-4" />
            </button>
          </nav>
        )}
      </div>

      <InvoicesDrawerSubscriptionsComponent
        key={selectedId || "closed"}
        open={Boolean(selectedId)}
        onClose={() => selectSubscription()}
        sub={selectedSub}
        invoices={selectedDetail?.invoices || []}
        paymentMethod={selectedDetail?.paymentMethod}
        loading={Boolean(selectedId) && selectedDetail?.version !== detailVersion}
        loadError={selectedDetail?.error}
        selectedInvoice={selectedInvoice}
        onRefresh={refreshDetail}
        canManageBilling={props.canChangePayer}
        t={t}
        fmtStripeDate={fmtStripeDate}
        actionErrorMessage={listActionError}
        resumeLoading={Boolean(selectedSub?.id && resumeLoadingId === selectedSub.id)}
        cancelConfirmationOpen={Boolean(subscriptionToCancel)}
        onEdit={(id) => router.push(`/dashboard/admin/subscriptions/edit/${id}`)}
        onChangePayer={props.canChangePayer ? (id) => router.push(`/dashboard/admin/subscriptions/change-payer/${id}`) : undefined}
        onStop={props.canStop ? openCancelModal : undefined}
        onResumeScheduledStop={resumeScheduledCancellation}
      />

      {props.canStop && subscriptionToCancel ? (
        <div role="dialog" aria-modal="true" aria-labelledby="cancel-subscription-title" className="fixed inset-0 z-[170] flex items-end justify-center bg-darkBlue/35 p-4 tablet:items-center">
          <div className="w-full max-w-[560px] rounded-2xl border border-darkBlue/10 bg-lightGrey shadow-[0_25px_80px_rgba(19,30,54,0.25)]">
            <div className="border-b border-darkBlue/10 bg-white px-5 py-4">
              <h3 id="cancel-subscription-title" className="text-base font-semibold text-darkBlue">
                {t("subscriptions.list.stopTitle", "Arrêter cet abonnement")}
              </h3>
              <p className="mt-1 text-sm text-darkBlue/60">
                {subscriptionToCancel.restaurantName || "-"}
              </p>
            </div>

            <div className="flex flex-col gap-3 px-5 py-4">
              <button
                type="button"
                onClick={() => setCancelMode("period_end")}
                disabled={!cancelEffectiveAt}
                className={`rounded-xl border px-4 py-3 text-left transition ${
                  cancelMode === "period_end"
                    ? "border-blue/30 bg-blue/10"
                    : "border-darkBlue/10 bg-white"
                } disabled:cursor-not-allowed disabled:opacity-50`}
              >
                <p className="text-sm font-semibold text-darkBlue">
                  {t(
                    "subscriptions.list.stopAtPeriodEnd",
                    "À la fin de la période actuelle",
                  )}
                </p>
                <p className="mt-1 text-xs text-darkBlue/60">
                  {t("subscriptions.list.stopEffectiveDate", "Date d'effet")} :{" "}
                  {fmtStripeDate(cancelEffectiveAt)}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setCancelMode("immediate")}
                className={`rounded-xl border px-4 py-3 text-left transition ${
                  cancelMode === "immediate"
                    ? "border-red/25 bg-red/10"
                    : "border-darkBlue/10 bg-white"
                }`}
              >
                <p className="text-sm font-semibold text-darkBlue">
                  {t("subscriptions.list.stopImmediate", "Immédiatement")}
                </p>
                <p className="mt-1 text-xs text-darkBlue/60">
                  {t(
                    "subscriptions.list.stopImmediateHint",
                    "L'abonnement sera arrêté tout de suite sur Stripe.",
                  )}
                </p>
              </button>

              {cancelError ? (
                <div className="rounded-xl border border-red/20 bg-red/10 px-4 py-3 text-sm text-red">
                  {cancelError}
                </div>
              ) : null}
            </div>

            <div className="flex gap-2 border-t border-darkBlue/10 bg-white px-5 py-4">
              <button
                type="button"
                onClick={closeCancelModal}
                disabled={cancelLoading}
                className="flex-1 rounded-xl border border-darkBlue/10 bg-white px-4 py-2.5 text-sm font-semibold text-darkBlue transition hover:bg-darkBlue/5 disabled:opacity-60"
              >
                {t("buttons.cancel", "Annuler")}
              </button>

              <button
                type="button"
                onClick={confirmCancelSubscription}
                disabled={cancelLoading}
                className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-red px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red/90 disabled:opacity-60"
              >
                {cancelLoading ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    {t("buttons.loading")}
                  </>
                ) : cancelMode === "immediate" ? (
                  t("subscriptions.list.stopNow", "Arrêter immédiatement")
                ) : (
                  t(
                    "subscriptions.list.stopConfirmPeriodEnd",
                    "Programmer l'arrêt",
                  )
                )}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
