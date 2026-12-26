import * as realGmail from '../gmail.js';
import { emailAccounts } from '../email.js';
import { emailLink, newestMessageId } from '../email-links.js';
import { googleUse, readPreferences } from '../preferences.js';
import { assigneesFor, createSubtask, createTask, destinationsFor, dueDateInput, estimateInput, newTaskTitle, scopeFor } from '../create.js';
import { bodyWriters, deleters, dueWriters, linearTargetOf, moveWriters, parentWriters, priorityChoices, priorityInput, priorityLevels, priorityNames, priorityWriters, stateForStatus, taskStatuses, titleWriters, writers } from '../writes.js';
import { providerLabels } from '../accounts.js';
import { isRepeatPicture, readPullArtifacts } from '../pull-pictures.js';
import { isArtifactLink } from '../artifact-links.js';
import { commentLimit, commentReaders, commentWriters } from '../comments.js';
import { agentResponse, postedByAi } from '../research.js';
import { githubPullRequest, pullRequestDetails, rerunFailedChecks } from '../pulls.js';
import { sqlTime, threadIdOf } from '../db/store.js';
import { keptStatus } from '../outcome.js';
import { clearedHold, holdKinds, holdOf } from '../holds.js';
import { fallbackNudge, nudgeRequest, readNudge } from '../nudge.js';
import { loadPlanning } from '../planning/settings.js';
import { choiceLimits, readRecommendation, recommendRequest, taskMaterial } from '../recommend.js';
import { dueFilters, isDay, priorityFilters, taskSorts } from '../task-filters.js';
import { taskForLink } from '../task-links.js';
import { wrapUpOnClose } from '../wrap-up.js';
import { refreshOf, taskSources } from '../sync.js';
import { actorNameOf, nativeListsInput, releaseBlocked } from '../native.js';
import { editNativeComment, removeNativeComment } from '../native-comments.js';
import { presentRun, statistics } from '../agent-runs.js';
import { may } from '../routing/access.js';
import { checkSchedule, dueChanged, presentSchedule, saveSchedule, scheduleInput } from '../schedules.js';
import { dayOf } from '../planning/time.js';
import { fail, followUp, holdNote, pastMoment, snoozeMoment, text } from './inputs.js';
import { staleDaysSetting } from './settings.js';

/** The most tasks one batch changes. */
export const batchLimit = 200;
export const batchActions = ['plan', 'snooze', 'due', 'focus', 'priority', 'waiting', 'move', 'done', 'status'];

/**
 * What a batch action does to each task, as the body PATCH /tasks/:id takes. plan: `planned_for` (a day, or null to clear it); snooze:
 * `snooze` (a day, or null to wake); due: `due_date` (a day, or null to clear it; at the source, so not GitHub); focus: `focus` (true unless said); priority: `priority` (urgent, high, medium, low or none);
 * waiting: `waiting_on` and `follow_up_on`; move: `project`;
 * done; status: `status`, to put tasks back as they were. The day's shape and the rest are checked again for each task by the PATCH.
 */
