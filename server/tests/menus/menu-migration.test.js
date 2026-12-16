const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const { digest, prepareMigration, validateCandidate, validateV2, verifyPlan } = require("../../scripts/menus/migration-plan");

const id = () => new ObjectId();
const date = new Date("2025-01-03T08:30:00Z");
function fixture(type, fields = {}, card = []) {
  const restaurant = { _id: id(), name: "Restaurant fictif", dish_categories: card };
  const menu = { _id: id(), restaurant_id: restaurant._id, created_at: date, name: "Menu", type, ...fields };
  restaurant.menus = [menu._id];
  return { menus: [menu], restaurants: [restaurant], links: [] };
}

test("fixed conversion retains each occurrence by default and merges only explicitly approved labels", () => {
  const snapshot = fixture("fixed", {
    visible: false,
    description: "Menu\ndu jour ",
    __v: 3,
    combinations: [
      { _id: id(), categories: ["Plat", "Plat"], price: 9.9 },
      { _id: id(), categories: ["Plat", "Dessert"], price: 12.5, description: "A\n\nB" },
    ],
  });
  const [before] = snapshot.menus;
  const result = prepareMigration(snapshot, { now: date });
  assert.deepEqual(result.errors, []);
  const [after] = result.plan.candidate;
  assert.equal(after.categories.length, 4);
  assert.deepEqual(after.pricing.formulas.map((f) => f._id), before.combinations.map((f) => f._id));
  assert.deepEqual(after.pricing.formulas.map((f) => f.amountMinor), [990, 1250]);
  assert.equal(after.pricing.formulas[1].description, "A\n\nB");
  assert.equal(after.description, before.description);
  assert.equal(after.created_at, before.created_at);
  assert.equal(after.visible, false);
  assert.equal(after.__v, 4);
  assert.deepEqual(prepareMigration(snapshot, { now: date }).plan.candidate, [after]);
  assert.match(prepareMigration(snapshot, {
    decisions: { [before._id]: { mergeFixedLabels: ["Plat"] } },
  }).errors[0].message, /repeat/i);
  before.combinations[0].categories.pop();
  const merged = prepareMigration(snapshot, {
    decisions: { [before._id]: { mergeFixedLabels: ["Plat"] } },
  }).plan.candidate[0];
  assert.equal(merged.categories.length, 2);
  assert.deepEqual(merged.pricing.formulas[0].categoryIds[0], merged.pricing.formulas[1].categoryIds[0]);
});

test("custom groups copy card and local dishes, retain order and individual or historical separators", () => {
  const first = { _id: id(), name: "Carte", description: "Texte\n\noriginal", price: 10 };
  const second = { _id: id(), name: "Sous-catégorie", price: 20 };
  const local = { _id: id(), name: "Local", description: "" };
  const category = { _id: id(), name: "Carte", dishes: [first], subCategories: [{ _id: id(), name: "Sous", dishes: [second] }] };
  const group = { _id: id(), categoryId: String(category._id), categoryName: "Titre d’origine",
    dishes: [second._id, local._id, first._id], relation: "and", relations: ["or"] };
  const snapshot = fixture("custom", {
    customGroups: [group], menuDishes: [local], dishes: group.dishes,
  }, [category]);
  const [after] = prepareMigration(snapshot).plan.candidate;
  assert.deepEqual(after.pricing, { kind: "single" });
  assert.equal(after.visible, true);
  assert.equal(after.__v, 1);
  assert.deepEqual(after.categories[0]._id, group._id);
  assert.equal(after.categories[0].name, group.categoryName);
  const dishes = after.categories[0].dishes;
  assert.deepEqual(dishes.map((d) => d.name), ["Sous-catégorie", "Local", "Carte"]);
  assert.deepEqual(dishes.map((d) => d.description), [undefined, "", first.description]);
  assert.deepEqual(dishes.map((d) => d.separatorAfter), ["or", "and", undefined]);
  assert.ok(dishes.every((d, index) => !d._id.equals(group.dishes[index]) && !("price" in d)));
});

test("flat custom requires an approved order when stored order and Dashboard order diverge", () => {
  const first = { _id: id(), name: "Premier" };
  const second = { _id: id(), name: "Second" };
  const snapshot = fixture("custom", { price: null, dishes: [second._id, first._id] }, [
    { _id: id(), name: "Plat", dishes: [first, second] },
  ]);
  const menuId = String(snapshot.menus[0]._id);
  assert.match(prepareMigration(snapshot).errors[0].message, /order/i);
  const convert = (flatOrder) => prepareMigration(snapshot, { decisions: { [menuId]: { flatOrder } } }).plan.candidate[0];
  const stored = convert("stored");
  assert.deepEqual(stored.categories[0].dishes.map((dish) => dish.name), ["Second", "Premier"]);
  assert.deepEqual(convert("dashboard").categories[0].dishes.map((dish) => dish.name), ["Premier", "Second"]);
  assert.equal(stored.categories[0].dishes[0].separatorAfter, "or");
  assert.deepEqual(stored.pricing, { kind: "single", amountMinor: null });
});

