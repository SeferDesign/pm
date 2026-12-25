// Planning ahead on a schedule. On the days and at the time a person chose (Planning settings → Plan ahead) pm plans the next working
// day, and on one day of the week next week, as a proposal to review: nothing reaches the calendar until it is booked. A plan the person
// made themselves is never touched: the days it covers are skipped. A day or week pm planned before is brought up to date instead of
// replaced (service.js `adjustPlan`), and what changed is noted on the plan and in the notification. The person is told when it is ready (a push, an email, or both: whatever they chose in Settings → Notifications).
import { clockLabel, dayOf, minutesOf, mondayOf, toMinutes, weekdayOf, addDays } from './time.js';
import { loadPlanning, planningZone } from './settings.js';
import { adjustPlan, createPlan, daysOff, planDays, settleDrafting } from './service.js';
import { describeAdjustments } from './adjustments.js';

// A run is still made this long after its time (the server was down, or was starting up), and not after that.
export const lateWindowMinutes = 360;

const weekdayLabel = (day) => new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
const dateLabel = (day) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));

/** The next day after `today` that is one of the working days, or null when there are none. */
export function nextWorkingDay(today, workdays, off = {}) {
  for (let ahead = 1; ahead <= 14; ahead += 1) {
    const day = addDays(today, ahead);
    if (workdays.includes(weekdayOf(day)) && !off[day]) return day;
  }
  return null;
}

/**
 * The automatic plans a person's settings call for at `now` (ms): `{ kind, run_day, date }` for each, `date` being the day, or the
 * Monday of the week, to plan. A run is due from its time until six hours after it. "Next week" is the week that starts on the next
 * Monday, whichever day it runs on.
 */
export function dueRuns(settings, now) {
  const zone = planningZone(settings);
  const today = dayOf(now, zone);
  const minutes = minutesOf(now, zone);
  const weekday = weekdayOf(today);
  const due = (time) => {
    const start = toMinutes(time);
    return start !== null && minutes >= start && minutes <= start + lateWindowMinutes;
  };
  const runs = [];
  if (settings.auto_day && settings.auto_day_days.includes(weekday) && due(settings.auto_day_time)) {
    const date = nextWorkingDay(today, settings.workdays);
    if (date) runs.push({ kind: 'day', run_day: today, date });
  }
  if (settings.auto_week && settings.auto_week_day === weekday && due(settings.auto_week_time)) runs.push({ kind: 'week', run_day: today, date: addDays(mondayOf(today), 7) });
  return runs;
}

const planPath = (plan) => `/plan?kind=${plan.kind}&date=${plan.start_date}`;
const subject = (plan) => (plan.kind === 'week' ? `the week of ${dateLabel(plan.start_date)}` : weekdayLabel(plan.start_date));

/** The notification for a plan made ahead that is ready (a new one) or was adjusted (`changes`). */
export function readyNotification(plan, userId, { changes = null } = {}) {
  const at = (ms) => `${changes?.week ? `${weekdayLabel(dayOf(ms, changes.zone)).split(',')[0]} ` : ''}${clockLabel(minutesOf(ms, changes?.zone ?? 'UTC'))}`;
  if (changes) {
    return {
      kind: 'plan', key: `plan:${plan.id}:adjusted:${plan.revision}`, user_id: userId, url: planPath(plan), data: { plan_id: plan.id, kind: plan.kind, start_date: plan.start_date },
      title: `Plan for ${subject(plan)} adjusted`,
      body: [...describeAdjustments(changes, at).map((line) => `- ${line}`), '', plan.status === 'proposed' ? 'Review it, and book it again to update your calendar.' : 'It is still booked.'].join('\n')
    };
  }
  return {
    kind: 'plan', key: `plan:${plan.id}:ready`, user_id: userId, url: planPath(plan), data: { plan_id: plan.id, kind: plan.kind, start_date: plan.start_date },
    title: `Plan for ${subject(plan)} is ready`,
    body: [plan.summary, plan.note, 'Review it, then approve it to book it on your calendar.'].filter(Boolean).join('\n')
  };
}

/** A run that could not be made, said once. */
const failedNotification = (run, userId, message) => ({
  kind: 'plan', key: `plan:failed:${userId}:${run.kind}:${run.run_day}`, user_id: userId, url: `/plan?kind=${run.kind}&date=${run.date}`,
  title: `Could not plan ${run.kind === 'week' ? `the week of ${dateLabel(run.date)}` : weekdayLabel(run.date)}`, body: `${String(message).slice(0, 300)}\nYou can plan it yourself from Plan.`
});

/**
 * Makes the automatic plans. `buildDeps(userId)` gives what planning needs for a person (the calendars' credentials, the store, whether the
 * agent is running). `tick` looks at everyone once: it is what the server runs every minute.
 */
