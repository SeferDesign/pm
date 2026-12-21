# Decoupling from Linear: tasks that live in pm (SDC-288)

This began as a feasibility study and the tickets below (T1 to T11) have been built. [What was built](#what-was-built) lists where the
build differs from the study. The question: keep Linear as a source, but move most tasks into pm itself.
How hard is that, and how hard is it to convert the Linear tasks pm already holds?

**Short answer.** Moderate, and mostly breadth rather than depth. pm already keeps every field a task needs and already owns a good
share of the task's behavior (focus, plans, estimates, holds, snoozes, agent threads, notes). What pm does not have is a place where
a task *originates*: every task today is a mirror of something at GitHub, ClickUp, Linear, Jira or Bitbucket, and every change is
"write to the source, then re-read it". A new source called `pm` (a task made and kept in pm's own database) fits that shape, and
Linear stays exactly as it is. Converting existing Linear tasks is the easy half for the task rows (they can be re-sourced in place,
keeping their id and everything hung on it); the care goes into comments, pictures, the identifier numbering, and not
re-importing them from Linear afterwards.

Rough size, one person, all clients in step (see `AGENTS.md`): **about 3 to 4 weeks** for a native source at parity with what Linear
tasks do today, plus **a few days** for the conversion. These are estimates from reading the code, not measurements.

## What was read

`api/src/sources/linear.js`, `sync.js`, `writes.js`, `create.js`, `comments.js`, `webhooks.js`, `mentions.js`, `assignments.js`, `links.js`,
`task-links.js`, `launch.js`, `thread-adopt.js`, `directory.js`, `onboarding.js`, `db/schema.js`, `db/store/tasks.js`, `routes/tasks.js`,
the Apple `Models.swift` capability flags, and a count of where the web and Apple clients branch on a task's source. How many Linear
tasks pm holds was read from the live API with read-only `pm ls` calls: a few dozen open and a few hundred including those finished in
the last 30 days (pm purges finished tasks 30 days after it last saw them, so older Linear history is not in pm at all).

## How Linear is wired in today

Linear is not one integration but about a dozen small ones, each a branch next to GitHub's and ClickUp's.

| Area | Where | What Linear does there |
|---|---|---|
| Reading tasks | `sources/linear.js`, `sync.js` | GraphQL read of the open issues of followed teams and projects, mapped into `tasks`; scope `linear:project:<id>` |
| Changing a task | `writes.js`, `routes/tasks.js` | Per-source maps: `writers` (state), `dueWriters`, `priorityWriters`, `bodyWriters`, `titleWriters`, `moveWriters` (Linear only), `parentWriters`, `deleters` |
| Making a task | `create.js` | `creators` map and `destinationsFor` (Linear first, then ClickUp, then GitHub) |
| Comments | `comments.js` | Read live from the source and written back; **not stored in pm** |
| Live updates | `webhooks.js` | Signed webhook, auto-created for a newly connected workspace; triggers a project's re-read |
| Notifications from the source | `mentions.js`, `assignments.js` | Linear's inbox for @-mentions; the issue history for "who assigned this to you" |
| Linking | `links.js`, `task-links.js`, `launch.js`, `thread-adopt.js` | `ABC-123` in a PR title or branch ties it to the task (`closes_key`); `linear.app` links in notes resolve to tasks; branch names `abc-123-slug` |
| Pictures | `linear-images.js` | `uploads.linear.app` is private, so pm fetches pictures with the account's token |
| Clients and projects | `directory.js`, `onboarding.js`, `routes/clients.js`, `routes/scope.js` | A client ties to a Linear *initiative* (id and color); a project follows teams and projects (`linear_targets`); onboarding and Scope a Project can create a Linear project |
| Timeline | `sources/linear.js` (`linearTimeline`) | A Linear project's target date and the end of the current cycle |
| UI | web `connections/linear`, `lib/linear.js`; Apple `LinearScreen.swift`, `LinearModels.swift` | A Linear page, brand icons, per-source capability flags |

About 540 lines in `api/src`, 310 in `web`, 425 in `apple` and 25 in the CLI mention Linear. Most are a `linear` entry next to the
others in a map or a `switch`, which is the good news: the code is already organized around "a source is a set of functions".

## What pm already has that a native task needs

- Every column: title, body (Markdown), status and state, labels, assignees, priority, due and start dates, section, parent
  (`parent_external_id`, `parent_key`), `blocked_by`, `recurring`, `author`, comment activity, plus pm's own layer (estimate, focus,
  `planned_for`, holds for Waiting and In review, snooze, agent threads, notes tied by `task_id`).
- Tables hung on the task id, with foreign keys: `task_threads`, `launches`, `task_events`, `pm_notes`, `task_wrapups`,
  `task_emails`, plans. These matter for conversion (below): they survive if the row keeps its id.
- Users, notifications, push devices, a `task_events` feed, pictures stored in pm's own `images` table or CDN, and Markdown rendering.
- A convention that makes new capabilities cheap: a feature is on for a source when that source has an entry in the map
  (`writers[task.source]` gates merge-to-review, for example; the Apple app mirrors this with `canChangeDueDate`, `canEditBody`,
  `canComment` in `Models.swift`). Adding `pm` to the maps turns the features on rather than needing each wired by hand.

## What a native source needs

### The shape

A task with `source = 'pm'`, `scope = 'pm:project:<id>'`, `external_id = '<KEY>-<n>'` (a project key and a per-project counter),
`url` pointing at pm's own page. The sync never touches it: `sourceNames` does not include `pm`, `retireStaleTasks` and the 30-day purge
only run for a scope a sync read, so native tasks neither vanish nor expire. A project may follow Linear, `pm`, or both; they have
different scopes and sit side by side.

### Work, by size

| Piece | Size | Notes |
|---|---|---|
| Identifier: project key and a counter table, handed out in a transaction | S | The one genuinely new piece of state. Keys must be unique per client and stable if a project is renamed |
| Writers for `pm` in each map (state, due, priority, body, title, parent, delete, create) | S each, M together | Each is an `UPDATE` on a row pm already holds, with no network, so they are smaller than the Linear ones. The route layer keeps working because it already calls `writers[source]` |
| Label editing | S | No source has a label writer today (labels are read-only everywhere); native tasks would be the first |
| Assignees | M | Stored as display-name strings. Needs a `users`-to-name mapping, "assign to me" from the signed-in user, and `assigned_only` meaning something for native projects |
| Comments | **M to L** | The biggest new thing. Comments are read live from the source and never stored, so a native task needs a `task_comments` table (author, body, edited, task id), endpoints, the web `TaskComments` and Apple `TaskCommentsView` writing to it, and notifications for @-mentions of pm users (the `notifications` service exists; `mentions.js` is poll-from-source and does not apply) |
| Done-on-merge, review-on-merge, `closes_key` | S | Already keyed off `writers[source]`; a native task closes in pm, so these work with the entry added. Linear's own GitHub integration (which moves issues on PR events) stops being what does it; pm's `finish_on_merge` and `review_on_merge` take over |
| Blocked-by and sub-task editing | S to M | The columns and `listSubtasks` exist; only Linear fills `blocked_by`, and nothing edits it |
| Recurring tasks | M, optional | pm stores a `recurring` flag read from Linear but has no engine to make the next one. Defer unless needed |
| Web and Apple UI | M each | "pm" as a source (icon, "New task in pm" destination first in `sourceOrder`, capability flags, project form: a project with no external source can still take tasks). Roughly 20 places per client branch on the source |
| Launcher, docs, CLI, MCP | S | `pm new` already makes a task at a project's destination, so it picks up `pm` with no new command or flag (the CLI stays thin). MCP `create_task` follows. Docs: README, `docs/accounts.md`, `docs/source-data.md`. The launcher needs no new command, since tasks already show |
| Tests | M | The API tests run against `test-support/memory-store.js`, which must grow the new table and counter in step with MySQL |

### Behavior that goes away, or changes, for native tasks

- **Live updates and sync.** Not needed: a change is instant. No webhook, no rate limit, no "Last read" for these tasks.
- **Who assigned it to you.** `assignments.js` reads Linear's history. Natively pm knows the actor on every write, so this becomes simpler,
  but only if each write records the signed-in user (it does not have to today).
- **Linear's own features** that pm does not mirror stop applying to these tasks: cycles, SLAs, triage, project updates, the Linear
  app on a phone, Linear's views and its integrations (Slack, GitHub app, Zendesk). (Only the owner uses Linear for this work, so
  nobody else loses a view of it.)
