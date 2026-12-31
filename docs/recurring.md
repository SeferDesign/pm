# Recurring tasks and scheduled agents (SDC-320)

A task can repeat, start an agent when it is due, or both. Set it in **New task** or in a task's properties (**Repeats**, **Shows**, **Agent**), on the web, Mac, iPhone and iPad (an unset one is behind **More** in the properties). The CLI leaves it to the apps, and the launcher adds no command: its New task sheet has the controls.

## Where it shows

- Task rows and Today's next-task card say how often a task repeats (*Weekly on Monday*; *Recurring* for a source's own) and, until it has run, the agent that will start (*AI research*, with a bot icon in the accent color), with its time before the date (*9 AM on Dec 20*).
- A task's page has **Repeats** and **When due** (the apps also say it beside the other properties) up with the due day once set.
- A repeating task whose agent has not run yet is not featured: it is not Today's next task, the current plan block's featured task, the **Next** line or **Start next task**. It stays in its lists, and counts again once the agent has run (or could not start), or when an agent is already on it.

## Repeating

Only tasks made in pm can repeat; a source's own recurring tasks stay the source's.

- There is one open task in a series. Finishing or dropping it makes the next one, so missed dates never pile up.
- Daily, weekdays, weekly, every 2 weeks, monthly, yearly or a custom interval, on a fixed calendar: finishing late skips to the next date still ahead. **After it's done** counts from the day it was finished instead.
- The new task copies the title, description (checklist unticked), assignees, labels, priority, estimate, open parent and the pull request and merge choices. Comments, agents, the planned day, subtasks and blockers stay behind.
- **Shows** hides the next task until its due day, or some days before (**Right away** shows it at once). Until then it is left out of open lists; search and the scheduled filter still find it, and a weekly plan includes it once the plan reaches its day.
- **Drop** skips one. **Does not repeat** or deleting the open task ends the series.

## Running an agent when due

A coding, research or design agent can start at a time of day (09:00 unless changed) on the task's due day, or its planned day when it has no due date. It works on any task but a pull request.

- A coding agent needs a repository folder on the project, and can be told to open a pull request and merge it. A timed run on a task from another source (GitHub, ClickUp, Linear, Jira) never merges: whoever can edit the task there writes its prompt. A repeating task whose pull request is merged is finished, which makes the next one. If the source refuses, pm says so and tries again every ten minutes for three days.
- The launch is queued only while `pm agent` is online, so a sleeping Mac runs it when it wakes. A task that already has an agent run is left alone.
- A run that cannot start says why on the task and sends a notification.

## API

- `PUT /v1/tasks/:id/schedule` with `{ repeat?: { every, unit: day|weekday|week|month|year, from: due|done }, show_days?, agent?: { type: coding|research|design, time, app?, repo?, open_pr?, auto_merge?, ai_review? }, zone? }`. `show_days` left out is 0 (on the due day) and `null` is right away. With neither `repeat` nor `agent`, the schedule is removed.
- `POST /v1/tasks` takes the same object as `schedule`.
- `GET /v1/tasks/:id` answers `schedule` (or null), and tasks carry `show_on`.

The API looks for finished series and due agents every minute (`SCHEDULE_INTERVAL_SECONDS`; `0` turns it off).
