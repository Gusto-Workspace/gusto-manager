const { isDeepStrictEqual } = require("node:util");
const { createHash } = require("node:crypto");
const Employee = require("../../models/employee.model");
const Input = require("../../models/personnel-report-input.model");
const { HrConfigurationError } = require("./hr-configuration-format.service");
const { inspectPast } = require("./hr-settings.service");
const { planningFence } = require("./planning-period.service");
const { clockTransaction, lockClockEmployees } = require("./time-clock-write.service");
const { contractualSchedule } = require("./personnel-report-ledgers.service");
const { validateValues } = require("./personnel-report-pay.service");
const { addDaysToDateKey, isValidDateKey, toLocalDateKey } = require("./time-clock.service");

const terms = ["contractType", "post", "weeklyHours", "monthlyHours", "hourlyBasis", "hourlyRate", "grossSalary", "end", "transport", "archiveNote"];
const amendmentTerms = terms.filter((key) => !["contractType", "end", "archiveNote"].includes(key));
const earlier = (left, right) => left < right ? left : right;
const later = (left, right) => left > right ? left : right;
const dayBefore = (date) => addDaysToDateKey(date, -1);
const conflict = (message) => new HrConfigurationError(message, 409);

function planContractChange({ legacy, periods, amendments, today }, request) {
  const { mode, date, target, changes, closePrevious, until, label } = request || {};
  if (!changes || Object.getPrototypeOf(changes) !== Object.prototype ||
      !["correction", "amendment", "new"].includes(mode) ||
      (mode !== "correction" && !isValidDateKey(date)) ||
      (Object.hasOwn(changes, "start") && !isValidDateKey(changes.start)) ||
      Object.keys(changes).some((key) => ![...terms, "start"].includes(key))) {
    throw new HrConfigurationError("Vérifiez les conditions et les dates du contrat.", 422);
  }
  const scheduled = contractualSchedule(periods, amendments, legacy || { start: "9999-12-31" });
  const contracts = [...periods.map((record) => ({ ...record, kind: "contractPeriod" })),
    ...(legacy ? [{ date: legacy.start, values: legacy, kind: "legacy" }] : [])];
  const at = (day) => {
    const active = scheduled(day);
    if (!active) return null;
    return contracts.find((item) => item.date === active.start) || null;
  };
  const remaining = (record) => contracts.filter((item) => item !== record);
  const overlaps = (record, start, end) => (!end || !record.date || record.date <= end) &&
    (!record.values.end || !start || record.values.end >= start);
  const checked = (kind, values, start) => {
    const result = validateValues(kind, values, start);
    if (!result) throw new HrConfigurationError("Vérifiez le type de contrat, les dates et les valeurs saisies.", 422);
    return result;
  };
  const choice = target ? (target.kind === "amendment"
    ? amendments.find((item) => item.date === target.date)
    : contracts.find((item) => item.kind === target.kind && item.date === target.date)) : at(today);
  if (target && !choice) throw conflict("Cette période a changé. Rechargez la fiche.");

  if (mode === "amendment") {
    if (Object.entries(changes).some(([key, value]) => !amendmentTerms.includes(key) || value == null)) {
      throw new HrConfigurationError("Utilisez une correction ou un nouveau contrat pour changer le type ou les dates.", 422);
    }
    const active = at(date);
    if (!active?.date || (until && active.values.end && until > active.values.end)) {
      throw conflict("La date de l’avenant doit être couverte par un contrat daté.");
    }
    if (amendments.some((record) => record.date === date)) throw conflict("Un avenant existe déjà à cette date.");
    const values = checked("amendment", { ...changes, until: until || null, label }, date);
    if (!Object.keys(changes).length && !values.label) throw new HrConfigurationError("Indiquez les nouvelles conditions ou le libellé de l’avenant.", 422);
    const next = contracts.filter((record) => record.date > date).sort((a, b) => a.date.localeCompare(b.date))[0];
    return { writes: [{ kind: "amendment", date, values }],
      from: date, to: values.until || active.values.end || (next && dayBefore(next.date)) };
  }

  if (mode === "new") {
    if (Object.hasOwn(changes, "start")) throw new HrConfigurationError("Indiquez la date de début du nouveau contrat.", 422);
    const previous = at(dayBefore(date));
    const template = choice || previous || contracts.find((record) => record.date && record.date < date);
    const base = (template?.date && scheduled(later(template.date, earlier(today, template.values.end || today)))) ||
      template?.values || {};
    const values = checked("contractPeriod", { ...Object.fromEntries(terms.map((key) => [key, base[key]])),
      monthlyHours: Object.hasOwn(changes, "weeklyHours") ? null : base.declaredMonthlyHours ?? base.monthlyHours,
      archiveNote: null, end: null, ...changes }, date);
    const collisions = contracts.filter((record) => overlaps(record, date, values.end) &&
      // Check where the legacy contract would overlap the new one. Earlier
      // dated periods may already have ended its coverage.
      !(record.kind === "legacy" && (record.date ? at(later(date, record.date)) !== record
        : !terms.some((key) => key !== "post" && record.values[key] != null))));
    if (collisions.some((record) => record !== previous || !record.date || record.date >= date)) {
      throw conflict("Les périodes de contrat se chevauchent. Vérifiez les dates de début et de fin.");
    }
    if (collisions.length && closePrevious !== true) {
      throw conflict("Confirmez la fin du contrat précédent la veille du nouveau contrat.");
    }
    if (collisions.length && amendments.some((record) => record.date >= date &&
        (!previous.values.end || record.date <= previous.values.end) && at(record.date) === previous)) {
      throw conflict("Un avenant est déjà prévu après cette date. Vérifiez sa période avant de remplacer le contrat.");
    }
    const closes = collisions.map((record) => ({ kind: record.kind, date: record.date, previous: record,
      values: { ...record.values, end: dayBefore(date) } }));
    return { writes: [...closes, { kind: "contractPeriod", date, values }], from: date,
      to: collisions.length ? previous.values.end && values.end && later(previous.values.end, values.end) : values.end };
  }

  if (!choice) throw conflict("Choisissez le contrat à corriger dans l’historique.");
  if (!target && amendments.some((record) => record.date <= today && (!record.values.until || today <= record.values.until) &&
      at(record.date) === choice && Object.keys(changes).some((key) => record.values[key] != null))) {
    throw conflict("Les conditions à corriger proviennent d’un avenant. Ouvrez cet avenant dans l’historique du contrat.");
  }
  if (target?.kind === "amendment") {
    if (Object.keys(changes).some((key) => !amendmentTerms.includes(key))) {
      throw new HrConfigurationError("Vérifiez les conditions de l’avenant à corriger.", 422);
    }
    const active = at(choice.date);
    const values = checked("amendment", { ...choice.values, ...changes, ...(until !== undefined && { until }),
      ...(label !== undefined && { label }) }, choice.date);
    if (values.until && active?.values.end && values.until > active.values.end) {
      throw conflict("La fin de l’avenant doit être couverte par le même contrat.");
    }
    return { writes: [{ kind: "amendment", date: choice.date, previous: choice, values }], from: choice.date,
      to: choice.values.until && values.until ? later(choice.values.until, values.until) : active?.values.end };
  }
  const start = changes.start || choice.date;
  const merged = { ...choice.values, ...changes };
  delete merged.start;
  const values = choice.kind === "legacy"
    ? { ...checked("contractPeriod", merged, start || "1900-01-01"), start }
    : checked("contractPeriod", merged, start);
  const oldStart = choice.date || "1900-01-01";
  const newStart = start || "1900-01-01";
  const datesChanged = start !== choice.date || (values.end ?? null) !== (choice.values.end ?? null);
  if (datesChanged && remaining(choice).some((item) => overlaps(item, start, values.end))) {
    throw conflict("Les dates corrigées chevauchent un autre contrat.");
  }
  if (amendments.some((record) => at(record.date) === choice &&
      (record.date < newStart || (values.end && (record.values.until || record.date) > values.end)))) {
    throw conflict("Les dates corrigées excluent un avenant du contrat.");
  }
  // Old dated records inherited these display and payroll fields from the profile.
  const inherited = choice.kind === "legacy" ? periods.filter((record) =>
    ["post", "transport", "archiveNote"].some((key) => Object.hasOwn(changes, key) && !Object.hasOwn(record.values, key))) : [];
  const affected = [choice.values.end, values.end, ...inherited.map((record) => record.values.end)];
  return { writes: !datesChanged && isDeepStrictEqual(choice.values, values) ? [] : [{ kind: choice.kind, date: start, previous: choice, values }],
    from: [oldStart, newStart, ...inherited.map((record) => record.date)].sort()[0],
    to: affected.every(Boolean) ? affected.sort().at(-1) : null };
}

