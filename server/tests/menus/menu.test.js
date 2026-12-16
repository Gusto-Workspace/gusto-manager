const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongoose").Types;
const Menu = require("../../models/menu.model");

const id = () => new ObjectId();
const simple = (pricing = { kind: "single" }) => ({
  restaurant_id: id(),
  name: "Menu",
  description: "Première ligne\n\nDernière ligne ",
  pricing,
});

test("validates optional price, zero, positive price and multiline text without categories", () => {
  for (const amountMinor of [undefined, null, 0, 1590]) {
    const raw = simple({ kind: "single", ...(amountMinor !== undefined && { amountMinor }) });
    const menu = new Menu(raw);
    assert.equal(menu.validateSync(), undefined);
    assert.equal(menu.pricing.amountMinor, amountMinor);
    assert.equal(menu.description, raw.description);
    assert.equal(menu.schemaVersion, 2);
    assert.equal(menu.visible, false);
    assert.equal(menu.currency, "EUR");
    assert.deepEqual(menu.categories.toObject(), []);
    assert.equal(Menu.collection.name, "menus");
  }
});

test("validates empty and homonymous categories, nested dishes and ordered shared formulas", () => {
  const first = id();
  const second = id();
  const menu = new Menu({
    ...simple({
      kind: "formulas",
      formulas: [
        { categoryIds: [first, second], amountMinor: 2300 },
        { categoryIds: [second, first], nameOverride: "Spéciale", amountMinor: 2500 },
      ],
    }),
    categories: [
      { _id: first, name: "Plat", dishes: [
        { name: "A", separatorAfter: "or" },
        { name: "B", separatorAfter: "and", supplementMinor: 500 },
        { name: "C" },
      ] },
      { _id: second, name: "Plat" },
    ],
  });
  assert.equal(menu.validateSync(), undefined);
  assert.equal(menu.formulaName(menu.pricing.formulas[0]), "Plat + Plat");
  assert.equal(menu.formulaName(menu.pricing.formulas[1]), "Spéciale");
  assert.equal(String(menu.pricing.formulas[1].categoryIds[0]), String(second));
});

test("rejects amounts, illegal pricing branches, invalid ids and empty creation", () => {
  for (const amountMinor of [-1, 0.2, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1, "123", true]) {
    assert.ok(new Menu(simple({ kind: "single", amountMinor })).validateSync(), String(amountMinor));
  }
  for (const pricing of [
    { kind: "single", formulas: [] },
    { kind: "formulas", formulas: [], amountMinor: 0 },
    { kind: "formulas", formulas: [{ amountMinor: 100, categoryIds: [id()] }] },
    { kind: "formulas", formulas: [{ categoryIds: [] }] },
  ]) assert.ok(new Menu(simple(pricing)).validateSync());
  assert.ok(new Menu({ ...simple(), restaurant_id: "invalid" }).validateSync());
  assert.ok(new Menu({ ...simple(), visible: "false" }).validateSync());
  assert.ok(new Menu({ ...simple(), name: 123 }).validateSync());
  assert.ok(new Menu({ restaurant_id: id(), name: " ", pricing: { kind: "single", amountMinor: null } }).validateSync());
  assert.throws(() => new Menu({ ...simple(), type: "fixed" }), /strict/);
});

test("rejects repeated ids and missing, invalid or final separators", () => {
  const same = id();
  for (const categories of [
    [null],
    [{ name: "C", dishes: [null] }],
    [{ _id: same, name: "A" }, { _id: same, name: "B" }],
    [{ name: "C", dishes: [{ _id: same, name: "A", separatorAfter: "or" }, { _id: same, name: "B" }] }],
    [{ name: "C", dishes: [{ name: "A" }, { name: "B" }] }],
    [{ name: "C", dishes: [{ name: "A", separatorAfter: "xor" }, { name: "B" }] }],
    [{ name: "C", dishes: [{ name: "A", separatorAfter: "and" }] }],
  ]) assert.ok(new Menu({ ...simple(), categories }).validateSync());
  const categoryId = id();
  const template = { ...simple(), categories: [{ _id: categoryId, name: "C" }] };
  assert.ok(new Menu({ ...template, pricing: { kind: "formulas", formulas: [
    { amountMinor: 1, categoryIds: [categoryId, categoryId] },
  ] } }).validateSync());
  assert.ok(new Menu({ ...template, pricing: { kind: "formulas", formulas: [
    { _id: same, amountMinor: 1, categoryIds: [categoryId] },
    { _id: same, amountMinor: 2, categoryIds: [categoryId] },
  ] } }).validateSync());
});
