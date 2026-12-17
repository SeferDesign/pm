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
| **Onboard Client** | Clients → Onboard Client, `/workflows/onboarding` | Sets up a client or project in pm, in Linear when you manage the work there, and a GitHub repository. |
| **New Meeting** | Notes → New Meeting, `/workflows/meeting` | Starts a note for a meeting, tied to a client or project, with room for an agenda, notes and action items. |
| **Meeting Follow-up** | Notes → a note's **Follow up** button, `/workflows/meeting/<note>/follow-up`; the list of waiting meetings at `/workflows/meeting/follow-up` | Turns a meeting's action items into tasks you tick, and drafts a recap email. |
| **Start of Week** | Routine → Start of Week, `/workflows/start-of-week` | A Monday kickoff: the week ahead, what needs a decision, then the week's plan. |

The launcher (⌘K on the web, ⌃⌥Space on the Mac, the search sheet on iPhone and iPad) has a command for each, and the web palette lists them
from one list (`web/lib/workflows.js`).

## Start of Week

A kickoff for the week, in three steps. It reads; it changes only what you decide on step 2, and it never plans for you.

1. **The week ahead**: each day Monday to Friday (Saturday and Sunday open on the coming week) with its meetings and events, the tasks
   due, the time planned against the working day, and a flag where a day is **overbooked** (with the same one-step *Relieve* the Plan
   page has). Calendar events come from the calendars you plan with, as everywhere.
2. **Decisions**: what is behind or waiting on you. **Overdue** tasks, **follow-ups** whose day has come (or a reply came in) and
   **tasks with no due date** that are planned, in progress or in Focus (set the date right there; it is written through the usual
   task update, so it reaches the source where the source has due dates). Below them, the **retainers** that are behind pace or heading
   for an overrun (read from Biz in the background, so the page is not held up by it). A paused client is left out.
3. **Plan the week**: opens the week planner on that Monday (`/plan?kind=week&date=…`). When a week plan already exists it says whether
   it is a draft or booked and opens it. The Workflow never plans by itself.

**Copy as markdown** (on the page, and `markdown` in the API answer) gives the whole kickoff as text. `GET /workflows/start-of-week?week=YYYY-MM-DD`
answers it (`api/src/planning/kickoff.js`), and the read-only MCP tool `get_week_kickoff` returns the same ([mcp-server.md](mcp-server.md)).

The launcher has a **Start of Week** command (Agenda) and, on a Monday (and on Sunday from 2pm, when the planner starts opening on the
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

The launcher has a **Follow Up on a Meeting** command (Create) and, while meetings wait, a line in its empty state: *Meeting notes with no
follow-up yet (2)*, which opens the newest. The Apple apps' follow-up makes every task in the one project and place chosen at the top
(the web page also lets one task go *Somewhere else*).

## For developers

- API: `api/src/routes/workflows.js` (`GET /workflows/drafts/:launch`), `api/src/routes/notes.js` (`/workflows/meeting-followup/…`, `meeting_followups` table, `follow_up` on a note), shared helpers in `api/src/workflows/` (`drafts.js`, `open-work.js`,
  `notices.js`). Anything a Workflow changes goes through the routes everything else uses (`PATCH /tasks/:id`, `POST /tasks/batch`,
  `POST /tasks`), so a write behaves the same wherever it starts.
- `GET /overview` carries `workflows`: the few lines the launcher's empty state shows, read with what the apps already read.
- Web: `web/components/workflow/` (`WorkflowSteps`, `DecisionRow`, `DraftBox`, `ClientPicker`, `useDraft`). Apple:
  `apple/PM/UI/Workflow/` (`WorkflowStepper`, `DraftEditor`).