function contractState(employee, profile, records, today) {
  const fixed = records.find(({ kind }) => kind === "contract");
  const { snapshot, employment = {} } = profile;
  const { contractualUnit, contractualValue } = employment;
  const start = snapshot?.dateOnPost === undefined ? employee.dateOnPost : snapshot.dateOnPost;
  const legacy = { start: start ? toLocalDateKey(start) : null, end: fixed?.values.contractEnd ?? null,
    contractType: employment.contractType || null, post: snapshot?.post || employee.post || null,
    weeklyHours: contractualUnit === "week" && contractualValue > 0 ? contractualValue : null,
    monthlyHours: (contractualUnit === "month" && contractualValue > 0 ? contractualValue : fixed?.values.monthlyContractHours) ?? null,
    hourlyBasis: contractualUnit && contractualValue > 0 ? contractualUnit : null,
    hourlyRate: fixed?.values.hourlyRate ?? null, grossSalary: fixed?.values.grossSalary ?? null,
    transport: fixed?.values.transport ?? null, archiveNote: fixed?.values.archiveNote ?? null };
  const periods = records.filter(({ kind }) => kind === "contractPeriod");
  const amendments = records.filter(({ kind }) => kind === "amendment");
  const token = createHash("sha256").update(JSON.stringify([String(profile._id), today, legacy, employment.payrollCode, fixed?.revision,
    ...[...periods, ...amendments].sort((a, b) => String(a._id).localeCompare(String(b._id)))
      .map(({ _id, revision, values }) => [_id, revision, values])])).digest("hex");
  const current = contractualSchedule(periods, amendments, legacy)(today);
  return { legacy, periods, amendments, today, fixed, token, current, payrollCode: employment.payrollCode || "" };
}

