const { DateTime } = require("luxon");
const { zipSync, strToU8 } = require("fflate");
const PDFDocument = require("pdfkit");
const { getReservationsTotal } = require("./customer-tags.service");

const columns = {
  lastName: "Nom",
  firstName: "Prénom",
  companyName: "Raison sociale",
  email: "E-mail",
  phone: "Téléphone",
  tags: "Tags",
  reservations: "Réservations nettes",
  lastReservationAt: "Dernière réservation",
  createdAt: "Création",
};
const tags = {
  new: "Nouveau",
  regular: "Régulier",
  very_regular: "Très régulier",
  to_reconquer: "À reconquérir",
  lost: "Perdu",
};
const sources = {
  reservations: "Réservations",
  gift_cards: "Cartes cadeaux",
  take_away: "Vente à emporter",
};
function check(ok) {
  if (!ok) throw new RangeError("Critères ou colonnes invalides.");
}
function selection(restaurantId, filters = {}) {
  const keys = [
    "email",
    "phone",
    "companyName",
    "tag",
    "source",
    "min",
    "max",
    "from",
    "to",
  ];
  check(
    filters &&
      typeof filters === "object" &&
      !Array.isArray(filters) &&
      Object.keys(filters).every((key) => keys.includes(key)),
  );
  const filter = { restaurant_id: restaurantId };
  const criteria = [];
  for (const key of ["email", "phone", "companyName"]) {
    if (!Object.hasOwn(filters, key)) continue;
    check(typeof filters[key] === "boolean");
    if (filters[key]) {
      filter[key] = /\S/;
      criteria.push("Avec " + columns[key].toLowerCase());
    }
  }
  if (filters.tag !== undefined && filters.tag !== "all") {
    check(typeof filters.tag === "string" && Object.hasOwn(tags, filters.tag));
    filter.tags = filters.tag;
    criteria.push(tags[filters.tag]);
  }
  const net = {
    $max: [
      0,
      {
        $subtract: [
          "$stats.reservationsTotal",
          { $ifNull: ["$stats.reservationsCanceled", 0] },
        ],
      },
    ],
  };
  const conditions = [];
  if (filters.source !== undefined && filters.source !== "all") {
    check(
      typeof filters.source === "string" &&
        Object.hasOwn(sources, filters.source),
    );
    criteria.push(sources[filters.source]);
    if (filters.source === "reservations") conditions.push({ $gt: [net, 0] });
    else
      filter[
        filters.source === "gift_cards"
          ? "stats.giftCardsBought"
          : "stats.takeAwayOrdersTotal"
      ] = { $gt: 0 };
  }
  for (const key of ["min", "max"]) {
    const n = filters[key];
    if (n === "" || n === undefined) continue;
    check(
      ["number", "string"].includes(typeof n) &&
        /^\d+$/.test(n) &&
        Number.isSafeInteger(Number(n)),
    );
    conditions.push({ [key === "min" ? "$gte" : "$lte"]: [net, Number(n)] });
    filter["stats.reservationsTotal"] = { $type: "number" };
    criteria.push("Réservations " + key + ". " + n);
  }
  if (conditions.length) filter.$expr = { $and: conditions };
  if (
    filters.min !== "" &&
    filters.max !== "" &&
    Number(filters.min) > Number(filters.max)
  )
    check(false);
  for (const key of ["from", "to"]) {
    const value = filters[key];
    if (value === undefined || value === "") continue;
    check(typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value));
    const date = DateTime.fromISO(value, { zone: "Europe/Paris" }).startOf(
      "day",
    );
    check(date.isValid);
    filter.lastReservationAt ||= {};
    if (key === "to")
      filter.lastReservationAt.$lt = date.plus({ days: 1 }).toJSDate();
    else filter.lastReservationAt.$gte = date.toJSDate();
    criteria.push(
      "Dernière réservation " +
        (key === "from" ? "depuis le " : "jusqu’au ") +
        value.split("-").reverse().join("/"),
    );
  }
  check(!filters.from || !filters.to || filters.from <= filters.to);
  return { filter, criteria: criteria.join(" · ") || "Tous les clients" };
}

