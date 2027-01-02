// An in-memory stand-in for MySqlStore with just enough behavior for the sync and route tests.
import { deriveAbbreviation } from '../src/abbreviation.js';
import { externalKey, prStatus } from '../src/db/store.js';
import { dueMatches, priorityLevelOf, sortTasks } from '../src/task-filters.js';
import { agentTypeOfAction, idleDays, newReply, presentRun, progressChars, progressKept } from '../src/db/store/shared.js';
import { clearedHold, holdOf } from '../src/holds.js';
import { isDeepStrictEqual } from 'node:util';
import { launchWaiter } from '../src/launch-wait.js';
import { createAccountsMemory } from './memory-accounts.js';
import { presentTimeline } from '../src/timeline.js';
import { reviewsMemory } from './memory-reviews.js';

export class MemoryStore {
  constructor() {
    // How often a sync read a whole scope and said what it left alone, for the tests that count.
    this.reads = { scopeTasks: 0, touchTasks: 0 };
    this.clients = [];
    this.projects = [];
    this.tasks = [];
    this.launches = [];
    this.spans = [];
    this.accounts = [];
    this.events = [];
    this.marks = [];
    this.calendars = [];
    this.plans = [];
    this.schedules = [];
    this.overnight = [];
    this.threads = [];
    this.clock = () => new Date().toISOString();
    this.settings = new Map();
    this.notifications = [];
    this.notificationSettings = new Map();
    this.pushDevices = [];
    this.autoPlanRuns = [];
    this.syncRuns = new Map();
    // Users, sessions, API keys, passkeys and OAuth.
    Object.assign(this, createAccountsMemory());
  }

  async getClient(ref) {
    return this.clients.find((client) => client.id === Number(ref) || client.slug === String(ref)) ?? null;
  }
  async clearBizTies() {
    let count = 0;
    for (const client of this.clients) if (client.biz_client_id) { client.biz_client_id = null; count += 1; }
    return count;
  }
  async getClientByBizId(bizClientId) {
    return this.clients.find((client) => client.biz_client_id === String(bizClientId)) ?? null;
  }
  async createClient(input) {
    const client = { id: this.clients.length + 1, color: null, status: 'active', rhythm: null, retainer_hours: null, retainer_period: 'monthly', ...input };
    client.abbreviation ||= deriveAbbreviation(client.name, this.clients.map((item) => item.abbreviation));
    this.clients.push(client);
    return client;
  }
  async updateClient(id, input) {
    const client = await this.getClient(id);
    Object.assign(client, input);
    if (input.abbreviation === null) client.abbreviation = deriveAbbreviation(client.name, this.clients.filter((item) => item !== client).map((item) => item.abbreviation));
    return this.getClient(id);
  }
  async listClients({ status } = {}) {
    return this.clients.filter((client) => (status === 'all' ? true : status ? client.status === status : client.status !== 'done')).map((client) => {
      const pause = (this.clientPauses || []).find((row) => row.status === 'open' && row.client_id === client.id);
      return { ...client, pause: pause ? { kind: pause.kind, starts_on: pause.starts_on, ends_on: pause.ends_on, handed_to: pause.handed_to } : null };
    });
  }

  async getProject(ref) {
    const project = this.projects.find((item) => item.id === Number(ref) || item.slug === String(ref));
    if (!project) return null;
    const client = await this.getClient(project.client_id);
    return { ...project, repo_path: project.repos?.[0] ?? null, github_repo: project.github_repos?.[0] ?? null, client_slug: client.slug, client_name: client.name, client_abbreviation: client.abbreviation, ...this.timelineOf(project) };
  }
  // The timeline a project shows (timeline.js), from its marks and the tasks it has, as MySqlStore's `withTimelines` gives it.
  timelineOf(project) {
    const own = this.tasks.filter((task) => task.project_id === project.id && task.kind !== 'pr');
    const purged = this.events.filter((event) => event.project_id === project.id && ['finished', 'cleared'].includes(event.kind) && event.task_id === null).length;
    return presentTimeline({ created_at: this.clock(), ...project, target_date: project.target_date ?? null }, {
      marks: this.marks.filter((mark) => mark.project_id === project.id),
      progress: { done: own.filter((task) => task.state === 'done').length + purged, open: own.filter((task) => ['open', 'active'].includes(task.state)).length }
    });
  }
  async addProjectMilestone(projectId, { name, due_date }) {
    const mark = { id: this.marks.length + 1, project_id: projectId, source: 'pm', scope: null, kind: 'milestone', name, due_date, url: null };
    this.marks.push(mark);
    return this.getProjectMilestone(projectId, mark.id);
  }
  async getProjectMilestone(projectId, id) {
    const mark = this.marks.find((item) => item.id === id && item.project_id === projectId && item.source === 'pm');
    return mark ? { id: mark.id, name: mark.name, date: mark.due_date, source: 'pm', url: null } : null;
  }
  async updateProjectMilestone(projectId, id, input) {
    Object.assign(this.marks.find((item) => item.id === id && item.project_id === projectId && item.source === 'pm'), input);
    return this.getProjectMilestone(projectId, id);
  }
  async deleteProjectMilestone(projectId, id) {
    const before = this.marks.length;
    this.marks = this.marks.filter((item) => !(item.id === id && item.project_id === projectId && item.source === 'pm'));
    return this.marks.length < before;
  }
  async replaceSourceMarks(projectId, source, scope, marks) {
    const shown = (list) => JSON.stringify(list.map((mark) => [mark.kind, mark.name, String(mark.due_date).slice(0, 10), mark.url ?? null]).sort());
    if (shown(this.marks.filter((item) => item.project_id === projectId && item.source === source && item.scope === scope)) === shown(marks)) return false;
    this.marks = [...this.marks.filter((item) => !(item.project_id === projectId && item.source === source && item.scope === scope)),
      ...marks.map((mark, index) => ({ id: 1000 + this.marks.length + index, project_id: projectId, source, scope, url: null, ...mark }))];
    return true;
  }
  async findProject(clientId, slug) {
    return this.projects.find((project) => project.client_id === clientId && project.slug === slug) ?? null;
  }
  async createProject(input) {
    const project = { id: this.projects.length + 1, status: 'active', repos: [], github_repos: [], clickup_targets: [], linear_targets: [], assigned_only: true, ...input };
    this.projects.push(project);
    return this.getProject(project.id);
  }
  async updateProject(id, input) {
    Object.assign(this.projects.find((project) => project.id === id), input);
    return this.getProject(id);
  }
  async listProjects({ clientId } = {}) {
    const clients = new Map(this.clients.map((client) => [client.id, client]));
    return this.projects.filter((project) => !clientId || project.client_id === clientId)
      .map((project) => ({ ...project, client_slug: clients.get(project.client_id)?.slug ?? null, client_name: clients.get(project.client_id)?.name ?? null, ...this.timelineOf(project) }));
  }
  async projectsWithRemoteSources({ done = false } = {}) {
    const finished = (project) => project.status === 'done' || this.clients.find((client) => client.id === project.client_id)?.status === 'done';
    return this.projects.filter((project) => finished(project) === done && (project.github_repos?.length || project.clickup_targets?.length || project.linear_targets?.length || project.jira_targets?.length || project.bitbucket_repos?.length));
  }

