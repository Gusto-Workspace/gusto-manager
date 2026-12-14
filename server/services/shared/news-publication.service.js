const { DateTime } = require("luxon");

function isPublicNews(news, now = Date.now()) {
  return (
    news?.visible !== false &&
    (news?.scheduledAt == null ||
      new Date(news.scheduledAt).getTime() <= Number(now))
  );
}

function publicationPatch(
  { publication, visible, scheduledAt },
  now = new Date(),
) {
  if (publication === undefined && visible === undefined) return {};
  const mode =
    publication ??
    (visible === true || visible === "true" ? "online" : "offline");
  if (mode === "online" || mode === "offline") {
    return { visible: mode === "online", scheduledAt: null };
  }
  if (mode !== "scheduled")
    throw new RangeError("Mode de publication invalide.");
  const format = "yyyy-MM-dd'T'HH:mm";
  const date = DateTime.fromFormat(
    typeof scheduledAt === "string" ? scheduledAt : "",
    format,
    { zone: "Europe/Paris" },
  );
  if (
    !date.isValid ||
    date.toFormat(format) !== scheduledAt ||
    date.getPossibleOffsets().length !== 1 ||
    date.toMillis() <= Number(now)
  ) {
    throw new RangeError(
      "Choisissez une date future et une heure valide et non ambiguë à Paris.",
    );
  }
  return { visible: true, scheduledAt: date.toJSDate() };
}

function validNewsOrder(news, ids) {
  const expected = new Set(news.map((item) => String(item._id)));
  return (
    Array.isArray(ids) &&
    ids.length === news.length &&
    ids.every((id) => expected.delete(id))
  );
}

function orderedNews(restaurant, { includePrivate = false } = {}) {
  const now = Date.now();
  const items = (restaurant.news || []).filter(
    (item) => includePrivate || isPublicNews(item, now),
  );
  if (restaurant.newsManualOrder) return items;
  const time = (item) => new Date(item.published_at).getTime() || 0;
  return items.sort((a, b) => time(b) - time(a));
}

module.exports = {
  publicationPatch,
  isPublicNews,
  validNewsOrder,
  orderedNews,
};
