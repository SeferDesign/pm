// Recurring tasks and timed agents (SDC-320). A schedule belongs to one open task and holds two things, either or both:
// `repeat` (tasks made in pm only), which makes the next task once this one is finished or dropped, and `agent`, which starts an
// agent at a time of day on the day the task is due. The schedule then moves on to the new task, so there is only ever one open
// task in a series and a missed date never piles up.

import { addDays, canonicalTime, dayOf, instantAt, isDay, toMinutes, weekdayOf } from './planning/time.js';
import { createNativeTask } from './native.js';
import { observeLaunchFailed } from './notifications/observe.js';
import { HttpError } from './http-error.js';

export const repeatUnits = ['day', 'weekday', 'week', 'month', 'year'];
export const agentTypes = ['coding', 'research', 'design'];
const defaultTime = '09:00';
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const bad = (message, status = 400) => { throw new HttpError(status, message); };
const serverZone = () => process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone;
const zoneInput = (value) => {
  if (!value) return serverZone();
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: String(value) });
    return String(value).slice(0, 64);
  } catch {
    return bad('zone must be a time zone like America/New_York');
  }
};

const lastDayOf = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
/** `count` months after a day, on `anchor` (the day of the month the series is on), or the month's last day when it is shorter. */
function addMonths(day, count, anchor) {
  const [year, month, date] = day.split('-').map(Number);
  const index = year * 12 + (month - 1) + count;
  const nextYear = Math.floor(index / 12);
  const nextMonth = (index % 12) + 1;
  const nextDate = Math.min(anchor || date, lastDayOf(nextYear, nextMonth));
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(nextDate).padStart(2, '0')}`;
}

function step(rule, day) {
  if (rule.unit === 'day') return addDays(day, rule.every);
  if (rule.unit === 'week') return addDays(day, rule.every * 7);
  if (rule.unit === 'month') return addMonths(day, rule.every, rule.day);
  if (rule.unit === 'year') return addMonths(day, rule.every * 12, rule.day);
  let next = addDays(day, 1);
  while ([0, 6].includes(weekdayOf(next))) next = addDays(next, 1);
  return next;
}

/**
 * The next due day. On a fixed calendar it is the first date of the series after both this one and today (finishing late skips what
 * was missed); `from: 'done'` counts from the day it was finished.
 */
export function nextDue(rule, due, today) {
  if (rule.from === 'done') return step({ ...rule, day: null }, today);
  let next = step(rule, due);
  for (let count = 0; next <= today && count < 20_000; count += 1) next = step(rule, next);
  return next;
}

/** "Weekly on Monday", "Every 2 months on the 3rd", "3 weeks after it's done". */
export function repeatLabel(rule, due) {
  const { every, unit } = rule;
  if (rule.from === 'done') return `${every} ${unit}${every === 1 ? '' : 's'} after it's done`;
  if (unit === 'weekday') return 'Weekdays';
  const [, month, date] = String(due).split('-').map(Number);
  const day = rule.day || date;
  const ordinal = `${day}${day % 10 === 1 && day !== 11 ? 'st' : day % 10 === 2 && day !== 12 ? 'nd' : day % 10 === 3 && day !== 13 ? 'rd' : 'th'}`;
  const base = every === 1 ? { day: 'Daily', week: 'Weekly', month: 'Monthly', year: 'Yearly' }[unit] : `Every ${every} ${unit}s`;
  if (unit === 'week') return `${base} on ${weekdays[weekdayOf(due)]}`;
  if (unit === 'month') return `${base} on the ${ordinal}`;
  if (unit === 'year') return `${base} on ${months[month - 1]} ${day}`;
  return base;
}

/** The day a task first shows in lists: `showDays` before it is due. Null (shown at once) when that is not after today. */
export function showDay(showDays, due, today) {
  if (showDays === null || showDays === undefined || !due) return null;
  const day = addDays(due, -showDays);
  return day > today ? day : null;
}

