export function formatBillingCurrency(amount, currency = "EUR") {
  return new Intl.NumberFormat("fr-FR", {
    style: "currency",
    currency: (currency || "EUR").toUpperCase(),
  }).format(Number(amount || 0));
}

export function formatBillingDate(seconds) {
  return seconds ? new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris" })
    .format(seconds * 1000) : "—";
}

export function paymentMethodLabel(method) {
  const type = method?.type === "sepa_debit" ? "Prélèvement SEPA"
    : method?.type === "card" ? "Carte bancaire" : method?.type || "Moyen de paiement indisponible";
  return [type, method?.last4 && `•••• ${method.last4}`, method?.holder].filter(Boolean).join(" · ");
}

export function mandateLabel(method) {
  if (method.type !== "sepa_debit") return "Réservé aux mandats SEPA";
  const status = { active: "actif", inactive: "inactif", pending: "en attente" }[method.mandateStatus];
  return status ? `Mandat SEPA ${status}` : "État du mandat SEPA indisponible";
}

const neutral = "bg-darkBlue/5 text-darkBlue/75";
const success = "bg-green/10 text-darkBlue";
const info = "bg-blue/10 text-darkBlue";
const problem = "bg-red/15 text-darkBlue";

const subscriptions = {
  active: ["Actif", success],
  trialing: ["En essai", info],
  past_due: ["En retard", problem],
  unpaid: ["Impayé", problem],
  incomplete: ["Incomplet", neutral],
  paused: ["En pause", neutral],
  canceled: ["Annulé", neutral],
  incomplete_expired: ["Expiré", neutral],
};

const invoices = {
  paid: ["Payée", success],
  processing: ["En cours de traitement", info],
  failed: ["Paiement échoué", problem],
  overdue: ["Échue", problem],
  outstanding: ["Impayée", problem],
  action_required: ["Action requise", problem],
  uncollectible: ["Irrécouvrable", problem],
  open: ["Ouverte", info],
  draft: ["Brouillon", neutral],
  void: ["Annulée", neutral],
};

export function isClosedSubscription(subscription) {
  return ["canceled", "incomplete_expired"].includes(subscription?.status);
}

export function BillingBadge({ status, kind = "invoice", scheduled = false }) {
  const statuses = kind === "invoice" ? invoices : subscriptions;
  const [label, className] = scheduled
    ? ["Arrêt programmé", problem]
    : statuses[status] || [kind === "invoice" ? "Aucune facture" : "Indisponible", neutral];
  return <span className={`inline-block rounded-lg px-2 py-1 text-xs font-semibold ${className}`}>{label}</span>;
}
