const Menu = require("../../models/menu.model");

function orderedMenus(restaurantId, ids, { visibleOnly = false, session = null } = {}) {
  if (!ids?.length) return Promise.resolve([]);
  return Menu.find({
    _id: { $in: ids },
    restaurant_id: restaurantId,
    schemaVersion: 2,
    ...(visibleOnly && { visible: true }),
  }).session(session).then((menus) => {
    const indexed = new Map(menus.map((menu) => [String(menu._id), menu]));
    return ids.map((id) => indexed.get(String(id))).filter(Boolean);
  });
}

function optionalValues(doc, fields) {
  return Object.fromEntries(fields.flatMap((field) => doc[field] == null ? [] : [[field, doc[field]]]));
}

function serializeMenu(menu, { privateRead = false } = {}) {
  const categories = menu.categories.map((category) => ({
    _id: String(category._id),
    name: category.name,
    ...optionalValues(category, ["description"]),
    dishes: category.dishes.map((dish) => ({
      _id: String(dish._id),
      name: dish.name,
      ...optionalValues(dish, ["description", "supplementMinor", "separatorAfter"]),
    })),
  }));
  const pricing = { kind: menu.pricing.kind, ...optionalValues(menu.pricing, ["amountMinor"]) };
  if (pricing.kind === "formulas") {
    pricing.formulas = menu.pricing.formulas.map((formula) => ({
      _id: String(formula._id),
      categoryIds: formula.categoryIds.map(String),
      amountMinor: formula.amountMinor,
      ...optionalValues(formula, ["nameOverride", "description"]),
      displayName: menu.formulaName(formula),
    }));
  }
  return {
    id: String(menu._id),
    ...optionalValues(menu, ["name", "description"]),
    currency: menu.currency,
    pricing,
    categories,
    ...(privateRead && {
      visible: menu.visible,
      revision: menu.__v ?? 0,
      created_at: menu.created_at,
      updated_at: menu.updated_at,
    }),
  };
}

module.exports = { orderedMenus, serializeMenu };
