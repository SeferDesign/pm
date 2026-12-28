// What Claude is asked, and how its answer is read. pm gives it the facts (your calendar, your free time, the tasks
// worth planning) and the rules; it answers in a fixed shape; and whatever it says is checked against the free time
// before anyone sees it, so a mistake costs a dropped block, never a double-booked meeting.
import { describeRhythm } from './rhythm.js';
import { formatLocal, parseLocal } from './time.js';

export const planSchema = {
  type: 'object',
  required: ['summary', 'blocks', 'deferred'],
  additionalProperties: false,
  properties: {
    summary: { type: 'string', description: 'One or two sentences on the shape of the day or week and the main trade-off.' },
    blocks: {
      type: 'array',
      items: {
        type: 'object',
        required: ['task_id', 'start', 'end', 'reason'],
        additionalProperties: false,
        properties: {
          task_id: { type: 'integer', description: 'The id of one of the tasks listed.' },
          start: { type: 'string', description: 'Local start, like 2026-12-09T09:00.' },
          end: { type: 'string', description: 'Local end, like 2026-12-09T10:00.' },
          reason: { type: 'string', description: 'Why here, in a dozen words or fewer.' }
        }
      }
    },
    deferred: {
      type: 'array',
      items: {
        type: 'object',
        required: ['task_id', 'reason'],
        additionalProperties: false,
        properties: { task_id: { type: 'integer' }, reason: { type: 'string' } }
      }
    }
  }
};

const system = `You plan a freelancer's working time. You are given their calendar for the days in question, the free slots left in
each working day, and the tasks worth doing. Propose an agenda that a busy person would actually follow.

Rules:
- Put work only inside the free slots listed, never on a meeting or outside working hours, and never two blocks at the same time.
- Events marked free are not meetings: work may go over them, and the free slots already include their time. Lunch, when listed, is kept clear: it is not in the free slots, so do not plan over it.
- Use only the task ids listed. Do not invent tasks. Times are local, like 2026-12-09T09:00, in the time zone given.
- Overdue and in-progress work comes first; respect a planned day and a due day. Never schedule a task after its due day unless it is already late.
- Give each task a realistic length. A task with no estimate and no subtasks gets the default length given below; make it longer or shorter, within the limits given, only to fit the free time there is, never from its title. Split a long task over several blocks rather than one long one, and keep blocks between the minimum and maximum lengths.
- Keep the total task time within the daily limit, leave some slack, and group tasks for the same client when it saves switching.
- If something cannot fit, list it in "deferred" with a short reason. Never squeeze it in.
- Follow the person's own preferences and any instruction for this plan exactly, as long as they do not break the rules above.
- A task or project may name a client rhythm ("rhythm: Tuesdays and Thursday mornings"): the weekdays, and sometimes the half of the day, that client's work is planned on. It is a suggestion, not a rule: prefer those slots and group the client's work there, so the client gets whole days instead of scraps, but put work elsewhere when those slots are full or the other work leaves room, rather than leave it unplanned. Work that is already late, due before the next such slot, or planned by the person for another day goes where it has to; say in its reason when a task is off its client's rhythm.
- Be brief: the reasons are shown beside each block. Leave times of day out of reasons (each block already shows its time, in the format its reader uses); if you must name a time in the summary, write it like 9:30pm.`;

const projectRules = `
When the list is of projects: each line is one client project with its open tasks listed after "tasks:". A block is time on
the project as a whole, so give it a length that covers the tasks worth doing now, and use the id on the project's line.
Never list the same project twice in one day unless the blocks are well apart.`;

const fmt = (ms, zone) => formatLocal(ms, zone);

/**
 * The request for one plan. `context.days` is [{ day, events: [...], slots: [...] }] (times in ms), `candidates` the ranked
 * tasks, `settings` the planning settings. `previous` is the plan being revised, with `instruction` the change asked for.
 */
