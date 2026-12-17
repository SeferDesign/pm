// Hand off / pause a client (a Workflow): when you are away, or handing a client to someone, go through everything open for it and decide,
// task by task, to leave it, set it aside until a day, hand it over (mark it waiting on whoever takes over) or drop it. Nothing is written
// until the person applies it; each task is then changed with the same code PATCH /tasks/:id uses, so a source that refuses one task
// does not stop the rest, and the record of the pause holds only what worked. Resuming puts back what *this* pause changed.
import { createDraft, draftRequest } from './drafts.js';
import { clientOpenWork } from './open-work.js';
import { holdOf } from '../holds.js';
import { calendarEvents } from '../planning/service.js';
import { addDays, isDay } from '../planning/time.js';
import { HttpError } from '../http-error.js';

export const pauseKinds = ['away', 'handoff', 'pause'];
export const pauseActions = ['leave', 'snooze', 'hand_over', 'drop'];

const bad = (message) => { throw new HttpError(400, message); };
const day = (value, name) => (isDay(value) ? value : bad(`${name} must be a day like 2026-12-31`));

/** Whether an event looks like it involves the client: its name, or one of its projects' names, in the title, the text or a guest. Read-only, a guess. */
export function mayInvolve(event, client, projects = []) {
  const names = [client.name, ...projects.map((project) => project.name)].map((name) => String(name ?? '').trim().toLowerCase()).filter((name) => name.length >= 3);
  const haystack = [event.title, event.description, ...(event.attendees || []).map((guest) => (typeof guest === 'string' ? guest : `${guest?.name ?? ''} ${guest?.email ?? ''}`))].join('\n').toLowerCase();
  return names.some((name) => haystack.includes(name));
}

/** The checklist: the client's open work in groups, the events in the range that may involve it, and the open pause (if any). */
export async function pauseChecklist(deps, client, { from, to }) {
  const { store } = deps;
  const [work, projects, pauses, calendar] = await Promise.all([
    clientOpenWork(store, client, { from, to }),
    store.listProjects({ clientId: client.id, status: 'all' }),
    store.listClientPauses({ clientId: client.id, status: 'open' }),
    to ? calendarEvents(deps, { from, to }).catch((error) => ({ events: [], problems: [error.message] })) : { events: [], problems: [] }
  ]);
  return {
    client: { id: client.id, slug: client.slug, name: client.name, color: client.color ?? null, status: client.status },
    from, to,
    tasks: { open: work.open, waiting: work.waiting, in_review: work.in_review, total: work.total, truncated: work.truncated },
    events: calendar.events.filter((event) => mayInvolve(event, client, projects)),
    event_problems: calendar.problems ?? [],
    pause: pauses[0] ?? null
  };
}

/** The decisions as sent, checked: `[{ task_id, action, until? }]`. Dropping needs `confirm_drops` to be true, since it closes the task at its source. */
export function readDecisions(body, { to, handedTo }) {
  const list = Array.isArray(body.decisions) ? body.decisions : bad('decisions is a list of { task_id, action }');
  if (list.length > 500) bad('Decide at most 500 tasks at a time');
  const seen = new Set();
  const decisions = list.map((item) => {
    const id = Number(item?.task_id);
    if (!Number.isInteger(id) || id < 1) bad('Every decision names a task_id');
    if (seen.has(id)) bad(`Task ${id} is decided twice`);
    seen.add(id);
    if (!pauseActions.includes(item.action)) bad(`action must be one of ${pauseActions.join(', ')}`);
    if (item.action === 'hand_over' && !handedTo) bad('Handing a task over needs handed_to: who takes it');
    const until = item.until == null || item.until === '' ? null : day(item.until, 'until');
    return { task_id: id, action: item.action, until: item.action === 'snooze' ? until ?? (to ? addDays(to, 1) : bad('Set a day to snooze until')) : item.action === 'hand_over' ? until ?? to ?? null : null };
  });
  if (decisions.some((item) => item.action === 'drop') && body.confirm_drops !== true) bad('Dropping closes tasks at their source: confirm_drops has to be true');
  return decisions;
}

/** What a task was like before this pause changed it, so resuming can put it back. */
const before = (task) => ({ hold: holdOf(task) ?? null, hold_note: task.hold_note ?? null, follow_up_on: task.follow_up_on ?? null, snoozed: Boolean(task.snoozed), planned_for: task.planned_for ?? null });

/** What each decision does to its task, as the body PATCH /tasks/:id takes. */
const patchFor = (decision, handedTo) => ({
  snooze: { snooze: decision.until },
  hand_over: { status: 'waiting', waiting_on: handedTo, ...(decision.until && { follow_up_on: decision.until }) },
  drop: { status: 'dropped' }
})[decision.action];

/**
 * Applies the decisions to the client's tasks, one at a time. Returns the results (every task, ok or not, with why) and the decisions that
 * took effect, which are what the pause row keeps.
 */
