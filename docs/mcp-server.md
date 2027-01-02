# MCP server

pm is also an MCP server, so an AI (Claude, Claude Code, Cursor, or any MCP client) can read your clients, projects, tasks and
plans, and change them when you allow it. It works like Biz's: a curated set of typed tools that are thin wrappers over
pm's REST API, and nothing else (there is no "call any path" tool). The API stays the source of truth: it checks every value and
enforces what the credential is allowed to do.

## Connecting

**Remote (the cloud pm, or anything with a public address).** Add `https://<your API address>/v1/mcp` as a remote MCP server (it is also
shown under **Settings → Account → API keys → MCP server**, with a copy button). Clients that support the MCP sign-in flow (claude.ai
custom connectors, ChatGPT, MCP Inspector) need no key: they find the sign-in details, register themselves, send you to pm to
approve, and you choose what they may do. Clients that let you set a header (Claude Code, Cursor, scripts) send an API key as
`Authorization: Bearer <key>`. Sign-in works exactly as in [authentication.md](authentication.md#signing-in-the-apps); the MCP endpoint is
just another resource of the same API.

**Local (stdio).** From this repository:

```bash
PM_API_URL=https://api.pm.localhost/v1 PM_API_TOKEN=<an API key> npm run mcp
```

Set `PM_API_TOKEN` to an API key (Settings → Account → API keys) or an access token. The stdio server cannot tell what the key may
do, so it lists every tool and the API refuses what the key is not allowed.

## Tools

Each tool has typed inputs, a description written for a model, and annotations saying whether it only reads or changes things, so a
client can let the read tools run without asking and ask before the others.

**Read** (`GET` only): `get_overview`, `list_clients`, `get_client`, `get_client_summary` (done, in progress, waiting and coming up, plus one line on the retainer's hours when the client has a retainer and Biz could be read; the text is ready to send as an update), `get_client_retainer`, `list_retainers`, `get_weekly_review` (`week` reviews one week: a past one's done and unfinished, the current one so far, a future one's plan), `get_day_wrapup`, `get_week_kickoff`, `list_projects`, `get_project`, `list_tasks`,
`get_task`, `list_task_comments`, `search`, `get_pull_request`, `get_pull_request_followup_prompt`, `get_sync_status`, `list_plans`, `get_plan`, `get_capacity`, `get_usage`.

**Write** (need the `write` scope; `start_task_thread` needs `run` too):

| To | Tools |
| --- | --- |
| Change a task | `update_task` (focus it, plan it for a day, size it (`estimate_minutes`: XS 15, S 45, M 60, L 120, XL 240 minutes, or null to clear; pm only), change its due date, priority or description, move a Linear task to another project, make it a subtask of another task, start, finish, reopen or drop it at its source, or mark it in review or waiting with who and a follow-up day) |
| Change many tasks | `update_tasks` (up to 200 at once: plan, snooze (to a day, or with `snooze_at` to a time), focus, set a priority, mark waiting, move, finish, or set a status; each is changed as `update_task` would, and the answer says what happened to each, so one the source refuses does not stop the rest) |
| Plan a client's work | `update_client` (the weekdays, and halves of the day, a client's work is planned on, and its retainer hours and period) |
| Make a task | `create_task` (in pm by default, or at Linear, ClickUp or GitHub with `source`; pm cannot make Jira or Bitbucket issues; with `parent_id` it is made as a subtask of another task; with `estimate_minutes` it is sized, in pm only) |
| Put an agent on it | `start_task_thread` (an agent on your Mac, in the app you chose: T3 Code, Claude Code or Codex, or with `followup` back onto the task's pull request to fix CI or answer its review) |
| Comment on a task | `add_task_comment` (Markdown, in pm, or at GitHub, ClickUp or Linear; not Jira; one starting `/ai` needs `run`) |
| Pull requests | `rerun_pull_request_checks` |
| Sources | `sync` |
| Plan your time | `create_plan`, `revise_plan`, `lock_plan` (books events on your calendar), `unlock_plan`, `carry_over_tasks` (plan what is left over from today for the next working day; only pm's own day changes), `relieve_capacity` (push the lowest-ranked work off an overbooked day or week to the next day with room) |

Tools that reach outside pm (a task at its source, GitHub, your calendar, a thread on your Mac) are flagged as open-world, so a
client asks before running them. `lock_plan` creates events other people on the calendar may see: an AI should only book a plan
you have approved. `start_task_thread` only works while `pm agent` is running on your Mac.

**Not covered:** there are no delete tools, and nothing for accounts and their tokens, webhook secrets, users, API keys, planning
settings, onboarding or project settings, and only a client's planning settings (`update_client`). Those are done in the web app (or the REST API directly). A job that comes up
often enough gets its own tool in `mcp/src/tools.js`.

## Tools follow the credential's scopes

The remote endpoint knows the scopes of the key or OAuth token in use, so a connection is only shown the tools it can use: the read
tools, the write tools with `write`, and `start_task_thread` with `write` and `run`. If a request is refused, the tool says why.
Untick **Write** on the consent page, or make a **Read only** key, to give an AI a view of your work and no way to change it.

## Notes

- `PUBLIC_API_URL` (the API's public address) and `PUBLIC_APP_URL` (the web app, which hosts the consent page) have to be set for the
  sign-in discovery documents; without `PUBLIC_APP_URL`, OAuth sign-in is off and keys still work.
- The endpoint is stateless: each request makes its own server and calls the API on `localhost` with the caller's own credential,
  so nothing the AI can do is more than that credential can.
- What an AI reads can include your task descriptions and notes from GitHub, ClickUp, Linear, Jira and Bitbucket: treat a read connection as
  giving that AI that material.
