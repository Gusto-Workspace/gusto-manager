// routes/customers.routes.js
const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");
const {normalizeCompany} = require("../services/customers/company.service");
const customerExport = require("../services/customers/customer-export.service");

// MIDDLEWARE
const authenticateToken = require("../middleware/authentificate-token");
const {
  authorizeRestaurantAccess,
  userCanAccessRestaurant,
} = require("../middleware/authorize-restaurant-access");

// MODELS
const RestaurantModel = require("../models/restaurant.model");
const CustomerModel = require("../models/customer.model");
const ReservationModel = require("../models/reservation.model");
const TakeAwayOrderModel = require("../models/take-away-order.model");
const { isRestaurantOrderVisible } = require("../services/take-away/take-away-visibility.service");

function reservationPhonePrefixes(value) {
  const raw = String(value || "").trim();
  if (!/^[\d+().\s-]+$/.test(raw)) return [];
  let digits = raw.replace(/\D/g, "");
  if (!digits) return [];
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (!digits) return ["00", "+"];
  const prefixes = new Set([digits, `+${digits}`]);
  if (!digits.startsWith("0")) prefixes.add(`00${digits}`);
  if (digits.startsWith("0")) {
    prefixes.add(`33${digits.slice(1)}`);
    prefixes.add(`+33${digits.slice(1)}`);
    prefixes.add(`0033${digits.slice(1)}`);
  } else if (digits.startsWith("33") && digits.length > 2) {
    prefixes.add(`0${digits.slice(2)}`);
  }
  return [...prefixes];
}

function reservationNamePattern(value) {
  const accents = {
    a: "[aàáâãäåā]", c: "[cçćč]", e: "[eéèêëēėę]",
    i: "[iíìîïī]", n: "[nñń]", o: "[oóòôõöøō]",
    s: "[sśš]", u: "[uúùûüū]", y: "[yýÿ]", z: "[zźž]",
  };
  return Array.from(normalize(value), (character) => accents[character] || escapeRegex(character)).join("");
}

// Reservation staff can search the same customer file without access to the CRM.
router.get(
  "/restaurants/:id/reservation-customers",
  authenticateToken,
  authorizeRestaurantAccess({ paramName: "id", requiredOption: "reservations" }),
  async (req, res) => {
    try {
      const q = normalize(req.query.query);
      const phonePrefixes = reservationPhonePrefixes(q);
      const field = String(req.query.field || "");
      if (field && !["firstName", "lastName", "email", "phone"].includes(field)) {
        return res.status(400).json({ message: "Invalid search field" });
      }
      if (q.length < 2 && !phonePrefixes.length) return res.json({ customers: [] });
      const escaped = escapeRegex(q);
      const phoneConditions = phonePrefixes.map((prefix) => ({ phoneNorm: { $regex: `^${escapeRegex(prefix)}`, $options: "i" } }));
      let conditions;
      if (field === "firstName" || field === "lastName") {
        conditions = [{ [field]: { $regex: reservationNamePattern(q), $options: "i" } }];
      } else if (field === "email") {
        conditions = [{ emailNorm: { $regex: escaped, $options: "i" } }];
      } else if (field === "phone") {
        conditions = phoneConditions;
      } else {
        conditions = [
          { firstName: { $regex: escaped, $options: "i" } },
          { lastName: { $regex: escaped, $options: "i" } },
          { emailNorm: { $regex: `^${escaped}`, $options: "i" } },
          ...phoneConditions,
        ];
      }
      if (!conditions.length) return res.json({ customers: [] });
      const customers = await CustomerModel.find({
        restaurant_id: req.params.id,
        $or: conditions,
      }).select("firstName lastName email phone").limit(10).lean();
      return res.json({ customers });
    } catch (error) {
      return res.status(500).json({ message: "Internal server error" });
    }
  },
);

router.use(
  "/restaurants/:id/customers",
  authenticateToken,
  authorizeRestaurantAccess({
    paramName: "id",
    requiredOptionsAny: ["customers", "take_away"],
  }),
);

