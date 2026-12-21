// The curated tools: one per thing a person actually asks for, each with typed inputs, a description written for a model, and
// annotations that tell the client whether it only reads or changes things. They are thin wrappers over the REST API, which
// stays the source of truth: it validates the values and enforces the token's scopes.
//
// `access` is the scope a tool needs: 'read' tools only make GET requests; 'write' tools change data (or start work on the
// person's Mac, or their calendar). A connection whose token has no write scope is not even shown the write tools.
import { z } from 'zod';

const id = (what) => z.number().int().positive().describe(`The ${what} id`);
const day = (what) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').describe(`${what}, as YYYY-MM-DD`);
const estimate = z.number().int().min(1).max(1440);
const ref = (what) => z.string().min(1).describe(`The ${what}'s slug or id (as listed by the list tools)`);

const read = { readOnlyHint: true, openWorldHint: false };
const additive = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
// Changes something outside pm: a task in pm or at its source (GitHub, ClickUp, Linear or Jira), a calendar, a check run, a thread on the
// person's Mac.
const external = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

export const tools = [
  // ---- Read ----
  {
    name: 'get_overview', access: 'read', annotations: read, title: 'Overview',
    description: 'The whole picture at once: how many tasks are open, in progress and starred, the active projects, the starred tasks, what is in progress, which agent threads are working or waiting for the person, how each source last synced, and how many changes are unseen. A good first call.',
    input: {},
    request: () => ({ path: '/overview' })
  },
  {
    name: 'list_clients', access: 'read', annotations: read, title: 'List clients',
    description: 'List clients (the people or companies the work is for) with their status, project and open task counts. Defaults to active ones.',
    input: { status: z.enum(['active', 'paused', 'done', 'all']).default('active') },
    request: (args) => ({ path: '/clients', query: args })
  },
  {
    name: 'get_client', access: 'read', annotations: read, title: 'Get a client',
    description: 'One client with its projects, standing instructions and the ClickUp workspace it is tied to.',
    input: { client: ref('client') },
    request: ({ client }) => ({ path: `/clients/${encodeURIComponent(client)}` })
  },
  {
    name: 'get_client_retainer', access: 'read', annotations: read, title: 'How a client\'s retainer stands',
    description: 'The time logged for a client in Biz and not yet on an invoice this period (a week, month or quarter, as the client\'s retainer says), against its retainer hours: hours used, percent of the retainer, whether that is ahead of, on or behind how far through the period it is, and the total it is heading for at that pace. Biz is only read. Says why when it cannot (no retainer set, client not tied to Biz, Biz not connected).',
    input: { client: ref('client') },
    request: ({ client }) => ({ path: `/clients/${encodeURIComponent(client)}/retainer` })
  },
  {
    name: 'list_retainers', access: 'read', annotations: read, title: 'Every client\'s retainer',
    description: 'Every client with a retainer, read from Biz together: hours used this period, percent of the retainer, pace (ahead, on track or behind how far through the period it is), where the period ends at that pace, and a warning (overrun, or under for far less than it pays for). Behind pace first; a client Biz cannot say anything about comes last with its reason. Biz is only read.',
    input: {},
    request: () => ({ path: '/retainers' })
  },
  {
    name: 'get_client_summary', access: 'read', annotations: read, title: 'Summarize a client\'s week',
    description: 'What was finished, what is in progress, what is waiting (on whom, since when, follow-up day) and what is coming up for one client, with one line on the retainer\'s hours used this period when the client has a retainer and Biz could be read, as text ready to send as an update.',
    input: { client: ref('client'), days: z.number().int().min(1).max(90).default(7).describe('How many days back (and ahead) to look') },
    request: ({ client, days }) => ({ path: `/clients/${encodeURIComponent(client)}/summary`, query: { days } })
  },
  {
    name: 'get_weekly_review', access: 'read', annotations: read, title: 'Review the week across clients',
    description: 'Every client\'s last week at once: what was finished, what slipped (planned or due earlier and still open), what is in progress and what is coming up, with text ready to read or send.',
    input: { days: z.number().int().min(1).max(90).default(7).describe('How many days back (and ahead) to look'), today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Your current day, YYYY-MM-DD; defaults to the server\'s'), week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('The Monday of one week to review instead of the last days: a past week gives what was finished and what was planned in it and is still open, the current week its progress so far, a future week what is planned for it') },
    request: ({ days, today, week }) => ({ path: '/review', query: { days, today, week } })
  },
  {
    name: 'get_day_wrapup', access: 'read', annotations: read, title: 'Wrap up the day',
    description: 'What was finished on a day (today unless given), and what is still open from that day\'s plan or due dates, with the next working day to carry it to and text ready to read.',
    input: { day: day('The day to wrap up').optional() },
    request: ({ day: wrapDay }) => ({ path: '/wrapup', query: { day: wrapDay } })
  },
  {
    name: 'get_week_kickoff', access: 'read', annotations: read, title: 'Look ahead at the week',
    description: 'The look ahead before planning a week (this one, or next on a weekend, unless given): what each day holds (events, tasks due, overbooked days), what is overdue, the follow-ups and replies waiting for you, tasks with a plan but no due date, and whether a plan for the week exists, with text ready to read. It only reads.',
    input: { week: day('Any day in the week to look at').optional() },
    request: ({ week }) => ({ path: '/workflows/start-of-week', query: { week } })
  },
  {
    name: 'list_projects', access: 'read', annotations: read, title: 'List projects',
    description: 'List projects with their client, status, repository and open task counts. Defaults to active ones.',
    input: { status: z.enum(['active', 'paused', 'done', 'all']).default('active') },
    request: (args) => ({ path: '/projects', query: args })
  },
  {
    name: 'get_project', access: 'read', annotations: read, title: 'Get a project',
    description: 'One project: its client, repository folders (`repos`), what it follows at GitHub (`github_repos`), Bitbucket (`bitbucket_repos`), ClickUp, Linear and Jira, and its standing instructions (a project with none of them keeps its tasks in pm).',
    input: { project: ref('project') },
    request: ({ project }) => ({ path: `/projects/${encodeURIComponent(project)}` })
  },
  {
    name: 'list_tasks', access: 'read', annotations: read, title: 'List tasks',
    description: 'List tasks from every source (GitHub, ClickUp, Linear, Jira, Bitbucket, and pm itself), most important first. Each has its title, state (open, active or done) and, for a done one, its outcome (completed or not_planned), source, client, project, due and planned days, estimate, whether it is starred, and its pull request standing if it has one (not its description: get_task has that). Filter by client, project, source, state, starred, planned or due (scheduled), stale, or text.',
    input: {
      client: ref('client').optional(), project: ref('project').optional(),
      source: z.enum(['github', 'clickup', 'linear', 'jira', 'bitbucket', 'pm']).optional(),
      state: z.enum(['open', 'active', 'done', 'completed', 'not_planned', 'all']).default('open').describe('done is every finished task; completed and not_planned (closed without doing it) split it'),
      focus: z.boolean().optional().describe('Only starred tasks'),
      hold: z.enum(['waiting', 'in_review', 'snoozed']).optional().describe('Only tasks that are waiting (on the client or someone else), in review, or snoozed (set aside in pm until a day)'),
      scheduled: z.boolean().optional().describe('Only tasks planned for a day or with a due date'),
      assigned: z.boolean().optional().describe('Only tasks someone else assigned to the person that they have not marked as seen; each has assigned_by (null when the source does not say) and assigned_at'),
      stale: z.union([z.boolean(), z.number().int().min(1).max(3650)]).optional().describe('Only stale tasks: open ones with no activity for this many days (true: the person\'s stale setting, 30 by default), the stalest first, each with idle_days. A task the person starred, planned, started or put an agent on lately is not stale'),
      kind: z.enum(['pr', 'issue', 'task']).optional().describe('Only pull requests (pr), issues or plain tasks; pr lists every open pull request, including those shown with their task'),
      q: z.string().optional().describe('Words in the title, id or section'),
      limit: z.number().int().min(1).max(500).default(50)
    },
    request: (args) => ({ path: '/tasks', query: args })
  },
  {
    name: 'get_task', access: 'read', annotations: read, title: 'Get a task',
    description: 'One task with everything pm knows: description, subtasks, linked pull requests and their standing, T3 Code threads, the prompt an agent would be given and the branch it would work on.',
    input: { id: id('task') },
    request: ({ id: taskId }) => ({ path: `/tasks/${taskId}` })
  },
  {
    name: 'list_task_comments', access: 'read', annotations: { readOnlyHint: true, openWorldHint: true }, title: 'A task\'s comments',
    description: 'The comments on a task in pm, or on a GitHub, ClickUp or Linear task (or GitHub pull request), oldest first, kept in pm or read live from the source: who wrote each, when, and the text as Markdown (by_ai is true for a comment the AI posted with the author account). Jira tasks are not covered.',
    input: { id: id('task') },
    request: ({ id: taskId }) => ({ path: `/tasks/${taskId}/comments` })
  },
  {
    name: 'search', access: 'read', annotations: read, title: 'Search',
    description: 'Search tasks, projects and clients by words.',
    input: { q: z.string().min(2).describe('What to look for (at least 2 characters)') },
    request: (args) => ({ path: '/search', query: args })
  },
  {
    name: 'get_pull_request', access: 'read', annotations: read, title: 'Where a task\'s pull request stands',
    description: 'Read live from GitHub: for a task that is a pull request, or has an open one, its branch, each check and whether it passes, the review threads still open (file, line, who, what they said) and any changes requested.',
    input: { id: id('task') },
    request: ({ id: taskId }) => ({ path: `/tasks/${taskId}/pull-request` })
  },
  {
    name: 'get_pull_request_followup_prompt', access: 'read', annotations: read, title: 'Prompt for fixing a pull request',
    description: 'The prompt that would send an agent back to the task\'s pull request: fix_ci names each failing check, address_review lists every open review comment. It tells the agent to push to the pull request\'s own branch.',
    input: { id: id('task'), kind: z.enum(['fix_ci', 'address_review']) },
    request: ({ id: taskId, kind }) => ({ path: `/tasks/${taskId}/pull-request/prompt`, query: { kind } })
  },
  {
    name: 'get_sync_status', access: 'read', annotations: read, title: 'Sync health',
    description: 'How each source last synced: whether it worked, when it last did, the projects that failed with their error, and the API allowance left.',
    input: {},
    request: () => ({ path: '/sync' })
  },
  {
    name: 'get_linear_ties', access: 'read', annotations: read, title: 'Linear projects in pm',
    description: 'Every project the connected Linear accounts can see, with the pm projects that follow each Linear project (or read it through its team). Shows what in Linear pm does not follow yet. Also each workspace plan and issue limit (limits: open issues against the Free plan 250) and Linear other limits.',
    input: {},
    request: () => ({ path: '/linear/overview' })
  },
  {
    name: 'list_plans', access: 'read', annotations: read, title: 'List plans',
    description: 'The day or week plans made for a day: status (proposed or locked onto the calendar), who made it and how many blocks. Use get_plan for the blocks.',
    input: { date: day('The day').optional(), kind: z.enum(['day', 'week']).optional() },
    request: (args) => ({ path: '/plans', query: args })
  },
  {
    name: 'get_capacity', access: 'read', annotations: read, title: 'Check for overbooked days and weeks',
    description: 'Whether any day or week has more planned work than the working day holds (planned time is each task\'s estimate, else the usual 60 minutes, counted on the day it is planned for or due; a late task counts today). Each warning says the hours, how many tasks are due that week and which lowest-ranked tasks would move to which day (relieve_capacity does it). Defaults to today and the next 4 weeks.',
    input: { from: day('The first day').optional(), to: day('The last day (at most 90 days after from)').optional() },
    request: (args) => ({ path: '/capacity', query: args })
  },
  {
    name: 'get_usage', access: 'read', annotations: read, title: 'What agents used and cost',
    description: 'What AI agents used, read from the logs on the person\'s Mac by pm agent: tokens (input, output, cached) and an ESTIMATED cost (tokens at the model\'s list price; a model with no price has tokens and no cost). For the whole account over the last days, grouped by day, week or month, with the totals, by model, by client, the busiest tasks, what could not be tied to a task, and the account\'s usage limits where they can be read (Claude\'s five-hour and weekly windows with how old the reading is; otherwise "Limit not available", never a guess). With task: that task\'s usage (what ran on its branch). With client: that client\'s.',
    input: {
      task: id('task').optional().describe('One task\'s usage, all time'), client: ref('client').optional().describe('One client\'s usage over the last days (90 by default)'),
      by: z.enum(['day', 'week', 'month']).default('day').describe('Group the account\'s usage by day, week or month'), days: z.number().int().min(1).max(400).optional().describe('How many days back (30 by day, 84 by week, 365 by month for the account)')
    },
    request: ({ task, client, by, days }) => (task ? { path: `/tasks/${task}/usage` } : client ? { path: `/clients/${encodeURIComponent(client)}/usage`, query: { days } } : { path: '/usage', query: { by, days } })
  },
  {
    name: 'get_plan', access: 'read', annotations: read, title: 'Get a plan',
    description: 'One plan in full: each block with its start and end (local times), the task or project and why, what did not fit, the calendar around it, and the rules it followed.',
    input: { id: id('plan') },
    request: ({ id: planId }) => ({ path: `/plans/${planId}` })
  },

  // ---- Write ----
  {
    name: 'update_task', access: 'write', annotations: external, title: 'Change a task',
    description: 'Star a task, plan it for a day, size it (estimate_minutes), change its due date, its priority, its description or its status, move it to another project, or make it a subtask of another task. A due date, priority, description, status, move or parent is made at the task\'s source with the account that reads its project: in_progress also assigns it to the person, done closes or completes it, dropped closes it as not planned, open reopens it. A due date can be set on ClickUp, Linear and Jira tasks (GitHub issues have none). A priority (urgent, high, medium, low or none) can be set on ClickUp, Linear and Jira tasks (GitHub issues have none; Jira always has one, so not none). A description (Markdown) can be set on GitHub, ClickUp and Linear tasks. Only a Linear task can be moved, into a project that follows a Linear project or team (its identifier can change with the team). parent_id makes it a subtask of another open task of the same source and project, on GitHub (sub-issues), ClickUp and Linear (not Jira). Pull requests cannot be changed this way, and neither can Bitbucket tasks (pm only reads Bitbucket pull requests and issues).',
    input: {
      id: id('task'),
      focus: z.boolean().optional().describe('Star or unstar the task'),
      assignment_seen: z.literal(true).optional().describe('Say the person has seen that someone assigned this task to them (it stops being listed as newly assigned)'),
      planned_for: day('The day to plan the task for').nullable().optional().describe('A day to plan the task for (YYYY-MM-DD), or null to clear it'),
      due_date: day('The due date').nullable().optional().describe('Change the due date in pm or at its source (ClickUp, Linear or Jira) to a day (YYYY-MM-DD), or null to remove it'),
      estimate_minutes: estimate.nullable().optional().describe('How long the task is expected to take, in minutes (the sizes are XS 15, S 45, M 60, L 120, XL 240), or null to clear it. Only in pm: nothing changes at the source. The planner uses it for the task\'s block, ahead of the source\'s estimate'),
      priority: z.enum(['urgent', 'high', 'medium', 'low', 'none']).nullable().optional().describe('Change the priority in pm or at its source (ClickUp, Linear or Jira). none (or null) clears it, except on Jira'),
      status: z.enum(['open', 'in_progress', 'done', 'dropped', 'in_review', 'waiting']).optional().describe('Change it in pm or at its source (GitHub, ClickUp, Linear or Jira). in_review and waiting (with the client, or on someone else) move it to the source\'s matching status where there is one, and otherwise only mark it in pm; any other status ends the mark'),
      waiting_on: z.string().max(255).nullable().optional().describe('With status waiting (or on a task that is waiting): who it is waiting on, or null for nobody'),
      follow_up_on: day('The day to follow up').nullable().optional().describe('With status waiting (or on a task that is waiting): the day to follow up (YYYY-MM-DD), or null for none. The task leaves the schedule until then'),
      snooze: day('The day to snooze it until').nullable().optional().describe('Set the task aside in pm until this day (YYYY-MM-DD), or null to wake it now. Only in pm: nothing changes at the source. It leaves Today, plans and Needs Me until then'),
      snooze_at: z.iso.datetime({ offset: true }).optional().describe('With snooze: the moment it comes back, as an ISO 8601 time with its offset (2026-12-18T18:00:00-06:00), for a snooze to a time of day. snooze is then that moment\'s day where the person is. Without it the task comes back when the day starts'),
      body: z.string().max(100000).nullable().optional().describe('Replace the description, as Markdown (pm, GitHub, ClickUp and Linear), or null to remove it'),
      project: z.union([z.string().min(1), z.number().int()]).optional().describe('Move a Linear task to this project (slug or id, as listed by the list tools), in Linear too'),
      parent_id: id('task').optional().describe('Make this task a subtask of this one (pm\'s id), at the source. It must be a task of the same source and project, not one of this task\'s own subtasks')
    },
    request: ({ id: taskId, ...body }) => ({ method: 'PATCH', path: `/tasks/${taskId}`, body })
  },
  {
    name: 'update_tasks', access: 'write', annotations: external, title: 'Change many tasks at once',
    description: 'Do one thing to many tasks (up to 200) in a single call, each changed exactly as update_task would change it, one after the other. The answer lists what happened to each task, so one the source refuses (a pull request, a read-only account) is reported without stopping the rest. action: plan (planned_for: a day, or null to clear), snooze (snooze: a day to set them aside until, or null to wake them; only pm\'s own), focus (focus: true or false, default true), priority (urgent, high, medium, low or none, set at ClickUp, Linear and Jira; GitHub tasks and pull requests are reported as refused), waiting (mark them waiting, with waiting_on and follow_up_on if given), move (project: Linear tasks only, moved at Linear too), done (finish them at their source), or status (status: open, in_progress, done, dropped, in_review or waiting, for putting them back). plan, snooze and focus change only pm; priority, waiting, move, done and status write at each task\'s source, so confirm with the person before using them on a long list.',
    input: {
      ids: z.array(id('task')).min(1).max(200).describe('The tasks to change (pm\'s ids)'),
      action: z.enum(['plan', 'snooze', 'focus', 'priority', 'waiting', 'move', 'done', 'status']),
      planned_for: day('The day to plan them for').nullable().optional().describe('With plan: a day (YYYY-MM-DD), or null to clear the plan'),
      snooze: day('The day to snooze them until').nullable().optional().describe('With snooze: a day (YYYY-MM-DD), or null to wake them'),
      snooze_at: z.iso.datetime({ offset: true }).optional().describe('With snooze: the moment they come back (ISO 8601 with its offset), whose day where the person is is `snooze`'),
      focus: z.boolean().optional().describe('With focus: star (true, the default) or unstar (false)'),
      priority: z.enum(['urgent', 'high', 'medium', 'low', 'none']).optional().describe('With priority: the level to give each (none clears it, except on Jira)'),
      waiting_on: z.string().max(255).nullable().optional().describe('With waiting: who they are waiting on'),
      follow_up_on: day('The day to follow up').nullable().optional().describe('With waiting: the day to follow up'),
      project: z.union([z.string().min(1), z.number().int()]).optional().describe('With move: the project (slug or id, as listed by the list tools) to move them to'),
      status: z.enum(['open', 'in_progress', 'done', 'dropped', 'in_review', 'waiting']).optional().describe('With status: the status to give each')
    },
    request: (body) => ({ method: 'POST', path: '/tasks/batch', body })
  },
  {
    name: 'update_client', access: 'write', annotations: additive, title: 'Change a client\'s planning and retainer settings',
    description: 'Change how a client is planned and what its retainer is (retainer_hours a retainer_period, which get_client_retainer reads against the time logged in Biz). Planning: rhythm lists the weekdays (day: 0 is Sunday to 6 Saturday) and, if wanted, only the morning or afternoon that the client\'s work is planned on, such as Tuesdays and Thursday mornings: [{"day":2},{"day":4,"part":"morning"}]. The day and week planners prefer those slots and group the client\'s tasks there, but use other days when those are full, and for anything late, due before the next one, or planned for another day. null (or an empty list) clears it: any day. Only pm\'s own setting changes; nothing at a source.',
    input: {
      client: ref('client'),
      rhythm: z.array(z.object({ day: z.number().int().min(0).max(6), part: z.enum(['morning', 'afternoon']).optional() })).nullable().optional().describe('The weekdays (and halves of the day) the client\'s work is planned on; null to clear'),
      retainer_hours: z.number().positive().max(10000).nullable().optional().describe('The hours the client pays for each retainer period; null to clear the retainer'),
      retainer_period: z.enum(['weekly', 'monthly', 'quarterly']).optional().describe('How long a retainer period is (monthly unless set)')
    },
    request: ({ client, ...body }) => ({ method: 'PATCH', path: `/clients/${encodeURIComponent(client)}`, body })
  },
  {
    name: 'carry_over_tasks', access: 'write', annotations: additive, title: 'Carry tasks over to another day',
    description: 'Plan these tasks for the next working day (or a day you give). Only the day pm keeps for them changes: nothing at their source and nothing on the calendar. Use get_day_wrapup for what is left over.',
    input: { task_ids: z.array(id('task')).min(1).max(200), to: day('The day to plan them for').optional().describe('Defaults to the next working day') },
    request: (body) => ({ method: 'POST', path: '/wrapup/carry', body })
  },
  {
    name: 'create_task', access: 'write', annotations: external, title: 'Create a task',
    description: 'Make a task in pm itself (the default: it has an identifier like SDC-12, from the project\'s task key), or, with source, an issue or task at GitHub, ClickUp or Linear, where the project follows one (pm cannot make Jira issues or Bitbucket ones), assigned to the person unless assign_to_me is false. It appears in pm straight away. GitHub issues have no due date. With parent_id (instead of project) it is made as a subtask of that task: a GitHub sub-issue, a ClickUp subtask or a Linear sub-issue, in the parent\'s repository, list or team and project (not for Jira).',
    input: {
      project: ref('project').optional().describe('The project to make it in. Not needed with parent_id'), parent_id: id('task').optional().describe('Make it a subtask of this task (pm\'s id): it goes where the parent is'),
      title: z.string().min(1).max(500), body: z.string().optional().describe('The description, as Markdown'),
      due_date: day('The due date').optional(), estimate_minutes: estimate.optional().describe('How long it is expected to take, in minutes (XS 15, S 45, M 60, L 120, XL 240). Kept in pm only, and the planner uses it for the task\'s block'),
      source: z.enum(['pm', 'github', 'clickup', 'linear']).optional().describe('Where to make it, when the project can make tasks in more than one place. Left out: in pm'),
      assign_to_me: z.boolean().default(true)
    },
    request: ({ assign_to_me: assignToMe, ...body }) => ({ method: 'POST', path: '/tasks', body: { ...body, assign_to_me: assignToMe } })
  },
  {
    name: 'start_task_thread', access: 'write', annotations: external, title: 'Start an agent on a task',
    description: 'Queue an agent on the person\'s Mac for a task, in a fresh worktree, with the task as the prompt. It starts in the app set for the project, else the one chosen in pm\'s settings (T3 Code, Claude Code or Codex), unless app says otherwise; in T3 Code it switches to the thread already open for the task. Needs the project\'s repository folder and `pm agent` running on the Mac. A project can have several folders (see get_project); then say which to use with repo, except when switching to a thread that is already open. With followup, send the agent back to the task\'s pull request instead: fix_ci to fix failing checks, address_review to answer the review.',
    input: { id: id('task'), followup: z.enum(['fix_ci', 'address_review']).optional(), app: z.enum(['t3', 'claude', 'codex']).optional().describe('The app to start in, instead of the project\'s or the account\'s'), new_thread: z.boolean().optional().describe('Start a fresh T3 Code thread even if one is open'), repo: z.string().optional().describe('Which of the project\'s folders to start in, exactly as get_project lists it') },
    request: ({ id: taskId, followup, app, new_thread: newThread, repo }) => ({ method: 'POST', path: '/launches', body: { action: 'agent', task_id: taskId, app, followup, new_thread: newThread, repo } })
  },
  {
    name: 'add_task_comment', access: 'write', annotations: external, title: 'Comment on a task',
    description: 'Add a comment to a task in pm, or to a GitHub, ClickUp or Linear task at its source, as the account pm reads it with. The text is Markdown (a picture is written ![image](address)); people subscribed to the task are notified there. Jira tasks are not covered.',
    input: { id: id('task'), body: z.string().min(1).max(65000).describe('The comment, as Markdown') },
    request: ({ id: taskId, body }) => ({ method: 'POST', path: `/tasks/${taskId}/comments`, body: { body } })
  },
  {
    name: 'rerun_pull_request_checks', access: 'write', annotations: external, title: 'Re-run failed checks',
    description: 'Ask GitHub to run the failed checks of the task\'s pull request again. Does nothing if none is failing.',
    input: { id: id('task') },
    request: ({ id: taskId }) => ({ method: 'POST', path: `/tasks/${taskId}/pull-request/rerun`, body: {} })
  },
  {
    name: 'sync', access: 'write', annotations: additive, title: 'Sync now',
    description: 'Read the sources again now (all, or one) instead of waiting for the timer or a webhook.',
    input: { source: z.enum(['github', 'clickup', 'linear', 'jira', 'bitbucket']).optional() },
    request: ({ source }) => ({ method: 'POST', path: '/sync', body: source ? { source } : {} })
  },
  {
    name: 'relieve_capacity', access: 'write', annotations: additive, title: 'Push work off an overbooked day or week',
    description: 'Move the lowest-ranked work off an overbooked day (day) or week (week: any day in it) to the next day with room, by changing the day pm keeps for each task. Nothing at a source changes, and nothing late or due that day moves. Check get_capacity first to see what would move.',
    input: { day: day('The overbooked day').optional(), week: day('Any day in the overbooked week').optional() },
    request: (body) => ({ method: 'POST', path: '/capacity/relieve', body })
  },
  {
    name: 'create_plan', access: 'write', annotations: additive, title: 'Plan a day or week',
    description: 'Propose a plan from the person\'s calendars and tasks (the AI proposes inside pm\'s rules, which are the person\'s settings). It is only a proposal: nothing reaches the calendar until lock_plan. The plan may still be drafting; read it again with get_plan.',
    input: { kind: z.enum(['day', 'week']), date: day('The day (a week starts on its Monday)').optional(), by: z.enum(['project', 'task']).optional(), instruction: z.string().max(2000).optional().describe('What to do differently, in words') },
    request: (body) => ({ method: 'POST', path: '/plans', body })
  },
  {
    name: 'revise_plan', access: 'write', annotations: additive, title: 'Ask for changes to a plan',
    description: 'Tell the AI what to change in a proposed plan ("keep the afternoon clear"). Not for a plan already on the calendar.',
    input: { id: id('plan'), instruction: z.string().min(1).max(2000) },
    request: ({ id: planId, instruction }) => ({ method: 'POST', path: `/plans/${planId}/revise`, body: { instruction } })
  },
  {
    name: 'lock_plan', access: 'write', annotations: external, title: 'Book a plan on the calendar',
    description: 'Create one calendar event per block on the person\'s Google calendar. Other people on those calendars may see them, so only do this when the person has approved the plan.',
    input: { id: id('plan') },
    request: ({ id: planId }) => ({ method: 'POST', path: `/plans/${planId}/lock`, body: {} })
  },
  {
    name: 'unlock_plan', access: 'write', annotations: external, title: 'Take a plan off the calendar',
    description: 'Remove the calendar events a booked plan made. The plan stays, to book again.',
    input: { id: id('plan') },
    request: ({ id: planId }) => ({ method: 'POST', path: `/plans/${planId}/unlock`, body: {} })
  }
];

/** The tools a connection with these scopes may use. `scopes` undefined means unknown (the stdio server), so all of them. */
export function toolsFor(scopes) {
  const canWrite = !scopes || scopes.includes('write');
  return tools.filter((tool) => tool.access === 'read' || canWrite);
}

/** What a tool call returns: the API's JSON as text, or the API's error message with the status, flagged as an error. */
export function formatResult(result) {
  if (result.ok) return { content: [{ type: 'text', text: typeof result.data === 'string' ? result.data : JSON.stringify(result.data) }] };
  const message = typeof result.data === 'object' && result.data?.error ? result.data.error : JSON.stringify(result.data);
  const hint = result.data?.code === 'insufficient_scope' ? ' This connection can only read. Disconnect it and reconnect with write access to make changes.' : '';
  return { isError: true, content: [{ type: 'text', text: `pm API error (HTTP ${result.status}): ${message}.${hint}` }] };
}
