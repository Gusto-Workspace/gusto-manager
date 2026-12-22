const mongoose = require("mongoose");
const { orderedNews } = require("../services/shared/news-publication.service");
const { normalizeReservationOrigin } = require("../services/reservations/reservation-origin.service");
const {
  DEFAULT_SMS_TEMPLATE,
} = require("../services/sms/sms-message.service");

const addressSchema = new mongoose.Schema({
  line1: { type: String, required: true },
  zipCode: { type: String, required: true },
  city: { type: String, required: true },
  country: { type: String, required: true, default: "France" },
});

// Sous-schéma pour les horaires d'ouverture
const openingHoursSchema = new mongoose.Schema(
  {
    day: { type: String, required: true },
    isClosed: { type: Boolean, default: false },
    hours: [
      {
        open: { type: String },
        close: { type: String },
      },
    ],
  },
  { _id: false },
);

// Sous-schéma pour les plages de blocage
const blockedRangeSchema = new mongoose.Schema(
  {
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    allDay: { type: Boolean, default: false },
    note: { type: String, default: "" },
    source: {
      type: String,
      enum: ["quick_slot_closure"],
      default: undefined,
    },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true },
);

const tableBlockedRangeSchema = new mongoose.Schema(
  {
    tableId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    note: { type: String, default: "" },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true },
);

const floorplanObjectSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },

    type: {
      type: String,
      enum: ["table", "decor"],
      required: true,
    },

    // ===== TABLE =====
    tableRefId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },

    // ===== POSITION / SIZE =====
    x: { type: Number, default: 0 },
    y: { type: Number, default: 0 },
    w: { type: Number, default: 80 },
    h: { type: Number, default: 50 },
    r: { type: Number, default: 16 }, // pour circle
    rotation: { type: Number, default: 0 },

    // ===== DECOR =====
    decorKind: { type: String, default: "" }, // wall, bar, plant etc
    shape: {
      type: String,
      enum: ["rect", "circle", "line"],
      default: "rect",
    },

    // pour lines
    points: { type: [Number], default: [] },

    // style custom (optionnel)
    style: { type: mongoose.Schema.Types.Mixed, default: {} },

    // meta libre (label, steps, arcRadius etc)
    meta: { type: mongoose.Schema.Types.Mixed, default: {} },

    locked: { type: Boolean, default: false }, // future UX
  },
  { _id: false },
);

// Plan de salle
const floorplanRoomSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    enabled: { type: Boolean, default: true },

    canvas: {
      width: { type: Number, default: 2000 },
      height: { type: Number, default: 2000 },
      gridSize: { type: Number, default: 50 },
    },
    v: { type: Number, default: 1 },
    objects: { type: [floorplanObjectSchema], default: [] },
  },
  { timestamps: true }, // ok si tu veux createdAt/updatedAt par salle
);

const floorplanSchema = new mongoose.Schema(
  {
    enabled: { type: Boolean, default: false }, // affichage / feature flag
    rooms: { type: [floorplanRoomSchema], default: [] },
    version: { type: Number, default: 1 },
  },
  { _id: false },
);

const reservationBankHoldSchema = new mongoose.Schema(
  {
    enabled: { type: Boolean, default: false },
    schedule: {
      type: new mongoose.Schema({
        start: String,
        end: String,
        services: [String],
      }, { _id: false }),
      default: null,
    },
    amount_per_person: { type: Number, min: 0, default: 0 },
    min_guests: { type: Number, min: 1, default: 1, validate: Number.isSafeInteger },
  },
  { _id: false },
);

const reservationEmailTemplateContentSchema = new mongoose.Schema(
  {
    subject: { type: String, default: "" },
    body: { type: String, default: "" },
  },
  { _id: false },
);

const reservationEmailTemplatesSchema = new mongoose.Schema(
  {
    pending: {
      type: reservationEmailTemplateContentSchema,
      default: () => ({}),
    },
    confirmed: {
      type: reservationEmailTemplateContentSchema,
      default: () => ({}),
    },
    canceled: {
      type: reservationEmailTemplateContentSchema,
      default: () => ({}),
    },
    rejected: {
      type: reservationEmailTemplateContentSchema,
      default: () => ({}),
    },
    bank_hold_action_required: {
      type: reservationEmailTemplateContentSchema,
      default: () => ({}),
    },
  },
  { _id: false },
);

