# Project timelines (SDC-231)

A project has a general timeline: a target date, milestones and how far along it is. Only dates and counts. pm does not judge whether a
project is at risk or on track, and it raises no warning from them (nothing about capacity or lateness beyond showing a past date in red).

## What is on it

- **Target date** (optional): the day the project is due. Set in the project's **Settings → Timeline**.
- **Milestones**: a name and a day, kept in pm only (nothing is written to a source), added, changed and removed in the same place. **Scope a project** ([workflows.md](workflows.md)) can fill the target date and milestones from a brief, an email or a call, after you review them.
- **Progress**: tasks done of tasks done and open. Pull requests are not counted.

Where the sources have dates, they are pulled in and shown beside pm's own (read only):

| Source | Gives | Becomes |
|---|---|---|
| Linear project | `targetDate` of each Linear project the project follows | the **target date**, while pm has none (the latest when several) |
| Linear team | the end of the team's current cycle (`activeCycle.endsAt`) | a milestone, "Cycle 12 ends" |
| GitHub | the milestone (name and due date) of each open issue read | a milestone, with a link; milestones with no due date are left out |

**A date set in pm always wins.** `target_date_source` says whose the shown target is (`pm`, `linear`, or null). Source dates are read on
each sync of the scope that reported them and replace what it said before; a scope that is no longer followed takes its dates with it.

## Progress

Done tasks of a source are purged 30 days after they were last seen (`retireStaleTasks`); tasks made in pm are never purged. So finished work is counted from `task_events`: done is the tasks
done now plus the `finished` and `cleared` events whose task is gone (their rows keep no task id, since the task row is deleted). Those two kinds
are no longer pruned after 60 days like the rest (`pruneEvents`), or progress would shrink as the history aged.  `progress` is `{ done, open, total, percent }` (`percent` is null with no tasks).

## Where it shows

- **A project's page** (web, Mac, iPhone, iPad): a Timeline block under the title: a line from the project's start (the day it was made in pm) to
  its target, the milestones marked, today, and the progress bar. A project with no dates says so and points to Settings.
- **A client's page** (on the web, **⋯ → Projects**): every project with a target date or milestone on one shared line.
- **Projects and client lists**: the project's card or row says when it is due, and how far along it is (web cards).
- **Upcoming** (under *All*, list and calendar): an active project's target date is listed on its day with the tasks and events, and a past one
  is under Overdue. Milestones are not listed.
- **Search** (the web palette and the launcher on the Mac, iPhone and iPad): a project's result says `Target Dec 20`.
- The launcher has no command of its own for it: a timeline is something to look at, not an action; its empty state is for what needs you now.

## API

- `GET /projects`, `GET /projects/:ref`, `GET /clients/:ref` (its `projects`): each project has `target_date` (what to draw), `own_target_date` (pm's),
  `target_date_source`, `start_date`, `milestones` (`[{ id, name, date, source, url }]`, by day; `id` only for pm's own) and `progress`.
- `PATCH /projects/:ref { "target_date": "2026-12-31" }` sets it; `null` or `""` clears it (a source's date then shows).
- `POST /projects/:ref/milestones { "name", "date" }`, `PATCH /projects/:ref/milestones/:id`, `DELETE /projects/:ref/milestones/:id`: pm's own
  milestones only; a source's answer 404.

The `pm` CLI leaves it out on purpose (see [cli.md](cli.md)); it still reads `target_date` and the rest in `--json`.
