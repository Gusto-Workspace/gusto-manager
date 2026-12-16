const { createHash } = require("node:crypto");
const { BSON, ObjectId } = require("mongodb");
const Menu = require("../../models/menu.model");

const { EJSON } = BSON;
const own = (value, key) => Object.hasOwn(value, key);
const isId = (value) => value?._bsontype === "ObjectId";
const text = (value) => typeof value === "string" && value.trim().length > 0;
const numericBsonTypes = ["Int32", "Long", "Double", "Decimal128"];
const historicalFields = [
  "_id", "restaurant_id", "name", "description", "visible", "created_at", "updated_at",
  "__v", "type", "price", "combinations", "dishes", "menuDishes", "customGroups",
];
const generalFields = ["name", "description", "created_at"];
const relations = ["or", "and"];

function requireRule(condition, message) {
  if (!condition) throw new Error(message);
}

function requireFields(record, fields, path) {
  requireRule(record && Object.getPrototypeOf(record) === Object.prototype, `${path}: expected an object`);
  for (const field of Object.keys(record)) {
    requireRule(fields.includes(field), `${path}.${field}: unknown field`);
  }
}

function requireArray(value, path) {
  requireRule(Array.isArray(value), `${path}: expected an array`);
  return value;
}

function optionalArray(record, field) {
  return own(record, field) ? requireArray(record[field], field) : [];
}

function optionalText(value, path) {
  requireRule(value == null || typeof value === "string", `${path}: expected text`);
}

function validDate(value) {
  return value instanceof Date && Number.isFinite(value.getTime());
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
  }
  return value;
}

function canonical(value) {
  return JSON.stringify(sortKeys(EJSON.serialize(value, { relaxed: false })));
}

function digest(value) {
  return createHash("sha256").update(canonical(value)).digest("hex");
}

const same = (left, right) => canonical(left) === canonical(right);

function newId(menuId, location) {
  const hash = createHash("sha256").update(`gusto-menu-v2/${menuId}/${location}`).digest("hex");
  return new ObjectId(hash.slice(0, 24));
}

function numberValue(value) {
  return typeof value === "number" || numericBsonTypes.includes(value?._bsontype)
    ? Number(value.toString())
    : NaN;
}

function safeInteger(value, path) {
  const number = numberValue(value);
  // Decimal128 can round to a different JS integer while still appearing safe.
  const exact = value?._bsontype !== "Decimal128" || String(number) === value.toString();
  requireRule(exact && Number.isSafeInteger(number) && number >= 0, `${path}: expected a non-negative safe integer`);
  return number;
}

function cents(value, path) {
  const match = Number.isFinite(numberValue(value))
    && /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(value.toString());
  requireRule(match, `${path}: price cannot be represented in cents`);
  const [, whole, fraction = "", exponent = "0"] = match;
  const digits = (whole + fraction).replace(/^0+/, "");
  if (!digits) return 0;
  const shift = Number(exponent) + 2 - fraction.length;
  const significant = digits.replace(/0+$/, "");
  const zeros = digits.length - significant.length + shift;
  requireRule(zeros >= 0 && significant.length + zeros <= 16, `${path}: price cannot be represented in safe cents`);
  const minor = Number(significant + "0".repeat(zeros));
  requireRule(Number.isSafeInteger(minor), `${path}: price cannot be represented in safe cents`);
  return minor;
}

function indexUnique(items, getId, path) {
  const index = new Map();
  for (const item of items) {
    const id = getId(item);
    requireRule(isId(id), `${path}: invalid ObjectId`);
    requireRule(!index.has(String(id)), `${path}: duplicate identifier ${id}`);
    index.set(String(id), item);
  }
  return index;
}

function cardIndex(restaurant) {
  const entries = [];
  const groups = new Map();
  const ids = new Set();
  function remember(id) {
    requireRule(isId(id) && !ids.has(String(id)), "ambiguous or invalid card identifier");
    ids.add(String(id));
  }
  for (const category of optionalArray(restaurant, "dish_categories")) {
    remember(category._id);
    groups.set(String(category._id), category);
    const add = (dish) => {
      remember(dish._id);
      entries.push({ dish, category });
    };
    optionalArray(category, "dishes").forEach(add);
    for (const sub of optionalArray(category, "subCategories")) {
      remember(sub._id);
      optionalArray(sub, "dishes").forEach(add);
    }
  }
  return { entries, groups, ids };
}

