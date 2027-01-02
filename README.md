# pm

An internal hub for client work: every in-progress project and task in one place.

- **Sources**: GitHub issues and pull requests, ClickUp, Linear and Jira tasks, and Bitbucket (read only), from as many accounts as you work in ([accounts](docs/accounts.md)).
- **Tasks made in pm**, with no other system behind them, and notes kept as Markdown on your Mac ([tasks](docs/tasks.md)).
- **Today, Needs Me, Upcoming and Tasks**: what to do, what waits on you, snoozing, bulk actions and saved views ([tasks](docs/tasks.md)).
- **Launch work** from a task: an AI agent (T3 Code, Claude Code or Codex), research, design, a terminal or your editor ([agents](docs/agents.md)).
- **Planning** from your Google calendars and tasks, approved and booked in a click ([planning](docs/planning.md)).
- **Clients**: web, the Apple app in `apple/` for Mac, iPhone and iPad ([apple](docs/apple.md)), the deliberately thin `pm` command ([cli](docs/cli.md)) and an [MCP server](docs/mcp-server.md).

pm has users, like Biz, and runs in the cloud at **pm.example.com** ([docs/authentication.md](docs/authentication.md),
[docs/operations.md](docs/operations.md)). Locally, set `SEED_USER_EMAIL` in `.env`, then sign in at http://localhost:9102 with it and `example123`; the local stack makes
that user for you. Everything specific to you (names, addresses, domains, AWS account) is in `.env` or GitHub variables, never in the repository.

## Running it locally

Like Biz, the local stack runs in Docker. You need Docker and Homebrew (for `mkcert`).

1. **One-time setup** installs `mkcert` if missing, generates the `pm.localhost` certificates, and routes `pm.localhost` and `api.pm.localhost`
   through Local by Flywheel with `devproxy` (rsefer/dotfiles; asks for `sudo`).
   Local must be running:

   ```bash
   npm run local -- setup
   ```

2. **Start the stack:**

   ```bash
   npm start
   ```

3. **Install the CLI and the agent** (the agent is what starts agents, opens your terminal and the editor on your Mac, and keeps your notes and agent usage in step):

   ```bash
   npm run cli:install
   pm agent install
   ```

   `make install` does this and installs the Mac and iPhone apps too (all three build side by side, then the agent restarts). It replaces
   `/Applications/PM.app` and the app on your phone; the phone needs `DEVICE_ID` in `apple/.env`.

| URL | Service |
| --- | --- |
| https://pm.localhost | Web app |
| https://api.pm.localhost/v1/... | API |
| http://127.0.0.1:9182 | AdminNeo (MySQL) |
| http://127.0.0.1:18126 | Mailpit (password reset emails) |

`npm run local -- urls` prints these again, plus the direct ports (web 9102, API 9101, MySQL 9532). Ports and domains
differ from Biz's, so both stacks run side by side.

