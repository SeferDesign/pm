# Email on Needs Me

Your Gmail inbox can be a source of rows on **Needs Me** (SDC-246), next to your tasks, without forwarding anything to a pm
address. Turn a Google account's **Email** on (Accounts → Google, or the **Email Included / Email Excluded** menu on Needs Me; web, Mac, iPhone,
iPad); it is yours alone and on until you switch it off.

## Which accounts

Every connected Google account has two switches **for you**: **Calendar** (planning reads its calendars) and **Email** (Needs Me lists its inbox).
Both are per person and per account, so you can read email from two accounts and plan around only one of them, and a colleague who signs in to
the same pm chooses differently. Both start on. Switching Calendar off ignores all of that account's calendars (what you chose per
calendar is kept for when you switch it back on), and it is not offered for booking planned events. The **Email** menu on Needs Me, beside **Select**,
lists your Google accounts with each one's email on or off, and reads **Email Included** when any is on.

## Where email links open

With **Email** on, each account also has **Open in**, yours alone, on the account's page (web and Apple apps). It decides what a task's
**Emails** and the link in a description made from an email open:

- **Gmail on the web** (the default): `https://mail.google.com/mail/?authuser=<account>#all/<conversation>`, which picks the right account when you
  are signed in to several.
- **Mail**: `message://<Message-ID>`, on a Mac, iPhone or iPad that has the account in Mail. The message has to be there already: one that was
  archived is found in All Mail, and one that is not downloaded yet is not.
