# Sources

pm reads tasks from five sources (GitHub, ClickUp, Linear, Jira and Bitbucket) and keeps a copy in its database. Notes are not a task
source: pm keeps them itself (see [Notes written in pm](#notes-written-in-pm)).

Tasks stay current two ways. **Live updates (webhooks)** are the main one: a source tells pm when something changes and pm reads
just that source again, within seconds. The **timed sync** is the backup: every `SYNC_INTERVAL_MINUTES` (default 10) it reads every
source that is not sending webhooks, and a source that sent one in the last week only every `SYNC_FALLBACK_MINUTES` (default 60), in
case an event was missed. While the Mac or iPhone app is open on screen the timed sync speeds up: sources without webhooks are read every `SYNC_VIEWING_MINUTES` (default 2), and the app shows what changed within a few seconds (see [The Apple app](apple.md#staying-up-to-date)). You can also sync any time: **Sync** at the bottom of the sidebar in the web and Mac apps (it spins and says "Syncing…" while it runs), or `pm sync [github|clickup|linear|jira|bitbucket]`.

## Live updates (webhooks)

Webhooks are optional: if you cannot set one up (no admin rights on a repository or workspace), the timed sync is enough.

The **Sources** page has a **How to set up live updates** section with these steps for each source (and warns when pm is at an address the sources cannot reach, such as the local stack). Set one up on the **Sources** page (**Set up live updates**; GitHub and Jira make a secret there, and for Linear and ClickUp use **Create in Linear** / **Create in ClickUp**, see below). pm shows the URL to send
webhooks to (your API address plus `/v1/webhooks/<source>`, so the cloud pm needs to be reachable from the internet; the local
stack is not) and a signing secret, once (for ClickUp and Linear, the secret pm keeps when it makes the webhook for you). pm believes a webhook only when it is signed with that secret.

| Source | Where | What to choose |
| --- | --- | --- |
| GitHub | The repository (or organisation): Settings → Webhooks → Add webhook | Payload URL as shown, content type `application/json`, pm's secret, and the events Issues, Pull requests, Pull request reviews, Issue comments, Check runs and Statuses. One webhook per repository, or one for the organisation. |
| Linear | Settings → API → Webhooks → New webhook (a workspace admin) | **Create in Linear**: pm adds the webhook through Linear's API, for every public team (Issues, Comments, Projects), with a secret it chooses, and finds it again rather than making a second. It happens by itself when you connect a Linear account on a pm with a public address, and needs a workspace admin: the Linear sign-in asks for Linear's `admin` access for this (an account connected before that was added needs **Reconnect** under Accounts). If Linear still refuses, add the webhook yourself with the URL as shown and Issues and Comments, then give pm the signing secret Linear shows (the box on the Sources page, or `pm webhooks linear --secret <secret>`). |
| ClickUp | None: ClickUp has no screen for webhooks | **Create in ClickUp**: pm makes one in each workspace your connected accounts can see, and keeps the secrets ClickUp returns. |

A webhook never carries a task into pm by itself: it says that something changed, and pm reads the source again (only the
repository it names, for GitHub; every project of the source for Linear and ClickUp). Events about other things are
acknowledged and ignored. The Sources page says whether each is live and when it last fired.

A source that fails keeps its previous tasks and shows the problem on the **Sources** page; the others still refresh.
Tasks that leave a GitHub, ClickUp or Linear list (closed, or no longer assigned to you) are kept as done for 30 days,
marked as having left the list, so "what did I finish" has an answer; then they go.

**Closed tasks.** Every source calls a finished task `done`, but a task also ends by being closed *without* doing it (GitHub "not planned", Linear canceled, Jira "Won't do", and what `pm drop` does). pm reads that from the task's status and gives each finished task an `outcome`: `completed` or `not_planned` (nothing while it is open). `GET /v1/tasks` and a project's tasks take `state=done` (every finished task), `completed` or `not_planned`, latest first. The web Tasks page and a project's task tabs, `pm ls --state`, the Apple apps' Tasks page and a project's page, and the MCP `list_tasks` tool all offer them, and a not planned task shows a grey cross instead of the green check. A ClickUp task closed from pm is remembered as not planned (ClickUp's drop and done end at the same status); one that left the list without pm (closed at its source) can only be told by its last status, so it counts as completed unless that said otherwise. Stars (focus) and plans (a day you planned a task for) are pm's own and survive syncs.

## Sync health

The **Sources** page (and `pm status`, and Sources in the Mac and iPhone apps) says how each source is doing, not just whether the last
run failed:

- **Which project failed.** A source with one broken project (a repository you lost access to, a ClickUp list that moved) names
  that project and its error, and says when it **last worked**. The other projects still sync.
- **API allowance.** GitHub, ClickUp and Linear say how many requests you have left and when that resets; pm notes the lowest it
  saw during the sync and warns when it is nearly out.

## Notes written in pm

A **note** is something pm keeps itself, like a task: Markdown, tied to a **client**, a **project**, a **task**, or nothing
(**standalone**). A task's note is also its project's and its client's, so it shows on all three pages. Write them on the
**Notes** page, with **New note** on a client's, project's or task's page (web, Mac, iPhone and iPad), or with `pm note`.
Change what a note is tied to with **Tied to** in the editor; tying one to a task is done from that
task's page.

pm's database holds the notes, so you can write them anywhere, the cloud pm included, without your Mac being on. The web
editor is CodeMirror (the source with light styling, plus a Preview) and the Apple apps use a native text view with the same
light styling and `MarkdownView` for the preview; neither rewrites text you did not touch.

`pm agent` keeps a copy as files in `~/.pm/notes/` on your Mac and brings back what you change there, both ways (every 15
seconds; `pm note sync` does it now). The files follow the ties:

```
~/.pm/notes/
  Acme Co/Site rebuild/SDC-19 Kickoff.md   on task SDC-19 of Acme Co's "Site rebuild" project
  Acme Co/Site rebuild/Kickoff.md          on the project
  Acme Co/Ideas.md                         on the client
  Scratch.md                               standalone
```

- A new note's file is named from its title (with the task's key in front for a task's note). Retying a note in pm moves
  its file at the next sync, with any edits you made to it meanwhile.
- A file you make in `~/.pm/notes` becomes a note on the next sync, tied by its folders: the first is matched to a client
  and the second to one of its projects (by name or slug); at the top it is standalone. Renaming or moving a file on the
  Mac is a delete and a new note.
- Change a note on either side and the change reaches the other. If it changed on **both** sides since the last sync, pm's
  version keeps the name and yours is kept beside it as `Name (conflict YYYY-MM-DD).md`; nothing is lost. The copy is marked
  **Conflict copy** in the web app, the Mac, iPhone and iPad apps and `pm note status`, until you merge what you need into the
  original and delete it.
- Delete a note on one side and it goes on the other, unless it was changed there meanwhile, in which case it comes back.
- **Sync status.** After each sync `pm agent` tells pm how it went and which version of each note the files have, so the apps
  can show it: the Notes page says whether the Mac copy is in step, how many notes are waiting for it, whether the last sync
  failed, or that the agent isn't running; each note is marked *Waiting for Mac* until its file has caught up. **Sync now** (web
  app, Mac, iPhone and iPad) queues a sync for the agent, which does it within seconds; `pm note sync` does it from a terminal and
  `pm note status` prints the status.
- Two editors on the same note (two windows, the web and the Mac app) never overwrite each other: a save from an older
  copy is refused, and the editor asks whether to keep yours or use the other.
- If `~/.pm/notes` disappears after a sync, the agent syncs nothing rather than deleting your notes in pm. Delete
  `~/.pm/pm-notes-sync.json` too to start afresh (pm's copy comes back down).

### A note's client and project tasks

A note tied to a client shows, beside it (folded above it on a phone), that client's projects that are not finished, each with its
open tasks (and the tasks that have no project). A note tied to a project, or to a task in one, shows only that project. Click a
task to open it; **New task** makes one for that client or project without leaving the note, and it appears in the list (web, Mac,
iPhone and iPad). A note with no client has no list.

### The Meeting workflow

**Meeting**, under **Workflows** in the sidebar (web, Mac, iPhone and iPad), asks for a client and, optionally, one of its projects, then starts a note for the meeting (an agenda, notes and action items to
fill in, titled "Meeting <date>" unless you name it) tied to them, and opens it.

### Tasks from a note

Highlight text in a note and choose **Make tasks with AI** (web and Apple). With nothing highlighted it reads the whole note (up to 100,000 characters, so a long meeting note works without highlighting anything); highlight text to use just that.
Either way AI looks for every piece of work in the text, wherever it is mentioned, and lists the same work once. A section called **Action items**, **Next steps**,
**To-do** or **Follow-ups** is taken as the note-taker's own list: when something there is also mentioned elsewhere, the section's item wins (its wording, with any extra detail
from the other mention), and those tasks come first. It skips work the text says is done (such as a ticked `- [x]` item). The proposed descriptions are Markdown, edited with the same Write / Preview editor as a new task's. AI, run by `pm agent` on your Mac the same way it proposes plans (`claude -p`, no tools), suggests one task per
piece of work in the passage, with a description only when the passage has detail the task needs. You untick, edit, and
give any a due date (ClickUp and Linear; GitHub issues have none), send any to a different project or place with its **Make this one somewhere else** switch (the rest go where you choose at the top), choose the project (the note's, by default) and where it goes, then pm creates the ones you keep at GitHub, ClickUp or
Linear, exactly as **New task** does. Nothing is created until you say so.
The agent has to be running; without it pm says so.

### Pictures in Linear descriptions

Linear keeps the pictures of an issue private (`https://uploads.linear.app/...`, in the Markdown as `![image.png](...)`), and re-hosts a picture written into a description from another address, so a task's description
can come back from Linear with a different address than the one pm wrote. pm shows them without changing the text: the web app and the Apple apps fetch each one through the API (`GET /v1/linear-images?url=`), which reads it with the
connected Linear account's token (the same one the sync uses; it tries each connected Linear account until one can). Only `uploads.linear.app` over https is read, only pictures are passed on (an SVG is sent with a policy that stops its scripts), a
picture over 15 MB is refused, and your browser keeps it for a day. With no Linear account connected the picture shows as a link.

## Recurring tasks

A task a source repeats on a schedule says so: **Recurring** beside it in the web and Mac/iPhone apps, `recurring` in `pm ls`, and
the template's name on the task page. Apart from that it is an ordinary task. pm only reads them; it never makes one recurring.

| Source | What pm can read |
| --- | --- |
| Linear | An issue made by a recurring issue template (`recurringIssueTemplate`), and the template's name. |
| ClickUp | Nothing: the public API does not say whether a task repeats, so a recurring ClickUp task looks like any other. |
| GitHub | Issues have no recurrence. |

## Subtasks

Every source's subtasks are linked to their parent: ClickUp subtasks, Linear sub-issues and GitHub sub-issues (found
through GitHub's GraphQL API, since its REST API doesn't say; a parent can be in another repository).

Task lists show subtasks under their parent when both are listed, and the parent says how many are still open. A
subtask whose parent isn't listed (done, or not assigned to you) says "Part of …" instead; pm keeps the parent's
title for that. A task's page lists its subtasks, done ones too, and the prompt for an agent includes them, so a thread
started on a parent sees the whole piece of work. `pm ls` nests them the same way, and `pm show` lists them.

## Stale tasks

The **Stale** filter (the Tasks page's *Stale only*, the hourglass on the Apple Tasks page, `pm ls --stale [DAYS]`, `list_tasks` with `stale`)
lists open tasks that nothing has happened to for a while, the stalest first, each saying *No activity for 90 days*. **How long** is the
**Stale after** setting (shared; 30 days by default; the Tasks page, Settings → Tasks in the Apple apps),
unless you give a number of days.

- **Activity** is the task's last update at its source (`updated_at` for GitHub and Jira, `date_updated` for ClickUp, `updatedAt` for Linear), else when it was made there, else
  when pm first saw it. Any comment, status or field change at the source counts.
- **Not stale, whatever its age:** a task you have **focused** (it is on your focus list on purpose), one **planned** for the last N days or for any day
  ahead, one **started** (an *started* event) in the last N days, and one that has had an **agent thread** begun on it in the last N days.
  pm keeps no time for a focus, so a focused task is never stale while it stays focused.

## Dates

Every task shows its **start date** if it has one ("Starts" or "Started"), otherwise its **created date**, and its
**due date** if it has one ("Overdue" in red once it has passed, until the task is done). GitHub gives created dates
(and a milestone's due date); ClickUp gives all three. ClickUp's start and due
dates are read as days in your timezone (`TZ` in build.env).

**Change a due date** from a task's row (the calendar clock button: today, tomorrow, next Monday, in a week, any day, or
remove it), in the Mac and iPhone apps, or with `pm due <id> today|tomorrow|monday|+N|<date>|none`. It is changed at the
source, with the account that reads the project, so it works for ClickUp, Linear and Jira tasks. GitHub issues have no due
date of their own (a milestone has one: change it at GitHub), and notes tasks have none. On a task's own page and pane the due
date is a button with a calendar: click it to change or remove it.

**Edit a description** with **Edit** (the pencil) on a task's own page or pane, or with `pm describe <id>`. It is Markdown, saved
at the source (GitHub, ClickUp and Linear; Jira keeps descriptions in a format pm cannot write). In the rendered description, checkboxes (`- [ ]`) can be ticked: that edits and saves the description, changing only that line. The same goes for the preview of a pm note: ticking a box edits the note, which saves like any other edit. Anywhere pm shows Markdown (a note's preview, a task's description, a new task's preview), a pasted link to one of pm's own tasks (`https://pm.example.com/tasks/51`, as a bare address or `[address](address)`) shows as a **chip**: a circle for the task's state (open, in progress, done, not planned) and its title, the whole chip a link. A link to a client (`/clients/acme`) is a chip with its name in the client's color, and a link to a project (`/projects/7`) one with its name. On the web it opens the page in pm; in the Apple apps it opens it in the app, and a pm link inside a line of text opens in the app too. Only a link's address counts, not its words (Linear rewrites them to the issue's name), so `[any words](…/tasks/51)` is a chip too; a link to another site, and a task you cannot read, stay ordinary links. A link counts as pm's when it is on the address you are using or one the server knows (`web_url` and `web_urls` in `GET /v1/session`: `PUBLIC_APP_URL`, plus any in `PM_WEB_URLS`, comma separated, in `.env`). An Apple app whose server does not say (one without this feature) guesses: the API's host without its leading `api.`, or the API's own host. A server on a bare address (127.0.0.1) has nothing to guess from, so it needs `PUBLIC_APP_URL`. Set `PM_WEB_URLS` to the cloud address on the local stack and links to your cloud pm chip there too; the tasks are read from the stack you are on, so ids only match when it holds the same tasks. The same goes for a pasted link to an issue at its source that pm holds (GitHub `…/issues/7` or `…/pull/7`, Linear `…/issue/ABC-1`, ClickUp `…/t/<id>`, Jira `…/browse/KEY-1`): the chip shows the state, the title and the source's mark, and opens where the link went (`GET /v1/tasks/lookup?url=` finds the task, and `?brief=true` on `GET /v1/clients/:ref` and `/v1/projects/:ref` reads a client or project alone; a link to something pm does not sync stays a link). Right-clicking such a chip in the apps also offers Open in pm. `pm` prints the text as written. **Copy URL** in a task's More menu (the apps and the web) and `pm url <id>` give the address to paste; right-clicking a chip in the apps also copies its URL or title. A server that has not been updated to take descriptions ignores the change; the apps notice that and say so instead of ticking the box. **Move a task to another
project** from its **More** menu (Move to another project…),. A project is where the source
puts a task, so for a Linear issue pm moves it in Linear too, into the target project's Linear project (or team: the issue then
changes team and identifier, ENG-5 becoming WEB-12). The target has to follow a Linear project or team; GitHub, ClickUp and Jira
tasks stay where they were made. If another pm project follows the whole team the issue was in, the next sync can file it under
either project: follow a Linear project, not the team, in the projects you move tasks between.

## Changing tasks

Start, done, reopen and close as not planned (`drop`) work for GitHub, ClickUp, Linear and Jira: the status circle on a task in the web app (start → done → open,
with Undo on the message that follows), or `pm start|done|reopen|drop <id>`. In the Mac, iPhone and iPad apps, **Close as not planned** is in the task menus. pm makes the change with the account
that reads the project:

| | Start | Done | Reopen | Close as not planned |
| --- | --- | --- | --- | --- |
| GitHub issue | assigned to you (GitHub has no in-progress state) | closed as completed | reopened | closed as not planned |
| ClickUp | the list's first working status, assigned to you | the list's closed status (or, if it has none, its done status) | the list's open status | the closed status |
| Linear | the team's first started state, assigned to you | the first completed state | the first unstarted state | the first canceled state |
| Jira | the workflow transition to an in-progress status, assigned to you | the transition to a done status | the transition to a to-do status | a done transition named like "Won't do" or "Cancelled", else the done one |

Pull requests are left alone: merge or close them on GitHub. **Bitbucket tasks are read only**: the status circle, Mark done, Reopen, Close as not planned, Waiting and In review, due dates, descriptions and Delete are not offered for them (the API answers 409 "pm only reads Bitbucket tasks"); change them at Bitbucket and the next sync brings the change in. Undo puts the status back but leaves an assignment in place.
Linear accounts connected before pm could change issues only allow reading; connect them again under Accounts.

**Delete** removes a task at its source for good, and from pm: **Delete task…** in a task's More menu on the web, the Mac, iPhone and
iPad (also in the right-click menu on a task row), or `pm delete <id>`. All of them ask first and say where the task goes.
`DELETE /v1/tasks/:id` does it:

| | Delete does |
| --- | --- |
| Linear | deletes the issue (`issueDelete`) |
| ClickUp | deletes the task |
| Jira | deletes the issue and its sub-tasks |
| GitHub issue | cannot be deleted through GitHub's API, so it is closed as not planned instead (the same as Close as not planned) |

An issue that is already gone at its source is just removed from pm. Pull requests and notes tasks are refused. Notes tied to a
deleted task stay, untied. There is no undo. The MCP server does not offer it: an agent should not be able to delete your tasks.

### In review, and waiting

Besides open, in progress and done, a task can be **In review** (someone is checking the work) or **Waiting** (the next move is someone else's: with the client, say).
Mark one from a task's More menu (**Mark as waiting…**, **Mark as in review**, and **Back to work** to end the mark; the web app, the Mac, iPhone and iPad apps and their right-click
menus), or with `pm in-review <id>`. A waiting task can say who it waits on and a **follow-up day**.

pm maps each to the source's own status where it has a fitting one, and otherwise only marks the task in pm (nothing at the source changes, and the message says so):

| | In review | Waiting |
| --- | --- | --- |
| GitHub | pm only (issues have no statuses) | pm only |
| ClickUp | a working status named like review, QA or approval | a working status named like waiting, with client, on hold, blocked or pending |
| Linear | a started state named like review, QA or approval | a started or unstarted state named like waiting, blocked or on hold |
| Jira | a transition to a not-done status named like review, QA or approval | a transition to one named like waiting, blocked, on hold or pending |

The first fitting status in the list's (or team's) order is used; pm never falls back to an unrelated one. A source status that already reads that way (someone moved the task to
"Waiting on client") shows as Waiting too. pm's own mark lasts while the task keeps the source status it was marked with: changed at the source, or started, finished, reopened or dropped in pm, the mark ends.

A waiting task is not yours to work on, so its day is its follow-up day: it leaves Today, Upcoming (until then), the plan's candidates, overdue and slipped, and the wrap-up. It has its own
**Waiting** section on Today (follow-ups that are due first), in the weekly review and in a client's summary, and shows in the Tasks filter as **Waiting** (`pm ls --state waiting`,
`GET /v1/tasks?hold=waiting`). When the follow-up day comes it joins the plan's candidates, is listed under **Follow up** in the morning digest and
tells you once ("Follow up: …", under the **Overdue** notifications switch). Tasks carry `hold` (`waiting`, `in_review` or null), `hold_note` (who), `hold_since` and `follow_up_on`;
`PATCH /v1/tasks/:id` takes `status: "waiting"` (or `in_review`) with `waiting_on` and `follow_up_on`, and either of those alone to change a task that is already waiting.

## Tying clients and projects to Linear

- **A pm client to a Linear initiative**: on the client's settings (web), pick a **Linear initiative** from what your connected
  Linear accounts can see.
  The Mac, iPhone and iPad apps show the tie on the client's page; set it on the web. pm only reads
  initiatives.
- **Its color**: a client tied to an initiative shows that initiative's Linear color, everywhere a client's color is used (the
  web, Mac, iPhone and iPad), until you pick a color of your own on the client's settings (or `pm client edit <client>
  --color "#3a7bd5"`). Choosing *No color* (or `--color ""`) goes back to following Linear. The color is re-read from Linear on
  every sync, so a change there shows up. pm shows the color only, not the initiative's icon.
- **A pm project to Linear projects**: pick them under *Linear teams and projects* in the project's settings. Once the client is tied to an initiative, that
  initiative's projects are listed first, marked *In <initiative>*. A project can follow several Linear projects and teams;
  its tasks are read from all of them, and new tasks can be made in any of them.
- **A pm client to a ClickUp workspace**: the same on the client's settings (**ClickUp workspace**). A client can be tied to one workspace; the Apple
  apps show it on the client's page.
- **A pm project to ClickUp lists**: pick them under *ClickUp lists, folders and spaces* in the project's settings. Once the
  client is tied to a workspace, that workspace's spaces, folders and lists are listed first, marked *In <workspace>*. Your ClickUp Personal List, and lists and folders shared with you, that
  sit outside the spaces you can open are offered too, under *Personal and shared with you*. ClickUp lists a Personal List
  nowhere, so pm finds it from a task assigned to you; with none yet, paste its link (right-click it in ClickUp's sidebar,
  *Copy link*) and press Add.

- **Seeing what is tied**: the **Linear** page (sidebar, on the web, Mac, iPhone and iPad) lists every project and initiative your
  connected Linear accounts can see, finished ones too. A project says which pm projects follow it (or, when none do, which
  read it through its team); an initiative says which pm client it is tied to. *Not in pm yet* shows only the ones that are not.
  A Linear project that nothing follows has **Create project**, which opens the new-project form already following it (named like
  it, read by the account that sees it, and in the client its initiative is tied to when there is one); an initiative that no
  client is tied to has **Create client**, which makes a client tied to it. The list is kept
  for five minutes; **Refresh** asks Linear again.

Initiatives are a Linear feature of some plans; with one that has none, the picker says so and nothing else changes. Ties are
only for finding things: they never change anything at Linear or ClickUp. The one place pm makes things at Linear is
[onboarding a client](#onboarding-a-client).

## Onboarding a client or a project

**Onboarding** (under **Workflows** in the web app's sidebar, the same page in the Mac, iPhone and iPad apps) starts by asking what you are
onboarding: **a client** or **a project**.

### A client

Onboarding a client sets it up in one step. You give
the client's name, say whether the work is managed **internally** or **externally**, and can name a first project.

| | Linear | pm |
| --- | --- | --- |
| Internal (managed in Linear) | an initiative with the client's name, and, if you named a project, a Linear project of that name in the team you pick, added to the initiative | the client, tied to the initiative, and the project, following the Linear project |
| External | nothing | the client and the project, with nothing connected: add a repository or lists in the project's settings |

Linear is done first, and the team is checked before anything is made, so a wrong team or an account that can only read
Linear stops the whole thing before the client exists. An unfinished initiative that already has the client's name (and a
project of that name in it) is used rather than made again, so running onboarding again after a failure picks up where it
stopped. The team is only asked for when there is a project; with a single Linear team it is chosen for you. Linear accounts
connected before pm could make changes need connecting again under Accounts.

### A GitHub repository for the project

Either kind can also **make a GitHub repository** for the project: tick **Make a GitHub repository for it** (the web app and the
Mac, iPhone and iPad apps; `--github-repo` on the commands). Choose who owns it, your own account or an organization you belong to,
and its name, which starts as the project's (`my-site` for "My Site"). It is **private** unless you untick Private
(`--public`), and starts empty. The project follows it as soon as it is made, using the account that made it. The repository
name and the GitHub account are checked before anything else is made; GitHub is done after Linear and before pm's own records, so
a name that is taken stops everything before a client exists (and, when Linear was done first, the error says what was made there;
running onboarding again picks that up). For a client the repository is for the first project, so it needs one.

The repository is named like the project, in your account or the organization you choose, and private unless you make it public.

### A project

Onboarding a project adds a project to a client that is **already a Linear initiative**:
only clients tied to an initiative are offered (tie one on its page, or onboard it as an internal client). You pick the
client and give the project's name (and the Linear team, chosen for you when the initiative's Linear account has one). pm
makes the project in Linear, in that team and inside the client's initiative, then makes a pm project of the same name that
follows it. A project of that name already in the initiative is followed rather than made again, and a pm project with that
name under the client stops everything before anything is made at Linear.

## Making tasks

**New task** (the web app's Home, Tasks, client and project pages, the same button in the Mac, iPhone and iPad apps, and
`pm new "<title>" -p <client/project>`) creates an issue or task at the source. Pick a client and a project: from a client
page the client is chosen for you, from a project page both are, and elsewhere it starts from the last pair you used, and the last place you made a task for that project (**Create in**). Where
it is made comes from what the project follows. The description is written in the same Markdown editor as notes, full
width, with a Write / Preview switch (`--body` on `pm new`):

| | Made in |
| --- | --- |
| GitHub | the project's repository, as an issue |
| ClickUp | one of the project's lists (a followed folder or space is opened up into its lists, and you pick one) |
| Linear | the project's team, or its Linear project (in the project's first team) |

A project that follows more than one place asks where (`pm new ... --in "Backlog"`; `--destinations` lists them). Places
are listed **Linear first, then ClickUp, then GitHub**, and the first is used when you don't say. The apps show each place
with its logo. It is **assigned to you** unless you choose Nobody (`--unassigned`); the apps say which account that is at the place you chose ("Me (rob)"), and shows up in pm at once; the next sync
confirms it. Connect a repository, list or team in the project's settings first.

Pick a **due date** if you want one (`--due 2026-12-31`). Linear and ClickUp take it; GitHub issues have no due date, so the
field is switched off there and the API refuses one.

## Assigned to me, or everything

By default a project pulls only the GitHub issues and pull requests, ClickUp tasks and Linear issues, **assigned to the
account that reads it** (see [accounts.md](accounts.md) for which one that is). Switch a project to **all** open issues and tasks in
its settings (and back to **mine** there). Pull requests count
only when they are assigned to you, not just opened by you.

### When someone else assigns a task to you

In a project that reads only what is assigned to you, a task that is new to your list (or that came back to it) is noted as
**assigned to you** with who assigned it, unless that was you. It is flagged on the task's page until you say you have seen it (**Got it**), marked on the task's own line and page by a small pill (*Assigned by Dana*, or *Assigned to you* when the source does not say who) for as long as the task is open, shown first in the launcher, listed by
and offered to the MCP tools as `list_tasks` with `assigned`. A project's first read is
not news, and neither is a task you assigned to yourself.

What each source can say about who assigned it:

| Source | Where pm finds who | When it cannot |
| --- | --- | --- |
| GitHub | The issue's events: an `assigned` event names the person who did it. | |
| Linear | The issue's history (who changed the assignee), else who made the issue. | |
| Jira | The issue's changelog (who changed the assignee), else its reporter. | |
| ClickUp | Only a webhook says it (`taskAssigneeUpdated`), so pm keeps it for the refresh that webhook starts. | Without the webhook (a timed sync found it) the task is still flagged, as *Assigned to you*, with no name. |

A project that reads everything, not just what is assigned to you, does not do this: its tasks are nobody's in particular.

## GitHub

Attach a repository to a project (`owner/name` or its URL). pm reads its open issues and pull requests; open pull
requests count as in progress. Which account reads it: see [accounts.md](accounts.md).

With **Only tasks assigned to me** (the default) a project reads the issues and pull requests assigned to the account that reads it, **and
the open pull requests that account wrote or has been asked to review** (a pull request you review is yours without being assigned to you;
GitHub's `/pulls` lists them, so there is one more read per repository). A review request drops off once you have reviewed, so the pull
request leaves your list then. The pull requests you wrote also tell you when their checks or review change (as notifications).

**When the token cannot read a pull request's checks or review.** Pull requests are still listed, but their checks, review and threads come
from GitHub's GraphQL API, which a token without the right permissions refuses. pm keeps the pull requests without them and says so on the
**Sources** page, under the project, in amber ("Checks and reviews of its pull requests could not be read (…)"; it goes away at the next sync that
can read them). A classic token needs `repo`; a fine-grained one needs read access to Pull requests, Commit statuses and Checks (plus
Issues for the issues). Re-running checks needs Checks *write* access.

### Making a repository

pm can also make the repository. In a project's settings, **New repository** (next to Add, in the web app and the Mac, iPhone and
iPad apps) asks who owns it, the name (the project's, to start with) and whether it is private, makes it at GitHub, and adds it to
the form; save the project to follow it. It is also part of [onboarding](#a-github-repository-for-the-project).

The repository is made in your own account unless you choose an organization you belong to, **private** unless you say otherwise, and empty. The API is `POST /v1/github/repos`
(`{ name, owner?, private?, description?, account?, project? }`) and `GET /v1/accounts/github/owners`.

With more than one GitHub account connected, `account` (the id or login) picks the one that makes it; otherwise each is tried in turn.
The sign-in's `repo` scope is enough to make a private repository, in an organization too when it lets members make them and, if it
restricts OAuth apps, has approved pm. GitHub's own refusal ("name already exists on this account", not allowed to make
repositories in the organization) is what pm shows.

## ClickUp

A project follows any number of ClickUp **lists**, **folders** and **spaces**. A folder or space stands for every list
in it, including lists added later; archived lists are left out. Add them by pasting their ClickUp URL (`.../v/li/<id>`,
`.../v/f/<id>`, `.../v/s/<id>`), a list id, or `space:<id>` / `folder:<id>`, in the project's settings.

pm reads the open tasks (not closed) of all of them, each task once even when it sits in several lists, and uses the
task's list as its section. Tasks in a custom ("working") status count as in progress. 
Links to ClickUp tasks open in the ClickUp desktop app (`clickup://app.clickup.com/t/<id>`), or in the browser if you
choose that on the Sources page ; choose the browser on a Mac without the app.
Which account reads them: see [accounts.md](accounts.md).

A project's ClickUp tasks refresh together: if one of its lists or spaces can't be read, the project keeps its previous
ClickUp tasks and the Sources page says which one failed.

## Linear

A project follows any number of Linear **teams** and **projects**. Add them in the project's settings (the picker lists
what your connected Linear accounts can see), by team key (`ENG`) or URL.