- **Timeline marks.** A Linear project's target date and a cycle's end come from Linear. pm already has its own target date and
  milestones (`project_milestones`, source `pm`), so a project that leaves Linear keeps a timeline.
- **Client color.** A client's color falls back to its Linear initiative's color; the client's own color (`ColorPicker`) already wins, so
  a client that leaves Linear only needs a color picked.

## Converting existing Linear tasks

### Recommended: re-source in place

Update the task's own row rather than copying it:

```
UPDATE tasks SET source = 'pm', scope = 'pm:project:<id>', external_key = sha256('pm:' || external_id), url = <pm page>
```

with the same `external_id` (`ABC-123`). The row keeps its `id`, so threads, launches, plans, `planned_for`, estimates, focus, holds,
notes (`pm_notes.task_id`), wrap-ups, emails and events stay attached with no copying. The identifier keeps working in branch names,
pull request titles, commit messages and notes' file names, and `links.js` still finds it (its map treats `linear` and `jira` alike;
`pm` is added to that branch).

What needs doing around the update:

1. **Stop the project reading Linear in the same step.** Clear the project's `linear_targets` (or at least the converted team) as part of
   the conversion. Otherwise the next sync reads each issue again, finds no `linear` row with that key, and files a duplicate.
2. **Recompute the keys that derive from the task's key.** `parent_key` on its children and `closes_key` on pull requests that name it
   are hashes of `source:external_id`, so they are recomputed for the converted ones.
