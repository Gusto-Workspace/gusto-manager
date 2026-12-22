import {
  AdminListTable,
  adminListRowClass,
} from "../_shared/admin-list.component";
const columns = [
  "Restaurant",
  "Option SMS",
  "Consommation",
  "Restants",
  "Hors forfait",
  "Supplément",
].map((label, i) => ({
  label,
  className: [0, 2].includes(i) ? "w-[24%]" : "",
}));
const euros = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "EUR",
});
const date = (value) =>
  new Date(value).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
export default function SmsUsage({ usage }) {
  return (
    <AdminListTable columns={columns}>
      {usage.map((row) => {
        const {
          includedCredits: quota,
          consumedCredits: used,
          includedCreditsConsumed: included,
          overageCredits: extra,
        } = row;
        const ratio =
          quota > 0 && used != null ? Math.min(100, (used * 100) / quota) : 0;
        return (
          <tr key={row._id} className={adminListRowClass}>
            <td className="break-words font-semibold">
              {row.restaurantName}
              <small className="block text-xs font-normal text-darkBlue/60">
                {row.periodStart
                  ? date(row.periodStart) + " – " + date(row.periodEnd)
                  : "Période non renseignée"}
              </small>
            </td>
            <td>
              <span className="tablet:hidden">Option SMS · </span>
              {row.moduleActive ? "Active" : "Inactive"}
            </td>
            <td>
              <div className="flex items-center justify-between gap-1 text-xs">
                <b>
                  {used ?? "—"} {quota != null ? " / " + quota : ""} crédits
                </b>
                {extra > 0 && <b className="text-[#ac400e]">+{extra}</b>}
              </div>
              <div className="my-2 h-2 overflow-hidden rounded-full bg-darkBlue/10">
                <div
                  className={
                    "h-full rounded-full " +
                    (extra > 0
                      ? "bg-orange"
                      : ratio >= 80
                        ? "bg-orange/70"
                        : "bg-blue")
                  }
                  style={{ width: ratio + "%" }}
                />
              </div>
              {row.reservedCredits > 0 && (
                <small>{row.reservedCredits} en réserve</small>
              )}
              {used === 0 && <small>Aucune consommation</small>}
            </td>
            <td>
              <span className="tablet:hidden">Inclus restants · </span>
              {quota != null && included != null
                ? Math.max(0, quota - included)
                : "—"}
            </td>
            <td>
              <span className="tablet:hidden">Hors forfait · </span>
              {extra ?? "—"}
            </td>
            <td className={extra > 0 ? "font-semibold text-[#ac400e]" : ""}>
              <span className="tablet:hidden">Supplément · </span>
              {row.overageAmount == null
                ? "—"
                : euros.format(row.overageAmount)}
            </td>
          </tr>
        );
      })}
    </AdminListTable>
  );
}