export function planningRequest({ days, candidates, settings, zone, now, instruction = null, previous = null, by = 'task' }) {
  const lines = [];
  lines.push(`Now: ${fmt(now, zone)} (${zone}). Planning ${days.length === 1 ? days[0].day : `${days[0].day} to ${days.at(-1).day}`}.`);
  lines.push(`Working hours: ${settings.work_start} to ${settings.work_end}. Keep ${settings.buffer_minutes} minutes around meetings and between blocks.`);
  lines.push(`Blocks: ${settings.min_block_minutes} to ${settings.max_block_minutes} minutes. Task time per day: at most ${settings.max_focus_minutes} minutes. Default length when unknown: ${settings.default_task_minutes} minutes (between ${settings.task_minutes_min} and ${settings.task_minutes_max}).`);
  if (settings.preferences) lines.push(`The person's own preferences: ${settings.preferences}`);
  lines.push('');
  for (const item of days) {
    lines.push(`## ${item.day}`);
    lines.push('Calendar:');
    const busy = item.events.filter((event) => event.busy);
    lines.push(...(busy.length ? busy.map((event) => `- ${fmt(event.start, zone).slice(11)}-${fmt(event.end, zone).slice(11)} ${event.title}${event.calendar_name ? ` [${event.calendar_name}]` : ''}`) : ['- (nothing)']));
    const free = item.events.filter((event) => event.free && !event.ignored && !event.all_day);
    if (free.length) lines.push('Marked free on the calendar (work may be booked over these):', ...free.map((event) => `- ${fmt(event.start, zone).slice(11)}-${fmt(event.end, zone).slice(11)} ${event.title}`));
    if (item.lunch) lines.push(`Kept clear for lunch: ${fmt(item.lunch.start, zone).slice(11)}-${fmt(item.lunch.end, zone).slice(11)}`);
    if (item.locked?.length) lines.push('Already locked in (the person keeps these as they are: they use up that time and count toward the daily limit, so do not move them or plan their tasks again):', ...item.locked.map((block) => `- ${fmt(block.start, zone).slice(11)}-${fmt(block.end, zone).slice(11)} ${block.title}`));
    lines.push('Free slots you may use:');
    lines.push(...(item.slots.length ? item.slots.map((slot) => `- ${fmt(slot.start, zone)} to ${fmt(slot.end, zone).slice(11)}`) : ['- (none)']));
    lines.push('');
  }
  const projects = by === 'project';
  lines.push(projects ? '## Projects (id | Client - project | state | earliest due | planned | estimate | why it is here | tasks)' : '## Tasks (id | title | client / project | state | due | planned | estimate | why it is here)');
  for (const task of candidates) {
    const rhythm = describeRhythm(task.rhythm);
    const common = `${task.state} | ${task.due || '-'} | ${task.planned || '-'} | ${task.estimate ? `${task.estimate} min` : 'none'} | ${task.why.join(', ')}${rhythm ? ` | rhythm: ${rhythm}` : ''}`;
    lines.push(projects
      ? `- ${task.id} | ${task.title} | ${common} | tasks: ${(task.tasks || []).map((item) => item.title).join('; ')}`
      : `- ${task.id} | ${task.title} | ${[task.client, task.project].filter(Boolean).join(' / ') || 'no client'} | ${common}`);
  }
  if (previous?.blocks?.length) {
    lines.push('', '## The plan so far');
    lines.push(...previous.blocks.map((block) => `- ${fmt(block.start, zone)} to ${fmt(block.end, zone).slice(11)}: ${by === 'project' ? 'project' : 'task'} ${block.task_id} ${block.title}`));
  }
  if (instruction) lines.push('', `## Change asked for\n${instruction}`);
  lines.push('', 'Answer with the plan only.');
  return { system: projects ? `${system}\n${projectRules}` : system, prompt: lines.join('\n'), schema: planSchema, model: settings.claude_model || null };
}

export const revisionSchema = {
  type: 'object',
  required: ['summary', 'changes'],
  additionalProperties: false,
  properties: {
    summary: { type: 'string', description: 'One sentence on what changed.' },
    changes: {
      type: 'array',
      items: {
        type: 'object',
        required: ['action'],
        additionalProperties: false,
        properties: {
          action: { type: 'string', enum: ['add', 'move', 'remove'] },
          block: { type: 'string', description: 'For move and remove: the id of the block, like b2.' },
          task_id: { type: 'integer', description: 'For add: the id of what to add.' },
          start: { type: 'string', description: 'For add and move: local start, like 2026-12-09T09:00.' },
          end: { type: 'string', description: 'For add and move: local end, like 2026-12-09T10:00.' },
          reason: { type: 'string', description: 'Why, in a dozen words or fewer.' }
        }
      }
    }
  }
};

