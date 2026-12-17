# Workflows

Workflows are short, guided flows for work that spans more than one page. They are buttons, not a sidebar section: **Onboard Client** is
on Clients, **New Meeting** on Notes, **Scope a Project** on Projects (and on a project's page and a note's page). Each is also a command
in the web app's palette (⌘K) and in the Apple app's launcher, under *Create*.

- **Onboard Client** sets up a client, or a project for one, in Linear and GitHub too. A *Scope the work next* box (off by default) carries
  on to Scope a Project for what it just made.
- **New Meeting** makes a note for a meeting, tied to the client or project.
- **Scope a Project** is below.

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

Tasks are made at a source, so a new project needs somewhere to put them. *Where its tasks live* offers what is possible:

- **A new Linear project**, in the client's Linear initiative, in the Linear team you choose (shown when the client is tied to an initiative
  and a Linear account is connected).
- **Same place as *another project*** of the client's: its GitHub repositories, ClickUp lists and Linear teams are copied. This is how ClickUp
  is covered, since pm cannot make ClickUp lists.
- **A new GitHub repository**, private by default, with the usual owner and name fields.

For an existing project the tasks go where it already follows (the default is Linear, then ClickUp, then GitHub, as for any task), with a
menu when there is more than one.

### Starting points

- **Projects → Scope a Project**, the palette's and the launcher's *Scope a Project*.
- **A project's page → Scope Work** starts on that project (adding to it).
- **A note's page → Scope a project** starts on that note.
- **Onboard Client → Scope the work next** goes on to it with the client (and project) just made.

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
