// The plain-code planner: fits the best candidates into the free slots, earliest and most important first. It is also
// the plan you get when Claude is not available, and the baseline Claude's plan is checked against.
import { slotMinutes } from './availability.js';

const MINUTE = 60_000;

/**
 * Blocks for the days given: [{ day, slots: [{ start, end }] }]. Every block is { task_id, title, start, end, reason }
 * with start and end in ms. A task bigger than one block is split; one that does not fit is returned as deferred.
 */
export function proposeBlocks({ days, candidates, settings }) {
  const free = days.map((item) => ({ day: item.day, slots: item.slots.map((slot) => ({ ...slot })), used: 0 }));
  const blocks = [];
  const deferred = [];
  const minBlock = settings.min_block_minutes;
  const maxBlock = settings.max_block_minutes;
  const buffer = settings.buffer_minutes * MINUTE;

  for (const candidate of candidates) {
    let remaining = candidate.estimate ?? settings.default_task_minutes;
    // The day it was planned for first, then the rest in order; nothing after its due day unless it is already late.
    const order = [...free].filter((item) => {
      const late = candidate.due && candidate.due < free[0].day;
      return late || !candidate.due || item.day <= candidate.due;
    }).sort((a, b) => Number(b.day === candidate.planned) - Number(a.day === candidate.planned) || (a.day < b.day ? -1 : 1));
    const placed = [];
    for (const item of order) {
      while (remaining > 0 && item.used < settings.max_focus_minutes) {
        const slot = item.slots.find((candidateSlot) => slotMinutes(candidateSlot) >= Math.min(remaining, minBlock));
        if (!slot) break;
        const minutes = Math.min(remaining, maxBlock, slotMinutes(slot), settings.max_focus_minutes - item.used);
        if (minutes < Math.min(remaining, 10)) break;
        placed.push({ task_id: candidate.id, title: candidate.title, tasks: candidate.tasks, start: slot.start, end: slot.start + minutes * MINUTE, day: item.day });
        slot.start += minutes * MINUTE + buffer;
        if (slot.end - slot.start < minBlock * MINUTE) item.slots.splice(item.slots.indexOf(slot), 1);
        item.used += minutes;
        remaining -= minutes;
      }
      if (remaining <= 0) break;
    }
    const reason = candidate.why.length ? candidate.why.join(', ') : 'on your list';
    placed.forEach((block, index) => blocks.push({ ...block, reason: placed.length > 1 ? `${reason} (part ${index + 1} of ${placed.length})` : reason }));
    if (remaining > 0) {
      deferred.push({ task_id: candidate.id, reason: placed.length ? `only part of it fits (${remaining} min left over)` : 'no free time left in this range' });
    }
  }
  return { blocks: blocks.sort((a, b) => a.start - b.start), deferred };
}