pm reads the open issues (not completed or canceled) of all of them, each once, with the issue's Linear project (or
team) as its section. Issues in a started state count as in progress; "Started" is when an issue entered that state,
since Linear issues have no planned start date. Branches are named after the identifier (`eng-123-fix-login`) and the
prompt asks for `ENG-123` in commits and pull requests, so Linear's GitHub integration links the work. Links to Linear issues open in the Linear desktop app (`linear://linear.app/<workspace>/issue/<id>`), or in the browser
if you choose that on the Sources page Which account reads them: see [accounts.md](accounts.md).

An issue made by a recurring template is marked **Recurring** (Linear opens the next one itself), and one that other open issues block
says **Blocked by ENG-12** (its first ten *blocked by* relations; one that is done or canceled no longer counts). Blocked issues rank lower
when a day or week is planned. The other sources do not report either yet.

## Jira

A project follows any number of Jira **projects** (by key). Add them in the project's settings (the picker lists what your
connected Jira accounts can see), by key (`WEB`) or a link to the project or one of its issues.

pm reads the open issues (anything whose status category is not Done) of all of them, with the Jira project as the section.
A status in the "In Progress" category counts as in progress, a status in "To Do" as open. The issue's original time estimate is
used as its estimate for planning, an issue's parent (a subtask's parent, or an issue's epic) is its parent in pm, and descriptions
are shown as Markdown. Branches are named after the key (`web-12-fix-login`) and the prompt asks for `WEB-12` in commits and pull requests, so
Jira's GitHub integration links the work, and a pull request that names the key is tied to the issue.

