# The `pm` command

`pm` is deliberately thin. The web app and the Apple app do everything; the command line is for two things:

- **The agent.** `pm agent` runs on your Mac and does what the server cannot: it starts agents, opens a terminal and the editor for launches queued from
  the apps, keeps `~/.pm/notes/` in step with the notes in pm, reads agent usage from the logs, watches T3 Code threads, and answers
  AI questions through `claude -p`. It updates the Mac and iPhone apps from pm's own repository when an app's *Update available* is tapped (checks out main, pulls, `make install-mac` or `make install-iphone`, then installs the `pm` command itself and restarts into it, telling the apps how far it is for their progress bar; see [operations.md](operations.md#update-from-the-repository)). It also researches a task in the background (the apps' **Research with AI**: `claude -p` with web search only, whose answer pm posts as a comment on the task), sending what it is doing as it goes (each tool it calls, from `claude`'s `stream-json` output) for the task's Agents section to show (SDC-286), and does design work the same way (the apps' **Design**: the same, plus the MCP servers of the design tools connected in Settings, such as Doop and Figma).
- **Quick looks and quick changes.** See tasks, clients and projects, and make small changes to them, from a terminal or from an AI agent
  that needs to make a task or mark one done.

Planning, anything calendar related, connecting accounts and sources, notifications, usage and reports, and working on a task (starting an
agent, opening a terminal or the editor) are not here: use the web or Apple app. A new feature does not get a command by default (see AGENTS.md).

```bash
npm run cli:install     # builds and installs pm into ~/.cargo/bin
pm agent install        # keeps the agent running in the background (run it again after reinstalling pm)
```

pm talks to the local stack (`https://api.pm.localhost`) with its development token out of the box. To use another API, such
as the cloud one, sign in: `pm login --url https://api.pm.example.com` opens your browser (`--device` prints a code to
enter on any device, for a terminal with none; `--password` trades your email and password for a personal API key;
`--token <key>` saves a key you already have). A browser sign-in renews itself; each computer shows under **Account settings →
API keys → Connected apps** on the web, where it can be disconnected. `pm logout` ends it. See
[authentication.md](authentication.md). Settings live in `~/.pm/` (or `$PM_HOME`), readable only by you; `PM_URL`,
`PM_TOKEN` and `PM_EDITOR` override them.

Every command takes `--json` and then prints exactly one object: `{"ok": true, ...}`, or
`{"ok": false, "error": "...", "code": "..."}` with exit status 1. Codes: `unauthorized`, `offline`, `invalid_input`,
`not_found`, `conflict`, `launch_failed`, `usage`, `error`.

## Tasks

| Command | |
| --- | --- |
| `pm ls` | Open tasks. Filters: `--client`, `--project`, `--source pm\|github\|clickup\|linear\|jira\|bitbucket`, `--state open\|active\|waiting\|in_review\|done\|completed\|not_planned\|all`, `--stale [DAYS]` (open tasks with no activity for N days, the stalest first; the stale setting, 30 days, when none is given), `-q <text>`, `--limit`. Finished tasks are listed latest first: `done` is every closed task, `completed` those that were done and `not_planned` those closed without doing them (`[-]`, "not planned <day>"; the others show `[x]` and "done <day>"). |
| `pm show <id>` | One task with its details, branch and repository. |
| `pm url <id> [--copy]` | The address of the task's page in pm (`https://pm.example.com/tasks/51`). Pasted in a note on its own, it shows as a chip. |
| `pm search <text>` | Tasks, projects and clients by name. |
| `pm new "<title>" -p <client/project>` | Make a task in pm (the default), or with `--in` at a source: a GitHub issue, a ClickUp task or a Linear issue, assigned to you (pm cannot make Jira issues). `-b` adds a description, `--due today` (or `tomorrow`, `monday`, `+N`, `2026-12-31`) sets a due date (pm, ClickUp and Linear), `--in "Backlog"` picks the place when the project follows several (pm first, then Linear, ClickUp and GitHub, when you don't say), `--unassigned` leaves it unassigned, and `--destinations` lists the places. |
| `pm start\|in-review\|done\|reopen\|drop <id>` (`drop` closes as not planned) | Change a task in pm or at its source: in pm, GitHub, ClickUp, Linear and Jira, start assigns it to you and moves it to a working status, in-review moves it to a review status where there is one (otherwise only pm remembers), done closes or completes it, drop (close as not planned) cancels it. |
| `pm due <id> today\|tomorrow\|monday\|+N\|<date>\|none` | Change a task's due date in pm or at its source (ClickUp, Linear or Jira; GitHub issues have none), or remove it with `none`. |
| `pm describe <id> "<text>"\|--file <path>\|--clear` | Change a task's description in pm or at its source (GitHub, ClickUp or Linear; Jira keeps its own format), as Markdown. `--file -` reads standard input. |
| `pm delete <id> [--yes]` | Delete a task at its source: Linear, ClickUp and Jira remove it (and from pm, for good); GitHub cannot delete issues, so it closes it as not planned. It asks first on a terminal; with no terminal it needs `--yes`. Pull requests are refused. |
| `pm status` | The API, whether the agent is running, task counts, and this `pm`'s version, which says when a newer release is out (see [operations.md](operations.md#releases)). |

A task made in pm itself (its identifier is the project's task key and a number, like `SDC-12`) shows, lists and changes with the same commands. Moving a project's Linear tasks into pm, and everything else about them (labels, assignees, blockers, comments), is left to the web and Apple apps on purpose.

## Clients and projects

A project can be named by id, slug, or `client/slug`.

| Command | |
| --- | --- |
| `pm clients [--status active\|paused\|done\|all]` | Clients with project and task counts. Active ones unless you say. |
| `pm client add <name> [--color #hex]` | Add a client. |
| `pm client edit <client> [--name] [--color] [--instructions "..."] [--status active\|paused\|done]` | `--color ""` clears the color. `--instructions` are standing instructions for every agent prompt for this client. A done client is hidden everywhere (what archived was). |
| `pm projects [--client <slug>] [--status active\|paused\|done\|all] [-q <text>]` | Active ones unless you say; `-q` keeps projects whose name, client or description has the text. |
| `pm project show <project>` | A project with its folders and open tasks. |
| `pm project add <client> <name> [--repo <folder>]... [--description "..."] [--instructions "..."]` | `--repo` is a repository folder on this Mac and can repeat. |
| `pm project edit <project> [--name] [--status active\|paused\|done] [--repo <folder>]... [--description] [--instructions]` | `--repo` replaces the whole set of folders (`--repo ""` clears them). |
| `pm project rm <project>` | Removes it from pm. |

Which GitHub repositories, ClickUp lists, Linear teams, Jira projects and Bitbucket repositories a project follows, and which account reads them, are set in the
web or Apple app (see [accounts.md](accounts.md)).

## Notes

Notes live in pm; `pm agent` keeps the copies in `~/.pm/notes` in step.

| Command | |
| --- | --- |
| `pm note ls [--task <id> \| --project <p> \| --client <c>] [-q <text>]` | Notes, newest first, with what each is tied to. A project's or client's include its tasks' notes. `-q` keeps notes whose title, text, client or project has the text. |
| `pm note new <title> [--task <id> \| --project <p> \| --client <c>] [--content <markdown>]` | Start a note tied to a task, project or client (or standalone). |
| `pm note show <id>`, `pm note rm <id>` | Print a note's Markdown; delete it (its file goes at the next sync). |
| `pm note sync` | Sync `~/.pm/notes/` with pm now, both ways. `pm agent` does it when a note changes in pm (the claim says so, see below) or in the folder (the system says when a file there changes; it is also looked at once a minute), and tells pm how it went (an unchanged answer is repeated every five minutes). A file pm will not take or that cannot be read (over 1 MB, not UTF-8) is skipped with a reason, not retried as a failure of the whole sync, and never counts as a deleted note. A file renamed with its text unchanged is the same note in pm. |
| `pm note status` | The agent, how the last notes sync went, how many notes are waiting for the next one, and any conflict copies. |

## The agent

The web and Apple apps' launch buttons queue a launch; `pm agent` runs them on your Mac.

| Command | |
| --- | --- |
| `pm agent` | Ask the API for launches and run them, until Ctrl-C. The request is a long poll: the API holds it (up to 25 seconds, or until the agent's next chore is due) and answers the moment a launch is queued, so a launch starts at once without the agent asking every two seconds; against an older API that answers at once, it asks every two seconds as before. Also shows the Finder dialogs behind the web app's **Choose…** buttons, runs AI questions, keeps notes in step, reads agent usage, follows the T3 threads that T3 spawns off one it follows (a fork, or a thread an agent starts from it; found with `t3 thread list`) for the same task, so their state and pull requests show on it, looks into a finished thread (settled, its pull requests merged or closed) again when T3 says it changed, and every 5 minutes besides, for a month after it was started, so a thread used again for a follow-up shows as running on the task's Agents section instead of Done, finds the follow-up pull requests a thread opened after its first (T3 only counts them: the agent's own messages name them, and `gh pr view` reads each one's state) so they all show on the task, sends a message you wrote in pm to an open T3 thread (`t3 thread send`; with *Wait for the reply* it keeps the launch open, running `t3 thread send --wait` beside its other work, until the agent has replied, and sends the reply back), finds T3 threads started outside pm and connects them to the task their branch names (within 10 minutes, 5 while an app is open), looks at what a stopped thread left in its worktree (files not committed, commits not pushed) and tells pm, and lists the skills on this Mac (`~/.claude/skills`, `~/.claude/commands`, installed plugins) for pm's `/` suggestions, every 10 minutes (every minute while an app is open). While the Mac or iPhone app is open on screen (pm tells the agent in each answer, and answers early when an app is opened or closed) it keeps the Mac's side closer in step: T3 threads are checked every 10 seconds instead of 30. A check lists each project's threads once (`t3 thread list`) and reads a thread (`t3 thread show`) only when the list says it changed, since every `t3` command starts T3's runtime. Each answer carries a version of pm's notes (`notes`), and a held claim answers when a note is made, saved, moved or deleted in pm, so the agent reads pm's list of notes only when that version changed or a file in the folder did, not on every look; an older API says no version, and is read every time as before. On battery or in Low Power Mode with no app open and no task page on screen, it checks threads every 2 minutes (not every 30 s), looks for new ones every 10 (not 2), and lets a claim be held 45 s; a queued launch still answers at once. What `gh` and `git` say of a thread is kept for 5 minutes (unless T3 touched the thread), a thread with nothing new is reported only every 5 minutes, and for a task whose page is on screen (web or app) its pull request is asked about every half minute. |
| `pm agent --once` | Run at most one queued launch. |
| `pm agent --standby` | Do only AI work, and only while the Mac's agent is offline (see below). |
| `pm agent install` | Run it in the background and at login (launchd job `com.seferdesign.pm-agent` on macOS, the systemd user service `pm-agent` on Linux, with your current PATH). `--standby` installs a standby. Log: `~/.pm/agent.log`. Run it again after reinstalling pm or changing PATH. |
| `pm agent uninstall` | Stop and remove it. |
| `pm login [--url <url>] [--device\|--password\|--token <key>]`, `pm logout` | Sign in to an API and sign out. See above. |
| `pm config --editor <command>` | The editor command the agent falls back to when the API does not say which editor was chosen (the choice, Zed or VS Code, is saved per person in Settings; this is for an older API). Default: zed, else code, else cursor. |

The agent's sign-in needs the `run` scope (`pm login` asks for it).

## A standby agent

An always-on machine (a Linux box at home, say) can cover for the Mac. A standby takes **research, design, planning and AI questions**, and only while the Mac's agent has not asked for work for a minute. Everything else (coding agents, the terminal and editor, pickers, messages to threads, notes, skills, usage, app updates) still waits for the Mac.

AI work the Mac was running when it went quiet moves to the standby after five minutes, and whatever the Mac says about it later is ignored. The same happens the other way round.

On the standby, with Rust, a C compiler and Claude Code (signed in) installed, from a clone of this repository:

```bash
cargo install --path cli --locked
pm login --device --url https://api.pm.example.com
pm agent install --standby
```

- It needs no repository folders, and reaches pm over HTTPS like any other client.
- Design also needs the design tools' MCP servers set up in Claude Code there, under the same names as on the Mac.
- To update: `git pull`, `cargo install --path cli --locked --force`, `pm agent install` (it stays a standby). `pm agent uninstall` removes it.
- On Linux the service should outlive your session: the install turns on lingering, or says how to.
- Deploy pm before installing one: a standby refuses to run against a server that does not know about standbys.

## Updates

`pm` is installed by hand (`npm run cli:install`, then `pm agent install`). When the server is ahead of it, `pm` prints a line on stderr
(at a terminal only) saying a newer one is available; when the server no longer accepts it, a command fails with `update_required` (HTTP 426)
and says how to update. See [operations](operations.md#keeping-the-pm-command-and-the-apps-in-step).
