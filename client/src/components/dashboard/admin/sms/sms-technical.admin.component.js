import { useState } from "react";
import axios from "axios";
import { RefreshCw, Loader2, Pencil, Plus, X } from "lucide-react";
import EditDestinationPolicyAdminComponent from "./edit-destination-policy.admin.component";
import EditSenderIdAdminComponent from "./edit-sender-id.admin.component";
import SenderStatusModalAdminComponent from "./sender-status-modal.admin.component";
import { getSmsCountryName } from "../../../../_assets/utils/sms-country-labels";

export default function SmsTechnical({ resource, senders }) {
  const data = resource.data;
  const setData = resource.update;
  const eligibleRestaurants = data.eligibleRestaurants || [];
  const [editingPolicy, setEditingPolicy] = useState(null);
  const [updatingSender, setUpdatingSender] = useState("");
  const [senderError, setSenderError] = useState("");
  const [senderAction, setSenderAction] = useState(null);
  const [editingSender, setEditingSender] = useState(null);
  const [verifyingSender, setVerifyingSender] = useState("");
  const [senderFeedback, setSenderFeedback] = useState(null);

  function openSenderAction(sender, status) {
    setSenderError("");
    setSenderAction({ sender, status });
  }

  function applySenderResult(restaurantId, result, restaurant = {}) {
    if (!result?.sender) return;
    setData((current) => ({
      ...current,
      eligibleRestaurants: eligibleRestaurants.filter(
        (item) => String(item.restaurantId) !== String(restaurantId),
      ),
      senders: current.senders.some(
        (sender) => String(sender.restaurantId) === String(restaurantId),
      )
        ? current.senders.map((sender) =>
            String(sender.restaurantId) === String(restaurantId)
              ? { ...sender, ...result.sender }
              : sender,
          )
        : [
            ...current.senders,
            { ...restaurant, restaurantId, ...result.sender },
          ],
    }));
    setSenderFeedback(
      result.verification?.status === "unavailable"
        ? {
            type: "warning",
            message:
              result.verification.message ||
              "Sender ID enregistré, mais la vérification smsmode n’a pas pu être effectuée.",
          }
        : null,
    );
  }

  function closeSenderAction() {
    if (updatingSender) return;
    setSenderError("");
    setSenderAction(null);
  }

  async function updateSenderStatus() {
    if (!senderAction?.sender || !senderAction?.status) return;
    const { sender, status } = senderAction;

    setUpdatingSender(`${sender.restaurantId}:${status}`);
    setSenderError("");
    try {
      const token = localStorage.getItem("admin-token");
      const { data: result } = await axios.put(
        `${process.env.NEXT_PUBLIC_API_URL}/admin/restaurants/${sender.restaurantId}/sms-sender`,
        { status },
        { headers: { Authorization: `Bearer ${token}` } },
      );
      applySenderResult(sender.restaurantId, result);
      setSenderAction(null);
    } catch (requestError) {
      setSenderError(
        requestError?.response?.data?.message ||
          "Impossible de mettre à jour le Sender ID.",
      );
    } finally {
      setUpdatingSender("");
    }
  }

  async function verifySender(sender) {
    setVerifyingSender(String(sender.restaurantId));
    setSenderFeedback(null);
    try {
      const token = localStorage.getItem("admin-token");
      const { data: result } = await axios.post(
        `${process.env.NEXT_PUBLIC_API_URL}/admin/restaurants/${sender.restaurantId}/sms-sender/verify`,
        {},
        { headers: { Authorization: `Bearer ${token}` } },
      );
      applySenderResult(sender.restaurantId, result);
    } catch (requestError) {
      setSenderFeedback({
        type: "error",
        message:
          requestError?.response?.data?.message ||
          "Impossible de vérifier le Sender ID chez smsmode.",
      });
    } finally {
      setVerifyingSender("");
    }
  }

  return (
    <>
      {senders ? (
        <div className="overflow-x-auto rounded-2xl bg-white p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="font-semibold">
              Expéditeurs ·{" "}
              {data.senders?.filter((s) => s.status === "pending").length} en
              attente
            </h2>
            <button
              type="button"
              onClick={() => setEditingSender({ restaurantId: "", value: "" })}
              disabled={!eligibleRestaurants.length}
              className="inline-flex items-center gap-2 rounded-xl border border-darkBlue/15 px-3 py-2 text-sm disabled:opacity-50"
            >
              <Plus className="size-4" />
              Ajouter un Sender ID
            </button>
          </div>
          {!eligibleRestaurants.length ? (
            <p className="mb-3 text-xs text-darkBlue/55">
              Aucun restaurant abonné aux SMS sans Sender ID.
            </p>
          ) : null}
          {senderFeedback ? (
            <p
              className={`mb-3 rounded-xl border px-3 py-2 text-sm ${
                senderFeedback.type === "error"
                  ? "border-red/20 bg-red/10 text-red"
                  : "border-orange/20 bg-orange/10 text-darkBlue/70"
              }`}
            >
              {senderFeedback.message}
            </p>
          ) : null}
          {data.senders.length ? (
            <table className="min-w-full text-left text-xs">
              <thead>
                <tr className="border-b">
                  <th className="p-2">Restaurant</th>
                  <th className="p-2">Sender ID</th>
                  <th className="p-2">Statut</th>
                  <th className="p-2">Module SMS</th>
                  <th className="p-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.senders.map((sender) => {
                  const isRejecting =
                    updatingSender === `${sender.restaurantId}:rejected`;
                  const isVerifying =
                    verifyingSender === String(sender.restaurantId);
                  const isUpdating = isRejecting || isVerifying;
                  const configured = Boolean(sender.value);
                  const isPending = configured && sender.status === "pending";
                  const statusLabel = !configured
                    ? "Non configuré"
                    : sender.status === "approved"
                      ? "Approuvé"
                      : sender.status === "rejected"
                        ? "Rejeté"
                        : "À créer chez smsmode";
                  return (
                    <tr
                      key={sender.restaurantId}
                      className="border-b border-darkBlue/5"
                    >
                      <td className="p-2">{sender.restaurantName}</td>
                      <td className="p-2 font-medium">{sender.value || "—"}</td>
                      <td className="p-2">
                        <span>{statusLabel}</span>
                        {isPending ? (
                          <span className="mt-1 block max-w-56 text-[11px] text-darkBlue/50">
                            Ce Sender ID n’est pas encore disponible chez
                            smsmode.
                          </span>
                        ) : null}
                      </td>
                      <td className="p-2">
                        {sender.moduleActive ? "Actif" : "Inactif"}
                      </td>
                      <td className="p-2">
                        <div className="flex flex-wrap justify-end gap-2">
                          <button
                            type="button"
                            disabled={isUpdating}
                            onClick={() => setEditingSender(sender)}
                            className="inline-flex items-center gap-1 rounded-lg border border-darkBlue/15 px-2.5 py-1.5 font-medium hover:bg-darkBlue/5 disabled:opacity-50"
                          >
                            <Pencil className="size-3.5" />
                            {configured ? "Modifier" : "Configurer"}
                          </button>
                          {isPending ? (
                            <>
                              <button
                                type="button"
                                disabled={isUpdating}
                                onClick={() => verifySender(sender)}
                                className="inline-flex items-center gap-1 rounded-lg border border-blue/25 px-2.5 py-1.5 font-medium text-blue hover:bg-blue/10 disabled:cursor-wait disabled:opacity-50"
                              >
                                <RefreshCw
                                  className={`size-3.5 ${isVerifying ? "animate-spin" : ""}`}
                                />
                                Vérifier chez smsmode
                              </button>
                              <button
                                type="button"
                                disabled={isUpdating}
                                onClick={() =>
                                  openSenderAction(sender, "rejected")
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-red/25 px-2.5 py-1.5 font-medium text-red hover:bg-red/10 disabled:cursor-wait disabled:opacity-50"
                              >
                                {isRejecting ? (
                                  <Loader2 className="size-3.5 animate-spin" />
                                ) : (
                                  <X className="size-3.5" />
                                )}
                                Rejeter
                              </button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-darkBlue/55">Aucun Sender ID connu.</p>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-white p-4">
          <h2 className="mb-3 font-semibold">Politiques destinations</h2>
          <table className="min-w-full text-left text-xs">
            <thead>
              <tr className="border-b">
                <th className="p-2">Pays</th>
                <th className="p-2">Active</th>
                <th className="p-2">Configuration</th>
                <th className="p-2">Sender</th>
                <th className="p-2">Crédits</th>
                <th className="p-2">Tarif HT</th>
                <th className="p-2">Revue</th>
                <th className="p-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {data.policies.map((policy) => (
                <tr key={policy._id} className="border-b border-darkBlue/5">
                  <td className="p-2 font-medium">
                    {getSmsCountryName(policy.country)}
                  </td>
                  <td className="p-2">{policy.enabled ? "Oui" : "Non"}</td>
                  <td className="p-2">
                    {policy.technicalReady ? "Prête" : "À compléter"}
                  </td>
                  <td className="p-2">{policy.senderMode || "—"}</td>
                  <td className="p-2">{policy.billingCredits}</td>
                  <td className="p-2">{policy.providerRateHt}</td>
                  <td className="p-2">
                    {policy.lastReviewedAt
                      ? new Date(policy.lastReviewedAt).toLocaleDateString(
                          "fr-FR",
                        )
                      : "-"}
                  </td>
                  <td className="p-2 text-right">
                    <button
                      type="button"
                      onClick={() => setEditingPolicy(policy)}
                      className="inline-flex items-center gap-1 rounded-lg border border-darkBlue/15 px-2.5 py-1.5 font-medium hover:bg-darkBlue/5"
                    >
                      <Pencil className="size-3.5" />
                      Modifier
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editingPolicy ? (
        <EditDestinationPolicyAdminComponent
          policy={editingPolicy}
          onClose={() => setEditingPolicy(null)}
          onSaved={async () => {
            resource.reload();
            setEditingPolicy(null);
          }}
        />
      ) : null}
      {editingSender ? (
        <EditSenderIdAdminComponent
          sender={editingSender}
          restaurants={eligibleRestaurants}
          onClose={() => setEditingSender(null)}
          onSaved={async (result, restaurant) => {
            applySenderResult(restaurant.restaurantId, result, restaurant);
            setEditingSender(null);
          }}
        />
      ) : null}
      <SenderStatusModalAdminComponent
        action={senderAction}
        error={senderError}
        loading={Boolean(updatingSender)}
        onClose={closeSenderAction}
        onConfirm={updateSenderStatus}
      />
    </>
  );
}