function snapshotIndexes(snapshot) {
  requireFields(snapshot, ["menus", "restaurants", "links"], "snapshot");
  const menus = indexUnique(requireArray(snapshot.menus, "menus"), (menu) => menu._id, "menus");
  const restaurants = indexUnique(requireArray(snapshot.restaurants, "restaurants"), (restaurant) => restaurant._id, "restaurants");
  const linked = new Set();
  for (const restaurant of restaurants.values()) {
    for (const ref of optionalArray(restaurant, "menus")) {
      const menu = menus.get(String(ref));
      requireRule(isId(ref) && menu && String(menu.restaurant_id) === String(restaurant._id)
        && !linked.has(String(ref)), `incoherent attachment: restaurant ${restaurant._id}, menu ${ref}`);
      linked.add(String(ref));
    }
  }
  for (const menu of menus.values()) {
    requireRule(isId(menu.restaurant_id) && linked.has(String(menu._id)), `missing owner attachment: menu ${menu._id}`);
  }
  const links = indexUnique(requireArray(snapshot.links, "links"), (link) => link.articleId, "catalogue links");
  for (const link of links.values()) {
    const menu = menus.get(String(link.sourceItemId));
    requireRule(link.sourceType === "menu" && isId(link.restaurantId) && isId(link.sourceItemId)
      && menu && String(menu.restaurant_id) === String(link.restaurantId), `unresolved or cross-restaurant catalogue source: article ${link.articleId}`);
  }
  return restaurants;
}

function validateOrphanRemovals(snapshot, removals) {
  requireArray(removals, "orphan removals");
  if (!removals.length) return new Set();
  const originals = indexUnique(requireArray(snapshot.menus, "menus"), (menu) => menu._id, "menus");
  const owners = new Set(snapshot.restaurants.map(({ _id }) => String(_id)));
  const attached = new Set(snapshot.restaurants.flatMap((restaurant) => optionalArray(restaurant, "menus").map(String)));
  const linked = new Set(snapshot.links.map(({ sourceItemId }) => String(sourceItemId)));
  const approved = new Set();
  for (const removal of removals) {
    requireFields(removal, ["menuId", "sha256"], "orphan removal");
    const { menuId, sha256 } = removal;
    requireRule(typeof menuId === "string" && /^[a-f0-9]{24}$/.test(menuId), "invalid orphan menu id");
    requireRule(!approved.has(menuId), `duplicate orphan approval: ${menuId}`);
    const original = originals.get(menuId);
    requireRule(original && ["fixed", "custom"].includes(original.type) && !own(original, "schemaVersion")
      && isId(original.restaurant_id), `orphan approval does not identify a legacy menu: ${menuId}`);
    requireRule(sha256 === digest(original), `orphan fingerprint mismatch: ${menuId}`);
    requireRule(!owners.has(String(original.restaurant_id)), `orphan still has a restaurant owner: ${menuId}`);
    requireRule(!attached.has(menuId), `orphan still has a restaurant attachment: ${menuId}`);
    requireRule(!linked.has(menuId), `orphan still has a catalogue link: ${menuId}`);
    approved.add(menuId);
  }
  return approved;
}

function copyOptional(record, fields) {
  return Object.fromEntries(fields.filter((key) => own(record, key)).map((key) => [key, record[key]]));
}

function priceSingle(menu) {
  if (!own(menu, "price")) return { kind: "single" };
  return { kind: "single", amountMinor: menu.price === null ? null : cents(menu.price, "price") };
}

function identicalFixedLabels(menu) {
  const shared = new Set();
  const seen = new Set();
  const ambiguous = new Set();
  for (const formula of optionalArray(menu, "combinations")) {
    const inFormula = new Set();
    for (const label of requireArray(formula?.categories, "formula categories")) {
      if (inFormula.has(label)) ambiguous.add(label);
      if (seen.has(label)) shared.add(label);
      inFormula.add(label);
    }
    for (const label of inFormula) seen.add(label);
  }
  return [...shared].filter((label) => !ambiguous.has(label));
}

