import { addDays, dayOf, isDay } from '../planning/time.js';
import { loadPlanning, planningZone } from '../planning/settings.js';
import { branchFor } from '../launch.js';
import { presentLimits, presentReading, providers, summarizeUsage, tasksByBranch, usageOf } from '../usage.js';
import { fail, text } from './inputs.js';

const periods = { day: 30, week: 84, month: 365 };
/** Daily totals as one string, however they were ordered or typed, to tell whether a report says anything new. */
const sameRows = (rows) => JSON.stringify(rows.map((row) => JSON.stringify([row.day, row.model, row.branch || '', ...['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_creation_tokens', 'messages', 'sessions'].map((key) => Number(row[key] ?? 0)),
  row.cost_usd === null || row.cost_usd === undefined ? null : Number(row.cost_usd).toFixed(6)])).sort());
const intField = (value, name) => (Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) < 1e15 ? Math.round(Number(value)) : fail(400, `${name} must be a count`));

export function usageRoutes({ findClient, findTask, store, v1 }) {
  // ---------------------------------------------------------------------------------------------------------------- usage
  //
  // What agents used. `pm agent` reads the agents' logs on the Mac and sends totals per day, model and branch (the server never reads
  // that machine); everything here is joined from those totals. Cost is an estimate: tokens times the model's list price.

  const todayFor = async (req) => dayOf(Date.now(), planningZone(await loadPlanning(store, req.authUserId ?? null)));

  /** The agent runs of the last 400 days and the tasks they were for (the only ones a branch can be tied to), with their client and project. */
  async function agentRunsAndTasks() {
    const runs = await store.listAgentRuns({ days: 400, limit: 2000 });
    const tasks = await store.tasksByIds([...new Set(runs.map((run) => run.task_id).filter(Boolean))]);
    return { runs, tasks };
  }

  v1.post('/usage', async (req, res) => {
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
    const held = (await store.listUsage({ from: body.from, to: body.to })).filter((row) => row.host === host && row.provider === provider);
    const moved = sameRows(held) !== sameRows(rows);
    if (moved) await store.replaceUsage({ host, provider, from: body.from, to: body.to, rows });
    // A report that says nothing new is not a change for the clients (pm agent repeats one now and then).
    let changed = moved;
    // The latest reading of the account's limits, when the agent found one: only a newer reading replaces the one kept.
    // What the agent found when it read the logs, so the Usage page can say when a reading went wrong instead of showing too little.
    if (body.reading && typeof body.reading === 'object') {
      const count = (value) => (Number.isFinite(Number(value)) && Number(value) >= 0 ? Math.min(Math.round(Number(value)), 1e9) : 0);
      const reading = {
        as_of: new Date().toISOString(), files: count(body.reading.files), messages: count(body.reading.messages), skipped_lines: count(body.reading.skipped_lines),
        rates_found: body.reading.rates_found !== false, limits_found: body.reading.limits_found !== false
      };
      const was = JSON.parse((await store.getSetting('agent_usage_reading')) || 'null');
      // The time aside, and whether a warning comes or goes (an old reading warns).
      const said = (value) => JSON.stringify([{ ...value, as_of: undefined }, presentReading(value).warnings]);
      changed ||= !was || said(was) !== said(reading);
      await store.setSetting('agent_usage_reading', JSON.stringify(reading));
    }
    const limits = body.limits?.claude;
    if (limits && Number.isFinite(Date.parse(limits.as_of))) {
      const kept = JSON.parse((await store.getSetting('agent_limits')) || '{}');
      if (!kept.claude?.as_of || Date.parse(limits.as_of) >= Date.parse(kept.claude.as_of)) {
        const claude = { as_of: limits.as_of, five_hour: limits.five_hour ?? null, seven_day: limits.seven_day ?? null, source: text(limits.source)?.slice(0, 64) || null };
        if (JSON.stringify(claude) !== JSON.stringify(kept.claude)) {
          changed = true;
          await store.setSetting('agent_limits', JSON.stringify({ ...kept, claude }));
        }
      }
    }
    res.locals.unchanged = !changed;
    res.status(201).json({ rows: rows.length, from: body.from, to: body.to });
  });

  // Account-wide usage for the last `days` (30 by day, 84 by week, 365 by month), grouped `by` day, week or month.
  v1.get('/usage', async (req, res) => {
    const by = req.query.by === undefined ? 'day' : Object.hasOwn(periods, req.query.by) ? req.query.by : fail(400, 'by must be day, week or month');
    const days = req.query.days === undefined ? periods[by] : Math.trunc(Number(req.query.days));
    if (!(days >= 1 && days <= 400)) fail(400, 'days must be from 1 to 400');
    const to = await todayFor(req);
    const from = addDays(to, -(days - 1));
    const [rows, { runs, tasks }, saved, reading] = await Promise.all([store.listUsage({ from, to }), agentRunsAndTasks(), store.getSetting('agent_limits'), store.getSetting('agent_usage_reading')]);
    res.json({ from, to, days, ...summarizeUsage({ rows, by, tasks, runs }), limits: presentLimits(JSON.parse(saved || '{}')), reading: presentReading(JSON.parse(reading || 'null')) });
  });

  // Where the account's limits stand (Claude's five-hour and weekly windows), as the last reading from the Mac says. Says so when there is none.
  v1.get('/usage/limits', async (req, res) => res.json(presentLimits(JSON.parse((await store.getSetting('agent_limits')) || '{}'))));

  // One task's usage (everything run on its branch), all time: totals, by day and by model.
  v1.get('/tasks/:id/usage', async (req, res) => {
    const task = await findTask(req.params.id);
    const to = await todayFor(req);
    const branch = branchFor(task);
    // The branch the task has now, and any it had when an agent was started on it (a rename changes the first).
    const branches = new Set([branch, ...(await store.listAgentRuns({ taskId: task.id, days: 400, limit: 2000 })).map((run) => run.options?.branch).filter(Boolean)]);
    res.json({ task_id: task.id, branch, ...usageOf((await store.listUsage({ from: addDays(to, -400), to })).filter((row) => branches.has(row.branch))) });
  });

  // A client's usage over the last `days` (90 by default): the usage of every task of its that an agent ran on.
  v1.get('/clients/:ref/usage', async (req, res) => {
    const client = await findClient(req.params.ref);
    const days = req.query.days === undefined ? 90 : Math.trunc(Number(req.query.days));
    if (!(days >= 1 && days <= 400)) fail(400, 'days must be from 1 to 400');
    const to = await todayFor(req);
    const from = addDays(to, -(days - 1));
    const { runs, tasks } = await agentRunsAndTasks();
    const branches = tasksByBranch(tasks.filter((task) => task.client_id === client.id), runs);
    const rows = (await store.listUsage({ from, to })).filter((row) => row.branch && branches.has(row.branch));
    const summary = summarizeUsage({ rows, by: 'day', tasks: [...new Set(branches.values())], runs });
    res.json({ client: client.slug, from, to, days, ...usageOf(rows), top_tasks: summary.top_tasks });
  });
}
