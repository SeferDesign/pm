// The Tonight queue: agent work that runs overnight and is read in the morning. The rule that matters: a task from another source
// (GitHub, ClickUp, Linear, Jira, Bitbucket) is left alone there. Queuing and running it changes no status or due date, posts no
// comment, and pushes nothing, until you say so in the morning. Tasks made in pm work as usual, except that nothing is merged.

import { threadIdOf } from './db/store/shared.js';
import { addDays, dayOf, instantAt, toMinutes } from './planning/time.js';
import { observeLaunchFailed } from './notifications/observe.js';
import { HttpError } from './http-error.js';

export const overnightActions = ['coding', 'research', 'design'];
export const overnightTime = '22:00';
const morning = '06:00';
/** How many run at once, so one night does not use up the AI's limit. */
export const overnightParallel = () => Math.max(1, Number(process.env.OVERNIGHT_PARALLEL) || 2);

/** A task is held when it lives somewhere else: nothing is written there without you. */
export const held = (task) => task.source !== 'pm';

/** When a run queued now starts: tonight at `time`, or at once when it is already night. */
export function nextStart(now, zone, time = overnightTime) {
  const today = dayOf(now, zone);
  const minutes = toMinutes(time);
  if (now < instantAt(today, toMinutes(morning), zone).getTime() && minutes >= toMinutes(morning)) return new Date(now);
  const at = instantAt(today, minutes, zone);
  if (at.getTime() > now) return at;
  return now < instantAt(addDays(today, 1), toMinutes(morning), zone).getTime() ? new Date(now) : at;
}

// A thread's times are kept as UTC without saying so.
const utc = (value) => Date.parse(String(value).includes('T') ? value : `${String(value).replace(' ', 'T')}Z`);

/** The first morning after `at` (ms). */
function morningAfter(at, zone) {
  const day = dayOf(at, zone);
  const today = instantAt(day, toMinutes(morning), zone).getTime();
  return today > at ? today : instantAt(addDays(day, 1), toMinutes(morning), zone).getTime();
}

// A turn that ended with a command still running, or watching its pull request: the agent reads as working, maybe for good.
const lingers = (thread) => ['process', 'watch'].includes(thread.reason);

/** What a held follow-up must know of the task's threads as it starts: the pull requests there are, and the one it carries on. */
function pullRequests(threads) {
  const had = threads.flatMap((thread) => [thread.pr_url, ...(thread.pulls || []).map((pull) => pull.url)]).filter(Boolean);
  const carried = threads.find((thread) => thread.status !== 'settled');
  const pr = carried?.pr_url && !/^(merged|closed)$/i.test(carried.pr_state || '') ? carried.pr_url : null;
  return { had: [...new Set(had)], ...(pr && { pr }) };
}

/** What the agent ends an overnight coding run with, so it can be judged from pm without opening the thread or running anything. */
export const reviewGuide = [
  'This runs overnight and I review it in the morning without opening this thread or starting the app, so your final message must be enough on its own. End with it, as:',
  '`## Review`, then `Screens changed: yes` or `Screens changed: no`, then short lines under `Changed:`, `Decided on my own:`, `Checked:` and `Not checked:`.',
  'If anything a person sees changed, that final message must include screenshots as Markdown images with absolute file paths, each with a caption: every changed screen or state, as a `Before:` and `After:` pair where it existed before, and at phone width too where the layout differs. Use made-up or demo data. Take them without opening windows on my screen.',
  'If you cannot take one, say which and why under `Not checked:`. Put everything in that one last message: only its pictures are read.'
].join(' ');

/** What an agent on a held task is told, over anything else in its prompt. */
export const holdGuide = (sourceName) => `This overrides anything above or in the repository's instructions: commit your work on the branch but do not push it, do not open a pull request, and do not merge. Do not change ${sourceName} in any way (status, dates, comments, fields).`;

