# Workflows

A **Workflow** is a short, step-by-step routine over what pm already knows: it looks at your tasks, clients, notes and calendar, asks you
to decide item by item, and writes only when you confirm at the last step. Each is a page in the web app (`/workflows/…`), a screen in the
Mac, iPhone and iPad app, a command in ⌘K and in the Mac launcher, and (where it fits a daily routine) a page in the sidebar. They are not in
the `pm` command line, which stays a thin way to read and change tasks, clients and projects.

How they behave, for all of them:

- **Nothing is written before the last step.** Every choice you make is held on the page. The last step lists exactly what will be done
  and does it; an item the source refuses is shown with its reason, and the rest still go through.
- **pm never makes tasks from notes on its own.** AI can propose them, you tick the ones to make.
- **AI drafts** (a recap, a status note, an away message) run through `pm agent` on your Mac, as the tasks AI finds in a note do
  (`POST …` to ask, `GET /workflows/drafts/:launch` to read the answer). They fill a box you edit. pm sends nothing: a draft is for you to
  copy or open in your own mail app.
- **A paused client is not planned.** A client set to *Paused* (a holiday, a retainer on hold) leaves the planner, the overbooking
  warnings and the retainer warnings; its tasks still show on every other page. See [planning.md](planning.md).

## The Workflows

