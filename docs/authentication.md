# Authentication

pm has users, like Biz. It is built for one person (whoever `SEED_USER_EMAIL` names), but nothing in it assumes that: sign-in, sessions,
API keys and app sign-in all belong to a user. The accounts pm reads from GitHub, ClickUp, Linear and Google
([accounts.md](accounts.md)) are separate: those are services pm connects to, not people who sign in to pm.

The **owner** is the first user made, the one `SEED_USER_EMAIL` named. Only the owner can use email, connect or change accounts,
change the shared settings, and start agents (or report as one, so another person's `pm agent` does no work). Anyone else gets a
`403` with the code `owner_only`, whatever their credential's scopes. Tasks, clients, projects, notes, planning and personal
preferences work for everyone.

## Signing in

The web app requires sign-in with an email and password, a two-factor code if you turned that on, or a passkey. The web
session is an HttpOnly cookie (`pm_session`) that expires 30 days after sign-in. Each sign-in is a database-backed device
session; only a SHA-256 digest of its opaque token is stored. Signing out revokes it, and **Account settings** lists and
ends other sessions. Changing the password ends the other sessions; resetting it ends all of them.

The browser only talks to the web server (`/api/...`), which forwards your session to the API and refuses requests that did
not come from the same site. The API checks the session on every request.

**Locally** the stack makes the user for you: the one in `SEED_USER_EMAIL` (and `SEED_USER_FIRST_NAME` / `SEED_USER_LAST_NAME`)
in `.env`, with the password `example123` unless you set `SEED_USER_PASSWORD` (sign in at http://localhost:9102). In **production** there is no default password: make the user once with
`npm run cloud -- user:create` ([operations.md](operations.md)).

## Passwords

"Forgot your password?" on the sign-in page sends a six-hour, single-use reset link by email (through Amazon SES in
production, and to Mailpit at http://127.0.0.1:18126 locally). Change it any time under **Account settings → Password**.

## Two-factor authentication and passkeys

**Account settings → Security** sets up an authenticator app (needs `OTP_SECRET_ENCRYPTION_KEY`, which the deploy makes for
you) and registers passkeys (passkey sign-in works on `localhost` and on https addresses).

## Other ways in

Besides a browser session, the API accepts:

| Credential | Used by | Notes |
| --- | --- | --- |
| **OAuth access token** (`pmo_...`) | `pm login`, the Mac app | Browser sign-in (authorization code with PKCE) or a device code for a terminal with no browser. Access tokens last an hour and renew themselves (the refresh token lasts 30 days from its last use, and each refresh replaces it; if a phone loses the answer to a refresh, the next one with the old token is given a new pair instead of ending the sign-in, while an older spent token shown again still ends it); each computer is listed under **Account settings → API keys → Connected apps** where you can disconnect it. |
| **Personal API key** | scripts, `pm login --password` | Made under **Account settings → API keys**, with the access you choose. One made without naming a scope (`pm login --password`) has all of it. |
| `API_ACCESS_TOKEN` | the local stack's tooling and tests | One shared secret from `.env` (`local-development-api-token` locally). Production does not have one: it is neither made nor passed to the API. |

Changing or resetting your password signs out every browser session and disconnects every connected app (`pm login` and the Apple apps sign in again); personal API keys are not affected.

Scopes are `read` (GET requests), `write` (everything else), `email` and `run`; a request the credential does not cover gets a `403`
with `"code": "insufficient_scope"`. `email` covers `/v1/email` and the email on Needs Me (changing anything there also needs
`write`). `run`, with `write`, covers what makes your Mac run something or decides where: launches, app updates, folder and file
picks, project folders, pm's own repository, the design tools, scheduled agents, an `/ai` comment (refused without `run`), a client's
or project's agent settings (instructions, merging, pull requests, base branch, agent app, provider and model), and what the Mac
helper (`pm agent`) does: claiming launches and reporting on them and on threads. The consent page ticks
`email` and `run` in advance only for pm's own apps (by the name they register with); anyone can register any name, so read what
you allow. Credentials with `write` from before these scopes were given both; read-only ones have neither. Keys and OAuth tokens cannot use the account routes under `/v1/auth`, which
need a browser session.

Remote MCP clients (claude.ai connectors and others) sign in the same way, and are given only what you tick: see [mcp-server.md](mcp-server.md).

### Signing in the apps

```bash
pm login --url https://api.pm.example.com     # opens your browser; --device for a terminal with none
pm login --password                               # email and password (PM_EMAIL / PM_PASSWORD), keeps an API key
pm logout
```

The Mac app signs in from **Settings → Account** (or the sign-in page it shows when the server says you are signed out).
Both register themselves as clients, you approve them on the web app's consent page, and they hold short-lived tokens in
`~/.pm/config.json` (readable only by you) or the macOS Keychain.

## Hostnames and CORS

The API is `api.pm.example.com` in production and `http://localhost:9101` locally; the web app is `pm.example.com`
and `http://localhost:9102`. The API only accepts browser requests from the addresses in `CORS_ALLOWED_ORIGINS`, and
refuses a cookie-authenticated change that does not come from one of them.

## Limits on guessing

- **Per address:** sign-in, the other `/v1/auth` writes, password reset (5 per 15 minutes) and OAuth app registration each have their own limit per
  address, and the API as a whole has one per signed-in user or credential (1200 a minute, `API_RATE_LIMIT`). The web app passes the visitor's address on to the API (`X-Forwarded-For`, from
  Caddy), so the limits count each visitor and not the web server as a whole; the API trusts that header only from its one proxy (`TRUST_PROXY=1`).
- **Per account:** after 10 failed password sign-ins for one email in 15 minutes, that account is refused (429, with `Retry-After`) from every address
  until the 15 minutes have passed, and a good sign-in starts the count again. Passkeys, API keys and signed-in sessions are not affected. The count is
  kept in the API's memory, so it starts again when the API restarts and each server counts for itself.
- **Headers:** the API sends Helmet's defaults (HSTS in the cloud). The web app sends `X-Content-Type-Options`, `X-Frame-Options: DENY` with
  `frame-ancestors 'none'`, `Referrer-Policy` and `Permissions-Policy` on every page, and HSTS in the cloud build. It has no script policy: Next.js
  puts inline scripts in every page.
