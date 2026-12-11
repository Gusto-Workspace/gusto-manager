const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const {
  ABSENCE_TYPES,
  ABSENCE_DURATIONS,
} = require("../services/employees/planning-absence.service");
const { MAX_SHIFT_NOTES, MAX_SHIFT_POST } = require("../services/employees/planning-shift.service");

function normalizeShiftSourceValue(shift = {}) {
  if (shift?.leaveRequestId || shift?.isLeave === true) {
    return "leave_request";
  }

  return "manual";
}

// Sous-schéma pour les options d'accès (par restaurant)
const optionsSchema = new mongoose.Schema(
  {
    dashboard: { type: Boolean, default: false },
    restaurant: { type: Boolean, default: false },
    dishes: { type: Boolean, default: false },
    menus: { type: Boolean, default: false },
    drinks: { type: Boolean, default: false },
    wines: { type: Boolean, default: false },
    news: { type: Boolean, default: false },
    gift_card: { type: Boolean, default: false },
    reservations: { type: Boolean, default: false },
    take_away: { type: Boolean, default: false },
    employees: { type: Boolean, default: false },
    customers: { type: Boolean, default: false },
    health_control_plan: { type: Boolean, default: false },
  },
  { _id: false },
);

const { EMPLOYEE_DOCUMENT_CATEGORIES, EMPLOYEE_DOCUMENT_VISIBILITIES } = require("../services/employees/employee-documents.service");
const documentSchema = new mongoose.Schema(
  {
    public_id: { type: String, required: true },
    asset_id: { type: String, default: "" },
    resource_type: { type: String, default: "raw" },
    delivery_type: {
      type: String,
      enum: ["authenticated"],
      required: true,
    },
    format: { type: String, default: "" },
    filename: { type: String, required: true },
    title: { type: String, required: true },
    category: { type: String, enum: EMPLOYEE_DOCUMENT_CATEGORIES },
    visibility: { type: String, enum: EMPLOYEE_DOCUMENT_VISIBILITIES },
    revision: { type: Number, min: 0 },
    updatedAt: Date,
    updatedBy: String,
    mimeType: { type: String, default: "application/octet-stream" },
    size: { type: Number, default: 0, min: 0 },
    uploadedAt: { type: Date, default: Date.now },
    uploadedBy: {
      id: { type: String, default: "" },
      role: {
        type: String,
        enum: ["owner", "employee", "accountant", ""],
        default: "",
      },
      name: { type: String, trim: true, maxlength: 120, default: "" },
    },
  },
  { _id: false },
);

function stripEmployeeDocumentsFromSerializedValue(_document, value) {
  for (const profile of value?.restaurantProfiles || []) {
    profile.documents = [];
    if (Array.isArray(profile.shifts)) profile.shifts = profile.shifts.filter((shift) => !shift.requiresPlanningPublication);
    delete profile.planningBatches;
    delete profile.planningFiles;
    delete profile.erasure;
    delete profile.skelloPayrollCode;
    delete profile.skelloNameKey;
  }
  delete value?.documents;
  delete value?.rhArchiveIdentities;
  delete value?.loginDelivery;
  delete value?.password;
  return value;
}

const shiftSchema = new mongoose.Schema({
  requiresPlanningPublication: Boolean,
  title: { type: String, default: "" },
  start: { type: Date, required: true },
  end: { type: Date, required: true },
  isLeave: { type: Boolean, default: false },
  leaveRequestId: { type: mongoose.Schema.Types.ObjectId, default: null },
  absenceType: { type: String, enum: ABSENCE_TYPES, default: null },
  absenceDuration: { type: String, enum: ABSENCE_DURATIONS, default: null },
  source: {
    type: String,
    enum: ["manual", "leave_request"],
    default: "manual",
  },
  mealCount: { type: Number, default: 0, min: 0 },
  mealPeriods: { type: [String], default: [] },
  mealsTaken: { type: Number, min: 0, max: 100 },
  mealWindows: { type: [{ _id: false, key: String, quantity: Number }], default: undefined },
  breakMinutes: { type: Number, default: 0, min: 0, validate: Number.isInteger },
  position: { type: String, default: null, trim: true, maxlength: MAX_SHIFT_POST },
  notes: { type: String, default: "", maxlength: MAX_SHIFT_NOTES },
  seriesId: { type: String, default: null },
});