async function saveContractChange({ restaurant, employee, actor, request }) {
  return clockTransaction(async (session) => {
    await planningFence(restaurant, session);
    await lockClockEmployees(restaurant, [employee], session);
    const member = await Employee.findOne({ _id: employee, restaurants: restaurant,
      accountType: { $ne: "accountant" }, restaurantProfiles: { $elemMatch: { restaurant, archivedAt: null } } })
      .select("dateOnPost post restaurants restaurantProfiles").session(session).lean();
    const profile = member?.restaurantProfiles.find((item) => String(item.restaurant) === restaurant && !item.archivedAt);
    if (!profile) throw new HrConfigurationError("Salarié introuvable dans ce restaurant.", 404);
    const scope = { restaurant, employee, profile: profile._id };
    const records = await Input.find({ ...scope, kind: { $in: ["contract", "contractPeriod", "amendment"] } })
      .sort({ date: -1 }).session(session).lean();
    const state = contractState(member, profile, records, toLocalDateKey(new Date()));
    if (request?.token !== state.token) throw conflict("Cette fiche a changé. Rechargez-la avant d’enregistrer.");
    const payrollCode = request.payrollCode;
    if (payrollCode !== undefined && (typeof payrollCode !== "string" || payrollCode.length > 64)) {
      throw new HrConfigurationError("Saisissez un matricule de paie de 64 caractères maximum.", 422);
    }
    const changes = planContractChange(state, request);
    if (changes.writes.length && await inspectPast(restaurant, changes.from, changes.to || "9999-12-30", session, scope) === "protected") {
      throw conflict("Ces dates touchent une période protégée par des pointages validés, des reprises ou un verrouillage du Planning.");
    }
    const employeeChanges = {};
    if (payrollCode !== undefined) employeeChanges["restaurantProfiles.$.employment.payrollCode"] = payrollCode.trim();
    const saveFixed = async (values) => {
      const previous = state.fixed;
      const keys = ["contractEnd", "hourlyRate", "grossSalary", "monthlyContractHours", "transport", "archiveNote"];
      if (keys.some((key) => previous?.skelloEffectiveDates?.[key] && (previous.values[key] ?? null) !== (values[key] ?? null))) {
        throw conflict("Ces conditions proviennent d’un historique protégé. Utilisez une période datée pour les nouvelles conditions.");
      }
      await Input.updateOne({ _id: previous?._id || `${restaurant}:${profile._id}:contract:-` }, {
        $setOnInsert: { ...scope, kind: "contract", date: "-" },
        $set: { values, updatedBy: actor }, $inc: { revision: 1 },
      }, { session, upsert: !previous });
    };
    for (const { kind, date, previous, values } of changes.writes) {
      if (previous?.source) throw conflict("Ce contrat provient d’un historique protégé.");
      if (kind === "legacy") {
        const fixed = state.fixed?.values || {};
        const corrected = values.start !== undefined;
        if (corrected) {
          employeeChanges["restaurantProfiles.$.snapshot.post"] = values.post ?? "";
          const dateOnPost = values.start ? new Date(`${values.start}T12:00:00Z`) : null;
          employeeChanges["restaurantProfiles.$.snapshot.dateOnPost"] = dateOnPost;
          if (member.restaurants.length === 1) {
            employeeChanges.post = values.post ?? "";
            employeeChanges.dateOnPost = dateOnPost;
          }
          employeeChanges["restaurantProfiles.$.employment.contractType"] = values.contractType ?? "";
          const basis = values.hourlyBasis || (values.weeklyHours ? "week" : values.monthlyHours ? "month" : "");
          employeeChanges["restaurantProfiles.$.employment.contractualUnit"] = basis;
          employeeChanges["restaurantProfiles.$.employment.contractualValue"] =
            (basis === "month" ? values.monthlyHours : values.weeklyHours) ?? 0;
        }
        await saveFixed({ ...fixed, contractEnd: values.end ?? null, ...(corrected && {
          hourlyRate: values.hourlyRate ?? null, grossSalary: values.grossSalary ?? null,
          monthlyContractHours: values.monthlyHours ?? null, transport: values.transport ?? null, archiveNote: values.archiveNote ?? null,
        }) });
        continue;
      }
      const id = `${restaurant}:${profile._id}:${kind}:${date}`;
      if (previous?._id === id) {
        await Input.updateOne({ _id: id, revision: previous.revision }, {
          $set: { values, updatedBy: actor }, $inc: { revision: 1 },
        }, { session });
      } else {
        await Input.create([{ _id: id, ...scope, kind, date, values, updatedBy: actor,
          revision: (previous?.revision || 0) + 1, ...(previous?.createdAt && { createdAt: previous.createdAt }) }], { session });
        if (previous) await Input.deleteOne({ _id: previous._id }, { session });
      }
    }
    await Employee.updateOne({ _id: employee, restaurantProfiles: { $elemMatch: { _id: profile._id, restaurant } } },
      { $set: employeeChanges, $inc: { __v: 1 } }, { session });
  });
}

module.exports = { planContractChange, contractState, saveContractChange };
