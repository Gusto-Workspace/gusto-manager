export const STATUS_LABELS = {
  pending: "En attente",
  confirmed: "Confirmée",
  preparing: "En préparation",
  ready: "Prête",
  out_for_delivery: "En livraison",
  completed: "Terminée",
  canceled: "Annulée",
  rejected: "Refusée",
};

export const STATUS_ORDER = [
  "pending",
  "confirmed",
  "preparing",
  "ready",
  "out_for_delivery",
  "completed",
  "canceled",
  "rejected",
];

export const NEXT_STATUS = {
  pending: ["confirmed", "rejected"],
  confirmed: ["preparing", "canceled"],
  preparing: ["ready", "canceled"],
  ready: ["completed", "out_for_delivery", "canceled"],
  out_for_delivery: ["completed", "canceled"],
};

export const STATUS_UI = {
  pending: {
    color: "#93C5FD",
    tone: "border-[#93C5FD] bg-[#93C5FD26] text-[#1D4ED8]",
  },
  confirmed: {
    color: "#22C55E",
    tone: "border-[#22C55E99] bg-[#22C55E26] text-[#16A34A]",
  },
  preparing: {
    color: "#634fd2",
    tone: "border-violet/20 bg-violet/10 text-violet",
  },
  ready: {
    color: "#f59e0b",
    tone: "border-[#f59e0b33] bg-[#f59e0b1a] text-[#b45309]",
  },
  out_for_delivery: {
    color: "#0ea5e9",
    tone: "border-[#0ea5e933] bg-[#0ea5e91a] text-[#0369a1]",
  },
  completed: {
    color: "#94A3B8",
    tone: "border-[#94A3B899] bg-[#94A3B826] text-[#64748B]",
  },
  canceled: {
    color: "#ff7664",
    tone: "border-red/20 bg-red/10 text-red",
  },
  rejected: {
    color: "#ff7664",
    tone: "border-red/20 bg-red/10 text-red",
  },
};

export const inputClass =
  "h-11 w-full rounded-xl border bg-white px-3 text-sm outline-none transition focus:border-blue/50 focus:ring-2 focus:ring-blue/15";

export function fieldClass(hasError) {
  return `${inputClass} ${
    hasError
      ? "border-red focus:border-red focus:ring-red/15"
      : "border-darkBlue/10"
  }`;
}

export function toMoney(value) {
  return `${Number(value || 0).toFixed(2)} €`;
}

export function getPaymentSummary(order) {
  if (order.paymentMethod !== "online") {
    return order.fulfillmentMode === "delivery" ? "À la livraison" : "Au retrait";
  }
  if (order.paymentStatus === "refunded") return "Remboursé";
  if (
    order.paymentStatus === "paid" &&
    ["canceled", "rejected"].includes(order.status)
  ) {
    return order.stripeRefundStatus === "failed"
      ? "Remboursement échoué"
      : "Remboursement en cours";
  }
  if (order.refundedAmountCents > 0) return "Partiellement remboursé";
  if (order.paymentStatus === "paid") return "Payée en ligne";
  return "Paiement en ligne en attente";
}

export function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