Jira connects with a **site, an email and an API token** (Accounts → Jira), not a sign-in page: make the
token at id.atlassian.com → Security → API tokens. Jira Cloud is supported; pm reads and moves issues with the token and never
makes them. Changing an issue's status follows the project's own workflow: pm picks the transition that leads to the right status
category, and says when the issue's workflow has no such step from where it is. **Making tasks** (New task, `pm new`, onboarding)
does not cover Jira yet.

Webhooks are optional here too: Jira's admin WebHooks (Settings → System → WebHooks, with a secret) make Jira refresh within seconds.
Which account reads a project: see [accounts.md](accounts.md).

## Bitbucket

A project follows any number of Bitbucket **repositories** (`workspace/repo`). Add them in the project's settings (the picker lists the
repositories your connected Bitbucket accounts are a member of), or type `workspace/repo` or paste a link to the repository or one of its
pull requests. Up to 20 per project, each read on its own, so one that fails keeps its earlier tasks and says why on the Sources page.

pm reads, for each repository:

- the **open pull requests** (`state=OPEN`) as tasks of kind *pr*, in progress, with the branch, the review standing (approved when every
  reviewer approved, changes requested when anyone asked for changes) and the build status (the pull request's build statuses: any failed
  is *failing*, any running is *pending*, otherwise *passing*; nothing shown when the token cannot read them). Their ids are `workspace/repo!4`.