/** What a request asks for: `{ repeat, show_days, agent, zone }`, checked. `show_days` not given is 0 (on the due day); null is at once. */
export function scheduleInput(body) {
  if (!body || typeof body !== 'object') bad('schedule must be an object');
  let repeat = null;
  if (body.repeat) {
    const every = Number(body.repeat.every ?? 1);
    const unit = body.repeat.unit;
    if (!repeatUnits.includes(unit)) bad(`repeat.unit must be one of ${repeatUnits.join(', ')}`);
    if (!Number.isInteger(every) || every < 1 || every > 365) bad('repeat.every must be a whole number from 1 to 365');
    const from = body.repeat.from === 'done' ? 'done' : 'due';
    if (unit === 'weekday' && (from === 'done' || every !== 1)) bad('Weekdays repeats every weekday');
    repeat = { every, unit, from };
  }
  let showDays = null;
  if (repeat && body.show_days !== null) {
    showDays = Number(body.show_days ?? 0);
    if (!Number.isInteger(showDays) || showDays < 0 || showDays > 365) bad('show_days must be a whole number from 0 to 365, or null to show it at once');
  }
  let agent = null;
  if (body.agent) {
    const { type, time, app, repo } = body.agent;
    if (!agentTypes.includes(type)) bad(`agent.type must be one of ${agentTypes.join(', ')}`);
    const at = time ? canonicalTime(time) : defaultTime;
    if (!at) bad('agent.time must be a time like 09:00');
    agent = { type, time: at };
    // `after`: instead of a day, it starts once that task's pull request is merged, or it is done.
    if (body.agent.after !== undefined && body.agent.after !== null && body.agent.after !== '') {
      agent.after = Number(body.agent.after);
      if (!Number.isInteger(agent.after) || agent.after < 1) bad('agent.after must be a task id');
      if (repeat) bad('A repeating task cannot wait for another task');
    }
    if (app) agent.app = String(app).slice(0, 32);
    if (repo) agent.repo = String(repo).slice(0, 1024);
    for (const field of ['open_pr', 'auto_merge', 'ai_review']) if (typeof body.agent[field] === 'boolean') agent[field] = body.agent[field];
  }
  return { repeat, show_days: showDays, agent, zone: zoneInput(body.zone) };
}

/** What a task's page shows of its schedule. */
export function presentSchedule(row, task) {
  if (!row) return null;
  const due = task.due_date;
  return {
    repeat: row.repeat, label: row.repeat && due ? repeatLabel(row.repeat, due) : null, show_days: row.show_days, agent: row.agent, zone: row.zone,
    next_due: row.repeat && due && row.repeat.from === 'due' ? nextDue(row.repeat, due, dayOf(Date.now(), row.zone)) : null,
    ran_at: row.ran_at, run_error: row.run_error
  };
}

/** Why this schedule cannot be kept for this task, before anything is written: thrown as an HTTP error. */
export async function checkSchedule(store, task, project, schedule) {
  if (schedule.repeat && task.source !== 'pm') bad('Only tasks made in pm can repeat', 409);
  if (schedule.repeat && !project) bad('A repeating task needs a project', 409);
  if (!schedule.agent) return;
  if (task.kind === 'pr') bad('A pull request cannot have a scheduled agent', 409);
  if (schedule.agent.after) await checkAfter(store, task, schedule.agent.after);
  if (schedule.agent.type !== 'coding') return;
  const repos = project?.repos || [];
  if (!repos.length) bad(`Set a repository folder on ${project ? project.name : 'the task\'s project'} first`, 409);
  if (schedule.agent.repo && !repos.includes(schedule.agent.repo)) bad(`${schedule.agent.repo} is not one of ${project.name}'s folders`);
  if (repos.length > 1 && !schedule.agent.repo) bad(`${project.name} has ${repos.length} folders: choose which one`, 409);
}

/** The task waited for must exist, and must not itself be waiting (however far back) for this one. */
async function checkAfter(store, task, after) {
  const seen = new Set();
  for (let id = after; id && !seen.has(id); id = (await store.getSchedule(id))?.agent?.after) {
    if (id === task.id) bad('Those tasks would wait for each other', 409);
    seen.add(id);
  }
  if (!await store.getTask(after)) bad('The task to start after was not found', 404);
}