function convertFixed(menu, options) {
  const combinations = optionalArray(menu, "combinations");
  const categories = [];
  const approvedLabels = options.mergeFixedLabels || [];
  const merged = new Map();
  requireRule(!options.flatOrder, "flatOrder only applies to custom menus without groups");
  requireRule(["dishes", "customGroups", "menuDishes"].every((key) => !optionalArray(menu, key).length),
    "fixed menu also contains a dish composition");
  if (!combinations.length) {
    requireRule(!approvedLabels.length, "mergeFixedLabels requires matching fixed formula occurrences");
    return { categories, pricing: priceSingle(menu) };
  }
  requireRule(menu.price == null, "global price and formula pricing coexist");
  const seenApproved = new Set();
  const formulas = combinations.map((formula, index) => {
    requireFields(formula, ["_id", "categories", "description", "price"], `combinations[${index}]`);
    optionalText(formula.description, "formula description");
    const labels = requireArray(formula.categories, "formula categories");
    requireRule(labels.length && labels.every(text), "formula lacks usable category labels");
    const used = new Set();
    const categoryIds = labels.map((label, position) => {
      if (approvedLabels.includes(label)) {
        requireRule(!used.has(label), `approved merge would collapse repeated label in the same formula: ${label}`);
        used.add(label);
        if (merged.has(label)) {
          seenApproved.add(label);
          return merged.get(label);
        }
      }
      const _id = newId(menu._id, `formula/${index}/category/${position}`);
      if (approvedLabels.includes(label)) merged.set(label, _id);
      categories.push({ _id, name: label, dishes: [] });
      return _id;
    });
    if (own(formula, "_id")) requireRule(isId(formula._id), "invalid historical formula identifier");
    return {
      _id: formula._id || newId(menu._id, `formula/${index}`),
      categoryIds,
      amountMinor: cents(formula.price, "formula price"),
      ...copyOptional(formula, ["description"]),
    };
  });
  requireRule(approvedLabels.every((label) => seenApproved.has(label)), "mergeFixedLabels contains a label without repeated occurrences");
  return { categories, pricing: { kind: "formulas", formulas } };
}

function convertCustom(menu, card, options, notes) {
  requireRule(!options.mergeFixedLabels, "mergeFixedLabels only applies to fixed menus");
  requireRule(!optionalArray(menu, "combinations").length, "custom menu also contains tariff combinations");
  const localRecords = optionalArray(menu, "menuDishes");
  for (const dish of localRecords) requireFields(dish, ["_id", "name", "description"], "menuDishes");
  const local = indexUnique(localRecords, (dish) => dish._id, "menuDishes");
  const entries = indexUnique(card.entries, (entry) => entry.dish._id, "card dishes");
  const referencedLocal = new Set();
  function resolve(id) {
    requireRule(isId(id), "invalid historical dish reference");
    const key = String(id);
    const entry = entries.get(key);
    const localDish = local.get(key);
    requireRule(!(entry && localDish), `ambiguous dish reference ${id}`);
    requireRule(entry || localDish, `unresolved dish reference ${id}`);
    if (localDish) referencedLocal.add(key);
    return entry || { dish: localDish };
  }
  const groups = optionalArray(menu, "customGroups");
  const flat = optionalArray(menu, "dishes");
  let structure;
  if (groups.length) {
    requireRule(!options.flatOrder, "flatOrder only applies to custom menus without groups");
    structure = groups.map((group) => {
      requireFields(group, ["_id", "categoryId", "categoryName", "relation", "relations", "dishes"], "customGroups");
      if (own(group, "_id")) requireRule(isId(group._id), "invalid historical category identifier");
      optionalText(group.categoryId, "categoryId");
      optionalText(group.categoryName, "categoryName");
      const dishes = requireArray(group.dishes, "group dishes");
      const separators = optionalArray(group, "relations");
      requireRule(separators.length <= Math.max(0, dishes.length - 1) && separators.every((item) => relations.includes(item))
        && (!own(group, "relation") || relations.includes(group.relation)), "invalid historical separators");
      const copied = dishes.map(resolve);
      return {
        _id: group._id,
        name: group.categoryName ?? card.groups.get(group.categoryId)?.name ?? copied[0]?.category?.name,
        entries: copied,
        separators: dishes.slice(1).map((_, index) => separators[index] ?? group.relation ?? "or"),
      };
    });
    requireRule(!flat.length || same(flat, groups.flatMap((group) => group.dishes)), "grouped and flat dish references disagree");
  } else {
    const stored = flat.map(resolve);
    const selected = new Set(flat.map(String));
    const dashboard = card.entries.filter(({ dish }) => selected.has(String(dish._id)));
    requireRule(stored.every(({ category }) => category), "flat dishes include a local dish without category");
    if (!same(stored.map(({ dish }) => dish._id), dashboard.map(({ dish }) => dish._id))) {
      requireRule(options.flatOrder, "stored and Dashboard dish order differ; approve flatOrder explicitly");
      requireRule(options.flatOrder !== "dashboard" || dashboard.length === stored.length,
        "Dashboard order would drop dish occurrences");
      notes.push(`Flat dish order approved: ${options.flatOrder}`);
    }
    structure = [];
    for (const entry of options.flatOrder === "dashboard" ? dashboard : stored) {
      const group = structure.at(-1);
      if (!group || !entry.category._id.equals(group.categoryId)) {
        structure.push({ categoryId: entry.category._id, name: entry.category.name, entries: [entry] });
      } else {
        group.entries.push(entry);
      }
    }
    for (const group of structure) group.separators = group.entries.slice(1).map(() => "or");
  }
  requireRule(referencedLocal.size === local.size, "unreferenced menuDishes would be lost");
  const categories = structure.map((group, categoryIndex) => {
    requireRule(text(group.name), "historical group has no recoverable category name");
    return {
      _id: group._id || newId(menu._id, `category/${categoryIndex}`),
      name: group.name,
      dishes: group.entries.map(({ dish }, index) => {
        requireRule(text(dish.name), `dish ${dish._id} has no recoverable name`);
        optionalText(dish.description, "dish description");
        return {
          _id: newId(menu._id, `category/${categoryIndex}/dish/${index}`),
          name: dish.name,
          ...copyOptional(dish, ["description"]),
          ...(index < group.separators.length && { separatorAfter: group.separators[index] }),
        };
      }),
    };
  });
  return { categories, pricing: priceSingle(menu) };
}