const reservationWaitlistSchema = new mongoose.Schema(
  {
    enabled: { type: Boolean, default: false },
    public_enabled: { type: Boolean, default: false },
    auto_promote_enabled: { type: Boolean, default: false },
    auto_cleanup_enabled: { type: Boolean, default: false },
    auto_cleanup_delay_minutes: { type: Number, min: 1, default: 1440 },
    public_offer_delay_minutes: { type: Number, min: 1, default: 60 },
  },
  { _id: false },
);

const { TAKE_AWAY_SMS_EVENTS } = require("../services/sms/take-away-sms-settings.service");
const takeAwaySmsNotificationsSchema = new mongoose.Schema({
  enabled: { type: Boolean, default: false },
  enabledAt: { type: Date, default: null },
  events: Object.fromEntries(Object.entries(TAKE_AWAY_SMS_EVENTS).map(([key, event]) => [key, {
    type: new mongoose.Schema({
      enabled: { type: Boolean, default: false },
      enabledAt: { type: Date, default: null },
      template: { type: String, default: event.template },
    }, { _id: false }),
    default: () => ({}),
  }])),
}, { _id: false });

const smsReminderSchema = new mongoose.Schema(
  {
    selfServiceEligible: { type: Boolean, default: false },
    enabled: { type: Boolean, default: false },
    enabledAt: { type: Date, default: null },
    delayMinutes: { type: Number, min: 1, default: 1440 },
    deliveryMode: {
      type: String,
      enum: ["sms_always", "eco"],
      default: "sms_always",
    },
    template: {
      type: String,
      default: DEFAULT_SMS_TEMPLATE,
    },
    internationalEnabled: { type: Boolean, default: false },
    billingPeriodSpendingLimit: { type: Number, min: 0, default: null },
    sender: {
      value: { type: String, trim: true, default: "" },
      status: {
        type: String,
        enum: ["pending", "approved", "rejected"],
        default: "pending",
      },
    },
    commercialDeactivation: {
      status: {
        type: String,
        enum: ["none", "scheduled", "effective", "cancelled"],
        default: "none",
      },
      stripeScheduleId: { type: String, trim: true, default: "" },
      effectiveAt: { type: Date, default: null },
      requestedAt: { type: Date, default: null },
    },
    selfServiceOperation: {
      idempotencyKey: { type: String, trim: true, default: "" },
      action: {
        type: String,
        enum: ["", "set_module", "schedule_deactivation", "cancel_deactivation", "reactivate"],
        default: "",
      },
      status: {
        type: String,
        enum: ["", "processing", "stripe_applied", "completed", "document_failed"],
        default: "",
      },
      documentId: { type: mongoose.Schema.Types.ObjectId, ref: "Document", default: null },
      module: { type: String, enum: ["", "reservations", "take_away"], default: "" },
      enabled: { type: Boolean, default: null },
      commercialSnapshot: { type: mongoose.Schema.Types.Mixed, default: null },
      acceptance: { type: mongoose.Schema.Types.Mixed, default: null },
      updatedAt: { type: Date, default: null },
      error: { type: String, default: "" },
    },
  },
  { _id: false },
);

const reservationExceptionalOpeningSchema = new mongoose.Schema(
  {
    date: { type: String, required: true, trim: true },
    hours: [
      {
        open: { type: String },
        close: { type: String },
      },
    ],
  },
  { _id: true },
);

const reservationSlotCoverLimitSchema = new mongoose.Schema(
  {
    day: { type: Number, min: 0, max: 6, default: null },
    time: { type: String, required: true, trim: true },
    maxCovers: { type: Number, min: 1, required: true },
    active: { type: Boolean, default: true },
  },
  { _id: true },
);

