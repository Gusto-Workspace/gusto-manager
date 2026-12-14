function normalizeCompany(value) {
  if (value == null) return "";
  if (typeof value !== "string")
    throw new TypeError("Raison sociale invalide.");
  const name = value.normalize("NFC").trim().replace(/\s+/gu, " ");
  if (/\p{Cc}/u.test(name) || name.length > 160) {
    throw new RangeError("Raison sociale invalide (160 caractères maximum).");
  }
  return name;
}

module.exports = { normalizeCompany };
