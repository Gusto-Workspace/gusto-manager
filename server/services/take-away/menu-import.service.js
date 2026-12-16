const { isObjectIdOrHexString } = require("mongoose");
const { orderedMenus } = require("../menus/menu-read.service");

function catalogueMenuSources(restaurant, { sourceItemId, session } = {}) {
  const ids = sourceItemId === undefined
    ? restaurant.menus
    : restaurant.menus.filter((id) => String(id) === String(sourceItemId));
  return orderedMenus(restaurant._id, ids, { session });
}

function cataloguePrice(minor) {
  if (minor == null) return null;
  const price = minor / 100;
  return Math.round(price * 100) === minor ? price : null;
}

function projectMenuImport(menu) {
  const options = (menu.pricing.formulas || []).map((formula) => ({
    _id: formula._id,
    name: menu.formulaName(formula),
    price: cataloguePrice(formula.amountMinor),
  }));
  const price = options.length ? 0 : cataloguePrice(menu.pricing.amountMinor);
  return {
    options,
    price,
    requiresPositivePrice: options.length ? options.some((option) => !(option.price > 0)) : !(price > 0),
    ignoresDishSupplements: menu.categories.some(({ dishes }) => dishes.some(({ supplementMinor }) => supplementMinor > 0)),
  };
}

function invalidMenuPrice(message = "Indiquez un prix de vente positif pour chaque formule ou pour l’article avant de l’activer.") {
  return Object.assign(new Error(message), { status: 422, code: "INVALID_MENU_SALE_PRICE" });
}

function validateMenuSalePrice(item) {
  if (item.sourceMenuVersion !== 2 || item.active === false) return;
  const { price, options } = item;
  if (options?.length ? options.some((option) => !Number.isFinite(option.price) || option.price + price <= 0) : !(price > 0)) {
    throw invalidMenuPrice();
  }
}

function menuSalePrice(value) {
  const raw = typeof value === "number" || typeof value === "string" ? String(value).trim().replace(",", ".") : "";
  const [whole, fraction = ""] = raw.split(".");
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) throw invalidMenuPrice("Le prix de vente doit avoir au maximum deux décimales.");
  const minor = Number(whole + fraction.padEnd(2, "0"));
  const price = Number.isSafeInteger(minor) ? cataloguePrice(minor) : null;
  if (price === null) throw invalidMenuPrice("Le prix de vente dépasse la précision du catalogue.");
  return price;
}

function applyMenuImport(payload, projection, overrides) {
  payload.sourceMenuVersion = 2;
  if (!payload.name?.trim()) throw invalidMenuPrice("Indiquez un nom pour l’article à emporter.");
  if (overrides.active !== undefined && typeof overrides.active !== "boolean") {
    throw invalidMenuPrice("État d’activation invalide.");
  }
  payload.price = overrides.price === undefined ? projection.price ?? 0 : menuSalePrice(overrides.price);
  if (overrides.options !== undefined && (!Array.isArray(overrides.options) || overrides.options.length !== projection.options.length)) {
    throw invalidMenuPrice("Les prix doivent correspondre aux formules du menu.");
  }
  payload.options = projection.options.map((option, index) => {
    const change = overrides.options?.[index];
    if (overrides.options && (!change || (change.name !== undefined && typeof change.name !== "string"))) {
      throw invalidMenuPrice("Option de vente invalide.");
    }
    if (change?._id && String(change._id) !== String(option._id)) {
      throw invalidMenuPrice("Identifiant de formule incompatible avec le menu.");
    }
    return {
      _id: option._id,
      name: change?.name?.trim() || option.name,
      price: change?.price === undefined ? option.price ?? 0 : menuSalePrice(change.price),
    };
  });
  validateMenuSalePrice(payload);
}

function updateMenuCatalogueItem(item, input, normalized) {
  if (item.sourceMenuVersion !== 2) return normalized;
  if (!Array.isArray(input.options)) throw invalidMenuPrice("Liste d’options invalide.");
  const options = input.options.map((option, index) => {
    if (typeof option?.name !== "string" || !option.name.trim() || (option._id != null && !isObjectIdOrHexString(option._id))) {
      throw invalidMenuPrice("Option de vente invalide.");
    }
    return {
      _id: option._id ?? item.options[index]?._id,
      name: option.name.trim(),
      price: menuSalePrice(option.price),
    };
  });
  const ids = options.map(({ _id }) => _id).filter(Boolean).map(String);
  if (new Set(ids).size !== ids.length) throw invalidMenuPrice("Identifiants d’options en double.");
  const next = { ...normalized, options, price: menuSalePrice(input.price) };
  validateMenuSalePrice({ ...next, sourceMenuVersion: 2 });
  return next;
}

module.exports = { catalogueMenuSources, projectMenuImport, applyMenuImport, updateMenuCatalogueItem };
