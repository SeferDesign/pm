// The planning API: settings, the calendars that count, and plans (propose, edit, ask Claude to change, book, unbook).
import { Router } from 'express';
import { dayOf, isDay, localeOf, mondayOf, parseLocal } from './time.js';
import { describeRules } from './rule-list.js';
import { loadPlanning, planningZone, savePlanning } from './settings.js';
import { addTaskToPlan, applyProposal, createPlan, describePlan, editBlocks, ignoreEvents, rerunPlan, lockPlan, revisePlan, syncCalendars, unlockPlan, clearEventCache } from './service.js';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
// A plan waiting for Claude for longer than this gives up and keeps the rule-based one.
const draftingTimeoutMs = 3 * 60_000;

export function planningRoutes({ store, credentialsNow, fetch, google, agentStatus }) {
  const router = Router();
  const deps = async (req) => ({ locale: localeOf(req?.headers['accept-language']), store, credentials: await credentialsNow(), fetch, google, agentOnline: async () => (await agentStatus()).online });
  const findPlan = async (id) => (await store.getPlan(id)) || fail(404, 'Plan not found');

  /** A plan that has waited too long for Claude is settled as the rule-based plan, so the screen never waits forever. */
  async function settle(plan) {
    if (plan.status === 'drafting' && Date.now() - Date.parse(`${plan.updated_at || plan.created_at || new Date().toISOString()}`.replace(' ', 'T').replace(/Z?$/, 'Z')) > draftingTimeoutMs) {
      return store.updatePlan(plan.id, { status: 'proposed', request: null, note: 'The AI did not answer in time, so this is the rule-based plan.' });
    }
    return plan;
  }

  router.get('/planning/settings', async (req, res) => {
    const settings = await loadPlanning(store);
    res.json({ ...settings, zone: planningZone(settings), rules: describeRules(settings, localeOf(req.headers['accept-language'])) });
  });

  router.patch('/planning/settings', async (req, res) => {
    const settings = await savePlanning(store, req.body || {});
    clearEventCache();
    res.json({ ...settings, zone: planningZone(settings), rules: describeRules(settings, localeOf(req.headers['accept-language'])) });
  });

  router.get('/calendars', async (req, res) => {
    const settings = await loadPlanning(store);
    const calendars = (await store.listCalendars()).map((calendar) => ({
      ...calendar, is_target: Boolean(settings.target_calendar && settings.target_calendar.account_id === calendar.account_id && settings.target_calendar.calendar_id === calendar.google_id)
    }));
    res.json({ calendars, target: settings.target_calendar });
  });

  router.post('/calendars/sync', async (req, res) => res.json(await syncCalendars(await deps(req))));

  router.patch('/calendars/:id', async (req, res) => {
    if (req.body?.include_busy === undefined) fail(400, 'include_busy is required');
    const calendar = await store.updateCalendar(Number(req.params.id), { include_busy: Boolean(req.body.include_busy) });
    if (!calendar) fail(404, 'Calendar not found');
    clearEventCache();
    res.json(calendar);
  });

  router.get('/plans', async (req, res) => {
    const date = isDay(req.query.date) ? req.query.date : null;
    const plans = await store.listPlans({ from: date, to: date, kind: ['day', 'week'].includes(req.query.kind) ? req.query.kind : undefined });
    res.json(await Promise.all(plans.map(async (plan) => {
      const settled = await settle(plan);
      return { id: settled.id, kind: settled.kind, start_date: settled.start_date, end_date: settled.end_date, by: settled.plan_by || 'task', status: settled.status, source: settled.source, summary: settled.summary, blocks: settled.blocks.filter((block) => !block.removed).length };
    })));
  });

  router.post('/plans', async (req, res) => {
    const body = req.body || {};
    const kind = ['day', 'week'].includes(body.kind) ? body.kind : fail(400, 'kind must be day or week');
    const settings = await loadPlanning(store);
    const today = dayOf(Date.now(), planningZone(settings));
    const date = body.date === undefined ? today : isDay(body.date) ? body.date : fail(400, 'date must look like 2026-12-09');
    // A new plan for the same days replaces any that is still only a proposal.
    for (const old of await store.listPlans({ from: date, to: date, kind, status: 'proposed' })) await store.deletePlan(old.id);
    for (const old of await store.listPlans({ from: date, to: date, kind, status: 'drafting' })) await store.deletePlan(old.id);
    const by = body.by === undefined || body.by === null ? undefined : ['project', 'task'].includes(body.by) ? body.by : fail(400, 'by must be project or task');
    const plan = await createPlan(await deps(req), { kind, by, date: kind === 'week' ? mondayOf(date) : date, instruction: typeof body.instruction === 'string' ? body.instruction.slice(0, 2000) : null, claude: body.claude !== false });
    res.status(201).json(await describePlan(await deps(req), plan));
  });

  router.get('/plans/:id', async (req, res) => res.json(await describePlan(await deps(req), await settle(await findPlan(req.params.id)))));

  router.patch('/plans/:id', async (req, res) => {
    const plan = await findPlan(req.params.id);
    if (plan.status === 'drafting') fail(409, 'The AI is still working on this plan');
    if (!Array.isArray(req.body?.blocks)) fail(400, 'blocks is required');
    // Times come as local text ("2026-12-10T09:00", what the screen shows) or as full instants.
    const zone = planningZone(await loadPlanning(store));
    const instant = (local, full) => (full ? Date.parse(full) : local ? parseLocal(local, zone)?.getTime() : NaN);
    const blocks = req.body.blocks.map((block) => ({ id: block.id, task_id: block.task_id, start: instant(block.start_local, block.start), end: instant(block.end_local, block.end), reason: block.reason }));
    res.json(await describePlan(await deps(req), await editBlocks(await deps(req), plan, blocks)));
  });

  router.post('/plans/:id/tasks', async (req, res) => {
    const plan = await findPlan(req.params.id);
    if (plan.status === 'drafting') fail(409, 'The AI is still working on this plan');
    res.json(await describePlan(await deps(req), await addTaskToPlan(await deps(req), plan, Number(req.body?.task_id), { minutes: Number(req.body?.minutes) || null })));
  });

  // Which calendar events the plan ignores (the full list, by `key`). Their time is free; `rerun` plans again with them.
  router.put('/plans/:id/ignored', async (req, res) => {
    const plan = await findPlan(req.params.id);
    if (plan.status === 'drafting') fail(409, 'The AI is still working on this plan');
    if (!Array.isArray(req.body?.ignored)) fail(400, 'ignored is required: a list of event keys');
    res.json(await describePlan(await deps(req), await ignoreEvents(await deps(req), plan, req.body.ignored)));
  });

  // Plan again from scratch: same request and settings, counting what you ignored.
  router.post('/plans/:id/rerun', async (req, res) => {
    const plan = await findPlan(req.params.id);
    if (plan.status === 'drafting') fail(409, 'The AI is still working on this plan');
    res.json(await describePlan(await deps(req), await rerunPlan(await deps(req), plan, { claude: req.body?.claude !== false })));
  });

  router.post('/plans/:id/revise', async (req, res) => {
    const plan = await findPlan(req.params.id);
    const instruction = typeof req.body?.instruction === 'string' ? req.body.instruction.trim().slice(0, 2000) : '';
    if (!instruction) fail(400, 'Say what to change');
    res.json(await describePlan(await deps(req), await revisePlan(await deps(req), plan, instruction)));
  });

  router.post('/plans/:id/lock', async (req, res) => {
    const plan = await findPlan(req.params.id);
    if (plan.status === 'drafting') fail(409, 'The AI is still working on this plan');
    res.json(await describePlan(await deps(req), await lockPlan(await deps(req), plan, { origin: req.headers.origin })));
  });

  router.post('/plans/:id/unlock', async (req, res) => res.json(await describePlan(await deps(req), await unlockPlan(await deps(req), await findPlan(req.params.id)))));

  router.delete('/plans/:id', async (req, res) => {
    const plan = await findPlan(req.params.id);
    if (plan.blocks.some((block) => block.event)) await unlockPlan(await deps(req), plan);
    await store.deletePlan(plan.id);
    res.status(204).end();
  });

  // `pm agent` brings back what Claude said (or why it could not).
  router.post('/plans/:id/proposal', async (req, res) => {
    const plan = await findPlan(req.params.id);
    if (plan.status !== 'drafting') return res.json(await describePlan(await deps(req), plan));
    return res.json(await describePlan(await deps(req), await applyProposal(await deps(req), plan, { output: req.body?.output, error: req.body?.error })));
  });

  return router;
}
