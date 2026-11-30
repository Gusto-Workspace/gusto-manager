import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { CreditCard, FileDown, FileText, Loader2 } from "lucide-react";
import { adminListActionClass, adminListSelectClass } from "../_shared/admin-list.component";
import { getAdminAuthConfig } from "../_shared/utils/admin-auth.utils";
import { BillingBadge, formatBillingCurrency, formatBillingDate, mandateLabel, paymentMethodLabel } from "./billing-display";
import PaymentMethodModal from "./payment-method-modal.admin.component";

const api = process.env.NEXT_PUBLIC_API_URL;
const sectionClass = "mt-4 rounded-2xl border border-darkBlue/10 bg-white/75 shadow-sm";
const balance = (invoice) => formatBillingCurrency(invoice.amount_remaining / 100, invoice.currency);

function InvoiceLink({ href, children, Icon }) {
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className={adminListActionClass}>
      <Icon className="size-4 text-darkBlue/65" />{children}
    </a>
  ) : null;
}

function PaymentMethodSection({ subscription, method, canManageBilling, onRefresh }) {
  const [editing, setEditing] = useState(false);
  return (
    <section className={`${sectionClass} p-4`}>
      <h4 className="text-sm font-semibold">Moyen de paiement</h4>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2">
          <CreditCard className="mt-0.5 size-4 shrink-0 text-darkBlue/55" />
          <div className="min-w-0 break-words">
            <p className="text-sm font-medium">{paymentMethodLabel(method)}</p>
            {method?.type === "sepa_debit" && <p className="text-xs text-darkBlue/70">{mandateLabel(method)}</p>}
          </div>
        </div>
        {canManageBilling && subscription.canReplacePaymentMethod && (
          <button type="button" className={adminListActionClass} onClick={() => setEditing(true)}>
            Modifier le moyen de paiement
          </button>
        )}
      </div>
      {editing && (
        <PaymentMethodModal subscriptionId={subscription.id} onClose={() => setEditing(false)} onSaved={() => {
          setEditing(false);
          onRefresh();
        }} />
      )}
    </section>
  );
}