export function createAutoPlanner({ store, buildDeps, log = console }) {
  let lastPrune = 0;
  /** The plan already made for the days of a run, if any (the newest that was not discarded). */
  async function existingPlan(run, userId) {
    const from = run.date;
    const to = run.kind === 'week' ? addDays(run.date, 6) : run.date;
    const found = await store.listPlans({ from, to, kind: run.kind, userId });
    return found.find((plan) => plan.status !== 'discarded' && plan.start_date >= from && plan.end_date <= to) || null;
  }

  /**
   * What the person planned themselves (a day or week plan pm did not make on a schedule) among the days of a run: the `days` it covers,
   * which the run leaves alone, and the `tasks` it has on them, which are not planned a second time. `all` when no day is left to plan.
   */
  async function ownPlans(run, userId, settings, now) {
    const zone = planningZone(settings);
    const wanted = planDays(run.kind, run.date, settings, dayOf(now, zone));
    if (!wanted.length) return { days: [], tasks: [], all: false };
    const found = await store.listPlans({ from: wanted[0], to: wanted.at(-1), userId });
    const own = found.filter((plan) => plan.origin !== 'auto' && plan.status !== 'discarded');
    const days = wanted.filter((day) => own.some((plan) => plan.start_date <= day && plan.end_date >= day));
    const blocks = own.flatMap((plan) => plan.blocks).filter((block) => !block.removed && days.includes(dayOf(block.start, zone)));
    const tasks = [...new Set(blocks.flatMap((block) => [block.task_id, ...(block.tasks || []).map((task) => task.id)]))];
    return { days, tasks, all: days.length === wanted.length };
  }

  async function perform(userId, run, settings, now) {
    const { all, ...own } = await ownPlans(run, userId, settings, now);
    if (all) return { outcome: 'skipped' };
    const deps = await buildDeps(userId);
    // The automatic plan for a day skips a holiday: the next day worked is planned instead.
    if (run.kind === 'day') {
      const off = await daysOff(deps, { from: run.date, to: addDays(run.date, 14) });
      if (off[run.date]) run = { ...run, date: nextWorkingDay(run.date, settings.workdays, off) ?? run.date };
    }
    const existing = await existingPlan(run, userId);
    if (existing) {
      const settled = await settleDrafting(store, existing);
      // Still waiting for the AI: whoever asked for it gets that plan, and this run leaves it be.
      if (settled.status === 'drafting') return { outcome: 'busy', plan: settled };
      const { plan, changes } = await adjustPlan(deps, settled, { now, own });
      if (!changes) return { outcome: 'unchanged', plan };
      await store.recordNotification(readyNotification(plan, userId, { changes }));
      return { outcome: 'adjusted', plan };
    }
    const plan = await createPlan(deps, { kind: run.kind, date: run.date, claude: true, origin: 'auto', own, now });
    // Told when it is ready: now, or once the AI has answered.
    if (plan.status === 'drafting') return { outcome: 'drafting', plan, pending: true };
    await store.recordNotification(readyNotification(plan, userId));
    return { outcome: 'created', plan };
  }

  async function runFor(userId, now) {
    const settings = await loadPlanning(store, userId);
    if (!settings.auto_day && !settings.auto_week) return 0;
    let made = 0;
    for (const run of dueRuns(settings, now)) {
      if (!await store.claimAutoPlan(userId, run.kind, run.run_day)) continue;
      try {
        const result = await perform(userId, run, settings, now);
        await store.finishAutoPlan(userId, run.kind, run.run_day, { plan_id: result.plan?.id ?? null, outcome: result.outcome, pending: Boolean(result.pending) });
        made += 1;
      } catch (error) {
        // Nothing to plan (the week has no working days left) is not worth a message; anything else is.
        const quiet = error.status === 409;
        if (!quiet) log.error(`auto plan for user ${userId}:`, error);
        await store.finishAutoPlan(userId, run.kind, run.run_day, { outcome: quiet ? 'skipped' : 'failed' });
        if (!quiet) await store.recordNotification(failedNotification(run, userId, error.message));
      }
    }
    return made;
  }

  /** Plans the AI was drafting: when one settles (it answered, or gave up), the person is told. */
  async function finishPending() {
    let told = 0;
    for (const run of await store.listPendingAutoPlans()) {
      const plan = run.plan_id ? await store.getPlan(run.plan_id) : null;
      const settled = plan ? await settleDrafting(store, plan) : null;
      if (settled?.status === 'drafting') continue;
      if (settled && await store.recordNotification(readyNotification(settled, run.user_id))) told += 1;
      await store.finishAutoPlan(run.user_id, run.kind, run.run_day, { plan_id: run.plan_id, outcome: settled ? 'created' : 'skipped', pending: false });
    }
    return told;
  }

  return {
    /** One look at everyone: makes what is due, then tells about plans the AI has finished. Returns how many plans were made or finished. */
    async tick({ now = Date.now() } = {}) {
      let count = 0;
      for (const user of await store.listUsers()) {
        try {
          count += await runFor(user.id, now);
        } catch (error) {
          log.error(`auto plan for user ${user.id}:`, error);
        }
      }
      try {
        count += await finishPending();
      } catch (error) {
        log.error('auto plan: finishing pending plans:', error);
      }
      if (Date.now() - lastPrune > 3_600_000) {
        lastPrune = Date.now();
        await store.pruneAutoPlans?.().catch(() => {});
      }
      return count;
    }
  };
}