// Sous-schéma pour les paramètres de réservation
const reservationParametersSchema = new mongoose.Schema({
  same_hours_as_restaurant: { type: Boolean, default: true },

  // Automatisations
  auto_finish_reservations: { type: Boolean, default: false },
  deletion_duration: { type: Boolean, default: false },
  deletion_duration_minutes: { type: Number, min: 1, default: 259200 },

  // Créneaux
  auto_accept: { type: Boolean, default: true },
  interval: { type: Number, default: 30 },
  pending_duration_minutes: { type: Number, min: 1, default: 120 },
  pending_duration_unlimited: { type: Boolean, default: false },
  slot_cover_limits: {
    type: [reservationSlotCoverLimitSchema],
    default: [],
  },
  max_covers_lunch: { type: Number, min: 1, default: null },
  max_covers_dinner: { type: Number, min: 1, default: null },
  refuse_public_reservations_during_service: {
    type: Boolean,
    default: false,
  },
  manual_service_full_until: { type: Date, default: null },

  // Empreinte bancaire
  bank_hold: { type: reservationBankHoldSchema, default: () => ({}) },

  // Gestion intelligente
  manage_disponibilities: { type: Boolean, default: false },
  tables: [
    new mongoose.Schema(
      {
        name: { type: String, required: true, trim: true },
        seats: { type: Number, min: 1, required: true },
        onlineBookable: { type: Boolean, default: true },
        bookingPriority: { type: Number, default: 0 },
        combinableWith: {
          type: [mongoose.Schema.Types.ObjectId],
          default: [],
        },
      },
      { _id: true },
    ),
  ],
  table_occupancy_lunch_minutes: { type: Number, min: 1 },
  table_occupancy_dinner_minutes: { type: Number, min: 1 },
  floorplan: { type: floorplanSchema, default: () => ({}) },
  email_templates: {
    type: reservationEmailTemplatesSchema,
    default: () => ({}),
  },
  notify_restaurant_on_new_public_reservation: {
    type: Boolean,
    default: false,
  },
  waitlist: { type: reservationWaitlistSchema, default: () => ({}) },
  smsReminder: { type: smsReminderSchema, default: () => ({}) },

  // Horaires & pauses
  reservation_hours: { type: [openingHoursSchema], default: [] },
  exceptional_openings: {
    type: [reservationExceptionalOpeningSchema],
    default: [],
  },
  blocked_ranges: { type: [blockedRangeSchema], default: [] },
  table_blocked_ranges: { type: [tableBlockedRangeSchema], default: [] },
});

const takeAwaySlotSchema = new mongoose.Schema(
  {
    day: { type: String, required: true },
    isClosed: { type: Boolean, default: false },
    slots: [
      {
        start: { type: String, required: true },
        end: { type: String, required: true },
        intervalMinutes: { type: Number, min: 5, default: 15 },
        maxOrders: { type: Number, min: 1, default: 6 },
      },
    ],
  },
  { _id: false },
);

const takeAwayDeliveryZoneSchema = new mongoose.Schema(
  {
    name: { type: String, default: "" },
    zipCodes: { type: [String], default: [] },
    fee: { type: Number, min: 0, default: 0 },
    minimumOrder: { type: Number, min: 0, default: 0 },
    estimatedMinutes: { type: Number, min: 0, default: 30 },
    active: { type: Boolean, default: true },
  },
  { _id: true },
);

const takeAwayEmailTemplatesSchema = new mongoose.Schema(
  {
    confirmationSubject: {
      type: String,
      default: "Confirmation de votre commande",
    },
    confirmationBody: {
      type: String,
      default:
        "Bonjour {{customerName}}, votre commande {{orderNumber}} chez {{restaurantName}} est confirmée pour {{scheduledFor}}.",
    },
  },
  { _id: false },
);

const takeAwaySettingsSchema = new mongoose.Schema(
  {
    smsNotifications: { type: takeAwaySmsNotificationsSchema, default: () => ({}) },
    enabled: { type: Boolean, default: false },
    pickupEnabled: { type: Boolean, default: true },
    deliveryEnabled: { type: Boolean, default: false },
    auto_accept: { type: Boolean, default: true },
    confirmationDeadlineEnabled: { type: Boolean, default: true },
    confirmationDeadlineMinutes: {
      type: Number,
      min: 1,
      default: 30,
      validate: Number.isInteger,
    },
    partialRejectionEmailEnabled: { type: Boolean, default: true },
    paymentPolicy: {
      type: String,
      enum: ["online_required", "on_site", "customer_choice"],
      default: "on_site",
    },
    same_hours_as_restaurant: { type: Boolean, default: true },
    slots: { type: [takeAwaySlotSchema], default: [] },
    deliveryZones: { type: [takeAwayDeliveryZoneSchema], default: [] },
    preparationTimeMinutes: {
      type: Number,
      validate: {
        validator: (value) =>
          value === undefined || (Number.isInteger(value) && value > 0),
        message: "Le temps de préparation doit être un entier supérieur à 0",
      },
    },
    defaultSlotIntervalMinutes: { type: Number, min: 5, default: 15 },
    defaultSlotMaxOrders: { type: Number, min: 1, default: 6 },
    minimumPickupOrder: { type: Number, min: 0, default: 0 },
    blockedDates: { type: [String], default: [] },
    completedOrderAutoDeleteEnabled: { type: Boolean, default: false },
    completedOrderAutoDeleteMinutes: { type: Number, min: 1, default: 259200 },
    completedOrderAutoDeleteDays: { type: Number, min: 0, default: 0 },
    email_templates: {
      type: takeAwayEmailTemplatesSchema,
      default: () => ({}),
    },
  },
  { _id: false },
);

const takeAwayOptionSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    price: { type: Number, min: 0, default: 0 },
  },
  { _id: true },
);

const takeAwayCatalogItemSchema = new mongoose.Schema(
  {
    sourceType: {
      type: String,
      enum: ["dish", "menu", "drink", "wine", "custom"],
      default: "custom",
      index: true,
    },
    sourceCategoryId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    sourceSubCategoryId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    sourceItemId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
      index: true,
    },
    sourceMenuVersion: { type: Number, enum: [2] },
    sourceSnapshot: {
      name: { type: String, default: "" },
      description: { type: String, default: "" },
      price: { type: Number, default: 0 },
      categoryName: { type: String, default: "" },
      subCategoryName: { type: String, default: "" },
    },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: "" },
    categoryName: { type: String, default: "À emporter" },
    price: { type: Number, min: 0, default: 0 },
    active: { type: Boolean, default: true, index: true },
    visible: { type: Boolean, default: true },
    image: { type: String, default: "" },
    imagePublicId: { type: String, default: "" },
    sortOrder: { type: Number, default: 0 },
    options: { type: [takeAwayOptionSchema], default: [] },
    // Champ legacy conservé pour compatibilité : aucune synchronisation continue.
    syncedWithSource: { type: Boolean, default: false },
    sourceDeleted: { type: Boolean, default: false },
    importedAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now },
  },
  { _id: true },
);

// Sous-schéma pour les options
const optionsSchema = new mongoose.Schema(
  {
    gift_card: { type: Boolean, default: false },
    reservations: { type: Boolean, default: false },
    take_away: { type: Boolean, default: false },
    menus: { type: Boolean, default: true },
    drinks: { type: Boolean, default: true },
    dishes: { type: Boolean, default: true },
    wines: { type: Boolean, default: true },
    news: { type: Boolean, default: true },
    employees: { type: Boolean, default: false },
    customers: { type: Boolean, default: false },
    health_control_plan: { type: Boolean, default: false },
    sms_reminders: { type: Boolean, default: false },
  },
  { _id: false },
);

// Sous-schéma pour les plats
const dishSchema = new mongoose.Schema({
  name: { type: String, required: true },
  description: { type: String },
  price: { type: Number },
  showOnWebsite: { type: Boolean, default: true },
  vegan: { type: Boolean, default: false },
  vegetarian: { type: Boolean, default: false },
  bio: { type: Boolean, default: false },
  glutenFree: { type: Boolean, default: false },
});

// Sous-schéma pour les sous-catégories de plats
const dishSubCategorySchema = new mongoose.Schema({
  name: { type: String, required: true },
  visible: { type: Boolean, default: true },
  dishes: { type: [dishSchema], default: [] },
});

// Sous-schéma pour les catégories de plats
const dishCategorySchema = new mongoose.Schema({
  name: { type: String, required: true },
  description: { type: String },
  visible: { type: Boolean, default: true },
  subCategories: { type: [dishSubCategorySchema], default: [] },
  dishes: { type: [dishSchema], default: [] },
});

// Sous-schéma pour les volumes
const volumeSchema = new mongoose.Schema({
  volume: { type: String, required: true },
  price: { type: Number, required: true },
});

// Sous-schéma pour les vins
const wineSchema = new mongoose.Schema({
  name: { type: String, required: true },
  appellation: { type: String },
  volumes: { type: [volumeSchema], required: true },
  showOnWebsite: { type: Boolean, default: true },
  year: { type: String },
  bio: { type: Boolean, default: false },
});