const planningBatchSchema = new mongoose.Schema(
  { key: String, signature: String },
  { _id: false },
);

const planningFileSchema = new mongoose.Schema({
  shiftId: { type: mongoose.Schema.Types.ObjectId, required: true },
  slot: { type: Number, min: 0, max: 5, required: true },
  public_id: { type: String, required: true },
  filename: { type: String, required: true },
  format: { type: String, required: true },
  mimeType: { type: String, required: true },
  size: { type: Number, required: true },
  resource_type: { type: String, enum: ["raw"], required: true },
  delivery_type: { type: String, enum: ["authenticated"], required: true },
});

const leaveRequestSchema = new mongoose.Schema(
  {
    start: { type: Date, required: true },
    end: { type: Date, required: true },
    type: {
      type: String,
      enum: ABSENCE_DURATIONS,
      default: "full",
    },
    absenceType: { type: String, enum: ABSENCE_TYPES, default: null },
    note: { type: String, maxlength: 1000 },
    history: {
      type: [new mongoose.Schema({
        action: { type: String, enum: ["edited", "decision"], required: true },
        from: String,
        to: String,
        at: { type: Date, required: true },
        actor: { id: String, name: String, role: String },
        note: { type: String, maxlength: 1000 },
      }, { _id: false })],
      default: undefined,
    },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected", "canceled"],
      default: "pending",
    },
  },
  {
    _id: true,
    timestamps: { createdAt: "createdAt", updatedAt: false },
  },
);

const employeeSnapshotSchema = new mongoose.Schema(
  {
    firstname: String,
    lastname: String,
    email: String,
    phone: String,
    secuNumber: String,
    address: String,
    emergencyContact: String,
    post: String,
    dateOnPost: Date,
  },
  { _id: false },
);

const employmentSchema = new mongoose.Schema(
  {
    payrollCode: { type: String, default: "" },
    contractType: { type: String, default: "" },
    contractualValue: { type: Number, default: 0 },
    contractualUnit: { type: String, default: "" },
    primaryEstablishment: { type: String, default: "" },
    leaveBalanceAvailable: { type: Number, default: 0 },
    leaveBalanceCurrentYear: { type: Number, default: 0 },
    leaveBalancePreviousYear: { type: Number, default: 0 },
  },
  { _id: false },
);

/**
 * Données spécifiques à un restaurant pour un employé :
 * - options (droits d'accès)
 * - documents
 * - shifts (planning)
 * - leaveRequests (congés)
 */
const restaurantProfileSchema = new mongoose.Schema(
  {
    restaurant: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Restaurant",
      required: true,
    },
    archivedAt: Date,
    skelloPayrollCode: { type: String, select: false },
    skelloNameKey: { type: String, select: false },
    erasure: {
      at: Date,
      actor: String,
      authMethod: { type: String, enum: ["password", "super_admin"] },
      superAdminSessionId: String,
      accountErased: Boolean,
      removedDocuments: Number,
      retainedDocuments: Number,
      assetJobs: { type: [String], default: undefined },
      retentionUntil: String,
    },
    membershipHistory: {
      type: [new mongoose.Schema({
        at: { type: Date, required: true },
        action: { type: String, enum: ["archived", "reactivated"], required: true },
        actor: { type: String, required: true },
      }, { _id: false })],
      default: undefined,
    },
    options: { type: optionsSchema, default: {} },
    documents: { type: [documentSchema], default: [] },
    shifts: { type: [shiftSchema], default: [] },
    planningBatches: { type: [planningBatchSchema], default: undefined },
    planningFiles: { type: [planningFileSchema], default: undefined, select: false },
    leaveRequests: { type: [leaveRequestSchema], default: [] },
    snapshot: { type: employeeSnapshotSchema, default: {} },
    employment: { type: employmentSchema, default: {} },
  },
  { _id: true },
);

