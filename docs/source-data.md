# Source data: what pm doesn't use yet (SDC-160)

What each source offers that pm does not pull in, or pulls in and never shows, ranked by how useful it would be. **Built so far:** project dates from Linear (item 13's target date) and GitHub (the milestone, item 4's name and due date) and Linear's cycle end (item 3's cycle), as a project's timeline (see [timeline.md](timeline.md)), and the
parity items under *Already in hand* (priority, estimate and assignees on the web row, assignees on the Apple row, the author),
comment activity (Tier 1, item 1), @-mentions (Tier 1, item 2) and sub-issue and checklist progress (Tier 2, items 7 and 9: see below). The rest are candidates for their own tickets.

What the first two added: a task keeps `author`, `comment_count` (when the source counts), `last_comment_at`, `last_comment_by`,
`last_comment_mine` and `new_reply`. GitHub, Linear and Jira are read at sync time (GitHub with the GraphQL request that already reads
parents and checks); ClickUp's task list cannot say, so its comments come from the `taskCommentPosted` webhook. Mentions are in
[notifications.md](notifications.md). Not verified against live APIs: Linear's `notifications` query types, and the shape of ClickUp's
comment webhook (pm falls back to reading the task's comments when it carries no text).

How this was made: what pm reads and keeps comes from the code (`api/src/sources/*.js`, `api/src/pulls.js`, `api/src/google.js`,
`api/src/db/store/tasks.js`, the web's `TaskList.js` and task page, the Apple `TaskViews.swift`, `TaskRow.swift` and `Components.swift`). What each
source's API *offers* is from knowledge of the public APIs and was **not** checked against live responses: confirm a field exists, and
what it costs, before building on it.

## What a task carries today

| Data | Pulled from | Kept | Web shows | Apple shows |
|---|---|---|---|---|
| Title, description, status, state, link | all | yes | yes | yes |
| Labels (first 4) | all | yes | yes | yes |
| Due date | all (GitHub: milestone due date) | yes | yes | yes |
| Start / created / updated | ClickUp, Linear (start = when it began), all | yes | yes | yes |
| Parent ("Part of") | all | yes | yes | yes |
| Blocked by | Linear; tasks made in pm (your own) | yes | yes | yes |
| Repeats | Linear only | yes | yes | yes |
| Section | ClickUp list, Linear project/team, Jira project | yes | task page only | yes |
| Priority | ClickUp, Linear, Jira, Bitbucket | yes | **only as an icon for Urgent/High** | icon on every row |
| Estimate | ClickUp, Jira; your own size (XS to XL, pm only) | yes | chip, and the Estimate chip on the task's page | chip, and the Estimate chip on the task's page |
| Assignees | all | yes | **no** | assigned-to-you marks only |
| Author | GitHub | **no** (read, used once at sync, dropped) | no | no |
| Pull request checks, review, mergeable, open threads, branch | GitHub (Bitbucket: checks, review, branch) | yes | yes (branch: no) | yes |
| Comments, pull request details (checks by name, threads, size) | GitHub, ClickUp, Linear / GitHub | read live, never kept | task page | task page |
| Comments of a task made in pm (and the ones copied when a project moves from Linear) | pm itself | **kept** (the one source whose comments pm holds) | task page, edit and delete | task page, edit and delete |
| Who assigned it to you | GitHub, Linear, Jira, ClickUp (webhook) | yes | yes | yes |
| Calendar events: time, attendees, video link, description, declined, free/busy | Google | yes | yes | yes |
| Email: conversations in the inbox (subject, sender, snippet, body as plain text) | Gmail | read live, kept a minute in memory, never saved | Needs Me (web and apps) | Needs Me (web and apps) |
| Time logged, retainer | Biz | yes | yes | yes |

**Sub-issue and checklist progress** (SDC-196): a parent task says "3 of 5" on its row, and its page says "3 of 5 sub-issues done", from
the source's own count, kept as `children_done` and `children_total` (null when the source says nothing; a finished task shows none).
GitHub: the issue's REST `sub_issues_summary` (`total`, `completed`), free in the list pm already reads. Linear: `children(first: 10)`
with their state types, counted only when they all fit in that read (`hasNextPage` false), so a count is never wrong, only missing for a
parent with more than ten. ClickUp: the items of the task's `checklists` where the list answer carries them (a checklist that arrives
as a bare count is left out: it is not read item by item). Jira: the issue's `subtasks`, done ones included (the status category says
which). Bitbucket has none. pm's own `subtask_count` (open subtasks it has synced) stays as it is; this is the count the source holds.

