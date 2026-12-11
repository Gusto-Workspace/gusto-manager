const versionedCollectiveKinds = ["hoursRules", "absenceRules", "leaveRules"];
const optionalOvertimeFields = ["plannedPause", "employerChargesPercent", "guaranteedHolidays", "holidayCalendar"];

function ruleVersions(inputs, kind) {
  return inputs.filter((item) => item.kind === kind).sort((first, second) => second.date.localeCompare(first.date));
}

function ruleAt(versions, date) {
  return versions.find((item) => item.date === "-" || item.date <= date);
}

function overtimePlanningField(versions, field, date) {
  return versions.find((item) => item.date <= date && item.values && Object.hasOwn(item.values, field))?.values[field];
}

module.exports = { versionedCollectiveKinds, ruleVersions, ruleAt, optionalOvertimeFields, overtimePlanningField };