- the **open issues** (states new, open and on hold) as tasks of kind *issue*, with the issue's priority (blocker is Urgent, critical High,
  major Medium, trivial and minor Low) and its kind and component as labels. Their ids are `workspace/repo#4`.

Bitbucket's issue tracker is optional per repository, and Atlassian is retiring it. A repository with it switched off answers 404 on its issues,
and pm skips them without a word: its pull requests still sync. A repository that does not exist, or that the token cannot see, is a 404 on
the pull requests as well, so another connected account gets a turn.

With **Only tasks assigned to me** (the default) a project reads the pull requests you wrote or are asked to review, and the issues assigned to
you, by the account that reads the project; turn it off for everything open. Which account reads a project: pin it in the project's settings,
or any connected account that can see the repository is tried in turn.

**Read only.** pm does not start, finish, reopen, close, delete or edit a Bitbucket pull request or issue, set its due date or description, make
one, or follow a pull request's checks and review comments with an agent (that is GitHub's), and it never writes to Bitbucket. Branches are
named `pm-<id>-<title>` (Bitbucket has no key convention to follow). **Webhooks are not supported**: the timed sync keeps Bitbucket current.
A Bitbucket pull request that names a ClickUp, Linear or Jira task (`ENG-12`) is tied to it like any other pull request; one that names a
Bitbucket issue (`#4`) is not, since Bitbucket's own pull request and issue numbers are separate.