- **Mimestream**: its own [private link](https://mimestream.com/help/user-guide/deep-links). Without Mimestream installed the link offers Gmail.

A link written into a description keeps the choice made when the task was created, so it opens only where that app is.

## What it shows

- Each **conversation** (a Gmail thread) in the inbox that matches the search, newest first, at most 25 in all, under an **Email** section:
  subject, sender, a snippet, the time and the Google account. Unread ones are bold. A conversation you spoke last in is left out
  (the next move is theirs).
- By default the search is the Primary tab (the inbox minus the Promotions, Social, Updates, Forums and Purchases tabs, which also works when your inbox has no tabs), so promotions and notifications do not bury your tasks,
  plus comments and mentions from Google Docs, Sheets and Slides, which Gmail files under Updates.
  `PATCH /v1/preferences {"email_query": "is:unread"}` changes it; an empty value goes back to the default.
- Click a row to read the conversation (as plain text: nothing from an email is shown as HTML, so tracking pixels never load) and
  reply. The window and Decide's email card say who each message is **From**, who it went **To**, who was copied (**Cc**) and when it was **Sent**
  (its Date header; *received* is added when Gmail got it two minutes or more later), how many messages and who is in the conversation, and,
  under the reply box, who the reply (or **Reply all**) will go to. Earlier messages are folded to a line (their sender, time and the start of
  what they said); click one to open it. **Reply** goes in the same conversation; **Reply all** adds everyone else; **Archive after sending** (on by default) takes it out of the
  inbox, so it leaves Needs Me like a finished task. If they write back, it returns. **Archive** alone takes it out of the inbox (it
  stays in All Mail). **⌘↵** sends.
- **Attachments** (SDC-336): a message lists its files by name under its text (a folded one shows a paperclip), and Decide's card lists the newest
  message's. pm does not fetch or keep them: a name opens the message where **Open in** says, to view or download there. A signature's small
  logo is left out.
- **Snooze** (SDC-255) sets a conversation aside for an hour, until this evening or tomorrow morning, or for a date and time you pick (the same choices as a task's snooze). Gmail's own snooze is not in its API, so this one
  is pm's: the conversation stays in your Gmail inbox, and pm hides it from Needs Me until then, when it comes back marked *Snooze ended*. It
  comes back sooner if someone writes in it, and archiving, deleting or answering it forgets the snooze. Snoozed email is listed, folded, under
  the filter row (*N snoozed emails*), each with when it returns and a moon to change it or **Wake now**. A time is a moment (`at`, with `until`
  its day where you are), so it needs no timezone on the server; a snooze made without one comes back when its day starts.
- **Delete** moves the conversation to Gmail's Trash, where it can be restored for 30 days before Gmail empties it. pm never deletes mail for good (`gmail.modify` cannot).
- **Decide** has an email card with the newest message (without the messages it quotes or its signature) and **Reply**, **Archive**, **Delete** and **Snooze**; Skip is the arrow as for any item.
- **Task** (SDC-255) in the window and on Decide's card makes a task from the email, or connects it to one that is there. **Create a task from this email…**
  opens the New task form with the subject as the title (a `Re:` or `Fwd:` is dropped), a compact description (From, To, Cc and Subject, a line each, then the latest message quoted, without the earlier messages it quotes or its signature, and
  a link to the conversation, and **the client picked for you** with the reason under the title (*Biz lists dana@example.com for Harbor & Pine Co.*), other likely clients one tap
  away. It looks, in this order, at: an address who is on the conversation has at a **Biz** client (its email, billing email and contacts), an address on an
  earlier conversation connected to a task of a client, the **domain** of a Biz client's addresses, the domain of earlier connected conversations, and a client's **name**
  in the sender's name or domain (`harborpine.example` and Harbor & Pine). Shared mail providers (gmail.com, outlook.com, …) never match by domain, and your own
  address is ignored. Once the task is made the email is connected to it. **Connect to an existing task…** searches your tasks and picks one. The conversation
  lists the tasks it is connected to (a chip opens the task, the cross disconnects it) and the task's page lists its **Emails**, each opening where **Open in** says.
- The window is wide and tall (on the web up to 76rem by 92% of the height; on the Mac 900 by 740), the messages take the room there is, and the reply box is wide and short under them.
- The Mac and iPhone launcher lists the newest few under *Email* (a tap opens Needs Me).

## Replies to what you are waiting on

A **waiting** task with a connected conversation (**Task** on the email) is answered when someone who was on that conversation writes there after
the wait began. It then reads *Reply from …*, moves to **New replies** on Needs Me (web, Mac, iPhone, iPad) with **Handled** and **Wait 3 days**, as for
a comment, and the task's **Emails** says who replied and when. It is still marked waiting, and nothing changes at its source, until you choose.

It errs toward missing a reply: a new address that was not on the conversation when you connected it does not count (connect again to add it), nor
do auto-replies, out-of-office notes, bounces, invitation answers, mailing lists or your own messages, and nothing counts once you have written after
them. A new email that starts a new conversation is not matched. It is worked out from the message headers when pm is read, from accounts you have
**Email** on, and shown only to you and to connections allowed **Email**. Nothing from the mail is saved or given to AI, and there is no push notification.

## Where it lives

No mail is saved in pm. A list is read from Gmail when Needs Me loads and kept in memory for a minute (so the sidebar's count does not ask
Gmail again; a phone's icon badge accepts a five-minute-old read, and a conversation that has not changed is not fetched again), and archiving or replying is done at Gmail. The only things pm keeps are your preferences (which Google accounts' email is on, `google_accounts`, including each one's `email_client`, with `include_email` true when any is, and `email_query`),
and your snoozes: for each, the Google account, the conversation's id, the day it returns and when it was set (a setting of yours, `email_snoozes_user_<id>`,
forgotten a month after its day), and the conversations you connect to a task (`task_emails`: the task, the Google account, the conversation's id, its subject, the latest Message-ID, the sender's name and address and the addresses
that were on it, which is what suggests a client next time; deleted with the task). Never the text of an email.

## Setup

It uses the Google connection that planning uses, with one more scope, `gmail.modify` (read, archive and send, never delete for good).

1. In the Google Cloud project ([planning.md](planning.md#one-time-setup-google)), enable the **Gmail API** and add the scope to the consent screen.
2. **Sources**: connect Google again for each account whose mail should show. An account connected before email says
   *Reconnect … (Accounts) to include its email* on Needs Me until then.
3. To leave an account's mail out, switch its **Email** off (Accounts → Google, or the menu on Needs Me).

`gmail.modify` is a *restricted* scope. Google asks for verification and a security assessment only of public apps; for your own use,
run the app as *Internal* (Google Workspace) or *External* and leave it unverified (a warning screen once; choose *Advanced → continue*). As with
Calendar, set the publishing status to **In production**: in *Testing* Google expires the sign-in after 7 days.

## API

`GET /v1/attention` carries the section (`key: "email"`, items of `kind: "email"`) and `email_notice`, a sentence on why some mail is not shown.
`GET /v1/email/:account/:thread` reads a conversation (`latest_text` is what its newest message says, without quoted messages or signature), `POST /v1/email/:account/:thread/archive` archives it and
`POST /v1/email/:account/:thread/trash` moves it to Trash and
`POST /v1/email/:account/:thread/reply {"body", "all", "archive"}` answers it and
`POST /v1/email/:account/:thread/snooze {"until": "2026-12-20", "at": "2026-12-20T18:00:00-06:00"}` snoozes it (`at` is optional; `null` wakes it now). A conversation read carries `reply` and `reply_all` (`{ to, cc }`: who each would go to),
each message `to`, `cc`, `sent_at` and `at`, and a row of the list `to`, `cc` and `sent_at` too. `GET /v1/attention` leaves a snoozed conversation out of the section and lists it as
`email_snoozed` (each with `snoozed_until`); one whose snooze has ended is in the section with `woke: true`. The `pm` CLI has none of this on purpose (it is not part of its core). A reply that was sent is answered as sent even if archiving then fails, with a `warning` saying so.

`GET /v1/email/:account/:thread/task` returns what a task made from the conversation starts with (`title`, `body`, and `client` `{ slug, name, color, reason, how }` with the other likely ones in `alternatives`),
`POST /v1/email/:account/:thread/tasks {"task_id"}` connects it to a task and `DELETE /v1/email/:account/:thread/tasks/:task` disconnects it. A conversation read carries `tasks` (`{ id, title, state, client }`),
and `GET /v1/tasks/:id` carries `emails`. The Biz clients are read through the Biz account and kept for ten minutes.
