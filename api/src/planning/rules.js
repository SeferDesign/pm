// The plain-code planner: fits the best candidates into the free slots, earliest and most important first. It is also
// the plan you get when Claude is not available, and the baseline Claude's plan is checked against.
import { slotMinutes } from './availability.js';
import { noonOf, partWindow, rhythmEntry, slotInWindow } from './rhythm.js';

const MINUTE = 60_000;

/**
 * Blocks for the days given: [{ day, slots: [{ start, end }] }]. Every block is { task_id, title, start, end, reason }
 * with start and end in ms (a day may say how many minutes are `used` already, which count against the day's most). A task bigger than one block is split; one that does not fit is returned as deferred.
 */
export function proposeBlocks({ days, candidates, settings, zone = 'UTC' }) {
  const free = days.map((item) => ({ day: item.day, slots: item.slots.map((slot) => ({ ...slot })), used: item.used || 0 }));
  const blocks = [];
  const deferred = [];
  const minBlock = settings.min_block_minutes;
  const maxBlock = settings.max_block_minutes;
  const buffer = settings.buffer_minutes * MINUTE;

  // What is left of each candidate's time, and where it was placed so far.
  const states = candidates.map((candidate) => ({ candidate, remaining: candidate.estimate ?? settings.default_task_minutes, placed: [] }));

  // A client's rhythm is a suggestion, not a rule: every candidate is placed on its client's days (and half days) first, and what
  // did not fit there is placed on any day after that, in what is still free. So the rhythm groups a client's work where it can,
  // and never leaves work unplanned while there is room elsewhere.
  for (const strict of [true, false]) {
    for (const state of states) {
      if (state.remaining > 0 && (strict || state.candidate.rhythm?.length)) fill(state, strict);
    }
  }

  function fill(state, strict) {
    const { candidate } = state;
    // A task with no estimate and no subtasks takes the usual time (60 minutes), or the whole gap when the gap is between the
    // shortest and longest time (30 and 90): it is one block, never split.
    const flexible = candidate.flexible && candidate.estimate == null;
    // The day it was planned for first, then the rest in order; nothing after its due day unless it is already late.
    const late = candidate.due && candidate.due < free[0].day;
    // The rhythm gives way, even at first, to what is late, to the day you planned the task for, and to a due date no rhythm day
    // comes before.
    const rhythm = strict && candidate.rhythm?.length && !late ? candidate.rhythm : null;
    const rhythmGivesWay = rhythm && candidate.due && !free.some((item) => item.day <= candidate.due && rhythmEntry(rhythm, item.day));
    const onRhythm = (day) => !rhythm || day === candidate.planned || Boolean(rhythmEntry(rhythm, day)) || (rhythmGivesWay && day <= candidate.due);
    const order = [...free].filter((item) => {
      return (late || !candidate.due || item.day <= candidate.due) && onRhythm(item.day);
    }).sort((a, b) => Number(b.day === candidate.planned) - Number(a.day === candidate.planned) || (a.day < b.day ? -1 : 1));
    for (const item of order) {
      // Only the morning or the afternoon of a rhythm day: the day's time is split at noon, once, where the half is wanted.
      const window = rhythm && item.day !== candidate.planned ? partWindow(rhythmEntry(rhythm, item.day)?.part, item.day, zone) : null;
      if (window) splitAtNoon(item, noonOf(item.day, zone), settings.min_block_minutes * MINUTE);
      while (state.remaining > 0 && item.used < settings.max_focus_minutes) {
        const focusLeft = settings.max_focus_minutes - item.used;
        const slot = item.slots.find((candidateSlot) => slotInWindow(candidateSlot, window) && slotMinutes(candidateSlot) >= Math.min(state.remaining, flexible ? settings.task_minutes_min : minBlock));
        if (!slot) break;
        let minutes = Math.min(state.remaining, maxBlock, slotMinutes(slot), focusLeft);
        if (flexible) {
          const room = Math.min(slotMinutes(slot), focusLeft);
          if (room < settings.task_minutes_min) break;
          minutes = room <= settings.task_minutes_max ? room : settings.default_task_minutes;
        }
        if (minutes < Math.min(state.remaining, 10)) break;
        state.placed.push({ task_id: candidate.id, title: candidate.title, tasks: candidate.tasks, start: slot.start, end: slot.start + minutes * MINUTE, day: item.day });
        slot.start += minutes * MINUTE + buffer;
        if (slot.end - slot.start < minBlock * MINUTE) item.slots.splice(item.slots.indexOf(slot), 1);
        item.used += minutes;
        state.remaining = flexible ? 0 : state.remaining - minutes;
      }
      if (state.remaining <= 0) break;
    }
  }

  for (const { candidate, remaining, placed } of states) {
    const reason = candidate.why.length ? candidate.why.join(', ') : 'on your list';
    placed.sort((a, b) => a.start - b.start).forEach((block, index) => blocks.push({ ...block, reason: placed.length > 1 ? `${reason} (part ${index + 1} of ${placed.length})` : reason }));
    if (remaining > 0) {
      deferred.push({ task_id: candidate.id, title: candidate.title, reason: placed.length ? `only part of it fits (${remaining} min left over)` : 'no free time left in this range' });
    }
  }
  return { blocks: blocks.sort((a, b) => a.start - b.start), deferred };
}

/** Cuts every free slot of a day that spans noon into a morning slot and an afternoon slot (a half too short to use is dropped). */
function splitAtNoon(item, noon, shortest) {
  item.slots = item.slots.flatMap((slot) => (slot.start < noon && slot.end > noon
    ? [{ start: slot.start, end: noon }, { start: noon, end: slot.end }].filter((half) => half.end - half.start >= shortest)
    : [slot]));
}