function validateV2(menus) {
  indexUnique(requireArray(menus, "V2 menus"), (menu) => menu._id, "V2 menus");
  for (const menu of menus) {
    requireRule(isId(menu.restaurant_id) && numberValue(menu.schemaVersion) === 2, `menu ${menu._id}: invalid version or restaurant`);
    requireRule(typeof menu.visible === "boolean" && menu.currency === "EUR", `menu ${menu._id}: invalid visible or currency`);
    optionalText(menu.name, "name");
    optionalText(menu.description, "description");
    requireRule(!own(menu, "created_at") || validDate(menu.created_at), "invalid created_at");
    requireRule(validDate(menu.updated_at), "invalid updated_at");
    safeInteger(menu.__v, "__v");
    const categories = indexUnique(requireArray(menu.categories, "categories"), (category) => category._id, "categories");
    for (const category of categories.values()) {
      requireRule(text(category.name), "invalid category name");
      optionalText(category.description, "category description");
      for (const dish of requireArray(category.dishes, "dishes")) {
        requireRule(isId(dish._id) && text(dish.name), "invalid dish id or name");
        optionalText(dish.description, "dish description");
        if (dish.supplementMinor != null) safeInteger(dish.supplementMinor, "supplementMinor");
      }
    }
    requireRule(menu.pricing && ["single", "formulas"].includes(menu.pricing.kind), "invalid pricing kind");
    if (own(menu.pricing, "formulas")) {
      indexUnique(requireArray(menu.pricing.formulas, "formulas"), (formula) => formula._id, "formulas");
      for (const formula of menu.pricing.formulas) {
        safeInteger(formula.amountMinor, "formula amountMinor");
        requireRule(requireArray(formula.categoryIds, "categoryIds").every(isId), "invalid referenced category id");
        optionalText(formula.nameOverride, "nameOverride");
        optionalText(formula.description, "formula description");
      }
    }
    if (menu.pricing.amountMinor != null) safeInteger(menu.pricing.amountMinor, "amountMinor");
    const native = EJSON.deserialize(EJSON.serialize(menu, { relaxed: false }), { relaxed: true });
    const document = new Menu(native);
    document.isNew = false;
    const error = document.validateSync();
    requireRule(!error, `menu ${menu._id}: V2 validation failed (${error && Object.keys(error.errors).join(", ")})`);
  }
  return menus;
}