const paris = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris" });
function rowsFor(customers, keys) {
  check(
    Array.isArray(keys) &&
      keys.length &&
      keys.length <= Object.keys(columns).length &&
      new Set(keys).size === keys.length &&
      keys.every((k) => typeof k === "string" && Object.hasOwn(columns, k)),
  );
  return [
    keys.map((key) => columns[key]),
    ...customers.map((c) =>
      keys.map((key) => {
        if (key === "tags")
          return (c.tags || [])
            .map((t) => (Object.hasOwn(tags, t) ? tags[t] : t))
            .join(", ");
        if (key === "reservations")
          return c.stats?.reservationsTotal == null
            ? ""
            : getReservationsTotal(c);
        if (key === "createdAt" || key === "lastReservationAt")
          return c[key] ? paris.format(c[key]) : "";
        return c[key] || "";
      }),
    ),
  ];
}

// Les chaînes saisies restent des cellules texte, même si elles commencent par =, +, - ou @.
function workbook(rows) {
  const xml = (value) =>
    String(value)
      .replace(/[^\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, " ")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  const letter = (i) => String.fromCharCode(65 + i);
  const data = rows
    .map(
      (row, i) =>
        `<row r="${i + 1}">${row
          .map((v, j) => {
            const ref = letter(j) + (i + 1);
            return typeof v === "number"
              ? `<c r="${ref}"><v>${v}</v></c>`
              : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
          })
          .join("")}</row>`,
    )
    .join("");
  const ns = "http://schemas.openxmlformats.org";
  const sheet = ns + "/spreadsheetml/2006/main";
  const rel = ns + "/officeDocument/2006/relationships";
  const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
  const link = (type, target) =>
    strToU8(
      `<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/${type}" Target="${target}"/></Relationships>`,
    );
  const n = rows[0].length;
  return Buffer.from(
    zipSync({
      "[Content_Types].xml": strToU8(
        `<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="${mime}sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${mime}worksheet+xml"/></Types>`,
      ),
      "_rels/.rels": link("officeDocument", "xl/workbook.xml"),
      "xl/workbook.xml": strToU8(
        `<workbook xmlns="${sheet}" xmlns:r="${rel}"><sheets><sheet name="Clients" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": link("worksheet", "worksheets/sheet1.xml"),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet xmlns="${sheet}"><cols><col min="1" max="${n}" width="28" customWidth="1"/></cols><sheetData>${data}</sheetData><autoFilter ref="A1:${letter(n - 1)}${rows.length}"/></worksheet>`,
      ),
    }),
  );
}

function pdf(rows, name, criteria, output) {
  const doc = new PDFDocument({
    size: "A4",
    layout: rows[0].length > 5 ? "landscape" : "portrait",
    margin: 0,
    autoFirstPage: false,
  });
  doc.on("error", (err) => output.destroy(err));
  doc.pipe(output);
  const weights = rows[0].map((label) =>
    label === columns.email ? 1.8 : label === columns.companyName ? 1.5 : 1,
  );
  const sum = weights.reduce((a, b) => a + b, 0);
  let page = 0,
    y,
    widths;
  function draw(row, header, index) {
    doc.font(header ? "Helvetica-Bold" : "Helvetica").fontSize(9);
    const height =
      10 +
      Math.max(
        11,
        ...row.map((v, i) =>
          doc.heightOfString(String(v), { width: widths[i] - 10 }),
        ),
      );
    if (!header && y + height > doc.page.height - 32) startPage();
    doc
      .rect(28, y, doc.page.width - 56, height)
      .fill(header ? "#172944" : index % 2 ? "#eff4f8" : "#ffffff");
    let x = 28;
    row.forEach((v, i) => {
      doc
        .fillColor(header ? "white" : "#172944")
        .text(String(v), x + 5, y + 5, { width: widths[i] - 10 });
      x += widths[i];
    });
    y += height;
  }
  function startPage() {
    doc.addPage();
    const width = doc.page.width - 56;
    widths = weights.map((w) => (width * w) / sum);
    doc
      .fillColor("#172944")
      .font("Helvetica-Bold")
      .fontSize(16)
      .text("Fichier clients · " + name, 28, 24, { width });
    doc
      .font("Helvetica")
      .fontSize(10)
      .text(
        `${paris.format(new Date())}   /   ${rows.length - 1} clients   /   Page ${++page}`,
        28,
        doc.y + 5,
        { width },
      );
    doc.fillColor("#415774").text(criteria, 28, doc.y + 4, { width });
    y = doc.y + 12;
    draw(rows[0], true, 0);
  }
  startPage();
  for (let i = 1; i < rows.length; i++) draw(rows[i], false, i);
  doc.end();
}
module.exports = { columns, tags, sources, selection, rowsFor, workbook, pdf };
