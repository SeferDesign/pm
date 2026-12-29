# Notifications and the daily digest

pm tells you instead of waiting for you to open it. The **server** decides what is notable and records each thing once, so the
web app, the `pm` command and the Apple apps all show the same list; each person then chooses how they hear about it.

## What is notable

| Event type (`kind`) | When |
| --- | --- |
| `review_requested` | Someone asked you to review a pull request in a repository a project follows. pm asks GitHub's search for each connected account about every five minutes (a review request assigns nothing, so the sync does not see it). |
| `mention` | Someone @-mentioned you (or your team) on a repository or in a Linear team or project that pm follows. GitHub and Linear are read from their notification inboxes about every five minutes (unread mentions of the last two weeks; GitHub's is asked with `If-Modified-Since`, so nothing new costs nothing). ClickUp has no inbox: its `taskCommentPosted` webhook says a comment was written, and pm reads who it tags (so ClickUp mentions need its webhook, set up under Connections → Sources). Mentions are listed under **Mentioned you** on Needs Me until you dismiss them; a newer mention on the same thread comes back. Waiting tasks that someone else has commented on since you marked them waiting are listed there as **New replies** (not a notification). |
| `pr_update` | Your own pull request (you wrote it, or it is assigned to you): its checks pass or fail, a review approves it or asks for changes, or new review comments are opened. Seen as the sync reads it. |
| `overdue` | An open task is past the day it was due, or past the day you planned it for. A day counts as past from 6am the next morning, and pm tells you from 8am (your planning time zone; follow-ups and ended snoozes do not wait). A waiting task is never late; its follow-up day tells you instead ("Follow up: …", once, under this same switch), and a snooze that has ended says "Snooze ended: …" the same way. A task counts when you planned it, or when it comes from a project that reads only what is assigned to you. Once per task per date (planning it for another day, which then passes, tells you again). |
| `assigned` | A task is new to your list in a project that reads only what is assigned to you, or came back to it (reassigned to you), and someone else assigned it: the title says who when the source does. Off by default; the Today page lists these whatever you choose here. |
| `agent` | An agent pm started finished, or is waiting on you (from `pm agent`'s view of its T3 thread), or its launch failed to start. |
| `plan` | A plan pm made for you on a schedule is ready (once the AI has answered, when it is on), a plan you already had for that day or week was adjusted (what changed is listed), or one could not be made. See [planning ahead](planning.md#planning-ahead-automatically). On by default once a channel is chosen. |
| `retainer` | A client's retainer (hours a week, month or quarter, read from the time logged in Biz; see [retainers](accounts.md#retainers-and-the-time-logged-in-biz)) is **heading for an overrun** (over already, or ahead of pace and heading for more than 10% over, once a quarter of the period is gone) or **for under-use** (behind pace and heading for more than 20% short, once half of it is gone). Once per client, period and kind; pm reads Biz about every half hour. A client on track is never told about. On by default once a channel is chosen. |
| `source` | A source failed three syncs in a row (an expired token, say), or a connected account needs connecting again. Once per streak. |

A pull request merging is not a notification: the task is listed on Needs Me under **Merged, to wrap up** (see [workflows](workflows.md#wrap-up)).

The first time pm looks for a kind of notification, what is already there (the tasks that are already overdue, the review
requests already waiting) is kept without announcing it, and more than five new at once are recorded quietly with one
notification that sums them up. A project's first read is never "new".

Notifications are kept for 60 days. The tasks, sources and connected accounts they come from are shared by everyone who signs in
to a pm, so everyone sees the same events; only the choices below differ.

## Choosing how you hear

Each person picks, in **Settings → Notifications** (web and Mac/iPhone/iPad; *Skip for a project* is below *Tell me about*, and a project's own page has *Your notifications*, the same choice for that one project) or `PATCH /v1/notifications/settings`:

| Setting | |
| --- | --- |
| `channel` | `push`, `email`, `both` or `neither`. **`neither` until you choose**: nothing is sent, and turning a channel on does not send the past. |
| `events` | Which of the event types above are on. All but `assigned` are on once a channel is chosen. |
| `project_skips` | Event types to skip for one project, by project id (`{ "12": ["mention"] }`): that project's notifications of those types are not sent or listed for you, and everything else about it still is. Only the types that belong to a project can be skipped (`review_requested`, `mention`, `pr_update`, `overdue`, `assigned`, `agent`; `project_event_types` lists them). A `PATCH` names the projects it changes: each gets exactly the list given, and an empty list takes it off. The morning digest and the Needs Me lists are not notifications and are unchanged. |
| `digest`, `digest_time` | The morning digest, off by default, at `08:00` (in your planning time zone; sent up to six hours late if pm was down or it was quiet hours). |
| `quiet_hours`, `quiet_start`, `quiet_end` | `21:00` to `07:00` by default. Notifications wait until quiet hours end (and are dropped if they are then a day old). |

**Push** goes to every iPhone and iPad signed in as you (APNs). On a Mac, the **PM app** shows it as a macOS notification while it
is running: it asks `POST /v1/notifications/local/claim` every 30 seconds while a pm window can be seen and every 60 otherwise (twice that in Low Power Mode, and at once when `/pulse` says something changed), so a Mac needs no credential, only the app open
(it can sit in the menu bar) and its notification permission in System Settings. **Email** goes to your account's address through the same SMTP/SES setup as the password reset. Several
notifications that are due together arrive as one message; a digest and a test are always their own.

**Links.** A push, and a notification the Mac app shows, carry the pm path (`/tasks/12`) and open the task in the app; only something
with no page of its own in pm (a review request) opens its pull request on GitHub. An email links into the app too
(`seferpm://task/12`, which opens in Mail on a phone or Mac that has the app), with the same page on the web beside it for a
browser or a computer without the app: the digest links each task it lists, and a message about one thing links that thing.

The web app can also show browser notifications while it is open (Settings → Notifications → "Show them in this browser"); that
is the browser's own permission and is not one of the channels.

## The Needs Me badge

The Mac, iPhone and iPad apps badge their icon while Needs Me has something on it (**Settings → Notifications → App icon**):
**Off** or **Badged**, badged until you choose. It is kept on each device, not with your account, and is apart from the channels
above: it works with `neither`, ignores quiet hours and makes no sound. The web app and the `pm` command have no icon to badge, so no such setting.

- **Mac**: the Dock icon, while pm is running. **Show the number** (on by default) turns the number into a dot. Turning off
  badges for pm in System Settings → Notifications hides it too.
- **iPhone and iPad**: the Home Screen icon, always with the number (iOS has no badge without one). pm sets it while open, and
  the server pushes it while closed: a device registers for push with `badge: true` (asking for notification permission, even
  with no push channel chosen), and each look (once a minute, with mail read at most every five) sends a badge-only push when its count changes, and again every half
  hour in case the app set another one in between. This needs the [APNs key](#setting-up-push); without it the number only
  moves while pm is open.

## The daily digest

One message at your digest time, to the same channels, with:

- **Today**: the tasks you planned for today (or due today with no plan).
- **Overdue**: as above.
- **Pull requests waiting on you**: review requests, and your own pull requests with failing checks, changes requested or open comments.
- **Overnight**: what changed at the sources in the last 18 hours (new, started, finished, reopened, cleared).

A morning with nothing in it sends nothing.

## Setting up push

Email works wherever password-reset email does. Push to iPhone and iPad needs an **APNs authentication key** from your Apple
developer account (Certificates, Identifiers & Profiles → Keys → Apple Push Notifications service). Give the server four values
(`.env` locally, the cloud secrets in production, see [operations.md](operations.md#secrets)):

| Name | |
| --- | --- |
| `APNS_KEY` | The `.p8` file's text, on one line with `\n` for the line breaks. |
| `APNS_KEY_ID` | The key's id. |
| `APNS_TEAM_ID` | Your developer team id. |
| `APNS_TOPIC` | The app's bundle id. |

Each device says which APNs it belongs to when it registers (a development build uses Apple's sandbox, TestFlight and the App Store
production), so one server serves both. A token APNs says is no longer any good is forgotten. `GET /v1/notifications/settings`
says whether email and push are set up (`email_available`, `push_available`) and the last delivery problem (`delivery_error`);

The server looks for what is new every minute (`NOTIFY_INTERVAL_SECONDS`; `0` turns notifications off).

## API

All under `/v1`, for a signed-in person (a personal API key, an OAuth token or a session; the shared development token has no
person to hold choices).

| | |
| --- | --- |
| `GET /notifications?after=<id>&limit=` | The inbox (what you have switched on, newest first) with `unseen`, `seen_id` and `latest_id`. |
| `POST /notifications/seen` | Everything so far is seen. |
| `GET`, `PATCH /notifications/settings` | Your choices, with the lists a screen needs (`channels`, `event_types`, `project_event_types`, `email`, `timezone`, `devices`, `email_available`, `push_available`, `agent_online`, `delivery_error`). |
| `POST /notifications/test` | Send a test to your channels. |
| `POST /notifications/build` | `make send-iphone` says a build is ready: `{ url, version, build }`, where `url` is the `https://<mac>.<tailnet>.ts.net:<port>` it is served on (anything else is refused). A push goes straight to your iPhones and iPads (not held by quiet hours, not in the inbox or on the Mac, needs push chosen), and a tap opens iOS's install prompt for that build. See [apple.md](apple.md#setup). |
| `GET`, `POST /notifications/digest` | Preview the digest, or send it now. |
| `POST /notifications/devices`, `DELETE /notifications/devices/<token>` | Register or forget an iPhone or iPad: `{ token, environment: "sandbox" \| "production", label, badge }`; `badge: true` asks for the [Needs Me count](#the-needs-me-badge) on its icon. |
| `POST /notifications/local/claim` | For the Mac app: the push notifications due for this Mac, once each. |