// Sous-schéma pour les sous-catégories de vins
const wineSubCategorySchema = new mongoose.Schema({
  name: { type: String, required: true },
  visible: { type: Boolean, default: true },
  wines: { type: [wineSchema], default: [] },
});

// Schéma pour les catégories de vins
const wineCategorySchema = new mongoose.Schema({
  name: { type: String, required: true },
  visible: { type: Boolean, default: true },
  subCategories: { type: [wineSubCategorySchema], default: [] },
  wines: { type: [wineSchema], default: [] },
});

// Sous-schéma pour les boissons
const drinkSchema = new mongoose.Schema({
  name: { type: String, required: true },
  description: { type: String },
  price: { type: Number },
  showOnWebsite: { type: Boolean, default: true },
  bio: { type: Boolean, default: false },
});

// Sous-schéma pour les sous-catégories de boissons
const drinkSubCategorySchema = new mongoose.Schema({
  name: { type: String, required: true },
  description: { type: String },
  visible: { type: Boolean, default: true },
  drinks: { type: [drinkSchema], default: [] },
});

// Schéma pour les catégories de boissons
const drinkCategorySchema = new mongoose.Schema({
  name: { type: String, required: true },
  description: { type: String },
  visible: { type: Boolean, default: true },
  subCategories: { type: [drinkSubCategorySchema], default: [] },
  drinks: { type: [drinkSchema], default: [] },
});

// Schéma pour les cartes cadeaux
const giftCardSchema = new mongoose.Schema({
  value: { type: Number, required: true },
  description: { type: String },
  visible: { type: Boolean, default: true },
  visualId: { type: String, default: "" },
  validity_mode: {
    type: String,
    enum: ["fixed_duration", "until_date"],
  },
  validity_fixed_months: { type: Number, min: 1 },
  validity_until_day: { type: Number, min: 1, max: 31 },
  validity_until_month: { type: Number, min: 1, max: 12 },
  validity_auto_hidden_year: { type: Number },
});

const giftCardVisualSnapshotSchema = new mongoose.Schema(
  {
    visualId: { type: String, default: "" },
    name: { type: String, default: "" },
    imageUrl: { type: String, default: "" },
    imagePublicId: { type: String, default: "" },
    textColor: { type: String, default: "#000000" },
    textLayout: {
      type: String,
      enum: ["right", "center", "left"],
      default: "right",
    },
    typographyPreset: {
      type: String,
      enum: ["", "classic", "ambassade", "coquille"],
      default: "",
    },
  },
  { _id: false },
);

// Schéma pour les achats de cartes cadeaux
const giftCardPurchaseSchema = new mongoose.Schema({
  value: { type: Number, required: true },
  description: { type: String },
  purchaseCode: { type: String, required: true },
  validUntil: { type: Date, required: true },
  status: {
    type: String,
    enum: ["Valid", "Used", "Expired", "Archived"],
    default: "Valid",
  },
  useDate: { type: Date },
  refundedAt: Date,
  refundPending: Boolean,
  beneficiaryFirstName: { type: String, required: true },
  beneficiaryLastName: { type: String, default: "" },
  sender: { type: String },
  message: { type: String, default: "" },
  hidePrice: { type: Boolean, default: false },
  buyerFirstName: { type: String, default: "" },
  buyerLastName: { type: String, default: "" },
  sendEmail: { type: String },
  senderPhone: { type: String, default: "", trim: true },
  customer: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Customer",
    default: null,
    index: true,
  },
  paymentIntentId: { type: String, index: true },
  amount: { type: Number },
  visualSnapshot: { type: giftCardVisualSnapshotSchema, default: () => ({}) },
  emailSentAt: { type: Date },
  emailSendError: { type: String, default: "" },
  created_at: { type: Date, default: Date.now },
});

// Sous-schéma pour les actualités
const newsSchema = new mongoose.Schema({
  title: { type: String, required: true },
  description: { type: String, default: "" },
  image: { type: String },
  imagePublicId: { type: String },
  visible: { type: Boolean, default: true },
  published_at: { type: Date, default: Date.now },
  scheduledAt: Date,
});

// Sous-schéma pour les réseaux sociaux
const socialMediaSchema = new mongoose.Schema(
  {
    facebook: { type: String, default: null },
    instagram: { type: String, default: null },
    twitter: { type: String, default: null },
    linkedIn: { type: String, default: null },
    youtube: { type: String, default: null },
  },
  { _id: false },
);

