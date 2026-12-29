# Agent usage

pm shows what AI agents used and what it cost: on a **task**, on a **client**'s page, and **account-wide** on the **Usage** page (web, Mac,
iPhone and iPad; the `get_usage` MCP tool), by day, week or month, with Claude's usage limits where they can be read.

**The cost is an estimate.** It is the tokens an agent used times the model's *list price*, labelled "estimated cost" everywhere. It is not
what a subscription charges you, and a model with no price shows its tokens with no cost (and says how many tokens the cost leaves out). pm
never invents a price.

## Where the numbers come from

Everything is read from this Mac by `pm agent` (never by the server) every ten minutes, and sent as per-day totals for
each model and branch. Only the lines added since the last read are read (what each log held is kept in `~/.pm/usage-cache.json`; a truncated or replaced log is read again from the start), and only the days from the first that changed are sent: the whole window on the first send of a day or after a start, and today hourly when nothing changed.

| | Source | What it gives |
| --- | --- | --- |
| **Claude Code** (also what T3 Code runs for Claude threads) | `~/.claude/projects/**/*.jsonl`, the last 28 days (two inside Claude Code's own 30-day log cleanup, so a day it has partly deleted is never sent over the full one pm holds) | Each assistant message's tokens (input, output, cache read, cache creation, the hour-long cache writes apart), model, time and git branch. A message is counted once however many times it was logged. |
| **Prices** | T3 Code's rate file, `~/.t3/userdata/usage-model-rates.json` (LiteLLM's price table; `PM_USAGE_RATES` names another) | Dollars per token for each model, including cache reads and writes. |
| **Claude's limits** | T3 Code's provider logs, `~/.t3/userdata/logs/provider/events.*.log` | The `rate_limit_event`s the Claude SDK reports: the five-hour and seven-day windows, how much of each is used and when it resets. Only the newest is kept, with its age. |

**T3 Code has no command or API for usage** (`t3` has no `usage` subcommand, and `t3 thread show` carries no tokens or cost). Its own Usage page
scans the same Claude Code logs; pm's totals for a window match T3's to the token and the cent.

## How usage is tied to tasks, clients and the account

- **Account:** every message read counts, whatever it was for. Work that no task owns shows as *not tied to a task*.
- **Task:** pm starts an agent on a branch named for the task (`branchFor`, such as `eng-123-fix-login`, the same name in the worktree and in
  Claude's log). The usage of a task is everything that ran on that branch, found through the task's agent runs. pm keeps the branch with each run when it queues it, so a task renamed
  afterwards keeps its usage (runs from before this was kept use the name the task has now). Work an agent did on some other branch is not counted for it. A task that comes back under the same id (a recurring one) has a branch for each round (`CU-abc_Weekly-report`, `CU-abc_Weekly-report-2`, …), and each run keeps the one it started on, so every round's usage is found.
- **Client:** the usage of the tasks that belong to it (agent runs through `api/src/agent-runs.js`' launches), for the last 90 days.

## Did the last read go well?

Every read sends how it went with the totals, and the Usage page (web, Mac, iPhone and iPad) shows it under the heading: when the
logs were read and how many files and messages were found, with a warning when

- some lines of Claude Code's logs looked like usage but could not be understood (a log format that changed), so usage may be missing;
- no price list was found on the Mac, so every cost is unknown;
- nothing has been read for more than three hours (`pm agent` may not be running).

## Limits

*Claude:* the five-hour and weekly windows from the latest reading, with its age ("read 4 min ago"). They update when Claude runs in T3 Code, so
the reading can be old; a window that has reset since the reading shows "reset since the last reading" instead of an old percentage. When Claude's
five-hour or weekly window is at 80% or more, the Apple launcher says so.

**Pace.** Like a client's retainer, each window shows whether use is *ahead of*, *on track* or *behind* how far through the window it is
(within 10 points of it is on track), with a "Pace" line on the bar and where the window ends if the pace holds ("at this pace it reaches 300%,
so it would run out before it resets"). It is worked out as at the time of the reading, since the percentage is from then; there is no
projection in the first 5% of a window, where any use would project to far more than the limit. A window at 100% says "At the limit". pm does not ask the providers for limits and never shows one it
has not read.

**Codex is not counted.** It keeps no sessions or limits on this Mac that pm could read (its `~/.codex/state_5.sqlite` has no input/output
split or prices), so an agent started in Codex shows no usage, and the Usage page has no Codex section.

## API

`POST /v1/usage` (the agent: `{ host, provider, from, to, rows: [{ day, model, branch, input_tokens, output_tokens, cache_read_tokens,
cache_creation_tokens, messages, sessions, cost_usd }], limits? }`; the window replaces what that Mac sent for it, so sending it again changes
nothing). `GET /v1/usage?by=day|week|month&days=` (the account), `GET /v1/usage/limits` (each window carries `elapsed_percent`, `projected_percent`, `pace`, `over` and a `message`), `GET /v1/tasks/:id/usage`, `GET /v1/clients/:ref/usage?days=`.

## Not done

An "ask before starting another agent when N are running today" cap was not added: it needs an ask-first step in every client's launch flow,
which is not cheap, and it would not use any of the above.
