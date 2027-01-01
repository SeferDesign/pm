import { aiReviewRoutes, findingsSender } from './ai-review.js';
import { createAutoFix } from '../auto-fix.js';
import { agentApps, defaultAgentApp, defaultResearchApp, launchActions, researchApps, sqlTime } from '../db/store.js';
import { progressKept } from '../db/store/shared.js';
import { createSearchIndex } from '../search-index.js';
import { listBizClients } from '../biz.js';
import { slugify } from '../sources/markdown.js';
import { observeAgent, observeLaunchFailed } from '../notifications/observe.js';
import { planningRoutes } from '../planning/routes.js';
import { providerLabels, readWithCredentials } from '../accounts.js';
import { refreshOf, sourceNames } from '../sync.js';
import { clearedHold } from '../holds.js';
import { finishesOnMerge, finishTask, movesToReview, moveToReview, newlyMerged } from '../review-on-merge.js';
import { createMergeRetries } from '../merge-retries.js';
import { hasMerged } from '../wrap-up.js';
import { stateForStatus, writers } from '../writes.js';
import { demoData, readOnlySources } from '../read-only.js';
import { apiLevel, minClientLevel } from '../client-level.js';
import { branchFor, promptWithComment } from '../launch.js';
import { commentWriters } from '../comments.js';
import { finishResearch, researchPrompt, researchReplyPrompt } from '../research.js';
import { createOvernight, holdGuide, reviewGuide } from '../overnight.js';
import { overnightRoutes } from './overnight.js';
import { dayTimelineRoutes } from './day-timeline.js';
import { designPrompt, designReplyPrompt, readDesignTools } from '../design.js';
import { createResearchReplies } from '../research-replies.js';
import { readPreferences } from '../preferences.js';
import { threadImages } from '../images.js';
import { threadLinks } from '../artifact-links.js';
import { decisionFrom } from '../decisions.js';
import { threadPulls } from '../thread-pulls.js';
import { taskForBranch } from '../thread-adopt.js';
import { maxHoldSeconds } from '../launch-wait.js';
import { fail, presentPick, text } from './inputs.js';

const maxSkills = 500;
const maxMessage = 20_000;
const maxComment = 20_000;
const maxRecentSkills = 5;
/** The most of an agent's reply to a message that pm keeps. */
const maxReply = 50_000;
/** What a skill is called: `name`, or `plugin:name`. */
const skillName = /^[A-Za-z0-9][\w.:-]*$/;

/** Where an update installs: the Mac app, or the iPhone (and iPad) app. */
export const updateTargets = ['mac', 'iphone'];
/** What an update ended as: `installed`, or `needs_switch` (the repository is on `branch`, not main, and the person has to say it may be switched). */
const updateOutput = (output) => {
  const state = ['installed', 'needs_switch'].includes(output?.state) ? output.state : null;
  return state ? { state, branch: text(output.branch)?.slice(0, 255) ?? null } : null;
};

/** What the agent said to a message that waited for it: how the run ended, its reply and its error. Null when there is none. */
const messageReply = (output) => {
  const status = text(output?.status);
  if (!status) return null;
  return { status: status.slice(0, 40), reply: text(output.reply)?.slice(0, maxReply) ?? null, error: text(output.error)?.slice(0, 4000) ?? null };
};

/** A count of files or commits as a whole number, at most what the column holds. */
const workCount = (value) => Math.min(Math.max(Math.trunc(Number(value)) || 0, 0), 65_535);

/** An ISO time from `pm agent` as a UTC DATETIME ("2026-12-15 14:56:56"), or null when it is not one. */
const validTime = (value) => {
  const at = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isNaN(at) ? null : new Date(at).toISOString().slice(0, 19).replace('T', ' ');
};

// What a client shows of a task's threads, to tell a report that changed something from a repeat: not when pm last looked, and the
// time a thread has been as it is only to the minute (the apps show no finer, and a working thread moves it all the time).
const shownThreads = (threads) => JSON.stringify(threads.map(({ checked_at: _, status_since: since, ...thread }) => ({ ...thread, since: since && Math.floor(Date.parse(since) / 60_000) })));

// `pm agent` names the machine it runs on in `X-PM-Host`.
const takenOver = (req, launch) => Boolean(launch.claimed_by && req.get('x-pm-host') && req.get('x-pm-host') !== launch.claimed_by);