export function batchPatch(body) {
  const day = (value, name) => {
    if (value === undefined) fail(400, `${name} is required: a day like 2026-12-31${name === 'planned_for' ? ', or null to clear the plan' : ', or null to wake the tasks'}`);
    if (value !== null && !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(400, `${name} must be a day like 2026-12-31, or null`);
    return value;
  };
  switch (body.action) {
    case 'plan': return { planned_for: day(body.planned_for, 'planned_for') };
    case 'snooze': return { snooze: day(body.snooze, 'snooze'), ...(body.snooze_at !== undefined && { snooze_at: body.snooze_at }) };
    case 'due': return { due_date: day(body.due_date, 'due_date') };
    case 'focus': return { focus: body.focus === undefined ? true : Boolean(body.focus) };
    case 'priority': return { priority: body.priority === undefined ? fail(400, `priority is required: ${priorityLevels.join(', ')}`) : body.priority };
    case 'waiting': return { status: 'waiting', ...(body.waiting_on !== undefined && { waiting_on: holdNote(body.waiting_on) }), ...(body.follow_up_on !== undefined && { follow_up_on: followUp(body.follow_up_on) }) };
    case 'move': return { project: body.project ?? body.project_id ?? fail(400, 'project is required: the project to move the tasks to') };
    case 'done': return { status: 'done' };
    case 'status': return { status: taskStatuses.includes(body.status) ? body.status : fail(400, `status must be one of ${taskStatuses.join(', ')}`) };
    default: return fail(400, `action must be one of ${batchActions.join(', ')}`);
  }
}

export function tasksRoutes({ afterComment, afterFinish = async () => null, agentStatus, credentialsNow, fetch, findClient, findProject, findTask, followUpFor, gmail = realGmail, ownHosts = [], pullRequestOf, readClickupTask, readPullRequest, store, sync, taskForLaunch, v1, writeAtSource }) {
  // ----------------------------------------------------------------------------------------------------------- tasks

  // `stale=true` is the stale setting's number of days; a number of days says its own.
  const staleDays = async (value) => {
    if (value === undefined || value === 'false') return null;
    if (value === 'true' || value === '') return staleDaysSetting(store);
    const days = Number(value);
    return Number.isInteger(days) && days >= 1 && days <= 3650 ? days : fail(400, 'stale must be true, or a number of days from 1 to 3650');
  };
  // One of a fixed set of words (`due=overdue`), or nothing; anything else is refused rather than silently ignored.
  const choice = (name, value, allowed) => (value === undefined || value === '' ? undefined : allowed.includes(value) ? value : fail(400, `${name} must be one of ${allowed.join(', ')}`));
  // What `GET /tasks` lists for a query.
  const listFor = async (query) => {
    const client = query.client ? await findClient(query.client) : null;
    const project = query.project && query.project !== 'none' ? await findProject(query.project) : null;
    const found = await store.listTasks({
      clientId: client?.id,
      projectId: query.project === 'none' ? 'none' : project?.id,
      source: taskSources.includes(query.source) ? query.source : undefined,
      state: query.state || 'open',
      focus: query.focus === 'true',
      scheduled: query.scheduled === 'true',
      assigned: query.assigned === 'true',
      stale: await staleDays(query.stale),
      finishedSince: text(query.finished_since),
      linkedPullRequests: query.linked_prs === 'true' || query.kind === 'pr',
      kind: ['pr', 'issue', 'task'].includes(query.kind) ? query.kind : undefined,
      q: text(query.q),
      // The Tasks page's filters: `today` is the day it is for them (YYYY-MM-DD, the server's own when not given).
      due: choice('due', query.due, dueFilters),
      today: isDay(query.today) ? String(query.today) : undefined,
      priority: choice('priority', query.priority, priorityFilters),
      assignee: text(query.assignee),
      unplanned: query.unplanned === 'true',
      sort: choice('sort', query.sort, taskSorts),
      limit: query.limit
    });
    // `hold=waiting` or `in_review`: tasks that are one (pm's mark, or what their source's status says).
    // `hold=snoozed`: the ones set aside in pm; `waiting` leaves those out, as they wait on nobody.
    const asked = query.hold;
    return asked === 'snoozed' ? found.filter((task) => task.snoozed) : holdKinds.includes(asked) ? found.filter((task) => task.hold === asked && !task.snoozed) : found;
  };
  v1.get('/tasks', async (req, res) => res.json(await listFor(req.query)));
  // The person's saved views, each with how many tasks it lists (`today` as above). `count` is null when the view can't be read (its client
  // or project is gone), so it is never taken for empty.
  v1.get('/tasks/views', async (req, res) => {
    const { saved_views: views } = await readPreferences(store, req.authUserId);
    res.json(await Promise.all(views.map(async (view) => {
      const { state } = view.filters;
      // Waiting, Snoozed and In review are marks on open tasks, not states of their own.
      const held = ['waiting', 'snoozed', 'in_review'].includes(state);
      const count = await listFor({ ...view.filters, ...(held && { state: 'open', hold: state }), today: req.query.today, limit: 500 })
        .then((tasks) => tasks.length, (error) => { if (error.status >= 500 || !error.status) throw error; return null; });
      return { ...view, count };
    })));
  });
  // Who open tasks are assigned to, with how many each has: what the assignee filter offers.
  v1.get('/tasks/assignees', async (req, res) => res.json(await store.listAssignees()));
  // The people a task made in pm can be given to: the names of pm's users (`me` marks the one asking), for the assignee picker.
  v1.get('/people', async (req, res) => {
    const users = await Promise.all((await store.listUsers()).map(async (user) => ({ id: user.id, name: await actorNameOf(store, user.id) })));
    res.json(users.filter((user) => user.name).map((user) => ({ name: user.name, me: Number(user.id) === Number(req.authUserId) })));
  });
  // The Waiting-on sweep's Nudge: the AI (run by `pm agent`, like the notes' summaries) drafts a chaser to whoever a waiting task waits on.
  // POST starts it (202 `{ id, status }`; poll GET /tasks/nudges/:launch). When the AI cannot run (no agent, or AI switched off in the planning
  // settings) the answer is at once, with a plain template: 200 `{ status: 'done', fallback: true, message, note }`. pm sends nothing.
  v1.post('/tasks/:id/nudge', async (req, res) => {
    const task = await findTask(req.params.id);
    if (task.state === 'done' || holdOf(task) !== 'waiting') fail(409, 'Only a task that is waiting on someone has a chaser to write');
    const given = req.body?.today;
    if (given !== undefined && !isDay(given)) fail(400, 'today must be a day like 2026-12-17');
    const planning = await loadPlanning(store, req.authUserId ?? null).catch(() => ({}));
    const note = planning.use_claude === false ? 'AI is switched off in the planning settings, so this is a plain template.'
      : !(await agentStatus()).ai_online ? 'Mac helper offline, so this is a plain template. Start it with `pm agent install`.' : null;
    if (note) return res.json({ id: null, status: 'done', task_id: task.id, fallback: true, message: fallbackNudge(task), note });
    const request = nudgeRequest({ task, today: given || new Date().toISOString().slice(0, 10), model: planning.claude_model || null });
    const launch = await store.createLaunch({ projectId: task.project_id ?? null, action: 'ai', title: `Chaser for ${task.title}`.slice(0, 200), options: { purpose: 'nudge', task_id: task.id, request } });
    res.status(202).json({ id: launch.id, status: launch.status });
  });
  v1.get('/tasks/nudges/:launch', async (req, res) => {
    const launch = await store.getLaunch(req.params.launch);
    if (!launch || launch.action !== 'ai' || launch.options?.purpose !== 'nudge') fail(404, 'Chaser not found');
    const task = await store.getTask(launch.options.task_id);
    const settled = ['done', 'failed', 'expired'].includes(launch.status);
    const written = launch.status === 'done' ? readNudge(launch.output) : '';
    const reason = launch.status === 'failed' ? launch.message || 'AI could not answer' : launch.status === 'expired' ? 'Mac helper did not pick this up. Is it running?' : !written && launch.status === 'done' ? 'AI wrote nothing' : null;
    // A chaser the AI could not write is still given, as the template, with why.
    res.json({
      id: launch.id, status: settled ? 'done' : launch.status, task_id: launch.options.task_id,
      message: settled ? (written || (task ? fallbackNudge(task) : '')) : null,
      fallback: settled && !written, note: settled && !written ? `${reason.replace(/[.\s]+$/, '')}, so this is a plain template.` : null
    });
  });
  // Decide's recommendation (SDC-335): the AI picks one of the `choices` a card offers. About a task (`task_id`; pm gathers what it knows) or
  // something the app has in hand, such as an email (`context`). 202 `{ id, status }`, then poll GET /recommendations/:launch. When the AI
  // cannot run (no agent, or switched off in the planning settings) there is simply none: 200 `{ status: 'done', choice: null }`.
  v1.post('/recommendations', async (req, res) => {
    const { choices, task_id: taskId, context, why, today: given } = req.body ?? {};
    const offered = Array.isArray(choices) ? choices.map((choice) => (typeof choice === 'string' ? choice.trim().slice(0, choiceLimits.length) : '')).filter(Boolean) : [];
    if (offered.length < 2 || offered.length > choiceLimits.count) fail(400, `choices must be 2 to ${choiceLimits.count} texts`);
    if (given !== undefined && !isDay(given)) fail(400, 'today must be a day like 2026-12-17');
    if (!taskId && !text(context)) fail(400, 'Give the task_id, or the context to decide from');
    const task = taskId ? await findTask(taskId) : null;
    const planning = await loadPlanning(store, req.authUserId ?? null).catch(() => ({}));
    if (planning.use_claude === false || !(await agentStatus()).ai_online) return res.json({ id: null, status: 'done', choice: null, reason: null });
    const material = task ? taskMaterial({
      task,
      // Read where they live; a source that cannot be reached leaves them out.
      comments: commentReaders[task.source] ? await writeAtSource(task, (token) => commentReaders[task.source](task, { token, fetch, store })).catch(() => []) : [],
      threads: await store.listThreads(task.id),
      pulls: await store.listLinkedPullRequests(task),
      response: agentResponse(task, await store.latestAgentRun(task.id))
    }) : String(context).slice(0, 6000);
    const request = recommendRequest({ choices: offered, material, why: text(why), today: given || new Date().toISOString().slice(0, 10), model: planning.claude_model || null });
    const launch = await store.createLaunch({ projectId: task?.project_id ?? null, action: 'ai', title: task ? `Recommendation for ${task.title}`.slice(0, 200) : 'Recommendation', options: { purpose: 'recommend', choices: offered, request } });
    res.status(202).json({ id: launch.id, status: launch.status });
  });
  v1.get('/recommendations/:launch', async (req, res) => {
    const launch = await store.getLaunch(req.params.launch);
    if (!launch || launch.action !== 'ai' || launch.options?.purpose !== 'recommend') fail(404, 'Recommendation not found');
    const settled = ['done', 'failed', 'expired'].includes(launch.status);
    const found = launch.status === 'done' ? readRecommendation(launch.output, launch.options.choices) : null;
    res.json({ id: launch.id, status: settled ? 'done' : launch.status, choice: found?.choice ?? null, reason: found?.reason ?? null });
  });
  // The task pm holds for a link to an issue at its source (`?url=https://github.com/acme/site/issues/7`): what a chip shows.
  v1.get('/tasks/lookup', async (req, res) => {
    res.json((await taskForLink(store, text(req.query.url))) || fail(404, 'pm has no task for that link'));
  });
  // What was tried on a task with an agent and how each run ended (a pull request merged, closed, still open, or none), newest first.
  v1.get('/tasks/:id/runs', async (req, res) => {
    const task = await findTask(req.params.id);
    res.json((await store.listAgentRuns({ taskId: task.id })).map(presentRun));
  });

  // A task's comments, read live from its source (GitHub, ClickUp and Linear), oldest first. Markdown; not kept in pm. `by_ai` says the AI
  // wrote it (posted with the account that reads the project, so the source names that account as the author): the apps style it apart.
  const withAi = (comment) => ({ ...comment, by_ai: postedByAi(comment.body) });
  v1.get('/tasks/:id/comments', async (req, res) => {
    const task = await findTask(req.params.id);
    const read = commentReaders[task.source] || fail(409, `pm can't read the comments of ${providerLabels[task.source] || task.source} tasks`);
    res.json((await writeAtSource(task, (token) => read(task, { token, fetch, store }))).map(withAi));
  });
  // Adds a comment ({ body }, Markdown, pictures as ![image](address)) at the task's source, as the account that reads its project.
  v1.post('/tasks/:id/comments', async (req, res) => {
    const task = await findTask(req.params.id);
    const text = typeof req.body?.body === 'string' ? req.body.body.replace(/\r\n/g, '\n').trim() : fail(400, 'body must be the comment as text');
    if (!text) fail(400, 'A comment needs some text');
    if (text.length > commentLimit) fail(400, `Keep the comment under ${commentLimit.toLocaleString('en-US')} characters`);
    const add = commentWriters[task.source] || fail(409, `pm can't add comments to ${providerLabels[task.source] || task.source} tasks`);
    const actor = await actorNameOf(store, req.authUserId);
    const comment = await writeAtSource(task, (token) => add(task, text, { token, fetch, store, actor, userId: req.authUserId ?? null }));
    // A comment that starts with /ai (or @ai) is a reply to the AI: it is answered in a comment of its own.
    const asked = may(req, 'run') ? await afterComment?.(task, comment, text) : null;
    res.status(201).json({ ...withAi(comment), message: asked ? `Commented on ${task.external_id}. The AI is looking into it` : `Commented on ${task.external_id}` });
  });

  // A comment on a task made in pm can be edited and deleted (it is pm's own; the other sources keep theirs at the source). Anyone who can sign in may.
  const nativeComment = async (req) => {
    const task = await findTask(req.params.id);
    if (task.source !== 'pm') fail(409, `Comments on ${providerLabels[task.source] || task.source} tasks are changed there, not in pm`);
    const comment = await store.getTaskComment(task.id, Number(req.params.comment)) || fail(404, 'Comment not found');
    return { task, comment };
  };
  v1.patch('/tasks/:id/comments/:comment', async (req, res) => {
    const { task, comment } = await nativeComment(req);
    const text = typeof req.body?.body === 'string' ? req.body.body.replace(/\r\n/g, '\n').trim() : fail(400, 'body must be the comment as text');
    if (!text) fail(400, 'A comment needs some text');
    if (text.length > commentLimit) fail(400, `Keep the comment under ${commentLimit.toLocaleString('en-US')} characters`);
    res.json({ ...withAi(await editNativeComment(task, comment.id, text, { store })), message: `Changed the comment on ${task.external_id}` });
  });
  v1.delete('/tasks/:id/comments/:comment', async (req, res) => {
    const { task, comment } = await nativeComment(req);
    await removeNativeComment(task, comment.id, { store });
    res.json({ id: String(comment.id), deleted: true, message: `Deleted the comment on ${task.external_id}` });
  });

  // How agents did over the last `days` (90 by default, 365 at most): runs by app, by model and by kind (a fresh start, a new thread,
  // a CI fix, a review answer), how many ended in a merged pull request, and the latest runs.
  v1.get('/agent-runs', async (req, res) => {
    const days = Math.min(Math.max(Math.trunc(Number(req.query.days)) || 90, 1), 365);
    const limit = Math.min(Math.max(Math.trunc(Number(req.query.limit)) || 30, 1), 200);
    // Opening a thread that was already there is not another try.
    const runs = (await store.listAgentRuns({ days })).map((run) => presentRun(run)).filter((run) => run.kind !== 'reopened');
    // The totals are of everything; `app`, `model` (`default`: none named), `kind` and `outcome` narrow the latest runs.
    const { app, model, kind, outcome } = req.query;
    const recent = runs.filter((run) => (!app || run.app === app) && (!model || (run.model || 'default') === model) && (!kind || run.kind === kind) && (!outcome || run.outcome === outcome));
    res.json({ ...statistics(runs, { days }), recent: recent.slice(0, limit) });
  });

  // The emails a task was made from or connected to (SDC-255), with the Google account each is in and the link that opens it where you chose
  // (`url`, and `opens_in`: see email-links.js).
  const emailsOf = async (task, userId) => {
    const emails = await store.listTaskEmails(task.id);
    if (!emails.length) return emails;
    const accounts = new Map((await store.listAccounts({ provider: 'google' })).map((account) => [Number(account.id), account.login]));
    const useOf = await googleUse(store, userId);
    return Promise.all(emails.map(async ({ message_id: messageId, ...email }) => {
      const account = accounts.get(email.account_id) ?? null;
      const client = useOf(email.account_id).email_client;
      // A mail app needs the Message-ID, which a connection made without one does not have yet.
      const id = messageId || (client !== 'web' ? await findMessageId(email) : null);
      const link = emailLink({ client, account, threadId: email.thread_id, messageId: id });
      return { ...email, account_label: account, url: link.url, opens_in: link.client };
    }));
  };
  /** Reads it from Gmail and keeps it; null when Gmail cannot say (the link then opens Gmail). */
  async function findMessageId(email) {
    try {
      const credential = emailAccounts(await credentialsNow()).ready.find((item) => Number(item.accountId) === email.account_id);
      if (!credential) return null;
      const id = newestMessageId(await gmail.getThread(credential.token, email.thread_id, { account: credential, fetch }));
      if (id) await store.setTaskEmailMessageId(email.id, id);
      return id;
    } catch {
      return null;
    }
  }
  v1.get('/tasks/:id', async (req, res) => {
    const task = await findTask(req.params.id);
    // Also the pull requests that name this task, what the agent last saw of its threads, and how it was wrapped up once its pull request merged.
    // `agent_response` is there only while the AI's answer to a research or design waits to be read: Decide shows it in full.
    const response = agentResponse(task, await store.latestAgentRun(task.id));
    res.json({ ...await taskForLaunch(task), schedule: presentSchedule(await store.getSchedule(task.id), task), ...(response && { agent_response: response }), pull_requests: await store.listLinkedPullRequests(task), thread_states: await store.listThreads(task.id), background_runs: await store.listBackgroundRuns(task.id), wrap_up: await store.getWrapUp(task.id), emails: may(req, 'email') ? await emailsOf(task, req.authUserId ?? null) : [] });
  });
  // A task's repeat (tasks made in pm) and the agent to start when it is due, together: { repeat?, show_days?, agent?, zone? }.
  // Neither a repeat nor an agent removes the schedule. Answers the task as GET /tasks/:id does.
  v1.put('/tasks/:id/schedule', async (req, res) => {
    const task = await findTask(req.params.id);
    await saveSchedule(store, task, scheduleInput(req.body), { userId: req.authUserId ?? null });
    const saved = await store.getTask(task.id);
    res.json({ ...await taskForLaunch(saved), schedule: presentSchedule(await store.getSchedule(task.id), saved) });
  });
  // The AI's research and design runs on the task alone (the page reads it every few seconds while one is open, to show its progress).
  v1.get('/tasks/:id/background-runs', async (req, res) => res.json(await store.listBackgroundRuns((await findTask(req.params.id)).id)));
  // Connects an agent thread that already exists (started in T3 Code, not by pm) to a task: `thread` is its id or its link. pm then follows it as
  // it does the ones it started: `pm agent` reads its state, its pull request and its screenshots, and a notification comes when it needs you.
  v1.post('/tasks/:id/threads', async (req, res) => {
    const task = await findTask(req.params.id);
    const given = text(req.body?.thread) || fail(400, 'Give the thread\'s id or link');
    const isLink = /^[a-z][a-z0-9+.-]*:\/\//i.test(given);
    // A link is T3's: .../threads/<environment>/<thread>, which the web app and the T3 Code app (t3code://) both use.
    if (isLink && !/\/threads\/[^/?#]+\/[^/?#]+\/?(?:[?#].*)?$/.test(given)) fail(400, 'That is not a T3 Code thread link: copy the thread\'s id or link from T3 Code');
    const threadId = isLink ? threadIdOf(given) : given;
    if (!/^[\w.:@-]{1,64}$/.test(threadId)) fail(400, 'That is not a thread id or link: copy it from T3 Code');
    if (isLink && given.length > 1000) fail(400, 'That link is too long');
    const thread = await store.addThread(task.id, { thread_id: threadId, link: isLink ? given : '' }) || fail(409, 'pm already follows that thread for this task');
    res.status(201).json({ ...thread, message: 'Connected the thread. The Mac helper will look at it shortly' });
  });
  // Disconnects a thread that was connected by hand (`id`: its row in the task's `thread_states`).
  v1.delete('/tasks/:id/threads/:thread', async (req, res) => {
    const task = await findTask(req.params.id);
    if (!await store.removeThread(task.id, Number(req.params.thread))) fail(404, 'That thread was not connected by hand');
    res.json({ id: Number(req.params.thread), removed: true });
  });
  // Where a task's pull request stands, live: what it is (who wrote it, its description and size, who reviews it), its checks, the review
  // threads still open, and what was asked for. `url` picks one of the task's pull requests (the one it is, the ones that name it, the
  // ones its agents opened); without it, the first. GitHub pull requests only: pm reads nothing else live.
  v1.get('/tasks/:id/pull-request', async (req, res) => {
    const task = await findTask(req.params.id);
    const url = text(req.query.url);
    if (!url) return res.json(await readPullRequest(await pullRequestOf(task), ({ repo, number, token }) => pullRequestDetails(repo, number, { token, fetch })));
    if (!(await pullRequestUrls(task)).includes(url)) fail(404, 'That is not one of this task\'s pull requests');
    const found = githubPullRequest(url) || fail(409, 'pm reads the details of GitHub pull requests only');
    res.json(await readPullRequest({ external_id: `${found.repo}#${found.number}`, project_id: task.project_id }, ({ repo, number, token }) => pullRequestDetails(repo, number, { token, fetch })));
  });
  /** Every pull request a task has: the task itself when it is one, the open ones that name it, and the ones its agents opened. */
  const pullRequestUrls = async (task) => {
    const urls = new Set((await store.listThreads(task.id)).flatMap((thread) => [thread.pr_url, ...(thread.pulls || []).map((pull) => pull.url)]).filter(Boolean));
    for (const pull of task.kind === 'pr' ? [task] : await store.listLinkedPullRequests(task)) if (pull.url) urls.add(pull.url);
    return [...urls];
  };
  // What a task's work left to look at (SDC-287): the screenshots and the links to other sites. For a ClickUp task, what is attached to it
  // at ClickUp (SDC-315: pictures, other files and links), read live. From each agent's thread, what it sent in its
  // last reply (kept by pm), and from each of the task's GitHub pull requests (the threads' and the ones that name it), what its description
  // and its GitHub artifacts hold, read live (GitHub signs a private repository's pictures for a few minutes). `problem` says why one of them could not be read.
  const taskArtifacts = async (task) => {
    const artifacts = [];
    let problem = null;
    if (task.source === 'clickup') {
      try {
        const from = { from: 'clickup', link: task.url || null, group: 'Attached in ClickUp' };
        artifacts.push(...(await readClickupTask(task)).map((item) => ({ ...item, ...from })));
      } catch (error) {
        problem = error.message;
      }
    }
    for (const thread of await store.listThreads(task.id)) {
      const from = { from: 'thread', link: thread.link || null, group: thread.title || 'Agent thread' };
      for (const image of thread.images || []) artifacts.push({ kind: 'image', ...image, ...from });
      for (const link of (thread.links || []).filter((item) => isArtifactLink(item.url, { own: ownHosts }))) artifacts.push({ kind: 'link', ...link, ...from });
    }
    for (const url of await pullRequestUrls(task)) {
      const found = githubPullRequest(url);
      if (!found) continue;
      try {
        const read = await readPullRequest({ external_id: `${found.repo}#${found.number}`, project_id: task.project_id }, ({ repo, number, token }) => readPullArtifacts(repo, number, { token, fetch, own: ownHosts }));
        const from = { from: 'pull_request', link: url, group: `Pull request #${found.number}` };
        for (const picture of read.pictures) {
          if (!isRepeatPicture(picture, artifacts.filter((item) => item.kind === 'image'))) artifacts.push({ kind: 'image', ...picture, ...from });
        }
        for (const link of read.links) artifacts.push({ kind: 'link', ...link, ...from });
        if (read.problem) problem = read.problem;
      } catch (error) {
        problem = error.message;
      }
    }
    // A link the agent gave in more than one place is one artifact.
    const seen = new Set();
    const kept = artifacts.filter((item) => item.kind === 'image' || !seen.has(item.url) && seen.add(item.url));
    // `document` only told the pictures apart.
    return { artifacts: kept.map(({ document, ...item }) => item), problem };
  };
  v1.get('/tasks/:id/artifacts', async (req, res) => res.json(await taskArtifacts(await findTask(req.params.id))));
  // The screenshots alone, as the apps before artifacts read them.
  v1.get('/tasks/:id/pictures', async (req, res) => {
    const { artifacts, problem } = await taskArtifacts(await findTask(req.params.id));
    res.json({ pictures: artifacts.filter((item) => item.kind === 'image').map(({ kind, group, ...picture }) => picture), problem });
  });
  /** The prompt that sends an agent back to the task's pull request: to fix its checks (fix_ci) or answer its review (address_review). */
  // The follow-up prompt as text, to copy.
  v1.get('/tasks/:id/pull-request/prompt', async (req, res) => res.json({ kind: req.query.kind, prompt: await followUpFor(await findTask(req.params.id), req.query.kind) }));
  // Runs the pull request's failed checks again.
  v1.post('/tasks/:id/pull-request/rerun', async (req, res) => {
    const pull = await pullRequestOf(await findTask(req.params.id));
    const suites = await readPullRequest(pull, async ({ repo, number, token }) => rerunFailedChecks(await pullRequestDetails(repo, number, { token, fetch }), { token, fetch }));
    if (suites) sync({ sources: ['github'], projectIds: pull.project_id ? [pull.project_id] : null }).catch(() => {});
    res.json({ rerun: suites, message: suites ? `Asked GitHub to run ${suites === 1 ? 'the failed checks' : `${suites} failed check suites`} again` : 'No check is failing, so nothing was run again' });
  });
  // Deletes a task at its source (Linear, ClickUp, Jira) and from pm. GitHub cannot delete issues through its API, so there the issue is
  // closed as not planned instead. Pull requests are left alone. Nothing can be undone from here: the clients ask first.
  v1.delete('/tasks/:id', async (req, res) => {
    const task = await findTask(req.params.id);
    if (task.kind === 'pr') fail(409, 'Pull requests are closed or merged on GitHub, not deleted');
    const atSource = (write) => writeAtSource(task, write);
    if (task.source === 'github') {
      const result = await atSource((token, credential) => writers.github(task, 'dropped', { token, credential, fetch }));
      await store.updateTask(task.id, { status: String(result.status).slice(0, 64), state: stateForStatus.dropped });
      sync(refreshOf(task)).catch(() => {});
      return res.json({ id: task.id, deleted: false, dropped: true, message: `GitHub cannot delete issues, so ${task.external_id} was closed as not planned` });
    }
    const remove = deleters[task.source] || fail(409, `pm can't delete ${providerLabels[task.source] || task.source} tasks`);
    const result = await atSource((token, credential) => remove(task, { token, credential, fetch }));
    await store.deleteTask(task.id);
    res.json({ id: task.id, deleted: true, dropped: false, message: result.message });
  });
  // Changes one task as the body says (PATCH /tasks/:id, and each task of POST /tasks/batch): what it did, or the error it failed with.
  const changeTask = async (task, body, { actor = null } = {}) => {
    if (body.focus !== undefined) await store.updateTask(task.id, { focus: Boolean(body.focus) });
    // Said you have seen that someone assigned it to you: it is no longer listed as new.
    if (body.assignment_seen === true) await store.acknowledgeAssignment(task.id);
    // A day pm keeps for the task, to plan around; it never changes at the source.
    if (body.planned_for !== undefined) {
      if (body.planned_for !== null && !/^\d{4}-\d{2}-\d{2}$/.test(body.planned_for)) fail(400, 'planned_for must be a day like 2026-12-31, or null to clear it');
      // Planned early, a task that was not showing yet shows.
      await store.updateTask(task.id, { planned_for: body.planned_for, ...(body.planned_for && { show_on: null }) });
    }
    // How long it is expected to take, in minutes (null clears it): pm's own, so it never changes at the source. The planner prefers it over the source's.
    if (body.estimate_minutes !== undefined) {
      const estimate = estimateInput(body.estimate_minutes);
      if (estimate.error) fail(400, estimate.error);
      await store.updateTask(task.id, { estimate_minutes: estimate.minutes });
    }
    // Snoozing sets a task aside until a day (YYYY-MM-DD), or wakes it now (null). `snooze_at` (a moment, ISO 8601) makes it come back then, at a time of
    // day, with `snooze` its day where the person is. pm's own: nothing is written at the source.
    if (body.snooze !== undefined) {
      if (body.snooze !== null && !/^\d{4}-\d{2}-\d{2}$/.test(body.snooze)) fail(400, 'snooze must be a day like 2026-12-31, or null to wake the task');
      const at = snoozeMoment(body.snooze_at);
      if (at && body.snooze === null) fail(400, 'snooze_at is for a snooze, not for waking a task');
      if (task.state === 'done') fail(409, 'A finished task cannot be snoozed');
      if (body.snooze === null) {
        if (!task.snoozed) fail(409, 'Only a snoozed task can be woken');
        await store.updateTask(task.id, clearedHold);
      } else {
        await store.updateTask(task.id, { hold: 'waiting', hold_status: task.status, hold_note: null, hold_since: new Date().toISOString(), follow_up_on: body.snooze, snoozed: true, snoozed_until: at });
      }
    }
    const atSource = (write) => writeAtSource(task, write);
    let message = null;
    if (body.status !== undefined) {
      if (!taskStatuses.includes(body.status)) fail(400, `status must be one of ${taskStatuses.join(', ')}`);
      // GitHub, ClickUp, Linear and Jira: changed at the source.
      const write = writers[task.source] || fail(409, `pm only reads ${providerLabels[task.source] || task.source} tasks: it can't start, finish or change them`);
      // Check what pm keeps before writing at the source, so a bad value cannot leave the ticket moved and pm unchanged.
      const waitingOn = body.status === 'waiting' ? holdNote(body.waiting_on, task.hold_note) : null;
      const followUpOn = body.status === 'waiting' ? followUp(body.follow_up_on, task.follow_up_on) : null;
      // `waiting_since` puts back how long a task had waited, when an undo marks it waiting again.
      const since = body.status === 'waiting' && body.waiting_since ? pastMoment(body.waiting_since) : null;
      // In review or waiting is a mark on an open task: a finished one is reopened at its source first, or a source with no such status would leave it closed.
      let target = task;
      if (holdKinds.includes(body.status) && task.state === 'done') {
        const reopened = await atSource((token, credential) => write(task, 'open', { token, credential, fetch }));
        await store.updateTask(task.id, { status: keptStatus('open', reopened.status), state: stateForStatus.open, ...clearedHold });
        target = await store.getTask(task.id);
      }
      const result = await writeAtSource(target, (token, credential) => write(target, body.status, { token, credential, fetch }));
      if (holdKinds.includes(body.status)) {
        // In review or waiting: the source's own status where it has one, else only pm's mark. The mark remembers the status it was made with.
        const kept = result.pmOnly ? {} : { status: String(result.status).slice(0, 64), state: stateForStatus.in_progress };
        const again = holdOf(task) === body.status && task.hold_since;
        await store.updateTask(task.id, {
          ...kept, snoozed: false, snoozed_until: null, hold: body.status, hold_status: result.pmOnly ? target.status : kept.status, hold_since: since ?? (again ? task.hold_since : new Date().toISOString()),
          hold_note: waitingOn, follow_up_on: followUpOn
        });
      } else {
        // Anything else (start, done, reopen, drop) ends the mark.
        // Starting a task that lives in pm assigns it to whoever starts it, as starting one at a source does.
        const assigned = task.source === 'pm' && body.status === 'in_progress' && actor && !(task.assignees || []).includes(actor) ? { assignees: [...(task.assignees || []), actor] } : {};
        await store.updateTask(task.id, { status: keptStatus(body.status, result.status), state: stateForStatus[body.status], ...clearedHold, ...assigned, show_on: null });
        if (task.source === 'pm' && ['done', 'dropped'].includes(body.status)) await releaseBlocked(store, task);
        // Closing a task by hand counts as wrapping it up (Merged, to wrap up).
        if (body.status === 'done') await wrapUpOnClose(store, task);
      }
      message = result.message;
      // Finished or dropped, a task of a series makes the next one.
      if (['done', 'dropped'].includes(body.status)) {
        const next = await afterFinish(task.id);
        if (next) message = `${message}. Next: ${next.external_id}, due ${next.due_date}`;
      }
      sync(refreshOf(task)).catch(() => {});
    } else if (body.waiting_on !== undefined || body.follow_up_on !== undefined || body.wait_again !== undefined) {
      // Who a waiting task is waiting on, or the day to follow up: pm's own, nothing at the source.
      if (holdOf(task) !== 'waiting') fail(409, 'Only a waiting task has someone it waits on or a day to follow up');
      // `wait_again` (with the new follow-up day): the reply was read and the wait goes on, so it counts from now and the reply is no longer new.
      if (body.wait_again !== undefined && (body.wait_again !== true || typeof body.follow_up_on !== 'string')) fail(400, 'wait_again is true, with the follow_up_on day to wait until');
      await store.updateTask(task.id, {
        hold: 'waiting', ...(!task.hold && { hold_status: task.status }), hold_since: body.wait_again || !task.hold_since ? new Date().toISOString() : task.hold_since,
        ...(body.waiting_on !== undefined && { hold_note: holdNote(body.waiting_on, null) }), ...(body.follow_up_on !== undefined && { follow_up_on: followUp(body.follow_up_on, null) })
      });
    }
    // The due date (YYYY-MM-DD, or null to clear it) is the source's, so it is changed there: ClickUp, Linear and Jira.
    if (body.due_date !== undefined) {
      const due = dueDateInput(body.due_date);
      if (due.error) fail(400, due.error);
      if (task.source === 'github') fail(409, 'GitHub issues have no due date of their own (a milestone has one). Set it on the milestone at GitHub');
      const write = dueWriters[task.source] || fail(409, `pm can't change the due date of ${task.source} tasks`);
      if (task.kind === 'pr') fail(409, 'Pull requests have no due date');
      const held = await store.getSchedule(task.id);
      if (held?.repeat && !due.day) fail(409, 'A repeating task needs a due date. Turn off repeat first');
      await atSource((token, credential) => write(task, due.day, { token, credential, fetch }));
      await store.updateTask(task.id, { due_date: due.day });
      await dueChanged(store, task, due.day);
      message = due.day ? `Due ${task.external_id} on ${due.day}` : `Cleared the due date of ${task.external_id}`;
      sync(refreshOf(task)).catch(() => {});
    }
    // The priority (urgent, high, medium, low or none/null) is the source's, so it is changed there: ClickUp, Linear and Jira.
    if (body.priority !== undefined) {
      const level = priorityInput(body.priority) || fail(400, `priority must be one of ${priorityLevels.join(', ')}`);
      const sourceName = providerLabels[task.source] || task.source;
      if (task.source === 'github') fail(409, 'GitHub issues have no priority. Use a label there');
      const write = priorityWriters[task.source] || fail(409, `pm can't change the priority of ${sourceName} tasks`);
      if (task.kind === 'pr') fail(409, 'Pull requests have no priority');
      if (!priorityChoices[task.source].includes(level)) fail(409, `${sourceName} tasks always have a priority: choose ${priorityChoices[task.source].join(', ')}`);
      await atSource((token, credential) => write(task, level, { token, credential, fetch }));
      await store.updateTask(task.id, { priority: priorityNames[level] });
      message = level === 'none' ? `Cleared the priority of ${task.external_id}` : `Set the priority of ${task.external_id} to ${priorityNames[level]}`;
      sync(refreshOf(task)).catch(() => {});
    }
    // The title is the source's, so it is changed there: GitHub, ClickUp, Linear and Jira. The same title is no change.
    if (body.title !== undefined) {
      if (typeof body.title !== 'string' || !body.title.trim()) fail(400, 'The title cannot be empty');
      const title = body.title.replace(/\s+/g, ' ').trim();
      if (title.length > 1024) fail(400, 'Keep the title under 1,024 characters');
      if (title !== task.title) {
        const write = titleWriters[task.source] || fail(409, `pm can't change the title of ${providerLabels[task.source] || task.source} tasks`);
        await atSource((token, credential) => write(task, title, { token, credential, fetch }));
        await store.updateTask(task.id, { title });
        message = `Renamed ${task.external_id}`;
        sync(refreshOf(task)).catch(() => {});
      }
    }
    // The description, as Markdown, is the source's too: GitHub, ClickUp and Linear (Jira keeps its own document format).
    if (body.body !== undefined) {
      if (body.body !== null && typeof body.body !== 'string') fail(400, 'body must be the description as text, or null to clear it');
      const text = (body.body ?? '').replace(/\r\n/g, '\n');
      if (text.length > 100_000) fail(400, 'Keep the description under 100,000 characters');
      const write = bodyWriters[task.source] || fail(409, `pm can't change the description of ${providerLabels[task.source] || task.source} tasks`);
      await atSource((token, credential) => write(task, text, { token, credential, fetch }));
      await store.updateTask(task.id, { body: text.trim() ? text : null });
      message = `Changed the description of ${task.external_id}`;
      sync(refreshOf(task)).catch(() => {});
    }
    // Becoming a subtask of another task of the same source and project (GitHub, ClickUp, Linear): done at the source.
    if (body.parent_id !== undefined) {
      const parent = await findTask(body.parent_id ?? fail(400, 'Choose the task to make this a subtask of'));
      const sourceName = providerLabels[task.source] || task.source;
      if (task.kind === 'pr' || parent.kind === 'pr') fail(409, 'Pull requests have no subtasks');
      const write = parentWriters[task.source] || fail(409, `pm can't make ${sourceName} tasks into subtasks`);
      if (parent.id === task.id) fail(409, 'A task cannot be a subtask of itself');
      if (parent.source !== task.source) fail(409, `A subtask stays with its parent: choose another ${sourceName} task`);
      if (!task.project_id || parent.project_id !== task.project_id) fail(409, 'A subtask stays in its parent\'s project: choose a task from the same project');
      if (task.parent_key && task.parent_key === parent.external_key) fail(409, `${task.external_id} is already a subtask of ${parent.external_id}`);
      // Not under one of its own subtasks, however deep.
      for (let above = parent, steps = 0; above && steps < 50; steps += 1) {
        if (above.id === task.id) fail(409, `${parent.external_id} is a subtask of ${task.external_id}, so it cannot be the other way around`);
        above = above.parent_id ? await store.getTask(above.parent_id) : null;
      }
      await atSource((token, credential) => write(task, parent, { token, credential, fetch }));
      await store.setTaskParent(task.id, parent);
      message = `Made ${task.external_id} a subtask of ${parent.external_id}`;
      sync(refreshOf(task)).catch(() => {});
    }
    // Moving to another project changes where the task is at its source, so the next sync keeps it there (Linear only).
    const projectRef = body.project_id ?? body.project;
    if (projectRef !== undefined) {
      const target = await findProject(projectRef ?? fail(400, 'Choose the project to move the task to'));
      if (target.id === task.project_id) fail(409, `${task.external_id} is already in ${target.name}`);
      if (task.kind === 'pr') fail(409, 'Pull requests stay where they are');
      const move = moveWriters[task.source] || fail(409, `pm can only move Linear tasks and tasks made in pm to another project. ${providerLabels[task.source] || task.source} tasks stay where they were made`);
      const place = task.source === 'pm' ? target : linearTargetOf(target) || fail(409, `${target.name} does not follow a Linear project or team yet. Connect one in the project's settings`);
      const result = await atSource((token, credential) => move(task, place, { token, credential, fetch }));
      await store.moveTask(task.id, { client_id: target.client_id, project_id: target.id, scope: `${task.source}:project:${target.id}`, ...result });
      message = `Moved ${result.external_id ?? task.external_id} to ${target.name}`;
      sync(refreshOf(task, target.id)).catch(() => {});
    }
    // The labels, who has it and what blocks it are kept by pm for a task made in pm; the other sources keep their own.
    if (body.labels !== undefined || body.assignees !== undefined || body.blocked_by !== undefined) {
      if (task.source !== 'pm') fail(409, `pm can't change the labels, assignees or blockers of ${providerLabels[task.source] || task.source} tasks`);
      const lists = nativeListsInput(body);
      if (body.blocked_by !== undefined) {
        if (!Array.isArray(body.blocked_by) || body.blocked_by.length > 20) fail(400, 'blocked_by must be a list of at most 20 task ids');
        const blockers = [];
        for (const id of new Set(body.blocked_by)) {
          const blocker = await findTask(id);
          if (blocker.id === task.id) fail(409, 'A task cannot be blocked by itself');
          if (blocker.source !== 'pm') fail(409, `${blocker.external_id} is not a task made in pm, so it cannot block this one`);
          if (blocker.state !== 'done') blockers.push({ id: blocker.external_id, title: blocker.title });
        }
        lists.blocked_by = blockers;
      }
      await store.updateTask(task.id, lists);
      message = message || `Changed ${task.external_id}`;
    }
    // What changed a task made in pm is when it was last touched, as a source's own update time says it for the others.
    if (task.source === 'pm' && ['status', 'due_date', 'priority', 'title', 'body', 'parent_id', 'project', 'project_id', 'labels', 'assignees', 'blocked_by'].some((field) => body[field] !== undefined)) {
      await store.updateTask(task.id, { source_updated_at: new Date().toISOString() });
    }
    const updated = await store.getTask(task.id);
    return updated ? { ...updated, ...(message && { message }) } : { ...task, deleted: true };
  };
  v1.patch('/tasks/:id', async (req, res) => res.json(await changeTask(await findTask(req.params.id), req.body || {}, { actor: await actorNameOf(store, req.authUserId) })));
  // Changes many tasks at once: { ids, action, ... }, the action naming what to do to each, with the same fields PATCH /tasks/:id takes.
  // Each task is changed as PATCH would change it, one after the other, and each answers for itself, so one the source refuses is shown
  // without stopping the rest. The answer is 200 when the request was sound, whatever became of each task.
  v1.post('/tasks/batch', async (req, res) => {
    const body = req.body || {};
    const ids = body.ids;
    if (!Array.isArray(ids) || !ids.length || !ids.every((id) => Number.isInteger(id) && id > 0)) fail(400, 'ids is required: a list of task ids');
    if (ids.length > batchLimit) fail(400, `Change at most ${batchLimit} tasks at a time`);
    const patch = batchPatch(body);
    const actor = await actorNameOf(store, req.authUserId);
    const results = [];
    for (const id of new Set(ids)) {
      try {
        const task = await findTask(id);
        const updated = await changeTask(task, patch, { actor });
        results.push({ id, ok: true, task: updated, message: updated.message || null });
      } catch (error) {
        results.push({ id, ok: false, status: error.status || 500, error: error.status ? error.message : 'Could not change the task' });
      }
    }
    const succeeded = results.filter((result) => result.ok).length;
    res.json({ action: body.action, total: results.length, succeeded, failed: results.length - succeeded, results });
  });
  // Where a project's new tasks can go (its repository, ClickUp lists, Linear teams and projects), the first being the default,
  // and `assignees`: who "me" is at each of those sources (the login of the account that makes the task).
  v1.get('/projects/:ref/destinations', async (req, res) => {
    const project = await findProject(req.params.ref);
    const credentials = await credentialsNow();
    const found = await destinationsFor(project, credentials, { fetch });
    const me = await actorNameOf(store, req.authUserId);
    res.json({ ...found, assignees: { ...await assigneesFor(project, found.destinations, credentials, { fetch }), ...(me && { pm: me }) } });
  });
  // Makes a task at its source: { project, title, body?, due_date?, priority? (urgent, high, medium or low: ClickUp and Linear), estimate_minutes? (pm's own), destination?: { source, kind, id } or just source? (the project's first place there: pm, github, clickup or linear), assign_to_me? (default true) }, or, with `parent_id` (instead of project and destination), a subtask of that task.
  // Without a destination, the project's first is used (pm, then Linear, ClickUp, GitHub). due_date (YYYY-MM-DD) is for pm, ClickUp and Linear. The new task is added to pm straight away.
  v1.post('/tasks', async (req, res) => {
    const body = req.body || {};
    const title = newTaskTitle(body.title);
    if (!title) fail(400, 'A task needs a title');
    if (title.length > 500) fail(400, 'Keep the title under 500 characters');
    const due = dueDateInput(body.due_date);
    if (due.error) fail(400, due.error);
    const estimate = estimateInput(body.estimate_minutes);
    if (estimate.error) fail(400, estimate.error);
    const actor = await actorNameOf(store, req.authUserId);
    // A priority (urgent, high, medium or low) is set at the source once the task is made, where the source has one: ClickUp and Linear.
    const priority = body.priority === undefined || body.priority === null ? null : priorityInput(body.priority) || fail(400, `priority must be one of ${priorityLevels.join(', ')}`);
    const setPriority = async (source, externalId) => {
      if (!priority || priority === 'none' || !priorityWriters[source] || !priorityChoices[source].includes(priority)) return '';
      try {
        const saved = await store.getTaskByExternalId(source, externalId);
        await writeAtSource(saved, (token, credential) => priorityWriters[source](saved, priority, { token, credential, fetch }));
        await store.updateTask(saved.id, { priority: priorityNames[priority] });
        return '';
      } catch (error) {
        // The task is made; only its priority is not.
        return `, but its priority was not set: ${error.message}`;
      }
    };
    // Made inside another task (`parent_id`): it goes where the parent is, at the same source, in the parent's project.
    if (body.parent_id !== undefined && body.parent_id !== null) {
      const parent = await findTask(body.parent_id);
      if (parent.kind === 'pr') fail(409, 'Pull requests have no subtasks');
      if (!parentWriters[parent.source]) fail(409, `pm can't make subtasks in ${providerLabels[parent.source] || parent.source}`);
      if (due.day && parent.source === 'github') fail(400, 'GitHub issues have no due date. Leave it empty, or make the subtask in pm, ClickUp or Linear');
      const home = parent.project_id ? await findProject(parent.project_id) : fail(409, 'The task is not in a project, so a subtask cannot be made under it');
      const made = await createSubtask(home, parent, { title, body: String(body.body ?? '').trim() || null, assignToMe: body.assign_to_me !== false, dueDate: due.day }, await credentialsNow(), { fetch, store, actor })
        .catch((error) => fail([400, 409].includes(error.status) ? error.status : 502, error.message));
      const kept = await store.upsertTask({ ...made, client_id: parent.client_id, project_id: home.id, source: parent.source, scope: parent.scope, parent_external_id: parent.external_id, parent_title: parent.title, seen_at: sqlTime() }, { quiet: true });
      if (estimate.minutes) await store.updateTask(kept.id, { estimate_minutes: estimate.minutes });
      const unset = await setPriority(parent.source, made.external_id);
      sync(refreshOf(parent)).catch(() => {});
      return res.status(201).json({ ...await store.getTaskByExternalId(parent.source, made.external_id), message: `Created ${made.external_id} under ${parent.external_id}${unset}` });
    }
    const project = await findProject(body.project_id ?? body.project ?? fail(400, 'Choose a project'));
    const credentials = await credentialsNow();
    const { destinations, problems } = await destinationsFor(project, credentials, { fetch });
    if (!destinations.length) fail(409, problems[0] || `${project.name} has nowhere to make tasks yet`);
    const wanted = body.destination;
    // `source` alone (pm, github, clickup or linear) is the project's first place at that source, for callers that do not list the places.
    const wantedSource = body.source === undefined || body.source === null || body.source === '' ? null : String(body.source);
    const destination = wanted
      ? destinations.find((item) => item.source === wanted.source && item.kind === wanted.kind && String(item.id) === String(wanted.id)) || fail(400, 'That is not one of this project\'s destinations')
      : wantedSource
        ? destinations.find((item) => item.source === wantedSource) || fail(400, `${project.name} does not follow anything at ${wantedSource} to make a task in`)
        : destinations[0];
    if (due.day && destination.source === 'github') fail(400, 'GitHub issues have no due date. Leave it empty, or make the task in pm, ClickUp or Linear');
    // Checked before the task is made, so a repeat or an agent that cannot be kept leaves nothing behind.
    const schedule = body.schedule ? scheduleInput(body.schedule) : null;
    if (schedule) {
      await checkSchedule(store, { source: destination.source, kind: 'task' }, project, schedule);
      if (schedule.agent && !schedule.repeat && !due.day) fail(409, 'Set a due date first, so the agent has a day to run');
      if (schedule.repeat && !due.day) due.day = dayOf(Date.now(), schedule.zone);
    }
    // The New Task form's pull request and merge boxes: kept for this task only when they differ from what the project would do.
    for (const field of ['open_pr', 'auto_merge']) if (body[field] !== undefined && typeof body[field] !== 'boolean') fail(400, `${field} must be true or false`);
    const created = await createTask(project, destination, { title, body: String(body.body ?? '').trim() || null, assignToMe: body.assign_to_me !== false, dueDate: due.day }, credentials, { fetch, store, actor })
      .catch((error) => fail([400, 409].includes(error.status) ? error.status : 502, error.message));
    const saved = await store.upsertTask({ ...created, client_id: project.client_id, project_id: project.id, source: destination.source, scope: scopeFor(project, destination), seen_at: sqlTime() }, { quiet: true });
    const clientOpensPr = project.client_auto_pr ?? (await findClient(project.client_slug)).auto_pr;
    const choices = {
      ...(body.open_pr !== undefined && body.open_pr !== Boolean(project.auto_pr ?? clientOpensPr) && { open_pr_override: body.open_pr }),
      ...(body.auto_merge !== undefined && body.auto_merge !== Boolean(project.auto_merge) && { auto_merge_override: body.auto_merge })
    };
    if (estimate.minutes) choices.estimate_minutes = estimate.minutes;
    if (Object.keys(choices).length) await store.updateTask(saved.id, choices);
    const unset = await setPriority(destination.source, created.external_id);
    if (schedule) await saveSchedule(store, await store.getTask(saved.id), schedule, { userId: req.authUserId ?? null });
    sync({ sources: [destination.source], projectIds: [project.id] }).catch(() => {});
    const made = await store.getTaskByExternalId(destination.source, created.external_id);
    res.status(201).json({ ...made, message: `Created ${created.external_id} in ${destination.source === 'pm' ? destination.name : destination.label.replace(/^[^:]+: /, '')}${made.show_on ? `, showing ${made.show_on}` : ''}${unset}` });
  });
  // What the Workflows change tasks with: the same as PATCH /tasks/:id, so a task is changed one way wherever the change starts.
  return { changeTask };
}
