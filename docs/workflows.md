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

The launcher (⌘K on the web, ⌃⌥Space on the Mac, the search sheet on iPhone and iPad) has a command for each, and the web palette lists them
from one list (`web/lib/workflows.js`).

## For developers

- API: `api/src/routes/workflows.js` (`GET /workflows/drafts/:launch`), shared helpers in `api/src/workflows/` (`drafts.js`, `open-work.js`,
  `notices.js`). Anything a Workflow changes goes through the routes everything else uses (`PATCH /tasks/:id`, `POST /tasks/batch`,
  `POST /tasks`), so a write behaves the same wherever it starts.
- `GET /overview` carries `workflows`: the few lines the launcher's empty state shows, read with what the apps already read.
- Web: `web/components/workflow/` (`WorkflowSteps`, `DecisionRow`, `DraftBox`, `ClientPicker`, `useDraft`). Apple:
  `apple/PM/UI/Workflow/` (`WorkflowStepper`, `DraftEditor`).