export function toDateKey(dateInput) {
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

export function formatTime(dateInput) {
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return "--:--";
  return d.toLocaleTimeString("fr-FR", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function normalizeForMatch(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

export function groupCatalogItems(items, categories = []) {
  const ranks = new Map();
  const categoryRanks = new Map();
  for (const category of categories) {
    categoryRanks.set(normalizeForMatch(category.name), categoryRanks.size);
    for (const section of [category, ...(category.subCategories || [])]) {
      for (const dish of section.dishes || []) {
        ranks.set(String(dish._id || dish), { index: ranks.size, name: category.name });
      }
    }
  }
  const source = (item) => item.sourceType === "dish" && ranks.get(String(item.sourceItemId));
  const groups = new Map();
  for (const item of items) {
    const name = source(item)?.name || getCatalogCategoryName(item);
    const key = normalizeForMatch(name);
    if (!groups.has(key)) groups.set(key, {
      name, items: [], rank: name === "Menus" ? -1 : categoryRanks.get(key) ?? Infinity,
    });
    groups.get(key).items.push(item);
  }
  for (const group of groups.values()) {
    group.items.sort((a, b) => (source(a)?.index ?? Infinity) - (source(b)?.index ?? Infinity));
  }
  return [...groups.values()].sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, "fr"));
}

export function getCatalogCategoryName(item) {
  if (item?.sourceType === "menu") return "Menus";
  return String(item?.categoryName || "À emporter").trim() || "À emporter";
}

export function getStatusTone(status) {
  return (
    STATUS_UI[status]?.tone ||
    "border-darkBlue/10 bg-darkBlue/5 text-darkBlue/70"
  );
}

export function getStatusColor(status) {
  return STATUS_UI[status]?.color || "#131e36";
}

export function buildMonthGrid(currentMonth, orders, searchTerm = "") {
  const start = new Date(
    currentMonth.getFullYear(),
    currentMonth.getMonth(),
    1,
  );
  const end = new Date(
    currentMonth.getFullYear(),
    currentMonth.getMonth() + 1,
    0,
  );
  const firstWeekday = (start.getDay() + 6) % 7;
  const lastWeekday = end.getDay();
  const trailing = (7 - ((lastWeekday + 6) % 7) - 1 + 7) % 7;
  const gridStart = new Date(start);
  gridStart.setDate(start.getDate() - firstWeekday);
  const gridEnd = new Date(end);
  gridEnd.setDate(end.getDate() + trailing);

  const q = normalizeForMatch(searchTerm);
  const days = [];
  for (
    let cursor = new Date(gridStart);
    cursor <= gridEnd;
    cursor.setDate(cursor.getDate() + 1)
  ) {
    const date = new Date(cursor);
    const key = toDateKey(date);
    const dayOrders = orders.filter(
      (order) => toDateKey(order.scheduledFor) === key,
    );
    const matched = q
      ? dayOrders.filter((order) =>
          normalizeForMatch(
            `${order.orderNumber} ${order.customerFirstName} ${order.customerLastName} ${order.customerPhone} ${order.customerEmail}`,
          ).includes(q),
        )
      : dayOrders;
    const byStatus = {};
    matched.forEach((order) => {
      byStatus[order.status] = (byStatus[order.status] || 0) + 1;
    });
    days.push({
      key,
      date,
      inMonth: date.getMonth() === currentMonth.getMonth(),
      total: matched.length,
      byStatus,
      orders: matched,
    });
  }
  return days;
}

export function getDeliveryZoneForm(zone = {}, index = 0) {
  const zipCodes = Array.isArray(zone.zipCodes)
    ? zone.zipCodes.map((zip) => String(zip || "").trim()).filter(Boolean)
    : String(zone.zipCodesText || "")
        .split(",")
        .map((zip) => zip.trim())
        .filter(Boolean);

  return {
    localId: String(zone._id || `zone-${index}-${zone.name || "new"}`),
    _id: zone._id || "",
    name: zone.name || "",
    zipCodes,
    zipCodeDraft: "",
    zipCodesText: zipCodes.join(", "),
    fee: zone.fee ?? 0,
    minimumOrder: zone.minimumOrder ?? 0,
    estimatedMinutes: zone.estimatedMinutes ?? 30,
    active: zone.active !== false,
  };
}

export function normalizeZipCodes(zipCodes) {
  return Array.isArray(zipCodes)
    ? zipCodes.map((zip) => String(zip || "").trim()).filter(Boolean)
    : String(zipCodes || "")
        .split(",")
        .map((zip) => zip.trim())
        .filter(Boolean);
}

export function buildDeliveryZonesPayload(zones) {
  return (zones || [])
    .map((zone) => {
      const zipCodes = Array.isArray(zone.zipCodes)
        ? normalizeZipCodes(zone.zipCodes)
        : normalizeZipCodes(zone.zipCodesText);

      return {
        _id: zone._id || undefined,
        name: String(zone.name || "").trim() || "Zone de livraison",
        zipCodes,
        fee: Number(zone.fee || 0),
        minimumOrder: Number(zone.minimumOrder || 0),
        estimatedMinutes: Number(zone.estimatedMinutes || 30),
        active: zone.active !== false,
      };
    })
    .filter((zone) => zone.zipCodes.length > 0);
}