const overrides = (agent) => ({
  ...(agent?.open_pr !== undefined && { open_pr_override: agent.open_pr }),
  ...(agent?.auto_merge !== undefined && { auto_merge_override: agent.auto_merge }),
  ...(agent?.ai_review !== undefined && { ai_review_override: agent.ai_review })
});

/** Saves (or, with neither a repeat nor an agent, removes) a task's schedule, and marks the task with it. */
export async function saveSchedule(store, task, schedule, { userId = null } = {}) {
  if (task.state === 'done') bad('A finished task cannot be scheduled', 409);
  const project = task.project_id ? await store.getProject(task.project_id) : null;
  await checkSchedule(store, task, project, schedule);
  const held = await store.getSchedule(task.id);
  if (!schedule.repeat && !schedule.agent) {
    if (!held) return;
    await store.deleteSchedule(task.id);
    await store.updateTask(task.id, { ...(task.source === 'pm' && { recurring: false, recurring_label: null }), show_on: null });
    return;
  }
  const today = dayOf(Date.now(), schedule.zone);
  let due = task.due_date;
  if (schedule.repeat && !due) {
    due = today;
    await store.updateTask(task.id, { due_date: due });
  }
  if (schedule.agent && !schedule.agent.after && !due && !task.planned_for) bad('Set a due date first, so the agent has a day to run', 409);
  const repeat = schedule.repeat && { ...schedule.repeat, day: Number(due.slice(8, 10)) };
  // A run already made stays made unless what it was made for changed.
  const sameRun = held && JSON.stringify(held.agent) === JSON.stringify(schedule.agent);
  await store.saveSchedule(task.id, {
    repeat, show_days: schedule.show_days, agent: schedule.agent, zone: schedule.zone, user_id: userId ?? held?.user_id ?? null,
    ...(!sameRun && { ran_at: null, launch_id: null, run_error: null })
  });
  await store.updateTask(task.id, {
    ...(task.source === 'pm' && { recurring: Boolean(repeat), recurring_label: repeat ? repeatLabel(repeat, due) : null }),
    show_on: repeat ? showDay(schedule.show_days, due, today) : null,
    ...overrides(schedule.agent)
  });
}

/** A scheduled task's due day changed: the series follows it, and its agent runs on the new day. */
export async function dueChanged(store, task, due) {
  const held = await store.getSchedule(task.id);
  if (!held) return;
  if (!due && held.repeat) bad('A repeating task needs a due date. Turn off repeat first', 409);
  const today = dayOf(Date.now(), held.zone);
  const repeat = held.repeat && { ...held.repeat, day: Number(due.slice(8, 10)) };
  await store.saveSchedule(task.id, { repeat, ran_at: null, launch_id: null, run_error: null });
  if (repeat) await store.updateTask(task.id, { recurring_label: repeatLabel(repeat, due), show_on: showDay(held.show_days, due, today) });
}

/** A new task in a series starts with its checklist unticked. */
export const untick = (body) => (body ? body.replace(/^(\s*(?:[-*+]|\d+\.) )\[[xX]\]/gm, '$1[ ]') : body);

/**
 * `advance` moves a series on from a finished task; `tick` does that for any that finished some other way, and starts the agents
 * that are due. `startAgent(task, agent, userId)` queues the launch and answers it.
 */