test("blocks orphaned references, lost fields, incompatible amounts and incoherent attachments", () => {
  assert.match(prepareMigration(fixture("custom", { dishes: [id()] })).errors[0].message, /unresolved/i);
  assert.match(prepareMigration(fixture("fixed", { legacyNote: "retain me" })).errors[0].message, /legacyNote/);
  assert.match(prepareMigration(fixture("custom", { price: 12.555 })).errors[0].message, /cent/i);
  const snapshot = fixture("custom");
  snapshot.restaurants[0].menus.push(id());
  assert.match(prepareMigration(snapshot).errors[0].message, /attachment/i);
  snapshot.restaurants[0].menus.pop();
  snapshot.links.push({ restaurantId: snapshot.restaurants[0]._id, articleId: id(), sourceType: "menu", sourceItemId: id() });
  assert.match(prepareMigration(snapshot).errors[0].message, /source/i);
});

test("validates a candidate independently of generated ids but rejects any semantic change", () => {
  const snapshot = fixture("fixed", { combinations: [{ _id: id(), categories: ["Plat"], price: 0 }] });
  const { plan } = prepareMigration(snapshot);
  const [menu] = plan.candidate;
  const newCategoryId = id();
  const external = { ...menu, updated_at: date, categories: [{ ...menu.categories[0], _id: newCategoryId }],
    pricing: { kind: "formulas", formulas: [{ ...menu.pricing.formulas[0], categoryIds: [newCategoryId] }] } };
  assert.doesNotThrow(() => validateCandidate([external], plan));
  assert.throws(() => validateCandidate([{ ...external, name: "Lost" }], plan), /candidate/i);
  assert.throws(() => validateV2([{ ...external, visible: "false" }]), /visible/i);
});

test("automatically shares strictly identical fixed categories only when every formula stays unambiguous", () => {
  const combinations = [
    { _id: id(), categories: ["Plat", "Plat", "Entrée", "Dessert "], price: 9.9 },
    { _id: id(), categories: ["Entrée", "Plat", "Dessert"], price: 12.5, description: "Détail" },
  ];
  const snapshot = fixture("fixed", { combinations, visible: false });
  const { plan, errors } = prepareMigration(snapshot, { mergeIdenticalFixedLabels: true });
  assert.deepEqual(errors, []);
  const [menu] = verifyPlan(plan).candidate;
  assert.equal(menu.categories.length, 6);
  const labels = new Map(menu.categories.map(({ _id, name }) => [String(_id), name]));
  assert.deepEqual(menu.pricing.formulas.map((formula) => formula.categoryIds.map((id) => labels.get(String(id)))),
    combinations.map(({ categories }) => categories));
  assert.deepEqual(menu.pricing.formulas.map((f) => [f._id, f.amountMinor, f.description]),
    [[combinations[0]._id, 990, undefined], [combinations[1]._id, 1250, "Détail"]]);
  assert.equal(menu.visible, false);
});

test("removes only approved fingerprinted legacy menus whose owner, attachment and catalogue link are absent", () => {
  const snapshot = fixture("fixed", { price: 10 });
  const orphan = { _id: id(), restaurant_id: id(), type: "fixed", name: "Orphelin", price: 7 };
  snapshot.menus.push(orphan);
  const removals = [{ menuId: String(orphan._id), sha256: digest(orphan) }];
  const simulate = (source = snapshot, removeOrphans = removals) =>
    prepareMigration(source, { removeOrphans });
  const { plan, errors } = simulate();
  assert.deepEqual(errors, []);
  assert.equal(verifyPlan(plan).candidate.length, 1);
  assert.deepEqual(plan.snapshot.menus, snapshot.menus);
  assert.deepEqual(plan.removeOrphans, removals);
  assert.match(simulate(snapshot, [{ ...removals[0], sha256: "0".repeat(64) }]).errors[0].message, /fingerprint/i);
  assert.match(simulate(snapshot, [...removals, ...removals]).errors[0].message, /duplicate/i);
  assert.match(simulate({ ...snapshot, restaurants: [...snapshot.restaurants, { _id: orphan.restaurant_id }] })
    .errors[0].message, /owner/i);
  assert.match(simulate({ ...snapshot, restaurants: [{ ...snapshot.restaurants[0], menus: [orphan._id] }] })
    .errors[0].message, /attach/i);
  assert.match(simulate({ ...snapshot, links: [{ articleId: id(), sourceItemId: orphan._id }] })
    .errors[0].message, /link/i);
  assert.throws(() => verifyPlan({ ...plan, removeOrphans: [] }), /orphan approvals/i);
});
