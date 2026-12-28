// The planning API: settings, the calendars that count, and plans (propose, edit, ask Claude to change, book, unbook).
import { Router } from 'express';
import { addDays, dayOf, formatLocal, isDay, localeOf, mondayOf, parseLocal } from './time.js';
import { describeRules } from './rule-list.js';
import { carryOver, dayWrapup } from './wrapup.js';
import { weekKickoff } from './kickoff.js';
import { calendarsFor, loadPlanning, planningZone, savePlanning } from './settings.js';
import { capacityReport, capacityTasks, relieve } from './capacity.js';
import { fail } from '../http-error.js';
import { birthdayContact, addProjectToPlan, addTaskToPlan, applyProposal, settleDrafting, createPlan, describePlan, editBlocks, ignoreEvents, rerunPlan, lockPlan, syncCalendars, unlockPlan, clearEventCache, calendarEvents, daysOff } from './service.js';
import { revisePlan } from './revise.js';
import { completedTasks, pastAttendees, upcomingMeetings } from './meetings.js';


export function planningRoutes({ store, credentialsNow, fetch, google, agentStatus }) {
  const router = Router();
  // Everything is planned with the settings of the person it is for: whoever is signed in, or for a plan that already has an owner, its owner.
  const userOf = (req) => req.authUserId ?? null;
  const deps = async (req, plan = null) => ({ locale: localeOf(req?.headers['accept-language']), userId: plan?.user_id ?? userOf(req), store, credentials: await credentialsNow(), fetch, google, agentOnline: async () => (await agentStatus()).ai_online });
  const findPlan = async (id) => (await store.getPlan(id)) || fail(404, 'Plan not found');
  const present = (settings, req) => ({ ...settings, zone: planningZone(settings), personal: Boolean(userOf(req)), rules: describeRules(settings, localeOf(req.headers['accept-language'])) });

  const settle = (plan) => settleDrafting(store, plan);

  router.get('/planning/settings', async (req, res) => {
    res.json(present(await loadPlanning(store, userOf(req)), req));
  });

  router.patch('/planning/settings', async (req, res) => {
    const settings = await savePlanning(store, userOf(req), req.body || {});
    clearEventCache();
    res.json(present(settings, req));
  });

  router.get('/calendars', async (req, res) => {
    const settings = await loadPlanning(store, userOf(req));
    const calendars = (await calendarsFor(store, settings, userOf(req))).map((calendar) => ({
      ...calendar, is_target: Boolean(settings.target_calendar && settings.target_calendar.account_id === calendar.account_id && settings.target_calendar.calendar_id === calendar.google_id)
    }));
    res.json({ calendars, target: settings.target_calendar });
  });

  router.post('/calendars/sync', async (req, res) => {
    const synced = await syncCalendars(await deps(req));
    res.json({ ...synced, calendars: await calendarsFor(store, await loadPlanning(store, userOf(req)), userOf(req)) });
  });

  router.patch('/calendars/:id', async (req, res) => {
    if (req.body?.include_busy === undefined) fail(400, 'include_busy is required');
    const id = Number(req.params.id);
    const userId = userOf(req);
    // A signed-in person chooses for themselves; with no person behind the credential it is the shared choice.
    if (userId) {
      if (!(await store.listCalendars()).some((item) => item.id === id)) fail(404, 'Calendar not found');
      const settings = await loadPlanning(store, userId);
      await savePlanning(store, userId, { calendar_use: { ...settings.calendar_use, [id]: Boolean(req.body.include_busy) } });
    } else if (!(await store.updateCalendar(id, { include_busy: Boolean(req.body.include_busy) }))) fail(404, 'Calendar not found');
    clearEventCache();
    res.json((await calendarsFor(store, await loadPlanning(store, userId), userId)).find((item) => item.id === id));
  });

  // The events on the calendars that count, for the days `from` to `to` (YYYY-MM-DD, at most 200 of them): what Upcoming shows beside tasks.
  const dayRange = (req) => {
    const { from, to } = req.query;
    if (!isDay(from) || !isDay(to) || to < from) fail(400, 'from and to must be days (YYYY-MM-DD), to not before from');
    if (addDays(from, 199) < to) fail(400, 'Ask for at most 200 days at a time');
    return { from, to };
  };
  // The days not worked between `from` and `to` (holidays and all-day out of office): { days: { "2026-12-25": "Christmas Day" } }.
  router.get('/calendar/days-off', async (req, res) => {
    res.json({ days: await daysOff(await deps(req), dayRange(req)) });
  });

  // Who a client's meetings have been with, to suggest as attendees.
  router.get('/calendar/attendees', async (req, res) => {
    const client = await store.getClient(String(req.query.client || '')) || fail(404, 'Client not found');
    res.json({ attendees: await pastAttendees(await deps(req), client) });
  });

  // The last few instructions you gave a plan, to use again.
  router.get('/plans/notes', async (req, res) => {
    res.json({ notes: await store.recentPlanNotes(userOf(req)) });
  });

  router.get('/calendar/events', async (req, res) => {
    res.json(await calendarEvents(await deps(req), dayRange(req)));
  });

  // The phone number to message for a birthday: `account` (the event's), `contact` (its `birthday_contact`) and `name` (whose it is).
  router.get('/calendar/birthday-contact', async (req, res) => {
    const text = (value) => (typeof value === 'string' ? value.trim().slice(0, 200) : '');
    const { account, contact, name } = { account: text(req.query.account), contact: text(req.query.contact), name: text(req.query.name) };
    if (!account || (!contact && !name)) fail(400, 'Say which account and whose birthday (account, and contact or name)');
    res.json(await birthdayContact(await deps(req), { account, contact, name }));
  });

  // The tasks finished on each day from `from` to `to` (the same range rules), by the day in your planning time zone: the past days of the Upcoming calendar.
  router.get('/calendar/completed', async (req, res) => {
    res.json(await completedTasks(await deps(req), dayRange(req)));
  });

  // The meetings with a video call on now or soon, which the Mac app suggests recording (`ahead` and `behind` are minutes).
  router.get('/calendar/meetings', async (req, res) => {
    const within = (value, fallback, max) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.min(Number(value), max) : fallback);
    res.json(await upcomingMeetings(await deps(req), { ahead: within(req.query.ahead, 180, 1440), behind: within(req.query.behind, 15, 120) }));
  });

  // Is a day or week booked with more than the working day holds? `from` and `to` (days; today and the 4 weeks after by default, at most
  // 90 days) say how far to look. Each day and week says what it holds and what is planned in it; `warnings` are the ones over, with
  // the lowest-ranked work that would move to the next day with room.
  router.get('/capacity', async (req, res) => {
    const settings = await loadPlanning(store, userOf(req));
    const today = dayOf(Date.now(), planningZone(settings));
    const from = req.query.from === undefined ? today : isDay(req.query.from) ? req.query.from : fail(400, 'from must be a day (YYYY-MM-DD)');
    const to = req.query.to === undefined ? addDays(from < today ? today : from, 27) : isDay(req.query.to) ? req.query.to : fail(400, 'to must be a day (YYYY-MM-DD)');
    if (to < from) fail(400, 'to must not be before from');
    if (addDays(from, 89) < to) fail(400, 'Ask for at most 90 days at a time');
    const off = await daysOff(await deps(req), { from: from < today ? today : from, to: addDays(to, 28) });
    res.json(capacityReport({ tasks: await capacityTasks(store), settings, today, from, to, off }));
  });

  // Pushes the lowest-ranked work off an overbooked day ({ day }) or week ({ week: any day in it }) to the next day with room. It changes
  // the day pm keeps for each task, never anything at a source.
  router.post('/capacity/relieve', async (req, res) => {
    const body = req.body || {};
    const scope = body.week !== undefined ? 'week' : 'day';
    const day = scope === 'week' ? body.week : body.day;
    if (!isDay(day)) fail(400, 'Say which day (day: 2026-12-10) or week (week: a day in it) to relieve');
    const settings = await loadPlanning(store, userOf(req));
    const today = dayOf(Date.now(), planningZone(settings));
    if ((scope === 'week' ? addDays(mondayOf(day), 6) : day) < today) fail(409, 'That day is over, so nothing is planned on it');
    const off = await daysOff(await deps(req), { from: today, to: addDays(day, 35) });
    res.json(await relieve({ store, settings, today, scope, day, off }));
  });

  // Wrapping up a day (today unless `day`): what got done, what is still open from its plan or due dates, and the next working day to carry it to.
  router.get('/wrapup', async (req, res) => {
    if (req.query.day !== undefined && !isDay(req.query.day)) fail(400, 'day must look like 2026-12-09');
    res.json(await dayWrapup(await deps(req), { day: req.query.day || null }));
  });

  // Plans the tasks for the next working day (or `to`): only the day pm keeps for them, nothing at their source or on your calendar.
  router.post('/wrapup/carry', async (req, res) => {
    const ids = req.body?.task_ids;
    if (!Array.isArray(ids) || !ids.length || !ids.every((id) => Number.isInteger(id))) fail(400, 'task_ids is required: a list of task ids');
    if (req.body.to !== undefined && req.body.to !== null && !isDay(req.body.to)) fail(400, 'to must look like 2026-12-09');
    res.json(await carryOver(await deps(req), { taskIds: ids, to: req.body.to || null }));
  });

  // Start of Week: what the week holds, what is behind and what needs a decision, before it is planned (`week`: any day in it; this week, or
  // next on a weekend, when not given). It only reads; the week is planned with POST /plans (kind week).
  router.get('/workflows/start-of-week', async (req, res) => {
    if (req.query.week !== undefined && !isDay(req.query.week)) fail(400, 'week must be a day like 2026-12-14');
    res.json(await weekKickoff(await deps(req), { week: req.query.week || null }));
  });

  router.get('/plans', async (req, res) => {
    const date = isDay(req.query.date) ? req.query.date : null;
    const userId = userOf(req);
    const plans = await store.listPlans({ from: date, to: date, kind: ['day', 'week'].includes(req.query.kind) ? req.query.kind : undefined, userId });
    const zone = planningZone(await loadPlanning(store, userId));
    res.json(await Promise.all(plans.map(async (plan) => {
      const settled = await settle(plan);
      const live = settled.blocks.filter((block) => !block.removed);
      // When each task is planned for ("2026-12-10T09:30", the earliest block that holds it): enough for a day's list to show the time
      // without reading the whole plan (which reads the calendars and ranks every open task).
      const taskTimes = {};
      for (const block of live) {
        const start = formatLocal(block.start, zone);
        for (const id of new Set([block.task_id, ...(block.tasks || []).map((task) => task.id)].filter(Boolean))) if (!taskTimes[id] || start < taskTimes[id]) taskTimes[id] = start;
      }
      return { id: settled.id, kind: settled.kind, start_date: settled.start_date, end_date: settled.end_date, by: settled.plan_by || 'task', origin: settled.origin || null, status: settled.status, source: settled.source, summary: settled.summary, blocks: live.length, task_times: taskTimes };
    })));
  });

  router.post('/plans', async (req, res) => {
    const body = req.body || {};
    const kind = ['day', 'week'].includes(body.kind) ? body.kind : fail(400, 'kind must be day or week');
    const userId = userOf(req);
    const settings = await loadPlanning(store, userId);
    const today = dayOf(Date.now(), planningZone(settings));
    const date = body.date === undefined ? today : isDay(body.date) ? body.date : fail(400, 'date must look like 2026-12-09');
    // A new plan for the same days replaces any that is still only a proposal.
    // (Only your own: someone else's proposal for the same days is theirs.)
    for (const status of ['proposed', 'drafting']) {
      for (const old of await store.listPlans({ from: date, to: date, kind, status, userId })) if (!old.user_id || old.user_id === userId) await store.deletePlan(old.id);
    }
    const by = body.by === undefined || body.by === null ? undefined : ['project', 'task'].includes(body.by) ? body.by : fail(400, 'by must be project or task');
    const plan = await createPlan(await deps(req), { kind, by, date: kind === 'week' ? mondayOf(date) : date, instruction: typeof body.instruction === 'string' ? body.instruction.slice(0, 2000) : null, claude: body.claude !== false, device: body.engine === 'device' });
    res.status(201).json(await describePlan(await deps(req, plan), plan));
  });

  router.get('/plans/:id', async (req, res) => {
    const plan = await settle(await findPlan(req.params.id));
    res.json(await describePlan(await deps(req, plan), plan));
  });

  router.patch('/plans/:id', async (req, res) => {
    const plan = await findPlan(req.params.id);
    if (plan.status === 'drafting') fail(409, 'The AI is still working on this plan');
    if (!Array.isArray(req.body?.blocks)) fail(400, 'blocks is required');
    // Times come as local text ("2026-12-10T09:00", what the screen shows) or as full instants.
    const zone = planningZone(await loadPlanning(store, plan.user_id ?? userOf(req)));
    const instant = (local, full) => (full ? Date.parse(full) : local ? parseLocal(local, zone)?.getTime() : NaN);
    const blocks = req.body.blocks.map((block) => ({ id: block.id, task_id: block.task_id, start: instant(block.start_local, block.start), end: instant(block.end_local, block.end), reason: block.reason, pinned: block.pinned }));
    res.json(await describePlan(await deps(req, plan), await editBlocks(await deps(req, plan), plan, blocks)));
  });

  router.post('/plans/:id/tasks', async (req, res) => {
    const plan = await findPlan(req.params.id);
    if (plan.status === 'drafting') fail(409, 'The AI is still working on this plan');
    const minutes = Number(req.body?.minutes) || null;
    // A project the plan has no block for yet (ranked or not), or one task.
    const project = Number.isInteger(req.body?.project_id) ? { projectId: req.body.project_id } : Number.isInteger(req.body?.client_id) ? { clientId: req.body.client_id } : null;
    res.json(await describePlan(await deps(req, plan), project
      ? await addProjectToPlan(await deps(req, plan), plan, project, { minutes })
      : await addTaskToPlan(await deps(req, plan), plan, Number(req.body?.task_id), { minutes })));
  });

  // Which calendar events the plan ignores (the full list, by `key`). Their time is free; `rerun` plans again with them.
  router.put('/plans/:id/ignored', async (req, res) => {
    const plan = await findPlan(req.params.id);
    if (plan.status === 'drafting') fail(409, 'The AI is still working on this plan');
    if (!Array.isArray(req.body?.ignored)) fail(400, 'ignored is required: a list of event keys');
    res.json(await describePlan(await deps(req, plan), await ignoreEvents(await deps(req, plan), plan, req.body.ignored)));
  });

  // Plan again from scratch: same request and settings, counting what you ignored.
  router.post('/plans/:id/rerun', async (req, res) => {
    const plan = await findPlan(req.params.id);
    if (plan.status === 'drafting') fail(409, 'The AI is still working on this plan');
    res.json(await describePlan(await deps(req, plan), await rerunPlan(await deps(req, plan), plan, { claude: req.body?.claude !== false, device: req.body?.engine === 'device' })));
  });

  router.post('/plans/:id/revise', async (req, res) => {
    const plan = await findPlan(req.params.id);
    const instruction = typeof req.body?.instruction === 'string' ? req.body.instruction.trim().slice(0, 2000) : '';
    if (!instruction) fail(400, 'Say what to change');
    res.json(await describePlan(await deps(req, plan), await revisePlan(await deps(req, plan), plan, instruction, { device: req.body?.engine === 'device' && req.body?.changes === true })));
  });

  router.post('/plans/:id/lock', async (req, res) => {
    const plan = await findPlan(req.params.id);
    if (plan.status === 'drafting') fail(409, 'The AI is still working on this plan');
    res.json(await describePlan(await deps(req, plan), await lockPlan(await deps(req, plan), plan, { origin: req.headers.origin })));
  });

  router.post('/plans/:id/unlock', async (req, res) => {
    const plan = await findPlan(req.params.id);
    res.json(await describePlan(await deps(req, plan), await unlockPlan(await deps(req, plan), plan)));
  });

  router.delete('/plans/:id', async (req, res) => {
    const plan = await findPlan(req.params.id);
    if (plan.blocks.some((block) => block.event)) await unlockPlan(await deps(req, plan), plan);
    await store.deletePlan(plan.id);
    res.status(204).end();
  });

  // `pm agent` brings back what Claude said (or why it could not); so does an Apple app that asked with `engine: 'device'`.
  router.post('/plans/:id/proposal', async (req, res) => {
    const plan = await findPlan(req.params.id);
    if (plan.status !== 'drafting') return res.json(await describePlan(await deps(req, plan), plan));
    return res.json(await describePlan(await deps(req, plan), await applyProposal(await deps(req, plan), plan, { output: req.body?.output, error: req.body?.error })));
  });

  return router;
}