export function systemRoutes({ afterFinish = async () => null, agentStatus, credentialsNow, fetch, findClient, findProject, findTask, followUpFor, aiReviews, google, latestRelease, oauth, pulse, store, sync, taskForLaunch, v1, writeAtSource }) {
  // For work a standby can do too, "online" is either agent.
  const aiAgentStatus = async () => { const status = await agentStatus(); return { ...status, online: status.ai_online }; };
  // ------------------------------------------------------------------------------------------------------------- biz
  //
  // Optional: with a Biz account connected (Accounts), pm lists Biz's clients and ties pm clients to them. Linking only
  // records Biz's client id on the pm client; nothing is ever written to Biz.

  const bizSuggestion = (bizClient, unlinked) => unlinked.find((client) => client.slug === slugify(bizClient.name) || client.name.toLowerCase() === String(bizClient.name).toLowerCase()) ?? null;
  async function bizClients() {
    const credentials = await credentialsNow();
    if (!credentials.biz.length) return { connected: false, clients: [] };
    const found = await readWithCredentials(credentials.biz, (token) => listBizClients(token, { oauth, fetch }), { what: 'Biz' }).catch((error) => fail(502, error.message));
    const ours = await store.listClients({ status: 'all' });
    const linked = new Map(ours.filter((client) => client.biz_client_id).map((client) => [client.biz_client_id, client]));
    const unlinked = ours.filter((client) => !client.biz_client_id);
    return {
      connected: true,
      clients: found.map((bizClient) => {
        const own = linked.get(bizClient.id);
        const suggested = own ? null : bizSuggestion(bizClient, unlinked);
        return { ...bizClient, client: own ? { slug: own.slug, name: own.name } : null, suggested: suggested ? { slug: suggested.slug, name: suggested.name } : null };
      })
    };
  }
  v1.get('/biz/clients', async (req, res) => res.json(await bizClients()));
  // Creates a pm client for each Biz client that has none (`ids` picks some), or links it to the pm client with the same
  // name when there is one.
  v1.post('/biz/import', async (req, res) => {
    const { connected, clients } = await bizClients();
    if (!connected) fail(409, 'Connect Biz under Accounts first');
    const wanted = Array.isArray(req.body?.ids) ? new Set(req.body.ids.map(String)) : null;
    const unlinked = (await store.listClients({ status: 'all' })).filter((client) => !client.biz_client_id);
    const created = [];
    const linked = [];
    for (const bizClient of clients.filter((item) => !item.client && (!wanted || wanted.has(item.id)))) {
      const match = bizSuggestion(bizClient, unlinked);
      if (match) {
        unlinked.splice(unlinked.indexOf(match), 1);
        linked.push(await store.updateClient(match.id, { biz_client_id: bizClient.id }));
        continue;
      }
      let slug = slugify(bizClient.name) || 'client';
      for (let suffix = 2; await store.getClient(slug); suffix += 1) slug = `${slugify(bizClient.name) || 'client'}-${suffix}`;
      created.push(await store.createClient({ slug, name: bizClient.name, biz_client_id: bizClient.id }));
    }
    res.json({ created, linked });
  });
  v1.use(planningRoutes({ store, credentialsNow, fetch, google, agentStatus }));
  // ---------------------------------------------------------------------------------------------------------- search
  //
  // One box for everything: tasks (title, id, section), and projects and clients (name).

  // Searching reads an index kept in memory (search-index.js), made again after a sync or a write, not the database on every
  // keystroke.
  const searchIndex = createSearchIndex({ store, pulse });
  v1.get('/search', async (req, res) => {
    const q = text(req.query.q);
    if (!q || q.length < 2) return res.json({ tasks: [], projects: [], clients: [] });
    return res.json(await searchIndex.search(q));
  });
  // ------------------------------------------------------------------------------------------------------------ sync

  v1.get('/sync', async (req, res) => res.json(await store.listSyncRuns()));
  // What an app polls while it is open: `version` changes whenever something it shows did, so it reads again only then.
  // `?viewing=1` says it is on screen, which makes the timed sync (and `pm agent`) work faster while someone is looking.
  // With `since` (the version it last had) and `wait` (seconds, 25 at most) the answer is held until the version moves, so an app hears of
  // a change at once without asking every few seconds. `long_poll: true` says the server does that; an older one answers every time.
  v1.get('/pulse', async (req, res) => {
    const viewing = req.query.viewing === '1';
    if (viewing) pulse.view();
    // `?task=<id>`: that task's page is on screen (said again every 30 seconds or so while it is).
    const task = Number(req.query.task);
    if (Number.isInteger(task) && task > 0) pulse.viewTask(task);
    const since = text(req.query.since);
    const seconds = Math.min(Math.max(Number(req.query.wait) || 0, 0), maxHoldSeconds);
    if (since && seconds) {
      const gone = new AbortController();
      res.on('close', () => gone.abort());
      await pulse.changedSince(since, { seconds, signal: gone.signal });
      if (gone.signal.aborted) return;
      // Someone who has been holding the line is still looking.
      if (viewing) pulse.view();
    }
    // The levels ride along because the apps ask this every few seconds anyway (see client-level.js).
    // And the newest release, so a build that is behind it can say so (release.js). Only a screen that is open (`viewing`) makes the
    // server read it again, so nothing asks GitHub for a Mac that is asleep or an app that is closed.
    res.json({ version: pulse.version(), long_poll: true, viewing: pulse.viewing(), synced_at: pulse.syncedAt(), api_level: apiLevel, min_client_level: minClientLevel, latest_release: latestRelease.current({ refresh: viewing }),
      // Whether this server only reads from the sources (read-only.js), so a client can say so.
      ...(readOnlySources() && { sources_read_only: true }), ...(demoData() && { demo_data: true }) });
  });
  // Someone clicked the release number to ask for a newer one: reads GitHub now rather than waiting for the five-minute read (release.js).
  v1.post('/release/check', async (req, res) => {
    const { release, ok } = latestRelease.check ? await latestRelease.check() : { release: latestRelease.current({ refresh: true }), ok: true };
    res.json({ latest_release: release, ok });
  });
  v1.post('/sync', async (req, res) => {
    const requested = [req.body?.source, req.query.source].find(Boolean);
    if (requested && !sourceNames.includes(requested)) fail(400, `Source must be one of ${sourceNames.join(', ')}`);
    // `project` (id or slug) or `client` (slug) reads only that project's, or that client's projects', tasks from their sources
    // (what a pull to refresh on that page does).
    const scope = [req.body?.project ?? req.query.project, req.body?.client ?? req.query.client];
    if (scope[0] || scope[1]) {
      const projectIds = scope[0]
        ? [(await findProject(scope[0])).id]
        : (await store.listProjects({ clientId: (await findClient(scope[1])).id, status: 'all' })).map((project) => project.id);
      return res.json(await sync({ sources: requested ? [requested] : sourceNames, projectIds }));
    }
    res.json(await sync({ sources: requested ? [requested] : sourceNames }));
  });
  // -------------------------------------------------------------------------------------------------------- launches
  //
  // The API runs in Docker, so it cannot start anything on your Mac. A launch is queued here and `pm agent`, running on
  // the Mac, claims it, starts the agent (T3, Claude Code or Codex), a terminal tab, or the editor, and reports back.

  // `pm agent` checks on the T3 threads pm started (they live on the Mac) and reports what it sees: which are working,
  // which are waiting for you, which have a pull request.
  v1.get('/threads/watch', async (req, res) => {
    const viewed = new Set(pulse.viewedTasks());
    res.json((await store.threadsToWatch()).map((item) => (viewed.has(Number(item.task_id)) ? { ...item, viewed: true } : item)));
  });
  // Work started outside pm: `pm agent` asks where to look (the folders of the projects, and the threads pm already has a place for), then says
  // which open T3 threads are on which branch; a branch that names a task (the names pm gives branches) connects its thread to the task, and the
  // agent follows it from then on. A thread disconnected from a task is not found again.
  v1.get('/threads/adopt', async (req, res) => res.json({ folders: await store.projectFolders(), followed: [...await store.knownThreadIds()] }));
  v1.post('/threads/adopt', async (req, res) => {
    const known = await store.knownThreadIds();
    const tasks = await store.tasksForBranches();
    const folderProjects = new Map();
    const adopted = [];
    for (const item of Array.isArray(req.body?.threads) ? req.body.threads.slice(0, 100) : []) {
      const threadId = text(item?.thread_id)?.slice(0, 64);
      const branch = text(item?.branch);
      if (!threadId || !branch || known.has(threadId) || !/^[\w.:@-]{1,64}$/.test(threadId)) continue;
      const folder = text(item.folder);
      if (folder && !folderProjects.has(folder)) folderProjects.set(folder, await store.projectIdsWithFolder(folder));
      const task = taskForBranch(branch, tasks, { projectIds: folderProjects.get(folder) ?? [] });
      if (!task) continue;
      const thread = await store.addThread(task.id, { thread_id: threadId, link: text(item.link)?.slice(0, 1000) || '', title: text(item.title)?.slice(0, 1000) || null, adopted: true });
      if (!thread) continue;
      known.add(threadId);
      adopted.push({ task_id: task.id, thread_id: threadId, title: task.title, branch });
    }
    res.locals.unchanged = !adopted.length;
    res.json({ adopted });
  });
  // What a merge asks of a task: finish it (and make the next of a series), or move it to In Review.
  async function afterMerge(kind, task) {
    if (kind === 'finish') {
      await finishTask({ task, store, writeAtSource, fetch });
      await afterFinish(task.id).catch((error) => console.error(`next task after ${task.id} failed`, error));
    } else if (!await moveToReview({ task, store, writeAtSource, fetch })) return;
    sync(refreshOf(task)).catch(() => {});
  }
  const merges = createMergeRetries({ store, run: afterMerge });
  // Made below, with the routes that write to an agent.
  let autoFix = null;
  v1.post('/threads/report', async (req, res) => {
    const reports = [];
    const before = new Map();
    // A task can have several threads: read it, and what pm knew of its threads, once.
    const tasks = new Map();
    const known = new Map();
    for (const item of Array.isArray(req.body?.threads) ? req.body.threads.slice(0, 100) : []) {
      if (!(item?.task_id && text(item.thread_id))) continue;
      const taskId = Number(item.task_id);
      if (!tasks.has(taskId)) {
        const task = await store.getTask(item.task_id);
        tasks.set(taskId, task);
        if (task) known.set(taskId, await store.listThreads(taskId));
      }
      if (!tasks.get(taskId)) continue;
      const report = {
        task_id: taskId, thread_id: text(item.thread_id).slice(0, 64), link: text(item.link) || '', title: text(item.title),
        status: ['working', 'needs_you', 'idle', 'settled'].includes(item.status) ? item.status : 'idle',
        pending_requests: Math.max(0, Number(item.pending_requests) || 0), pr_url: text(item.pr_url), pr_state: text(item.pr_state),
        // Screenshots the agent sent in the thread, kept by pm (a report without any leaves what was kept).
        images: threadImages(item.images),
        // Links to other sites the agent gave in its last reply, kept the same way.
        links: threadLinks(item.links),
        // Every pull request the thread opened (follow-ups after the first), newest first; a report without any leaves what was kept.
        pulls: threadPulls(item.pulls),
        // What it asked, when its turn ended on a question or a decision: its reply, made into a card. Null: it asks nothing now.
        question: item.question === undefined ? undefined : typeof item.question === 'string' ? decisionFrom(item.question, threadImages(item.images) || []) : null,
        // Since when the thread has been as it is (T3's last update), and why: 'process' (a command it started is still running), 'watch' (it watches its pull request for checks and reviews) or 'question' (its turn ended on one).
        status_since: validTime(item.status_since), reason: ['process', 'watch', 'question'].includes(item.reason) ? item.reason : null,
        // The thread this one was spawned off (a fork, or a thread an agent started from it): `pm agent` finds those in T3 and reports them for the same task.
        parent_thread_id: text(item.parent_thread_id)?.slice(0, 64) || null,
        // What the thread left in its own worktree (files not committed, commits not pushed); a report that did not look has none, and leaves what was kept.
        work: item.work && typeof item.work === 'object' ? { dirty: workCount(item.work.dirty), unpushed: workCount(item.work.unpushed) } : undefined
      };
      // When pm first saw a pull request of the thread merged (kept as it was first seen): the Wrap up list is of merged work.
      report.merged_at = hasMerged(report) ? sqlTime() : null;
      reports.push(report);
      const was = known.get(taskId).find((thread) => thread.thread_id === report.thread_id);
      before.set(`${report.task_id}:${report.thread_id}`, was ? { ...was } : null);
    }
    await store.saveThreads(reports);
    // When each thread was working, for the day's timeline. Watching a pull request is not work.
    for (const report of reports) {
      const since = Date.parse(String(report.status_since || '').replace(' ', 'T').replace(/^([^Z+]+)$/, '$1Z'));
      await store.recordSpan({ taskId: report.task_id, threadId: report.thread_id, working: report.status === 'working' && report.reason !== 'watch', at: new Date(since || Date.now()).toISOString() });
    }
    // An overnight run whose agent has stopped is ready to read (or is asked once for the screenshots its review lacks).
    const replies = new Map((Array.isArray(req.body?.threads) ? req.body.threads : []).map((item) => [`${Number(item?.task_id)}:${text(item?.thread_id)?.slice(0, 64)}`, text(item?.review)]));
    for (const report of reports) {
      await overnight.reported(tasks.get(report.task_id), report, replies.get(`${report.task_id}:${report.thread_id}`)).catch((error) => console.error(`overnight report for task ${report.task_id} failed`, error));
    }
    // `pm agent` reports every open thread every few seconds: it is a change only when something pm shows of one differs.
    let changed = false;
    for (const [taskId, threads] of known) changed ||= shownThreads(threads) !== shownThreads(await store.listThreads(taskId));
    // A thread that finished, or is now waiting on you, is worth a notification (once: only a change from what pm last saw).
    for (const report of reports) {
      const task = tasks.get(report.task_id);
      const previous = before.get(`${report.task_id}:${report.thread_id}`);
      await observeAgent(store, { task, previous, report }).catch(() => {});
      // Its pull request was merged: a project can finish the task, or move it to In Review, at its source. A failure here must not fail the report.
      const project = task.project_id ? await store.getProject(task.project_id) : null;
      // A repeating task with an agent finishes when its pull request merges, however it was merged: that is what makes the next one.
      const schedule = newlyMerged({ task, previous, report }) ? await store.getSchedule(task.id) : null;
      if ((schedule?.repeat && schedule.agent) || finishesOnMerge({ task, project, previous, report })) {
        changed = true;
        await afterMerge('finish', task).catch((error) => merges.failed('finish', task, error));
      } else if (movesToReview({ task, project, previous, report })) {
        changed = true;
        await afterMerge('review', task).catch((error) => merges.failed('review', task, error));
      }
    }
    // Where AI review is on, a pull request whose agent has stopped is reviewed. Not waited for: it reads GitHub.
    for (const task of tasks.values()) if (task?.ai_review) aiReviews.auto(task).then(() => {});
    // And where the project has them sent back, failing checks and review findings go to the agent that wrote it.
    for (const task of tasks.values()) if (task) autoFix.check(task).then(() => {});
    res.locals.unchanged = !changed;
    res.json({ saved: reports.length });
  });
  // Whether `pm agent` is running on the Mac (it checks in whenever it polls for launches).
  v1.get('/agent', async (req, res) => res.json(await agentStatus()));
  // The skills on the Mac (`/name` in a message to an agent): `pm agent` reads them from its disk and keeps this list, so a message
  // box can suggest them as you type without asking the Mac.
  v1.get('/agent/skills', async (req, res) => res.json(await readSkills()));
  v1.put('/agent/skills', async (req, res) => {
    const list = Array.isArray(req.body?.skills) ? req.body.skills : fail(400, 'skills must be a list');
    const seen = new Set();
    const skills = [];
    for (const item of list.slice(0, maxSkills)) {
      const name = text(item?.name)?.slice(0, 100);
      if (!name || !skillName.test(name) || seen.has(name)) continue;
      seen.add(name);
      skills.push({ name, description: (text(item.description) || '').replace(/\s+/g, ' ').slice(0, 300) });
    }
    skills.sort((a, b) => a.name.localeCompare(b.name));
    const value = JSON.stringify(skills);
    res.locals.unchanged = value === await store.getSetting('agent_skills');
    if (!res.locals.unchanged) await store.setSetting('agent_skills', value);
    res.json({ skills });
  });
  // `recent`: the skills you ran lately, newest first (a message that starts with `/name`, for a skill that is still listed).
  async function readSkills() {
    const stored = await store.getSetting('agent_skills');
    let skills = [];
    try {
      skills = stored ? JSON.parse(stored) : [];
    } catch { /* an unreadable list is an empty one */ }
    const listed = new Set(skills.map((skill) => skill.name));
    const recent = [];
    for (const message of await store.recentMessageTexts()) {
      const name = /^\/([\w.:-]+)/.exec(message)?.[1];
      if (name && listed.has(name) && !recent.includes(name)) recent.push(name);
      if (recent.length === maxRecentSkills) break;
    }
    return { skills, recent };
  }
  // A message for a thread that is open (one pm follows for the task): queued for `pm agent`, which hands it to T3 Code on the Mac.
  // Whatever you type goes as it is, including `/skill` lines; a busy thread takes it as its next turn, and one waiting on a question as the answer.
  async function queueMessage(body) {
    const task = body.task_id ? await findTask(body.task_id) : fail(400, 'A message needs a task');
    const threadId = text(body.thread_id) || fail(400, 'A message needs a thread');
    const message = text(body.text) || fail(400, 'Type a message first');
    if (message.length > maxMessage) fail(400, `A message can be at most ${maxMessage} characters`);
    const thread = (await store.listThreads(task.id)).find((row) => row.thread_id === threadId) || fail(404, 'pm does not follow that thread for this task');
    if (thread.status === 'settled') fail(409, 'That thread is done. Start a new agent instead');
    // `wait`: the launch stays open until the agent has replied, and finishes with the reply (`output`), for whoever sent the message to read.
    const launch = await store.createLaunch({ taskId: task.id, projectId: task.project_id ?? null, action: 'message', title: task.title, options: { thread_id: threadId, text: message, ...(body.wait === true && { wait: true }), ...(thread.link && { link: thread.link }) } });
    return { launch, agent: await agentStatus() };
  }
  // The last thing an agent said in a thread pm follows, read on demand: `pm agent` asks T3 Code on the Mac and the answer comes back with the
  // finish (`output.reply`), for the page that is waiting on it. Nothing is kept: the launch is pruned after a day. A thread that is done can be read too.
  async function queueRead(body) {
    const task = body.task_id ? await findTask(body.task_id) : fail(400, 'Reading a thread needs a task');
    const threadId = text(body.thread_id) || fail(400, 'Reading a thread needs a thread');
    const thread = (await store.listThreads(task.id)).find((row) => row.thread_id === threadId) || fail(404, 'pm does not follow that thread for this task');
    const launch = await store.createLaunch({ taskId: task.id, projectId: task.project_id ?? null, action: 'read-thread', title: task.title, options: { thread_id: threadId, ...(thread.link && { link: thread.link }) } });
    return { launch, agent: await agentStatus() };
  }
  // Starting work on a task that is not started also starts it, at its source (in progress, as the status menu does). The launch is already
  // queued, so a source that refuses (no in-progress status, no credentials) never stops it. Resolves to what the source said, or null.
  async function startAtSource(task) {
    const write = writers[task.source];
    if (!write || task.kind === 'pr' || task.state !== 'open') return null;
    try {
      const result = await writeAtSource(task, (token, credential) => write(task, 'in_progress', { token, credential, fetch }));
      await store.updateTask(task.id, { status: String(result.status).slice(0, 64), state: stateForStatus.in_progress, ...clearedHold });
      sync(refreshOf(task)).catch(() => {});
      return result.message;
    } catch {
      return null;
    }
  }
  // Research: the AI looks into a task that is not code on the web (pm agent runs `claude -p` on the Mac, in no repository), posts what
  // it found as a comment on the task mentioning you, and moves the task to In Review (research.js). `prompt` is the one edited first.
  async function queueResearch(body, { hold = false } = {}) {
    const task = body.task_id ? await findTask(body.task_id) : fail(400, 'Research needs a task');
    if (task.state === 'done') fail(409, 'That task is closed');
    // A held run keeps the answer in pm, so it needs nowhere to comment.
    if (!hold && !commentWriters[task.source]) fail(409, `pm can't comment on ${providerLabels[task.source] || task.source} tasks, so it could not report back there`);
    if (await store.hasOpenLaunch(task.id, 'research')) fail(409, 'The AI is already researching that task');
    return startResearch(task, { prompt: text(body.prompt)?.slice(0, 60_000) || researchPrompt(await taskForLaunch(task)), app: text(body.app), hold });
  }
  // What a run keeps when it answers your reply to the AI in the task's comments (research-replies.js): `replyTo` is that comment.
  const replyOptions = ({ replyTo, askedBy, question }) => ({ ...(replyTo && { reply_to: replyTo }), ...(replyTo && askedBy && { reply_by: askedBy }), ...(question && { question }) });
  async function startResearch(task, { prompt, app = null, replyTo = null, askedBy = null, question = null, hold = false }) {
    // The app is the one asked for, else the project's research app, else the account's choice in Settings.
    const project = task.project_id ? await store.getProject(task.project_id) : null;
    const chosen = app || project?.research_app || (await store.getSetting('research_app')) || defaultResearchApp;
    if (!researchApps.includes(chosen)) fail(400, `app must be one of ${researchApps.join(', ')}`);
    const launch = await store.createLaunch({ taskId: task.id, projectId: task.project_id ?? null, action: 'research', title: task.title, options: { prompt, app: chosen, ...replyOptions({ replyTo, askedBy, question }) } });
    const started = task.state === 'open' && !hold ? await startAtSource(task) : null;
    return { launch, agent: await aiAgentStatus(), ...(started && { message: started }) };
  }
  // Design: the same in the design tools connected in Settings (design.js): the AI works in them, and what it made is posted as a comment
  // on the task, which moves to In Review. `pm agent` is told which MCP servers it may use.
  async function queueDesign(body, { hold = false } = {}) {
    const task = body.task_id ? await findTask(body.task_id) : fail(400, 'Design needs a task');
    if (task.state === 'done') fail(409, 'That task is closed');
    if (!hold && !commentWriters[task.source]) fail(409, `pm can't comment on ${providerLabels[task.source] || task.source} tasks, so it could not report back there`);
    const tools = readDesignTools(await store.getSetting('design_tools'));
    if (!tools.length) fail(409, 'Connect a design tool (Doop, Figma…) in Settings first');
    if (await store.hasOpenLaunch(task.id, 'design')) fail(409, 'The AI is already designing for that task');
    return startDesign(task, tools, { prompt: text(body.prompt)?.slice(0, 60_000) || designPrompt(await taskForLaunch(task), tools), hold });
  }
  async function startDesign(task, tools, { prompt, replyTo = null, askedBy = null, question = null, hold = false }) {
    const launch = await store.createLaunch({
      taskId: task.id, projectId: task.project_id ?? null, action: 'design', title: task.title,
      options: { prompt, app: 'claude', tools: tools.map(({ name, kind, server }) => ({ name, kind, server })), ...replyOptions({ replyTo, askedBy, question }) }
    });
    const started = task.state === 'open' && !hold ? await startAtSource(task) : null;
    return { launch, agent: await aiAgentStatus(), ...(started && { message: started }) };
  }
  // A reply goes on with what was asked for: in the design tools when the last run you started (not a reply) was a design, so the AI can
  // go on changing what it made (SDC-330); else, or with no tool connected any more, on the web.
  async function queueReply(task, { comments, question, replyTo, askedBy }) {
    const tools = (await store.startedAgentAction(task.id)) === 'design' ? readDesignTools(await store.getSetting('design_tools')) : [];
    const full = await taskForLaunch(task);
    const reply = { replyTo, askedBy, question };
    if (tools.length) return startDesign(task, tools, { ...reply, prompt: designReplyPrompt(full, tools, { comments, question }) });
    return startResearch(task, { ...reply, prompt: researchReplyPrompt(full, { comments, question }) });
  }
  const researchReplies = createResearchReplies({ store, writeAtSource, credentialsNow, fetch, queue: queueReply });
  // `comment` ({ body, author }): an agent started from one of the task's comments (the AI's answer to a research, say), always in a new thread
  // of the task, with the comment in its prompt. The page that shows the comment sends it, so nothing is read again from the source.
  function commentOf(value) {
    if (value === undefined || value === null) return null;
    const body = text(value?.body);
    if (!body) fail(400, 'A comment to start from needs its text');
    return { body: body.slice(0, maxComment), author: text(value.author)?.slice(0, 100) || null };
  }
  v1.post('/launches', async (req, res) => res.status(201).json(await queueLaunch(req.body || {}, req.authUserId)));
  // `unattended`: a timed run nobody is watching. On a task from another source, anyone who can edit it there writes the prompt, so
  // such a run never merges.
  async function queueLaunch(body, userId, { unattended = false, hold = false } = {}) {
    if (!launchActions.includes(body.action)) fail(400, `Action must be one of ${launchActions.join(', ')}`);
    if (body.action === 'message') return queueMessage(body);
    if (body.action === 'read-thread') return queueRead(body);
    if (body.action === 'research') return queueResearch(body, { hold });
    if (body.action === 'design') return queueDesign(body, { hold });
    // A review names its pull request and has a shape to answer in: it has its own route.
    if (body.action === 'review') fail(400, 'Ask for a review with POST /tasks/:id/reviews');
    const comment = commentOf(body.comment);
    const task = body.task_id ? await findTask(body.task_id) : null;
    if (comment && (!task || body.action !== 'agent')) fail(400, 'Only an agent on a task can start from a comment');
    const newThread = Boolean(body.new_thread || comment);
    const project = task?.project_id ? await findProject(task.project_id) : body.project_id ? await findProject(body.project_id) : null;
    if (!task && !project) fail(400, 'A launch needs a task or a project');
    const repos = project?.repos || [];
    if (!repos.length) fail(409, `Set a repository folder on ${project ? project.name : 'the task\'s project'} first`);
    // `agent` starts an agent in the app that was asked for (`app`), else the project's, else the account's choice in Settings.
    let action = body.action === 'rex' ? 'terminal' : body.action;
    if (action === 'agent') {
      const app = text(body.app) || project?.agent_app || (await store.getSetting('agent_app')) || defaultAgentApp;
      if (!agentApps.includes(app)) fail(400, `app must be one of ${agentApps.join(', ')}`);
      action = app;
    }
    const isAgent = agentApps.includes(action);
    // With several folders a launch has to say which one (`repo`), except for a T3 thread that only switches to one still
    // open for the task, which pm finds in any of them.
    const repo = text(body.repo);
    if (repo && !repos.includes(repo)) fail(400, `${repo} is not one of ${project.name}'s folders`);
    const noMerge = unattended && task?.source !== 'pm' && Boolean(task?.auto_merge);
    const launching = task ? await taskForLaunch(noMerge ? { ...task, auto_merge: false } : task) : null;
    const reopens = action === 't3' && !newThread && body.followup === undefined && launching?.threads.length > 0;
    if (repos.length > 1 && !repo && !reopens) fail(409, `${project.name} has ${repos.length} folders: choose which one (repo)`);
    // `new_thread`: start a fresh T3 thread even if one for this task is still open. `prompt`: the prompt as edited before
    // launching, instead of the task's own. `provider` and `model` override the project's choice for this thread (T3 only).
    // `followup` (fix_ci or address_review) sends the agent back to the task's pull request: the prompt is made here, from what
    // GitHub says is failing or was asked for, and the agent continues the pull request's own branch.
    let followupPrompt;
    if (body.followup !== undefined) {
      if (!isAgent) fail(400, 'A pull request follow-up starts an agent');
      followupPrompt = await followUpFor(task || fail(400, 'A follow-up needs a task'), body.followup);
    }
    // Which terminal and editor open is the person's own choice, made here so the agent on the Mac needs no account of its own.
    const preferences = await readPreferences(store, userId);
    const terminal = ['terminal', 'claude', 'codex'].includes(action) ? preferences.terminal_app : undefined;
    const options = isAgent
      ? Object.fromEntries(Object.entries({
        new_thread: newThread ? true : undefined,
        prompt: followupPrompt || text(body.prompt)?.slice(0, 60_000) || (comment ? promptWithComment(launching.prompt, comment).slice(0, 60_000) : noMerge ? launching.prompt.slice(0, 60_000) : undefined),
        provider: text(body.provider), model: text(body.model), followup: followupPrompt ? body.followup : undefined, repo, terminal,
        // The branch the agent works on, kept with the run: a task renamed later still has its usage found under this name.
        branch: launching && !followupPrompt ? launching.branch : undefined,
        // What a branch of this task is named before any round's number, for `pm agent` to count from when the branch is taken already.
        branch_root: launching && !followupPrompt ? branchFor(task) : undefined
      }).filter(([, value]) => value !== undefined && value !== null))
      : Object.fromEntries(Object.entries({ repo, terminal, editor: action === 'editor' ? preferences.editor_app : undefined }).filter(([, value]) => value !== undefined && value !== null));
    const launch = await store.createLaunch({ taskId: task?.id, projectId: project.id, action, title: task?.title || project.name, options });
    // An agent started for a task that is not started yet starts it too.
    const started = isAgent && task && body.followup === undefined && !hold ? await startAtSource(task) : null;
    return { launch, agent: await agentStatus(), ...(started && { message: started }) };
  }
  // A pick: asks `pm agent` to show a Finder dialog on the Mac, since a browser never tells a page the full path of a
  // folder or file you choose. The web app polls GET /picks/:id for the path.
  v1.post('/picks', async (req, res) => {
    const kind = ['folder', 'file'].includes(req.body?.kind) ? req.body.kind : fail(400, 'kind must be folder or file');
    // Queued for later, a Finder dialog would pop up out of nowhere when the agent next starts, so don't queue one.
    const agent = await agentStatus();
    if (!agent.online) fail(409, 'Mac helper offline. Run `pm agent install`, or type the path');
    const options = { kind, start: text(req.body?.start), extensions: Array.isArray(req.body?.extensions) ? req.body.extensions.map(String).slice(0, 10) : null };
    const pick = await store.createLaunch({ action: 'pick', title: text(req.body?.prompt) || `Choose a ${kind}`, options });
    res.status(201).json({ pick: presentPick(pick), agent });
  });
  v1.get('/picks/:id', async (req, res) => {
    const pick = await store.getLaunch(req.params.id);
    if (!pick || pick.action !== 'pick') fail(404, 'Pick not found');
    res.json(presentPick(pick));
  });
  // Updates the app on this Mac or on the iPhone from pm's own repository (the `pm_repo` setting): `pm agent` checks out main, pulls and
  // runs `make install-mac` or `make install-iphone` there. If the repository is on another branch the launch finishes with
  // `output.state: 'needs_switch'` and the branch, and is sent again with `switch: true` once the person agrees. Poll GET /launches/:id.
  v1.post('/updates', async (req, res) => {
    const target = updateTargets.includes(req.body?.target) ? req.body.target : fail(400, `target must be one of ${updateTargets.join(', ')}`);
    const repo = (await store.getSetting('pm_repo')) || fail(409, 'Set where pm\'s repository is on your Mac first (Settings, under Apps and Agents)');
    if (!(await agentStatus()).online) fail(409, 'Mac helper offline. Start it with `pm agent install`');
    if (await store.hasOpenUpdate()) fail(409, 'An update is already running');
    const launch = await store.createLaunch({ action: 'update', title: `Update pm on your ${target === 'mac' ? 'Mac' : 'iPhone'}`, options: { repo, target, ...(req.body?.switch === true && { switch: true }) } });
    res.status(202).json({ id: launch.id, status: launch.status });
  });
  v1.get('/launches/:id', async (req, res) => res.json((await store.getLaunch(req.params.id)) || fail(404, 'Launch not found')));
  // What a running launch has done so far, from `pm agent` (`steps`: lines). For research and design they are the tools the AI called, which the
  // task's Agents section shows; for an update it is the step it is on, with `fraction` (0 to 1) of the whole, for the apps' progress bar. A launch that is not running (it ended, or was lost) takes none, and is answered as it is.
  v1.post('/launches/:id/progress', async (req, res) => {
    const launch = (await store.getLaunch(req.params.id)) || fail(404, 'Launch not found');
    if (!['research', 'design', 'update', 'review'].includes(launch.action)) fail(400, 'Only research, design, updates and reviews report progress');
    // Work that was given to another agent: what the first one still says about it is not heard.
    if (takenOver(req, launch)) return res.json({ id: launch.id, status: launch.status, steps: launch.progress?.length ?? 0 });
    // A review reports only where it is running: the thread to open.
    if (launch.action === 'review') {
      await aiReviews.progress(launch, { thread_id: text(req.body?.thread_id), link: text(req.body?.link) });
      return res.json({ id: launch.id, status: launch.status, steps: 0 });
    }
    const steps = (Array.isArray(req.body?.steps) ? req.body.steps : []).map((step) => text(step)).filter(Boolean).slice(-progressKept);
    if (!steps.length) fail(400, 'steps must be a list of lines');
    const fraction = Number.isFinite(req.body?.fraction) ? Math.min(Math.max(req.body.fraction, 0), 1) : undefined;
    const updated = await store.addLaunchProgress(launch.id, steps, fraction);
    res.json({ id: updated.id, status: updated.status, steps: updated.progress?.length ?? 0 });
  });
  v1.post('/launches/:id/finish', async (req, res) => {
    const launch = (await store.getLaunch(req.params.id)) || fail(404, 'Launch not found');
    if (takenOver(req, launch)) return res.json(launch);
    let result = { ok: Boolean(req.body?.ok), message: req.body?.message, url: req.body?.url, output: launch.action === 'ai' && req.body?.output !== undefined ? req.body.output : ['message', 'read-thread'].includes(launch.action) ? messageReply(req.body?.output) : launch.action === 'update' ? updateOutput(req.body?.output) : null };
    // The AI's answer to a research is posted on the task now, with the account that reads it, which `pm agent` has no access to.
    // An overnight run on a task from another source keeps it in pm instead (overnight.js).
    const research = ['research', 'design'].includes(launch.action);
    const night = research ? await store.overnightOfLaunch(launch.id) : null;
    const answer = research ? text(req.body?.output?.reply)?.slice(0, maxReply) : undefined;
    if (night?.held && result.ok) {
      result = answer ? { ok: true, message: 'Done. The answer waits in pm', output: { status: 'completed', reply: answer } } : { ok: false, message: 'The AI did not write anything', output: null };
    } else if (research && result.ok) {
      const task = launch.task_id ? await store.getTask(launch.task_id) : null;
      result = await finishResearch({ report: text(req.body?.output?.reply)?.slice(0, maxReply), task, writeAtSource, store, fetch, reply: Boolean(launch.options?.reply_to), askedBy: launch.options?.reply_by ?? null, design: launch.action === 'design' });
    }
    // A new thread on a branch that was taken goes on another: the launch keeps the name it really used, so the next round counts from it.
    const startedOn = result.ok && agentApps.includes(launch.action) ? text(req.body?.branch)?.slice(0, 255) : undefined;
    if (startedOn && startedOn !== launch.options?.branch) await store.setLaunchBranch(launch.id, startedOn);
    const finished = await store.finishLaunch(launch.id, result);
    if (night?.status === 'running') await overnight.answered(night, { ok: result.ok, reply: answer, error: result.message });
    if (launch.action === 'review') {
      await aiReviews.finish(launch, { ok: Boolean(req.body?.ok), message: text(req.body?.message), output: req.body?.output });
      // Not waited for: it reads GitHub.
      if (launch.task_id) store.getTask(launch.task_id).then((task) => autoFix.check(task, { fresh: true }));
    }
    // A delivered message answers what the thread asked: the question goes now, for every app, not at `pm agent`'s next look (SDC-306).
    // One that waits for the reply finishes after the agent's turn, so what that turn left is not overwritten.
    if (launch.action === 'message' && result.ok && !launch.options?.wait && launch.task_id) await store.markThreadAnswered(launch.task_id, launch.options?.thread_id);
    // An agent that could not be started is something you want to know, since nobody is watching it start.
    if (!result.ok && (agentApps.includes(launch.action) || ['research', 'design'].includes(launch.action)) && finished?.status === 'failed') {
      await observeLaunchFailed(store, { launch: finished, task: launch.task_id ? await store.getTask(launch.task_id) : null }).catch(() => {});
    }
    res.json(finished);
  });
  const sendFindings = findingsSender({
    store, queueMessage,
    queueAgent: (task, prompt, userId) => queueLaunch({ task_id: task.id, action: 'agent', new_thread: true, prompt: `> ${prompt.replace(/\n/g, '\n> ')}\n` }, userId)
  });
  aiReviewRoutes({ aiReviews, agentStatus, findTask, sendFindings, store, v1 });
  autoFix = createAutoFix({ store, details: aiReviews.details, sendFindings, queueMessage });
  // A scheduled agent (schedules.js) starts as the Start agent button does, for whoever set it up.
  const startScheduledAgent = async (task, agent, userId) => (await queueLaunch({ task_id: task.id, action: agent.type === 'coding' ? 'agent' : agent.type, app: agent.app, repo: agent.repo }, userId, { unattended: true })).launch;
  // A queued overnight run (overnight.js): a follow-up goes to the task's open thread, else a new one is started.
  async function startOvernight(task, run) {
    const note = run.note ? `\n## What to do tonight\n\n${run.note}\n` : '';
    const options = { unattended: true, hold: run.held };
    if (run.action !== 'coding') {
      const full = await taskForLaunch(task);
      const prompt = run.action === 'research' ? researchPrompt(full) : designPrompt(full, readDesignTools(await store.getSetting('design_tools')));
      return (await queueLaunch({ task_id: task.id, action: run.action, prompt: `${prompt}${note}` }, run.user_id, options)).launch;
    }
    const rules = `> ${reviewGuide}\n>\n> ${run.held ? holdGuide(providerLabels[task.source] || task.source) : 'Do not merge.'}\n`;
    // Nothing is merged, and on a held task nothing is pushed, whatever the client's or project's settings say.
    const full = await taskForLaunch({ ...task, auto_merge: false, ...(run.held && { open_pr: false }) });
    const thread = full.threads.find((item) => item.status !== 'settled');
    if (thread) return (await queueLaunch({ task_id: task.id, action: 'message', thread_id: thread.thread_id, text: `${note || 'Carry on with this task.\n'}\n${rules}` }, run.user_id, options)).launch;
    return (await queueLaunch({ task_id: task.id, action: 't3', new_thread: true, repo: run.repo || undefined, prompt: `${full.prompt}${note}\n${rules}` }, run.user_id, options)).launch;
  }
  const overnight = createOvernight({
    store, start: startOvernight,
    message: async (task, threadId, body) => (await queueLaunch({ task_id: task.id, action: 'message', thread_id: threadId, text: body })).launch,
    agentOnline: async (action) => (action === 'coding' ? await agentStatus() : await aiAgentStatus()).online
  });
  overnightRoutes({ overnight, findTask, queueMessage, store, v1, writeAtSource, fetch });
  dayTimelineRoutes({ store, v1 });
  return { researchReplies, startScheduledAgent, retryMerges: merges.retry, overnight };
}
