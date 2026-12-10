const { createHash } = require("node:crypto");
const jwt = require("jsonwebtoken");
const { DateTime } = require("luxon");
const Employee = require("../../models/employee.model");
const Input = require("../../models/personnel-report-input.model");
const SkelloImport = require("../../models/skello-import.model");
const { PlanningDay } = require("../../models/planning-period.model");
const { destination, settings, lock, transaction } = require("./hr-configuration-import.service");
const { HrConfigurationError } = require("./hr-configuration-format.service");
const { validateValues } = require("./personnel-report-pay.service");
const { toLocalDateKey } = require("./time-clock.service");

const audience = "gusto-leave-backfill";
const balances = ["previousBalance", "currentBalance"];
const error = (message) => new HrConfigurationError(message, 409);

function rangeFor(month) {
  const first = typeof month === "string" && /^\d{4}-\d{2}$/.test(month) &&
    DateTime.fromISO(month, { zone: "Europe/Paris" });
  if (!first?.isValid) throw new HrConfigurationError("Choisissez le mois de congés à reprendre.");
  return { from: first.toISODate(), to: first.endOf("month").toISODate(),
    openingDate: first.minus({ days: 1 }).toISODate(), next: first.plus({ months: 1 }).toISODate() };
}

async function buildPlan({ restaurantId, actor, month, openings = {}, load, session }) {
  const range = rangeFor(month);
  const { from, to, next, openingDate } = range;
  const today = toLocalDateKey(new Date());
  const restaurant = await destination(restaurantId, session, actor);
  const versions = (await settings(restaurant, session)).filter(({ kind }) => kind === "leaveRules");
  const future = versions.at(-1);
  const futureValues = validateValues("leaveRules", future?.values, next);
  if (from > today || future?.date !== next || !futureValues?.startMonth || futureValues.startMonth > next.slice(0, 7)) {
    throw error("La reprise concerne le mois qui précède la première règle de congés. Vérifiez le mois et la date de démarrage de l’acquisition.");
  }
  if (await SkelloImport.exists({ restaurant: restaurantId, status: "complete", from: { $lte: to }, to: { $gte: from } }).session(session) ||
      await PlanningDay.exists({ restaurant: restaurantId, date: { $gte: from, $lte: to }, lockedAt: { $ne: null } }).session(session) ||
      await Input.exists({ restaurant: restaurantId, kind: "leave", date: { $gte: from, $lte: to } }).session(session)) {
    throw error("Ce mois contient des données de congés déjà arrêtées, un historique Skello ou des jours verrouillés.");
  }

  const values = { ...futureValues, startMonth: month };
  const leaveBackfill = { next, acquisition: futureValues.startMonth };
  const rule = { kind: "leaveRules", date: from, values, leaveBackfill };
  const { report, leaveContext } = await load(range, [rule], session);
  if (!openings || typeof openings !== "object" || Array.isArray(openings) || Object.keys(openings).length > report.rows.length) {
    throw new HrConfigurationError("Vérifiez les soldes d’ouverture.");
  }

  const allowedOpenings = new Set();
  const written = [];
  const people = report.rows.flatMap(({ employee, values: contract, leaveBalance, leaveStatus }) => {
    if (contract.contractStart > to || contract.contractEnd && contract.contractEnd < from) return [];
    const profile = leaveContext.profiles.get(employee.id);
    if (!profile || leaveStatus === "missingContract") {
      return [{ id: employee.id, name: [employee.firstname, employee.lastname].filter(Boolean).join(" "), blocked: "Vérifiez la date de début du contrat." }];
    }
    const snapshot = leaveContext.openings.get(profile);
    const missing = contract.contractStart < from ? balances.filter((key) => !Number.isFinite(snapshot?.values[key])) : [];
    const submitted = Object.hasOwn(openings, employee.id) ? openings[employee.id] : undefined;
    if (missing.length && !snapshot) allowedOpenings.add(employee.id);
    const row = { id: employee.id, name: [employee.firstname, employee.lastname].filter(Boolean).join(" "),
      opening: snapshot?.values, missing, source: snapshot?.source === "skello" ? "skello" : snapshot ? "saved" : null,
      scheduled: leaveBalance?.scheduled, available: leaveBalance?.leaveAvailable, taken: leaveBalance &&
        (leaveBalance.currentUsed + leaveBalance.previousUsed - (snapshot?.values.currentUsed || 0) - (snapshot?.values.previousUsed || 0)),
      remaining: leaveBalance && leaveBalance.previousBalance + leaveBalance.currentBalance };
    if (leaveStatus === "unknownDuration") row.blocked = "Précisez la durée de l’absence avant de reprendre les congés.";
    if (missing.length && snapshot) row.blocked = "Complétez le solde d’ouverture déjà enregistré dans la fiche de ce salarié.";
    if (submitted !== undefined && allowedOpenings.has(employee.id)) {
      const clean = validateValues("leave", submitted, openingDate);
      if (!clean || !balances.every((key) => Number.isFinite(clean[key])) ||
          Object.keys(submitted).some((key) => !balances.includes(key))) {
        throw new HrConfigurationError("Renseignez les deux soldes d’ouverture dans l’unité proposée.");
      }
      written.push({ restaurant: restaurantId, employee: employee.id, profile, kind: "leave", date: openingDate, values: clean });
    }
    return [row];
  });
  if (Object.keys(openings).some((id) => !allowedOpenings.has(id))) {
    throw error("Un solde a changé. Vérifiez de nouveau les soldes à reprendre.");
  }
  if (written.length) {
    const updated = (await load(range, [rule, ...written], session)).report;
    const candidates = new Map(written.map((item) => [item.employee, item.values]));
    for (const person of people) {
      const opening = candidates.get(person.id);
      if (!opening) continue;
      const result = updated.rows.find(({ employee }) => employee.id === person.id);
      const balance = result?.leaveBalance;
      Object.assign(person, { opening, missing: [], source: "entered",
        scheduled: balance?.scheduled, available: balance?.leaveAvailable, taken: balance && balance.currentUsed + balance.previousUsed,
        remaining: balance && balance.previousBalance + balance.currentBalance });
      if (result?.leaveStatus !== "automatic") person.blocked = "Impossible de calculer le solde. Vérifiez la durée des absences.";
    }
  }
  const stamp = createHash("sha256").update(JSON.stringify({ range, today, future, people, written })).digest("hex");
  return { restaurant, range, values, leaveBackfill, written, stamp, people,
    ready: people.length > 0 && people.every(({ missing, blocked }) => !blocked && missing?.length === 0) };
}