export const needsShots = (reason) => (reason === 'summary'
  ? `Before I can review this, send your final message again in this shape. ${reviewGuide}`
  : 'Your review says screens changed but has no screenshots. Send the whole `## Review` message again with them: Markdown images with absolute file paths and captions, `Before:` and `After:` where a screen existed before.');

/** The review packet in a reply: `{ text, screens }` (`screens` null when it does not say), or null when there is none. */
export function reviewFrom(reply) {
  const source = String(reply ?? '');
  const found = /^#{1,3}\s*Review\b.*$/im.exec(source);
  if (!found) return null;
  const text = source.slice(found.index + found[0].length).replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim().slice(0, 8000);
  const screens = /Screens changed:\**\s*\**(yes|no)\b/i.exec(text)?.[1]?.toLowerCase();
  return { text: text.replace(/^.*Screens changed:.*$/im, '').trim(), screens: screens ? screens === 'yes' : null };
}

/**
 * `start(task, run)` queues the work and answers its launch; `message(task, threadId, text)` sends a thread a message.
 * `agentOnline(action)` says whether anything can take it now.
 */
export function createOvernight({ store, start, message, agentOnline, now = () => Date.now() }) {
  const set = (run, fields) => store.updateOvernight(run.id, fields);
  const finished = () => new Date(now()).toISOString();

  async function fail(run, task, error) {
    await set(run, { status: 'failed', error: String(error).slice(0, 500), finished_at: finished() });
    await observeLaunchFailed(store, { launch: { id: null, task_id: task.id, project_id: task.project_id, action: run.action, title: task.title, message: String(error) }, task }).catch(() => {});
  }

  /** Starts a queued run. Claimed first, so a second server does not start it too. */
  async function begin(run, task) {
    if (!await store.claimOvernight(run.id, new Date(now()).toISOString())) return;
    try {
      if (run.action === 'coding') await set(run, { report: pullRequests(await store.listThreads(task.id)) });
      const launch = await start(task, run);
      await set(run, { launch_id: launch.id, error: null });
    } catch (error) {
      if (!error.status) console.error(`overnight run ${run.id} failed`, error);
      await fail(run, task, error.status ? error.message : 'pm could not start the agent');
    }
  }

  /** A run whose launch was lost: one the Mac slept through waits its turn again, one that failed says why. */
  async function check(run, task) {
    const launch = run.launch_id ? await store.getLaunch(run.launch_id) : null;
    if (launch?.status === 'expired') await set(run, { status: 'queued', launch_id: null, started_at: null });
    else if (launch?.status === 'failed') await fail(run, task, launch.message || 'The agent could not start');
  }

  const launching = async (run) => {
    const launch = run.launch_id ? await store.getLaunch(run.launch_id) : null;
    return Boolean(launch && ['queued', 'running'].includes(launch.status));
  };

  /** What a run's thread left to read, as its report so far. */
  function packet(run, thread, { reply = null, prUrl = null, link = null } = {}) {
    const review = reviewFrom(reply);
    return {
      ...run.report, ...(review && { text: review.text, screens: review.screens }), images: thread?.images || [],
      thread_id: thread?.thread_id ?? run.report?.thread_id, link: link || thread?.link || null,
      // Held work that went out anyway is said, not hidden.
      ...(run.held && prUrl && !run.report?.had?.includes(prUrl) && { pushed: prUrl })
    };
  }

  const ready = (run, kept, asks) => set(run, { status: 'ready', report: { ...kept, missing: !kept.text ? 'summary' : kept.screens !== false && !kept.images.length ? 'screenshots' : null, asks }, finished_at: finished() });

  /** By morning, a run whose turn ended is ready, whatever its agent left running. */
  async function wake(run, task) {
    if (run.action !== 'coding' || now() < morningAfter(utc(run.started_at), run.zone) || await launching(run)) return;
    const launch = run.launch_id ? await store.getLaunch(run.launch_id) : null;
    const id = launch?.options?.thread_id || (launch?.result_url && threadIdOf(launch.result_url));
    const thread = (await store.listThreads(task.id)).find((item) => item.thread_id === id);
    if (!thread || !lingers(thread) || !(utc(thread.status_since) > utc(run.started_at))) return;
    await ready(run, packet(run, thread, { prUrl: thread.pr_url }), false);
  }

  async function tick() {
    const runs = await store.listOvernight({ statuses: ['queued', 'running'] });
    for (const run of runs.filter((item) => item.status === 'running')) {
      const task = await store.getTask(run.task_id);
      if (!task) continue;
      await check(run, task);
      const current = await store.getOvernight(run.id);
      if (current.status === 'running') await wake(current, task);
    }
    let running = (await store.listOvernight({ statuses: ['running'] })).length;
    const due = (await store.listOvernight({ statuses: ['queued'] })).filter((run) => Date.parse(run.run_at) <= now())
      .sort((left, right) => left.run_at.localeCompare(right.run_at) || left.id - right.id);
    for (const run of due) {
      if (running >= overnightParallel()) break;
      const task = await store.getTask(run.task_id);
      if (!task || task.state === 'done') { await set(run, { status: 'closed' }); continue; }
      if (!await agentOnline(run.action)) continue;
      await begin(run, task);
      running += 1;
    }
  }

  /** The AI's research or design answered. A held task keeps it in pm; the route has posted it for the others. */
  async function answered(run, { ok, reply, error }) {
    await set(run, { status: ok ? 'ready' : 'failed', report: reply ? { text: reply } : null, error: ok ? null : String(error || 'The AI did not answer').slice(0, 500), finished_at: finished() });
  }

  /**
   * A thread's turn ended: the run is ready, unless its review is missing or shows no picture of a screen it changed, which is
   * asked for once. A turn that ended before the run started is an older one.
   */
  async function reported(task, report, reply) {
    const run = (await store.listOvernight({ taskId: task.id, statuses: ['running'] })).find((item) => item.action === 'coding');
    const waiting = lingers(report);
    if (!run || (!waiting && !['idle', 'needs_you', 'settled'].includes(report.status))) return;
    if (!report.status_since || utc(report.status_since) <= utc(run.started_at)) return;
    if (await launching(run)) return;
    const thread = (await store.listThreads(task.id)).find((item) => item.thread_id === report.thread_id);
    const kept = { ...packet(run, thread, { reply, prUrl: report.pr_url, link: report.link }), thread_id: report.thread_id };
    // Still waiting on something of its own: what it said is kept, and `tick` calls it ready in the morning.
    if (waiting) {
      await set(run, { report: kept });
      return;
    }
    const asks = Boolean(report.question) || report.status === 'needs_you';
    const missing = !kept.text ? 'summary' : kept.screens !== false && !kept.images.length ? 'screenshots' : null;
    if (missing && !asks && !run.asked && report.status !== 'settled') {
      await set(run, { asked: true, report: kept, started_at: report.status_since });
      try {
        const sent = await message(task, report.thread_id, needsShots(missing));
        await set(run, { launch_id: sent.id });
        return;
      } catch (error) {
        console.error(`overnight run ${run.id} could not ask for its review`, error);
      }
    }
    await ready(run, kept, asks);
  }

  return { tick, begin, answered, reported };
}

/** Queues a run. One waiting or running per task: queuing again replaces a waiting one. */
export async function queueOvernight(store, task, { action, note, zone, time, userId = null, repo = null }, now = Date.now()) {
  if (task.state === 'done') throw new HttpError(409, 'A finished task cannot be queued');
  const open = await store.listOvernight({ taskId: task.id, statuses: ['queued', 'running'] });
  if (open.some((run) => run.status === 'running')) throw new HttpError(409, 'An overnight run is already working on this task');
  for (const run of open) await store.updateOvernight(run.id, { status: 'closed' });
  return store.createOvernight({
    task_id: task.id, user_id: userId, action, note: note || null, repo, zone, held: held(task),
    run_at: nextStart(now, zone, time).toISOString()
  });
}
