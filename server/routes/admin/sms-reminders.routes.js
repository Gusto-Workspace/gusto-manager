const express = require("express");
const router = express.Router();
const authenticateAdmin = require("../../middleware/authenticate-admin");
const { requireAdminRole } = require("../../middleware/authenticate-admin");
const RestaurantModel = require("../../models/restaurant.model");
const SmsJobModel = require("../../models/sms-job.model");
const SmsUsagePeriodModel = require("../../models/sms-usage-period.model");
const SmsDestinationPolicyModel = require("../../models/sms-destination-policy.model");
const {
  isSmsDestinationPolicyTechnicallyReady,
  SMS_DESTINATION_SENDER_MODES,
  syncAllFutureSmsJobs,
} = require("../../services/sms/sms-reminder.service");
const { DEFAULT_TIMEZONE } = require("../../services/sms/sms-schedule.service");
const SmsModeProvider = require("../../services/sms/smsmode-provider");
const { TAKE_AWAY_SMS_EVENTS } = require("../../services/sms/take-away-sms-settings.service");

const SENDER_ID_PATTERN = /^[A-Za-z0-9 ._-]{3,11}$/;
const ADMIN_SMS_SENDERS_QUERY = {
  "reservationsSettings.smsReminder.sender.value": {
    $type: "string",
    $regex: /\S/,
  },
};

function assertSenderCreationEligible(restaurant) {
  if (!String(restaurant.reservationsSettings?.smsReminder?.sender?.value || "").trim() && !restaurant.options?.sms_reminders) {
    const error = new Error("Le restaurant doit avoir souscrit à l’option SMS pour ajouter un Sender ID.");
    error.statusCode = 403;
    throw error;
  }
}

function resolveAdminSenderUpdate(currentSender = {}, input = {}) {
  const hasValue = Object.prototype.hasOwnProperty.call(input, "value");
  const hasStatus = Object.prototype.hasOwnProperty.call(input, "status");
  if (!hasValue && !hasStatus) {
    const error = new Error("Valeur ou statut Sender ID requis.");
    error.statusCode = 400;
    throw error;
  }

  const currentValue = String(currentSender.value || "").trim();
  const nextValue = hasValue ? String(input.value || "").trim() : currentValue;
  if (!nextValue || !SENDER_ID_PATTERN.test(nextValue)) {
    const error = new Error(
      "Le Sender ID doit contenir 3 à 11 caractères autorisés.",
    );
    error.statusCode = 400;
    throw error;
  }

  const requestedStatus = hasStatus ? String(input.status || "") : "";
  if (
    hasStatus &&
    !["pending", "approved", "rejected"].includes(requestedStatus)
  ) {
    const error = new Error("Statut Sender ID invalide.");
    error.statusCode = 400;
    throw error;
  }
  if (requestedStatus === "approved") {
    const error = new Error(
      "L’approbation nécessite une vérification auprès de smsmode.",
    );
    error.statusCode = 400;
    throw error;
  }

  const valueChanged = nextValue !== currentValue;
  return {
    value: nextValue,
    status: valueChanged
      ? "pending"
      : requestedStatus || currentSender.status || "pending",
  };
}

async function verifyConfiguredSender(restaurant, provider) {
  const sender = restaurant.reservationsSettings?.smsReminder?.sender;
  const value = String(sender?.value || "").trim();
  if (!value) {
    const error = new Error("Configurez d’abord un Sender ID.");
    error.statusCode = 400;
    throw error;
  }

  try {
    const result = await provider.senderExists(value);
    if (result?.exists) {
      sender.status = "approved";
      if (restaurant.options?.sms_reminders) {
        restaurant.reservationsSettings.smsReminder.selfServiceEligible = true;
      }
      await restaurant.save();
      return {
        sender: { value, status: "approved" },
        verification: {
          status: "verified",
          channelId: result.channelId || "",
          channelName: result.channelName || "",
        },
      };
    }
    sender.status = "pending";
    await restaurant.save();
    return {
      sender: { value, status: "pending" },
      verification: { status: "not_found" },
    };
  } catch (_) {
    sender.status = "pending";
    await restaurant.save();
    return {
      sender: { value, status: "pending" },
      verification: {
        status: "unavailable",
        message:
          "Sender ID enregistré, mais la vérification smsmode n’a pas pu être effectuée.",
      },
    };
  }
}

