export function newMenuId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function parseEuros(value) {
  const raw = value.trim();
  if (!raw) return undefined;
  const match = /^(\d+)(?:[,.](\d{1,2}))?$/.exec(raw);
  if (!match) return NaN;
  const number = Number(match[1] + (match[2] || "").padEnd(2, "0"));
  return Number.isSafeInteger(number) ? number : NaN;
}

function eurosField(amount) {
  if (amount == null) return "";
  const digits = String(amount).padStart(3, "0");
  return `${digits.slice(0, -2)},${digits.slice(-2)}`;
}

export function formatAmount(amount, locale = "fr") {
  if (amount == null || !Number.isSafeInteger(amount)) return "";
  const amountBig = BigInt(amount);
  const formatter = new Intl.NumberFormat(locale, { style: "currency", currency: "EUR", minimumFractionDigits: 2 });
  return formatter.formatToParts(amountBig / 100n).map(({ type, value }) =>
    type === "fraction" ? String(amountBig % 100n).padStart(2, "0") : value,
  ).join("");
}

export function emptyDraft() {
  return { name: "", description: "", visible: true, categories: [], kind: "single", singlePrice: "", formulas: [] };
}

export function menuDraft(menu) {
  return {
    name: menu.name ?? "", description: menu.description ?? "", visible: menu.visible === true,
    categories: (menu.categories || []).map((category) => ({
      _id: category._id, name: category.name ?? "", description: category.description ?? "",
      dishes: (category.dishes || []).map((dish) => ({
        ...copiedDish(dish, () => dish._id),
        supplement: eurosField(dish.supplementMinor),
        ...(dish.separatorAfter && { separatorAfter: dish.separatorAfter }),
      })),
    })),
    kind: menu.pricing?.kind ?? "single", singlePrice: eurosField(menu.pricing?.amountMinor),
    formulas: (menu.pricing?.formulas || []).map((formula) => ({
      _id: formula._id, categoryIds: [...formula.categoryIds], price: eurosField(formula.amountMinor),
      nameOverride: formula.nameOverride ?? "", description: formula.description ?? "",
    })),
  };
}

export function copiedDish(source, id = newMenuId) {
  return { _id: id(), name: source.name ?? "", description: source.description ?? "", supplement: "" };
}

export function repairPairs(previous, next) {
  const pairs = new Map(previous.slice(0, -1).map((dish, index) =>
    [`${dish._id}:${previous[index + 1]._id}`, dish.separatorAfter || "or"],
  ));
  return next.map(({ separatorAfter: _separator, ...dish }, index) => ({
    ...dish,
    ...(next[index + 1] && { separatorAfter: pairs.get(`${dish._id}:${next[index + 1]._id}`) ?? "or" }),
  }));
}

export function reorderById(items, from, to) {
  const index = (id) => items.findIndex((item) => (item._id ?? item.id) === id);
  const first = index(from), second = index(to);
  if (first < 0 || second < 0 || first === second) return items;
  const arranged = items.slice();
  const [moved] = arranged.splice(first, 1);
  arranged.splice(second, 0, moved);
  return arranged;
}

export function titleForFormula(formula, categories) {
  if (formula.nameOverride?.trim()) return formula.nameOverride;
  const titles = new Map(categories.map(({ _id, name }) => [_id, name]));
  return formula.categoryIds.map((id) => titles.get(id)).filter((name) => name?.trim()).join(" + ");
}

export function categoriesForMenuPreview({ kind, formulas, categories }) {
  if (kind !== "formulas") return categories;

  const formulaCategoryIds = new Set(formulas.flatMap((formula) => formula.categoryIds));
  return categories.filter((category) =>
    !formulaCategoryIds.has(category._id) || category.dishes.length > 0 || category.description?.trim(),
  );
}

export function removeCategory(draft, id) {
  return { ...draft, categories: draft.categories.filter((cat) => cat._id !== id),
    formulas: draft.formulas.map((formula) => ({
      ...formula, categoryIds: formula.categoryIds.filter((categoryId) => categoryId !== id),
    })),
  };
}

const description = (value) => value ? { description: value } : {};

export function menuPayload(draft) {
  const errors = {};
  function amount(value, path, required = false) {
    const minor = parseEuros(value);
    if (Number.isNaN(minor) || (required && minor === undefined)) {
      errors[path] = required && minor === undefined ? "priceRequired" : "invalidAmount";
      return undefined;
    }
    return minor;
  }
  const categoryIds = new Set(draft.categories.map(({ _id }) => _id));
  const categories = draft.categories.map((cat, index) => {
    const path = `categories.${index}`;
    if (!cat.name.trim()) errors[`${path}.name`] = "nameRequired";
    return {
      _id: cat._id, name: cat.name, ...description(cat.description),
      dishes: cat.dishes.map((dish, dishIndex) => {
        const dishPath = `${path}.dishes.${dishIndex}`;
        if (!dish.name.trim()) errors[`${dishPath}.name`] = "nameRequired";
        const supplementMinor = amount(dish.supplement, `${dishPath}.supplementMinor`);
        return {
          _id: dish._id, name: dish.name, ...description(dish.description),
          ...(supplementMinor !== undefined && { supplementMinor }),
          ...(dishIndex < cat.dishes.length - 1 && { separatorAfter: dish.separatorAfter === "and" ? "and" : "or" }),
        };
      }),
    };
  });
  let pricing;
  if (draft.kind === "formulas") {
    if (!draft.formulas.length) errors.pricing = "formulaRequired";
    const formulas = draft.formulas.map((formula, index) => {
      const path = `pricing.formulas.${index}`;
      if (!formula.categoryIds.length || !formula.categoryIds.every((id) => categoryIds.has(id))) {
        errors[`${path}.categoryIds`] = "categoryRequired";
      }
      return {
        _id: formula._id, categoryIds: [...formula.categoryIds],
        amountMinor: amount(formula.price, `${path}.amountMinor`, true),
        ...(formula.nameOverride.trim() && { nameOverride: formula.nameOverride }),
        ...description(formula.description),
      };
    });
    pricing = { kind: "formulas", formulas };
  } else {
    const amountMinor = amount(draft.singlePrice, "pricing.amountMinor");
    pricing = { kind: "single", ...(amountMinor !== undefined && { amountMinor }) };
  }
  if (!draft.name.trim() && !draft.description.trim() && !categories.length &&
    pricing.amountMinor === undefined && !pricing.formulas?.length) errors.content = "contentRequired";
  return { errors, data: {
    ...(draft.name.trim() && { name: draft.name }), ...description(draft.description),
    visible: draft.visible, categories, pricing,
  } };
}

export function menuRequestError(error) {
  const structured = error?.response?.data?.error;
  return { code: structured?.code ?? (error?.response ? "REQUEST" : "NETWORK"),
    message: structured?.message ?? error?.response?.data?.message,
    fields: structured?.fields ?? [] };
}

export async function saveMenuDraft(api, draft, { id, revision, key }) {
  const { errors, data } = menuPayload(draft);
  if (Object.keys(errors).length) return { errors };
  return id ? api.update(id, data, revision) : api.create(data, key);
}
