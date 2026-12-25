import { loadPlanning } from '../planning/settings.js';
import { finishTask } from '../review-on-merge.js';
import { githubPullRequest, pullRequestDetails } from '../pulls.js';
import { refreshOf } from '../sync.js';
import { isRateLimited, writers } from '../writes.js';
import { addClientUpdate, canFinish, removeClientUpdate, clientUpdateLimit, mergedPulls, outcomeLimit, readWrapUpDraft, unblockedBy, wrapUpDraftRequest, wrapUpQueue } from '../wrap-up.js';
import { checkWaitingFields, fail } from './inputs.js';

// The Wrap up workflow (wrap-up.js): after a pull request merges, close the loop on its task.
export function wrapUpRoutes({ agentStatus, changeTask, fetch, findTask, readPullRequest, store, sync, v1, writeAtSource }) {
  /** What GitHub says of each merged pull request, read live; one that cannot be read (not GitHub, no access) is listed without. */
  const readPulls = async (task, pulls) => Promise.all(pulls.map(async (pull) => {
    const found = githubPullRequest(pull.url);
    if (!found) return { ...pull, details: null, problem: null };
    try {
      const read = await readPullRequest({ external_id: `${found.repo}#${found.number}`, project_id: task.project_id }, ({ repo, number, token }) => pullRequestDetails(repo, number, { token, fetch }));
      return { ...pull, merged_at: read.merged_at ?? pull.merged_at, details: {
        repo: read.repo, number: read.number, title: read.title, body: read.body, author: read.author, additions: read.additions, deletions: read.deletions, changed_files: read.changed_files, labels: read.labels
      }, problem: null };
    } catch (error) {
      return { ...pull, details: null, problem: error.message };
    }
  }));

  // The tasks waiting to be wrapped up (a merged pull request in the last 30 days, not wrapped up or skipped), newest merge first.
  v1.get('/wrap-ups', async (req, res) => {
    const queue = await wrapUpQueue(store);
    res.json({ count: queue.length, items: queue });
  });

  // One task's wrap-up: what merged, what was saved before, what finishing it frees and whether the AI can draft it.
  v1.get('/tasks/:id/wrap-up', async (req, res) => {
    const task = await findTask(req.params.id);
    const threads = await store.listThreads(task.id);
    const pulls = await readPulls(task, mergedPulls(threads));
    const project = task.project_id ? await store.getProject(task.project_id) : null;
    const client = task.client_id ? await store.getClient(task.client_id) : null;
    const unblocked = unblockedBy(task, await store.listDependents(task));
    res.json({
      task, pulls, wrap_up: await store.getWrapUp(task.id), ...unblocked,
      client: client ? { id: client.id, slug: client.slug, name: client.name } : null,
      // Where the task can be marked done at its source (a pull request is merged or closed at GitHub).
      can_finish: canFinish(task),
      finish_on_merge: Boolean(project?.finish_on_merge),
      agent_online: (await agentStatus()).ai_online
    });
  });

  // Asks the AI (through `pm agent`, like a call's summary) to draft what shipped and a line for the client.
  v1.post('/tasks/:id/wrap-up/draft', async (req, res) => {
    const task = await findTask(req.params.id);
    if (!(await agentStatus()).ai_online) fail(409, 'Mac helper offline. Start it with `pm agent install`');
    const pulls = mergedPulls(await store.listThreads(task.id));
    const read = await readPulls(task, pulls);
    const planning = await loadPlanning(store, req.authUserId ?? null).catch(() => ({}));
    const request = wrapUpDraftRequest({ task, pulls, details: read.filter((pull) => pull.details).map((pull) => ({ url: pull.url, ...pull.details })), model: planning.claude_model || null });
    const launch = await store.createLaunch({ projectId: task.project_id ?? null, action: 'ai', title: `Wrap-up of ${task.title}`, options: { purpose: 'wrap-up', task_id: task.id, request } });
    res.status(202).json({ id: launch.id, status: launch.status });
  });
  v1.get('/tasks/:id/wrap-up/draft/:launch', async (req, res) => {
    const task = await findTask(req.params.id);
    const launch = await store.getLaunch(req.params.launch);
    if (!launch || launch.action !== 'ai' || launch.options?.purpose !== 'wrap-up' || launch.options.task_id !== task.id) fail(404, 'Draft not found');
    const draft = launch.status === 'done' ? readWrapUpDraft(launch.output) : null;
    res.json({
      id: launch.id, status: launch.status, outcome: draft?.outcome ?? null, client_update: draft?.client_update ?? null,
      message: launch.status === 'failed' ? launch.message : launch.status === 'expired' ? 'Mac helper did not pick this up. Is it running?' : null
    });
  });

  // Takes a wrap-up (or a skip) back: the task returns to the list, the line added to the client's updates note is removed, and with
  // `status` (what the task was before the wrap-up marked it done) it is reopened where its source allows. With `waiting`, the optional
  // `waiting_on`, `follow_up_on` and `waiting_since` put the wait back as it was (as `PATCH /tasks/:id` takes them).
  v1.delete('/tasks/:id/wrap-up', async (req, res) => {
    const task = await findTask(req.params.id);
    const status = req.body?.status;
    if (status !== undefined && !['open', 'in_progress', 'in_review', 'waiting'].includes(status)) fail(400, 'status must be one of open, in_progress, in_review, waiting');
    const waiting = status === 'waiting' ? Object.fromEntries(['waiting_on', 'follow_up_on', 'waiting_since'].filter((name) => req.body[name] !== undefined).map((name) => [name, req.body[name]])) : {};
    checkWaitingFields(waiting);
    const record = await store.getWrapUp(task.id) || fail(404, 'That task was not wrapped up');
    const steps = {};
    let current = task;
    if (status) {
      try {
        const done = await changeTask(task, { status, ...waiting });
        current = await store.getTask(task.id);
        steps.reopen = { ok: true, message: done?.message ?? null };
      } catch (error) {
        steps.reopen = { ok: false, error: error.message };
      }
    }
    if (record.client_note_id && record.client_update) {
      try {
        await removeClientUpdate(store, { noteId: record.client_note_id, text: record.client_update });
        steps.client_note = { ok: true };
      } catch (error) {
        steps.client_note = { ok: false, error: error.message };
      }
    }
    await store.deleteWrapUp(task.id);
    res.json({ task: current, wrap_up: null, steps });
  });

  // Wraps the task up. `mark_done` finishes it at its source, `outcome_note` and `client_update` are kept, `add_to_client_notes` adds the
  // client's line to the client's updates note, and `skip` takes the task off the list with nothing said. Each step answers for itself: one
  // that fails (the source refused "done", say) does not undo the others, and the answer says which (`rate_limited` when the source said to
  // slow down, so a caller wrapping up many can wait and ask again). `refresh: false` leaves out the read of the source that follows marking a task
  // done: a caller wrapping up several at once does not ask for one read each.
  v1.post('/tasks/:id/wrap-up', async (req, res) => {
    const task = await findTask(req.params.id);
    const body = req.body || {};
    for (const name of ['mark_done', 'add_to_client_notes', 'skip', 'refresh']) if (body[name] !== undefined && typeof body[name] !== 'boolean') fail(400, `${name} must be true or false`);
    for (const [name, limit] of [['outcome_note', outcomeLimit], ['client_update', clientUpdateLimit]]) {
      if (body[name] !== undefined && body[name] !== null && typeof body[name] !== 'string') fail(400, `${name} must be text`);
      if (String(body[name] ?? '').length > limit) fail(400, `Keep ${name} under ${limit.toLocaleString('en-US')} characters`);
    }
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(body.today || '')) ? body.today : new Date().toISOString().slice(0, 10);
    const outcome = String(body.outcome_note ?? '').trim() || null;
    const clientUpdate = String(body.client_update ?? '').replace(/\s+/g, ' ').trim() || null;
    if (body.add_to_client_notes && !clientUpdate) fail(400, 'Write the line for the client first');
    const before = await store.getWrapUp(task.id);
    const prUrls = mergedPulls(await store.listThreads(task.id)).map((pull) => pull.url);
    if (body.skip) {
      return res.json({ task, wrap_up: before?.status === 'done' ? before : await store.saveWrapUp(task.id, { status: 'skipped', pr_urls: prUrls }), steps: {}, unblocked: [], still_blocked: [] });
    }
    const steps = {};
    let current = task;
    if (body.mark_done && task.state !== 'done') {
      try {
        if (task.kind === 'pr' || !writers[task.source]) fail(409, task.kind === 'pr' ? 'Pull requests are merged or closed on GitHub' : `pm only reads ${task.source} tasks: it can't finish them`);
        steps.done = { ok: true, message: await finishTask({ task, store, writeAtSource, fetch }) };
        if (body.refresh !== false) sync(refreshOf(task)).catch(() => {});
        current = await store.getTask(task.id);
      } catch (error) {
        steps.done = { ok: false, error: error.message, ...(isRateLimited(error) && { rate_limited: true }) };
      }
    }
    let noteId = before?.client_note_id ?? null;
    if (body.add_to_client_notes && !(noteId && before?.client_update === clientUpdate)) {
      const client = task.client_id ? await store.getClient(task.client_id) : null;
      try {
        if (!client) fail(409, 'This task has no client to add the update to');
        noteId = await addClientUpdate(store, { client, text: clientUpdate, day });
        steps.client_note = { ok: true, note_id: noteId };
      } catch (error) {
        steps.client_note = { ok: false, error: error.message };
      }
    }
    const record = await store.saveWrapUp(task.id, { status: 'done', outcome_note: outcome, client_update: clientUpdate, client_note_id: noteId, pr_urls: prUrls });
    const freed = unblockedBy(task, await store.listDependents(task));
    res.json({ task: current, wrap_up: record, steps, ...freed });
  });
}
