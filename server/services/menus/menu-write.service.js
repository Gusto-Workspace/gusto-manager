const { createHash } = require("node:crypto");
const { isObjectIdOrHexString, Types } = require("mongoose");
const { isDeepStrictEqual } = require("node:util");
const Restaurant = require("../../models/restaurant.model");
const Menu = require("../../models/menu.model");
const { markCatalogSourcesDeleted } = require("../take-away/take-away.service");
const { orderedMenus, serializeMenu } = require("./menu-read.service");

const editable = ["name", "description", "visible", "currency", "categories", "pricing"];
const sha = (data) => createHash("sha256").update(data).digest("hex");
// Every retry builds fresh documents. Use the driver transaction so Mongoose
// does not try to reset strict subdocument state after an aborted attempt.
const transact = (operation) =>
  Restaurant.db.getClient().withSession((session) => session.withTransaction(() => operation(session)));

class MenuError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function invalid(code = "INVALID_MENU", message = "Données du menu invalides.") {
  return new MenuError(422, code, message);
}

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateInput(input, updating = false) {
  if (!object(input) || Object.keys(input).some((key) => !editable.includes(key)) || !object(input.pricing)
      || (Object.hasOwn(input, "visible") && typeof input.visible !== "boolean")
      || (Object.hasOwn(input, "categories") && !Array.isArray(input.categories))
      || (input.categories || []).some((category) => !object(category) || (updating && !isObjectIdOrHexString(category._id))
        || (Object.hasOwn(category, "dishes") && !Array.isArray(category.dishes))
        || (category.dishes || []).some((dish) => !object(dish) || (updating && !isObjectIdOrHexString(dish._id))))
      || (Object.hasOwn(input.pricing, "formulas") && (!Array.isArray(input.pricing.formulas)
        || input.pricing.formulas.some((formula) => !object(formula) || (updating && !isObjectIdOrHexString(formula._id))
          || !Array.isArray(formula.categoryIds))))) {
    throw invalid();
  }
  return input;
}

function guardRevision(revision, current) {
  if (!Number.isSafeInteger(revision) || revision < 0) throw invalid("INVALID_REVISION", "Révision invalide.");
  if (revision !== current) throw new MenuError(409, "REVISION_CONFLICT", "Les données ont changé. Rechargez-les avant de réessayer.");
}

function idempotency(restaurantId, key, fingerprint) {
  if (typeof key !== "string" || !/^[a-zA-Z0-9._:-]{1,128}$/.test(key)) {
    throw invalid("INVALID_IDEMPOTENCY_KEY", "Un en-tête Idempotency-Key valide est requis.");
  }
  return {
    // Keep the persisted namespace so in-flight creation retries keep the same ID.
    _id: new Types.ObjectId(sha(JSON.stringify(["menu-v2", String(restaurantId), key])).slice(0, 24)),
    operationFingerprint: sha(fingerprint),
  };
}

function stableObject(value) {
  if (Array.isArray(value)) return value.map(stableObject);
  if (object(value)) return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableObject(value[key])]));
  return value;
}

async function restaurantState(restaurantId, session = null, catalog = false) {
  const restaurant = await Restaurant.findById(restaurantId)
    .select(`menus menuOrderRevision${catalog ? " takeAwayCatalog" : ""}`).session(session);
  if (!restaurant) throw new MenuError(404, "RESTAURANT_NOT_FOUND", "Restaurant introuvable.");
  return restaurant;
}

async function ownedMenu(restaurant, menuId, session = null) {
  if (!isObjectIdOrHexString(menuId)) throw invalid("INVALID_ID", "Identifiant de menu invalide.");
  const menu = restaurant.menus.some((id) => id.equals(menuId)) && await Menu.findOne({
    _id: menuId, restaurant_id: restaurant._id, schemaVersion: 2,
  }).session(session);
  if (!menu) throw new MenuError(404, "MENU_NOT_FOUND", "Menu introuvable.");
  return menu;
}

async function getMenu(restaurantId, menuId) {
  return ownedMenu(await restaurantState(restaurantId), menuId);
}

async function listMenus(restaurantId, publicRead = false) {
  const restaurant = await restaurantState(restaurantId);
  const menus = await orderedMenus(restaurantId, restaurant.menus, { visibleOnly: publicRead });
  return publicRead ? menus.map((menu) => serializeMenu(menu)) : {
    menus: menus.map((menu) => serializeMenu(menu, { privateRead: true })),
    orderRevision: restaurant.menuOrderRevision,
    canReorder: menus.length === restaurant.menus.length,
  };
}