const employeeSchema = new mongoose.Schema({
  historicalImport: { type: mongoose.Schema.Types.ObjectId, select: false },
  rhArchiveIdentities: {
    type: Map,
    of: new mongoose.Schema({ firstname: String, lastname: String, until: String, reason: String }, { _id: false }),
    select: false,
  },
  // Les anciennes fiches sans valeur restent des salariés classiques.
  accountType: {
    type: String,
    enum: ["employee", "accountant"],
    default: "employee",
    index: true,
  },
  // Identité globale
  firstname: { type: String, required: true },
  lastname: { type: String, required: true },
  email: { type: String }, // normalisé côté routes
  password: { type: String, select: false },
  loginDelivery: {
    type: new mongoose.Schema({
      nonce: String,
      restaurant: mongoose.Schema.Types.ObjectId,
      email: String,
      resendAfter: Date,
      delivery: { type: String, enum: ["sending", "sent", "failed"] },
    }, { _id: false }),
    select: false,
  },
  phone: { type: String, required() { return Boolean(this.email || this.password || this.accountType === "accountant"); } },
  secuNumber: { type: String },
  address: { type: String },
  emergencyContact: { type: String },
  post: { type: String },
  dateOnPost: { type: Date },

  profilePicture: {
    url: String,
    public_id: String,
  },

  // Multi-restaurants : liste des restos où il travaille
  restaurants: [
    {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Restaurant",
    },
  ],

  // Données spécifiques par restaurant
  restaurantProfiles: {
    type: [restaurantProfileSchema],
    default: [],
  },

  created_at: { type: Date, default: Date.now },
  trainingSessions: [
    { type: mongoose.Schema.Types.ObjectId, ref: "TrainingSession" },
  ],

  resetCode: { type: String, select: false },
  resetCodeExpires: { type: Date, select: false },
  passwordResetHash: { type: String, select: false },
  sessionVersion: { type: Number, default: 0, select: false },
});

// Défense en profondeur : une route qui sérialise un Employee directement ne
// doit jamais exposer des métadonnées RH. Les routes dédiées passent par le
// sérialiseur explicite, après autorisation restaurant/employé.
employeeSchema.set("toJSON", {
  transform: stripEmployeeDocumentsFromSerializedValue,
});
employeeSchema.set("toObject", {
  transform: stripEmployeeDocumentsFromSerializedValue,
});

// Index pour des recherches optimisées
employeeSchema.index({ email: 1 });
employeeSchema.index({ restaurants: 1 });
employeeSchema.index({ "restaurantProfiles.restaurant": 1 });
employeeSchema.index({ firstname: 1, lastname: 1 });
employeeSchema.index({ "restaurantProfiles.shifts.leaveRequestId": 1 });
employeeSchema.index({ trainingSessions: 1 });

// Hachage du mot de passe avant sauvegarde
employeeSchema.pre("save", async function (next) {
  if (!this.isModified("password")) return next();

  try {
    if (this.password) {
      if (!this.isModified("loginDelivery")) {
        this.loginDelivery = undefined;
        this.markModified("loginDelivery");
      }
      const salt = await bcrypt.genSalt(13);
      this.password = await bcrypt.hash(this.password, salt);
    }
    next();
  } catch (err) {
    next(err);
  }
});

employeeSchema.pre("validate", function (next) {
  const profiles = Array.isArray(this.restaurantProfiles)
    ? this.restaurantProfiles
    : [];

  profiles.forEach((profile) => {
    const shifts = Array.isArray(profile?.shifts) ? profile.shifts : [];
    shifts.forEach((shift) => {
      shift.source = normalizeShiftSourceValue(shift);
    });
  });

  next();
});

// Méthode de comparaison de mot de passe
employeeSchema.methods.comparePassword = async function (
  enteredPassword,
  userPassword,
) {
  try {
    return await bcrypt.compare(enteredPassword, userPassword);
  } catch {
    return false;
  }
};

const EmployeeModel = mongoose.model("Employee", employeeSchema);
module.exports = EmployeeModel;
