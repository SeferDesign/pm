# Email on Needs Me

Your Gmail inbox can be a source of rows on **Needs Me** (SDC-246), next to your tasks, without forwarding anything to a pm
address. Turn on **Include email** on Needs Me (web, Mac, iPhone, iPad); it is yours alone and off until you choose it.

## What it shows

- Each **conversation** (a Gmail thread) in the inbox that matches the search, newest first, at most 25 in all, under an **Email** section:
  subject, sender, a snippet, the time and the Google account. Unread ones are bold. A conversation you spoke last in is left out
  (the next move is theirs).
- By default the search is the Primary tab (the inbox minus the Promotions, Social, Updates, Forums and Purchases tabs, which also works when your inbox has no tabs), so promotions and notifications do not bury your tasks.
  `PATCH /v1/preferences {"email_query": "is:unread"}` changes it; an empty value goes back to the default.
- Click a row to read the conversation (as plain text: nothing from an email is shown as HTML, so tracking pixels never load) and
  reply. The window and Decide's email card say who each message is **From**, who it went **To**, who was copied (**Cc**) and when it was **Sent**
  (its Date header; *received* is added when Gmail got it two minutes or more later), how many messages and who is in the conversation, and,
  under the reply box, who the reply (or **Reply all**) will go to. Earlier messages are folded to a line (their sender, time and the start of
  what they said); click one to open it. **Reply** goes in the same conversation; **Reply all** adds everyone else; **Archive after sending** (on by default) takes it out of the
  inbox, so it leaves Needs Me like a finished task. If they write back, it returns. **Archive** alone takes it out of the inbox (it
  stays in All Mail). **⌘↵** sends.
- **Snooze** (SDC-255) sets a conversation aside until tomorrow, next week or a day you pick. Gmail's own snooze is not in its API, so this one
  is pm's: the conversation stays in your Gmail inbox, and pm hides it from Needs Me until that day, when it comes back marked *Snooze ended*. It
  comes back sooner if someone writes in it, and archiving, deleting or answering it forgets the snooze. Snoozed email is listed, folded, under
  the filter row (*N snoozed emails*), each with the day it returns and a moon to change the day or **Wake now**. The day is the one on your
  calendar, as for a task's snooze, so it comes back when that day starts where you are.
- **Delete** moves the conversation to Gmail's Trash, where it can be restored for 30 days before Gmail empties it. pm never deletes mail for good (`gmail.modify` cannot).
- **Decide** has an email card with **Reply**, **Archive**, **Delete** and **Snooze**; Skip is the arrow as for any item.
- The Mac and iPhone launcher lists the newest few under *Email* (a tap opens Needs Me).

## Where it lives

No mail is saved in pm. A list is read from Gmail when Needs Me loads and kept in memory for a minute (so the sidebar's count does not ask
Gmail again), and archiving or replying is done at Gmail. The only things pm keeps are the two preferences, `include_email` and `email_query`,
and your snoozes: for each, the Google account, the conversation's id, the day it returns and when it was set (a setting of yours, `email_snoozes_user_<id>`,
forgotten a month after its day). Never a subject, sender or text.

## Setup

It uses the Google connection that planning uses, with one more scope, `gmail.modify` (read, archive and send, never delete for good).

1. In the Google Cloud project ([planning.md](planning.md#one-time-setup-google)), enable the **Gmail API** and add the scope to the consent screen.
2. **Accounts**: connect Google again for each account whose mail should show. An account connected before email says
   *Reconnect … (Accounts) to include its email* on Needs Me until then.
3. Turn on **Include email**.

`gmail.modify` is a *restricted* scope. Google asks for verification and a security assessment only of public apps; for your own use,
run the app as *Internal* (Google Workspace) or *External* and leave it unverified (a warning screen once; choose *Advanced → continue*). As with
Calendar, set the publishing status to **In production**: in *Testing* Google expires the sign-in after 7 days.

## API

`GET /v1/attention` carries the section (`key: "email"`, items of `kind: "email"`) and `email_notice`, a sentence on why some mail is not shown.
`GET /v1/email/:account/:thread` reads a conversation, `POST /v1/email/:account/:thread/archive` archives it and
`POST /v1/email/:account/:thread/trash` moves it to Trash and
`POST /v1/email/:account/:thread/reply {"body", "all", "archive"}` answers it and
`POST /v1/email/:account/:thread/snooze {"until": "2026-12-20"}` snoozes it (`null` wakes it now). A conversation read carries `reply` and `reply_all` (`{ to, cc }`: who each would go to),
each message `to`, `cc`, `sent_at` and `at`, and a row of the list `to`, `cc` and `sent_at` too. `GET /v1/attention` leaves a snoozed conversation out of the section and lists it as
`email_snoozed` (each with `snoozed_until`); one whose snooze has ended is in the section with `woke: true`. The `pm` CLI has none of this on purpose (it is not part of its core).
