import { overnightActions, overnightParallel, overnightTime, queueOvernight } from '../overnight.js';
import { postAnswer } from '../research.js';
import { commentWriters } from '../comments.js';
import { fail, text } from './inputs.js';

const open = ['queued', 'running', 'ready', 'failed'];

const zoneOf = (value) => {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: String(value) }).resolvedOptions().timeZone;
  } catch {
    return fail(400, 'zone must be a time zone like America/Chicago');
  }
};

export function overnightRoutes({ overnight, findTask, queueMessage, store, v1, writeAtSource, fetch }) {
  const find = async (id) => (await store.getOvernight(id)) || fail(404, 'Overnight run not found');
  const withTask = async (run) => ({ ...run, task: await store.getTask(run.task_id) });

  v1.get('/overnight', async (req, res) => {
    const runs = await store.listOvernight({ statuses: open });
    res.json({ time: overnightTime, parallel: overnightParallel(), runs: (await Promise.all(runs.map(withTask))).filter((run) => run.task) });
  });

  v1.post('/overnight', async (req, res) => {
    const body = req.body || {};
    const task = body.task_id ? await findTask(body.task_id) : fail(400, 'task_id is the task to run tonight');
    const action = overnightActions.includes(body.action) ? body.action : fail(400, `action must be one of ${overnightActions.join(', ')}`);
    const repo = text(body.repo);
    if (action === 'coding') {
      const project = task.project_id ? await store.getProject(task.project_id) : null;
      const repos = project?.repos || [];
      if (!repos.length) fail(409, `Set a repository folder on ${project ? project.name : 'the task\'s project'} first`);
      if (repo && !repos.includes(repo)) fail(400, `${repo} is not one of ${project.name}'s folders`);
      if (repos.length > 1 && !repo && !(await store.listThreads(task.id)).length) fail(409, `${project.name} has ${repos.length} folders: choose which one (repo)`);
    }
    const run = await queueOvernight(store, task, { action, repo, note: text(body.note)?.slice(0, 15_000), zone: zoneOf(body.zone), userId: req.authUserId ?? null });
    await overnight.tick();
    res.status(201).json(await withTask(await store.getOvernight(run.id)));
  });

  v1.post('/overnight/:id/start', async (req, res) => {
    const run = await find(req.params.id);
    if (run.status !== 'queued') fail(409, 'That run is not waiting');
    await store.updateOvernight(run.id, { run_at: new Date().toISOString() });
    await overnight.tick();
    res.json(await withTask(await store.getOvernight(run.id)));
  });

  // Cancels a waiting or running run, or puts a read one away. An agent already running is not stopped.
  v1.delete('/overnight/:id', async (req, res) => {
    const run = await find(req.params.id);
    // One the Mac has not taken yet is not started after all.
    const launch = run.status === 'running' && run.launch_id ? await store.getLaunch(run.launch_id) : null;
    if (launch?.status === 'queued') await store.finishLaunch(launch.id, { ok: false, message: 'Cancelled' });
    await store.updateOvernight(run.id, { status: 'closed' });
    res.json({ ok: true });
  });

  // "Open pull request": the held work goes out, now that you have looked at it.
  v1.post('/overnight/:id/pull-request', async (req, res) => {
    const run = await find(req.params.id);
    if (run.status !== 'ready' || run.action !== 'coding' || !run.report?.thread_id) fail(409, 'There is no finished work to open a pull request for');
    const task = await findTask(run.task_id);
    const send = run.report.pr ? `Push the branch to its pull request (${run.report.pr}), and add the screenshots from your review to it.` : 'Push the branch and open a pull request, with the screenshots from your review in it.';
    await queueMessage({ task_id: task.id, thread_id: run.report.thread_id, text: `I reviewed this. ${send} Do not merge, and do not change the task anywhere else.` });
    await store.updateOvernight(run.id, { status: 'closed' });
    res.json({ ok: true });
  });

  // "Post comment": the AI's answer goes on the task at its source, now that you have read it.
  v1.post('/overnight/:id/comment', async (req, res) => {
    const run = await find(req.params.id);
    if (run.status !== 'ready' || run.action === 'coding' || !run.report?.text) fail(409, 'There is no answer to post');
    const task = await findTask(run.task_id);
    if (!commentWriters[task.source]) fail(409, `pm can't comment on ${task.source} tasks`);
    if (run.report.posted) fail(409, 'That answer is already posted');
    const comment = await postAnswer({ answer: run.report.text, task, writeAtSource, store, fetch, design: run.action === 'design' });
    await store.updateOvernight(run.id, { report: { ...run.report, posted: comment?.url || true } });
    res.json(await withTask(await store.getOvernight(run.id)));
  });
}