  decorate(task) {
    if (!task) return null;
    const key = externalKey(task.source, task.external_id);
    const parent = task.parent_external_id ? this.tasks.find((item) => item.source === task.source && item.external_id === task.parent_external_id) : null;
    const subtasks = this.tasks.filter((item) => item.source === task.source && item.parent_external_id === task.external_id);
    const prs = this.tasks.filter((item) => item.closes_key === key && item.state !== 'done');
    const threads = this.threads.filter((thread) => thread.task_id === task.id && thread.status !== 'settled')
      .sort((left, right) => ['needs_you', 'working', 'idle'].indexOf(left.status) - ['needs_you', 'working', 'idle'].indexOf(right.status));
    const leftBehind = this.threads.filter((thread) => thread.task_id === task.id && (thread.work_dirty > 0 || thread.work_unpushed > 0)).at(-1);
    const project = this.projects.find((item) => item.id === task.project_id);
    const client = this.clients.find((item) => item.id === task.client_id);
    const schedule = this.schedules.find((item) => item.task_id === task.id && item.agent && !item.agent.after);
    const launched = schedule?.launch_id ? this.launches?.find((item) => item.id === schedule.launch_id) : null;
    return {
      due_agent: schedule ? { type: schedule.agent.type, time: schedule.agent.time, pending: !schedule.ran_at || ['queued', 'running'].includes(launched?.status) } : null,
      project_name: project?.name ?? null, client_name: client?.name ?? null, client_abbreviation: client?.abbreviation ?? null, client_slug: client?.slug ?? null, client_color: client?.color ?? null,
      project_repos: project?.repos ?? [], project_repo_path: project?.repos?.[0] ?? null, project_assigned_only: project ? Boolean(project.assigned_only ?? true) : null,
      ...task, external_key: key, parent_id: parent?.id ?? null, parent_title: parent?.title ?? task.parent_title ?? null,
      subtask_count: subtasks.filter((item) => item.state !== 'done').length, pr_count: prs.length, pr_url: prs.at(-1)?.url ?? null,
      thread_status: threads[0]?.status ?? null, thread_link: threads[0]?.link ?? null,
      thread_reason: threads[0]?.reason ?? null,
      thread_asks: threads.some((thread) => ['idle', 'needs_you'].includes(thread.status) && Boolean(thread.question || thread.reason === 'question')), thread_since: threads[0]?.status_since ? `${String(threads[0].status_since).replace(' ', 'T')}Z` : null,
      thread_dirty: leftBehind?.work_dirty || null, thread_unpushed: leftBehind?.work_unpushed || null,
      pr_status: prStatus({ ...task, pr_count: prs.length, lpr_pr_checks: prs.at(-1)?.pr_checks, lpr_pr_review: prs.at(-1)?.pr_review, lpr_pr_mergeable: prs.at(-1)?.pr_mergeable, lpr_pr_threads: prs.at(-1)?.pr_threads, lpr_pr_head_ref: prs.at(-1)?.pr_head_ref }),
      planned_for: task.planned_for ?? null, completed_at: task.completed_at ?? null, vanished: Boolean(task.vanished),
      hold: holdOf(task), hold_note: task.hold_note ?? null, hold_since: task.hold_since ?? null, follow_up_on: task.follow_up_on ?? null, snoozed: Boolean(task.snoozed), snoozed_until: task.snoozed_until ?? null,
      children_done: task.children_total ? task.children_done ?? 0 : null, children_total: task.children_total || null,
      author: task.author ?? null, comment_count: task.comment_count ?? null, last_comment_at: task.last_comment_at ?? null, last_comment_by: task.last_comment_by ?? null,
      last_comment_mine: task.last_comment_at ? Boolean(task.last_comment_mine) : false, new_reply: newReply(task)
    };
  }
  async listSubtasks(task) {
    return this.tasks.filter((item) => item.source === task.source && item.parent_external_id === task.external_id).map((item) => this.decorate(item));
  }
  event(task, kind, detail = null) {
    this.events.push({ id: this.events.length + 1, task_id: task.id ?? null, client_id: task.client_id, project_id: task.project_id ?? null, source: task.source, kind, title: task.title, detail, created_at: this.clock() });
  }
  // The tasks of a scope by source and id, as MySqlStore's `scopeTasks` gives them, and what a write leaves alone when it is `known`.
  async scopeTasks(scope) {
    this.reads.scopeTasks += 1;
    return new Map(this.tasks.filter((task) => task.scope === scope).map((task) => [`${task.source}:${task.external_id}`, task]));
  }
  async touchTasks(ids, seenAt) {
    this.reads.touchTasks += 1;
    for (const task of this.tasks.filter((item) => ids.includes(item.id))) task.seen_at = seenAt;
  }
  async upsertTask(input, { quiet = false, known = null } = {}) {
    // A sync writes a source's count every time, null when it says none (as the database store does).
    const task = { children_done: null, children_total: null, ...input };
    const existing = this.tasks.find((item) => item.source === task.source && item.external_id === task.external_id);
    if (existing) {
      const was = { state: existing.state, status: existing.status };
      const previous = { state: existing.state, status: existing.status, vanished: Boolean(existing.vanished), pr_checks: existing.pr_checks ?? null, pr_review: existing.pr_review ?? null, pr_threads: existing.pr_threads ?? null };
      const held = known?.get(`${task.source}:${task.external_id}`);
      known?.delete(`${task.source}:${task.external_id}`);
      if (held && !existing.vanished && !(existing.hold && String(task.status) !== existing.hold_status) && was.state === task.state
        && Object.entries(task).every(([key, value]) => key === 'seen_at' || isDeepStrictEqual(existing[key] ?? null, value ?? null))) {
        return { id: existing.id, created: false, previous, unchanged: true };
      }
      Object.assign(existing, task, { vanished: false });
      if (existing.hold && String(task.status) !== existing.hold_status) Object.assign(existing, clearedHold);
      if (task.state === 'done' && was.state !== 'done') existing.completed_at = this.clock();
      if (task.state !== 'done' && was.state === 'done') existing.completed_at = null;
      if (was.state !== task.state || was.status !== task.status) {
        const kind = was.state === task.state ? 'status' : task.state === 'done' ? 'finished' : task.state === 'active' ? 'started' : 'reopened';
        this.event(existing, kind, was.state === task.state ? `${was.status} → ${task.status}` : task.status);
      }
      return { id: existing.id, created: false, previous };
    }
    const added = { id: this.tasks.length + 1, focus: false, ...task };
    this.tasks.push(added);
    if (!quiet) this.event(added, 'new', task.status);
    return { id: added.id, created: true, previous: null };
  }
  async recordComment(source, externalId, { at, by = null, mine = false }) {
    const task = this.tasks.find((item) => item.source === source && item.external_id === externalId);
    if (!task) return null;
    const when = new Date(at).toISOString();
    if (task.last_comment_at && task.last_comment_at >= when) return { id: task.id, client_id: task.client_id, project_id: task.project_id, newer: false };
    Object.assign(task, { last_comment_at: when, last_comment_by: by, last_comment_mine: mine, comment_count: (task.comment_count ?? 0) + 1 });
    return { id: task.id, client_id: task.client_id, project_id: task.project_id, newer: true };
  }
  async markAssigned(id, { by = null, at = null }) {
    Object.assign(this.tasks.find((task) => task.id === id), { assigned_by: by, assigned_at: at ? new Date(at).toISOString() : this.clock(), assigned_ack_at: null });
  }
  async acknowledgeAssignment(id) {
    const task = this.tasks.find((item) => item.id === id);
    if (task?.assigned_at) task.assigned_ack_at = this.clock();
  }
  async retireStaleTasks(scope, seenBefore) {
    let count = 0;
    for (const task of this.tasks.filter((item) => item.scope === scope && item.source !== 'pm' && item.seen_at < seenBefore && item.state !== 'done')) {
      Object.assign(task, { state: 'done', vanished: true, completed_at: this.clock() });
      this.event(task, 'cleared', 'closed, or no longer yours');
      count += 1;
    }
    return count;
  }
  async listEvents({ since } = {}) {
    return [...this.events].reverse().filter((event) => !since || event.created_at > since);
  }
  async pruneEvents() {
    return 0;
  }
  async deleteStaleScopes(source, liveScopes) {
    if (source === 'pm') return 0;
    this.tasks = this.tasks.filter((task) => task.source !== source || liveScopes.includes(task.scope));
  }
  async listTasks({ projectId, clientId, state = 'open', scheduled, finishedSince, finishedBefore, kind, linkedPullRequests = false, agents = false, agentsWaiting = false, agentsWorking = false, workLeft = false, assigned = false, stale = null, q, due, today = new Date().toISOString().slice(0, 10), lateBefore = today, priority, assignee, unplanned = false, sort, activeClients = false, hidden = false } = {}) {
    const decorated = this.tasks.map((task) => this.decorate(task));
    const found = decorated.filter((task) => (!projectId || task.project_id === projectId) && (!clientId || task.client_id === clientId)
      && (!activeClients || (this.clients.find((client) => client.id === task.client_id)?.status ?? 'active') === 'active')
      && (state === 'all' || (state === 'open' ? task.state !== 'done' : task.state === state))
      && (!q || [task.title, task.external_id, task.section].some((value) => String(value || '').toLowerCase().includes(String(q).toLowerCase())))
      && (hidden || q || scheduled || !['open', 'active'].includes(state) || !task.show_on || task.show_on <= today || task.state === 'active')
      && (!kind || task.kind === kind)
      && (!agents || ['needs_you', 'working'].includes(task.thread_status))
      && (!agentsWaiting || task.thread_asks || ['needs_you', 'idle'].includes(task.thread_status))
      && (!agentsWorking || this.threads.some((thread) => thread.task_id === task.id && thread.status === 'working'))
      && (!workLeft || this.threads.some((thread) => thread.task_id === task.id && thread.status !== 'working' && (thread.work_dirty > 0 || thread.work_unpushed > 0)))
      && (!assigned || (task.assigned_at && !task.assigned_ack_at && task.state !== 'done'))
      && (!scheduled || (task.state !== 'done' && (task.planned_for || task.due_date || task.follow_up_on)))
      && (!stale || this.isStale(task, Number(stale)))
      && (!due || dueMatches(task, due, today, lateBefore))
      && (!priority || priorityLevelOf(task.priority) === priority)
      && (!assignee || (assignee === 'none' ? !(task.assignees || []).length : (task.assignees || []).includes(assignee)))
      && (!unplanned || !task.planned_for)
      && (!finishedSince || (task.state === 'done' && task.completed_at && task.completed_at >= finishedSince))
      && (!finishedBefore || (task.state === 'done' && task.completed_at && task.completed_at < finishedBefore))
      && (linkedPullRequests || !(task.kind === 'pr' && task.closes_key && decorated.some((other) => other.external_key === task.closes_key && other.state !== 'done'))));
    // A list leaves out each task's description and instructions, as the database's answer does (getTask keeps them).
    const listed = found.map(({ body: _body, client_instructions: _client, project_instructions: _project, ...task }) => task);
    // The stalest first, each saying how long it has been (as the database's answer does).
    if (sort) return sortTasks(listed, sort);
    if (!stale) return listed;
    return listed.map((task) => ({ ...task, idle_days: idleDays(task) })).sort((a, b) => b.idle_days - a.idle_days || a.id - b.id);
  }
  /** Open, last touched at its source before `days` ago, and not starred, planned, started or given an agent since (as the database says it). */
  isStale(task, days) {
    const cutoff = Date.now() - days * 86_400_000;
    const at = Date.parse(task.source_updated_at ?? task.source_created_at ?? task.created_at ?? '');
    if (task.state === 'done' || task.focus || Number.isNaN(at) || at >= cutoff) return false;
    if (task.planned_for && task.planned_for >= new Date(cutoff).toISOString().slice(0, 10)) return false;
    if (this.events.some((event) => event.task_id === task.id && event.kind === 'started' && Date.parse(event.created_at) >= cutoff)) return false;
    return !this.threads.some((thread) => thread.task_id === task.id && Date.parse(thread.created_at ?? 0) >= cutoff);
  }
  async replaceUsage({ host, provider, from, to, rows }) {
    this.usage = (this.usage ?? []).filter((row) => !(row.host === host && row.provider === provider && row.day >= from && row.day <= to));
    this.usage.push(...rows.map((row) => ({ host, provider, branch: '', cost_usd: null, ...row })));
  }
  async listUsage({ from, to }) {
    return (this.usage ?? []).filter((row) => row.day >= from && row.day <= to).sort((a, b) => a.day.localeCompare(b.day));
  }
  async listAssignees() {
    const counts = new Map();
    for (const task of this.tasks.filter((item) => item.state !== 'done')) for (const name of task.assignees || []) counts.set(name, (counts.get(name) || 0) + 1);
    return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }
  async searchableTasks() {
    return this.listTasks({ state: 'all' });
  }
  async tasksByIds(ids) {
    return (await this.listTasks({ state: 'all' })).filter((task) => ids.includes(task.id)).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  }
  async getTask(id) {
    const task = this.tasks.find((item) => item.id === Number(id));
    if (!task) return null;
    const client = await this.getClient(task.client_id);
    const project = task.project_id ? await this.getProject(task.project_id) : null;
    const openPr = task.open_pr_override ?? project?.auto_pr ?? client.auto_pr ?? false;
    const aiReview = Boolean(openPr && (task.ai_review_override ?? project?.ai_review));
    const autoMerge = !aiReview && (task.auto_merge_override ?? project?.auto_merge ?? false);
    return this.decorate({ ...task, client_name: client.name, client_abbreviation: client.abbreviation, client_slug: client.slug, client_color: client.color ?? null, project_name: project?.name ?? null, labels: task.labels || [], open_pr: openPr, auto_merge: autoMerge, ai_review: aiReview, client_instructions: client.instructions ?? null, project_instructions: project?.instructions ?? null });
  }
  async getTaskByExternalId(source, externalId) {
    const task = this.tasks.find((item) => item.source === source && item.external_id === externalId);
    return task ? this.getTask(task.id) : null;
  }
  // The Tonight queue (overnight.js).
  async createOvernight(input) {
    const row = { id: this.overnight.length + 1, note: null, repo: null, user_id: null, status: 'queued', launch_id: null, asked: false, report: null, error: null, created_at: new Date().toISOString(), started_at: null, finished_at: null, ...input };
    this.overnight.push(row);
    return { ...row };
  }
  async getOvernight(id) {
    const row = this.overnight.find((item) => item.id === Number(id));
    return row ? { ...row } : null;
  }
  async overnightOfLaunch(launchId) {
    const row = this.overnight.find((item) => item.launch_id === Number(launchId));
    return row ? { ...row } : null;
  }
  async listOvernight({ taskId, statuses } = {}) {
    return this.overnight.filter((row) => (!taskId || row.task_id === Number(taskId)) && (!statuses || statuses.includes(row.status))).map((row) => ({ ...row }));
  }
  async updateOvernight(id, input) {
    Object.assign(this.overnight.find((item) => item.id === id), input);
  }
  async claimOvernight(id, at) {
    const row = this.overnight.find((item) => item.id === id && item.status === 'queued');
    if (row) Object.assign(row, { status: 'running', started_at: at });
    return Boolean(row);
  }

