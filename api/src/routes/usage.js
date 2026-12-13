import { addDays, dayOf, isDay } from '../planning/time.js';
import { loadPlanning, planningZone } from '../planning/settings.js';
import { branchFor } from '../launch.js';
import { presentLimits, providers, summarizeUsage, tasksByBranch, usageOf } from '../usage.js';
import { fail, route, text } from './inputs.js';

const periods = { day: 30, week: 84, month: 365 };
const intField = (value, name) => (Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) < 1e15 ? Math.round(Number(value)) : fail(400, `${name} must be a count`));

export function usageRoutes({ findClient, findTask, store, v1 }) {
  // ---------------------------------------------------------------------------------------------------------------- usage
  //
  // What agents used. `pm agent` reads the agents' logs on the Mac and sends totals per day, model and branch (the server never reads
  // that machine); everything here is joined from those totals. Cost is an estimate: tokens times the model's list price.

  const todayFor = async (req) => dayOf(Date.now(), planningZone(await loadPlanning(store, req.authUserId ?? null)));

  /** The tasks an agent has been started on (the only ones a branch can be tied to), with their client and project. */
  async function agentTasks() {
    const ids = [...new Set((await store.listAgentRuns({ days: 400, limit: 2000 })).map((run) => run.task_id).filter(Boolean))];
    return store.tasksByIds(ids);
  }

  v1.post('/usage', route(async (req, res) => {
    const body = req.body || {};
    const host = text(body.host)?.slice(0, 64) || fail(400, 'host is required: the name of the Mac the usage was read on');
    const provider = providers.includes(body.provider) ? body.provider : fail(400, `provider must be one of ${providers.join(', ')}`);
    if (!isDay(body.from) || !isDay(body.to) || body.to < body.from) fail(400, 'from and to must be days (YYYY-MM-DD), to not before from');
    if (addDays(body.from, 400) < body.to) fail(400, 'Send at most 400 days at a time');
    if (!Array.isArray(body.rows) || body.rows.length > 20_000) fail(400, 'rows must be a list of at most 20,000 daily totals');
    const rows = body.rows.map((row) => {
      if (!isDay(row?.day) || row.day < body.from || row.day > body.to) fail(400, 'Every row needs a day inside from and to');
      const model = text(row.model)?.slice(0, 128) || fail(400, 'Every row needs a model');
      const cost = row.cost_usd === null || row.cost_usd === undefined ? null : Number(row.cost_usd);
      if (cost !== null && !(Number.isFinite(cost) && cost >= 0 && cost < 1e7)) fail(400, 'cost_usd must be a dollar amount, or null when the model has no price');
      return {
        day: row.day, model, branch: String(row.branch || '').slice(0, 255), input_tokens: intField(row.input_tokens, 'input_tokens'), output_tokens: intField(row.output_tokens, 'output_tokens'),
        cache_read_tokens: intField(row.cache_read_tokens, 'cache_read_tokens'), cache_creation_tokens: intField(row.cache_creation_tokens, 'cache_creation_tokens'),
        messages: intField(row.messages ?? 0, 'messages'), sessions: intField(row.sessions ?? 0, 'sessions'), cost_usd: cost
      };
    });
    await store.replaceUsage({ host, provider, from: body.from, to: body.to, rows });
    // The latest reading of the account's limits, when the agent found one: only a newer reading replaces the one kept.
    const limits = body.limits?.claude;
    if (limits && Number.isFinite(Date.parse(limits.as_of))) {
      const kept = JSON.parse((await store.getSetting('agent_limits')) || '{}');
      if (!kept.claude?.as_of || Date.parse(limits.as_of) >= Date.parse(kept.claude.as_of)) {
        await store.setSetting('agent_limits', JSON.stringify({ ...kept, claude: { as_of: limits.as_of, five_hour: limits.five_hour ?? null, seven_day: limits.seven_day ?? null, source: text(limits.source)?.slice(0, 64) || null } }));
      }
    }
    res.status(201).json({ rows: rows.length, from: body.from, to: body.to });
  }));

  // Account-wide usage for the last `days` (30 by day, 84 by week, 365 by month), grouped `by` day, week or month.
  v1.get('/usage', route(async (req, res) => {
    const by = req.query.by === undefined ? 'day' : Object.hasOwn(periods, req.query.by) ? req.query.by : fail(400, 'by must be day, week or month');
    const days = req.query.days === undefined ? periods[by] : Math.trunc(Number(req.query.days));
    if (!(days >= 1 && days <= 400)) fail(400, 'days must be from 1 to 400');
    const to = await todayFor(req);
    const from = addDays(to, -(days - 1));
    const [rows, tasks, saved] = await Promise.all([store.listUsage({ from, to }), agentTasks(), store.getSetting('agent_limits')]);
    res.json({ from, to, days, ...summarizeUsage({ rows, by, tasks }), limits: presentLimits(JSON.parse(saved || '{}')) });
  }));

  // Where the account's limits stand (Claude's five-hour and weekly windows), as the last reading from the Mac says. Says so when there is none.
  v1.get('/usage/limits', route(async (req, res) => res.json(presentLimits(JSON.parse((await store.getSetting('agent_limits')) || '{}')))));

  // One task's usage (everything run on its branch), all time: totals, by day and by model.
  v1.get('/tasks/:id/usage', route(async (req, res) => {
    const task = await findTask(req.params.id);
    const to = await todayFor(req);
    const branch = branchFor(task);
    res.json({ task_id: task.id, branch, ...usageOf((await store.listUsage({ from: addDays(to, -400), to })).filter((row) => row.branch === branch)) });
  }));

  // A client's usage over the last `days` (90 by default): the usage of every task of its that an agent ran on.
  v1.get('/clients/:ref/usage', route(async (req, res) => {
    const client = await findClient(req.params.ref);
    const days = req.query.days === undefined ? 90 : Math.trunc(Number(req.query.days));
    if (!(days >= 1 && days <= 400)) fail(400, 'days must be from 1 to 400');
    const to = await todayFor(req);
    const from = addDays(to, -(days - 1));
    const branches = tasksByBranch((await agentTasks()).filter((task) => task.client_id === client.id));
    const rows = (await store.listUsage({ from, to })).filter((row) => row.branch && branches.has(row.branch));
    const summary = summarizeUsage({ rows, by: 'day', tasks: [...branches.values()] });
    res.json({ client: client.slug, from, to, days, ...usageOf(rows), top_tasks: summary.top_tasks });
  }));
}