async function previewLeaveBackfill(args) {
  const { range, values, people, ready, stamp } = await buildPlan(args);
  const token = ready ? jwt.sign({ restaurantId: args.restaurantId, actor: args.actor, month: args.month, stamp },
    process.env.JWT_SECRET, { audience, expiresIn: "20m", algorithm: "HS256" }) : null;
  return { range, values, people, token };
}

async function applyLeaveBackfill({ token, confirmed, ...args }) {
  if (confirmed !== true) throw new HrConfigurationError("Confirmez les soldes, l’unité et que ce mois n’a pas déjà été traité en paie.");
  let claims;
  try {
    claims = jwt.verify(token, process.env.JWT_SECRET, { audience, algorithms: ["HS256"] });
  } catch {
    throw error("L’aperçu a expiré. Vérifiez de nouveau la reprise.");
  }
  if (claims.restaurantId !== args.restaurantId || claims.actor !== args.actor || claims.month !== args.month) {
    throw error("Cet aperçu ne correspond pas à cette reprise.");
  }
  return transaction(async (session) => {
    const { from, to } = rangeFor(args.month);
    const id = `${args.restaurantId}:restaurant:leaveRules:${from}`;
    const replay = await Input.exists({ _id: id, "leaveBackfill.stamp": claims.stamp }).session(session);
    if (replay) return { from, to };
    const plan = await buildPlan({ ...args, session });
    if (!plan.ready || plan.stamp !== claims.stamp) throw error("Les données ont changé. Vérifiez de nouveau la reprise.");
    await lock(plan.restaurant, session);
    for (const { id: employeeId } of plan.people) {
      const member = await Employee.updateOne({ _id: employeeId, "restaurantProfiles.restaurant": args.restaurantId },
        { $inc: { __v: 1 } }, { session, timestamps: false });
      if (member.matchedCount !== 1) throw error("Un dossier salarié a changé. Vérifiez de nouveau la reprise.");
    }
    for (const item of plan.written) {
      await Input.create([{ ...item, _id: `${args.restaurantId}:${item.profile}:leave:${item.date}`,
        revision: 1, updatedBy: args.actor }], { session });
    }
    await Input.create([{ _id: id, restaurant: args.restaurantId, kind: "leaveRules", date: from,
      values: plan.values, leaveBackfill: { ...plan.leaveBackfill, stamp: plan.stamp }, revision: 1, updatedBy: args.actor }], { session });
    return { from, to };
  });
}

module.exports = { previewLeaveBackfill, applyLeaveBackfill };