3. **Start the counter above the highest number Linear ever used for that team**, not above the highest pm holds. pm only holds recent
   tasks (finished ones are purged after 30 days), so the highest number in pm is not the highest in the team's history. One Linear
   query (the newest issue of the team) gives the number. Reusing a number would make two different tasks answer to one `ABC-123` in
   old pull requests and commits.
4. **Keep the old Linear address.** Store the Linear URL on the task (a small `legacy_url` or a line in the body) so "Open in Linear" still
   works, and so `task-links.js` can resolve an old `linear.app/.../issue/ABC-123` pasted in a note: look it up as `linear`, then as `pm`
   with the same id.
5. **Copy what pm does not keep.**
   - *Comments*: read once with the existing `linearComments` reader and written into the new `task_comments` table, keeping author,
     time and Markdown. A task's comments are the one thing lost if this step is skipped, since pm never stored them.
   - *Pictures*: descriptions and comments can point at `uploads.linear.app`, which is private. Fetch each with the account's token
     (the logic is in `linear-images.js`), store it through `images.js`, and rewrite the address in the body and comments. Done after
     the cut-over, those links stop loading for everyone not signed in to Linear.
   - *Finished history*: tasks finished within the last 30 days are in pm; older ones are not. Importing them is optional; an archive link
     back to Linear is enough for most.
