const test = require("node:test");
const assert = require("node:assert/strict");
const {
  sanitizePublicRestaurantData,
} = require("../services/shared/public-restaurant-serialization.service");

test("la vitrine exclut intégralement les brouillons et les programmations futures", () => {
  const news = [
    { title: "ancien" },
    { visible: false },
    { visible: true, scheduledAt: new Date(Date.now() + 60000) },
    { visible: true, scheduledAt: new Date(0) },
  ];
  assert.deepEqual(sanitizePublicRestaurantData({ news }).news, [
    news[0],
    news[3],
  ]);
  assert.equal(news.length, 4);
});

test("Paris, passage à l'heure d'été, doublon d'automne et annulation", () => {
  const {
    publicationPatch,
    isPublicNews,
  } = require("../services/shared/news-publication.service");
  const now = new Date("2026-01-01");
  const plan = (scheduledAt) =>
    publicationPatch({ publication: "scheduled", scheduledAt }, now);
  const article = plan("2026-07-14T20:30");
  assert.equal(article.scheduledAt.toISOString(), "2026-07-14T18:30:00.000Z");
  assert.equal(
    plan("2026-12-14T20:30").scheduledAt.toISOString(),
    "2026-12-14T19:30:00.000Z",
  );
  for (const date of [
    "2026-03-29T02:30",
    "2026-10-25T02:30",
    "2026-02-30T09:30",
    "2025-01-01T10:00",
    "",
  ])
    assert.throws(() => plan(date), /Paris/);
  assert.equal(isPublicNews(article, now), false);
  assert.equal(isPublicNews(article, article.scheduledAt), true);
  assert.equal(
    isPublicNews(
      { ...article, ...publicationPatch({ visible: false }) },
      article.scheduledAt,
    ),
    false,
  );
  assert.equal(
    isPublicNews({ ...article, ...publicationPatch({ visible: true }) }, now),
    true,
  );
  assert.deepEqual(publicationPatch({ title: "texte" }), {});
});

test("le classement accepte seulement une permutation exacte du restaurant", () => {
  const {
    validNewsOrder,
  } = require("../services/shared/news-publication.service");
  const news = [{ _id: "a" }, { _id: "b" }];
  assert.equal(validNewsOrder(news, ["b", "a"]), true);
  for (const ids of [null, ["a"], ["b", "b"], ["a", "autre"], ["a", ["b"]]]) {
    assert.equal(validNewsOrder(news, ids), false);
  }
  const data = sanitizePublicRestaurantData({ newsManualOrder: true, news });
  assert.equal(Object.hasOwn(data, "newsManualOrder"), false);
});

test("ordre centralisé stable, sans trier en place, filtre aussi la sérialisation JSON historique", () => {
  const Restaurant = require("../models/restaurant.model");
  const news = [
    { title: "ancien", published_at: "2020-01-01" },
    { title: "récent", published_at: "2026-03-04" },
    { title: "ex æquo", published_at: "2026-03-04" },
    { title: "privé", scheduledAt: "2099-12-31" },
  ];
  const titles = (data) => data.news.map((n) => n.title);
  assert.deepEqual(titles(sanitizePublicRestaurantData({ news })), [
    "récent",
    "ex æquo",
    "ancien",
  ]);
  assert.deepEqual(
    titles(sanitizePublicRestaurantData({ news, newsManualOrder: true })),
    ["ancien", "récent", "ex æquo"],
  );
  assert.deepEqual(
    titles(JSON.parse(JSON.stringify(new Restaurant({ news })))),
    ["récent", "ex æquo", "ancien"],
  );
});
