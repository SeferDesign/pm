// What changed in a plan that was brought up to date (service.js `adjustPlan`), as text.
import { dayOf, formatLocal, weekdayOf } from './time.js';

/** "09:00", or "Tue 09:00" in a week: a time as plain text, which each client then writes the way its reader does. */
const stamp = (ms, zone, week) => `${week ? `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][weekdayOf(dayOf(ms, zone))]} ` : ''}${formatLocal(ms, zone).slice(11)}`;

/** What changed in a plan as lines of text: `at(ms)` writes a time. */
export function describeAdjustments(changes, at) {
  return [
    ...changes.added.map((item) => `Added ${item.title} at ${at(item.start)}`),
    ...changes.moved.map((item) => `Moved ${item.title} to ${at(item.start)}`),
    ...changes.removed.map((item) => `Removed ${item.title} (${item.reason})`),
    ...changes.unplaced.map((item) => `${item.title} did not fit`)
  ];
}

/** The note kept on a plan that was adjusted: one short line (it is read on the plan itself), cut to fit what a plan's note can hold. */
export function adjustmentNote(changes, { zone, week }) {
  const text = `Adjusted automatically: ${describeAdjustments(changes, (ms) => stamp(ms, zone, week)).join('; ')}.`;
  return text.length > 480 ? `${text.slice(0, 479)}…` : text;
}
