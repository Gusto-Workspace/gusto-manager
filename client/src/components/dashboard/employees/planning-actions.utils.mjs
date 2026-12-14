import { getParisPlanningInstant, parisPlanningDateKey, parisPlanningTime } from "./planning-grid.utils.mjs";

export const MAX_PLANNING_ACTION_SHIFTS = 200;
const DAY = 86_400_000;
const timestamp = (key) => Date.parse(`${key}T00:00:00Z`);
const dayDistance = (from, to) => (timestamp(to) - timestamp(from)) / DAY;
export const stepDate = (key, days) => new Date(timestamp(key) + days * DAY).toISOString().slice(0, 10);
export const cellKey = ({ employeeId, date }) => `${employeeId}:${date}`;

export function eventsInCell(segments) {
  return segments.filter(({ event, fromPreviousDay }) => event.isLeave || !fromPreviousDay)
    .map(({ event }) => event);
}

export function shiftSource(event) {
  return {
    employeeId: String(event.resourceId), shiftId: event.id,
    start: event.start.toISOString(), end: event.end.toISOString(),
  };
}

export function previewPlanningAction(employees, { operation, entries, requestId }) {
  if (operation !== "move" && operation !== "copy") return null;
  const removed = new Set();
  const additions = new Map();
  for (const [index, entry] of entries.entries()) {
    const source = employees.find(e => String(e._id) === entry.employeeId);
    const shift = source?.shifts.find(s => String(s._id) === String(entry.shiftId));
    if (!shift || entry.sourceDate || shift.isLeave) continue;
    const from = new Date(shift.start);
    const to = new Date(shift.end);
    const nights = dayDistance(parisPlanningDateKey(from), parisPlanningDateKey(to));
    const start = getParisPlanningInstant(entry.date, parisPlanningTime(from), from);
    const end = getParisPlanningInstant(stepDate(entry.date, nights), parisPlanningTime(to), to);
    if (!start || !end || end <= start) continue;
    if (operation === "move") removed.add(String(shift._id));
    const id = String(entry.targetEmployeeId);
    if (!additions.has(id)) additions.set(id, []);
    additions.get(id).push({
      ...shift, start, end, position: shift.position ?? source.post,
      _id: operation === "move" ? shift._id : `${requestId}-${index}`,
      requiresPlanningPublication: true,
    });
  }
  return { removed, additions };
}

export function visiblePlanningEmployees(employees, hiddenShifts, preview) {
  if (!hiddenShifts.size && !preview) return employees;
  return employees.map((employee) => {
    const shifts = employee.shifts.filter(({ _id }) =>
      !hiddenShifts.has(String(_id)) && !preview?.removed.has(String(_id)));
    for (const shift of preview?.additions.get(String(employee._id)) || []) {
      // Une copie peut déjà être arrivée par SSE avec son identifiant définitif.
      if (!shifts.some(s => +new Date(s.start) === +shift.start && +new Date(s.end) === +shift.end)) {
        shifts.push(shift);
      }
    }
    return { ...employee, shifts };
  });
}

export async function deletePlanningShift(event, hiddenShifts, { send, onChange, onDeleted, onError }) {
  const entry = shiftSource(event);
  const id = String(entry.shiftId);
  if (hiddenShifts.has(id)) return;
  // Keep the original in the roster until the server accepts the deletion.
  hiddenShifts.add(id);
  onChange(new Set(hiddenShifts));
  try {
    await send(entry);
  } catch (error) {
    hiddenShifts.delete(id);
    onChange(new Set(hiddenShifts));
    onError(error);
    return;
  }
  // A late roster response may still contain the shift. Keep it hidden in this view.
  onDeleted(entry);
}

export function reconcilePlanningShift(employee, shiftId, previousShift, serverShifts) {
  const matches = ({ _id }) => String(_id) === String(shiftId);
  if (!previousShift || employee.shifts?.find(matches) !== previousShift) return employee;
  const currentShift = serverShifts.find(matches);
  return { ...employee, shifts: employee.shifts.flatMap((shift) =>
    matches(shift) ? (currentShift ? [currentShift] : []) : [shift],
  ) };
}

export function dropEntry(event, { employeeId, date }) {
  return { ...shiftSource(event), targetEmployeeId: employeeId, date };
}

export function isSourceCell(event, { employeeId, date }) {
  return String(event.resourceId) === employeeId && parisPlanningDateKey(event.start) === date;
}

export function rectangleCells(rows, from, to) {
  const first = rows.indexOf(from.employeeId);
  const last = rows.indexOf(to.employeeId);
  if (first < 0 || last < 0) return [];
  const dates = [from.date, to.date].sort();
  const days = dayDistance(...dates) + 1;
  return rows.slice(Math.min(first, last), Math.max(first, last) + 1).flatMap((employeeId) =>
    Array.from({ length: days }, (_, day) => ({ employeeId, date: stepDate(dates[0], day) })));
}

export function copyDestinations(origin, ids, from, to, shiftCount) {
  const days = dayDistance(from, to) + 1;
  if (!Number.isInteger(days) || days < 1 || !shiftCount) return [];
  const includesOrigin = ids.includes(origin.employeeId) && from <= origin.date && origin.date <= to;
  if ((days * ids.length - Number(includesOrigin)) * shiftCount > MAX_PLANNING_ACTION_SHIFTS) return [];
  return ids.flatMap((employeeId) =>
    Array.from({ length: days }, (_, offset) => ({ employeeId, date: stepDate(from, offset) })))
    .filter((cell) => cellKey(cell) !== cellKey(origin));
}

export function cellCopyTargets(rows, origin, destination) {
  return rectangleCells(rows, origin, destination).filter((cell) => cellKey(cell) !== cellKey(origin));
}

export function cellShiftEntries(events, origin, destinations) {
  return destinations.flatMap((cell) => events.map((event) => ({
    ...dropEntry(event, cell),
    ...(event.isLeave && { sourceDate: origin.date }),
  })));
}