async function getCustomerAccessSource(req) {
  if (req.customerAccessSource) return req.customerAccessSource;
  const restaurant = req.authorizedRestaurant;
  if (
    restaurant?.options?.customers === true &&
    (await userCanAccessRestaurant({...req.user, options: undefined}, restaurant, {
      requiredOption: "customers",
    }))
  ) {
    return "all";
  }
  if (
    restaurant?.options?.take_away === true &&
    (await userCanAccessRestaurant(req.user, restaurant, {
      requiredOption: "take_away",
    }))
  ) {
    return "take_away";
  }
  return "";
}

router.use("/restaurants/:id/customers", async (req, res, next) => {
  try {
    const accessSource = await getCustomerAccessSource(req);
    if (!accessSource) return res.status(403).json({ message: "Forbidden" });
    req.customerAccessSource = accessSource;
    return next();
  } catch (error) {
    return res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/restaurants/:id/customers/export", async (req, res, next) => {
  if (req.customerAccessSource !== "all") return res.sendStatus(403);
  res.set("Cache-Control", "private, no-store");
  const { format, filters, columns } = req.body || {};
  try {
    const { filter, criteria } = customerExport.selection(
      req.params.id,
      filters,
    );
    if (format === "preview") {
      return res.json({
        count: await CustomerModel.countDocuments(filter),
        columns: customerExport.columns,
        tags: customerExport.tags,
        sources: customerExport.sources,
      });
    }
    if (!["xlsx", "pdf"].includes(format)) return res.sendStatus(400);
    customerExport.rowsFor([], columns);
    const customers = await CustomerModel.find(filter)
      .select(
        "lastName firstName companyName email phone tags stats.reservationsTotal stats.reservationsCanceled lastReservationAt createdAt",
      )
      .sort({ lastName: 1, firstName: 1, _id: 1 })
      .lean();
    if (!customers.length)
      return res.status(422).json({ message: "Aucun client sélectionné." });
    const rows = customerExport.rowsFor(customers, columns);
    res.attachment("clients." + format);
    if (format === "xlsx") return res.send(customerExport.workbook(rows));
    const restaurant = await RestaurantModel.findById(req.params.id)
      .select("name")
      .lean();
    return customerExport.pdf(rows, restaurant.name, criteria, res);
  } catch (error) {
    if (error instanceof RangeError && !res.headersSent)
      return res.status(400).json({ message: "Sélection invalide." });
    return next(error);
  }
});

router.use("/restaurants/:id/customers/:customerId", async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(String(req.params.customerId))) {
      return next();
    }
    if ((await getCustomerAccessSource(req)) !== "take_away") return next();
    const customer = await CustomerModel.findOne({
      _id: req.params.customerId,
      restaurant_id: req.params.id,
      "stats.takeAwayOrdersTotal": { $gt: 0 },
    })
      .select("_id")
      .lean();
    if (!customer) return res.status(403).json({ message: "Forbidden" });
    return next();
  } catch (error) {
    return res.status(500).json({ message: "Internal server error" });
  }
});

/* ---------------------------------------------------------
   Helpers
--------------------------------------------------------- */