export function createScheduler({ store, startAgent, agentOnline, retryMerges = async () => {}, now = () => Date.now(), sqlTime, externalKeyScope = (project) => `pm:project:${project.id}` }) {
  /** Whether the task another waits for has merged its pull request or been finished. Throws when it never will be. */
  async function finished(id) {
    const prior = await store.getTask(id);
    if (!prior) throw new HttpError(409, 'The task it was to start after is gone');
    if (prior.status === 'dropped') throw new HttpError(409, `${prior.title} was dropped, so this did not start`);
    return prior.state === 'done' || (await store.listThreads(prior.id)).some((thread) => thread.merged_at);
  }

  /** Makes the next task of a series once its task is finished or dropped. Answers the new task, or null. */
  async function advance(taskId) {
    const row = await store.getSchedule(taskId);
    if (!row) return null;
    const task = await store.getTask(taskId);
    if (!task || task.state !== 'done') return null;
    const project = task.project_id ? await store.getProject(task.project_id) : null;
    if (!row.repeat || !project) {
      await store.deleteSchedule(task.id);
      return null;
    }
    // One caller makes the next task, however many notice at once.
    if (!await store.claimSchedule(task.id)) return null;
    const today = dayOf(now(), row.zone);
    const due = nextDue(row.repeat, task.due_date || today, today);
    const parent = task.parent_id ? await store.getTask(task.parent_id) : null;
    const made = await createNativeTask(store, project, {
      title: task.title, body: untick(task.body), assignToMe: false, dueDate: due, parent: parent && parent.state !== 'done' ? parent : null
    }, { actor: task.author });
    const saved = await store.upsertTask({
      ...made, assignees: task.assignees, labels: task.labels, priority: task.priority,
      client_id: project.client_id, project_id: project.id, source: 'pm', scope: externalKeyScope(project), seen_at: sqlTime()
    }, { quiet: true });
    const repeat = row.repeat.from === 'done' ? { ...row.repeat, day: Number(due.slice(8, 10)) } : row.repeat;
    await store.updateTask(saved.id, {
      recurring: true, recurring_label: repeatLabel(repeat, due), show_on: showDay(row.show_days, due, today),
      estimate_minutes: task.estimate_minutes ?? null, ...overrides(row.agent)
    });
    await store.moveSchedule(task.id, saved.id, { repeat, ran_at: null, launch_id: null, run_error: null });
    return store.getTask(saved.id);
  }

  async function runDue(row, task) {
    if (!row.agent) return;
    if (row.launch_id && (await store.getLaunch(row.launch_id))?.status === 'expired') {
      // The Mac went to sleep before `pm agent` picked it up: it is asked for again when it is back.
      await store.saveSchedule(task.id, { ran_at: null, launch_id: null });
      return;
    }
    if (row.ran_at) return;
    // Nothing runs on its own for a finished project or client (its tasks are kept, hidden).
    const project = task.project_id ? await store.getProject(task.project_id) : null;
    if (project?.status === 'done' || (task.client_slug && (await store.getClient(task.client_slug))?.status === 'done')) return;
    if (row.agent.after) {
      try {
        if (!await finished(row.agent.after)) return;
      } catch (error) {
        if (row.run_error !== error.message) await store.saveSchedule(task.id, { run_error: error.message.slice(0, 500) });
        return;
      }
    } else {
      const day = task.due_date || task.planned_for;
      if (!day || !isDay(day) || now() < instantAt(day, toMinutes(row.agent.time), row.zone).getTime()) return;
    }
    const ran = new Date(now()).toISOString();
    // Started by hand already: once is enough.
    const runs = await store.listAgentRuns({ taskId: task.id });
    const background = await store.latestAgentRun(task.id);
    if (background || runs.some((run) => !['failed', 'expired'].includes(run.status))) {
      await store.saveSchedule(task.id, { ran_at: ran });
      return;
    }
    if (!await agentOnline(row.agent.type)) return;
    // Marked first, so a second server does not start it too.
    if (!await store.claimRun(task.id, ran)) return;
    try {
      const launch = await startAgent(task, row.agent, row.user_id);
      await store.saveSchedule(task.id, { launch_id: launch.id, run_error: null });
    } catch (error) {
      const message = error.status ? error.message : 'pm could not start the agent';
      if (!error.status) console.error(`scheduled agent for task ${task.id} failed`, error);
      await store.saveSchedule(task.id, { run_error: message.slice(0, 500) });
      await observeLaunchFailed(store, { launch: { id: null, task_id: task.id, project_id: task.project_id, action: row.agent.type, title: task.title, message }, task }).catch(() => {});
    }
  }

  async function tick() {
    await retryMerges().catch((error) => console.error('retrying merged tasks failed', error));
    for (const row of await store.listSchedules()) {
      try {
        const task = await store.getTask(row.task_id);
        if (!task) continue;
        if (task.state === 'done') await advance(task.id);
        else await runDue(row, task);
      } catch (error) {
        console.error(`schedule of task ${row.task_id} failed`, error);
      }
    }
  }

  return { advance, tick };
}
