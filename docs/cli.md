# The `pm` command

```bash
npm run cli:install     # builds and installs pm into ~/.cargo/bin
```

pm talks to the local stack (`https://api.pm.loc:9543`) with its development token out of the box. To use another API, such
as the cloud one, sign in: `pm login --url https://api.pm.example.com` opens your browser (`--device` prints a code to
enter on any device, for a terminal with none; `--password` trades your email and password for a personal API key;
`--token <key>` saves a key you already have). A browser sign-in renews itself; each computer shows under **Account settings →
API keys → Connected apps** on the web, where it can be disconnected. `pm logout` ends it. See
[authentication.md](authentication.md). Settings live in `~/.pm/` (or `$PM_HOME`), readable only by you; `PM_URL`,
`PM_TOKEN`, `PM_NOTES_DIR` and `PM_EDITOR` override them.

Every command takes `--json` and then prints exactly one object: `{"ok": true, ...}`, or
`{"ok": false, "error": "...", "code": "..."}` with exit status 1. Codes: `unauthorized`, `offline`, `invalid_input`,
`not_found`, `conflict`, `launch_failed`, `usage`, `error`.

## Tasks

| Command | |
| --- | --- |
| `pm ls` | Open tasks, in progress and focus first. Filters: `--client`, `--project`, `--source github\|clickup\|linear\|jira`, `--state open\|active\|waiting\|in_review\|done\|completed\|not_planned\|all`, `--focus`, `--stale [DAYS]` (see below), `-q <text>`. Finished tasks are listed latest first: `done` is every closed task, `completed` those that were done and `not_planned` those closed without doing them (`[-]`, "not planned <day>"; the others show `[x]` and "done <day>"). |
| `pm show <id>` | One task with its details, branch and repository. |
| `pm prompt <id> [--copy]` | The task written as a prompt for an agent. |
| `pm url <id> [--copy]` | The address of the task's page in pm (`https://pm.example.com/tasks/51`). Pasted in a note on its own, it shows as a chip. |
| `pm onboard "<client>" --management internal\|external [-p "<project>"] [--team <key>] [--github-repo[=<name>]] [--github-owner <login>] [--public]` | Onboard a client: add it to pm with an optional first project. Internal work (managed in Linear) also makes the client's Linear initiative, and the project in it in `--team` (needed with `-p` when you have more than one Linear team), and ties the pm client and project to them. External work only adds the pm records. `--github-repo` also makes a private GitHub repository for the project (named like it, or `=<name>`; in your account, or `--github-owner`'s organization; `--public` for a public one), and the project follows it. See docs/sources.md. |
| `pm onboard-project <client> "<project>" [--team <key>] [--github-repo[=<name>]] [--github-owner <login>] [--public]` | Onboard a project for a client that is already tied to a Linear initiative: makes the project in Linear, in `--team` (needed when you have more than one Linear team) and inside the initiative, and a pm project of the same name that follows it. The GitHub flags make its repository as `pm onboard` does. See docs/sources.md. |
| `pm new-repo <name> [--owner <login>] [--public] [-d "<text>"] [-p <client/project>]` | Make a GitHub repository: empty, private unless `--public`, in your own account unless `--owner` names an organization you belong to. `-p` makes that project follow it. `pm new-repo --owners` lists where one can be made. |
| `pm new "<title>" -p <client/project>` | Make a task at the project's source: a GitHub issue, a ClickUp task or a Linear issue, assigned to you (pm cannot make Jira issues). `-b` adds a description, `--due today` (or `tomorrow`, `monday`, `+N`, `2026-12-31`) sets a due date (ClickUp and Linear), `--in "Backlog"` picks the place when the project follows several (Linear first, then ClickUp, then GitHub, when you don't say), `--unassigned` leaves it unassigned, and `--destinations` lists the places. See docs/sources.md. |
| `pm wait <id> [--on <who>] [--until <day>]` | Mark a task as waiting (with the client, or someone else): it moves to a matching waiting status in ClickUp, Linear or Jira when there is one, else only pm remembers. It leaves Today and your plans until the follow-up day (`--until`: today, tomorrow, monday, `+N`, a date, or `none`). `pm start` (or done, reopen, drop) ends it. |
| `pm in-review <id>` | Mark a task as in review: a matching review status at the source where there is one, else only pm remembers. |
| `pm start\|done\|reopen\|drop <id>` (`drop` closes as not planned) | Change a task at its source: in GitHub, ClickUp, Linear and Jira, start assigns it to you and moves it to a working status, done closes or completes it, drop (close as not planned) cancels it. See docs/sources.md. |
| `pm delete <id> [--yes]` | Delete a task at its source: Linear, ClickUp and Jira remove it (and from pm, for good); GitHub cannot delete issues, so it closes it as not planned. It asks first on a terminal; with no terminal it needs `--yes`. Pull requests are refused. |
| `pm focus <id> [--off]` | Star a task. |
| `pm webhooks [source] [--new-secret] [--secret <secret>] [--create]` | Live updates: where each source sends webhooks and whether it is working. `--new-secret` makes a signing secret (shown once; GitHub and Jira only, Linear and ClickUp use their own), `--secret` saves the one Linear gives you (or the one you gave Jira's webhook), `--create` (ClickUp or Linear) makes the webhooks at the source (Linear needs a workspace admin). See [sources.md](sources.md#live-updates-webhooks). |
| `pm sync [source]` | Refresh every source, or one (`markdown` links notes folders to clients and makes no tasks). |
| `pm status` | API, notes folder, sources, agent and counts. |

## Launching

| Command | |
| --- | --- |
| `pm pr <id> [--rerun]` | A task's pull request, read live: its checks (each failing one named), review, open comments and what was asked for. `--rerun` asks GitHub to run the failed checks again. |
| `pm launch <id>` | Start an agent in the project's app, else the one set with `pm settings --agent-app` (T3 Code by default). In T3 Code it switches to the task's thread if one is still open (not settled or archived), and T3 Code opens on the thread and comes to the front; every app otherwise starts in a new worktree. A task that is not started yet is also moved to in progress at its source (as `pm start` does), as it is when an agent is started from the web or Apple apps. |
| `pm launch <id> --app t3\|claude\|codex` | Start in this app for this one launch (`--t3` is the same as `--app t3`). Claude Code and Codex run in a tab of the project's Rex session, in a worktree under `~/.pm/worktrees/`. |
| `pm launch <id> --new` | With T3 Code: start a new thread even if one is open. |
| `pm launch <id> --rex` | A tab for the task in the project's Rex session. |
| `pm launch <id> --editor` | The repository in the editor. |
| `pm launch <id> --copy` | Copy the prompt. |
| `pm launch <id> --provider <instance> --model <slug>` | Use this model for this T3 Code thread (it wants both); the project's choice otherwise. |
| `pm launch <id> --fix-ci` | Send an agent back to the task's pull request to fix its failing checks. pm writes the prompt from what GitHub says is failing and asks for the pull request's own branch. If T3 already has a thread for the task, it switches to it and copies the prompt to the clipboard to paste. |
| `pm launch <id> --address-review` | The same, to answer the pull request's open review comments and requested changes. |
| `pm open <project>` | The project's repository in the editor. |
| `pm settings [--notes-app obsidian\|zed\|vscode\|cursor] [--agent-app t3\|claude\|codex] [--clickup-links app\|web] [--linear-links app\|web] [--biz-environment live\|local [--yes]] [--stale-days N]` | How many days without activity make a task stale, the app notes files open in, the app Start Agent uses, and whether the web app's ClickUp and Linear links open their desktop apps or the browser, and which Biz (live or local) pm connects to. Shared with the web app (Sources page). |
| `pm rex <project>` | The project's Rex session. |
| `pm login [--url <url>] [--device\|--password\|--token <key>]`, `pm logout` | Sign in to an API and sign out. See above. |
| `pm config --editor <command>`, `pm config --notes <folder>` | The editor command (default: zed, else code, else cursor), and your notes folder on this Mac, which `pm agent` sends to a pm that cannot read it (the cloud one). |
| `pm push-notes` | Send the notes folder now. `pm agent` does it by itself when the notes change. |

## Clients and projects

A project can be named by id, slug, or `client/slug`.

| Command | |
| --- | --- |
| `pm clients` | Clients with project and task counts. |
| `pm client add <name> [--color #hex] [--folder <notes folder>]` | |
| `pm client edit <client> [--name] [--color] [--folder] [--archive true\|false]` | A client tied to a Linear initiative follows that initiative's color until you set `--color`; `--color ""` goes back to Linear's |
| `pm client edit <client> --choose-notes\|--choose-notes-folder\|--notes <path>` | The client's notes document or folder (also on `pm project edit`; "" gives a project its client's). |
| `pm client edit <client> --linear-initiative "<id or name>"` | Tie the client to a Linear initiative (`none` unties it). Its projects are then offered first when you pick Linear projects for the client's projects. |
| `pm client edit <client> --clickup-workspace "<id or name>"` | Tie the client to a ClickUp workspace (`none` unties it). Its spaces, folders and lists are then offered first when you pick ClickUp lists for the client's projects. |
| `pm client edit <client> --instructions "..."` | Standing instructions for every agent prompt for this client (`pm project edit --instructions` adds the project's). |
| `pm project edit <project> --agent-provider <instance> --agent-model <slug>` | The model this project's T3 Code threads use. |
| `pm project edit <project> --agent-app t3\|claude\|codex\|default` | The app this project's agents start in; `default` follows the setting. |
| `pm client edit <client> --rhythm "tue,thu"` | The weekdays the client's work is planned on (`tue:morning,thu:afternoon` for halves of the day; `none` clears it: any day). `pm client add` takes it too. The day and week planners group the client's tasks there; see [planning](planning.md#client-rhythm). |
| `pm client edit <client> --retainer-hours 20 --retainer-period weekly\|monthly\|quarterly` | The hours the client pays for each period (`--retainer-hours 0` clears it); `pm client add` takes them too. |
| `pm client retainer <client>` | How the retainer stands this period: the client's unarchived time in Biz (the client has to be tied to a Biz client) as hours used, percent of the retainer and pace (ahead, on track or behind) with the total it is heading for. See [accounts](accounts.md#retainers-and-the-time-logged-in-biz). |
| `pm client edit <client> --auto-pr true\|false` | Whether agents open a pull request when they finish a task (off unless turned on). Projects follow it unless they set their own. |
| `pm project edit <project> --auto-pr on\|off\|client` | Override the client's pull request setting for one project, or follow the client again. |
| `pm projects [--client <slug>] [--status active\|paused\|done\|all] [-q <text>]` | Active ones unless you say; `-q` keeps projects whose name, client or description has the text. |
| `pm project show <project>` | |
| `pm project add <client> <name> [--repo <folder>]... [--github owner/name]... [--clickup <url\|id>]... [--github-account <id\|login>] [--clickup-account <id\|login>] [--base <branch>] [--notes <file>]` | `--clickup` takes a list, folder or space (URL, list id, or `space:<id>` / `folder:<id>`) and can repeat. |
| `pm project edit <project> [same options] [--name] [--status]` | `--clickup` replaces the whole set. Pass `""` to clear GitHub or ClickUp, or to unpin an account (any connected account then). |
| `pm project edit <project> --assigned mine\|all` | Pull only the GitHub issues and ClickUp tasks assigned to the account reading the project (`mine`, the default for every project), or all open ones. Also on `pm project add`. |
| `pm project edit <project> --choose-repo --choose-notes` | Choose a repository folder (added to the project's folders) or the notes file in a Finder dialog. |
| `pm project edit <project> --add-repo <folder> --remove-repo <folder or name>` | A project can have several repository folders on this Mac (a project that combines repos). `--repo` (repeatable) replaces the whole set; `--add-repo` and `--remove-repo` change one, and both repeat. |
| `pm repos [text] [--refresh]` | GitHub repositories your accounts can see (to use with `--github`). |
| `pm project edit <project> --add-github owner/name --remove-github owner/name` | A project can follow several GitHub repositories (a project that combines repos), each read for its issues and pull requests. `--github` (repeatable) replaces the whole set; these two change one, and both repeat. |
| `pm jira [text] [--refresh]` | Jira projects your accounts can see, as `project:<key>` (to use with `--add-jira`). |
| `pm linear [text] [--refresh]` | Linear teams and projects your accounts can see, as `team:<key>` / `project:<id>` (to use with `--add-linear`). |
| `pm lists [text] [--refresh]` | ClickUp spaces, folders and lists your accounts can see, as `space:<id>` etc. (to use with `--add-clickup`). |
| `pm project edit <project> --linear <team\|url>... --linear-account <id\|login>` | Linear teams and projects to follow (replaces the set), and the account that reads them. `--add-linear` / `--remove-linear` add or drop one. |
| `pm project edit <project> --jira <key\|url>... --jira-account <id\|email>` | Jira projects to follow (replaces the set; keys such as `WEB`, or a link to the project or one of its issues), and the account that reads them. `--add-jira` / `--remove-jira` add or drop one. |
| `pm project edit <project> --add-clickup <url\|id> --remove-clickup <id>` | Add or drop one list, folder or space, keeping the rest. Both repeat. |
| `pm project rm <project>` | Removes it from pm; the notes file stays. |

## Planning and history

| Command | |
| --- | --- |
| `pm plan <id> today\|tomorrow\|monday\|+N\|<date>\|none` | Plan a task for a day (pm's own; nothing changes at the source). |
| `pm due <id> today\|tomorrow\|monday\|+N\|<date>\|none` | Change a task's due date at its source (ClickUp, Linear or Jira; GitHub issues have none), or remove it with `none`. |
| `pm describe <id> "<text>"\|--file <path>\|--clear` | Change a task's description at its source (GitHub, ClickUp or Linear; Jira keeps its own format), as Markdown. `--file -` reads standard input. |
| `pm move <id> <client/project>` | Move a Linear task to another project, in Linear too: into the project's Linear project (or team). The project has to follow one; moving to another team renames the issue (ENG-5 becomes WEB-12). GitHub, ClickUp and Jira tasks stay where they were made. |
| `pm assigned [--seen [<id>…]]` | Tasks someone else assigned to you that you have not seen, and who assigned each (when the source says), newest first. `--seen` says you have, for all of them or the ids given. |
| `pm today` | What needs working on now: open tasks that are overdue or planned or due today or tomorrow (the Today page), under a warning for any day or week booked past what the working day holds. |
| `pm capacity [--fix]` | Days and weeks with more planned than the working day holds (today and the next four weeks). `--fix` pushes the lowest-ranked work to the next day with room (the day pm keeps for the task changes, nothing at a source). `pm plan` and `pm upcoming` say the same under their answer. See [planning](planning.md#overbooking). |
| `pm next [--start]` | The task to work on next: the earliest of what `pm today` lists that is not a pull request and has no agent on it. `--start` starts an agent on it, as `pm launch <id>` does (the Apple app's *Start the next task* shortcut). |
| `pm prs` | Open pull requests and where each stands, those that need attention first (failing checks, changes requested, open comments, a merge conflict): the count the Apple app's *PRs waiting* widget shows. |
| `pm upcoming [--calendar [YYYY-MM]] [--show all\|tasks\|events]` | Open tasks with a day (planned, else due) and the events on the calendars you use for planning (today and the 90 days ahead), grouped: overdue, today, tomorrow, this week, next week and later (an event that is over is not listed); a day's events come before its tasks and are marked `Event`. `--show` limits it to `tasks` or `events` (default `all`). `--calendar` shows a month instead (this one, or `YYYY-MM`): a week to a line with each day's count of tasks and events under its number (Sunday first, today in brackets), then each day's events and tasks; a past day with tasks finished on it also says "Completed  N tasks" and lists them. `--json` has `tasks` and `events` (and `completed`, by day, with `--calendar`). |
| `pm usage [--by day\|week\|month] [--days N] [--task ID] [--client SLUG] [--sync]` | What agents used and the **estimated cost** (tokens at list prices) for the account, one task or one client, with Claude's limits (or "Limit not available"). `pm agent` reads this Mac's logs every few minutes; `--sync` does it now. See [usage](usage.md). |
| `pm runs [--days N]` | How agents did over the last N days (90 by default): runs by app, model and kind, and how many ended in a merged pull request. Only T3 Code threads are followed after they start, so runs in other apps count as not followed. |
| `pm runs <task>` | The agent runs made on a task: when, the app and model, and how each ended, with the pull request. |
| `pm summary <client> [--days N] [--copy]` | The client's week as an update: done, in progress, coming up. |
| `pm wrapup [--carry] [--to YYYY-MM-DD] [--skip <id>…] [--copy]` | Wrap up the day: what got done today and what is still open from today's plan or due dates (planned, due today, or from earlier). `--carry` plans what is left for the next working day (or `--to`), except the tasks you `--skip`: only the day pm keeps changes, not the task at its source or your calendar. |
| `pm review [--days N] [--copy]` | Every client's week at once: done, slipped (planned or due earlier and still open), in progress and coming up. |
| `pm agenda [day\|week] [date]` | Plan a day or week from your calendars and tasks (the AI proposes, the rules back it up). `--by project\|task`, `--show`, `-i "<change>"`, `--id <plan> --book\|--unbook\|--discard`, `--id <plan> --ignore "<event title>"` (or `--unignore`) to free a calendar event's time for this plan, and `--id <plan> --rerun` to plan again from scratch with the same request and settings, `--no-ai`, `--book`. See [planning](planning.md). |
| `pm calendars` | Your Google calendars and which are used or ignored for planning (your own choice: nobody else's changes); `pm calendars sync`, `pm calendars use <id…>`, `pm calendars ignore <id…>`, `pm calendars target [id]` (the existing calendar planned events are added to). |
| `pm planning` | Your planning settings (each person has their own; times as `8:30am` or `08:30`): `--work-start`, `--work-end`, `--workdays`, `--break`, `--lunch`, `--lunch-window`, `--buffer`, `--default-minutes`, `--shortest-task`, `--longest-task`, `--min-block`, `--max-block`, `--max-day`, `--by project\|task`, `--ai on\|off`, `--preferences`, `--timezone`, `--app-url`. With no flags it also lists the rules in force. |

## Finding things

| Command | |
| --- | --- |
| `pm search <text>` | Tasks, projects, clients and notes files by name. |
| `pm go <project\|@client> [github\|clickup\|linear\|jira\|notes]` | Open a project's (or client's) repository, ClickUp, Linear or Jira places, or notes; with no kind, list the links. |
| `pm notes <project\|@client> [--list]` | Open its notes (a document in the notes app, a folder in Finder), or list the files. A project without notes uses its client's. |
| `pm notes --unlinked` | Notes in the notes folder that no client has yet. |
| `pm note ls [--task <id> \| --project <p> \| --client <c>] [-q <text>]` | Notes, newest first, with what each is tied to. A project's or client's include its tasks' notes. `-q` keeps notes whose title, text, client or project has the text. |
| `pm note new <title> [--task <id> \| --project <p> \| --client <c>] [--content <markdown>]` | Start a note tied to a task, project or client (or standalone). |
| `pm note tie <id> --task <id> \| --project <p> \| --client <c> \| --none` | Change what a note is tied to; its file in `~/.pm/notes` moves to match. |
| `pm note outline <id>` | The projects (not finished) and open tasks beside a note: its client's, or just its project's. |
| `pm meeting <client> [--project <p>] [--title <t>] [--date YYYY-MM-DD]` | The Meeting workflow: start a note for a meeting with the client (and project), with an agenda, notes and action items to fill in. |
| `pm note show <id>`, `pm note rm <id>` | Print a note's Markdown; delete it (its file goes at the next sync). |
| `pm note sync` | Sync `~/.pm/notes/` with pm now, both ways. `pm agent` does it every 15 seconds, and tells pm how it went. |
| `pm note status` | The agent, how the last notes sync went, how many notes are waiting for the next one, and any conflict copies. |
| `pm note tasks <id> --lines 12-20 \| --text "…" [--create [--project <p>]]` | Ask AI (through `pm agent`) to turn part of a note into tasks; `--create` makes them. |
| `pm linear-ties` | Every Linear project and initiative your accounts can see, and the pm projects and clients tied to them. `pm linear-ties project <id or name> [--client <client>] [--name <name>]` makes a pm project that follows a Linear project (in the client its initiative is tied to, unless you say); `pm linear-ties client <id or name> [--name <name>]` makes a client tied to an initiative. See docs/sources.md. |
| `pm biz` | Biz's clients (connect it with `pm connect biz`); `pm biz import [ids]`, `pm biz link <id> <client>`, `pm biz unlink <client>`. |

## Accounts

| Command | |
| --- | --- |
| `pm accounts` | Connected accounts (GitHub, ClickUp, Linear, Jira, Google, Biz), with their ids and whether each works (connected, needs reconnecting and why, disabled, or not checked yet). |
| `pm accounts check <id>` | Test whether the account still works (asks the provider, and shows the answer under Accounts too). |
| `pm accounts reconnect <id> [--no-wait] [--token <API token>]` | Sign in to the account again: opens the provider's sign-in page and waits. For Jira it asks for a new API token (`--token`), keeping the site and email. |
| `pm accounts enable <id> [--no-wait] [--token <API token>]` | Switch an account back on. It is tested first; if it no longer works it stays off and goes on to the reconnect flow. |
| `pm accounts disable <id>` | Switch an account off: pm keeps it but stops using it. |
| `pm connect github\|clickup\|linear\|google` | Opens the sign-in page in your browser and waits until the account shows up. `--no-wait` just prints the link. |
| `pm connect jira --site <acme> --email <you> [--token <API token>]` | Jira has no sign-in page: connect a site with your Atlassian email and an API token (made at id.atlassian.com/manage-profile/security/api-tokens). pm checks them with Jira and keeps the token encrypted. Leave `--token` out to be asked for it. |
| `pm accounts delete <id>` | Forget an account (what `pm disconnect <id>` used to be called, which still works). Projects pinned to it go back to any connected account. Access is not revoked at the provider. |

## Notifications

What pm tells you, and how. The server decides what is notable (review requests, your pull requests, overdue tasks, agents, failing
sources) and each person chooses how to hear about it; see [notifications.md](notifications.md). Choices are per person, so these need a
sign-in (`pm login`) or a personal API key, not the shared development token.

| Command | |
| --- | --- |
| `pm notify` (or `pm notify ls`) | The inbox, newest first, unseen ones starred, each with its kind, title, a line of detail and how long ago. `--unseen` shows only those, `--all` up to 200 instead of the latest 20 (`--limit <n>` picks a number). Reading marks nothing seen. |
| `pm notify seen` | Mark everything seen. |
| `pm notify settings` | Your choices: the channel and what it needs (the email address, the iPhones and iPads registered), each event type on or off, the digest and quiet hours, and the last problem sending. |
| `pm notify config [--channel push\|email\|both\|neither] [--events <list>] [--on <event>] [--off <event>] [--digest on\|off] [--digest-time 8am] [--quiet on\|off] [--quiet-hours 21:00-07:00]` | Change them (with no flags it shows them). `--channel` is how you hear: **neither** until you choose, **push** (iPhone and iPad, and the Mac app on a Mac), **email** or **both**. `--events a,b` says exactly which event types are on (`review_requested`, `pr_update`, `overdue`, `assigned`, `agent`, `source`); `--on` and `--off` change one and can be repeated. Giving `--digest-time` or `--quiet-hours` turns that on unless you also say off. Times read as 8am or 07:30. |
| `pm notify test` | Send a test to the channels you chose and say what happened to each (sent, not set up, no device registered). |
| `pm notify digest [--send]` | What the morning digest (today's plan, overdue, pull requests waiting on you, what changed overnight) would say now; `--send` sends it now to your channels. |

## The agent

The web app's launch buttons queue a launch; `pm agent` runs them on your Mac.

| Command | |
| --- | --- |
| `pm agent` | Poll every two seconds and run launches, until Ctrl-C. Also shows the Finder dialogs behind the web app's **Choose…** buttons. While the Mac or iPhone app is open on screen (pm tells the agent in each poll) it keeps the Mac's side closer in step: `~/.pm/notes/` every 5 seconds instead of 15, the notes folder sent every 15 instead of 60, and T3 threads checked every 10 instead of 30. |
| `pm agent --once` | Run at most one queued launch. |
| `pm agent install` | Run it in the background and at login (launchd job `com.seferdesign.pm-agent`, with your current PATH). Log: `~/.pm/agent.log`. Run it again after reinstalling pm or changing PATH. |
| `pm agent uninstall` | Stop and remove it. |
