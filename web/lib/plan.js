// Small helpers for showing a plan. Times arrive as local text ("2026-12-09T09:30"), already in the planning time zone,
// so nothing here deals with zones.
import { addDays } from './schedule.js';

export const minutesOfLocal = (local) => Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16));
export const dayOfLocal = (local) => local.slice(0, 10);
export const toClock = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** "9:30 AM" from "09:30" or "2026-12-09T09:30". */
export function clock12(text) {
  const time = text.length > 5 ? text.slice(11, 16) : text;
  const [hours, minutes] = time.split(':').map(Number);
  return `${((hours + 11) % 12) + 1}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''} ${hours < 12 ? 'AM' : 'PM'}`;
}

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Wed, Dec 9". */
export function dayLabel(day) {
  const date = new Date(`${day}T12:00:00Z`);
  return `${weekdays[date.getUTCDay()]}, ${months[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

/** How long a block is, as "45m" or "1h 30m". */
export const duration = (minutes) => `${minutes >= 60 ? `${Math.floor(minutes / 60)}h` : ''}${minutes % 60 ? `${minutes >= 60 ? ' ' : ''}${minutes % 60}m` : ''}` || '0m';

/** The blocks on the screen as the edits (new start time and length by block id) leave them. */
export function applyEdits(blocks, edits) {
  return blocks.filter((block) => !edits[block.id]?.removed).map((block) => {
    const edit = edits[block.id];
    if (!edit) return block;
    const day = dayOfLocal(block.start_local);
    const start = edit.start ?? block.start_local.slice(11, 16);
    const startMinutes = Number(start.slice(0, 2)) * 60 + Number(start.slice(3, 5));
    const minutes = edit.minutes ?? block.minutes;
    return { ...block, start_local: `${day}T${start}`, end_local: `${day}T${toClock(Math.min(startMinutes + minutes, 24 * 60 - 1))}`, minutes };
  });
}

export const previous = (day, kind) => addDays(day, kind === 'week' ? -7 : -1);
export const following = (day, kind) => addDays(day, kind === 'week' ? 7 : 1);

/**
 * Puts items that overlap in time side by side. Each item is `{ top, bottom }` (where it is drawn, in any unit); the result
 * gives each one a `lane` and the number of `lanes` in its group of overlapping items, so it can be drawn
 * `lane / lanes` of the way across at `1 / lanes` of the width. Items that only touch do not share a group.
 */
export function layoutLanes(items) {
  const order = items.map((item, index) => ({ item, index })).sort((a, b) => a.item.top - b.item.top || b.item.bottom - a.item.bottom || a.index - b.index);
  const placed = new Array(items.length);
  let group = [];
  let groupEnd = -Infinity;
  const finish = () => { const lanes = Math.max(...group.map((entry) => placed[entry.index].lane)) + 1; for (const entry of group) placed[entry.index].lanes = lanes; group = []; };
  for (const entry of order) {
    if (group.length && entry.item.top >= groupEnd) { finish(); groupEnd = -Infinity; }
    const laneEnds = group.reduce((ends, member) => { ends[placed[member.index].lane] = Math.max(ends[placed[member.index].lane] ?? -Infinity, member.item.bottom); return ends; }, []);
    let lane = laneEnds.findIndex((end) => end <= entry.item.top);
    if (lane < 0) lane = laneEnds.length;
    placed[entry.index] = { lane, lanes: 1 };
    group.push(entry);
    groupEnd = Math.max(groupEnd, entry.item.bottom);
  }
  if (group.length) finish();
  return placed;
}