Account tokens are stored encrypted in the database, with a key `npm start` keeps in your macOS Keychain. As a
fallback, `npm start` also passes on `GITHUB_TOKEN` / `CLICKUP_API_TOKEN` from `.env`, or `gh auth token` and
`~/.config/clickup/env` (read through 1Password's `op`). Neither is written to a file.

**The local stack runs on demo data.** It holds made-up clients, projects, tasks and notes (`api/src/demo-data.js`) in a database of its
own, `pm_db_demo`, beside your real one, and no account is connected: every token is left out and the API refuses any request to GitHub,
ClickUp, Linear, Jira, Bitbucket or Google, so nothing private is in it and nothing can be changed anywhere. It makes screenshots and
tests of the apps safe and repeatable. The dates are counted from the day it is made, so `npm run local -- demo reset` makes it again when
they have gone stale. The web app's account menu and the Mac app's sidebar say *Demo data*.

To use your real database and accounts here instead, set `DEMO_DATA=0` in `.env` and `npm run restart`. Your real database
(`pm_db_development`) is never touched by the demo, so switching back and forth loses nothing. It is then read-only toward the sources
(`SOURCES_READ_ONLY`, on by default): pm reads and syncs GitHub, ClickUp, Linear and Google, and nothing is ever sent back (no new task,
status, comment, assignee, calendar event, webhook or archived email; the API refuses it with a 403, see `api/src/read-only.js`). Set
`SOURCES_READ_ONLY=0` as well to let it write. The cloud pm is neither demo nor read-only.

Day to day:

```bash
npm run restart            # rebuild images and restart
npm stop                   # stop, keeping the database
npm run local -- sync      # refresh every source now (also runs every SYNC_INTERVAL_MINUTES, default 10)
npm run local -- logs api
npm run local -- reset     # recreate and wipe the database (notes written in pm go with it; the copies in ~/.pm/notes stay)
```

### Backups

Your clients, projects, pins, plans and settings live in the database, so back it up:

```bash
npm run local -- backup            # a dump in ~/.pm/backups (outside the Docker volume); keeps the newest 14
npm run local -- backups           # list them
npm run local -- restore <file> --yes
npm run local -- backup-schedule   # every night at 2:30 (a launchd job); backup-unschedule removes it
```

Accounts' tokens are in the dump encrypted; the key is in your macOS Keychain ("pm token encryption key"), so a restore
on another Mac needs that key (`TOKEN_ENCRYPTION_KEY` in `.env`) or the accounts connected again.

## Mac app

`cd apple && make run`, or `make install-mac`. See [docs/apple.md](docs/apple.md).

## Command line

```bash
pm ls                      # open tasks
pm show 12                 # one task
pm new "Fix nav" -p acme/site # make an issue or task at the project's source, assigned to you
pm done 12                 # finish task 12 at its source (GitHub, ClickUp or Linear)
pm projects                # projects; pm clients lists clients
pm project edit site --repo ~/sites/acme/site
```

Everything is in [docs/cli.md](docs/cli.md). Every command takes `--json`.

## Tests

```bash
npm test          # API
npm run test:cli  # CLI
npm run test:apple # Mac app (needs Xcode); `make -C apple test-contracts` runs only the decoding of contracts/
npm run test:e2e  # the web app in a browser, at desktop and phone width (after `npm ci --prefix e2e`; see below)
npm run lint
npm run contracts # the API's answers against contracts/ (starts a throwaway MySQL in Docker)
```

`contracts/` holds the API's real answers for the endpoints the clients read. The API test checks them against the server, and
the CLI (`cli/src/contract_tests.rs`) and Apple (`apple/PMTests/ContractTests.swift`) tests decode them, so a change to the API
that a client can't read fails a test instead of showing up in use. After a deliberate API change run `npm run contracts:update`,
look at the diff, then `npm run test:cli` and `npm run test:apple`. The files are made from MySQL, not the in-memory store the
other API tests use, because the two differ in places.

The browser test (`e2e/`, Playwright) signs in to the built web app against the real API on an in-memory store and opens a task, at desktop and
phone width. It is a project of its own (like `cdk/`), so the images never install it, and it uses ports 3190 and 3191 and builds into
`web/.next-e2e`, so it never touches a running stack. One-time: `npm ci --prefix e2e && npx --prefix e2e playwright install chromium`.
CI runs the CLI's tests (`cargo test`, `cargo clippy`) and this one on every pull request that touches what they cover. The Apple app's tests
(`make -C apple test`, and `make test-ios` for the simulator) run by hand, not in CI: after a change to the API's answers (`npm run contracts:update`),
run `npm run test:apple` so a model the app cannot decode is caught.

## Documentation

- [docs/tasks.md](docs/tasks.md): tasks, notes, lists and pages.
- [docs/agents.md](docs/agents.md): agents, research, design, terminal and editor.
- [docs/cli.md](docs/cli.md): the `pm` command and the agent.
- [docs/source-data.md](docs/source-data.md): what each source offers that pm does not use yet, ranked by usefulness.
- [docs/recurring.md](docs/recurring.md): tasks that repeat and agents that start when a task is due.
- [docs/workflows.md](docs/workflows.md): the Workflows (New Meeting, Meeting Follow-up, Hand Off or Pause a Client, Follow-ups, Scope a Project, Wrap up and the Week page).
- [docs/timeline.md](docs/timeline.md): a project's target date, milestones (pm's, GitHub's, Linear's) and progress, and the timeline drawn from them.
- [docs/usage.md](docs/usage.md): what agents used and cost, on a task, a client and for the account, and Claude's limits.
- [docs/accounts.md](docs/accounts.md): connecting GitHub, ClickUp, Linear, Google and Biz accounts.
- [docs/planning.md](docs/planning.md): planning a day or week from your calendars and tasks, with AI, and the Google setup.
- [docs/email.md](docs/email.md): your Gmail inbox as rows on Needs Me (read, reply, archive; nothing saved in pm), and its setup.
- [docs/authentication.md](docs/authentication.md): users, sign-in, sessions, API keys, and how the `pm` command and Mac app sign in.
- [docs/notifications.md](docs/notifications.md): what pm tells you (review requests, your pull requests, overdue, agents, failing sources), push and email, and the daily digest.
- [docs/operations.md](docs/operations.md): the cloud pm on AWS: first-time setup, secrets, backups, releases.
- [docs/mcp-server.md](docs/mcp-server.md): pm as an MCP server, so an AI can read and change your work.
- [docs/terminal.md](docs/terminal.md): the terminals and editors pm opens, and how it uses Rex.
- [docs/apple.md](docs/apple.md): the Mac app, its launcher, and how to build it.