## Already in hand, not shown (no new API work)

These cost a UI change only, so they come first.

1. **Priority and estimate on the web row.** The Apple row has a priority icon and an estimate chip; the web has neither. A parity
   gap, not a data gap. Medium and low priority are invisible on the web, and people can't see why the planner gave a task 90 minutes.
2. **Assignees.** Stored for every source, shown nowhere. It matters on the projects that read everything (`assigned_only` off): "who
   has this?" is the first question about a shared client project. Show a name or avatar on the row and the page.
3. **Author, persisted.** GitHub's `user.login` is mapped (`mapIssue`) but `tasks` has no column for it, so pm cannot say "opened by
   Dana", which is what separates a client's request from your own to-do. Needs a column; Linear's `creator`, Jira's `reporter` and
   ClickUp's `creator` come with the same query.
4. **Branch name** (`pr_head_ref`). Stored, not shown on the web. Low value; a copy button on the pull request line.

## New data, ranked

Value is for what pm is for: planning the day, knowing what needs you, launching an agent with enough context, and answering for a
client. Cost is the extra API work, with rate limits in mind (ClickUp 100 a minute, GitHub's hourly limit; see `sync-health.js`).

### Tier 1: worth building

| # | Data point | Source | Why it helps | Cost |
|---|---|---|---|---|
| 1 | **Comment activity** (count, last comment's time and author) | GitHub `comments` (already in the issues list), Linear `comments(last: 1)`, Jira `comment.total`, ClickUp per-task call | Today comments are only read live, so pm cannot say "the client replied". That is the signal for a *Waiting* task to come back and for Needs Me. The webhooks already fire on comments (`affectedProjects`), then throw the news away. | Free for GitHub and Jira, one more field on Linear, a call per task on ClickUp (webhook-only there) |
| 2 | **@mentions of you** | GitHub notifications (`/notifications`, reasons `mention`, `review_requested`, `team_mention`, `assign`), Linear's notifications query | The biggest blind spot: pm only sees what is assigned to you or your own pull requests, so being asked a question on someone else's issue never surfaces. ClickUp and Jira have no inbox API (comments through webhooks only). | One cheap poll per account (GitHub allows `If-Modified-Since`); a new notification kind; token scope `notifications` |
| 3 | **Linear estimate and cycle** (`estimate`, `cycle { name startsAt endsAt }`) | Linear | Linear issues have no estimate in pm, so the planner treats every one as the default length. The cycle's end is a real deadline most Linear issues lack (due date is rarely set). | Two fields on the query pm already makes. Estimates are points: a points-to-minutes setting per team is the work |
| 4 | **GitHub milestone name and issue type** | GitHub | GitHub tasks have *no section* today (`mapIssue` never sets one) and only use the milestone's due date. The milestone name is the natural section; the issue type (bug, feature) is the natural kind. | In the response pm already reads |
| 5 | **Jira issue type, remaining estimate, resolution** | Jira | Bug vs Story vs Epic changes how work is read; `timeestimate` (remaining) is a better planning input than the original estimate pm uses. | Three system fields added to `issueFields` |
| 6 | **Pull request size and merge state** (`additions`, `deletions`, `changedFiles`, `autoMergeRequest`, `isInMergeQueue`) | GitHub GraphQL | A "+420 −60, 14 files" chip decides what to review first; "auto-merge on" explains why it hasn't been merged by you. Today size exists only in the live detail view. | Added to the GraphQL selection pm already sends (`statusSelection`), batched 40 a request |

### Tier 2: useful, with a cost or a condition

| # | Data point | Source | Why it helps | Cost or condition |
|---|---|---|---|---|
| 7 | **Sub-issue progress** (`sub_issues_summary`: total, completed) | GitHub; Linear children; ClickUp/Jira subtasks | "3 of 5 done" on a parent without opening it. | pm only knows children it has synced; the source's count is complete |
| 8 | **Dependencies** (blocks, blocked by) | ClickUp `dependencies`, Jira `issuelinks`, GitHub issue dependencies | Only Linear fills `blocked_by` now, so the Blocked marker is missing on three sources. | Ids only on ClickUp and GitHub: titles need a lookup, as parents do |
| 9 | **Checklist progress** | ClickUp `checklists`, Jira subtasks | Many ClickUp tasks are a checklist; progress shows how far along one really is. | Confirm the list endpoint returns items, not just a count |
| 10 | **Sprint / board column and story points** | Jira (the sprint and points fields are custom ids, found via `/field`), ClickUp `points`, `sprint` | Tells you what is in this sprint, not just what is open. | Per-site custom field discovery; only worth it for a client who runs sprints in Jira |
| 11 | **Time tracked** | ClickUp `time_spent`, Jira `timespent` / worklogs | Compare spent with estimate; spot overruns before the retainer does. | Biz is the record for hours, so this only compares; low unless a client's team logs time at the source |
| 12 | **Linear SLA, triage state, snooze** (`slaBreachesAt`, state type `triage`, `snoozedUntil`) | Linear | A breaching SLA is urgent without a priority; a snoozed issue should leave the list until it wakes. `mapIssue` folds triage and backlog into plain "open". | Only for teams using them |
| 13 | **Linear project health and target date** (`health`, `targetDate`, `lead`, latest update) | Linear | A project-level line for a client page or the weekly wrap-up: "On track, due 20 Dec". | Project-level not task-level, so a new surface; read once per sync |
| 14 | **Reactions and closing reason** (`state_reason`: completed or not planned) | GitHub | "Not planned" vs done changes what a finished list means; reactions are noise. Only the first is useful. | Free in the response |

### Tier 3: probably not worth it

| Data point | Source | Why not |
|---|---|---|
| GitHub Projects v2 status, iteration, size | GitHub GraphQL (`project` scope) | High value *if* a client's work is tracked in a GitHub Project, but a different permission and a heavy query. Ask before building. |
| Actions runs, deployments, releases, Dependabot alerts | GitHub | Repo health, not task data. Only "merged but not deployed" would be new, and `review-on-merge` covers most of that need. |
| Watchers, votes, subscribers, reactions | all | Social signals; do not change what you do next. |
| Attachments on ClickUp and Jira | ClickUp, Jira | Pictures are already handled for GitHub and Linear (`github-images.js`, `linear-images.js`); worth it only if a client's briefs live as ClickUp attachments. |
| Custom fields | ClickUp, Jira, Linear | Per-workspace, with no shared meaning. A way to pick *one* field and show it per project would beat reading all of them. |
| Bitbucket pipelines, PR comment and task counts | Bitbucket | Checks are already read; the rest repeats item 1 for a source with few users. |
| Calendar: event colour, recurrence, reminders | Google | Nothing the planner decides on; the fields pm reads (busy, free, declined, attendees, video, description) cover it. |

## Suggested order

1. Web row: priority, estimate and assignees (items 1 and 2 under *Already in hand*), with the author column (3). Keeps the web
   level with the Apple app, and answers "who" and "how long" without any new API.
2. Comment activity (1) and mentions (2) together: they feed the same *Needs Me* list and the Waiting follow-up.
3. The cheap source fields in one pass: Linear estimate and cycle (3), GitHub milestone and type (4), Jira type and remaining
   estimate (5), pull request size (6).
4. The rest as a client asks for it (sprints, dependencies, checklists, project health).

Each one that ships also needs: the web and Apple clients in step (`AGENTS.md`), the launcher considered (a mention is a good *Needs
you* line), and a decision on the CLI (default: skipped, per the thin-CLI rule).