// ✅ normalize search input (lowercase + trim + remove accents)
function normalize(str) {
  return String(str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

function toInt(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function isValidObjectId(mongooseLib, id) {
  return mongooseLib.Types.ObjectId.isValid(String(id));
}

// ✅ avoid regex injection + improve perf predictability
function escapeRegex(s) {
  return String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Filtre purchasesGiftCards (embed) sur un customerId + pagination.
 * (Pour le moment on fait ça en mémoire. Plus tard, collection dédiée si besoin.)
 */
function pickGiftPurchasesForCustomer(restaurantDoc, customerId, page, limit) {
  const list = Array.isArray(restaurantDoc?.purchasesGiftCards)
    ? restaurantDoc.purchasesGiftCards
    : [];

  const filtered = list
    .filter((p) => String(p?.customer || "") === String(customerId))
    .sort(
      (a, b) =>
        new Date(b?.created_at).getTime() - new Date(a?.created_at).getTime(),
    );

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(Math.max(1, page), totalPages);

  const start = (safePage - 1) * limit;
  const items = filtered.slice(start, start + limit);

  return { items, page: safePage, totalPages, total };
}

function normalizeReservationHistoryTime(value) {
  return String(value || "")
    .trim()
    .replace(/h/i, ":");
}

function getReservationHistorySortValue(item) {
  const dateValue = item?.reservationDate;
  const timeValue = normalizeReservationHistoryTime(item?.reservationTime);
  const datePart =
    dateValue instanceof Date
      ? dateValue.toISOString().slice(0, 10)
      : String(dateValue || "").slice(0, 10);

  if (!datePart) return 0;

  const timestamp = new Date(
    `${datePart}T${timeValue || "00:00"}:00`,
  ).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function pickReservationHistoryForCustomer(customerDoc, page, limit) {
  const list = Array.isArray(customerDoc?.lastReservations)
    ? customerDoc.lastReservations
    : [];

  const seen = new Set();
  const filtered = list
    .slice()
    .sort(
      (a, b) =>
        getReservationHistorySortValue(b) - getReservationHistorySortValue(a),
    )
    .reduce((items, item) => {
      const reservationId = String(item?.reservationId || item?._id || "");
      const fallbackKey = [
        item?.reservationDate || "",
        item?.reservationTime || "",
        item?.numberOfGuests || "",
        item?.status || "",
      ].join("|");
      const key = reservationId || fallbackKey;

      if (key && seen.has(key)) return items;
      if (key) seen.add(key);

      items.push({
        _id: item?._id || item?.reservationId || undefined,
        reservationId: item?.reservationId || item?._id || undefined,
        reservationDate: item?.reservationDate || null,
        reservationTime: item?.reservationTime || "",
        numberOfGuests: item?.numberOfGuests || 0,
        status: item?.status || "",
      });

      return items;
    }, []);

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(Math.max(1, page), totalPages);

  const start = (safePage - 1) * limit;
  const items = filtered.slice(start, start + limit);

  return { items, page: safePage, totalPages, total };
}

function pickTakeAwayHistoryForCustomer(customerDoc, page, limit) {
  const list = Array.isArray(customerDoc?.lastTakeAwayOrders)
    ? customerDoc.lastTakeAwayOrders
    : [];
  const seen = new Set();
  const filtered = list
    .slice()
    .reverse()
    .reduce((items, item) => {
      const orderId = String(item?.orderId || item?._id || "");
      if (orderId && seen.has(orderId)) return items;
      if (orderId) seen.add(orderId);
      items.push({
        _id: item?.orderId || item?._id,
        orderId: item?.orderId || item?._id,
        orderNumber: item?.orderNumber || "",
        fulfillmentMode: item?.fulfillmentMode || "pickup",
        scheduledFor: item?.scheduledFor || null,
        status: item?.status || "",
        paymentStatus: item?.paymentStatus || "",
        total: Number(item?.total || 0),
        itemCount: Number(item?.itemCount || 0),
      });
      return items;
    }, [])
    .sort(
      (a, b) =>
        new Date(b?.scheduledFor || 0).getTime() -
        new Date(a?.scheduledFor || 0).getTime(),
    );

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * limit;
  return {
    items: filtered.slice(start, start + limit),
    page: safePage,
    totalPages,
    total,
  };
}

function serializeTakeAwayScopedCustomer(customer = {}) {
  return {
    _id: customer._id,
    firstName: customer.firstName || "",
    lastName: customer.lastName || "",
    email: customer.email || "",
    phone: customer.phone || "",
    tags: Array.isArray(customer.tags) ? customer.tags : [],
    notes: customer.notes || "",
    stats: {
      takeAwayOrdersTotal: Number(customer.stats?.takeAwayOrdersTotal || 0),
      takeAwayOrdersCanceled: Number(
        customer.stats?.takeAwayOrdersCanceled || 0,
      ),
    },
    lastTakeAwayOrderAt: customer.lastTakeAwayOrderAt || null,
    lastActivityAt: customer.lastActivityAt || null,
    lastTakeAwayOrders: Array.isArray(customer.lastTakeAwayOrders)
      ? customer.lastTakeAwayOrders
      : [],
    createdAt: customer.createdAt,
    updatedAt: customer.updatedAt,
  };
}

/* ---------------------------------------------------------
   GET LIST CUSTOMERS
   /restaurants/:id/customers?query=&tag=&source=&page=&limit=
   source: all | reservations | gift_cards
--------------------------------------------------------- */
router.get(
  "/restaurants/:id/customers",
  authenticateToken,
  async (req, res) => {
    const restaurantId = req.params.id;

    // ✅ recommended: avoid CastError => return 400
    if (!isValidObjectId(mongoose, restaurantId)) {
      return res.status(400).json({ message: "Invalid restaurant id" });
    }

    try {
      const restaurant = await RestaurantModel.findById(restaurantId)
        .select("_id options")
        .lean();

      if (!restaurant) {
        return res.status(404).json({ message: "Restaurant not found" });
      }

      const qRaw = String(req.query.query || "");
      const q = normalize(qRaw);
      const tag = String(req.query.tag || "all");
      const accessSource = await getCustomerAccessSource(req);
      const requestedSource = String(req.query.source || "all");
      const source =
        accessSource === "take_away" ? "take_away" : requestedSource;

      const page = Math.max(1, toInt(req.query.page, 1));
      const limit = Math.min(50, Math.max(5, toInt(req.query.limit, 12)));

      const filter = { restaurant_id: restaurantId };

      // tag filter
      if (tag && tag !== "all") {
        filter.tags = tag;
      }

      // source filter basé sur stats
      if (source === "reservations") {
        filter.$expr = {
          $gt: [
            { $ifNull: ["$stats.reservationsTotal", 0] },
            { $ifNull: ["$stats.reservationsCanceled", 0] },
          ],
        };
      } else if (source === "gift_cards") {
        filter["stats.giftCardsBought"] = { $gt: 0 };
      } else if (source === "take_away") {
        filter["stats.takeAwayOrdersTotal"] = { $gt: 0 };
      }

      // search filter (safer + more index-friendly on emailNorm/phoneNorm)
      if (q) {
        const qNoSpaces = q.replace(/\s+/g, "");
        const qEsc = escapeRegex(q);
        const qNoSpacesEsc = escapeRegex(qNoSpaces);

        // ✅ PERF NOTE:
        // - On emailNorm/phoneNorm we use prefix regex ^... to be more index-friendly
        // - On firstName/lastName we keep "contains" to preserve UX (can be heavier)
        filter.$or = [
          { emailNorm: { $regex: `^${qEsc}`, $options: "i" } },
          { phoneNorm: { $regex: `^${qNoSpacesEsc}`, $options: "i" } },
          { firstName: { $regex: qEsc, $options: "i" } },
          { lastName: { $regex: qEsc, $options: "i" } },
        ];
      }

      const total = await CustomerModel.countDocuments(filter);
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const safePage = Math.min(page, totalPages);
      const skip = (safePage - 1) * limit;

      const customers = await CustomerModel.find(filter)
        .sort({ lastActivityAt: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .select(
          "firstName lastName email phone tags notes stats lastReservationAt lastGiftCardAt lastTakeAwayOrderAt lastActivityAt createdAt updatedAt" +
          (accessSource === "all" ? " companyName" : ""),
        )
        .lean();

      return res.status(200).json({
        customers,
        pagination: {
          page: safePage,
          limit,
          total,
          totalPages,
        },
      });
    } catch (error) {
      console.error("Error fetching customers list:", error);
      return res.status(500).json({ message: "Internal server error" });
    }
  },
);

/* ---------------------------------------------------------
   GET CUSTOMER DETAILS (+ history)
   /restaurants/:id/customers/:customerId
   Query:
     tab=reservations|gift_cards (optional)
     resaPage, resaLimit
     giftPage, giftLimit
--------------------------------------------------------- */
router.get(
  "/restaurants/:id/customers/:customerId",
  authenticateToken,
  async (req, res) => {
    const restaurantId = req.params.id;
    const customerId = req.params.customerId;

    // ✅ recommended: avoid CastError => return 400
    if (!isValidObjectId(mongoose, restaurantId)) {
      return res.status(400).json({ message: "Invalid restaurant id" });
    }
    if (!isValidObjectId(mongoose, customerId)) {
      return res.status(400).json({ message: "Invalid customer id" });
    }

    try {
      const restaurant = await RestaurantModel.findById(restaurantId)
        .select("_id purchasesGiftCards options")
        .lean();

      if (!restaurant) {
        return res.status(404).json({ message: "Restaurant not found" });
      }

      const customer = await CustomerModel.findOne({
        _id: customerId,
        restaurant_id: restaurantId,
      }).lean();

      if (!customer) {
        return res.status(404).json({ message: "Customer not found" });
      }

      const resaPage = Math.max(1, toInt(req.query.resaPage, 1));
      const resaLimit = Math.min(
        50,
        Math.max(5, toInt(req.query.resaLimit, 20)),
      );

      const giftPage = Math.max(1, toInt(req.query.giftPage, 1));
      const giftLimit = Math.min(
        50,
        Math.max(5, toInt(req.query.giftLimit, 20)),
      );
      const takeAwayPage = Math.max(1, toInt(req.query.takeAwayPage, 1));
      const takeAwayLimit = Math.min(
        50,
        Math.max(5, toInt(req.query.takeAwayLimit, 20)),
      );

      // ✅ Reservations history (customer mini-history, durable if reservations are auto-deleted)
      const reservations = pickReservationHistoryForCustomer(
        customer,
        resaPage,
        resaLimit,
      );

      // ✅ Gift purchases history (embed)
      const gift = pickGiftPurchasesForCustomer(
        restaurant,
        customerId,
        giftPage,
        giftLimit,
      );

      // Keep durable legacy summaries, but do not expose retained hidden orders
      // through the customer's operational history or its embedded mini-list.
      const summaries = customer.lastTakeAwayOrders || [];
      if (summaries.length) {
        const retained = await TakeAwayOrderModel.find({
          restaurant_id: restaurantId,
          _id: { $in: summaries.map((item) => item.orderId).filter(Boolean) },
        }).select("_id deletedAt paymentMethod paymentStatus paidAt").lean();
        const hiddenIds = new Set(retained.filter((order) => !isRestaurantOrderVisible(order))
          .map((order) => String(order._id)));
        customer.lastTakeAwayOrders = summaries.filter((item) => !hiddenIds.has(String(item.orderId)));
      }
      const takeAway = pickTakeAwayHistoryForCustomer(
        customer,
        takeAwayPage,
        takeAwayLimit,
      );
      const takeAwayScoped = req.customerAccessSource === "take_away";

      return res.status(200).json({
        customer: takeAwayScoped
          ? serializeTakeAwayScopedCustomer(customer)
          : customer,
        history: {
          reservations: {
            items: takeAwayScoped ? [] : reservations.items,
            pagination: {
              page: takeAwayScoped ? 1 : reservations.page,
              limit: resaLimit,
              total: takeAwayScoped ? 0 : reservations.total,
              totalPages: takeAwayScoped ? 1 : reservations.totalPages,
            },
          },
          giftCards: {
            items: takeAwayScoped ? [] : gift.items,
            pagination: {
              page: takeAwayScoped ? 1 : gift.page,
              limit: giftLimit,
              total: takeAwayScoped ? 0 : gift.total,
              totalPages: takeAwayScoped ? 1 : gift.totalPages,
            },
          },
          takeAwayOrders: {
            items: takeAway.items,
            pagination: {
              page: takeAway.page,
              limit: takeAwayLimit,
              total: takeAway.total,
              totalPages: takeAway.totalPages,
            },
          },
        },
      });
    } catch (error) {
      console.error("Error fetching customer details:", error);
      return res.status(500).json({ message: "Internal server error" });
    }
  },
);

/* ---------------------------------------------------------
   UPDATE CUSTOMER (identity/tags/notes)
   /restaurants/:id/customers/:customerId
   body: { firstName, lastName, email, phone, tags, notes }
--------------------------------------------------------- */
router.put(
  "/restaurants/:id/customers/:customerId",
  authenticateToken,
  async (req, res) => {
    const restaurantId = req.params.id;
    const customerId = req.params.customerId;

    // ✅ recommended: avoid CastError => return 400
    if (!isValidObjectId(mongoose, restaurantId)) {
      return res.status(400).json({ message: "Invalid restaurant id" });
    }
    if (!isValidObjectId(mongoose, customerId)) {
      return res.status(400).json({ message: "Invalid customer id" });
    }

    const { firstName, lastName, email, phone, tags, notes } = req.body || {};

    try {
      const customer = await CustomerModel.findOne({
        _id: customerId,
        restaurant_id: restaurantId,
      });

      if (!customer) {
        return res.status(404).json({ message: "Customer not found" });
      }

      const previousPhone = require("../services/callsense/callsense-core.service").normalizePhone(customer.phone);
      // update champs (sans forcer)
      if (typeof firstName === "string") customer.firstName = firstName;
      if (typeof lastName === "string") customer.lastName = lastName;
      if (Object.hasOwn(req.body, "companyName")) {
        if (req.customerAccessSource !== "all") return res.sendStatus(403);
        try {
          customer.companyName = normalizeCompany(req.body.companyName);
        } catch (error) {
          return res.status(400).json({message:error.message});
        }
      }
      if (typeof email === "string") customer.email = email;
      if (typeof phone === "string") customer.phone = phone;

      if (Array.isArray(tags)) {
        // sécurité: uniquement strings uniques
        customer.tags = Array.from(
          new Set(tags.map((x) => String(x || "").trim()).filter(Boolean)),
        );
      }

      if (typeof notes === "string") customer.notes = notes;

      // pre-save recalc emailNorm/phoneNorm + index unique
      await customer.save();
      require("../services/shared/sse-bus.service").broadcastToRestaurant(String(restaurantId), { type: "callsense_customer_changed", restaurantId: String(restaurantId), phones: [...new Set([previousPhone, require("../services/callsense/callsense-core.service").normalizePhone(customer.phone)].filter(Boolean))] });

      const updatedCustomer = customer.toObject();
      if (req.customerAccessSource !== "all") delete updatedCustomer.companyName;
      return res.status(200).json({ customer: updatedCustomer });
    } catch (error) {
      // cas typique: unique index conflict (emailNorm/phoneNorm déjà utilisé)
      if (String(error?.code) === "11000") {
        return res.status(409).json({
          message:
            "Email ou téléphone déjà utilisé par un autre client. Vérifie la fiche existante.",
        });
      }

      console.error("Error updating customer:", error);
      return res.status(500).json({ message: "Internal server error" });
    }
  },
);

/* ---------------------------------------------------------
   DELETE CUSTOMER
   /restaurants/:id/customers/:customerId

   ⚠️ On “délie” les refs (reservations + purchasesGiftCards),
      puis on supprime le doc Customer.
--------------------------------------------------------- */
router.delete(
  "/restaurants/:id/customers/:customerId",
  authenticateToken,
  async (req, res) => {
    const restaurantId = req.params.id;
    const customerId = req.params.customerId;

    if (!isValidObjectId(mongoose, restaurantId)) {
      return res.status(400).json({ message: "Invalid restaurant id" });
    }
    if (!isValidObjectId(mongoose, customerId)) {
      return res.status(400).json({ message: "Invalid customer id" });
    }

    try {
      const customer = await CustomerModel.findOne({
        _id: customerId,
        restaurant_id: restaurantId,
      }).lean();

      if (!customer) {
        return res.status(404).json({ message: "Customer not found" });
      }

      // 1) délier reservations (évite orphelins)
      await ReservationModel.updateMany(
        { restaurant_id: restaurantId, customer: customerId },
        { $set: { customer: null } },
      );

      // 2) délier purchasesGiftCards embed
      await RestaurantModel.updateOne(
        { _id: restaurantId },
        { $set: { "purchasesGiftCards.$[p].customer": null } },
        {
          arrayFilters: [{ "p.customer": customerId }],
        },
      );

      // 3) supprimer la fiche
      await CustomerModel.deleteOne({ _id: customerId });
      require("../services/shared/sse-bus.service").broadcastToRestaurant(String(restaurantId), { type: "callsense_customer_changed", restaurantId: String(restaurantId), phones: [require("../services/callsense/callsense-core.service").normalizePhone(customer.phone)].filter(Boolean) });

      return res.status(200).json({ ok: true });
    } catch (error) {
      console.error("Error deleting customer:", error);
      return res.status(500).json({ message: "Internal server error" });
    }
  },
);

module.exports = router;
module.exports.getCustomerAccessSource = getCustomerAccessSource;
