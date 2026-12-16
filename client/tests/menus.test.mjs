import test from "node:test";
import assert from "node:assert/strict";
import {
  parseEuros, formatAmount, emptyDraft, menuDraft, menuPayload, repairPairs,
  copiedDish, titleForFormula, removeCategory, menuRequestError, reorderById, saveMenuDraft,
  categoriesForMenuPreview,
} from "../src/_assets/utils/menus.mjs";

test("amounts preserve absence, zero and exact integer cents up to the safe limit", () => {
  for (const [input, expected] of [["", undefined], ["0", 0], ["9,90", 990], ["12.50", 1250], ["90071992547409,91", Number.MAX_SAFE_INTEGER]]) {
    assert.equal(parseEuros(input), expected);
  }
  for (const input of ["1,001", "0.", "-2", "1e2", "90071992547409,92"]) assert.ok(Number.isNaN(parseEuros(input)));
  assert.match(formatAmount(0), /0,00/);
  assert.equal(formatAmount(undefined), "");
});

test("private read fields stay out of the write DTO and new drafts start visible", () => {
  assert.equal(emptyDraft().visible, true);
  const draft = menuDraft({
    id: "menu", revision: 12, name: "Lunch", description: "Première\n\nDernière ", visible: false,
    categories: [{ _id: "c", name: "Plat", dishes: [] }],
    pricing: { kind: "formulas", formulas: [{ _id: "f", categoryIds: ["c"], amountMinor: 1250, displayName: "Plat" }] },
  });
  draft.singlePrice = "10,18";
  assert.equal(menuPayload(draft).data.description, "Première\n\nDernière ");
  assert.deepEqual(menuPayload(draft).data.pricing.formulas, [{ _id: "f", categoryIds: ["c"], amountMinor: 1250 }]);
  assert.equal(menuPayload(draft).data.id, undefined);
  assert.equal(menuPayload({ ...draft, kind: "single" }).data.pricing.amountMinor, 1018);
  assert.equal(menuPayload(draft).data.pricing.formulas[0].amountMinor, 1250);
});

test("copy imports only text and ordered adjacent pairs keep their separators", () => {
  const source = { _id: "carte", name: "A", description: "Préparation", price: 18 };
  const a = { ...copiedDish(source, () => "a"), separatorAfter: "and" };
  const b = { _id: "b", name: "B", separatorAfter: "and" };
  const c = { _id: "c", name: "C" };
  assert.deepEqual(copiedDish(source, () => "a"), { _id: "a", name: "A", description: "Préparation", supplement: "" });
  source.name = "Changed";
  assert.equal(a.name, "A");
  assert.deepEqual(repairPairs([a, b, c], [c, a, b]).map(d => d.separatorAfter), ["or", "and", undefined]);
  assert.deepEqual(repairPairs([a, b, c], [a, c]).map(d => d.separatorAfter), ["or", undefined]);
});

test("formula titles use selection order, overrides, and empty references cannot save", () => {
  const categories = [{ _id: "a", name: "Plat" }, { _id: "b", name: "Entrée" }];
  const formula = { _id: "f", price: "0", categoryIds: ["b", "a"], nameOverride: "" };
  assert.equal(titleForFormula(formula, categories), "Entrée + Plat");
  assert.equal(titleForFormula({ ...formula, nameOverride: "Maison" }, categories), "Maison");
  const draft = { ...emptyDraft(), name: "Menu", kind: "formulas", categories, formulas: [formula] };
  const empty = removeCategory(removeCategory(draft, "a"), "b");
  assert.deepEqual(empty.formulas[0].categoryIds, []);
  assert.equal(menuPayload(empty).errors["pricing.formulas.0.categoryIds"], "categoryRequired");
});

test("the preview only hides empty categories already used in formulas", () => {
  const categories = [
    { _id: "empty", name: "Plat", description: "  \n", dishes: [] },
    { _id: "explained", name: "Entrée", description: "Selon le marché", dishes: [] },
    { _id: "detailed", name: "Dessert", description: "", dishes: [{ name: "Tarte" }] },
    { _id: "independent", name: "Plat", description: "", dishes: [] },
  ];
  const draft = { kind: "formulas", categories, formulas: [{ categoryIds: ["empty", "explained"] }, { categoryIds: ["detailed", "empty"] }] };
  assert.deepEqual(categoriesForMenuPreview(draft), categories.slice(1));
  assert.equal(titleForFormula(draft.formulas[0], draft.categories), "Plat + Entrée");
  assert.deepEqual(categoriesForMenuPreview({ ...draft, categories: categories.slice(0, 1) }), []);
  assert.equal(categoriesForMenuPreview({ ...draft, kind: "single" }), categories);
});

test("reorder requires known ids and request errors preserve the server code", () => {
  const items = [{ id: "1" }, { id: "2" }];
  assert.deepEqual(reorderById(items, "1", "2").map(x => x.id), ["2", "1"]);
  assert.equal(reorderById(items, "1", "unknown"), items);
  assert.equal(menuRequestError({ response: { status: 409, data: { error: { code: "REVISION_CONFLICT" } } } }).code, "REVISION_CONFLICT");
  assert.equal(menuRequestError(new Error("network")).code, "NETWORK");
});

test("draft stays intact on failed save; retry uses the same create key and edit uses the supplied revision", async () => {
  const draft = { ...emptyDraft(), name: "Menu", singlePrice: "12,50" };
  const calls = [];
  const api = {
    create(data, key) { calls.push([data, key]); throw new Error("network"); },
    update(id, data, revision) { calls.push([id, data, revision]); return Promise.resolve({ menu: data }); },
  };
  await assert.rejects(saveMenuDraft(api, draft, { key: "attempt" }), /network/);
  await assert.rejects(saveMenuDraft(api, draft, { key: "attempt" }), /network/);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(draft.singlePrice, "12,50");
  await saveMenuDraft(api, draft, { id: "123", revision: 7 });
  assert.equal(calls[2][2], 7);
});
