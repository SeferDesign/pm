# 1Password (exploration, SDC-108)

Nothing here is built. This is what pm does with 1Password today, the ways it could go further, and what each would cost. Pick a
direction before building: each is its own piece of work.

## What pm does today

- `scripts/local.sh` asks 1Password for the ClickUp token on start, restart and reset: when `~/.config/clickup/env` holds a
  `CLICKUP_OP_REF` (an `op://` reference), it runs `op read` on the Mac and passes the result to the API container as
  `CLICKUP_API_TOKEN`. It is the only place pm calls `op`. Turn it off with `CLICKUP_FROM_1PASSWORD=0`.
- `npm run cloud` gets its AWS credentials from the 1Password AWS shell plugin ([operations.md](operations.md)).
- Everything else pm holds is pasted in: connected accounts' tokens (Jira, Bitbucket, GitHub personal access tokens, and the OAuth
  tokens) are encrypted in the database with `TOKEN_ENCRYPTION_KEY` ([accounts.md](accounts.md#how-tokens-are-kept)), and the
  cloud's secrets sit in one SecureString parameter.

## Constraints that shape the options

- **The 1Password desktop app and `op` live on the Mac.** `op read` unlocks with Touch ID through the desktop app. The pm API runs in
  Docker locally and on AWS, where neither exists. By the repo's rule, anything that reads from this Mac goes through `pm agent`,
  never the server.
- **A server can only reach 1Password with a machine credential**: a [service account](https://developer.1password.com/docs/service-accounts)
  (a token for chosen vaults, used by `op` or the SDK) or a [Connect server](https://developer.1password.com/docs/connect) (a
  self-hosted API service plus an access token). Either puts a vault-reading credential in pm's production secrets.
- **Service accounts are rate limited**, hourly per token and daily per 1Password account
  ([limits](https://developer.1password.com/docs/service-accounts/rate-limits)); the SDK calls count against them. Resolving on
  every sync would waste them, so a server integration has to cache.
- **Only secrets the user wants to give pm** are in scope: pm reads a task's source, so what matters are API tokens, not client logins.

## Options

### A. `op://` references resolved by `pm agent`

A token account (Jira, Bitbucket, GitHub token) can hold an `op://vault/item/field` reference instead of a token. The agent on the
Mac resolves it with `op read` and sends the value to the API for a sync, or the sync that needs it runs through the agent.

- Good: the secret is never stored in pm, rotating it in 1Password is enough, and Touch ID gates it.
- Bad: syncs of those accounts only work while the Mac is awake and unlocked, and the cloud pm cannot use them. The API would
  need a way to ask the agent for a value on demand, which is a new channel from server to Mac (today the agent polls the server).
- Touches: `api/src/accounts.js` (a reference account with no encrypted token), `cli/src/agent.rs` (resolve), the account forms on
  the web and in the Apple app, [accounts.md](accounts.md). The CLI stays thin: no new command.

### B. The server resolves references with a service account

The API holds a service account token (`OP_SERVICE_ACCOUNT_TOKEN`, a new cloud secret listed in `cdk/host/deploy.sh` and
[operations.md](operations.md)) and resolves `op://` references itself with the
[1Password JS SDK](https://developer.1password.com/docs/sdks/load-secrets) (`secrets.resolve`). The same account works locally and in the cloud.

- Good: works with no Mac online, for the cloud pm and the local stack alike, and for every client the same way.
- Bad: a vault-reading credential in production, a dedicated vault to keep it narrow, rate limits (cache for a token's lifetime, or
  at least per sync), and an SDK dependency in `api/`. A service account cannot read the Personal or Private vaults, so the tokens
  have to move to a shared vault first.
- A Connect server instead of a service account removes the rate limits but adds a service to run and secure; not worth it for a
  handful of tokens.

### C. Links from clients and projects to 1Password items

No secrets move. A client or project gets a "credentials" link, an item's `onepassword://open/i?...` deep link (or a share URL), shown
on its page, in its menu and in the launcher, so the logins for a client's sites are one click away.

- Good: small, safe, useful on every client (web opens the desktop app, Apple opens it on Mac and iPhone), and needs no key in production.
- Bad: nothing is automated, and a deep link needs the account and item ids, so pasting a link is the only way in (there is no
  picker without a service account or Connect).
- Touches: a field on clients and projects (`api/src/db`), their forms and pages in web and Apple, the launcher, the MCP server's
  `update_client`/`update_project`, [apple.md](apple.md). The CLI skips it.

### D. Smaller steps with no new surface

- Let `scripts/local.sh` read the other fallback tokens (`GITHUB_TOKEN`, `LINEAR_API_KEY`) through `op read` too, with an
  `*_OP_REF` for each like ClickUp's, so `.env` holds references and not tokens. It is a few lines and touches nothing in the app.
- Document the 1Password shell plugins (`gh`, `aws`) next to `gh auth token`, which `local.sh` already calls.

## Recommendation

Start with **D**, which is cheap and removes plain tokens from `.env`. If the point is "my team's logins in pm", do **C**. Choose **A**
only if a Mac-only integration is acceptable (it keeps the repo's rule that the Mac's secrets never go through the server), and **B**
only if the cloud pm has to use 1Password-held tokens, since it is the only option that adds a production credential. A and B both
need the token-account forms changed in the web and Apple apps.

## Open questions

- Which tokens are meant to move: only the fallbacks and API tokens pm reads, or client logins too?
- Does the cloud pm need them, or is the local stack enough?
- Is a dedicated vault for pm acceptable (B), and would anyone besides the owner use it?