The token needs `read:user`, `read:repository`, `read:pullrequest` and `read:issue` (see [accounts.md](accounts.md#bitbucket)); with one
missing the repository's sync fails and says which.

## Pull requests

A pull request that names a task goes with it: its title or description mentions the task's reference (`CU-86bd8kgme`
for ClickUp, `ENG-123` for Linear, `Fixes #12` for a GitHub issue; pm's prompts ask agents to include it). The task
then shows "Pull request open" and lists the PR, and the PR is not listed a second time as a task of its own.

### Following a pull request through

pm reads each open GitHub pull request's standing at every sync (and when a webhook says a check finished or a review came in): **checks**
(passing, failing or running), the **review** decision (approved, changes requested, review needed), whether it **merges cleanly**, and
how many **review comments are still open**. A task that has a pull request shows it too. Lists show only what needs attention
(failing checks, changes requested, open comments, a merge conflict); the task page shows all of it.

When something is wrong the task page offers what to do about it, in the web app and the Mac and iPhone apps:

| Action | Web / Mac / iPhone | What happens |
| --- | --- | --- |
| Re-run failed checks | **Re-run failed checks** | Asks GitHub to run the failed check suites again (with the account that reads the project; it needs write access to the repository). |
| Fix CI with an agent | **Fix CI with an agent** | An agent (in the app you chose) whose prompt names each failing check and its link, and says to check out the pull request's own branch, fix the cause and push to it. |
| Address review comments | **Address review comments** | The same, with every open review comment (file, line, who, what they said) and any "changes requested" review text. |
| Copy the prompt | **Copy** beside either | Copies that prompt to paste into any agent. |

The prompts are made when you press the button, from what GitHub says at that moment. They tell the agent to push to the same
branch, not to open a new pull request, and not to merge or resolve threads. If a T3 Code thread for the task is still open, pm switches to
it and copies the prompt to your clipboard to paste, rather than starting a second one; **New agent** starts a fresh one.

## Planning, and what changed

- **Plan** a task for a day from its row (the calendar button).
  The day is pm's own: nothing changes at the source. **Upcoming** lists everything with a planned or due day (the
  planned day wins): overdue, today, tomorrow, the rest of the week, next week, later. It also lists the **events** on the calendars
  you use for planning (see [planning](planning.md#events-in-upcoming)); a filter beside List | Calendar shows **All** (the default),
  only **Tasks** or only **Events**, in the list and in the calendar, on the web, and in the Apple apps.
- A client's **Summary** tab writes the week as an update you can paste: done, in
  progress, coming up. "Done" counts tasks finished through pm or seen to finish at the source, not ones that just left
  your list.

