// What can be put in a plan by hand or by asking the AI, and where it goes.
import { addableUnits, projectLabel } from './candidates.js';
import { proposeBlocks } from './rules.js';
import { addDays, dayOf, instantAt, toMinutes } from './time.js';

const MINUTE = 60_000;

/** A task as a plan by `by` sees it: its own title, or "Client - project" with the task listed under it. */
export const unitOf = (task, by) => (by === 'project'
  ? { title: projectLabel({ client: task.client_name, project: task.project_name }), tasks: [{ id: task.id, title: task.title, url: task.url || null }] }
  : { title: task.title, tasks: undefined });

/** Every active client and project, as blocks (see `addableUnits`). */
export async function unitsFor(deps, context) {
  const [clients, projects] = await Promise.all([deps.store.listClients({ status: 'all' }), deps.store.listProjects({ status: 'all' })]);
  return addableUnits({ clients, projects, tasks: context.tasks, by: context.by, defaultMinutes: context.settings.default_task_minutes, maxMinutes: context.settings.max_block_minutes * 2 });
}

/** The units the plan has no block for. */
export function absentFrom(units, blocks) {
  const planned = new Set(blocks.flatMap((block) => [block.task_id, ...(block.tasks || []).map((task) => task.id)]));
  return units.filter((unit) => !planned.has(unit.blockId) && !unit.task_ids.some((id) => planned.has(id)));
}

/** The words of an instruction worth matching a task's title against. */
const wordsOf = (text) => new Set(String(text).toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || []);

/** What the AI may add beyond the candidates: every client and project not in the plan, and (by task) tasks the instruction seems to name. */
export function extraAddable(context, units, blocks, instruction) {
  const offered = new Set(context.candidates.flatMap((task) => [task.id, ...(task.tasks || []).map((item) => item.id)]));
  const projects = absentFrom(units, blocks).filter((unit) => !offered.has(unit.id) && !unit.task_ids.some((id) => offered.has(id)));
  const words = wordsOf(instruction);
  const named = context.by === 'project' ? [] : context.tasks
    .filter((task) => task.state !== 'done' && task.kind !== 'pr' && !offered.has(task.id) && [...wordsOf(task.title)].some((word) => words.has(word))).slice(0, 20);
  return [...projects, ...named.map((task) => ({ id: task.id, title: task.title }))];
}

/** Free time a plan's own blocks have not used, by day, with the minutes the blocks already take (they count against the day's most). */
export function leftoverSlots(context, live) {
  return context.days.map((day) => ({
    day: day.day,
    used: Math.round(live.filter((block) => dayOf(block.start, context.zone) === day.day).reduce((sum, block) => sum + (block.end - block.start), 0) / MINUTE),
    slots: day.slots.flatMap((slot) => {
      const inside = live.filter((block) => block.start < slot.end && block.end > slot.start).sort((a, b) => a.start - b.start);
      const pieces = [];
      let cursor = slot.start;
      for (const block of inside) {
        if (block.start > cursor) pieces.push({ start: cursor, end: block.start });
        cursor = Math.max(cursor, block.end + context.settings.buffer_minutes * MINUTE);
      }
      if (cursor < slot.end) pieces.push({ start: cursor, end: slot.end });
      return pieces.filter((piece) => piece.end - piece.start >= context.settings.min_block_minutes * MINUTE);
    })
  }));
}

/**
 * The first stretch of `minutes` after the working day (or after now) that no meeting or block takes, on the plan's first day that
 * has one: where something asked for goes when there is no free time left.
 */
function afterHours(context, blocks, minutes) {
  const length = minutes * MINUTE;
  for (const { day, events } of context.days) {
    if (day < context.today) continue;
    let start = Math.max(instantAt(day, toMinutes(context.settings.work_end), context.zone).getTime(), Math.ceil(context.now / (15 * MINUTE)) * 15 * MINUTE);
    const taken = [...events.filter((event) => event.busy && !event.all_day), ...blocks].sort((a, b) => a.start - b.start);
    for (const item of taken) if (item.start < start + length && item.end > start) start = item.end;
    if (start + length <= instantAt(addDays(day, 1), 0, context.zone).getTime()) return { start, end: start + length };
  }
  return null;
}

/** Blocks for `unit`, `minutes` long (capped at the longest block): in the first free time the plan has left, else after hours. */
export function placement(context, live, unit, minutes) {
  const length = Math.min(minutes, context.settings.max_block_minutes);
  const { blocks } = proposeBlocks({
    days: leftoverSlots(context, live), settings: { ...context.settings, max_focus_minutes: 1440 },
    candidates: [{ id: unit.id, title: unit.title, tasks: unit.tasks, estimate: length, due: null, planned: null, why: ['added by you'] }]
  });
  if (blocks.length) return blocks.map((block) => ({ ...block, added: true }));
  const spot = afterHours(context, live, length);
  return spot ? [{ task_id: unit.id, title: unit.title, tasks: unit.tasks, ...spot, reason: 'added by you', added: true }] : [];
}