async function insertMenu(restaurantId, key, fingerprint, buildDraft) {
  const operation = idempotency(restaurantId, key, fingerprint);
  async function replay(restaurant, session) {
    const existing = await Menu.findOne({
      _id: operation._id, restaurant_id: restaurantId, schemaVersion: 2,
    }).select("+operationFingerprint").session(session);
    if (!existing) return null;
    if (existing.operationFingerprint !== operation.operationFingerprint ||
        !restaurant.menus.some((id) => id.equals(existing._id))) {
      throw new MenuError(409, "IDEMPOTENCY_CONFLICT", "Cette clé ne correspond pas à cette opération.");
    }
    return { menu: existing, created: false, orderRevision: restaurant.menuOrderRevision };
  }
  try {
    return await transact(async (session) => {
      const restaurant = await restaurantState(restaurantId, session);
      const prior = await replay(restaurant, session);
      if (prior) return prior;
      const draft = await buildDraft(restaurant, session);
      const menu = new Menu({ ...draft, ...operation, restaurant_id: restaurantId });
      await menu.save({ session });
      await Restaurant.updateOne({ _id: restaurantId }, {
        $push: { menus: menu._id }, $inc: { menuOrderRevision: 1 },
      }, { session });
      return { menu, created: true, orderRevision: restaurant.menuOrderRevision + 1 };
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
    const prior = await replay(await restaurantState(restaurantId), null);
    if (prior) return prior;
    throw new MenuError(409, "IDEMPOTENCY_CONFLICT", "Cette clé est déjà utilisée.");
  }
}

function createMenu(restaurantId, key, input) {
  const draft = validateInput(input);
  return insertMenu(restaurantId, key, JSON.stringify(["create", stableObject(draft)]), () => draft);
}

function duplicateMenu(restaurantId, menuId, key, sourceRevision, language) {
  return insertMenu(restaurantId, key, JSON.stringify(["duplicate", menuId, sourceRevision]), async (restaurant, session) => {
    const source = await ownedMenu(restaurant, menuId, session);
    guardRevision(sourceRevision, source.__v ?? 0);
    const categories = new Map();
    const raw = source.toObject();
    const composition = raw.categories.map((category) => {
      const _id = new Types.ObjectId();
      categories.set(String(category._id), _id);
      return { ...category, _id, dishes: category.dishes.map((dish) => ({ ...dish, _id: new Types.ObjectId() })) };
    });
    const pricing = raw.pricing;
    if (pricing.formulas) pricing.formulas = pricing.formulas.map((formula) => ({
      ...formula, _id: new Types.ObjectId(), categoryIds: formula.categoryIds.map((id) => categories.get(String(id))),
    }));
    const name = raw.name?.trim() ? `${raw.name} — ${language === "en" ? "copy" : "copie"}` : undefined;
    return { name, description: raw.description, currency: raw.currency, visible: false, pricing, categories: composition };
  });
}

async function updateMenu(restaurantId, menuId, baseRevision, input, visibilityOnly = false) {
  const menu = await getMenu(restaurantId, menuId);
  guardRevision(baseRevision, menu.__v ?? 0);
  if (visibilityOnly ? typeof input !== "boolean" : !object(input)) throw invalid();
  const draft = visibilityOnly ? { visible: input } : validateInput(input, true);
  const before = menu.toObject();
  if (visibilityOnly) menu.visible = draft.visible;
  else {
    for (const key of ["name", "description", "categories", "pricing"]) {
      menu.set(key, key === "categories" ? draft.categories ?? [] : draft[key]);
    }
    if (draft.visible !== undefined) menu.visible = draft.visible;
    if (draft.currency !== undefined) menu.currency = draft.currency;
  }
  await menu.validate();
  const after = menu.toObject();
  if (editable.every((key) => isDeepStrictEqual(before[key], after[key]))) return menu;
  await menu.save();
  return menu;
}

async function deleteMenu(restaurantId, menuId, baseRevision) {
  return transact(async (session) => {
    const restaurant = await restaurantState(restaurantId, session, true);
    const menu = await ownedMenu(restaurant, menuId, session);
    guardRevision(baseRevision, menu.__v ?? 0);
    await Menu.deleteOne({ _id: menu._id, restaurant_id: restaurantId, schemaVersion: 2 }, { session });
    restaurant.menus.pull(menu._id);
    restaurant.menuOrderRevision += 1;
    markCatalogSourcesDeleted(restaurant, "menu", menu._id);
    await restaurant.save({ session, validateModifiedOnly: true });
    return { deletedId: menuId, orderRevision: restaurant.menuOrderRevision };
  });
}

async function reorderMenus(restaurantId, orderedMenuIds, baseRevision) {
  if (!Array.isArray(orderedMenuIds) || !orderedMenuIds.every((id) => typeof id === "string" && isObjectIdOrHexString(id))) {
    throw invalid("INVALID_MENU_ORDER", "Liste de menus invalide.");
  }
  const ids = orderedMenuIds.map((id) => id.toLowerCase());
  return transact(async (session) => {
    const restaurant = await restaurantState(restaurantId, session);
    guardRevision(baseRevision, restaurant.menuOrderRevision);
    const current = restaurant.menus.map(String);
    const distinct = new Set(ids);
    if (ids.length !== current.length || ids.length !== distinct.size || current.some((id) => !distinct.has(id))) {
      throw invalid("INVALID_MENU_ORDER", "La liste doit contenir exactement tous les menus de ce restaurant.");
    }
    const owned = await orderedMenus(restaurantId, restaurant.menus, { session });
    if (owned.length !== current.length) throw new MenuError(409, "MENU_ORDER_UNAVAILABLE", "Certains menus de ce restaurant sont indisponibles pour le classement.");
    if (!isDeepStrictEqual(ids, current)) {
      await Restaurant.updateOne({ _id: restaurantId }, {
        $set: { menus: ids }, $inc: { menuOrderRevision: 1 },
      }, { session });
      return { orderedMenuIds: ids, orderRevision: baseRevision + 1 };
    }
    return { orderedMenuIds: ids, orderRevision: baseRevision };
  });
}

module.exports = { MenuError, listMenus, getMenu, createMenu, duplicateMenu, updateMenu, deleteMenu, reorderMenus };