export async function applyDecisions({ store, changeTask }, client, decisions, handedTo) {
  const results = [];
  const kept = [];
  for (const decision of decisions) {
    const base = { task_id: decision.task_id, action: decision.action };
    try {
      const task = await store.getTask(decision.task_id);
      if (!task || Number(task.client_id) !== client.id) throw new HttpError(404, 'That task is not one of this client\'s');
      if (decision.action !== 'leave') await changeTask(task, patchFor(decision, handedTo));
      results.push({ ...base, ok: true, title: task.title });
      if (decision.action !== 'leave') kept.push({ ...decision, title: task.title, before: before(task) });
    } catch (error) {
      results.push({ ...base, ok: false, error: error.status ? error.message : 'Could not change the task' });
    }
  }
  return { results, kept };
}

/**
 * Puts back what a pause changed. A task still set aside by *this* pause (snoozed until the day it set) is woken, and given back the hold it
 * had; one that has changed since (woken, snoozed again, finished) is left alone and listed. Handed-over tasks stay as they are, since the person
 * may be working them. Dropped tasks are reopened only when asked (`reopen`).
 */
export async function resumeDecisions({ store, changeTask }, pause, { reopen = [] } = {}) {
  const woke = [];
  const skipped = [];
  const handedOver = [];
  const reopened = [];
  for (const decision of pause.decisions) {
    const task = await store.getTask(decision.task_id).catch(() => null);
    if (!task) { skipped.push({ task_id: decision.task_id, why: 'The task is gone' }); continue; }
    if (decision.action === 'hand_over') { handedOver.push({ task_id: task.id, title: task.title, handed_to: pause.handed_to }); continue; }
    try {
      if (decision.action === 'snooze') {
        if (!task.snoozed || task.follow_up_on !== decision.until || task.state === 'done') { skipped.push({ task_id: task.id, title: task.title, why: 'Changed since: left as it is' }); continue; }
        await changeTask(task, { snooze: null });
        const was = decision.before ?? {};
        // The snooze replaced the hold the task had (waiting on someone, in review): give it back.
        if (was.hold === 'waiting') await changeTask(await store.getTask(task.id), { status: 'waiting', waiting_on: was.hold_note ?? null, ...(was.follow_up_on && { follow_up_on: was.follow_up_on }) });
        else if (was.hold === 'in_review') await changeTask(await store.getTask(task.id), { status: 'in_review' });
        woke.push({ task_id: task.id, title: task.title });
      } else if (decision.action === 'drop' && reopen.includes(task.id)) {
        await changeTask(task, { status: 'open' });
        reopened.push({ task_id: task.id, title: task.title });
      }
    } catch (error) {
      skipped.push({ task_id: task.id, title: task.title, why: error.status ? error.message : 'Could not change the task' });
    }
  }
  return { woke, skipped, handed_over: handedOver, reopened, dropped: pause.decisions.filter((item) => item.action === 'drop' && !reopen.includes(item.task_id)).map((item) => ({ task_id: item.task_id, title: item.title ?? null })) };
}

// ------------------------------------------------------------------------------------------------------------------ drafts

const handoffSystem = `You write the status note someone leaves when they go away from a client or hand it to somebody else, from their own list of what is open.
Write it for whoever covers the client (or for the person themselves on their return): a short summary of where the work stands, then what is open,
what is set aside until a day, what is handed over and to whom, and what to watch for in the dates given. Plain Markdown with a few short headings
and lists. Use only the tasks, dates and names given: never invent progress, promises or people. No greeting and no sign-off.`;

const awaySystem = `You write the message a person sends a client to say they will be away, or that someone else is taking over, for the dates given.
Short and warm, in the first person, plain Markdown with no heading. Say when they are away and when they are back, who to contact meanwhile when a name is
given, and that anything urgent should go to that person. Use only what is given: never invent a name, a number or a promise. Give a subject line of a few words.`;

/** The material both drafts are written from: the client, the dates, who covers, and the decisions with their tasks' titles. */
export function pausePrompt({ client, kind, from, to, handedTo, items = [], events = [] }) {
  const group = (title, action) => {
    const found = items.filter((item) => item.action === action);
    return found.length ? [title, ...found.map((item) => `- ${item.title}${item.until ? ` (${item.until})` : ''}`), ''] : [];
  };
  return [
    `Client: ${client.name}`,
    `Kind: ${kind === 'handoff' ? 'handing the client to someone' : kind === 'away' ? 'away for a while' : 'client paused'}`,
    `From: ${from}`, to ? `Back: ${to}` : 'Back: not set',
    handedTo ? `Covered by: ${handedTo}` : null,
    '',
    ...group('Left as it is:', 'leave'), ...group('Set aside until:', 'snooze'), ...group('Handed over:', 'hand_over'), ...group('Dropped:', 'drop'),
    ...(events.length ? ['Meetings in that time that may involve the client:', ...events.map((event) => `- ${event.title} (${event.days?.[0] ?? ''})`), ''] : [])
  ].filter((line) => line !== null).join('\n');
}

/** Asks `pm agent` for the status note (`handoff-note`) or the away message (`away-message`). */
export function askPauseDraft({ store, agentStatus, userId }, purpose, material) {
  if (!['handoff-note', 'away-message'].includes(purpose)) bad('purpose is handoff-note or away-message');
  return createDraft({
    store, agentStatus, userId, purpose, title: `${purpose === 'handoff-note' ? 'Status note' : 'Away message'} for ${material.client.name}`, ref: material.client.slug,
    build: (model) => draftRequest({ system: purpose === 'handoff-note' ? handoffSystem : awaySystem, prompt: pausePrompt(material), model })
  });
}