async function configureAdminSender(restaurant, input, provider) {
  restaurant.reservationsSettings = restaurant.reservationsSettings || {};
  restaurant.reservationsSettings.smsReminder =
    restaurant.reservationsSettings.smsReminder || {};
  const currentSender = restaurant.reservationsSettings?.smsReminder?.sender;
  const currentValue = String(currentSender?.value || "").trim();
  const sender = resolveAdminSenderUpdate(currentSender, input);
  const valueChanged = sender.value !== currentValue;
  restaurant.reservationsSettings.smsReminder.sender = sender;
  await restaurant.save();

  if (valueChanged) return verifyConfiguredSender(restaurant, provider);
  return {
    sender,
    verification: { status: "not_required" },
  };
}

async function withRestaurantNames(items = []) {
  const restaurantIds = Array.from(
    new Set(items.map((item) => String(item.restaurantId || "")).filter(Boolean)),
  );
  const restaurants = restaurantIds.length
    ? await RestaurantModel.find({ _id: { $in: restaurantIds } })
        .select("name timezone")
        .lean()
    : [];
  const restaurantsById = new Map(
    restaurants.map((restaurant) => [
      String(restaurant._id),
      restaurant,
    ]),
  );

  return items.map((item) => {
    const restaurant = restaurantsById.get(String(item.restaurantId || ""));
    return {
      ...item,
      restaurantName: restaurant?.name || "Restaurant supprimé",
      restaurantTimezone: restaurant?.timezone || DEFAULT_TIMEZONE,
    };
  });
}

function toIsoDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function serializeAdminSmsJob(job = {}) {
  return {
    ...job,
    module: String(job.type || "").startsWith("take_away_") ? "take_away" : "reservations",
    eventLabel: TAKE_AWAY_SMS_EVENTS[String(job.type || "").slice(10)]?.label || "Rappel de réservation",
    orderNumber: job.eventSnapshot?.orderNumber || "",
    scheduledAt: toIsoDate(job.scheduledAt),
    providerSubmissionStartedAt: toIsoDate(job.providerSubmissionStartedAt),
    sentAt: toIsoDate(job.sentAt),
    acceptedAt: toIsoDate(job.acceptedAt),
    deliveredAt: toIsoDate(job.deliveredAt),
    failedAt: toIsoDate(job.failedAt),
    cancelledAt: toIsoDate(job.cancelledAt),
    skippedAt: toIsoDate(job.skippedAt),
  };
}

const { DateTime } = require("luxon");
const {
  Types: { ObjectId },
} = require("mongoose");
const listFields =
  "restaurantId reservationId takeAwayOrderId type eventSnapshot.orderNumber status billingCredits usageState stripeUsageState scheduledAt processingStartedAt providerSubmissionStartedAt sentAt acceptedAt deliveredAt failedAt cancelledAt skippedAt createdAt";
const diagnosticFields =
  "failureCode failureReason skipReason attempts lastAttemptAt nextAttemptAt";

function check(valid) {
  if (!valid)
    throw Object.assign(new Error("Filtre SMS invalide."), {
      invalidFilter: true,
    });
}

function smsRead(path, read) {
  router.get("/admin/sms/" + path, authenticateAdmin, async (req, res) => {
    try {
      check(
        Object.values(req.query).every((value) => typeof value === "string"),
      );
      const data = await read(req.query, req.params);
      if (!data) return res.status(404).json({ message: "SMS introuvable." });
      res.json(data);
    } catch (error) {
      if (error.invalidFilter)
        return res.status(400).json({ message: error.message });
      console.error("SMS admin", path, error.name);
      res
        .status(500)
        .json({ message: "Impossible de charger les données SMS." });
    }
  });
}