  // Schedules of recurring tasks and timed agents (schedules.js).
  async getSchedule(taskId) {
    const row = this.schedules.find((item) => item.task_id === Number(taskId));
    return row ? { ...row } : null;
  }
  async recordSpan({ taskId, threadId, working, at }) {
    const open = this.spans.find((span) => span.task_id === taskId && span.thread_id === threadId && !span.ended_at);
    if (working && !open) this.spans.push({ id: this.spans.length + 1, task_id: taskId, thread_id: threadId, started_at: at, ended_at: null });
    if (!working && open) open.ended_at = at > open.started_at ? at : open.started_at;
  }

  async listSpans({ from, to }) {
    return this.spans.filter((span) => span.started_at < to && (!span.ended_at || span.ended_at > from)).map((span) => ({ ...span }));
  }

  async listAiRuns({ from, to }) {
    return this.launches.filter((launch) => ['research', 'design'].includes(launch.action) && launch.claimed_at && launch.claimed_at < to && (!launch.finished_at || launch.finished_at > from)).map((launch) => ({ ...launch }));
  }

  async listSchedules() {
    return this.schedules.map((row) => ({ ...row }));
  }
  async saveSchedule(taskId, input) {
    const fields = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
    const row = this.schedules.find((item) => item.task_id === Number(taskId));
    if (row) Object.assign(row, fields);
    else this.schedules.push({ task_id: Number(taskId), repeat: null, show_days: null, agent: null, zone: null, user_id: null, ran_at: null, launch_id: null, run_error: null, claimed: false, ...fields });
  }
  async moveSchedule(fromTaskId, toTaskId, input) {
    await this.saveSchedule(fromTaskId, input);
    Object.assign(this.schedules.find((item) => item.task_id === fromTaskId), { task_id: toTaskId, claimed: false });
  }
  async deleteSchedule(taskId) {
    this.schedules = this.schedules.filter((item) => item.task_id !== Number(taskId));
  }
  async claimSchedule(taskId) {
    const row = this.schedules.find((item) => item.task_id === Number(taskId));
    if (!row || row.claimed) return false;
    row.claimed = true;
    return true;
  }
  async claimRun(taskId, at) {
    const row = this.schedules.find((item) => item.task_id === Number(taskId));
    if (!row || row.ran_at) return false;
    row.ran_at = at;
    return true;
  }
  async updateTask(id, input) {
    const task = this.tasks.find((item) => item.id === id);
    Object.assign(task, input);
    if (input.state) task.completed_at = input.state === 'done' ? this.clock() : null;
    return this.getTask(id);
  }
  async setTaskParent(id, parent) {
    Object.assign(this.tasks.find((item) => item.id === id), { parent_external_id: parent.external_id, parent_title: parent.title });
    return this.getTask(id);
  }
  async listTaskComments(taskId) {
    return (this.taskComments ?? []).filter((comment) => comment.task_id === Number(taskId)).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id).map((comment) => ({ ...comment }));
  }
  async getTaskComment(taskId, id) {
    const found = (this.taskComments ?? []).find((comment) => comment.task_id === Number(taskId) && comment.id === Number(id));
    return found ? { ...found } : null;
  }
  async addTaskComment(taskId, { body, author = null, user_id = null, at = new Date() }) {
    this.taskComments ??= [];
    const stamp = new Date(at).toISOString();
    const comment = { id: this.taskComments.length + 1, task_id: Number(taskId), user_id, author, body, created_at: stamp, updated_at: stamp, edited_at: null };
    this.taskComments.push(comment);
    return { ...comment };
  }
  async updateTaskComment(taskId, id, { body }) {
    const found = (this.taskComments ?? []).find((comment) => comment.task_id === Number(taskId) && comment.id === Number(id));
    Object.assign(found, { body, updated_at: this.clock(), edited_at: this.clock() });
    return { ...found };
  }
  async deleteTaskComment(taskId, id) {
    const before = (this.taskComments ?? []).length;
    this.taskComments = (this.taskComments ?? []).filter((comment) => !(comment.task_id === Number(taskId) && comment.id === Number(id)));
    return this.taskComments.length < before;
  }
  async refreshCommentActivity(taskId, { mine = true } = {}) {
    const comments = await this.listTaskComments(taskId);
    const last = comments.at(-1);
    Object.assign(this.tasks.find((task) => task.id === Number(taskId)), { comment_count: comments.length, last_comment_at: last?.created_at ?? null, last_comment_by: last?.author ?? null, last_comment_mine: last ? mine : null });
  }
  async nextTaskNumber(taskKey) {
    this.taskCounters ??= new Map();
    const next = (this.taskCounters.get(taskKey) ?? 0) + 1;
    this.taskCounters.set(taskKey, next);
    return next;
  }
  async raiseTaskCounter(taskKey, number) {
    this.taskCounters ??= new Map();
    this.taskCounters.set(taskKey, Math.max(this.taskCounters.get(taskKey) ?? 0, number));
  }
  async deleteTask(id) {
    this.schedules = this.schedules.filter((item) => item.task_id !== Number(id));
    const before = this.tasks.length;
    this.tasks = this.tasks.filter((item) => item.id !== Number(id));
    this.taskComments = (this.taskComments ?? []).filter((comment) => comment.task_id !== Number(id));
    // Notes tied to it stay, untied (as the database does).
    for (const note of this.pmNotes ?? []) if (Number(note.task_id) === Number(id)) note.task_id = null;
    return this.tasks.length < before;
  }
  async moveTask(id, { client_id, project_id, scope, external_id = null, url = null }) {
    const task = this.tasks.find((item) => item.id === id);
    Object.assign(task, { client_id, project_id, scope, ...(external_id && { external_id }), ...(url && { url }) });
    return this.getTask(id);
  }
  async taskCounts() {
    return { open: this.tasks.filter((task) => task.state !== 'done').length };
  }

  async createLaunch({ taskId = null, projectId = null, action, title, options = null }) {
    const launch = { id: this.launches.length + 1, task_id: taskId, project_id: projectId, action, title, options, status: 'queued', created_at: new Date().toISOString() };
    this.launches.push(launch);
    launchWaiter.wake();
    return launch;
  }
  async findRecommendation(key) {
    return this.launches.findLast((launch) => launch.action === 'ai' && ['queued', 'running', 'done'].includes(launch.status) && launch.options?.key === key) ?? null;
  }
  async getLaunch(id) {
    return this.launches.find((launch) => launch.id === Number(id)) ?? null;
  }
  async linkableTasks() {
    return this.tasks.filter((task) => task.state !== 'done').map((task) => ({ ...task, external_key: externalKey(task.source, task.external_id), body: task.body ?? null, closes_key: task.closes_key ?? null }));
  }
  async setClosesKeys(matches, current) {
    let changed = 0;
    for (const [id, key] of matches) {
      if ((current.get(id) ?? null) === key) continue;
      this.tasks.find((task) => task.id === id).closes_key = key;
      changed += 1;
    }
    return changed;
  }
  async threadsToWatch() {
    const done = (thread) => Boolean(thread) && thread.status === 'settled' && String(thread.pr_state || '').toLowerCase() !== 'open' && !(thread.pulls || []).some((pull) => pull.state === 'open');
    const started = this.launches.filter((launch) => launch.action === 't3' && launch.status === 'done' && launch.result_url && launch.task_id)
      .map((launch) => ({ task_id: launch.task_id, link: launch.result_url, thread_id: decodeURIComponent(launch.result_url.split('/').pop()), settled: done(this.threads.find((thread) => thread.task_id === launch.task_id && thread.link === launch.result_url)) }));
    const added = this.threads.filter((thread) => thread.manual || thread.parent_thread_id)
      .map((thread) => ({ task_id: thread.task_id, link: thread.link, thread_id: thread.thread_id, settled: done(thread) }));
    return [...started, ...added.filter((row) => !started.some((item) => item.task_id === row.task_id && item.thread_id === row.thread_id))];
  }
  async addThread(taskId, { thread_id: threadId, link = '', title = null, adopted = false }) {
    if (this.threads.some((thread) => thread.task_id === taskId && thread.thread_id === threadId)) return null;
    const thread = { id: this.threads.length + 1, task_id: taskId, thread_id: threadId, link, title, status: 'idle', pending_requests: 0, manual: true, adopted };
    this.threads.push(thread);
    return { ...thread, images: [], links: [] };
  }
  async removeThread(taskId, id) {
    const at = this.threads.findIndex((thread) => thread.id === id && thread.task_id === taskId && thread.manual);
    if (at < 0) return false;
    if (this.threads[at].adopted) (this.dismissedThreads ??= new Set()).add(this.threads[at].thread_id);
    const [removed] = this.threads.splice(at, 1);
    await this.recordSpan({ taskId, threadId: removed.thread_id, working: false, at: new Date().toISOString() });
    return true;
  }
  async knownThreadIds() {
    const ids = new Set([...this.threads.map((thread) => thread.thread_id), ...(this.dismissedThreads ?? []), ...(this.reviews ?? []).map((review) => review.thread_id).filter(Boolean)]);
    for (const launch of this.launches) if (launch.action === 't3' && launch.status === 'done' && launch.result_url) ids.add(decodeURIComponent(launch.result_url.split('/').pop()));
    return ids;
  }
  async projectFolders() {
    return [...new Set(this.projects.filter((project) => project.status !== 'done').flatMap((project) => project.repos ?? []))];
  }
  async projectIdsWithFolder(folder) {
    return this.projects.filter((project) => (project.repos ?? []).includes(folder)).map((project) => project.id);
  }
  async tasksForBranches() {
    return this.tasks.filter((task) => task.state !== 'done' && task.kind !== 'pr');
  }
  async saveThreads(reports) {
    for (const report of reports) {
      const existing = this.threads.find((thread) => thread.task_id === report.task_id && thread.thread_id === report.thread_id);
      // As the database does: a working thread holds nothing yet, and a report that did not look leaves what was kept.
      const { work, ...rest } = report;
      const looked = report.status === 'working' || Boolean(work);
      const kept = existing ? { work_dirty: existing.work_dirty ?? null, work_unpushed: existing.work_unpushed ?? null } : {};
      const seen = looked ? { work_dirty: report.status === 'working' ? null : work.dirty, work_unpushed: report.status === 'working' ? null : work.unpushed } : kept;
      if (existing) Object.assign(existing, rest, seen, { images: report.images?.length ? report.images : existing.images || [], links: report.links?.length ? report.links : existing.links || [], pulls: report.pulls?.length ? report.pulls : existing.pulls || [], parent_thread_id: report.parent_thread_id ?? existing.parent_thread_id ?? null, merged_at: existing.merged_at ?? report.merged_at ?? null });
      else this.threads.push({ id: this.threads.length + 1, created_at: new Date().toISOString(), ...rest, ...seen });
    }
  }
  async listAgentRuns({ taskId = null, days = null } = {}) {
    const cutoff = days === null ? null : Date.now() - days * 86_400_000;
    return this.launches
      .filter((launch) => ['t3', 'claude', 'codex'].includes(launch.action) && (taskId === null || launch.task_id === Number(taskId)) && (cutoff === null || !launch.created_at || Date.parse(launch.created_at) > cutoff))
      .map((launch) => {
        const thread = this.threads.find((item) => item.task_id === launch.task_id && item.link === launch.result_url);
        return { ...launch, created_at: launch.created_at ?? '2026-12-01T00:00:00.000Z', finished_at: launch.finished_at ?? null, task_title: this.tasks.find((task) => task.id === launch.task_id)?.title ?? null,
          thread_row_status: thread?.status ?? null, pr_url: thread?.pr_url ?? null, pr_state: thread?.pr_state ?? null, thread_checked_at: null };
      })
      .reverse();
  }
  async markThreadAnswered(taskId, threadId) {
    const thread = this.threads.find((item) => item.task_id === taskId && item.thread_id === threadId && item.status !== 'settled' && item.question);
    if (thread) Object.assign(thread, { status: 'working', reason: null, question: null, pending_requests: 0, status_since: new Date().toISOString() });
  }
  async listThreads(taskId) {
    return this.threads.filter((thread) => thread.task_id === taskId).map((thread) => ({ ...thread, manual: Boolean(thread.manual), parent_thread_id: thread.parent_thread_id ?? null, images: thread.images || [], links: thread.links || [], pulls: thread.pulls || [] }));
  }
  async listWrapUpCandidates({ days = 30, doneDays = 7, limit = 100 } = {}) {
    const since = Date.parse(this.clock()) - days * 86_400_000;
    const doneSince = Date.parse(this.clock()) - doneDays * 86_400_000;
    const time = (value) => Date.parse(String(value).includes('T') ? value : `${String(value).replace(' ', 'T')}Z`);
    const merged = new Map();
    for (const thread of this.threads) {
      const at = thread.merged_at ? Date.parse(String(thread.merged_at).includes('T') ? thread.merged_at : `${String(thread.merged_at).replace(' ', 'T')}Z`) : 0;
      const task = this.tasks.find((item) => item.id === thread.task_id);
      const finished = task?.state === 'done' ? (task.completed_at ? time(task.completed_at) : at) : null;
      if (at > since && task && task.kind !== 'pr' && (finished === null || finished > doneSince) && !(this.wrapUps || []).some((item) => item.task_id === thread.task_id)) merged.set(thread.task_id, Math.max(merged.get(thread.task_id) || 0, at));
    }
    return [...merged].sort((left, right) => right[1] - left[1]).slice(0, limit).map(([task_id, at]) => ({ task_id, merged_at: new Date(at).toISOString() }));
  }
  async getWrapUp(taskId) {
    const found = (this.wrapUps || []).find((item) => item.task_id === Number(taskId));
    return found ? { ...found } : null;
  }
  async deleteWrapUp(taskId) {
    this.wrapUps = (this.wrapUps || []).filter((item) => item.task_id !== Number(taskId));
  }
  async saveWrapUp(taskId, { status = 'done', outcome_note = null, client_update = null, client_note_id = null, pr_urls = [] }) {
    this.wrapUps ||= [];
    this.wrapUps = this.wrapUps.filter((item) => item.task_id !== Number(taskId));
    this.wrapUps.push({ task_id: Number(taskId), status, outcome_note, client_update, client_note_id, pr_urls, created_at: this.clock() });
    return this.getWrapUp(taskId);
  }
  async linkTaskEmail(taskId, { accountId, threadId, subject = '', fromName = null, fromEmail = null, people = [], messageId = null }) {
    this.taskEmails ||= [];
    let row = this.taskEmails.find((item) => item.task_id === Number(taskId) && item.account_id === Number(accountId) && item.thread_id === threadId);
    if (!row) { row = { id: this.taskEmails.length + 1, task_id: Number(taskId), account_id: Number(accountId), thread_id: threadId, created_at: this.clock() }; this.taskEmails.push(row); }
    Object.assign(row, { subject: String(subject).slice(0, 500), from_name: fromName, from_email: fromEmail, people, message_id: messageId ?? row.message_id ?? null });
    return { ...row };
  }
  async setTaskEmailMessageId(id, messageId) {
    const row = (this.taskEmails || []).find((item) => item.id === Number(id));
    if (row) row.message_id = messageId;
  }
  async unlinkTaskEmail(taskId, accountId, threadId) {
    const before = (this.taskEmails || []).length;
    this.taskEmails = (this.taskEmails || []).filter((item) => !(item.task_id === Number(taskId) && item.account_id === Number(accountId) && item.thread_id === threadId));
    return this.taskEmails.length < before;
  }
  async listWaitingEmailLinks() {
    const found = [];
    for (const row of this.taskEmails || []) {
      const task = await this.getTask(row.task_id);
      if (!task || task.state === 'done' || task.snoozed || task.hold !== 'waiting' || !task.hold_since) continue;
      found.push({ task_id: task.id, account_id: row.account_id, thread_id: row.thread_id, from_email: row.from_email, people: row.people || [], hold_since: task.hold_since });
    }
    return found;
  }
  async listTaskEmails(taskId) {
    return (this.taskEmails || []).filter((item) => item.task_id === Number(taskId)).map((item) => ({ ...item })).reverse();
  }
  async listEmailTasks(accountId, threadId) {
    return (this.taskEmails || []).filter((item) => item.account_id === Number(accountId) && item.thread_id === threadId).flatMap((item) => {
      const task = this.tasks.find((candidate) => candidate.id === item.task_id);
      return task ? [{ task_id: task.id, title: task.title, state: task.state, client_id: task.client_id }] : [];
    });
  }
  async listEmailClientHistory() {
    return (this.taskEmails || []).flatMap((item) => {
      const task = this.tasks.find((candidate) => candidate.id === item.task_id);
      return task ? [{ client_id: task.client_id, people: item.people || [] }] : [];
    });
  }
  async listDependents(task) {
    if (!task.external_id) return [];
    return (await this.listTasks({ state: 'open', limit: 2000 })).filter((item) => item.source === task.source && item.id !== task.id && (item.blocked_by || []).some((blocker) => blocker.id === task.external_id));
  }
  async listLinkedPullRequests(task) {
    const key = externalKey(task.source, task.external_id);
    return this.tasks.filter((item) => item.closes_key === key && item.state !== 'done').map((item) => this.decorate(item));
  }
  async listCalendars() {
    return this.calendars.map((calendar) => ({ ...calendar, account_login: this.accounts.find((account) => account.id === calendar.account_id)?.login ?? null }));
  }
  async syncCalendars(accountId, items) {
    for (const item of items) {
      const existing = this.calendars.find((calendar) => calendar.account_id === accountId && calendar.google_id === item.google_id);
      if (existing) Object.assign(existing, { name: item.name, color: item.color, access_role: item.access_role, is_primary: item.is_primary });
      else this.calendars.push({ id: this.calendars.length + 1, account_id: accountId, ...item });
    }
    this.calendars = this.calendars.filter((calendar) => calendar.account_id !== accountId || items.some((item) => item.google_id === calendar.google_id));
  }
  async updateCalendar(id, { include_busy }) {
    const calendar = this.calendars.find((item) => item.id === Number(id));
    if (calendar) calendar.include_busy = Boolean(include_busy);
    return calendar ?? null;
  }
  async createPlan(plan) {
    const created = { id: this.plans.length + 1, plan_by: 'task', origin: null, considered: null, status: 'proposed', source: 'rules', summary: null, note: null, instruction: null, blocks: [], deferred: [], ignored_events: [], request: null, revision: 1, locked_at: null, ...plan };
    this.plans.push(created);
    return created;
  }
  async getPlan(id) {
    return this.plans.find((plan) => plan.id === Number(id)) ?? null;
  }
  async updatePlan(id, changes) {
    return Object.assign(await this.getPlan(id), changes);
  }
  async listPlans({ from, to, kind, status, userId } = {}) {
    return [...this.plans].reverse().filter((plan) => (!userId || !plan.user_id || plan.user_id === userId) && (!from || plan.end_date >= from) && (!to || plan.start_date <= to) && (!kind || plan.kind === kind) && (!status || plan.status === status));
  }
  async recentPlanNotes(userId, limit = 5) {
    const found = [...this.plans].reverse().filter((plan) => !userId || !plan.user_id || plan.user_id === userId);
    return [...new Set(found.map((plan) => String(plan.instruction ?? '').trim()).filter(Boolean))].slice(0, limit);
  }
  async claimAutoPlan(userId, kind, runDay) {
    if (this.autoPlanRuns.some((run) => run.user_id === Number(userId) && run.kind === kind && run.run_day === runDay)) return false;
    this.autoPlanRuns.push({ user_id: Number(userId), kind, run_day: runDay, plan_id: null, outcome: null, pending: false });
    return true;
  }
  async finishAutoPlan(userId, kind, runDay, { plan_id = null, outcome = null, pending = false } = {}) {
    Object.assign(this.autoPlanRuns.find((run) => run.user_id === Number(userId) && run.kind === kind && run.run_day === runDay), { plan_id, outcome, pending });
  }
  async listPendingAutoPlans() {
    return this.autoPlanRuns.filter((run) => run.pending).map(({ user_id, kind, run_day, plan_id }) => ({ user_id, kind, run_day, plan_id }));
  }
  async deletePlan(id) {
    const before = this.plans.length;
    this.plans = this.plans.filter((plan) => plan.id !== Number(id));
    return this.plans.length < before;
  }
  async pruneLaunches() {
    return 0;
  }
  async hasQueuedLaunch(actions = null) {
    return this.launches.some((item) => item.status === 'queued' && (!actions || actions.includes(item.action)));
  }
  async claimLaunch({ host = null, standby = false, actions = null, takeOver = null } = {}) {
    const launch = this.launches.find((item) => item.status === 'queued' && (!actions || actions.includes(item.action)))
      ?? (takeOver && this.launches.find((item) => item.status === 'running' && item.claimed_standby === !standby && takeOver.includes(item.action)));
    if (!launch) return null;
    Object.assign(launch, { status: 'running', claimed_at: new Date().toISOString(), claimed_by: host, claimed_standby: standby, progress: null });
    return launch;
  }
  async listClaimedLaunches({ host, standby }) {
    return this.launches.filter((item) => item.status === 'running' && (item.claimed_by ?? null) === host && Boolean(item.claimed_standby) === standby);
  }
  async requeueLaunch(id, options) {
    const launch = this.launches.find((item) => item.id === id && item.status === 'running');
    if (launch) Object.assign(launch, { status: 'queued', claimed_at: null, claimed_by: null, progress: null, options });
  }
  async macBusy(seconds) {
    return this.launches.some((item) => item.status === 'running' && item.claimed_standby === false && ['ai', 'plan'].includes(item.action) && Date.now() - Date.parse(item.claimed_at) < seconds * 1000);
  }
  async lastAgentType(taskId) {
    const last = [...this.launches].reverse().find((launch) => launch.task_id === taskId && agentTypeOfAction[launch.action]);
    return last ? agentTypeOfAction[last.action] : null;
  }
  async lastAgentTypes() {
    const found = new Map();
    for (const launch of this.launches) if (launch.project_id != null && agentTypeOfAction[launch.action]) found.set(launch.project_id, agentTypeOfAction[launch.action]);
    return found;
  }
  async listBackgroundRuns(taskId, { limit = 5 } = {}) {
    return this.launches.filter((launch) => launch.task_id === taskId && ['research', 'design'].includes(launch.action)).reverse().slice(0, limit).map(presentRun);
  }
  async latestAgentRuns() {
    return new Map(this.launches.filter((launch) => ['research', 'design'].includes(launch.action) && ['queued', 'running', 'done'].includes(launch.status)).map((launch) => [launch.task_id, launch]));
  }
  async latestAgentRun(taskId) {
    return (await this.latestAgentRuns()).get(taskId) ?? null;
  }
  async addLaunchProgress(id, lines, fraction) {
    const launch = await this.getLaunch(id);
    if (!launch || launch.status !== 'running') return launch;
    const at = new Date().toISOString();
    launch.progress = [...(launch.progress ?? []), ...lines.map((text) => ({ at, text: String(text).slice(0, progressChars), ...(fraction !== undefined && { fraction }) }))].slice(-progressKept);
    return launch;
  }
  async hasReplyLaunch(taskId, commentId) {
    return this.launches.some((launch) => launch.task_id === taskId && ['research', 'design'].includes(launch.action) && launch.options?.reply_to === String(commentId));
  }
  async startedAgentAction(taskId) {
    return this.launches.filter((launch) => launch.task_id === taskId && ['research', 'design'].includes(launch.action) && !launch.options?.reply_to).at(-1)?.action ?? null;
  }
  async hasOpenLaunch(taskId, action) {
    return this.launches.some((item) => item.task_id === taskId && item.action === action && ['queued', 'running'].includes(item.status));
  }
  async hasOpenUpdate() {
    return this.launches.some((item) => item.action === 'update' && ['queued', 'running'].includes(item.status));
  }
  async recentMessageTexts(limit = 100) {
    return this.launches.filter((launch) => launch.action === 'message').reverse().slice(0, limit).map((launch) => launch.options?.text).filter((text) => typeof text === 'string');
  }
  async setLaunchBranch(id, branch) {
    const launch = await this.getLaunch(id);
    launch.options = { ...launch.options, branch };
  }
  async finishLaunch(id, { ok, message, url, output = null }) {
    Object.assign(await this.getLaunch(id), { status: ok ? 'done' : 'failed', message, result_url: url ?? null, output, finished_at: new Date().toISOString() });
    return this.getLaunch(id);
  }

  async createImage({ token, content_type, data }) {
    this.images ||= new Map();
    this.images.set(token, { content_type, data });
    return { token, content_type, bytes: data.length };
  }
  async getImage(token) {
    return this.images?.get(token) ?? null;
  }

  async createClientPause({ client_id, kind, starts_on, ends_on = null, handed_to = null, note_id = null, decisions = [] }) {
    this.clientPauses ||= [];
    const row = { id: this.clientPauses.length + 1, client_id: Number(client_id), kind, starts_on, ends_on, handed_to, note_id, status: 'open', decisions: JSON.parse(JSON.stringify(decisions)), created_at: this.clock(), resumed_at: null };
    this.clientPauses.push(row);
    return { ...row };
  }
  async getClientPause(id) {
    const row = (this.clientPauses || []).find((item) => item.id === Number(id));
    return row ? { ...row, decisions: JSON.parse(JSON.stringify(row.decisions)) } : null;
  }
  async listClientPauses({ clientId, status } = {}) {
    return (this.clientPauses || []).filter((row) => (clientId == null || row.client_id === Number(clientId)) && (!status || row.status === status))
      .map((row) => ({ ...row })).sort((left, right) => right.id - left.id);
  }
  async resumeClientPause(id) {
    const row = (this.clientPauses || []).find((item) => item.id === Number(id) && item.status === 'open');
    if (row) Object.assign(row, { status: 'resumed', resumed_at: this.clock() });
    return this.getClientPause(id);
  }
  async listMeetingFollowUps({ status } = {}) {
    const live = new Set((this.pmNotes || []).filter((note) => !note.deleted).map((note) => note.id));
    return (this.meetingFollowUps || []).filter((row) => live.has(row.note_id) && (!status || row.status === status))
      .map((row) => ({ ...row })).sort((left, right) => right.created_at.localeCompare(left.created_at) || right.note_id - left.note_id);
  }
  async getMeetingFollowUp(noteId) {
    const row = (this.meetingFollowUps || []).find((item) => item.note_id === Number(noteId));
    return row ? { ...row } : null;
  }
  async ensureMeetingFollowUp(noteId) {
    this.meetingFollowUps ||= [];
    if (!this.meetingFollowUps.some((item) => item.note_id === Number(noteId))) {
      this.meetingFollowUps.push({ note_id: Number(noteId), status: 'pending', tasks_created: 0, recap_at: null, created_at: this.clock(), done_at: null });
    }
    return this.getMeetingFollowUp(noteId);
  }
  async finishMeetingFollowUp(noteId, { status, tasks_created = 0, recap = false }) {
    await this.ensureMeetingFollowUp(noteId);
    const row = this.meetingFollowUps.find((item) => item.note_id === Number(noteId));
    Object.assign(row, { status, tasks_created: row.tasks_created + (Number(tasks_created) || 0), done_at: status === 'pending' ? null : this.clock(), ...(recap && { recap_at: this.clock() }) });
    return this.getMeetingFollowUp(noteId);
  }
  async listPmNotes({ includeDeleted = false, onlyDeleted = false, deletedSince = null, clientId, projectId, taskId, q = null, full = false, limit = null, offset = 0 } = {}) {
    this.pmNotes ||= [];
    const wanted = (value, against) => value === undefined || value === null || against === Number(value);
    const needle = q ? String(q).toLowerCase() : null;
    const named = (list, id) => list.find((item) => item.id === Number(id))?.name ?? '';
    const found = (note) => !needle || [note.content, note.path, named(this.clients, note.client_id), named(this.projects, note.project_id)].some((field) => String(field).toLowerCase().includes(needle));
    const rows = this.pmNotes.filter((note) => (onlyDeleted ? note.deleted && (!deletedSince || note.updated_at >= deletedSince) : includeDeleted || !note.deleted)
      && wanted(clientId, note.client_id) && wanted(projectId, note.project_id) && wanted(taskId, note.task_id) && found(note))
      .map((note) => ({ ...note, content: full ? note.content : note.content.slice(0, 2000) }))
      .sort((left, right) => right.updated_at.localeCompare(left.updated_at) || right.id - left.id);
    return limit ? rows.slice(Number(offset) || 0, (Number(offset) || 0) + Number(limit)) : rows;
  }
  async pmNoteVersions({ includeDeleted = false } = {}) {
    return (this.pmNotes || []).filter((note) => includeDeleted || !note.deleted).map(({ id, version, path }) => ({ id, version, path }));
  }
  async pmNotesVersion() {
    const notes = this.pmNotes || [];
    return `${notes.length}.${notes.reduce((sum, note) => sum + note.version, 0)}`;
  }
  async getPmNote(id) {
    const note = (this.pmNotes || []).find((item) => item.id === Number(id));
    return note ? { ...note } : null;
  }
  async getPmNoteByPath(notePath) {
    const note = (this.pmNotes || []).find((item) => item.path === notePath);
    return note ? { ...note } : null;
  }
  async createPmNote({ path: notePath, content, hash, client_id = null, project_id = null, task_id = null }) {
    this.pmNotes ||= [];
    const existing = this.pmNotes.find((item) => item.path === notePath);
    if (existing && !existing.deleted) return null;
    const ties = { client_id, project_id, task_id };
    if (existing) Object.assign(existing, { content, hash, ...ties, deleted: false, version: existing.version + 1, updated_at: this.clock() });
    else this.pmNotes.push({ id: this.pmNotes.length + 1, path: notePath, content, hash, ...ties, version: 1, deleted: false, created_at: this.clock(), updated_at: this.clock() });
    launchWaiter.wake();
    return this.getPmNoteByPath(notePath);
  }
  async updatePmNote(id, { path: notePath, content, hash, client_id, project_id, task_id }, baseVersion = null) {
    const note = (this.pmNotes || []).find((item) => item.id === Number(id) && !item.deleted);
    if (!note || (baseVersion != null && note.version !== Number(baseVersion))) return null;
    if (notePath !== undefined && this.pmNotes.some((item) => item !== note && item.path === notePath)) throw Object.assign(new Error('duplicate'), { code: 'ER_DUP_ENTRY' });
    if (notePath !== undefined) note.path = notePath;
    for (const [column, value] of Object.entries({ client_id, project_id, task_id })) if (value !== undefined) note[column] = value;
    if (content !== undefined) Object.assign(note, { content, hash });
    Object.assign(note, { version: note.version + 1, updated_at: this.clock() });
    launchWaiter.wake();
    return this.getPmNote(id);
  }
  async restorePmNote(id) {
    const note = (this.pmNotes || []).find((item) => item.id === Number(id) && item.deleted);
    if (!note) return null;
    Object.assign(note, { deleted: false, version: note.version + 1, updated_at: this.clock() });
    launchWaiter.wake();
    return this.getPmNote(id);
  }
  async deletePmNote(id, baseVersion = null) {
    const note = (this.pmNotes || []).find((item) => item.id === Number(id) && !item.deleted);
    if (!note || (baseVersion != null && note.version !== Number(baseVersion))) return false;
    Object.assign(note, { deleted: true, version: note.version + 1, updated_at: this.clock() });
    launchWaiter.wake();
    return true;
  }

  async syncStarted(source) {
    this.syncRuns.set(source, { source });
  }
  async syncFinished(source, result) {
    this.syncRuns.set(source, { source, ...result });
  }
  async syncScopeResult(scope, result) {
    this.syncScopes ||= new Map();
    this.syncScopes.set(scope, { scope, ...result });
  }
  async pruneSyncScopes(source, liveScopes) {
    for (const [scope, item] of this.syncScopes || []) if (item.source === source && !liveScopes.includes(scope)) this.syncScopes.delete(scope);
  }
  async listSyncRuns() {
    const scopes = [...(this.syncScopes?.values() || [])];
    return [...this.syncRuns.values()].map((run) => ({ ...run,
      problems: scopes.filter((item) => item.source === run.source && !item.ok),
      notes: scopes.filter((item) => item.source === run.source && item.ok && item.message) }));
  }
  async listAccounts({ provider, withTokens = false } = {}) {
    return this.accounts.filter((account) => !provider || account.provider === provider)
      .map(({ token_encrypted: token, refresh_token_encrypted: refresh, ...account }) => (withTokens ? { ...account, token_encrypted: token, refresh_token_encrypted: refresh } : account));
  }
  async getAccount(id) {
    return (await this.listAccounts()).find((account) => account.id === Number(id)) ?? null;
  }
  async findAccount(provider, ref) {
    return (await this.listAccounts({ provider })).find((account) => account.id === Number(ref) || account.login === String(ref)) ?? null;
  }
  async saveAccount(input) {
    let account = this.accounts.find((item) => item.provider === input.provider && item.external_id === input.external_id);
    const fresh = { disabled_at: null, disabled: false, status: 'ok', status_message: null, checked_at: new Date().toISOString() };
    if (account) Object.assign(account, input, fresh);
    else this.accounts.push(account = { id: this.accounts.length + 1, ...input, ...fresh });
    return this.getAccount(account.id);
  }
  async setAccountDisabled(id, disabled) {
    Object.assign(this.accounts.find((account) => account.id === Number(id)), { disabled: Boolean(disabled), disabled_at: disabled ? new Date().toISOString() : null });
  }
  async setAccountStatus(id, status, message = null) {
    Object.assign(this.accounts.find((account) => account.id === Number(id)), { status, status_message: message, checked_at: new Date().toISOString() });
  }
  async updateAccountTokens(id, tokens) {
    Object.assign(this.accounts.find((account) => account.id === Number(id)), tokens);
  }
  async deleteAccount(id) {
    this.accounts = this.accounts.filter((account) => account.id !== Number(id));
    for (const project of this.projects) {
      if (project.github_account_id === Number(id)) project.github_account_id = null;
      if (project.clickup_account_id === Number(id)) project.clickup_account_id = null;
      if (project.linear_account_id === Number(id)) project.linear_account_id = null;
    }
    return true;
  }
  // ------------------------------------------------------------------------------------------------ notifications

  async recordNotification({ kind, key = null, user_id = null, title, body = null, url = null, data = null, task_id = null, client_id = null, project_id = null, silent = false }) {
    if (key && this.notifications.some((item) => item.dedupe_key === key)) return null;
    const item = { id: this.notifications.length + 1, kind, dedupe_key: key, user_id, title, body, url, data, task_id, client_id, project_id, silent: Boolean(silent), created_at: this.clock() };
    this.notifications.push(item);
    return item.id;
  }
  async notificationKeysRecorded(keys) {
    return new Set(this.notifications.filter((item) => keys.includes(item.dedupe_key)).map((item) => item.dedupe_key));
  }
  async listNotifications({ userId = null, afterId = 0, limit = 50 } = {}) {
    return this.notifications.filter((item) => !item.silent && (item.user_id === null || item.user_id === userId) && item.id > Number(afterId || 0)).reverse().slice(0, Number(limit) || 50);
  }
  async pendingNotifications(userId, afterId, { limit = 100 } = {}) {
    return this.notifications.filter((item) => !item.silent && (item.user_id === null || item.user_id === userId) && item.id > afterId).slice(0, limit);
  }
  async maxNotificationId() {
    return this.notifications.length ? Math.max(...this.notifications.map((item) => item.id)) : 0;
  }
  async pruneNotifications() {
    return 0;
  }
  async getNotificationSettings(userId) {
    const row = this.notificationSettings.get(Number(userId));
    return row ? { ...row, settings: { ...row.settings } } : null;
  }
  async listNotificationSettings() {
    return [...this.notificationSettings.values()].map((row) => ({ ...row, settings: { ...row.settings } }));
  }
  async saveNotificationSettings(userId, settings, { cursor = 0, resetCursors = false } = {}) {
    const row = this.notificationSettings.get(Number(userId));
    if (row) {
      row.settings = settings;
      if (resetCursors) Object.assign(row, { email_cursor: cursor, push_cursor: cursor, local_cursor: cursor });
    } else {
      this.notificationSettings.set(Number(userId), { user_id: Number(userId), settings, seen_id: cursor, email_cursor: cursor, push_cursor: cursor, local_cursor: cursor, last_digest_on: null, delivery_error: null });
    }
    return this.getNotificationSettings(userId);
  }
  async setNotificationState(userId, fields) {
    Object.assign(this.notificationSettings.get(Number(userId)), fields);
  }
  async advanceNotificationCursor(userId, field, from, to) {
    const row = this.notificationSettings.get(Number(userId));
    if (row[field] !== from) return false;
    row[field] = to;
    return true;
  }
  async claimDigest(userId, day) {
    const row = this.notificationSettings.get(Number(userId));
    if (row.last_digest_on && row.last_digest_on >= day) return false;
    row.last_digest_on = day;
    return true;
  }
  async savePushDevice(userId, { token, platform = 'ios', environment = 'production', label = null, badge = false }) {
    this.pushDevices = this.pushDevices.filter((device) => device.token !== token);
    this.pushDevices.push({ id: this.pushDevices.length + 1, user_id: Number(userId), platform, token, environment, label, badge, badge_count: null, badge_sent_at: null, created_at: this.clock(), last_seen_at: this.clock() });
  }
  async listPushDevices(userId) {
    return this.pushDevices.filter((device) => device.user_id === Number(userId));
  }
  async listBadgeDevices() {
    return this.pushDevices.filter((device) => device.badge && device.platform === 'ios').map((device) => ({ ...device }));
  }
  async setBadgeSent(token, count, at) {
    for (const device of this.pushDevices) if (device.token === token) Object.assign(device, { badge_count: count, badge_sent_at: at.toISOString() });
  }
  async deletePushDevice(token, userId = null) {
    const before = this.pushDevices.length;
    this.pushDevices = this.pushDevices.filter((device) => device.token !== token || (userId && device.user_id !== Number(userId)));
    return this.pushDevices.length < before;
  }

  async getSetting(name) {
    return this.settings.get(name) ?? null;
  }
  async setSetting(name, value) {
    this.settings.set(name, value);
  }
}

Object.assign(MemoryStore.prototype, reviewsMemory);
