# Accounts

pm reads GitHub, ClickUp and Linear with accounts you connect through OAuth, and Jira with a site, an email and an API token, as many of each as you like: say a personal and a
client's GitHub account, and two ClickUp workspaces' logins. GitHub can also be connected with a personal access token, and
Bitbucket with an API token, for organisations and workspaces you are a member of but do not control (see [GitHub personal access
tokens](#github-personal-access-tokens) and [Bitbucket](#bitbucket)).

Tasks made in pm itself (the `pm` source) need no account: they live in pm's own database.

## Which account reads a project

- A project **pinned** to an account (project settings) is
  read with that account only.
- Otherwise pm tries each connected account, oldest first, then the fallback token (`GITHUB_TOKEN` / `gh auth token`,
  `CLICKUP_API_TOKEN`), and uses the first one that can see the repository or the lists. An account that gets "not found" or
  "forbidden" is skipped; any other error is reported on the source's page.

The account that reads a project is also who "assigned to me" means: with the project set to pull only your issues
and tasks (the default), pm asks GitHub or ClickUp for those assigned to that account. For a fallback token, pm asks
once per sync whose token it is.

Pin a project when more than one account can see it and you care which one reads it, or to stop pm trying the others.

## Connect, reconnect, disable and delete

**Sources** lists the connected accounts under **Accounts**, with their status, and each opens its own page. **Add account** there picks a service and opens its form. It is the same in the web app and in the Mac, iPhone and iPad apps (which sign in at GitHub, ClickUp, Linear, Google or Biz in a sheet, and come back to the app). An account's page has four actions:

- **Status**: *Connected* (the last test of its token worked), *Needs reconnecting* (the provider refuses the token, or pm
  cannot read it, with the reason underneath), *Disabled*, or *Not checked yet*. Connecting an account tests it, and **Check**
  tests it again by asking the provider who the token belongs to, renewing the token first if it is about to expire. A sync that
  finds a token it cannot renew marks the account *Needs reconnecting* by itself. A provider that cannot be reached says
  nothing about the account, so a check then reports that and leaves the status as it was.
- **Reconnect**: sign in again (Jira, Bitbucket and a GitHub token account: give a new token; the site and email, or the account's name, are kept). The provider sends back the same person,
  so the account keeps its id and its pinned projects, gets the new token, and is switched on if it was off. Sign in as the same
  account: signing in as another person connects that one as a second account instead.
- **Disable / Enable**: a disabled account is kept but pm stops using it: no sync, pinned project, pull request check or
  calendar reads or writes with it, and the sources it was the only account for show as not connected. **Enable** tests it
  first. If it no longer works it stays off and takes you straight into reconnecting it.
- **Delete**: pm forgets the account and the encrypted token. Projects pinned to it go back to any connected
  account. Nothing is revoked at the provider; do that there (see [How tokens are kept](#how-tokens-are-kept)).

## One-time setup

GitHub and ClickUp only send sign-ins back to apps registered with them, so register one app per service. Both
callbacks go to the web app, which hands the code to the API.

1. **GitHub**: github.com → Settings → Developer settings → OAuth Apps → New OAuth App.
   - Homepage URL: `https://pm.localhost`
   - Authorization callback URL: `https://pm.localhost/connect/github/callback`
   - Generate a client secret. pm asks for the `repo`, `read:org` and `read:user` scopes, so private and organisation
     repositories work, and so does making a repository. An organisation with OAuth app
     restrictions has to approve the app (GitHub offers this on the sign-in page).
2. **ClickUp**: ClickUp → Settings → Integrations → ClickUp API → Create an App.
   - Redirect URL: `https://pm.localhost/connect/clickup/callback` (some ClickUp versions want just the domain,
     `pm.localhost`). On sign-in you choose which workspaces the account shares with pm.
3. **Linear**: Linear → Settings → API → OAuth applications → New.
   - Callback URL: `https://pm.localhost/connect/linear/callback`. pm asks for `read` and `write` (to start, finish and
     assign issues) and `admin`, which Linear requires to make the live-updates webhook through its API (it only applies
     to a workspace admin). Linear shows its consent
     screen every time, so you can see which workspace you're connecting; connect each workspace you work in.
4. Put the values in `.env`:

   ```
   GITHUB_CLIENT_ID=...
   GITHUB_CLIENT_SECRET=...
   CLICKUP_CLIENT_ID=...
   CLICKUP_CLIENT_SECRET=...
   LINEAR_CLIENT_ID=...
   LINEAR_CLIENT_SECRET=...
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   ```

5. **Google** (calendars for planning, and Gmail for [email on Needs Me](email.md); each account has **Calendar** and **Email** switches, per person): see [planning.md](planning.md#one-time-setup-google). Google accepts only
   `localhost` and real domains as callbacks, so its callback is `http://localhost:9102/connect/google/callback` (and
   your Tailscale address), never `pm.localhost`; the sign-in page picks the right one for the address you use.
6. `npm run restart`, then **Accounts → Add account**.

For the cloud pm, register the same apps again (or add a second callback) with the address
`https://pm.example.com/connect/<provider>/callback` and set their ids and secrets as cloud secrets; see
[operations.md](operations.md#first-time-setup).

To connect a second account: GitHub shows its account picker, where you can add another account. ClickUp signs in
whoever is signed in on clickup.com, so sign out there (or use a private window for the web app) before you press
Connect.

## Jira

Jira has no app to register. Under **Accounts → Add account → Jira**, give the
site, the email you sign in to Atlassian with and an API token (id.atlassian.com → Security → API tokens → Create API token). pm asks
Jira who the token belongs to, and keeps the three together, encrypted, like every other token. Use a token from an account that can see
the projects you want; to read as someone else, connect their token as another account. Pinning a project to an account works as it does
for the other sources.

## GitHub personal access tokens

Some organisations switch on OAuth app restrictions, and an owner has to approve pm's app before it can read their repositories. When
you are only a member (say a client's organisation) you cannot do that, and GitHub sign-in shows nothing of theirs. A personal access
token is not an OAuth app, so those restrictions do not apply to it: it can read what the token was given and you can already see.

Under **Accounts → Add account → GitHub → Or use a personal access token**, paste a token and, if you like, a name for it ("Acme Corp").
pm asks GitHub who the token belongs to, and keeps it, encrypted, like every other token. At github.com → Settings → Developer
settings → Personal access tokens there are two kinds:

- **Fine-grained** (tighter): pick the organisation as the **resource owner** (a fine-grained token covers one owner, so make one per
  organisation), its repositories, and **Read** access to Metadata, Issues, Pull requests, Commit statuses and Checks, plus **Write**
  access to Issues and Pull requests if you want to start, finish or close them from pm. It only works when the organisation has
  allowed fine-grained tokens. If the organisation is not offered as resource owner, or none of its repositories are listed under
  **Select repositories**, either the organisation has not allowed them (and you cannot change that) or you are an *outside
  collaborator* on its repositories, which fine-grained tokens cannot reach. Use a classic token then.
- **Tokens (classic)**: with the `repo` scope (and `read:org` for organisation membership). It sees every repository you can, outside
  collaborator ones included, so use it when a fine-grained token cannot be made. An organisation can also forbid classic tokens, or, with
  SAML single sign-on, need **Configure SSO → Authorize** beside the token on GitHub.

Some organisations make members' tokens wait for an owner's approval; a token that is waiting reads nothing until it is approved.

Each token is its own account (**Token** beside its id), even when the same person owns several, so connecting a second token never
replaces the first. It works everywhere an OAuth account does: a project can be pinned to it, and the repositories it can see are offered
when you choose a project's repositories. **Reconnect** gives that account a new token (it must belong to the same GitHub user); GitHub
tokens expire, so **Check** will say when one stops working. A token never renews itself.

A pull request's checks and review are read with the token too. A token that cannot read them still syncs its pull requests, and the
source's page under **Sources** names the project and what is missing.

## Bitbucket

**Accounts → Add account → Bitbucket**, with the email of your Atlassian account and an API token with scopes (id.atlassian.com → Security → API
tokens → **Create API token with scopes**, choose the Bitbucket app). Give it all four scopes, since pm reads a repository's pull
requests and its issues together:

| Scope | What pm uses it for |
| --- | --- |
| `read:user:bitbucket` | checking the account (`GET /user`) |
| `read:repository:bitbucket` | listing the repositories you can pick from, and reading a repository |
| `read:pullrequest:bitbucket` | a repository's open pull requests, their reviewers and build statuses |
| `read:issue:bitbucket` | a repository's open issues |

There is no `read:workspace:bitbucket` scope; the token sees every workspace you belong to, including ones you do not own, with no
admin rights needed. Bitbucket's app passwords are gone; only these tokens work. pm checks the token with Bitbucket, keeps both
the email and the token, encrypted, and the account can be checked, reconnected, disabled and deleted like the others. A token
that lacks a scope is not rejected when you connect it (it only needs `read:user`); the first sync of a repository says which scope is
missing ("the API token lacks the read:issue:bitbucket scope"), and **Reconnect** gives the account a new token.

`GET /v1/accounts/bitbucket/repos` lists the repositories the connected accounts can see (the project's picker). A project follows
them and can be pinned to one account. pm only ever reads Bitbucket.

## Biz (optional)

Connect Biz (your time-tracking and invoicing app) to bring its clients into pm, or tie the pm clients you have to
theirs. On **Accounts → Add account → Biz**. There is nothing to register: pm signs itself up with
Biz's own OAuth server the first time and asks only to read; you approve it on Biz's page.

**Which Biz:** the live one (named by `BIZ_LIVE_WEB_URL` and `BIZ_LIVE_API_URL` in `.env`; without them there is only the local one) unless you choose the local one (`biz.localhost`, which has to be running)
in the "Which Biz" menu on that page. Biz's client ids differ
between the two, so switching asks first and then disconnects your Biz account and unties the pm clients you had tied;
connect again afterwards. pm registers itself separately with each.

Then the **Clients** page lists Biz's clients. *Create client* makes a pm client with the same name; a pm client that
already has that name is offered to be tied instead. Tying records Biz's client id on the pm client, nothing else, and nothing is ever written to Biz. Biz's access
tokens last an hour and renew themselves.

### Retainers and the time logged in Biz

A client can have a **retainer**: `retainer_hours` it pays for each `retainer_period` (`monthly` by default; `weekly` and `quarterly` too). Set it
in the client's form (web and the Apple Edit sheet: **Retainer**), (`0` clears it), or with the MCP server's `update_client`. With the client **tied to a Biz client**, its page (and
`get_client_retainer`) reads Biz for the period so far and says how it stands:

- **Hours used** is the client's **unarchived** time in Biz dated in the current period: the entries not yet closed out on an invoice
  (billable or not; the billable part is shown too). pm asks Biz's `GET /v1/time-entries?client_id=&from=&to=&archived=false`, a page of one, and reads
  the totals Biz answers with; the read-only sign-in pm already has covers it, and nothing is ever written to Biz. The period is the calendar week
  (Monday to Sunday), month or quarter in your planning time zone.
- **Percent of the retainer** is hours used over retainer hours (it can pass 100%).
- The **bar** (web and Apple) is the share used, with a **Pace** line across it at how far through the period it is: a bar short of the line is behind, past it ahead. On a client's page it is drawn tall and the line is labelled (on the web under **⋯ → Projects**; the page itself leads with a slimmer bar); in the Clients list the retainer is a ring (the time used inside it, to the nearest half hour, red when over, amber when ahead) with the pace beside it; a client with no retainer shows its open count in the ring.
- **Pace** compares that with how far through the period it is, counted in working days (the Planning settings' working days, today included): within 10
  points of the retainer it is **on track**; further used than the period is gone, **ahead** (using the hours faster than the time passes);
  less, **behind**. The **projected** total is hours used scaled up to the whole period, and it says how far over or under the retainer that
  is. *Over the retainer* shows once the hours used pass the retainer.
- **Clients** (the list, on the web and in the Mac, iPhone and iPad apps) shows each client's retainer beside it, read from Biz together (`GET /v1/retainers`,
  MCP `list_retainers`): the hours used so far out of the total, a slim bar with the pace line across it, and a badge for *Behind pace*, *On track*,
  *Ahead of pace* or *Over the retainer*. The detail (where the period ends at this pace, the dates) is on the client's own page. The list draws first and
  the retainers fill in when Biz answers; a client Biz could not read says so, a client without a retainer shows nothing. The endpoint orders the clients
  **behind pace first** (furthest behind first), then the ones ahead of pace or over the retainer, then on track, then any Biz could not read. The
  launcher has a **Retainers** command (it opens Clients), and its empty state a line when a client is behind pace or heading for an overrun.
- A client **heading for an overrun** (over the retainer already, or ahead of pace and on course to finish more than 10% over, once a quarter of the
  period is gone) or **for under-use** (behind pace and on course to finish more than 20% short, once half of it is gone) shows a warning badge, and
  is told once per period as a `retainer` [notification](notifications.md#what-is-notable) (on by default once you choose a channel).
- The planners do not weigh retainer pace: a client's weekly rhythm is the only client setting they read. Retainers are for seeing, and warning.
- When pm cannot ask (no retainer set, the client is not tied to a Biz client, Biz is not connected, or Biz does not answer) the page says why in
  words instead of showing a number.

To point pm at some other Biz, set both `BIZ_WEB_URL` (where you approve pm) and `BIZ_INTERNAL_URL` (its API, as the pm
container reaches it) in `.env`; they win over the menu.

## Client abbreviations

Every client has an abbreviation of two or three letters or digits that no other client has. pm chooses it from the name, ignoring endings such as LLC and Inc (Blue River Bakery LLC is `BRB`); change it in the client's settings, or clear it to have pm choose again. It stays when the client is renamed. It stands in for the name in task and project rows, the plan's timeline, notes and search results, and search finds the client by it.

## From another device (Tailscale)

pm can be used over your tailnet, for example with `tailscale serve --https=8443 http://127.0.0.1:9102`. The web app's
dev server only runs its scripts for hostnames listed in `allowedDevOrigins` in `web/next.config.mjs` (`pm.localhost` and your
tailnet's `*.my-tailnet.ts.net` are there); a host that is not listed loads the page but every button is dead. Add
yours there and restart the web container (`docker restart pm-web`).

Signing in to **Biz** works from any address, because it sends you back to the address you are using. GitHub, ClickUp and
Linear send you back to the callback registered in their apps (`https://pm.localhost/...`), so connect those on the Mac.

## How tokens are kept

Tokens are encrypted (AES-256-GCM) in the database. The key, `TOKEN_ENCRYPTION_KEY`, is made on first `npm start` and
kept in the macOS Keychain as "pm token encryption key"; set it in `.env` to override. If the key changes, connected
accounts stop working until you connect them again (the source's page says so). Tokens never leave the API: the
accounts list shows only the login, name and picture.

ClickUp tokens do not expire. A personal access token (GitHub, Bitbucket, Jira) lasts as long as you set at the provider and is never
renewed by pm. GitHub's OAuth tokens can: an OAuth app (or GitHub App) with **Expire user authorization tokens** on
gives an access token for 8 hours and a refresh token for 6 months, and pm keeps both. Linear's last a day with a refresh
token for 30 days. For all of these, pm renews the access token (encrypted the same way) before it runs out, and again
straight away if the provider turns a token down early, so a sync, a write or a pull request check never stops halfway.
Every renewal starts a new refresh token, so as long as pm syncs now and then it never lapses; pm renews each account
one at a time, so two syncs at once cannot spend the same refresh token. If a renewal fails because the provider is
down, pm keeps using the token while it still works and tries again at the next sync; if the provider refuses the
refresh token, the source's page asks you to connect that account again. A GitHub account connected before pm kept refresh
tokens has none: connect it once more. A GitHub OAuth app with the expiry switched off gives a token that never
expires, which is the simplest setup. Instead of an account you can also set `LINEAR_API_KEY` (a personal API key),
tried after connected accounts like the other fallback tokens. Revoke one at the provider (GitHub: Settings → Applications;
ClickUp: Settings → Apps) or with Delete, which only makes pm forget it.