6. **Linear's side (decided): pm moves each converted issue to a "Moved to pm" state.** Old links still land on the issue, it leaves
   every open list, and Linear shows where the work went. How:
   - The state is looked up by name in the issue's team. If the team has none, pm makes it once (`workflowStateCreate`, type *canceled*,
     so Linear's own open views and pm's read filter, which skips completed and canceled, both leave it alone). That needs a workspace
     admin; pm's Linear connection already asks for the `admin` scope for its webhook. If the account cannot, the conversion says so and
     the owner makes the state in Linear by hand, once per team.
   - It happens **after** the conversion is saved and the project has stopped following Linear, never before: a failure writing to Linear
     is reported per task and retried, and never undoes or blocks the conversion.
   - The issue's previous state is kept with the conversion record, so **undo** puts it back, and puts the project's Linear follow back.
   - Optionally a one-line comment on the issue ("Moved to pm as ABC-123"); the state alone is enough, so the comment is a setting that
     starts off.
   - The write uses the same account that read the project (`writers.linear`'s account choice), and honors the read-only mode
     (`SOURCES_READ_ONLY`), so demo data and tests never write to Linear.

Do it **per project**, with a **dry run** that lists what would change (counts, the highest Linear number, tasks with comments or
pictures, children and pull requests whose keys change) and a one-click undo while the Linear project is still intact: put the old
`source`, `scope`, `external_key` and `linear_targets` back. Run the conversion as a deliberate action in the web and Apple apps, and
not as a CLI command (the CLI stays thin: `AGENTS.md`).

### Not recommended: copy and close

Creating new pm tasks and closing the Linear ones is simpler to describe and worse in every way that matters: new ids and new
identifiers (old PRs and notes stop resolving), a fresh `task_id` so threads, plans and notes must be re-tied by hand, and a window where
the same work exists twice and a sync could re-import it.

### Size

About **2 to 3 days** once the native source and `task_comments` exist: the dry-run report, the re-source transaction with its undo, the
comment and picture copy, and tests against a Linear fixture. The tasks table update itself is the small part.

## Risks and open questions

1. **Who else uses Linear for this work?** Answered: no one besides the owner. Nothing is lost to a teammate or a client when a task
   becomes native, so this is no longer a risk and conversion need not be held back per client. Converting project by project (with the
   dry run and undo) is still the safer way to find a problem early, but it is a precaution, not a need.
2. **Comments are the real cost.** Everything else is a column pm already has. A comment table, mentions between pm users and parity in two
   clients is the part that turns "a week" into "three weeks".
3. **Multi-user.** pm has users, but tasks have no owner column and assignees are plain names. A native source works for one person today;
   several people on one native project needs the user-to-name mapping, and a decision about who sees what.
4. **History before 30 days** is not in pm. Anything that must be searchable later should be imported (or Linear kept for reference).
5. **Duplicates on a sync** are the main way a conversion goes wrong (step 1). The dry run and the undo exist for this.
6. **Production data.** The installed CLI talks to the production API, so any trial of the conversion belongs in the in-memory API tests or the
   local demo stack (`api/src/demo-data.js`), never against production before the dry run has been read.

## Suggested order

1. **A native source, create and edit** (counter, writers, creators, labels, assignees; web and Apple "New task in pm"; demo data). The first
   point where a project can live entirely in pm. Without comments, so only for projects that do not need them yet.
2. **Comments** (`task_comments`, endpoints, both clients, mentions as notifications).
3. **Conversion** per project (dry run, re-source, comment and picture copy, the "Moved to pm" write-back, undo), web and Apple.
4. **Make pm the first destination** for new tasks (`sourceOrder`), keeping Linear one choice among the others.
5. Later, as asked: recurring tasks and importing older history.

## What was built

All eleven tickets, on the branch of SDC-288. The study above is kept as it was written; these are the places the build chose
differently or added something.

- **Default destination: pm is first.** `sourceOrder` in `api/src/create.js` is `pm, linear, clickup, github`. It was last while the move was
  new, so a project that followed a source kept making tasks there; it is first now that pm is a source of its own. A project that
  follows Linear, ClickUp or GitHub still offers them in New Task's *Create in* menu (the pm entry is just "pm", since the project is
  already in context), and a caller can name one: `destination: { source, kind, id }`, or `source` alone (the project's first place there).
- **Linear is a source like the others (follow-up).** Nothing in the app treats Linear as its home any more. A client is no longer tied to a
  Linear initiative (`clients.linear_initiative` is gone; an initiative's color became the client's own first, so no client changed color),
  Onboard Client and Scope Work make things in pm and GitHub only, and the Linear page lists projects, not initiatives. The ClickUp
  workspace tie stays. Tasks in pm are never retired or purged: the 30-day purge is for what a source stopped reporting.
- **Closed Linear issues are not moved to the *Moved to pm* state** unless the request says `closed: true`, so a finished issue
  keeps the state it was finished in. The state is created once per team when it is missing (type *canceled*, which needs a Linear
  workspace admin); each issue's earlier state is kept, so **Undo** puts it back. A line of comment on the issue is off by default.
- **A Linear failure never blocks or undoes the move.** Comments, pictures and the write-back run after the tasks are converted, a
  few at a time (`limit` up to 50, an `after` cursor, `retry`), and every task keeps its own result in `task_conversions.follow_up`
  (comments copied, pictures, problems, the Linear state before and after, the error). The page asks again until nothing is left;
  **Finish what is left** and **Try again** use the same calls. A retry only repeats the Linear step once it has run;
  a move made without it offers **Move the Linear issues…** instead, so nothing changes in Linear that was not asked for. The project form
  takes up the changed Linear places and task key after a move or an undo, so saving it never sends the old ones back.
- **Undo** puts back the Linear states first, removes the comments it copied, then reverses the rows (source, scope, key, address) and
  the project's Linear targets, from the record kept in `task_conversions`. Pictures that were copied stay stored.
- **Where it is:** the project's Settings on the web (*Move to pm*), the project's edit form on the Mac, iPhone and iPad, and the
  `/v1/projects/:id/convert-linear` endpoints (`GET` is the dry run). The launcher and the command line get nothing new: the
  launcher's *New Task* already makes a task in pm, and the CLI is thin on purpose (planning, sources and conversions live in the
  apps).