function RecoveryInvoice({ invoice, subscription, selected, canManageBilling, onRefresh }) {
  const [options, setOptions] = useState(null);
  const [methodId, setMethodId] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const selectedRow = useRef(null);
  const invoiceApi = `${api}/admin/restaurants/${subscription.restaurantId}/billing-invoices/${invoice.id}`;

  useEffect(() => {
    if (!selected || !selectedRow.current) return;
    const timeout = setTimeout(() => selectedRow.current?.scrollIntoView({ block: "nearest" }), 300);
    return () => clearTimeout(timeout);
  }, [selected]);

  async function beginPayment() {
    setError("");
    setPending(true);
    try {
      const { data } = await axios.get(`${invoiceApi}/payment-options`, getAdminAuthConfig());
      setOptions(data);
      setMethodId(data.methods[0]?.id || "");
    } catch (error) {
      setError(error.response?.data?.message || "Impossible de vérifier les moyens de paiement.");
    } finally {
      setPending(false);
    }
  }

  async function confirmPayment(event) {
    event.preventDefault();
    if (!methodId || pending) return;
    setError("");
    setPending(true);
    try {
      const { data } = await axios.post(`${invoiceApi}/pay`, {
        paymentMethodId: methodId, amountRemaining: options.invoice.amount_remaining, attemptToken: options.invoice.attemptToken,
      }, getAdminAuthConfig());
      setResult({ previous: invoice, invoice: data.invoice });
      setOptions(null);
      onRefresh();
    } catch (error) {
      setOptions(null);
      setError(error.response?.data?.message || "Impossible de relancer cette facture.");
      onRefresh();
    } finally {
      setPending(false);
    }
  }

  const method = options?.methods.find((item) => item.id === methodId);
  const shown = result?.previous === invoice ? result.invoice : invoice;
  return (
    <li ref={selectedRow} className={`space-y-2 p-4 ${selected ? "bg-blue/5" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 break-words">
          <p className="text-sm font-semibold">{invoice.number || "Facture Stripe"}</p>
          <p className="text-xs text-darkBlue/70">{formatBillingDate(invoice.created)} · {balance(shown)} restant dû</p>
          {invoice.sourceSubscriptionId !== subscription.id && <p className="text-xs text-darkBlue/70">Autre abonnement du restaurant</p>}
        </div>
        <BillingBadge status={shown.status} />
      </div>
      {shown.failureReason && <p className="break-words text-xs text-darkBlue/75">{shown.failureReason}</p>}
      {invoice.nextPaymentAttempt > 0 && <p className="text-xs text-darkBlue/75">Nouvelle tentative Stripe le {formatBillingDate(invoice.nextPaymentAttempt)}.</p>}
      <div className="flex flex-wrap gap-2">
        <InvoiceLink href={invoice.invoice_pdf} Icon={FileDown}>PDF</InvoiceLink>
        {canManageBilling && <InvoiceLink href={invoice.hosted_invoice_url} Icon={FileText}>Voir la facture</InvoiceLink>}
        {canManageBilling && subscription.restaurantId && shown.payable && !options && (
          <button type="button" className={adminListActionClass} onClick={beginPayment} disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" />}Relancer le paiement
          </button>
        )}
      </div>
      {error && <p role="alert" className="text-sm font-medium">{error}</p>}
      {options && (
        <form className="space-y-2 rounded-xl border border-darkBlue/10 bg-white p-3 text-sm" onSubmit={confirmPayment}>
          <p className="font-semibold">Confirmer le prélèvement</p>
          <p className="break-words">{subscription.restaurantName} · {options.invoice.number || "Facture Stripe"} · {balance(options.invoice)}</p>
          {method ? (
            <label className="flex flex-col gap-1 text-xs text-darkBlue/75">
              Moyen de paiement utilisé
              <select className={adminListSelectClass} value={methodId} onChange={(event) => setMethodId(event.target.value)} disabled={pending}>
                {options.methods.map((item) => <option key={item.id} value={item.id}>{paymentMethodLabel(item)}</option>)}
              </select>
            </label>
          ) : <p>Aucun mandat SEPA actif rattaché au client Stripe de cette facture.</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={adminListActionClass} disabled={pending} onClick={() => setOptions(null)}>Annuler</button>
            {method && <button type="submit" className="rounded-xl bg-blue px-3 py-2 text-sm font-semibold text-white hover:bg-blue/90 disabled:opacity-60" disabled={pending}>
              {pending ? "Transmission en cours…" : `Confirmer ${balance(options.invoice)}`}
            </button>}
          </div>
        </form>
      )}
    </li>
  );
}

export default function BillingDetailsAdminComponent({
  subscription, invoices, paymentMethod, loading, loadError, selectedInvoice, canManageBilling, onRefresh,
}) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const needingAttention = invoices.filter((invoice) => invoice.needsAttention || invoice.id === selectedInvoice);
  return (
    <>
      {loadError ? (
        <div className={`${sectionClass} p-4 text-sm`} role="alert">
          <p>{loadError}</p>
          <button type="button" className={`${adminListActionClass} mt-2`} onClick={onRefresh}>Réessayer</button>
        </div>
      ) : loading && !invoices.length ? (
        <p className={`${sectionClass} flex items-center gap-2 p-4 text-sm`} role="status"><Loader2 className="size-4 animate-spin" /> Chargement de la facturation…</p>
      ) : (
        <>
          <PaymentMethodSection subscription={subscription} method={paymentMethod} canManageBilling={canManageBilling} onRefresh={onRefresh} />
          <section className={sectionClass}>
            <h4 className="border-b border-darkBlue/10 bg-lightGrey/65 px-4 py-3 text-sm font-semibold rounded-t-2xl">Factures à régulariser</h4>
            {needingAttention.length ? (
              <ul className="divide-y divide-darkBlue/10">
                {needingAttention.map((invoice) => <RecoveryInvoice key={invoice.id} invoice={invoice}
                  subscription={subscription} selected={invoice.id === selectedInvoice} onRefresh={onRefresh} canManageBilling={canManageBilling} />)}
              </ul>
            ) : <p className="px-4 py-3 text-sm text-darkBlue/70">Aucune facture à régulariser.</p>}
          </section>
          <details className={sectionClass} open={historyOpen} onToggle={(event) => setHistoryOpen(event.currentTarget.open)}>
            <summary className="cursor-pointer rounded-t-2xl bg-lightGrey/65 px-4 py-3 text-sm font-semibold">
              Historique des factures ({invoices.length})
            </summary>
            {historyOpen && (invoices.length ? (
              <ul className="divide-y divide-darkBlue/10 border-t border-darkBlue/10">
                {invoices.map((invoice) => (
                  <li key={invoice.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-lightGrey/50">
                    <div className="min-w-0 break-words">
                      <p className="text-sm font-medium">{invoice.number || "Facture Stripe"}</p>
                      <p className="text-xs text-darkBlue/70">{formatBillingDate(invoice.created)} · {formatBillingCurrency((invoice.total ?? invoice.amount_due) / 100, invoice.currency)}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <BillingBadge status={invoice.status} />
                      <InvoiceLink href={invoice.invoice_pdf} Icon={FileDown}>PDF</InvoiceLink>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="px-4 py-3 text-sm text-darkBlue/70">Aucune facture disponible.</p>)}
          </details>
        </>
      )}
    </>
  );
}