| Workflow | Where | What it does |
|---|---|---|
| **Add client** | Clients → Add client, `/clients/new` (`/workflows/onboarding` redirects) | Sets up a client, optionally with its first project and a GitHub repository for it. Nothing is made in Linear or ClickUp. |
| **New Meeting** | Notes → New Meeting, `/workflows/meeting` | Starts a note for a meeting, tied to a client or project, with its attendees and room for an agenda, notes and action items. A calendar event with guests, from two days back to two days ahead, has a **Make a note** button in its details (web, Mac, iPhone, iPad) that opens this form filled in: the client and project pm matches from the title, the invitation and the guests' email domains (on the web the reason is the tooltip of **Client**), the title, the day and the guests. On the Mac, **Record** does the same for a recording. |
| **Scope a project** | Projects → Scope a Project, a project's **Scope work** (in its More menu), a note's **Scope a project**, `/workflows/scope` | AI proposes a project, its milestones and tasks from a brief, an email or a call; you edit it, and pm makes it when you confirm. |
| **Meeting Follow-up** | Notes → a note's **Follow up** button, `/workflows/meeting/<note>/follow-up`; the list of waiting meetings at `/workflows/meeting/follow-up` | Turns a meeting's action items into tasks you tick, and drafts a recap email. |
| **Hand Off or Pause a Client** | A client's page, Clients, `/workflows/client-pause` | Going away or handing a client over: a decision for each open task, a status note, an away message, and the client out of planning until you are back. |
| **Follow-ups** | Needs Me and Tasks → Waiting, `/workflows/waiting-sweep` | Goes through every task you are waiting on whose follow-up day has come: nudge (AI drafts a chaser), snooze, resolve or drop. See [planning.md](planning.md#sweeping-follow-ups). |
| **Week** (Start of Week) | Plan and Review → Week, `/week` (`/workflows/start-of-week` redirects) | A Monday kickoff: the week ahead, what needs a decision, then the week's plan. |
| **Wrap up** | Needs Me → *Merged, to wrap up*, a task's More menu → *Wrap up…*, `/workflows/wrap-up` | Closes the loop on a task once its pull request merged: mark it done, record what shipped, tell the client, see what is unblocked. See [Wrap up](#wrap-up). |

The launcher (⌘K on the web, ⌃⌥Space on the Mac, the search sheet on iPhone and iPad) has a command for each, and the web palette lists them
from one list (`web/lib/workflows.js`).

## Start of Week

Start of Week is the kickoff half of the **Week** page (`/week`, SDC-281), and the Weekly Review is its look-back half. Which one you get depends on where the week is: a **week to come** shows the kickoff alone; the **current week** shows the kickoff with a fourth step, **So far** (after *The week ahead*): the totals and each client's tasks, done, slipped, in progress, waiting and coming up; a **week that is over** shows the review alone (*Done*, and *Not finished*: tasks planned or due in that week that are still open; pm does not keep what was under way or waiting back then). The arrows step a week, *This Week* returns, and `?week=` takes any day of a week. The review's API is `GET /review?week=<Monday>&today=<day>` (it answers `mode`: `past`, `current` or `future`, and `week`); `GET /review?days=7` is unchanged. Old links to `/review` and `/workflows/start-of-week` open Week.

The kickoff is a three step flow. It reads; it changes only what you decide on step 2, and it never plans for you.

1. **The week ahead**: a seven day calendar, Monday to Sunday (Saturday and Sunday open on the coming week), a column a day wherever the page is wide enough for seven (on the Mac always; the days stack on a phone; SDC-281). Each day's heading says
   how much is planned against the working day and how many tasks are due, with a flag where a day is **overbooked** (with the same
   one-step *Relieve* the Plan page has); under it are that day's meetings and events (all-day ones first). Calendar events come from
   the calendars you plan with, as everywhere. On a phone the days run one under another.
2. **Decisions**: what is behind or waiting on you. **Overdue** tasks, **follow-ups** whose day has come (or a reply came in) and
   **tasks with no due date** that are planned, in progress or in Focus (set the date right there; it is written through the usual
   task update, so it reaches the source where the source has due dates). Below them, the **retainers** that are behind pace or heading
   for an overrun (read from Biz in the background, so the page is not held up by it). A paused client is left out.
3. **Plan the week**: opens the week planner on that Monday (`/plan?kind=week&date=…`). When a week plan already exists it says whether
   it is a draft or booked and opens it. The Workflow never plans by itself.

**Copy as markdown** (on the page, and `markdown` in the API answer) gives the whole kickoff as text. `GET /workflows/start-of-week?week=YYYY-MM-DD`
answers it (`api/src/planning/kickoff.js`), and the read-only MCP tool `get_week_kickoff` returns the same ([mcp-server.md](mcp-server.md)).

The launcher has a **Week** command (Agenda) and, on a Monday (and on Sunday from 2pm, when the planner starts opening on the
next day) while no plan for that week exists, a line in its empty state: *It's Monday: plan the week*. It reads the week's plans with
the other things the launcher reads when it opens, and only on those days.

## Meeting Follow-up

After a meeting, four steps:

1. **The notes**: the note as written, and who was there (its *Attendees* line). Edit the note first if something is missing.
2. **Action items**: AI proposes them from the whole note. **Every one starts unticked**; tick the ones to make into tasks. Each has a title,
   a description (Markdown), a due date (filled in only when the notes name a day), **Waiting on** (filled in only when the notes say someone
   else owes it) with a follow-up day, and the project and place it is made in (the note's project to start with, or *Somewhere else* per
   task). You can also add a task by hand.
3. **Recap email** (optional): AI drafts it for the attendees; you edit it, then **Copy** it or **Open in mail** (your mail app with the
   subject and text filled in). **pm never sends it.**
4. **Review and create**: lists exactly what will be made. Tasks are made one by one through the usual route (`POST /tasks`), and a *waiting on*
   becomes a hold on the new task (`PATCH /tasks/:id`). A task that cannot be made says why and can be tried again; one whose hold was
   refused is still made. The follow-up is marked **done** when everything ticked was made (or **skipped** with *Skip the follow-up*).

**pm never makes tasks from a note on its own**: asking AI and reading its answer create nothing (`api/test/meeting-followup.test.js` pins it).

A meeting note **waits for its follow-up** (a *Follow up* badge in the Notes list, and a button on the note) when it was made by **New Meeting**
or recorded on the Mac. Notes that already exist are not marked: use *Follow up* on any note to go through it. A meeting left
without a follow-up for 30 days stops being listed in the launcher.

The launcher has a **Follow up on a meeting** command (Create) and, while meetings wait, a line in its empty state: *Meeting notes with no
follow-up yet (2)*, which opens the newest. The Apple apps' follow-up makes every task in the one project and place chosen at the top
(the web page also lets one task go *Somewhere else*).

## Hand Off or Pause a Client

On the web, what you have not applied is kept per client, ⌘↩ reviews and applies, the last screen keeps the away message (**Copy**, **Open in Mail**), and with no client chosen the paused ones are listed with **Resume**.

Five steps, the last of which is the only one that writes:

1. **Who and when**: the client, whether you are *away*, *handing it over* (to someone you name) or *pausing* it, the first day and the day you are back (optional).
2. **Everything open**: the client's open tasks in three groups (open, waiting on someone, in review), each with a choice: **Leave as it is**,
   **Set aside until…** (a day, the one after you are back to start with; pm's own snooze, nothing is written at the source), **Hand over**
   (marks it *waiting on* whoever covers, with a follow-up day, in pm only; needs a name on step 1) or **Drop** (closes it at its source: GitHub
   issues are closed as not planned). **Set all** does a whole group at once. Meetings in the time that may involve the client are listed
   (matched by its name, or a project's, in the title, text or guests: a guess, and read-only; pm never changes your calendar).
3. **Status note**: AI drafts a note from your decisions for whoever covers, or for you on your return. It is saved as a **note on the
   client** when you apply (and `pm agent` syncs it to your Mac like any note), unless you untick it.
4. **Away message** (optional): AI drafts a message for the client. Copy only; pm sends nothing.
5. **Review and apply**: lists every change. Dropping needs its own tick. Applying changes the tasks one by one (one a source refuses is shown
   with its reason, and the rest still go through), saves the note, sets the client to **Paused** (unless you untick it) and keeps a record of
   what *this* pause changed.

A paused client is **not planned**: see [planning.md](planning.md#paused-clients). It does not end by itself: on the day you said you are back
the launcher says *Acme's pause ended: resume*, and the client's page keeps saying it is paused.

**Resume** (the client's page, the launcher's *Resume Acme*, or this page with the client chosen) puts back what the pause changed: a task still
set aside *by this pause* is woken and given back the hold it had (waiting on someone, in review); one you changed in the meantime is left
alone and listed; what was **handed over stays handed over** (the person may be working on it); dropped tasks can be opened again by ticking
them. The client is set back to Active.

## Wrap up

**Undo** follows each wrap-up and skip: the task returns to the list, its line leaves the client's notes, and it is reopened where its source allows (`DELETE /v1/tasks/:id/wrap-up`, with `status` to reopen). On the web, wrapping up from a task's own page goes on to the next merged one.

After a pull request merges, nothing about its task has changed unless you made it so. **Wrap up** shows the task and the pull
requests that merged for it (title, size, description, screenshots), then lets you do any of these, each optional:

1. **Mark the task done** at its source (a GitHub issue is closed). Already done: nothing to do.
2. **Say what shipped.** *Draft with AI* writes a short note from the task and its pull requests; you edit it. The AI runs through
   `pm agent` on your Mac like a call's summary does, so the button is off while it is not running. The note is kept in pm and is shown
   on the task page under *Wrapped up*. Nothing is posted at the source.
3. **Tell the client.** One line in plain words ("The new checkout is live"), drafted by the same AI request. With *Add to the client's
   notes* it is added, dated, at the top of the client's **Client updates** note (made on first use, in the client's folder, and mirrored
   to `~/.pm/notes` by `pm agent` like any note).
4. **See what is unblocked**: open tasks that named this one as their blocker, and those that still wait on something else. Only Linear
   says what blocks a task, so only Linear tasks are found.

Each step answers for itself: if the source refuses *done*, the note and the client's line are still saved, and the answer says which
step failed. *Skip it* takes a task off the list without a note. Wrapping up or skipping a task here takes you back to **Needs Me** if
anything is still waiting there, otherwise to **Today** (a step that failed, or editing a wrap-up you made before, stays on the page to
say so, with a *Continue* button).

**Straight from the list.** Each row under *Merged, to wrap up* (Needs Me, and the Wrap up page's own list) has three buttons, so most
tasks never need the page above: **Wrap up** marks the task done where pm can (not for one that is already done, a note or a source pm
only reads) and records it with nothing said; **Skip** takes it off the list; **Details** opens the page above for it, to write what
shipped and a line for the client. The row goes at once and a message says how it went.

**Several at once.** With more than one task listed, each row has a box and a bar above the list (*Select all*, *Wrap up all*, *Skip all*)
wraps up or skips them in one go: the ones you ticked, or every one while none is ticked (once some are, the buttons say *Wrap up 3* and *Skip 3*).
Each task is wrapped up as by its own *Wrap up* button (marked done where pm can, nothing said), so wrapping up asks first, because it
closes tasks at their sources; skipping does not. One message at the end says how many went through and which task did not, and why.
It is a loop over the same `POST /v1/tasks/:id/wrap-up`: there is no separate API. Marking a task done is a write at its source, and
sources ration those, so a long run goes in batches: five tasks one after the other, a short pause, the next five, and the bar says
*Wrapping up 7 of 12…* as it goes. A task a source turns away for asking too fast (the answer's `steps.done.rate_limited`, or a 429 from pm itself)
waits 5, 15 and then 30 seconds and is asked again before it is reported as not done. A run also sends `refresh: false`, so pm does not read the source again
after each task (pm's own row is already changed, and the next refresh brings the source's wording).

**Closing a task yourself counts as wrapping it up.** Marking a task done in pm (its status menu, the row's circle, the CLI's `pm done`)
when its pull request has merged and it has no wrap-up records it as skipped, so it leaves the list. A task closed at its source, or
finished by *Mark the task done when the pull request is merged*, is not touched by this: that one stays listed so you can say what shipped.

**Finding them.** A task whose agent's pull request merged in the last 30 days, and that you have not wrapped up or skipped, is listed
(a task that is already done only for 7 days after it was finished, so work closed long ago, or before wrap-ups existed, does not come back; SDC-281)
on Needs Me under **Merged, to wrap up** (it counts toward the Needs Me number, and comes before *In review*, so a merged task that is in
review shows once, there), on the Wrap up page, and in the launcher. pm learns of a merge from `pm agent`'s report of the thread, so a
pull request you merge by hand without an agent is not found: use *Wrap up…* in the task's More menu, which works on any task. It is
not a notification: nothing is sent when a pull request merges.

**Finishing the task for you.** Off by default, each project can **mark the task done when its pull request is merged** (Project →
*Mark the task done when the pull request is merged*; `finish_on_merge`). It applies where *Move to In Review when merged* does (a
task that merges when done) and takes its place if both are on. It only finishes the task: the note and the client's line are still
written in Wrap up, where the task stays listed.

### API

| | |
| --- | --- |
| `GET /v1/wrap-ups` | `{ count, items: [{ task, merged_at, can_finish }] }`: the list above, newest merge first (`can_finish`: pm can mark the task done at its source; Needs Me's items in `GET /v1/attention` carry it too). |
| `GET /v1/tasks/:id/wrap-up` | The task, its merged pull requests (read live from GitHub; `details` is null with a `problem` when one cannot be read), what was saved (`wrap_up`), `unblocked`, `still_blocked`, the client, `can_finish`, `finish_on_merge` and `agent_online`. |
| `POST /v1/tasks/:id/wrap-up/draft` | Asks the AI (202 with the launch id; 409 when `pm agent` is not running). `GET /v1/tasks/:id/wrap-up/draft/:launch` answers `{ status, outcome, client_update, message }`. |
| `POST /v1/tasks/:id/wrap-up` | `{ mark_done, outcome_note, client_update, add_to_client_notes, skip, today }`. Answers the task, the saved `wrap_up`, a `steps` object (`done`, `client_note`, each `{ ok, … }`) and what is now unblocked. |
| `GET /v1/tasks/:id` | Also has `wrap_up` (null until wrapped up or skipped). |

Wrapping up again replaces the saved note; the client's line is added to the client's notes only once for the same text.

## Scope a Project

You have a brief, an email or a call transcript (or a pm note). AI proposes a project from it: tasks and milestones. You trim and edit the
proposal, and only then does pm make anything.

1. **The brief.** Paste the text (up to 100,000 characters, about an hour of a call) or choose one of your pm notes, then choose the client
   and either *A new project* or an existing project of the client's to add to.
2. **Asking AI.** The request runs through `pm agent` on your Mac with your Claude subscription, like every other AI feature (see
   [planning.md](planning.md#the-ai-and-your-subscription)), so `pm agent` must be running. Nothing is made yet. For an existing project AI
   also sees its open task titles and milestones, and is told not to propose the same work again.
3. **Review.** The proposal is a form, and the page says that nothing is created until you press its button:
   - **The project** (new only): name, description, target date, and *where its tasks live* (below).
   - **Milestones**: a name and a day, each with a tick. They are kept in pm, on the project's timeline (see [timeline.md](timeline.md)); a
     milestone is not written to a source and tasks are not linked to it afterwards. In the review, tasks sit under their milestone.
   - **Tasks**: a tick, a title, a Markdown description (with a preview), an estimate (XS 15 minutes, S 45, M 60, L 120, XL 240), a due
     date and a milestone. AI's dates are in the future and no later than their milestone. GitHub issues have no due date, so the dates
     are disabled for a GitHub place.
   - A summary (*12 tasks · 3d estimated*) and one button: **Create project and 12 tasks**, or **Add 12 tasks to *Project***.
4. **Creating.** The project and its milestones first (`POST /v1/workflows/scope/project`), then each task through `POST /v1/tasks`, so
   the page shows how far it got. If one fails, the ones already made leave the list and you can press the button again: the project is
   found rather than made twice (the same slug is reused, a milestone with the same name and day is skipped).

### Where the tasks live

A new project needs somewhere to put its tasks. *Where its tasks live* offers what is possible:

- **In pm** (the default): the tasks are kept in pm itself, with identifiers from the project's task key. No source is needed, and one can be
  added in the project's settings later.
- **Same place as *another project*** of the client's: its GitHub repositories, ClickUp lists and Linear teams are copied. This is how ClickUp
  and Linear are covered, since pm cannot make ClickUp lists or Linear projects.
- **A new GitHub repository**, private by default, with the usual owner and name fields.

For an existing project the tasks go to pm unless you choose a place it follows (the order is pm, then Linear, ClickUp and GitHub, as for any
task), with a menu when there is more than one.

### Starting points

- **Projects → Scope a Project**, the palette's and the launcher's *Scope a project*.
- **A project's page → Scope work** starts on that project (adding to it).
- **A note's page → Scope a project** starts on that note.

The web app's page is `/workflows/scope` (`?client=`, `?project=`, `?note=` preselect; `?launch=` resumes an answered proposal after a
reload). In the Apple app (Mac, iPhone and iPad) the screen is the same flow.

### API

- `POST /v1/workflows/scope` `{text | note_id, client?, project?}` → 202 `{id, status}`; 400 for empty or over-long text, 409 when
  `pm agent` is not running, 404 for an unknown note.
- `GET /v1/workflows/scope/:id` → `{status, proposal, message}`: `proposal` is `{project, milestones, tasks}`, cleaned (duplicates, past
  or invalid dates and unknown milestones are dropped; sizes become `estimate_minutes`).
- `POST /v1/workflows/scope/project` `{client, project | new: {name, description?, target_date?, place}, milestones}` where `place` is
  `{kind: "linear", team, account?}`, `{kind: "github", repo?}` or `{kind: "same_as", project}`. Everything is checked before anything is
  made. It answers the project and the places its tasks can go.

### Left out on purpose

- **The `pm` command line** has no command for it: planning and AI flows live in the web and Apple apps ([cli.md](cli.md)), and `pm agent`
  already runs any AI request.
- **The MCP server** ([mcp-server.md](mcp-server.md)) leaves it out too: it is an AI run through your Mac, with a review step for a person.
- **The launcher** has the command only: it is an action to start, not something to look up, and nothing about it needs your attention now.

## For developers

- Scope a Project: `api/src/scope.js` and `api/src/routes/scope.js` (`/workflows/scope`, `/workflows/scope/:launch`, `/workflows/scope/project`), `web/components/ScopeForm.js`, `apple/PM/UI/ScopeProjectScreen.swift`.
- API: `api/src/routes/client-pause.js` and `api/src/workflows/client-pause.js` (`/workflows/client-pause/:client` with `/draft`, `/apply`, `/resume`; the `client_pauses` table), `api/src/routes/workflows.js` (`GET /workflows/drafts/:launch`), `api/src/routes/notes.js` (`/workflows/meeting-followup/…`, `meeting_followups` table, `follow_up` on a note), shared helpers in `api/src/workflows/` (`drafts.js`, `open-work.js`,
  `notices.js`). Anything a Workflow changes goes through the routes everything else uses (`PATCH /tasks/:id`, `POST /tasks/batch`,
  `POST /tasks`), so a write behaves the same wherever it starts.
- `GET /overview` carries `workflows`: the few lines the launcher's empty state shows, read with what the apps already read.
- Web: `web/components/workflow/` (`WorkflowSteps`, `DecisionRow`, `DraftBox`, `ClientPicker`, `useDraft`). Apple:
  `apple/PM/UI/Workflow/` (`WorkflowStepper`, `DraftEditor`).