function pagination({ page = "1", limit = "25" }) {
  check(/^[1-9]\d{0,7}$/.test(page) && /^[1-9]\d?$/.test(limit));
  return { page: +page, limit: +limit, skip: (page - 1) * limit };
}

function pageInfo({ page, limit }, total) {
  const totalPages = Math.ceil(total / limit) || 1;
  return {
    page,
    limit,
    total,
    totalPages,
    hasPrevPage: page > 1,
    hasNextPage: page < totalPages,
  };
}

function restaurantFilter({ restaurantId }) {
  if (!restaurantId) return {};
  check(ObjectId.isValid(restaurantId));
  return { restaurantId: new ObjectId(restaurantId) };
}

function dateRange({ from, to }) {
  const range = {};
  for (const [key, value] of [
    ["$gte", from],
    ["$lt", to],
  ]) {
    if (!value) continue;
    const date = DateTime.fromISO(value, { zone: DEFAULT_TIMEZONE });
    check(/^\d{4}-\d{2}-\d{2}$/.test(value) && date.isValid);
    range[key] = (key === "$lt" ? date.plus({ days: 1 }) : date).toJSDate();
  }
  check(!from || !to || from <= to);
  return range;
}

smsRead("jobs", async (q) => {
  const paging = pagination(q);
  const base = restaurantFilter(q);
  const range = dateRange(q);
  if (q.from || q.to) base.scheduledAt = range;
  check(!q.module || ["take_away", "reservations"].includes(q.module));
  if (q.module)
    base.type =
      q.module === "take_away" ? /^take_away_/ : "reservation_reminder";
  if (q.type) {
    check(SmsJobModel.schema.path("type").enumValues.includes(q.type));
    base.type = q.type;
  }
  if (q.search?.trim()) {
    const term = q.search.trim();
    check(term.length <= 128);
    base.$or = [
      { providerMessageId: term },
      { providerReference: term },
      { "eventSnapshot.orderNumber": term },
    ];
    if (ObjectId.isValid(term)) {
      for (const key of ["_id", "reservationId", "takeAwayOrderId"])
        base.$or.push({ [key]: new ObjectId(term) });
    }
  }
  if (q.incidents === "1")
    base.$and = [
      {
        $or: [
          { status: { $in: ["failed", "uncertain"] } },
          { stripeUsageState: { $in: ["failed", "uncertain"] } },
        ],
      },
    ];
  const statuses = q.statuses ?? q.status;
  const keys =
    statuses === undefined ? null : statuses.split(",").filter(Boolean);
  check(
    !keys ||
      keys.every((key) =>
        SmsJobModel.schema.path("status").enumValues.includes(key),
      ),
  );
  const query = keys ? { ...base, status: { $in: keys } } : base;
  const [jobs, groups] = await Promise.all([
    SmsJobModel.find(query)
      .sort({ createdAt: -1, _id: -1 })
      .skip(paging.skip)
      .limit(paging.limit)
      .select(listFields + (q.incidents === "1" ? " " + diagnosticFields : ""))
      .lean(),
    SmsJobModel.aggregate([
      { $match: base },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
  ]);
  const total = groups.reduce(
    (sum, g) => sum + (!keys || keys.includes(g._id) ? g.count : 0),
    0,
  );
  return {
    jobs: (await withRestaurantNames(jobs)).map(serializeAdminSmsJob),
    pagination: pageInfo(paging, total),
    statusCounts: Object.fromEntries(groups.map((g) => [g._id, g.count])),
  };
});

smsRead("jobs/:id", async (_, { id }) => {
  check(ObjectId.isValid(id));
  const job = await SmsJobModel.findById(id)
    .select(
      listFields +
        " " +
        diagnosticFields +
        " provider providerMessageId providerReference providerStatusLastCheckedAt destinationCountry stripeUsageFirstAttemptAt stripeUsageReportedAt segmentCount includedCreditsApplied overageCredits overageAmountSnapshot eventId",
    )
    .lean();
  if (!job) return null;
  return { job: serializeAdminSmsJob((await withRestaurantNames([job]))[0]) };
});

smsRead("summary", async (q) => {
  const scope = restaurantFilter(q);
  const range = dateRange(q);
  const dates = q.from || q.to ? range : { $ne: null };
  // One group per current status, even for an accepted SMS that later failed.
  const [groups, restaurants] = await Promise.all([
    SmsJobModel.aggregate([
      {
        $match: {
          ...scope,
          $or: [
            {
              status: { $in: ["accepted", "delivered"] },
              $or: [{ sentAt: dates }, { sentAt: null, acceptedAt: dates }],
            },
            { status: "scheduled", scheduledAt: dates },
            { status: "failed", failedAt: dates },
          ],
        },
      },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    RestaurantModel.find()
      .select("name options.sms_reminders")
      .sort({ name: 1 })
      .lean(),
  ]);
  const {
    accepted = 0,
    delivered = 0,
    failed = 0,
    scheduled = 0,
  } = Object.fromEntries(groups.map((g) => [g._id, g.count]));
  const sent = accepted + delivered;
  const active = restaurants.filter(
    (r) =>
      r.options?.sms_reminders &&
      (!q.restaurantId || r._id.equals(scope.restaurantId)),
  ).length;
  const names = new Map();
  for (const r of restaurants) names.set(r.name, (names.get(r.name) || 0) + 1);
  return {
    sent,
    scheduled,
    failed,
    active,
    restaurants: restaurants.map(({ _id, name }) => ({
      _id,
      name: names.get(name) > 1 ? name + " · " + _id : name,
    })),
  };
});

smsRead("usage", async (q) => {
  const paging = pagination(q);
  const scope = restaurantFilter(q);
  const now = new Date();
  const current = { periodStart: { $lte: now }, periodEnd: { $gt: now } };
  const history = q.period === "history";
  check(!q.period || ["current", "history"].includes(q.period));
  const filters = {
    active: { moduleActive: true },
    zero: { consumedCredits: 0 },
    overage: { overageCredits: { $gt: 0 } },
  };
  check(!q.state || Object.hasOwn(filters, q.state));
  const stages = [
    {
      $match: {
        ...scope,
        ...(history ? { periodEnd: { $lte: now } } : current),
      },
    },
    {
      $project: {
        restaurantId: 1,
        periodStart: 1,
        periodEnd: 1,
        includedCredits: 1,
        consumedCredits: 1,
        includedCreditsConsumed: 1,
        overageCredits: 1,
        overageAmount: 1,
        reservedCredits: 1,
      },
    },
    {
      $lookup: {
        from: RestaurantModel.collection.name,
        localField: "restaurantId",
        foreignField: "_id",
        as: "venue",
        pipeline: [{ $project: { name: 1, "options.sms_reminders": 1 } }],
      },
    },
    {
      $set: {
        restaurantName: {
          $ifNull: [{ $first: "$venue.name" }, "Restaurant supprimé"],
        },
        moduleActive: { $first: "$venue.options.sms_reminders" },
      },
    },
    { $unset: "venue" },
  ];
  if (!history)
    stages.push({
      $unionWith: {
        coll: RestaurantModel.collection.name,
        pipeline: [
          {
            $match: {
              "options.sms_reminders": true,
              ...(scope.restaurantId ? { _id: scope.restaurantId } : {}),
            },
          },
          {
            $lookup: {
              from: SmsUsagePeriodModel.collection.name,
              localField: "_id",
              foreignField: "restaurantId",
              pipeline: [
                { $match: current },
                { $limit: 1 },
                { $project: { _id: 1 } },
              ],
              as: "period",
            },
          },
          { $match: { "period.0": { $exists: false } } },
          {
            $project: {
              restaurantId: "$_id",
              restaurantName: "$name",
              moduleActive: { $literal: true },
              consumedCredits: { $literal: 0 },
              reservedCredits: { $literal: 0 },
              overageCredits: { $literal: 0 },
            },
          },
        ],
      },
    });
  if (q.state) stages.push({ $match: filters[q.state] });
  const [result] = await SmsUsagePeriodModel.aggregate([
    ...stages,
    {
      $facet: {
        usage: [
          {
            $sort: history
              ? { periodEnd: -1, _id: -1 }
              : { restaurantName: 1, _id: 1 },
          },
          { $skip: paging.skip },
          { $limit: paging.limit },
        ],
        total: [{ $count: "count" }],
      },
    },
  ]);
  return {
    usage: result.usage,
    pagination: pageInfo(paging, result.total[0]?.count || 0),
  };
});

function serializeAdminSenderRestaurant(restaurant = {}) {
  return {
    restaurantId: restaurant._id,
    restaurantName: restaurant.name,
    moduleActive: Boolean(restaurant.options?.sms_reminders),
    ...(restaurant.reservationsSettings?.smsReminder?.sender || {}),
  };
}

router.get("/admin/sms/senders", authenticateAdmin, async (_req, res) => {
  const restaurants = await RestaurantModel.find({ $or: [ADMIN_SMS_SENDERS_QUERY, { "options.sms_reminders": true }] })
    .select("name options.sms_reminders reservationsSettings.smsReminder.sender")
    .sort({ name: 1 })
    .lean();
  const items = restaurants.map(serializeAdminSenderRestaurant);
  return res.json({
    senders: items.filter((item) => String(item.value || "").trim()),
    eligibleRestaurants: items.filter((item) => item.moduleActive && !String(item.value || "").trim()),
  });
});

function serializeAdminDestinationPolicy(policy = {}) {
  const value = typeof policy.toObject === "function" ? policy.toObject() : policy;
  const serialized = { ...value };
  delete serialized.technicalStatus;
  return {
    ...serialized,
    technicalReady: isSmsDestinationPolicyTechnicallyReady(serialized),
  };
}

router.get("/admin/sms/destination-policies", authenticateAdmin, async (_req, res) => {
  const policies = await SmsDestinationPolicyModel.find().sort({ country: 1 }).lean();
  return res.json({
    policies: policies.map(serializeAdminDestinationPolicy),
  });
});

function destinationPolicyValidationError(message, code, statusCode = 400) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

function normalizeDestinationPolicyInput(country, input = {}) {
  const billingCredits = Number(input.billingCredits);
  const providerRateHt = Number(input.providerRateHt);
  const senderMode = String(input.senderMode || "").trim() || null;
  const lastReviewedAt = new Date(input.lastReviewedAt);
  const senderRegistrationRequired =
    typeof input.senderRegistrationRequired === "boolean"
      ? input.senderRegistrationRequired
      : null;
  const supportsDlr =
    typeof input.supportsDlr === "boolean" ? input.supportsDlr : null;

  if (!/^[A-Z]{2}$/.test(country)) {
    throw destinationPolicyValidationError(
      "Pays ISO2 invalide.",
      "SMS_DESTINATION_COUNTRY_INVALID",
    );
  }
  if (
    !Number.isInteger(billingCredits) ||
    billingCredits < 1 ||
    !Number.isFinite(providerRateHt) ||
    providerRateHt < 0 ||
    Number.isNaN(lastReviewedAt.getTime())
  ) {
    throw destinationPolicyValidationError(
      "Politique tarifaire SMS incomplète.",
      "SMS_DESTINATION_PRICING_INCOMPLETE",
    );
  }
  if (
    senderMode !== null &&
    !SMS_DESTINATION_SENDER_MODES.includes(senderMode)
  ) {
    throw destinationPolicyValidationError(
      "Mode d’envoi SMS invalide.",
      "SMS_DESTINATION_SENDER_MODE_INVALID",
    );
  }

  const update = {
    country,
    enabled: Boolean(input.enabled),
    provider: "smsmode",
    senderMode,
    senderRegistrationRequired,
    supportsDlr,
    providerRateHt,
    billingCredits,
    fallbackSender: String(input.fallbackSender || "").trim(),
    lastReviewedAt,
  };
  if (
    update.enabled &&
    !isSmsDestinationPolicyTechnicallyReady(update)
  ) {
    throw destinationPolicyValidationError(
      "Cette destination ne peut pas être activée tant que sa configuration technique n’est pas prête.",
      "SMS_DESTINATION_NOT_READY",
      409,
    );
  }
  return update;
}

router.put("/admin/sms/destination-policies/:country", authenticateAdmin, requireAdminRole, async (req, res) => {
  const country = String(req.params.country || "").trim().toUpperCase();
  let update;
  try {
    update = normalizeDestinationPolicyInput(country, req.body || {});
  } catch (error) {
    return res.status(error.statusCode || 400).json({
      code: error.code,
      message: error.message,
    });
  }
  const policy = await SmsDestinationPolicyModel.findOneAndUpdate(
    { country },
    { $set: update },
    { upsert: true, new: true, runValidators: true },
  );
  await syncAllFutureSmsJobs({ force: true });
  return res.json({
    policy: serializeAdminDestinationPolicy(policy),
  });
});

router.put("/admin/restaurants/:id/sms-sender", authenticateAdmin, requireAdminRole, async (req, res) => {
  try {
    const restaurant = await RestaurantModel.findById(req.params.id);
    if (!restaurant) return res.status(404).json({ message: "Restaurant not found" });
    const input = req.body || {};
    if (Object.prototype.hasOwnProperty.call(input, "value")) {
      assertSenderCreationEligible(restaurant);
      const result = await configureAdminSender(
        restaurant,
        input,
        new SmsModeProvider(),
      );
      return res.json(result);
    }
    const sender = resolveAdminSenderUpdate(
      restaurant.reservationsSettings?.smsReminder?.sender,
      input,
    );
    restaurant.reservationsSettings.smsReminder.sender = sender;
    await restaurant.save();
    return res.json({ sender, verification: { status: "not_required" } });
  } catch (error) {
    return res.status(Number(error?.statusCode || 500)).json({
      message: error?.message || "Internal server error",
    });
  }
});

router.post("/admin/restaurants/:id/sms-sender/verify", authenticateAdmin, requireAdminRole, async (req, res) => {
  try {
    const restaurant = await RestaurantModel.findById(req.params.id);
    if (!restaurant) return res.status(404).json({ message: "Restaurant not found" });
    return res.json(
      await verifyConfiguredSender(restaurant, new SmsModeProvider()),
    );
  } catch (error) {
    return res.status(Number(error?.statusCode || 500)).json({
      message: error?.message || "Internal server error",
    });
  }
});

module.exports = router;
module.exports.ADMIN_SMS_SENDERS_QUERY = ADMIN_SMS_SENDERS_QUERY;
module.exports.configureAdminSender = configureAdminSender;
module.exports.resolveAdminSenderUpdate = resolveAdminSenderUpdate;
module.exports.normalizeDestinationPolicyInput = normalizeDestinationPolicyInput;
module.exports.serializeAdminDestinationPolicy = serializeAdminDestinationPolicy;
module.exports.serializeAdminSenderRestaurant = serializeAdminSenderRestaurant;
module.exports.serializeAdminSmsJob = serializeAdminSmsJob;
module.exports.verifyConfiguredSender = verifyConfiguredSender;
module.exports.assertSenderCreationEligible = assertSenderCreationEligible;
