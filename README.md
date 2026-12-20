# pm

An internal hub for client work. It pulls every in-progress project and task into one place, from five sources:

- **Notes**: written in pm (web, Mac, iPhone, iPad, `pm note`) and tied to a client, project or task. pm keeps a copy of each as a Markdown file in `~/.pm/notes` on your Mac, which you can edit in any editor; it never makes tasks from them on its own. In the editor, `/` inserts a block (headings, checklist, quote, code, table, today's date), `@` links a client, project, task or note, a click ticks a checklist box, **Make a task** turns an unticked box into a task and links the line to it, and ⌘↩ saves and closes. A note with checkboxes shows "3 of 5 done" (also in the list), and when your Mac and pm change a note at once, the copy shows what differs and you keep either version.
- **GitHub**: open issues and pull requests of the repositories you attach to projects.
- **ClickUp**: open tasks of the lists, folders and spaces you attach to projects.
- **Linear**: open issues of the teams and projects you attach to projects.
- **Jira**: open issues of the Jira projects you attach to projects.
- **Bitbucket**: open pull requests and issues of the Bitbucket repositories you attach to projects (read only).

Connect as many GitHub, ClickUp, Linear, Jira and Bitbucket accounts as you work in (the **Accounts** page). Each project
reads with the account you pin it to, or with whichever connected account can see it. See [docs/accounts.md](docs/accounts.md).

From any task you can start the work: an **agent** (in T3 Code, Claude Code or Codex) in a fresh worktree, a tab in your **terminal** (Rex, Ghostty, iTerm 2 or Terminal), the
repository in your **editor** (Zed or VS Code), or the task **copied as a prompt**.

There are three clients: the web app, the Apple app in `apple/` (Mac, iPhone and iPad), and the `pm` command line tool. The web and Apple apps are kept in step and do everything; `pm` is deliberately thin (see [docs/cli.md](docs/cli.md)): tasks, clients and projects, and the agent that connects your Mac.

pm has users, like Biz, and runs in the cloud at **pm.example.com** ([docs/authentication.md](docs/authentication.md),
[docs/operations.md](docs/operations.md)). Locally, set `SEED_USER_EMAIL` in `.env`, then sign in at http://localhost:9102 with it and `example123`; the local stack makes
that user for you. Everything specific to you (names, addresses, domains, AWS account) is in `.env` or GitHub variables, never in the repository.

## Running it locally

Like Biz, the local stack runs in Docker. You need Docker and Homebrew (for `mkcert`).

1. **One-time setup** installs `mkcert` if missing, generates the `pm.loc` certificates, and adds `pm.loc` and
   `api.pm.loc` to `/etc/hosts` (asking for `sudo` only if needed):

   ```bash
   npm run local -- setup
   ```

2. **Start the stack:**

   ```bash
   npm start
   ```

3. **Install the CLI and the agent** (the agent is what starts agents, opens your terminal and the editor on your Mac, and keeps your notes and agent usage in step):

   ```bash
   npm run cli:install
   pm agent install
   ```

   `make install` does this and installs the Mac and iPhone apps too (all three build side by side, then the agent restarts). It replaces
   `/Applications/PM.app` and the app on your phone; the phone needs `DEVICE_ID` in `apple/.env`.

| URL | Service |
| --- | --- |
| https://pm.loc:9543 | Web app |
| https://api.pm.loc:9543/v1/... | API |
| http://127.0.0.1:9182 | AdminNeo (MySQL) |
| http://127.0.0.1:18126 | Mailpit (password reset emails) |

`npm run local -- urls` prints these again, plus the direct ports (web 9102, API 9101, MySQL 9532). Ports and domains
differ from Biz's, so both stacks run side by side.

Account tokens are stored encrypted in the database, with a key `npm start` keeps in your macOS Keychain. As a
fallback, `npm start` also passes on `GITHUB_TOKEN` / `CLICKUP_API_TOKEN` from `.env`, or `gh auth token` and
`~/.config/clickup/env` (read through 1Password's `op`). Neither is written to a file.

**The local stack runs on demo data.** It holds made-up clients, projects, tasks and notes (`api/src/demo-data.js`) in a database of its
own, `pm_db_demo`, beside your real one, and no account is connected: every token is left out and the API refuses any request to GitHub,
ClickUp, Linear, Jira, Bitbucket or Google, so nothing private is in it and nothing can be changed anywhere. It makes screenshots and
tests of the apps safe and repeatable. The dates are counted from the day it is made, so `npm run local -- demo reset` makes it again when
they have gone stale. The web app's account menu and the Mac app's sidebar say *Demo data*.

To use your real database and accounts here instead, set `DEMO_DATA=0` in `.env` and `npm run restart`. Your real database
(`pm_db_development`) is never touched by the demo, so switching back and forth loses nothing. It is then read-only toward the sources
(`SOURCES_READ_ONLY`, on by default): pm reads and syncs GitHub, ClickUp, Linear and Google, and nothing is ever sent back (no new task,
status, comment, assignee, calendar event, webhook or archived email; the API refuses it with a 403, see `api/src/read-only.js`). Set
`SOURCES_READ_ONLY=0` as well to let it write. The cloud pm is neither demo nor read-only.

Day to day:

```bash
npm run restart            # rebuild images and restart
npm stop                   # stop, keeping the database
npm run local -- sync      # refresh every source now (also runs every SYNC_INTERVAL_MINUTES, default 10)
npm run local -- logs api
npm run local -- reset     # recreate and wipe the database (notes written in pm go with it; the copies in ~/.pm/notes stay)
```

### Backups

Your clients, projects, pins, plans and settings live in the database, so back it up:

```bash
npm run local -- backup            # a dump in ~/.pm/backups (outside the Docker volume); keeps the newest 14
npm run local -- backups           # list them
npm run local -- restore <file> --yes
npm run local -- backup-schedule   # every night at 2:30 (a launchd job); backup-unschedule removes it
```

Accounts' tokens are in the dump encrypted; the key is in your macOS Keychain ("pm token encryption key"), so a restore
on another Mac needs that key (`TOKEN_ENCRYPTION_KEY` in `.env`) or the accounts connected again.

## How work is organised

- A **client** is who the work is for: add one in the web app (or with `pm client add`), or from a Linear initiative. Like a project it is **active**, **paused** or **done**: the Clients page lists the active ones unless you pick another status, and a done client (what archiving used to be) is hidden everywhere else.
- A **project** belongs to a client. Add the GitHub
  repositories (one is usual; a project that combines repos can follow several), ClickUp lists, folders or spaces, and the **repository folders** on your Mac (needed for launching; one is usual, and a project that combines several repos can have more) in the project's settings.
  In the web app, the GitHub and ClickUp fields search what your connected accounts can see,
  and **Choose…** next to a repository folder opens a Finder dialog on your Mac (through `pm agent`,
  since browsers never hand a page a file's full path).
- A **task** is open, in progress, or finished (completed, or closed as not planned: the Tasks page and `pm ls --state` list each). A parent task shows how far along it is, "3 of 5", from its source's own count: GitHub and Linear sub-issues, ClickUp checklist items, Jira subtasks (see [docs/source-data.md](docs/source-data.md)). Focus tasks (the target icon, which a finished task does not have) to keep them under **Focus** on the In Progress page. A task can also be **Waiting** (with the client; it leaves your schedule until its follow-up day) or **In review**, mapped to the source's own status where there is one. When someone answers a waiting task, its row (on Needs Me, under **New replies**, and wherever it is listed) and its page offer one-tap outcomes: **Handled** (back to work) and **Wait 3 days** (still waiting; the reply stops being new and the follow-up moves out; a menu has 1 day and a week). Any task can be **snoozed** (the moon button on a row or its page, or *Snooze…* in the Mac launcher): in 1 hour, later today (three hours), this evening (6 PM, when it is at least an hour and a half away), tomorrow morning (9 AM), this weekend (Saturday 9 AM, Monday to Thursday), next week (Monday 9 AM), or a date and time you pick (SDC-255; the same for email, in the bulk bar and in Decide). On In Progress, a snoozed task that is still asleep leaves Focus and In progress for its own **Sleeping** group (SDC-275), the one that wakes soonest first (by day, then time; a snooze without a time wakes as its day starts). It uses the waiting machinery (it leaves Today, plans and Needs Me until then, and a comment does not wake it) but waits on nobody: it stays in the task lists, dimmed, with a moon, says *Snoozed until Thu, Dec 19, 6:00 PM* (or just the day, for one made without a time), and when the time comes it is listed on Needs Me under **Snooze ended** (and notified, under *Overdue* in the settings). Only pm knows: nothing is written at GitHub, ClickUp, Linear or Jira, and the snooze ends if the task is changed at its source or here. `PATCH /v1/tasks/:id {"snooze": "2026-12-19"}` snoozes until that day, `{"snooze": "2026-12-19", "snooze_at": "2026-12-19T18:00:00-06:00"}` until that moment (`snooze` is its day where you are, `snoozed_until` is what the task then carries; at most a year ahead), `{"snooze": null}` wakes it; `GET /v1/tasks?hold=snoozed` lists them. A task's title is changed at its source from its More menu (**Edit title…**, a small dialog; Save is only on for a different, non-empty title): `PATCH /v1/tasks/:id {"title": "New title"}` (GitHub, ClickUp, Linear and Jira). The CLI leaves it out on purpose. Its priority is changed the same way (SDC-233: **Priority** in the More menu or in the task page's properties, with Urgent, High, Medium, Low and None; Jira has no None since an issue always has a priority): `PATCH /v1/tasks/:id {"priority": "high"}`, or `update_task` in the MCP server, for ClickUp, Linear and Jira tasks (GitHub issues have no priority, and Bitbucket is read only). Linear's and ClickUp's own numbers are written, and Jira's own priority that stands for the level. The CLI leaves it out on purpose too.
- **Bulk actions** (SDC-232): any task list (the web app's lists, Today's, and the Mac, iPhone and iPad's) has an outlined **Select** button above its rows (on the Tasks page, at the left of its filter row, with the filters at the right), its checkbox icon in line with the rows' checkboxes, filled in while select mode is on; it puts a checkbox on each row and a bar under the list with the count and what to do to every ticked task: **Plan** (a day, or clear the plan), **Snooze**, **Focus**, **Priority** (ClickUp, Linear and Jira tasks), **Waiting…**, **Move…** (Linear tasks, to a project that follows Linear) and **Mark done**. **Select all** ticks the list's open tasks and **Cancel** (Esc on the web) ends it. One request does it, `POST /v1/tasks/batch` (`{ "ids": [1, 2], "action": "plan", "planned_for": "2026-12-21" }`; `action` is `plan`, `snooze`, `focus`, `priority`, `waiting`, `move`, `done` or `status`, with the fields `PATCH /v1/tasks/:id` takes; up to 200 ids): each task is changed exactly as that PATCH would change it, one after the other, and the answer lists `results` per task (`ok`, the updated `task`, or the `error` and `status` the source gave), so one it refuses (a pull request, a read-only account) is named without stopping the rest; the tasks that failed stay ticked for another try. Done, move and a priority write at each task's source, so they ask first; plan, snooze and focus only change pm, and a toast offers **Undo** for them and for done (waiting, a move and a priority write at the source and cannot be taken back). The `update_tasks` MCP tool does the same for an AI.. The plan's combined view (tasks beside their blocks) has no select mode. The CLI leaves it out on purpose.

Around that:

- **Today** is the page you land on: only what is overdue or planned or due today and tomorrow, with the day's calendar events among the tasks (all-day events first, then tasks with no time, the late and important ones first, then everything with a time by the clock: timed events, and tasks that have a block in the day's plan, which show it; the *Separate* layout of a planned day lists the tasks alone). On today itself an event that has already ended is greyed. A birthday (an all-day event with *birthday* in its title) is not a row: it is a small strip above the list, a cake and the name, and pointing at it shows **Message**, which opens Messages with *Happy birthday, Jane!* filled in (to their number, found in your Google contacts when the account has been connected with contacts access; else you pick the person there). A late task has a red edge and tint; an important one (in your focus, or Urgent or High priority at its source) an amber one, with a *Focus*, *Urgent* or *High priority* tag. The arrows above the list look at another day (a past day lists what was planned for it and still open, and what was finished on it; a future one lists what is planned, due or on the calendar); the day is only in the address (`/?day=2026-12-14`), never remembered, so opening Today (or **Today** beside the arrows) is always today. **Upcoming** (as a list, or as a month calendar; filter it to **All**, **Tasks** or **Events** from your calendars) and a client's **Summary** answer "what is going on now and next": plan a task for a day, see
  what changed at the sources since you looked, and copy a client's week as an update. The **Summary** lists *Done*, *In progress*, *Waiting* (who it waits on, since when and the follow-up day, as the weekly review writes it) and *Coming up*, with one line on the retainer's hours under the title (*Hours: 22h of 30h used this month, on track*) when the client has a retainer and Biz could be read; the *Copy as markdown* button copies all of it. The Mac and iPhone apps show the same text in the client page's **Week's summary**.
- The sidebar has four sections: **Focus** (Today, Needs Me, In Progress, Upcoming), **Plan and Review** (Plan, Week), **Browse** (Tasks, Projects, Clients, Notes) and **Connect** (Sources, Accounts, Agent Runs, Usage). **Needs Me** follows Today and is always listed, with a count while something is waiting on you and greyed (still a link) while nothing is. Its page groups what is waiting by why, most pressing first, each task once: **Agents waiting on you** (a question or approval pending, or the thread idle until you reply; the task's row says which: *Agent needs you*, *Agent asked you* when its last message ends on a question, or *Agent idle · 2h* with how long it has been idle; settle the thread in T3 Code, or finish the task, to clear an idle one. T3 calls a thread idle the moment its turn ends, so `pm agent` looks behind that: when a command the agent started (a build, a test run, a dev server, a `sleep`) is still running in its worktree on this Mac, the task is not waiting on you and shows *Agent waiting on a process* instead; T3 also calls a thread *waiting* while it holds a background task open, such as the watch it keeps on its pull request for checks and reviews, and pm shows that as *Agent watching its pull request* and does not list it; and the prompt pm gives agents asks them to call T3's `t3_background_wait` when they wait on a background command, which keeps the thread Working in T3 itself), **Agent work not saved** (an agent stopped, or was settled, with files not committed or commits on no remote branch in its own worktree on your Mac, which only `pm agent` can see; the row says *3 uncommitted · 2 unpushed*; a task whose agent is idle shows it under *Agents waiting on you* instead, and it clears when the work is committed and pushed, the task is finished, or the agent works again), **Pull requests to fix** (failing checks, changes requested, open comments, a merge conflict), **Review requested** (pull requests GitHub says you were asked to review, in the repositories pm follows; they open at GitHub), **Assigned to you** (with **Got it**), **Merged, to wrap up** (a task whose agent's pull request merged and that you have not wrapped up: a *Wrap up* button opens the [workflow](docs/workflows.md#wrap-up)), **Follow up** (waiting, and the day has come), **Overdue** (the longest first; a waiting task is never overdue) and **In review** (a task in review whether you review it or someone else does: pm cannot yet tell the two apart, so they are together). **Filters** (SDC-281, web, Mac, iPhone and iPad) narrow the page by why it needs you, client, project and source: the choices are what is on the page now, with a count each, and the web page keeps them in its address (`/attention?client=acme&source=github`). Review requests and mentions belong to no client or project, so those two filters leave them out; **Decide** still goes through everything. Each row is the usual task row, so a pull request's problems, who assigned a task and how long it has been waiting are on it. Planning an overdue task for a day takes it off the list. **Decide** (SDC-241, in the page's title row while anything waits, even one thing; also *Decide What Needs Me* in ⌘K and the Mac launcher, or `/attention?decide`) opens a dialog that goes through everything on the page one at a time, in the page's order: the item, why it is there, and the few things to do about it (**Mark done**, **Snooze** until tomorrow, next week or a day, **Chat with the agent** or **Start an agent**, **Waiting…**, **Got it** on an assignment or mention, **Handled** or **Wait 3 days** on a reply, **Review at GitHub**, **Open**). Each of those takes the item out of the loop. **Skip** (or ⌘→) sends the item to the back, **Back** (or ⌘←) brings the last skipped one forward again, and ⌘1 to ⌘9 press the actions in the order they are listed (each button shows its number; a menu opens; Ctrl does the same off the Mac, and a browser may keep ⌘1 to ⌘9 for its own tabs). The loop goes on until every item is decided (the dialog says so, and can be closed at any time). The Apple app has the same sheet. The API answers it at `GET /v1/attention?today=2026-12-14` (`summary=true` for the count alone, which is what the sidebar asks for). **Sources** (how each source syncs, its webhooks, the Linear projects and initiatives, and the `pm agent`) and **Accounts** are two pages of their own, under **Connect** (they were two tabs of one Connections page until SDC-281). **Agent Runs** is a reference page. Starting a meeting note (**New Meeting**, on Notes) and onboarding a client (**Onboard Client**, on Clients) are buttons there, and commands in ⌘K and the launcher. Page titles and menu items are in Capital Case.
- The **Tasks** page (a filter with nothing chosen is only its icon) filters by client, project, source, state, due (overdue, today, this week, no due date), priority, assignee, unplanned (no day planned for it), focus, stale and text, and sorts by due date, last updated, priority or title (`GET /v1/tasks` takes `due`, `priority`, `assignee` (a name, or `none`), `unplanned=true` and `sort`, with `today` the day it is for you; `GET /v1/tasks/assignees` lists who has open tasks). **Save view** keeps the filters and sort under a name (`saved_views` in `/v1/preferences`, the whole list sent to change it, so a name is added, replaced or removed by sending the list as it should be), per person: they are listed above the filters, in ⌘K and in the Apple apps and their launcher. The `pm` CLI leaves them out on purpose.
- Each sidebar section (Focus, Plan and Review, Browse, Connect) folds away when you click its name, in the web app and the Mac and iPad apps. It is saved per person at the server (`GET`/`PATCH /v1/preferences`), so every browser and device of yours agrees.
- Each subheading over a list of tasks (Overdue, Today and the rest on Today and Upcoming; Agents, Focus, In progress and Sleeping; the groups of the weekly review) folds its list away when you click it; its count stays. The web app remembers which you folded in that browser. The Mac, iPhone and iPad apps fold the same headings, for as long as the page is open. The `pm` command line prints plain text, so it has nothing to fold.
- The **Agents** section of the dashboard shows the T3 threads pm started that are working or waiting for you, and a
  task shows its pull request. Edit a prompt before starting (and give a client or project standing instructions and a
  model).
- A task can be sized (SDC-228): **XS** (15 minutes), **S** (45), **M** (60), **L** (120) or **XL** (240), as a small **Estimate** chip in the New Task form (its menu has the sizes; none chosen: no estimate, as before) and as the same chip in a task's properties (SDC-238; its menu has **No estimate** to clear it). It is pm's own (nothing is written at the source), shows as the usual estimate chip, and the planner books a block of that length (see [planning](docs/planning.md)). A new task can also be given a priority (`priority` on `POST /v1/tasks`: urgent, high, medium or low, set at the source after the task is made, for ClickUp and Linear; the New Task form has a **Priority** chip for them). The estimate, in the API, is `estimate_minutes` on `POST /v1/tasks` and `PATCH /v1/tasks/:id` (null clears it), and in the MCP's `create_task` and `update_task`; the CLI leaves it out.
- A New Task form closed without making the task is remembered (SDC-251; web, Mac, iPhone and iPad): the next plain New Task opens with its title, description, client, project, place and options as they were left, until a task is made from it or its text is emptied; the **Cancel** button throws it away instead (closing with Esc or a click outside on the web, or swiping the sheet down, keeps it). A form started from text (a selection, a shared page, a comment) or a subtask's starts from scratch and leaves the remembered one alone. It is kept on that device (the browser's, or the app's), not synced.
- The New Task form is done from the keyboard alone (SDC-283): on the web, Tab goes through the client and project, the title, the description (Tab leaves it unless the cursor is in a list item, where it indents), the options (the due date lights up while the keyboard is on it), Cancel and Create; on the Mac, ⌘1, ⌘2 and ⌘3 open the client, project and place lists, and Tab and Shift-Tab in the description move on to the next field and back instead of writing a tab (Tab in a list item still indents it).
- Every project and client page has quick links to its repository, ClickUp and Linear places; ⌘K searches
  everything (from an index the server keeps in memory and makes again after each sync or change, so it answers as you type) and offers *New task*, commands (*Sync all sources*, *Plan my day*) and the pages. Before you type it lists what needs you (agents waiting, focus, due or planned, in progress), as the Mac launcher does, and the arrow keys and Enter drive it (it and the New task dialog can be moved by dragging their top edge); a new task's title loses one trailing period, so a dictated sentence reads as a title; Biz (optional) can bring its clients in.

## Planning

**Plan** looks at your Google calendars and your late, in-progress and upcoming tasks and proposes the day's or week's
agenda. Approve it in one click or edit first; booking creates the calendar events. The AI (Claude) proposes through your
subscription (`claude -p`, run by `pm agent`), with pm's own rules as the backup. Work hours, breaks and block sizes are
settings. **End of day** (a section at the bottom of Today) closes the day: what got done and what is left over, which you carry to the next working day in one click (web and apps). **Week** is the one page for a week, by where it is: a week to come is the Start of Week kickoff, the current week adds *So far* (done, slipped, in progress, coming up, by client), and a week that is over is the Weekly Review (what was done, and what was planned in it and is still open), on the web and in the apps. **Sweep Follow-ups** goes through the tasks you are waiting on whose follow-up day has come, one at a time: nudge them with a chaser the AI drafts (to copy; pm sends nothing), snooze, resolve or drop each, then see a one-line recap (web and apps; not in the CLI). See [docs/planning.md](docs/planning.md) for setup.

## Mac app

A native app in `apple/` with a Raycast-style launcher (⌃⌥Space, or your own shortcut: search tasks, make a new task (⌃⌥N, with any selected text as its description; on iPhone, from the share sheet), plan your day, book the plan) and the whole
web app in a Linear-style window. `cd apple && make run`, or `make install-mac`. See [docs/apple.md](docs/apple.md).

## Launching work

The API runs in Docker and cannot start apps on your Mac, so the web app **queues** a launch and `pm agent`, running on
the Mac, picks it up at once (its request for work is held open by the API, up to 25 seconds, and answers the moment a launch is queued), runs it, and reports back (the web app shows the result as a message). Queued launches expire
after 10 minutes.

| Action | What happens |
| --- | --- |
| Start Agent | In T3 Code (the default; choose another app below): if a T3 thread for the task is still open (one pm started, or one with the task's title on its branch, and not settled or archived), switches T3 to it. Otherwise `t3 thread start` in a new worktree from origin's default branch (or the project's base branch), on a branch named for the task (`CU-<id>_<Name>` for ClickUp, `<number>-<name>` for GitHub, `pm-<id>-<name>` otherwise), with the task as the prompt. A task that comes back under the same id (a recurring ClickUp task: finishing it starts the next one) gets a branch for each round, so the worktree and branch of the last one are never in the way: once the pull request of the task's last run is merged or closed, the next launch is on `CU-<id>_<Name>-2`, then `-3`, and so on (a task that merges straight into the default branch counts its round as over when the thread settles), and it starts a thread of its own instead of reopening one from an earlier round; until then a launch carries on with the round's branch. The task's `branch` and prompt always name the branch the next launch will use. `pm agent` also checks the repository before it starts a new thread: when that branch already exists, here or on origin (a task whose earlier work had no pull request to end its round, or one started before this existed), it starts on the next free name (`-2`, `-3`, …), names it in the prompt it sends, and tells pm, which keeps the name with the run so the next round counts from it. Adds the folder to T3 first if needed, then switches the T3 Code app to the new thread. A task that is not started yet is also marked in progress at its source. Once a task has an agent, the button in a task list reads **Start a New Agent** and always starts another (the task's page has **Open Agent** beside it, with **Start a new agent** in the menu next to it, and the More menu reopens the one working on it). |
| Read an agent's last message | The **Read the agent's last message** icon button on an agent in a task's page (web, Mac, iPhone and iPad) shows the last thing the agent said in its thread, as Markdown, in a dialog that says *Reading the thread…* until it arrives. Nothing is kept: `pm agent` reads it from T3 Code on your Mac (`t3 thread show`) when you press the button, and the answer comes back with the launch (`output` `{ status: "read", reply }`; `reply` is null when the agent has not said anything yet), which pm prunes after a day. It works for a thread that is done too. `POST /v1/launches` with `action: read-thread`, `task_id` and `thread_id`; follow it at `GET /v1/launches/:id`. The launcher does not list it: it needs a thread picked, and the task's page is where the threads are. |
| Message an agent | The **Message** icon button on an agent in a task's page (web, Mac, iPhone and iPad) writes to a T3 thread that is already open: `pm agent` hands the text to `t3 thread send` as typed, so a busy agent takes it as its next turn and one waiting on a question as the answer. A `/` suggests skills as you type, as in Claude Code, from the skills on your Mac (`~/.claude/skills`, `~/.claude/commands` and your installed plugins' `plugin:name`), which `pm agent` keeps up to date in pm (`GET` and `PUT /v1/agent/skills`); a **Skills** button inserts the `/` for you. The **Skill** icon menu beside **Message** runs one in two clicks, without opening the thread: the skills you ran lately (`recent` in `GET /v1/agent/skills`, from your earlier messages), then **All skills…**, a searchable list of every skill (type to filter, Enter runs the first); choosing one sends `/name`. **Wait for the reply** (a checkbox in the message box) makes pm wait for the agent to finish its turn and show what it said: `pm agent` runs `t3 thread send --wait` beside its other work (so a long turn holds nothing up), the launch stays running until the agent has replied (or two hours have passed), and finishes with `output` `{ status, reply, error }` (`completed`, or `waiting` when the agent ended on a question for you); the page shows a toast with **Read**, which opens the reply as Markdown. A thread that is done takes no messages. `POST /v1/launches` with `action: message`, `task_id`, `thread_id`, `text` and, to wait, `wait: true`; follow it at `GET /v1/launches/:id`. |
| Follow-up pull requests | A thread that is asked for more after its pull request was merged makes new ones (SDC-237). `pm agent` finds them when T3 counts more than one for a thread (the ones the agent named in its messages, in the same repository, read at GitHub with `gh`), and the task's *Pull requests* section lists every one, newest first, each with its state (web, Mac, iPhone and iPad). A thread with an open follow-up keeps being watched after its first one is merged, and a finished thread is looked at again every 2 minutes (for a month after it was started), so one that is used again for a follow-up goes back to *Running* in the task's Agents section instead of staying *Done*. |
| Add an existing thread | **Add an existing thread…**, in the menu beside Start Agent in a task's Agents section (web, Mac, iPhone and iPad), connects a T3 thread that was started outside pm (paste its id, as `t3 thread list` shows it, or its link). pm then follows it as one it started: `pm agent` reads its state, pull request and screenshots, a notification comes when it needs you, and **Start Agent** switches to it while it is open. It is kept until it is done (or its pull request is merged or closed), and the **Disconnect** icon on its row stops following it (it stays in T3 Code; a thread pm started has no Disconnect). `POST /v1/tasks/:id/threads` (`{ thread }`) and `DELETE /v1/tasks/:id/threads/:row`; the CLI leaves it to the apps. |
| Work started outside pm | A thread started in T3 Code (or from a terminal) for a task, without pm, is found and connected for you. Every two minutes (every 30 seconds while an app is open) `pm agent` lists the open T3 threads in the folders of pm's projects that no task follows and reads each one's branch (once, until the thread changes). pm connects a thread to the open task whose branch name it is, the names pm gives branches (`CU-<id>_…`, `eng-123-…`, `pm-<id>-…`), also after the task was renamed (the identifier is what counts); a GitHub issue's number is the same in every repository, so it counts only for a project whose folder the thread is in, and when exactly one issue has it. Nothing is guessed from a thread's title, a thread on the default branch is left alone, and one that is done, archived or spawned off another thread is not looked at. It then shows in the task's Agents section (*Found by its branch*) like one you added by hand, and **Disconnect** stops following it for good (pm remembers). `GET /v1/threads/adopt` (where to look and what is already known) and `POST /v1/threads/adopt` (`{ threads: [{ thread_id, link, title, branch, folder }] }`, answers `{ adopted }`); the CLI has no command for it, the agent does it. |
| Work left in a worktree | When a thread stops (idle, needs you or done) in a worktree of its own, `pm agent` looks at it with `git status` and `git rev-list HEAD --not --remotes` (never taking git's optional locks, so it cannot get in the way of the agent's own commit) and tells pm the files not committed and the commits on no remote branch. They show as a chip on the task (*3 uncommitted · 2 unpushed*, in lists, the Decide dialog and the task's Agents section; web, Mac, iPhone and iPad) and, once the thread has stopped, in Needs Me under **Agent work not saved**. A working thread is not looked at (its warning clears); a thread in the project's own folder has no worktree of its own, so it says nothing; a merged or closed pull request's commits are not counted as unpushed (the branch is usually deleted after a merge), but files not committed still are. `thread_dirty` and `thread_unpushed` on a task, `work_dirty`, `work_unpushed` and `adopted` on a thread of `thread_states`; reports carry `work: { dirty, unpushed }`. |
| Research with AI | For a task that is not code (*Research best open source CRMs*): **Research with AI**, in the task's More menu and the menu beside Start Agent (web, Mac, iPhone and iPad), for an open GitHub, ClickUp or Linear task. `pm agent` runs `claude -p` on your Mac with your own Claude login, in no repository and with web search and page reading only (no files, commands or MCP servers), from a prompt made of the task, its description and the client's and project's instructions. It takes minutes and does not hold up other launches. When it is done, pm posts its answer as a comment on the task at its source, mentioning you (`@login` on GitHub, a profile link on Linear, a tag on ClickUp), and moves the task to In Review (the source's own status where it has one, else pm's mark alone, as for GitHub issues). A task not yet started is also marked in progress when it starts. **Talking back:** the answer is posted as you (pm only holds your credentials), so its comments end with *Start a reply with `/ai` to ask the AI more*, which is also how pm tells them from yours. A comment of yours that starts with `/ai` or `@ai` (also `agent`, `bot` and `pm`, with either `/` or `@`: `/ai`, `@bot`, `/pm`) is a reply: pm queues another research with the task, the conversation so far (the AI's comments as the AI's) and your message, and the answer comes as the next comment, moving the task back to In Review. It works for a comment made on the task's page and one made at the source (GitHub, Linear or ClickUp, through its webhook, so only where webhooks are live); only comments by one of your own connected accounts count, so no one else on a shared task can start the AI. `@ai` and the others are real names on GitHub and notify whoever has them, so `/ai` is the safe one there. If the AI fails, or the comment cannot be posted, the launch fails with the reason, a notification says so, and the answer stays with the launch. **From a comment** (SDC-219): every comment on a task's page (web, Mac, iPhone and iPad), the AI's answer most of all, has an actions menu: **Start an agent from this comment** (a coding agent in a new thread of the task, whose prompt is the task's with the comment added as what to work from; it appears in the task's Agents section like any other; `POST /v1/launches` with `{ task_id, action: "agent", comment: { body, author } }`), **New task from this comment…** and **New subtask from this comment…**, which open the New task form started with the comment's text (the AI's lead-in and reply hint left out, the first line as the title). `POST /v1/launches` with `{ task_id, action: "research", prompt? }`; **Progress** (SDC-286): both run in the background and say nothing until they comment, so the task's **Agents** section lists each run as a row (web, Mac, iPhone and iPad): *Waiting for pm agent* (queued; *Not started* if pm agent never picked it up within ten minutes), *Running* with how long and what it is doing now, *Done* or *Failed* with the reason. `pm agent` runs Claude with `--output-format stream-json` and sends each tool it calls (*Searching the web: …*, *Reading example.com/page*, *doop: create frame*) to `POST /v1/launches/:id/progress` `{ steps: ["…"] }` as it goes; the latest 40 are kept with the run, under a **What it did** fold that stays after it ends. While a run is open the row is read every three seconds, and the page reloads once the last one ends (the comment is there by then). Runs that ended in the last week (the latest five) are listed; `GET /v1/tasks/:id` has them as `background_runs` (no prompt, only `{ id, action, status, message, reply, steps: [{ at, text }], created_at, started_at, finished_at }`) and `GET /v1/tasks/:id/background-runs` has just those. An older `pm agent` that sends no progress still shows the run's state. The CLI leaves it to the apps. |
| Design with AI | For a task that is design work (*Design the pricing page*): connect your design tools once, then **Design** (the Agents section's split button and **Create & Design** in New Task, on the web, Mac, iPhone and iPad) for an open GitHub, ClickUp or Linear task. **Connecting:** under **Sources → pm agent → Design tools** (the Apple apps' Settings → Apps and Agents), **Connect a design tool**: Doop (a local instance's address goes in *Address*), Figma or *Another tool*, each with its **MCP server in Claude Code** (what `claude mcp list` shows: `doop` and `claude.ai Figma` by default) and optional notes for the agent. pm keeps no logins: the tools are the MCP servers you already set up in Claude Code, and Design is offered only while one is connected. `pm agent` runs `claude -p` on your Mac with your own Claude login, in no repository, allowed web search, page reading and the tools of those MCP servers only (no files or commands), from a prompt made of the task, its description, the client's and project's instructions and the list of connected tools. It takes minutes and does not hold up other launches. When it is done pm posts what it made (a summary with links to each canvas, frame or file) as a comment on the task mentioning you, and moves it to In Review, as Research does. A reply to that comment (`/ai …`) is answered as a research, on the web, not in the design tools. `GET`/`PATCH /v1/settings` carry `design_tools` (the whole list, `{ id, kind: doop|figma|other, name, server, url, notes }`), `GET /v1/tasks/:id` has `design_tools` (`{ id, kind, name }`), `POST /v1/launches` takes `{ task_id, action: "design", prompt? }` (409 with no tool connected), and `last_agent_type` can be `design`. The CLI leaves it to the apps. |
| Open in terminal | Opens the terminal you chose (Rex by default; see [docs/terminal.md](docs/terminal.md)) in the repository folder. Rex opens the project's session (one per project, named with its slug) with a new tab for the task and switches the Rex app to it; Ghostty, iTerm 2 and Terminal open a new window or tab. |
| Open in editor | Opens the repository folder in the editor you chose (Zed by default, or VS Code). |
| Copy as prompt | Copies the task, written as a prompt, to the clipboard. |

**Which terminal and editor open.** Under **Sources → pm agent** (and the Apple apps' Settings → Apps and Agents), **Open terminal in** (Rex, Ghostty, iTerm 2 or Terminal) and **Open editor in** (Zed or VS Code) are saved per person: each person's launches use their own. **pm repository** (the same place, and the Apple apps' Settings → Apps and Agents) is where pm itself is checked out on your Mac: with it set, *Update available* in the Mac and iPhone apps updates from it through pm agent instead of opening the release (see docs/operations.md).

**Which app an agent starts in.** Agents come in types, and each type has its own default app. **Coding** agents (Start Agent) use the app you
chose under **Sources → pm agent → Coding agents in** (the Apple apps' Settings: T3 Code, Claude Code or Codex); **research** agents
(Research with AI) use **Research agents in** (Claude, the one so far); **design** work (Design) runs in Claude too, in the design tools connected under **Design tools** just below. A project can use other apps for either (its settings; `default` follows
the account's setting again). The Start Agent menu picks a coding app for a single launch. `GET`/`PATCH /v1/settings` carry `agent_app` and
`research_app` (with `agent_apps` and `research_apps`), and a project `agent_app` and `research_app`.

| App | What starts |
| --- | --- |
| T3 Code (default) | The T3 thread described above. pm follows it afterwards: the Agents section shows when it is working or needs you. |
| Claude Code | A git worktree on the task's branch (from origin's default branch or the project's base branch) under `~/.pm/worktrees/<repository>/<branch>`, then `claude` with the task as its prompt in a new tab of your terminal, started in that worktree. |
| Codex | The same with `codex`. |

Claude Code and Codex need their command on PATH (run `pm agent install` again after changing PATH), your terminal installed, and the task's
prompt goes through a file (`~/.pm/worktrees/<repository>/.prompts/`). pm does not follow them afterwards, and a model or provider
(T3 Code's) does not apply to them.

A project with more than one repository folder asks which to use before it starts an agent, opens a terminal or the editor (the web and Apple apps show a list). The one exception is switching to a T3 thread that is already open for the task: pm finds it in any of the folders.

Agents don't push or open pull requests unless asked: the prompt says so. Turn that on for a client (its settings) and its agents push the branch and open a pull request when they finish;
a project can follow its client or set its own.
Merging is off too. Turn on **Merge when an agent finishes** for a project and the prompt tells the agent that, on success and with nothing more to
ask you, it waits for the pull request's checks to pass and merges it, or, when no pull request is opened, merges the branch into the default
branch. With **Merge when done** on, **Move to In Review when the pull request is merged** (also per project, off unless turned on) moves the task to its In Review status once `pm agent` sees the agent's pull request merged: Linear, ClickUp and Jira, where the team or list has such a status (GitHub has none, so nothing changes there). **Mark the task done when the pull request is merged** (also per project, off unless turned on, and in place of In Review when both are on) finishes the task at its source instead, and leaves it on Needs Me under **Merged, to wrap up** for the [Wrap up workflow](docs/workflows.md#wrap-up). The New Task form has one split button, like Gmail's Send. Its main action is the type of agent last started on that project: **Create & Code** (a task and a coding agent on it, the same as pressing Code on the new task; a project with several folders asks which to use) or **Create & Research** (a task and the AI researching it); with none started yet it is **Create & Code** where the project has a repository folder and plain **Create** where it has none. The arrow at its end drops down the others (**Create & Code** needs the folder, **Create** makes the task alone). A task's own Agents section has the same split button, **Code** or **Research** first by what was last started on that task, else on its project (`last_agent_type` on `GET /v1/tasks/:id` and `GET /v1/projects`: `coding`, `research` or null), with the other type, another coding agent and *Add an existing thread…* in the arrow's menu. It ends with **Open a pull request when done** and **Merge when done** boxes, filled in from the project's settings
and changeable for that one task.
For a change people will see, the prompt also asks for a few screenshots: in the pull request when one is opened, otherwise as images in the agent's last reply. A task's **Artifacts** section gathers those screenshots and any link to another site the agent gave (as a card with the page's Open Graph picture, title and description, read through pm and remembered only in memory): see [docs/apple.md](docs/apple.md).
pm shows them on the task as small thumbnails under its pull request and its agent (see [docs/apple.md](docs/apple.md)): a pull request's are read from its description at GitHub, a reply's are
found in the T3 thread by `pm agent` and kept by pm.

## Command line

```bash
pm ls                      # open tasks
pm show 12                 # one task
pm new "Fix nav" -p acme/site # make an issue or task at the project's source, assigned to you
pm done 12                 # finish task 12 at its source (GitHub, ClickUp or Linear)
pm projects                # projects; pm clients lists clients
pm project edit site --repo ~/sites/acme/site
```

Everything is in [docs/cli.md](docs/cli.md). Every command takes `--json`.

## Tests

```bash
npm test          # API
npm run test:cli  # CLI
npm run test:apple # Mac app (needs Xcode); `make -C apple test-contracts` runs only the decoding of contracts/
npm run test:e2e  # the web app in a browser, at desktop and phone width (after `npm ci --prefix e2e`; see below)
npm run lint
npm run contracts # the API's answers against contracts/ (starts a throwaway MySQL in Docker)
```

`contracts/` holds the API's real answers for the endpoints the clients read. The API test checks them against the server, and
the CLI (`cli/src/contract_tests.rs`) and Apple (`apple/PMTests/ContractTests.swift`) tests decode them, so a change to the API
that a client can't read fails a test instead of showing up in use. After a deliberate API change run `npm run contracts:update`,
look at the diff, then `npm run test:cli` and `npm run test:apple`. The files are made from MySQL, not the in-memory store the
other API tests use, because the two differ in places.

The browser test (`e2e/`, Playwright) signs in to the built web app against the real API on an in-memory store and opens a task, at desktop and
phone width. It is a project of its own (like `cdk/`), so the images never install it, and it uses ports 3190 and 3191 and builds into
`web/.next-e2e`, so it never touches a running stack. One-time: `npm ci --prefix e2e && npx --prefix e2e playwright install chromium`.
CI runs the CLI's tests (`cargo test`, `cargo clippy`) and this one on every pull request that touches what they cover. The Apple app's tests
(`make -C apple test`, and `make test-ios` for the simulator) run by hand, not in CI: after a change to the API's answers (`npm run contracts:update`),
run `npm run test:apple` so a model the app cannot decode is caught.

## Documentation

- [docs/cli.md](docs/cli.md): the `pm` command and the agent.
- [docs/source-data.md](docs/source-data.md): what each source offers that pm does not use yet, ranked by usefulness.
- [docs/workflows.md](docs/workflows.md): the Workflows (Onboard Client, New Meeting, Meeting Follow-up, Hand Off or Pause a Client, Sweep Follow-ups, Scope a Project, and the Week page).
- [docs/timeline.md](docs/timeline.md): a project's target date, milestones (pm's, GitHub's, Linear's) and progress, and the timeline drawn from them.
- [docs/usage.md](docs/usage.md): what agents used and cost, on a task, a client and for the account, and Claude's limits.
- [docs/accounts.md](docs/accounts.md): connecting GitHub, ClickUp, Linear, Google and Biz accounts.
- [docs/planning.md](docs/planning.md): planning a day or week from your calendars and tasks, with AI, and the Google setup.
- [docs/email.md](docs/email.md): your Gmail inbox as rows on Needs Me (read, reply, archive; nothing saved in pm), and its setup.
- [docs/authentication.md](docs/authentication.md): users, sign-in, sessions, API keys, and how the `pm` command and Mac app sign in.
- [docs/notifications.md](docs/notifications.md): what pm tells you (review requests, your pull requests, overdue, agents, failing sources), push and email, and the daily digest.
- [docs/operations.md](docs/operations.md): the cloud pm on AWS: first-time setup, secrets, backups, releases.
- [docs/mcp-server.md](docs/mcp-server.md): pm as an MCP server, so an AI can read and change your work.
- [docs/terminal.md](docs/terminal.md): the terminals and editors pm opens, and how it uses Rex.
- [docs/apple.md](docs/apple.md): the Mac app, its launcher, and how to build it.
