# Operations (the cloud pm)

pm runs on AWS the same way Biz does: one small EC2 host (Caddy for TLS, blue/green API and web containers, MySQL on its own
encrypted volume) built by the CDK app in `cdk/`, deployed from GitHub Actions. The app is at `APP_DOMAIN_NAME` (such as `pm.example.com`) and the
API at `API_DOMAIN_NAME` (`api.pm.example.com`). Release numbers, alarms, backups and restores work as in Biz's
[operations guide](../../biz/docs/operations.md); what differs is below.

Not set up yet (on purpose): automatic updates for the `pm` command and the Mac app, and signed, notarized Mac builds.
Install those by hand for now (`npm run cli:install`, `npm run mac:install`).

## First-time setup

These need your AWS and GitHub accounts, so they are yours to do once. Everything else is in the repository.

1. **Repository and settings.** Push `main` to your GitHub repository and turn on branch protection requiring the `check`
   status of the CI workflow, as for Biz. Nothing about you is in the code, so set it in two places:

   - **`.env`** (used by `npm run cloud`): `APP_DOMAIN_NAME`, `API_DOMAIN_NAME`, `HOSTED_ZONE_NAME`, `HOSTED_ZONE_ID`,
     `ACME_EMAIL`, optionally `ALERT_EMAIL`, and `GITHUB_REPOSITORY` (`owner/name`). See `.env.sample`. A repository made
     recently signs in to AWS by id rather than by name; if `gh api repos/<owner>/<repo>/actions/oidc/customization/sub` says
     `"use_immutable_subject": true`, also set `OIDC_SUBJECT_PREFIX` to its `sub_claim_prefix`, or the deploy role refuses the
     workflow with "Not authorized to perform sts:AssumeRoleWithWebIdentity".
   - **GitHub repository variables** (Settings → Secrets and variables → Actions → Variables), for the Deploy and
     Verify backup workflows: the same names (including `OIDC_SUBJECT_PREFIX`, if you set it), plus `AWS_ACCOUNT_ID`. They are variables, not secrets: none is sensitive.
2. **AWS.** pm shares Biz's AWS account and CDK bootstrap, and the existing GitHub OIDC provider. From this folder, with your
   AWS credentials (`npm run cloud` uses the 1Password AWS plugin the same way Biz does):

   ```bash
   npm ci --prefix cdk
   npm run cloud -- diff          # shows what will be created
   npm run cloud -- deploy        # builds the images, creates the stack, deploys. About 15 minutes the first time.
   ```

   The stack makes the host, the data volume, the backup bucket, alarms, the SES SMTP user, the DNS records for
   your two domains (in the same hosted zone as Biz), and the roles GitHub uses
   (`pm-prod-github-deploy`, `pm-prod-github-backup-verify`).
3. **Alert email.** AWS sends a confirmation link to `ACME_EMAIL` (or `ALERT_EMAIL`); alarms are not delivered
   until you click it.
4. **Make your user:** `npm run cloud -- user:create` (asks for a password).
5. **Sources.** Each OAuth app needs its callback registered at the provider with the cloud address
   (`https://pm.example.com/connect/<provider>/callback`), then its id and secret set as secrets:

   ```bash
   npm run cloud -- secret:set GITHUB_CLIENT_ID      # then GITHUB_CLIENT_SECRET, CLICKUP_CLIENT_ID, ... (see below)
   npm run cloud -- redeploy
   ```

   Then **Accounts → Connect** on pm.example.com. Google's callback is `https://pm.example.com/connect/google/callback`
   (see [planning.md](planning.md)).
6. **Sign the CLI in.** `pm login --url https://api.pm.example.com`, then `pm agent install`: the agent syncs the notes you write in pm
   (they live in the database and are kept in `~/.pm/notes` on your Mac) and runs what pm starts there.

## Keeping the `pm` command and the apps in step

The `pm` command and the Apple app are installed by hand (see above), so they can be older than the server. Two numbers say how far
(`api/src/client-level.js`, with the answers in `contracts/client-level.json`):

- **`api_level`** goes up when a change would make a client that has not been updated work less well. A client below it keeps working and is told an update is
  available: `pm` prints a line on stderr (at a terminal only), and the Mac and iPhone app show a banner and say so under Settings → About.