- **Limits worth knowing.** Linear comments are read 100 per issue (the first 100); a picture over 5 MB is listed as not copied; only
  tasks pm already holds are converted (the project's Linear scope and its *assigned to me only* setting decide which); a sync that
  was already running when the move started is waited for, but a run started by something else at the same moment is not.
- **What was tested.** The conversion, undo, content copy and write-back against a stand-in for Linear (never the real one), on
  an in-memory store and on a real MySQL; the web and Apple screens in the demo stack. It has not run against a real Linear
  workspace: read the dry run before the first real move.

## Tickets

Written to be copied into whatever tracks the work. They are not created in Linear (SDC-288 says not to touch Linear), and each follows
`AGENTS.md`: web and Apple in step (or say why not), the launcher considered, the CLI skipped unless said, docs changed with it, and a
screenshot from the demo stack for anything visible. Sizes are the study's estimates (S under a day, M two to three days, L about a week).

**T1. Native `pm` source: identifiers and storage** (M). Add the `pm` source name and its scope (`pm:project:<id>`). A project gets a
short key (unique per client, kept when the project is renamed) and a counter table that hands out `<KEY>-<n>` inside a transaction;
the MySQL store and `memory-store.js` both get it. `sourceNames` does not list `pm`, so syncs, retirement and the 30-day purge never
touch these tasks. Done when: a task can be inserted with `source = 'pm'`, two concurrent creations never share a number, and a test
shows a sync leaves native tasks alone. Depends on nothing.

**T2. Native writers and creator** (M). Add `pm` to `writers`, `dueWriters`, `priorityWriters`, `bodyWriters`, `titleWriters`,
`parentWriters`, `deleters` and `creators` (each is an update to the row pm already holds), and let a project with no external source
take tasks (`destinationsFor`, the project form's "has a source" checks). Starting a task assigns it to the signed-in user. Done when
`PATCH` and `POST /v1/tasks` work for a native task, merge-to-review and finish-on-merge work for it, and the existing route tests run
against a `pm` task. `sourceOrder` stays as it is until T11. Depends on T1.

**T3. Labels, assignees and blocked-by for native tasks** (M). Labels get an editor (no source has one today), "assign to me" and
assignee choice map a pm user to the name pm stores, `assigned_only` is defined for native projects, and `blocked_by` is editable.
Depends on T2.

**T4. Task comments in pm** (L). A `task_comments` table (author, Markdown body, edited time, task id), list/add/edit/delete endpoints,
and `comments.js` reading and writing it for `pm` tasks. @-mentions of pm users become notifications through the existing service
(settings, push, digest). Comment activity fields (`comment_count`, `last_comment_*`) are kept for native tasks, so *Waiting*, Needs
Me and "new reply" work. Done when the Waiting follow-up behaves for a native task with a reply. Depends on T1.

**T5. Web: native tasks** (M). `pm` as a source with its icon, capability flags, a "New task in pm" destination, the label and
assignee editors, and comments on the task page (`TaskComments`). Source filter and source labels include it. Depends on T2 to T4.

**T6. Apple: native tasks** (M). The same on Mac, iPhone and iPad: the `canChangeDueDate`, `canEditBody`, `canComment` and related flags in
`Models.swift`, `SourceLogo`, the New Task source choice, comments (`TaskCommentsView`), and the launcher's new-task command offering pm.
Ships with T5. Depends on T2 to T4.

**T7. Conversion: dry run and in-place re-source** (L). `POST` a dry run for a project that lists tasks to convert, the highest number
Linear used per team (one query) so the counter starts above it, tasks with comments or pictures, and the children and pull requests
whose keys change. The convert step runs in one transaction: set `source`, `scope`, `external_key` and `url` on each row (keeping `id` and
`external_id`), recompute `parent_key` and `closes_key`, clear the project's `linear_targets` (the converted team), keep the Linear URL on
the task, and write a conversion record (old values) that **undo** replays. `links.js` and `task-links.js` learn that `pm` ids resolve
like Linear's, and an old `linear.app/.../issue/<id>` link finds the converted task. Done when a Linear fixture project converts and
undoes with no duplicate after a sync in between. Depends on T1 and T2.

**T8. Conversion: copy comments and pictures** (M). Read each task's Linear comments once (`comments.js`) into `task_comments`
(author, time, Markdown), and fetch each `uploads.linear.app` picture in a description or comment with the account's token
(`linear-images.js`), store it through `images.js`, and rewrite its address. Failures are listed per task and the conversion can be
re-run for them. Depends on T4 and T7.

**T9. Conversion: write "Moved to pm" back to Linear** (M). After a conversion is saved and its project no longer follows Linear, move
each converted issue to a state named "Moved to pm" in its team; make it once per team if missing (type *canceled*, needs a workspace admin),
and say clearly when the account cannot. Keep each issue's previous state in the conversion record so **undo** restores it. Retry what
failed without touching what worked; never block or undo the conversion on a Linear error. An off-by-default setting adds a one-line
comment naming the new identifier. Respects `SOURCES_READ_ONLY` and the demo data. Depends on T7. This ticket is the one that
changes Linear, so test it only against a stub of Linear's API, and have a person look at the dry run before the first real run.

**T10. Conversion in the apps** (M). A web page and an Apple screen (a Sources or project action: *Move to pm…*) that shows the dry run,
asks to confirm, runs the conversion with progress and per-task failures, and offers undo. Not a CLI command (thin CLI). Depends on T7
to T9.

**T11. pm first, and the docs** (S). Put `pm` first in `sourceOrder` so new tasks go to pm unless another destination is chosen; update
README, `docs/accounts.md`, `docs/source-data.md`, the MCP `create_task` and the launcher text. Depends on T5 and T6.

**Later, only if wanted.** Recurring native tasks (the next one made when one finishes); importing Linear history older than 30 days; a
Linear cycle or SLA equivalent. Not needed to stop using Linear.
