import SmsStatusBadge from "./sms-status-badge.admin.component";
import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { useSmsRead } from "./sms-read.admin";
import {
  formatSmsTrackingDate,
  formatSmsBillingStatus,
  formatSmsDiagnostic,
} from "./sms-job-labels.admin.utils";
import SimpleSkeletonComponent from "@/components/_shared/skeleton/simple-skeleton.component";
import { adminListActionClass } from "../_shared/admin-list.component";

function Group({ title, items }) {
  return (
    <section className="border-t border-darkBlue/10 py-5">
      <h3 className="mb-3 font-semibold">{title}</h3>
      <dl className="grid gap-2 text-sm">
        {Object.entries(items).map(([label, value]) =>
          value != null && value !== "" ? (
            <div key={label} className="flex justify-between gap-4">
              <dt className="text-darkBlue/60">{label}</dt>
              <dd className="max-w-[60%] select-all break-words text-right">
                {value}
              </dd>
            </div>
          ) : null,
        )}
      </dl>
    </section>
  );
}
export default function SmsDetails({ id, onClose }) {
  const ref = useRef(null);
  const { data, error, reload } = useSmsRead("jobs/" + id, {});
  const j = data?.job;
  const date = (value) =>
    value ? formatSmsTrackingDate(value, j.restaurantTimezone) : null;
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      dialog.close();
      document.body.style.overflow = previous;
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="sms-title"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className="m-0 ml-auto h-[100dvh] max-h-none w-full max-w-[500px] bg-white text-darkBlue shadow-xl backdrop:bg-darkBlue/30"
    >
      <div className="min-h-full px-6">
        <div className="sticky top-0 flex items-center justify-between bg-white py-5">
          <h2 id="sms-title" className="text-xl font-semibold">
            Détail du SMS
          </h2>
          <button
            className={adminListActionClass}
            aria-label="Fermer"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
        {error ? (
          <button onClick={reload}>{error} Réessayer</button>
        ) : !j ? (
          <SimpleSkeletonComponent />
        ) : (
          <>
            <p className="font-semibold">
              {j.restaurantName} · <SmsStatusBadge status={j.status} />
            </p>
            <p className="mb-4 text-sm">{j.eventLabel}</p>
            {(j.skipReason || j.failureReason || j.failureCode) && (
              <p className="mb-4 rounded-xl bg-orange/10 p-3 text-sm">
                {formatSmsDiagnostic(
                  j.skipReason || j.failureReason || j.failureCode,
                )}{" "}
                {j.failureCode}
              </p>
            )}
            <Group
              title="Informations"
              items={{
                Réservation: j.reservationId,
                Commande: j.orderNumber,
                Identifiant: j.takeAwayOrderId,
                Destination: j.destinationCountry,
              }}
            />
            <Group
              title={"Suivi · " + j.restaurantTimezone}
              items={{
                Création: date(j.createdAt),
                Programmation: date(j.scheduledAt),
                Traitement: date(j.processingStartedAt),
                Soumission: date(j.providerSubmissionStartedAt),
                Envoi: date(j.sentAt),
                Acceptation: date(j.acceptedAt),
                Livraison: date(j.deliveredAt),
                Échec: date(j.failedAt),
                Annulation: date(j.cancelledAt),
                Ignoré: date(j.skippedAt),
              }}
            />
            <Group
              title="Consommation"
              items={{
                Segments: j.segmentCount,
                Crédits: j.billingCredits,
                État: {
                  consumed: "Consommés",
                  reserved: "Réservés",
                  released: "Libérés",
                  none: "Aucun",
                }[j.usageState],
                Inclus: j.includedCreditsApplied,
                "Hors forfait": j.overageCredits,
                Facturation: formatSmsBillingStatus(j.stripeUsageState),
              }}
            />
            <Group
              title="Informations techniques"
              items={{
                Tentatives: j.attempts,
                "Dernière tentative": date(j.lastAttemptAt),
                "Prochaine tentative":
                  j.status === "scheduled" ? date(j.nextAttemptAt) : null,
                Prestataire: j.provider,
                "Dernier contrôle": date(j.providerStatusLastCheckedAt),
                "ID prestataire": j.providerMessageId,
                Référence: j.providerReference,
                Job: j._id,
                Événement: j.eventId,
                "Premier essai Stripe": date(j.stripeUsageFirstAttemptAt),
                "Transmission Stripe": date(j.stripeUsageReportedAt),
              }}
            />
          </>
        )}
      </div>
    </dialog>
  );
}