function prepareMigration(snapshot, {
  decisions = {}, now = new Date(), mergeIdenticalFixedLabels = false, removeOrphans = [],
} = {}) {
  const errors = [];
  const transformations = [];
  const candidate = [];
  let effectiveDecisions;
  try {
    requireRule(validDate(now), "invalid migration preview date");
    const removed = validateOrphanRemovals(snapshot, removeOrphans);
    const retained = snapshot.menus.filter(({ _id }) => !removed.has(String(_id)));
    const restaurants = snapshotIndexes({ ...snapshot, menus: retained });
    const sources = new Set(snapshot.menus.map(({ _id }) => String(_id)));
    const cards = new Map();
    for (const restaurant of restaurants.values()) {
      requireRule(["currency", "currencyCode", "currency_code", "devise"].every((field) =>
        !own(restaurant, field) || (typeof restaurant[field] === "string" && /^eur$/i.test(restaurant[field]))),
      `currency outside EUR on restaurant ${restaurant._id}`);
      const card = cardIndex(restaurant);
      cards.set(String(restaurant._id), card);
      for (const id of card.ids) sources.add(id);
    }
    requireFields(decisions, retained.map(({ _id }) => String(_id)), "decisions");
    effectiveDecisions = { ...decisions };
    for (const menu of retained) {
      const menuId = String(menu._id);
      try {
        requireFields(menu, historicalFields, "menu");
        requireRule(["fixed", "custom"].includes(menu.type), "unknown legacy menu type");
        requireRule(!own(menu, "visible") || typeof menu.visible === "boolean", "invalid legacy visibility");
        let options = own(decisions, menuId) ? decisions[menuId] : {};
        requireFields(options, ["mergeFixedLabels", "flatOrder"], "menu conversion decision");
        if (mergeIdenticalFixedLabels && menu.type === "fixed" && !own(options, "mergeFixedLabels")) {
          const labels = identicalFixedLabels(menu);
          if (labels.length) {
            options = { ...options, mergeFixedLabels: labels };
            effectiveDecisions[menuId] = options;
          }
        }
        if (own(options, "mergeFixedLabels")) {
          const labels = requireArray(options.mergeFixedLabels, "mergeFixedLabels");
          requireRule(labels.every(text) && new Set(labels).size === labels.length, "invalid approved labels");
        }
        requireRule(!own(options, "flatOrder") || ["stored", "dashboard"].includes(options.flatOrder), "invalid flatOrder");
        const notes = [];
        if (!own(menu, "visible")) notes.push("Absent legacy visibility materialized as visible");
        for (const dish of optionalArray(menu, "menuDishes")) sources.add(String(dish?._id));
        if (options.mergeFixedLabels?.length) notes.push(`Approved merged labels: ${options.mergeFixedLabels.join(", ")}`);
        const revision = own(menu, "__v") ? safeInteger(menu.__v, "legacy revision") : 0;
        const composition = menu.type === "fixed" ? convertFixed(menu, options) :
          convertCustom(menu, cards.get(String(menu.restaurant_id)), options, notes);
        const converted = {
          _id: menu._id,
          restaurant_id: menu.restaurant_id,
          schemaVersion: 2,
          currency: "EUR",
          visible: menu.visible !== false,
          ...copyOptional(menu, generalFields),
          updated_at: now,
          __v: revision + 1,
          ...composition,
        };
        validateV2([converted]);
        candidate.push(converted);
        transformations.push({
          menuId, from: menu.type, categories: converted.categories.length,
          dishes: converted.categories.reduce((total, category) => total + category.dishes.length, 0),
          formulas: converted.pricing.formulas?.length || 0, notes,
        });
      } catch (error) {
        errors.push({ menuId, message: error.message });
      }
    }
    if (errors.length) return { errors, transformations };
    validateIndependent(candidate, sources);
  } catch (error) {
    errors.push({ message: error.message });
  }
  return {
    errors,
    transformations,
    ...(errors.length === 0 && { plan: {
      version: removeOrphans.length ? 2 : 1, snapshot, decisions: effectiveDecisions,
      previewAt: now, candidate, ...(removeOrphans.length && { removeOrphans }),
    } }),
  };
}

function validateIndependent(candidate, sources) {
  const ids = new Set(sources);
  for (const menu of candidate) {
    for (const category of menu.categories) {
      for (const item of [category, ...category.dishes]) {
        const key = String(item._id);
        requireRule(!ids.has(key), `candidate menu ${menu._id}: category or dish id collision ${key}`);
        ids.add(key);
      }
    }
  }
}

