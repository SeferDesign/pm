// A day's timeline: when agents worked on what, what starts later, and who is due to hear from you. Your own time (events and the plan)
// is the apps' to draw, as they already read it. Times are local to your planning time zone ("2026-12-14T09:30"), as events are.

import { addDays, dayOf, formatLocal, instantAt } from './planning/time.js';
import { loadPlanning, planningZone } from './planning/settings.js';

const kinds = { coding: 'Code', research: 'Research', design: 'Design' };

/** The timeline of `day` (today when not given) for the person in `deps`. */
export async function dayTimeline(deps, { day = null, now = Date.now() } = {}) {
  const { store } = deps;
  const zone = planningZone(await loadPlanning(store, deps.userId));
  const today = dayOf(now, zone);
  const date = day || today;
  const from = instantAt(date, 0, zone).toISOString();
  const to = instantAt(addDays(date, 1), 0, zone).toISOString();
  const local = (iso) => formatLocal(new Date(iso), zone).slice(0, 16);
  const [spans, runs, overnight, waiting, schedules] = await Promise.all([
    store.listSpans({ from, to }), store.listAiRuns({ from, to }), store.listOvernight({ statuses: ['queued', 'running', 'ready', 'failed'] }),
    store.listTasks({ hold: 'waiting', limit: 500 }), date >= today ? store.listSchedules() : []
  ]);
  const tasks = new Map();
  const task = async (id) => {
    if (!tasks.has(id)) tasks.set(id, await store.getTask(id));
    return tasks.get(id);
  };
  const about = (found) => ({ task_id: found.id, title: found.title, context: found.project_name || found.client_name || null, color: found.client_color || null });
  const ai = [];
  // A bar is cut to the day it is shown on; one still going has no end.
  const bar = (found, key, kind, state, start, end, night) => ai.push({
    ...about(found), key, kind, label: kinds[kind], state, overnight: night,
    start: local(start < from ? from : start), end: end ? (end >= to ? `${addDays(date, 1)}T00:00` : local(end)) : null
  });
  const nights = (id, at) => overnight.some((run) => run.task_id === id && run.started_at && run.started_at <= at);
  // The last span of a thread that now wants you says so.
  const last = new Map(spans.map((span) => [`${span.task_id}:${span.thread_id}`, span.id]));
  for (const span of spans) {
    const found = await task(span.task_id);
    if (!found) continue;
    let state = span.ended_at ? 'ran' : 'running';
    if (span.ended_at && last.get(`${span.task_id}:${span.thread_id}`) === span.id && found.state !== 'done') {
      const thread = (await store.listThreads(found.id)).find((item) => item.thread_id === span.thread_id);
      if (thread && ['needs_you', 'idle'].includes(thread.status)) state = 'waiting';
    }
    bar(found, `span-${span.id}`, 'coding', state, span.started_at, span.ended_at, nights(found.id, span.started_at));
  }
  for (const run of runs) {
    const found = await task(run.task_id);
    if (!found) continue;
    const state = !run.finished_at ? 'running' : run.status === 'done' ? 'ran' : 'failed';
    bar(found, `run-${run.id}`, run.action, state, run.claimed_at, run.finished_at, nights(found.id, run.claimed_at));
  }
  // Agents set to start on this day, not started yet: only a start.
  for (const schedule of schedules) {
    const agent = schedule.agent;
    if (!agent?.time || agent.after || schedule.ran_at) continue;
    const found = await task(schedule.task_id);
    if (!found || found.state === 'done' || (found.planned_for || found.due_date) !== date) continue;
    const start = `${date}T${agent.time}`;
    if (date === today && start <= local(new Date(now).toISOString())) continue;
    ai.push({ ...about(found), key: `schedule-${found.id}`, kind: agent.type, label: kinds[agent.type], state: 'scheduled', overnight: false, start, end: null });
  }
  const night = async (run) => {
    const found = await task(run.task_id);
    return found ? { ...about(found), id: run.id, action: run.action, status: run.status } : null;
  };
  return {
    day: date,
    today,
    now: date === today ? local(new Date(now).toISOString()) : null,
    ai: ai.sort((left, right) => left.start.localeCompare(right.start) || left.key.localeCompare(right.key)),
    // Follow-ups due by this day (on today, the late ones too).
    others: waiting.filter((item) => item.follow_up_on && item.state !== 'done' && (item.follow_up_on === date || (date === today && item.follow_up_on < date)))
      .map((item) => ({ ...about(item), who: item.hold_note || null, late: item.follow_up_on < date })),
    // The Tonight queue and what came of it belong to today alone.
    tonight: date === today ? (await Promise.all(overnight.filter((run) => run.status === 'queued').map(night))).filter(Boolean) : [],
    results: date === today ? (await Promise.all(overnight.filter((run) => run.status === 'ready' || run.status === 'failed').map(night))).filter(Boolean) : []
  };
}
