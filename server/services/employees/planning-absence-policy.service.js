const Input = require("../../models/personnel-report-input.model");
const { ABSENCE_TYPES } = require("./planning-absence.service");
const { ruleAt } = require("./personnel-report-rule-dates.service");
const { toLocalDateKey } = require("./time-clock.service");

async function getAbsenceOptions(restaurant, { personal = false, session } = {}) {
  const today = toLocalDateKey(new Date());
  const rules = await Input.find({ restaurant, kind: "absenceRules" })
    .select("date settingsSave values.categories").sort({ date: -1 }).session(session).lean();
  // Availability applies as soon as the manager saves. Payroll classifications still follow their effective date.
  const pending = rules.filter(({ date, settingsSave }) => settingsSave && date > today)
    .sort((a, b) => b.settingsSave - a.settingsSave)[0];
  const categories = (pending || ruleAt(rules, today))?.values?.categories;

  return ABSENCE_TYPES.filter((type) => {
    const policy = categories?.[type];
    return policy?.enabled !== false && (!personal || policy?.requestable !== false);
  });
}

async function isAbsenceAllowed(restaurant, type, options) {
  return !ABSENCE_TYPES.includes(type) || (await getAbsenceOptions(restaurant, options)).includes(type);
}

module.exports = { getAbsenceOptions, isAbsenceAllowed };
