# Email on Needs Me

Your Gmail inbox can be a source of rows on **Needs Me** (SDC-246), next to your tasks, without forwarding anything to a pm
address. Turn a Google account's **Email** on (Accounts → Google, or the **Email Included / Email Excluded** menu on Needs Me; web, Mac, iPhone,
iPad); it is yours alone and off until you choose it.

## Which accounts

Every connected Google account has two switches **for you**: **Calendar** (planning reads its calendars) and **Email** (Needs Me lists its inbox).
Both are per person and per account, so you can read email from two accounts and plan around only one of them, and a colleague who signs in to
the same pm chooses differently. Calendar starts on and Email off. Switching Calendar off ignores all of that account's calendars (what you chose per
calendar is kept for when you switch it back on), and it is not offered for booking planned events. The **Email** menu on Needs Me, beside **Select**,
lists your Google accounts with each one's email on or off, and reads **Email Included** when any is on.

## What it shows

- Each **conversation** (a Gmail thread) in the inbox that matches the search, newest first, at most 25 in all, under an **Email** section:
  subject, sender, a snippet, the time and the Google account. Unread ones are bold. A conversation you spoke last in is left out
  (the next move is theirs).
- By default the search is the Primary tab (the inbox minus the Promotions, Social, Updates, Forums and Purchases tabs, which also works when your inbox has no tabs), so promotions and notifications do not bury your tasks.
  `PATCH /v1/preferences {"email_query": "is:unread"}` changes it; an empty value goes back to the default.
- Click a row to read the conversation (as plain text: nothing from an email is shown as HTML, so tracking pixels never load) and
  reply. **Reply** goes in the same conversation; **Reply all** adds everyone else; **Archive after sending** (on by default) takes it out of the
  inbox, so it leaves Needs Me like a finished task. If they write back, it returns. **Archive** alone takes it out of the inbox (it
  stays in All Mail). **⌘↵** sends.
- **Delete** moves the conversation to Gmail's Trash, where it can be restored for 30 days before Gmail empties it. pm never deletes mail for good (`gmail.modify` cannot).
- **Decide** has an email card with **Reply**, **Archive** and **Delete**; Skip is the arrow as for any item.
- The Mac and iPhone launcher lists the newest few under *Email* (a tap opens Needs Me).

## Where it lives

Nothing is saved in pm. A list is read from Gmail when Needs Me loads and kept in memory for a minute (so the sidebar's count does not ask
Gmail again), and archiving or replying is done at Gmail. The only things pm keeps are your preferences: which Google accounts' email is on (`google_accounts`, with `include_email` true when any is) and `email_query`.

## Setup

It uses the Google connection that planning uses, with one more scope, `gmail.modify` (read, archive and send, never delete for good).

1. In the Google Cloud project ([planning.md](planning.md#one-time-setup-google)), enable the **Gmail API** and add the scope to the consent screen.
2. **Accounts**: connect Google again for each account whose mail should show. An account connected before email says
   *Reconnect … (Accounts) to include its email* on Needs Me until then.
3. Switch **Email** on for that account (Accounts → Google, or the menu on Needs Me).

`gmail.modify` is a *restricted* scope. Google asks for verification and a security assessment only of public apps; for your own use,
run the app as *Internal* (Google Workspace) or *External* and leave it unverified (a warning screen once; choose *Advanced → continue*). As with
Calendar, set the publishing status to **In production**: in *Testing* Google expires the sign-in after 7 days.

## API

`GET /v1/attention` carries the section (`key: "email"`, items of `kind: "email"`) and `email_notice`, a sentence on why some mail is not shown.
`GET /v1/email/:account/:thread` reads a conversation, `POST /v1/email/:account/:thread/archive` archives it and
`POST /v1/email/:account/:thread/trash` moves it to Trash and
`POST /v1/email/:account/:thread/reply {"body", "all", "archive"}` answers it. The `pm` CLI has none of this on purpose (it is not part of its core).