- **`min_client_level`** goes up when an old client would do harm. The API then answers it with `426` and says how to update; `pm` and the app show that message.
  Raise it rarely, and only after `api_level` has been out for a while.

Every client sends its own level (`X-PM-Client-Level`); the API says its two on every `/v1` answer (`X-PM-API-Level`, `X-PM-Min-Client-Level`), on `/v1/health` and
on `/v1/pulse`. A request with no level (the web app, which is deployed with the API, the MCP server, a script) is never turned away. When you bump `api_level`, change
the level in `contracts/client-level.json`, `cli/src/api.rs` (`CLIENT_LEVEL`) and `apple/PM/Core/ClientLevel.swift` (`UpdateStatus.clientLevel`) in the same pull request;
a test in the API, the CLI and the Apple app fails until all three agree.

After step 2, every push to `main` that passes CI deploys automatically (`.github/workflows/deploy.yml`) and is released as
`YYYY.MM.NNN`. A push that changes only `docs/` or Markdown files skips both. A push that changes only the Apple app (`apple/`)
or the CLI (`cli/`) skips the deploy, since the images never contain them, but is still released, so "latest release" moves
with every client; run the workflow by hand if you want a deploy anyway.

How the pipeline stays fast:

- **Jobs run side by side.** `lint`, `test` (four shards of the API's tests; the first also runs every other suite) and `e2e`
  run for every change without waiting to be told whether they are needed. The Rust jobs, `cli` (tests) and `clippy`, run only
  for `cli/` and `contracts/`: the `changes` job (`.github/workflows/changes.yml`, which reads the pull request's file list from
  the GitHub API, with no checkout) decides. `check` is still the one status to require: it passes when every job passed or was
  skipped. There is no macOS job: the Apple app's tests run by hand (`npm run test:apple`), since a macOS runner queued and hung.
  The deploy asks `changes` whether there is anything the cloud runs.
- **Caches are filled on `main`.** A cache saved by a pull request can only be read by that pull request, so a new pull request
  would start cold every time; one saved on `main` is read by all of them. CI therefore also runs on every push to `main` (apart
  from the deploy, which does not wait for it), where the jobs *save* `node_modules` and ESLint's, Cargo's and Next.js's
  caches, and pull requests only *restore* them (and save nothing, which also keeps them from filling the repository's 10 GB and
  pushing `main`'s caches out). If a pull request is slow, check that the latest CI run on `main` passed.
- **The API tests' MySQL** is the runner image's own, moved to memory and started without the safety the tests do not need
  (no binary log, no flush to disk at each commit). The job fails if its release is not `MYSQL_VERSION` in `build.env`. A test
  file that needs several databases takes them from `api/test-support/database.js`, which runs the migrations once and empties
  the tables between tests.
- **The image build context** is only what the Dockerfile copies (`.dockerignore` lists it), so a change to anything else
  does not change the image hash and cannot trigger a redeploy. A new `COPY` in the Dockerfile needs a matching line there.
- **Layers and caches:** the Docker layers (`type=gha` cache, one scope per image; the runner's own Docker exports it, so no
  separate buildx builder is started), `node_modules` (whole, keyed on the lockfile), ESLint's cache (by file content, since a fresh checkout gives every file a new modified time) and CDK's lookup answers (`cdk.context.json`) are
  restored between runs.
- **The deploy** builds the api and web images at once, audits dependencies in the same job instead of waiting for another
  runner, skips the CDK app's type-check (CI has already done it) and updates the stack without a change set.

## Secrets

Secrets live in one SecureString parameter, `/pm-prod/secrets`. The host generates what it can the first time
(`OTP_SECRET_ENCRYPTION_KEY`, `TOKEN_ENCRYPTION_KEY`, MySQL passwords, the SES SMTP login, the API's key for the CDN bucket) and never
rotates them. You set the rest with `npm run cloud -- secret:set <KEY>` (it asks for the value), or `npm run cloud -- secret:copy <KEY>...` to copy values you already keep in `.env`, and apply them with `npm run cloud -- redeploy`:

| Key | What |
| --- | --- |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | The GitHub OAuth app (Sources → Add account). |
| `CLICKUP_CLIENT_ID`, `CLICKUP_CLIENT_SECRET` | The ClickUp app. |
| `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET` | The Linear OAuth app. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | The Google Cloud OAuth client (calendar planning). |
| `GITHUB_TOKEN`, `CLICKUP_API_TOKEN`, `CLICKUP_TEAM_ID`, `LINEAR_API_KEY` | Optional personal tokens, tried after connected accounts. |
| `SMTP_FROM`, `SYNC_INTERVAL_MINUTES`, `SYNC_FALLBACK_MINUTES` | Optional: the sender of reset emails (default `noreply@` your hosted zone), how often sources refresh (default 10), and how often a source that sends webhooks is refreshed as a backup (default 60). `SYNC_VIEWING_MINUTES` (default 2; 0 keeps the usual interval) is how often the sources without webhooks are refreshed while an app is open on someone's screen. A sync reads the sources at the same time, and within a source several projects (and a repository's lists) at once, so it takes about as long as the slowest source rather than the sum of them. `SYNC_TIMING=1` logs a line per source per sync (tasks read, requests made and how many of them answered "not modified", seconds). GitHub's issue and pull request lists are asked for with their ETags (kept in memory, each for up to half an hour), so a repository that has not changed costs a 304, which GitHub does not count against the rate limit. An issue's parent and a pull request's checks (GraphQL) are asked about only when the issue or pull request changed at GitHub since the last sync, or its checks were still pending, or the answer is older than an hour (parents) or half an hour (checks); a sync that finds nothing new makes only the 304 requests. A sync reads each project's tasks with one query and writes only the tasks that changed. `API_RATE_LIMIT` (default 1200) is how many requests a minute the API allows each signed-in user or credential before it answers 429 "Too many requests". |
| `APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_TOPIC` | Optional: push notifications to iPhone and iPad ([notifications](notifications.md)). An APNs authentication key from your Apple developer account (the `.p8` file, with Apple Push Notifications service on), its key id, your team id and the app's bundle id. `secret:set` takes one line, so give `APNS_KEY` with `\n` for the line breaks (or copy it from `.env` with `secret:copy`). Without them email and the Mac still work; a push is reported as not set up. |
| `BIZ_LIVE_WEB_URL`, `BIZ_LIVE_API_URL` | Optional: your Biz, for the Biz account under Sources. |
| `DISPATCH_WEB_URL` | Optional: Dispatch's web address, for **Open in Dispatch** on a pull request's checks. |
| `BRAND_NAME`, `BRAND_LOGO` | Optional: a name and a logo path under `web/public` for the title and sidebar. |

`TOKEN_ENCRYPTION_KEY` encrypts the connected accounts' tokens in the database. Losing it means reconnecting them, so it is
kept in the same parameter as the other secrets and backed up with the AWS account like them.

## The CDN, and pictures pasted into notes

The CDN is a private S3 bucket (`CdnBucketName`) that only a CloudFront distribution reads, for what pm serves to the public by address. Today that is the pictures pasted into notes and descriptions: the web or Apple app
shrinks one, the API keeps it in the bucket under `images/`, and writes it into the Markdown as `<CDN_DOMAIN_NAME>/images/<32 hex>.<ext>`. Up to 5 MB each; PNG, JPEG, WebP or GIF, found by their bytes, never SVG. The address
is the only secret (a 128-bit token), as with other trackers' attachments, so the picture shows in the web app, the apps and the Mac copy of a note without signing in. CloudFront caches them for good.

- **Name it first.** Set `CDN_DOMAIN_NAME` (such as `cdn.pm.example.com`, in `.env` and as a GitHub variable) before you paste pictures you want to keep: every note carries the address it was written with. The stack
  then makes the certificate (it needs `HOSTED_ZONE_ID`, and the stack in us-east-1, where CloudFront takes certificates) and the DNS records. Without it, the CDN is the distribution's own
  `d1234.cloudfront.net` address (`CdnUrl` in the stack's outputs).
- **Access.** The API writes with its own IAM user (`CdnUser`: it can add objects under `images/` and nothing else); the host makes its key on the first deploy and keeps it in the secrets parameter like the SES one,
  because the API runs in a container that cannot use the host's role.
- **Keeping them.** The bucket is retained with the stack and nothing expires or deletes its objects: a picture removed from a note stays. Pictures are not in the nightly database backup; S3 holds them durably, and
  turning on versioning or replication is a deliberate choice if you want more.
- **Local stack and tests** have no CDN, so there pictures go in the `images` table and are served by `GET /v1/images/<file>` (the one open `GET` under `/v1`).

## Backups, alarms and the data volume

All as for Biz: a nightly gzipped `mysqldump` to the backup bucket (08:00 UTC, kept 30 days), daily EBS snapshots of the data
volume (09:30 UTC, kept seven), alarms for the host, the disks and a stale backup (nothing checks the addresses from outside AWS), and a weekly
**Verify backup** workflow that restores the newest dump into a throwaway MySQL and checks that the key tables exist and
`users`, `clients` and `tasks` hold rows, and that the app's schema migrations run on the restored data. Commands:

```bash
npm run cloud -- db:backup            # back up now
npm run cloud -- db:backups           # list them
npm run cloud -- db:restore [key]     # replace the database (asks you to type "restore")
npm run cloud -- logs [api|web|mysql|caddy]
npm run cloud -- exec api sh
npm run cloud -- db:tunnel            # forward localhost:13306 to MySQL
```

A restore refuses a dump that is cut short, stops the API, saves the current database to `/opt/pm/before-restore-<time>.sql.gz` on the host (delete it once you're sure), then replaces the database. If loading fails the API stays stopped.

## Staying up

**Memory on the host.** The host is a `t4g.small` (2 GiB), shared with other apps (below). A rollout starts the new container beside the old one, and
`cdk/host/deploy.sh` refuses to start one unless available memory plus free swap is at least 768 MB (two container caps), leaving the running
containers as they are. The stack's user data makes a 1 GiB swapfile and is never changed (that would replace the host), so the deploy script adds a
second 1 GiB `/swapfile2` once, when the root volume (8 GiB) has 2.5 GiB free. When "Not enough available memory and swap" still appears, look at `free -m`
and `ps aux --sort=-rss` on the host (`npm run cloud -- sh`) before changing the guard; the next size up is `t4g.medium` (set `INSTANCE_TYPE`, back up first).

The API is built to survive a bad moment rather than drop work (`api/src/server-lifecycle.js`):

- **Stopping.** On `SIGTERM` or `SIGINT` (a deploy, `docker stop`, `npm run restart`) it stops taking new connections, lets requests
  being served finish (up to 10 s), stops the sync worker, closes the database pool and exits. The log says `pm api stopping (SIGTERM)`.
- **Stray errors.** After startup an unhandled promise rejection is logged and the API keeps serving, so one failed background job
  does not take every request down. An uncaught exception is logged and followed by the same clean stop (Docker's restart policy
  starts a fresh process). Every 500 logs the method and path.
- **Behind Caddy.** Node keeps connections open for 65 s (Caddy reuses them for longer than Node's 5 s default, which showed up as
  sporadic 502s), and the database pool gives up on a connection after 10 s and sends keep-alives.
- **Database down.** A request that fails because MySQL cannot be reached answers **503** with `Retry-After: 5` (not a 500), which the
  apps and `pm agent` treat as try-again. `GET /v1/health` stays 200 but adds `"database": "ok"` or `"unreachable"`, so a monitor can
  tell, without a blip holding up a deploy.
- **Saves that were already applied.** Saving a note against an old `base_version` with exactly the text it already has is a 200,
  not a 409: when the answer to a save is lost and the app sends it again, the note does not conflict with itself.

## Sharing the host

Another app (Dispatch) runs its containers on this host. pm's stack and `cdk/host/deploy.sh` give it:

- SSM parameters `/pm-prod/host/{instance-id,role-name,role-arn,public-ip}`, which its stack reads. It adds its own permissions to the host's role, so either app's containers may be able to use them. Redeploy it after anything that replaces the host.
- A Docker network, `edge`, that `pm-caddy` is on, and `/opt/shared/caddy/*.caddy`, which the Caddyfile imports. Its web and API containers join `edge` (its database does not). Ports `:8080` to `:8083` inside the network are pm's.
- The data volume (`/opt/pm/data`), where it keeps its database in its own directory, so pm's snapshots and disk alarm cover it.
- One lock, `/var/lock/host-deploy.lock`, held by each deploy script.

The stack makes an 8 GiB root volume, too small for both apps' images. It was grown to 16 GiB by hand (changing it in CDK would replace the host), so a replaced host needs the same: modify the volume in EC2, then on the host `sudo growpart /dev/nvme0n1 1 && sudo xfs_growfs /`.

## Releases

Every deploy of `main`, and every push to `main` that changes only the Apple app or the CLI (released without a deploy), is a release numbered `YYYY.MM.NNN` (`scripts/next-version.mjs`), shown on `GET /v1/health`,
`GET /healthz` and in the web app's account menu. A manual run of the Deploy workflow from another branch deploys as
`dev-<commit>` and tags nothing. Unlike Biz there are no prebuilt `pm` or Mac app downloads yet.

**Saying when a client is behind.** The API reads the newest release from GitHub (`api/src/release.js`, from the repository in `GITHUB_REPOSITORY`: the
deploy passes the one it runs in, and a local `.env` can set it) at most once every five minutes, and only while an app is open on someone's screen (a pulse with `viewing=1`; a Mac that is asleep, or an app that is closed or in the background, asks for nothing, and `pm status` only reads what is known), and puts it on `GET /v1/pulse` as `latest_release`
(`version`, `url`, `published_at`; `null` where the repository is not known). A client compares it with its own number: `pm status` adds *out of date* with the
release's address, and the Mac and iPhone app show *Update available: 2026.12.092* at the bottom of the sidebar (More on the iPhone), under Settings → About and
in the launcher, each opening the release. A development build (`dev`, `dev-<commit>`) is not a release, so it is never called out of date: the Mac and iPhone app say *Dev build 1a2b3c4* in that place instead (a release says *Release 2026.12.092*), and a tap on it asks whether to install the newest release, which runs the same update as *Update available* below (SDC-245). The web app's account menu says which kind it is serving; its *Release 2026.12.092* line is a button that does the same check below, and reloads the page when a newer release is out (a deploy has replaced what the tab loaded). Clicking the build's own number in the Mac and iPhone app (or *Check for updates* under Settings → About, or the launcher's *Check for Updates*) asks `POST /v1/release/check`, which reads GitHub now whatever the age of the last read (a read under ten seconds old is reused, to spare GitHub's unauthenticated allowance), waits for it, and answers `{ latest_release, ok }` (`ok` false when GitHub could not be read) (SDC-260). This is separate from the
levels above, which say whether a client still *works* with the server.

**Update from the repository** (SDC-239). The apps' line and toasts are [SeferDesign/app-utils](https://github.com/SeferDesign/app-utils)'s.

- **Mac:** `sdc-update`, installed once on that Mac (`make install TEAM=<id>` in app-utils), runs `git checkout main && git pull --ff-only && make -C apple update-mac` in the checkout that `make install-mac` registered (a worktree and the test build are not registered). `update-mac` installs the app, then the `pm` command, then restarts `pm agent` into it. The server and pm agent are not involved, and the check for a newer release reads the checkout's own remote.
- **iPhone and iPad:** set where pm's repository is on your Mac (the `pm_repo` setting: **Settings → Mac helper** on the web, Settings → Apps and Agents → **pm repository** in the Apple apps, `PATCH /v1/settings`). The app asks the API (`POST /v1/updates` with `target` `iphone`, then `GET /v1/launches/:id`) and `pm agent` on that Mac runs `git checkout main && git pull --ff-only && make -C apple install-iphone` (it installs on every `DEVICE_ID` in `apple/.env`), then `cargo install --path cli --locked --force`, and restarts into the new binary. It reports its step with `POST /v1/launches/:id/progress` (`steps`, `fraction`). One update runs at a time (a second answers 409). With no repository set, the release is opened. `target` `mac` is still accepted, for Mac apps built before `sdc-update`.

Either way the update refuses uncommitted changes to tracked files, and asks before leaving another branch for main. An install sent over Tailscale (`make send-iphone`) shows no bar. The web app has no *Update available* line (it is deployed with the server).