function comparableCandidate(menu, expected, original) {
  requireRule(menu.categories.length === expected.categories.length, `candidate menu ${menu._id}: category count changed`);
  const mapped = new Map();
  const groups = optionalArray(original, "customGroups");
  if (original.type === "fixed") {
    const reverse = new Map();
    for (const [index, formula] of (menu.pricing.formulas || []).entries()) {
      for (const [position, id] of formula.categoryIds.entries()) {
        const target = expected.pricing.formulas?.[index]?.categoryIds[position];
        requireRule(target && (!mapped.has(String(id)) || mapped.get(String(id)).equals(target))
          && (!reverse.has(String(target)) || reverse.get(String(target)).equals(id)),
        `candidate menu ${menu._id}: fixed category reuse differs from approved conversion`);
        mapped.set(String(id), target);
        reverse.set(String(target), id);
      }
    }
  }
  const categories = menu.categories.map((category, index) => {
    const planned = original.type === "fixed"
      ? expected.categories.find(({ _id }) => _id.equals(mapped.get(String(category._id))))
      : expected.categories[index];
    requireRule(planned, `candidate menu ${menu._id}: unmapped category`);
    requireRule(!groups[index]?._id || same(category._id, groups[index]._id),
      `candidate menu ${menu._id}: historical group id changed`);
    mapped.set(String(category._id), planned._id);
    return { ...category, _id: planned._id, dishes: category.dishes.map((dish, position) =>
      ({ ...dish, _id: planned.dishes[position]?._id })),
    };
  });
  if (original.type === "fixed") categories.sort((left, right) =>
    expected.categories.findIndex(({ _id }) => _id.equals(left._id)) -
    expected.categories.findIndex(({ _id }) => _id.equals(right._id)));
  const formulas = menu.pricing.formulas?.map((formula, index) => {
    const historicalId = original.combinations?.[index]?._id;
    requireRule(!historicalId || same(formula._id, historicalId), `candidate menu ${menu._id}: historical formula id changed`);
    return { ...formula, _id: expected.pricing.formulas?.[index]?._id,
      categoryIds: formula.categoryIds.map((id) => mapped.get(String(id))) };
  });
  const pricing = { ...menu.pricing, ...(formulas && { formulas }) };
  const native = (value) => EJSON.deserialize(EJSON.serialize(value, { relaxed: false }), { relaxed: true });
  return native({ ...menu, updated_at: expected.updated_at, categories, pricing });
}

function validateCandidate(candidate, plan) {
  validateV2(candidate);
  const sourceIds = new Set(plan.snapshot.menus.map(({ _id }) => String(_id)));
  for (const original of plan.snapshot.menus) {
    for (const dish of optionalArray(original, "menuDishes")) sourceIds.add(String(dish._id));
  }
  for (const restaurant of plan.snapshot.restaurants) {
    for (const id of cardIndex(restaurant).ids) sourceIds.add(id);
  }
  validateIndependent(candidate, sourceIds);
  requireRule(candidate.length === plan.candidate.length, "candidate menu count changed");
  const actual = new Map(candidate.map((menu) => [String(menu._id), menu]));
  const expectedMenus = new Map(plan.candidate.map((menu) => [String(menu._id), menu]));
  const removed = new Set((plan.removeOrphans || []).map(({ menuId }) => menuId));
  for (const original of plan.snapshot.menus) {
    if (removed.has(String(original._id))) continue;
    const expected = expectedMenus.get(String(original._id));
    const menu = actual.get(String(original._id));
    requireRule(menu && expected && same(
      comparableCandidate(menu, expected, original),
      comparableCandidate(expected, expected, original),
    ), `candidate menu ${original._id}: content, order or identity differs from approved conversion`);
  }
  return candidate;
}

function verifyPlan(plan) {
  requireFields(plan, ["version", "snapshot", "decisions", "previewAt", "candidate", "removeOrphans"], "migration plan");
  const version = numberValue(plan.version);
  requireRule((version === 1 && !own(plan, "removeOrphans"))
    || (version === 2 && Array.isArray(plan.removeOrphans) && plan.removeOrphans.length),
  "unsupported migration plan version or missing orphan approvals");
  const result = prepareMigration(plan.snapshot, {
    decisions: plan.decisions, now: plan.previewAt, removeOrphans: plan.removeOrphans,
  });
  requireRule(result.plan, `invalid migration source: ${result.errors.map(({ message }) => message).join("; ")}`);
  validateCandidate(plan.candidate, result.plan);
  return plan;
}

module.exports = { canonical, digest, prepareMigration, validateCandidate, validateV2, verifyPlan, validateOrphanRemovals };
