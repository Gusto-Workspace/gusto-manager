const mongoose = require("mongoose");

const { Schema } = mongoose;
const objectId = { type: Schema.Types.ObjectId, required: true };
const usefulText = (value) => typeof value === "string" && value.trim().length > 0;
function exactType(type, primitive) {
  return {
    type,
    set(value) {
      if (value != null && typeof value !== primitive) {
        throw new mongoose.Error.CastError(type.name, value);
      }
      return value;
    },
  };
}
const text = exactType(String, "string");
const number = exactType(Number, "number");
const requiredText = { ...text, required: true, validate: usefulText };
const amount = {
  ...number,
  validate(value) {
    return value == null || (Number.isSafeInteger(value) && value >= 0);
  },
};

function uniqueIds(ids) {
  return ids.every(Boolean) && new Set(ids.map(String)).size === ids.length;
}

const dishSchema = new Schema({
  name: requiredText,
  description: text,
  supplementMinor: amount,
  separatorAfter: { ...text, enum: ["or", "and"] },
}, { strict: "throw" });

const categorySchema = new Schema({
  name: requiredText,
  description: text,
  dishes: { type: [dishSchema], required: true, default: [] },
}, { strict: "throw" });

const formulaSchema = new Schema({
  categoryIds: { type: [objectId], required: true, default: undefined },
  amountMinor: { ...amount, required: true },
  nameOverride: text,
  description: text,
}, { strict: "throw" });

const pricingSchema = new Schema({
  kind: { ...text, required: true, enum: ["single", "formulas"] },
  amountMinor: amount,
  formulas: { type: [formulaSchema], default: undefined },
}, { _id: false, strict: "throw" });

function validComposition(categories) {
  if (!uniqueIds(categories.map((category) => category?._id))) return false;
  if (categories.some((category) => !Array.isArray(category.dishes))) return false;
  if (!uniqueIds(categories.flatMap((category) => category.dishes.map((dish) => dish?._id)))) return false;
  return categories.every(({ dishes }) => dishes.every((dish, index) =>
    index === dishes.length - 1
      ? dish.separatorAfter === undefined
      : ["or", "and"].includes(dish.separatorAfter),
  ));
}

function validPricing(pricing) {
  const categories = this.categories || [];
  if (this.isNew && !usefulText(this.name) && !usefulText(this.description)
      && !categories.length && pricing.amountMinor == null && !pricing.formulas?.length) {
    return false;
  }
  if (pricing.kind === "single") return pricing.formulas === undefined;
  if (pricing.amountMinor !== undefined || !pricing.formulas?.length) return false;
  if (!uniqueIds(pricing.formulas.map((formula) => formula?._id))) return false;
  const availableIds = new Set(categories.map((category) => String(category?._id)));
  return pricing.formulas.every(({ categoryIds }) => categoryIds?.length
    && uniqueIds(categoryIds) && categoryIds.every((id) => availableIds.has(String(id))));
}

const menuSchema = new Schema({
  restaurant_id: { ...objectId, ref: "Restaurant" },
  schemaVersion: { ...number, required: true, enum: [2], default: 2 },
  name: text,
  description: text,
  visible: { ...exactType(Boolean, "boolean"), required: true, default: false },
  currency: { ...text, required: true, enum: ["EUR"], default: "EUR" },
  operationFingerprint: { ...text, select: false },
  categories: { type: [categorySchema], required: true, default: [], validate: validComposition },
  pricing: { type: pricingSchema, required: true, validate: validPricing },
}, {
  strict: "throw",
  timestamps: { createdAt: "created_at", updatedAt: "updated_at" },
  optimisticConcurrency: true,
  autoIndex: false,
  autoCreate: false,
});

menuSchema.index({ restaurant_id: 1 });
menuSchema.methods.formulaName = function formulaName(formula) {
  if (usefulText(formula.nameOverride)) return formula.nameOverride;
  const categories = new Map(this.categories.map(({ _id, name }) => [String(_id), name]));
  return formula.categoryIds.map((id) => categories.get(String(id))).join(" + ");
};

module.exports = mongoose.model("Menu", menuSchema, "menus");