// Sous-schéma pour les stats de cartes cadeaux
const giftCardSoldSchema = new mongoose.Schema(
  {
    totalSold: { type: Number, default: 0 },
    totalRefunded: { type: Number, default: 0 },
  },
  { _id: false },
);

const giftCardVisualSchema = new mongoose.Schema({
  name: { type: String, default: "" },
  imageUrl: { type: String, required: true },
  imagePublicId: { type: String, default: "" },
  textColor: { type: String, default: "#000000" },
  textLayout: {
    type: String,
    enum: ["right", "center", "left"],
    default: "right",
  },
  createdAt: { type: Date, default: Date.now },
});

const giftCardSettingsSchema = new mongoose.Schema(
  {
    validity_mode: {
      type: String,
      enum: ["fixed_duration", "until_date"],
      default: "fixed_duration",
    },
    validity_fixed_months: { type: Number, min: 1, default: 6 },
    validity_until_day: { type: Number, min: 1, max: 31, default: 25 },
    validity_until_month: { type: Number, min: 1, max: 12, default: 6 },
    archive_used_after_months: { type: Number, min: 0, default: 2 },
    typographyPreset: {
      type: String,
      enum: ["", "classic", "ambassade", "coquille"],
      default: "",
    },
    visuals: { type: [giftCardVisualSchema], default: [] },
    defaultVisualId: { type: String, default: "" },
  },
  { _id: false },
);

// Schéma principal pour le restaurant
const restaurantSchema = new mongoose.Schema({
  name: { type: String, required: true },
  address: { type: addressSchema, required: true },
  phone: { type: String, required: true },
  email: { type: String, required: true },
  website: { type: String },
  reservationOrigin: {
    type: String,
    validate: {
      validator: (value) => normalizeReservationOrigin(value) !== null,
      message: "Indiquez une origine HTTPS sans chemin, paramètres ni fragment.",
    },
  },
  stripeSecretKey: { type: String },
  stripeCustomerId: { type: String, default: "" },
  billingHistoryVisibleSince: { type: Date, select: false },
  social_media: { type: socialMediaSchema, default: {} },
  owner_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Owner",
    required: true,
  },
  opening_hours: { type: [openingHoursSchema], default: [] },
  exceptional_closures: { type: [String], default: [] },
  dish_categories: { type: [dishCategorySchema], default: [] },
  drink_categories: { type: [drinkCategorySchema], default: [] },
  wine_categories: { type: [wineCategorySchema], default: [] },
  news: { type: [newsSchema], default: [] },
  newsManualOrder: Boolean,
  menus: [{ type: mongoose.Schema.Types.ObjectId, ref: "Menu" }],
  menuOrderRevision: { type: Number, default: 0 },
  giftCards: { type: [giftCardSchema], default: [] },
  purchasesGiftCards: { type: [giftCardPurchaseSchema], default: [] },
  giftCardSettings: { type: giftCardSettingsSchema, default: () => ({}) },
  takeAwaySettings: { type: takeAwaySettingsSchema, default: () => ({}) },
  takeAwayCatalog: { type: [takeAwayCatalogItemSchema], default: [] },
  options: { type: optionsSchema, default: {} },
  reservationsSettings: {
    type: reservationParametersSchema,
    default: () => ({}),
  },
  employees: [{ type: mongoose.Schema.Types.ObjectId, ref: "Employee" }],
  hrConfigurationRevision: { type: Number, select: false },
  planningRevision: { type: Number, select: false },
  giftCardSold: { type: giftCardSoldSchema, default: () => ({}) },
  created_at: { type: Date, default: Date.now },
});

// Les réponses historiques qui sérialisent directement un restaurant ne doivent
// jamais diffuser les brouillons ni les publications à venir.
restaurantSchema.set("toJSON", {
  transform(_document, data) {
    if (Array.isArray(data.news)) data.news = orderedNews(data);
    delete data.newsManualOrder;
    return data;
  },
});

// Index sur le champ owner_id pour récupérer rapidement les restaurants d'un propriétaire
restaurantSchema.index({ owner_id: 1 });

const RestaurantModel = mongoose.model("Restaurant", restaurantSchema);
module.exports = RestaurantModel;