const reviseSystem = `You change a freelancer's existing plan in the one way they ask. The plan is theirs: it is not yours to redo.

Rules:
- Answer only with changes: "add" a block, "move" a block (a new start and end, which also resizes it) or "remove" one. Every block you do not name stays exactly as it is.
- Make the fewest changes that do what was asked. Never reorder, resize, swap or "improve" anything that was not asked about.
- If they ask for something to be added, add it. What they ask for wins over the daily limit. When there is no free slot for it, shorten or move only as many unlocked blocks as it takes to make room; if it still cannot fit inside working hours, put it after them. Never leave it out.
- Do not add anything they did not ask for. Time that a removed block leaves stays free unless they ask to fill it.
- Locked blocks cannot be moved, resized or removed.
- Never put a block on a meeting or on another block, and nothing before now. Lunch is kept clear unless they ask otherwise.
- Use only the ids listed. Times are local, like 2026-12-09T09:00, in the time zone given.
- Leave times of day out of reasons; if you must name a time in the summary, write it like 9:30pm.`;

/**
 * The request for a change to a plan: the same facts as `planningRequest`, the plan's blocks by id, and what can be added.
 * `addable` is [{ id, title }] beyond the candidates. The answer is changes only, so the rest of the plan cannot move.
 */
export function revisionRequest({ days, candidates, addable = [], settings, zone, now, instruction, blocks, by = 'task' }) {
  const base = planningRequest({ days, candidates, settings, zone, now, by });
  const lines = base.prompt.split('\n').slice(0, -2);
  if (addable.length) lines.push('', '## Also available to add (id | name)', ...addable.map((item) => `- ${item.id} | ${item.title}`));
  lines.push('', '## The plan as it is (block id: when, what)');
  lines.push(...(blocks.length ? blocks.map((block) => `- ${block.id}: ${fmt(block.start, zone)} to ${fmt(block.end, zone).slice(11)}, ${block.title}${block.pinned ? ' (locked)' : ''}`) : ['- (nothing)']));
  lines.push('', `## Change asked for\n${instruction}`, '', 'Answer with the changes only.');
  return { system: reviseSystem, prompt: lines.join('\n'), schema: revisionSchema, model: settings.claude_model || null, revise: true };
}

/** Reads a revision's answer: `changes` with times in ms (null when unusable). Whether each can be done is the caller's to say. */
export function parseRevisionOutput(output, { zone }) {
  const data = typeof output === 'string' ? safeJson(output) : output;
  if (!data || !Array.isArray(data.changes)) return { ok: false, error: 'the AI did not answer in the expected shape' };
  const time = (text) => parseLocal(text, zone)?.getTime() ?? null;
  const changes = data.changes.filter((item) => ['add', 'move', 'remove'].includes(item?.action)).map((item) => ({
    action: item.action, block: String(item.block || ''), task_id: Number(item.task_id ?? item.taskId), start: time(item.start), end: time(item.end), reason: String(item.reason || '').slice(0, 200)
  }));
  return { ok: true, summary: String(data.summary || '').slice(0, 1000), changes };
}

/**
 * Turns Claude's answer into blocks (ms), and says what it dropped. Anything malformed is dropped, not guessed at.
 * `titles` maps a task id to its title.
 */
export function parsePlanOutput(output, { zone, titles }) {
  const data = typeof output === 'string' ? safeJson(output) : output;
  if (!data || !Array.isArray(data.blocks)) return { ok: false, error: 'the AI did not answer in the expected shape' };
  const dropped = [];
  const blocks = [];
  for (const item of data.blocks) {
    const start = parseLocal(item?.start, zone)?.getTime();
    const end = parseLocal(item?.end, zone)?.getTime();
    const taskId = Number(item?.task_id);
    if (!titles.has(taskId)) {
      dropped.push('a block for something that is not one of the tasks pm offered');
      continue;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      dropped.push(`${titles.get(taskId)} was dropped: the AI gave it no usable start or end`);
      continue;
    }
    blocks.push({ task_id: taskId, title: titles.get(taskId), start, end, reason: String(item.reason || '').slice(0, 200) });
  }
  const deferred = (Array.isArray(data.deferred) ? data.deferred : []).filter((item) => titles.has(Number(item?.task_id)))
    .map((item) => ({ task_id: Number(item.task_id), title: titles.get(Number(item.task_id)), reason: String(item.reason || '').slice(0, 200) }));
  return { ok: true, summary: String(data.summary || '').slice(0, 1000), blocks, deferred, dropped };
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    const match = /\{[\s\S]*\}/.exec(text);
    try {
      return match ? JSON.parse(match[0]) : null;
    } catch {
      return null;
    }
  }
}
