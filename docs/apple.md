# The Apple app

A native SwiftUI app for the Mac, iPhone and iPad, in `apple/` (one Xcode project, one target, like the Biz app). It talks to the
same API as the web app. On the Mac it has two modes (below); iPhone and iPad are described under
[iPhone and iPad](#iphone-and-ipad).

## Staying up to date

While the app is on screen (the Mac window in front, or the iPhone or iPad app open) it asks the server whether anything changed
(`GET /v1/pulse`, which costs the server almost nothing) and reloads the open screens when it did: a task changed on the web, by a
webhook or by a sync shows up at once, and coming back to the app checks straight away. The question carries the version the app last
had (`since`) and how long the server may hold it (`wait`, 20 seconds), so the server answers the moment something changes and the app
asks about 3 times a minute while nothing does, not 15; a server too old to hold the question is asked every 4 seconds, as before. The same question
tells the server that someone is looking, so for as long as the app is open the sources without webhooks are read every 2 minutes
(`SYNC_VIEWING_MINUTES`) instead of every 10, and `pm agent` keeps your notes and T3 threads closer in step (see [the CLI](cli.md)).
In the background the app only refreshes the sidebar's counts every minute.

On the iPhone and iPad, pulling a page down reads it again (SwiftUI's own pull to refresh) along with the sidebar's counts and the
agent status: every page that loads from the server (Today, In Progress, Tasks, Upcoming, Projects, Clients, a project's, client's or
task's page, Connections, Notes), Plan, and **More** (counts and agent status). On **Linear** (Connections → Sources → *Projects and Initiatives*) it asks Linear again, as
the Refresh button does. On a **project's**, a **client's** or a **task's** page it also reads that project's (or that client's projects', or the task's project's) tasks from GitHub, ClickUp, Linear, Jira or Bitbucket first (`POST /v1/sync` with `project` or `client`), so the page is as fresh as the source and not just the last sync; the other pages only read pm again, and the Sync button still reads everything. A pull that fails says so in a banner; the page stays as it was. The Mac has no pull gesture, so it relies on
the pulse above and the Sync button. The web app and `pm` have no equivalent, so nothing changes there.

## Two modes

On the Mac, **Settings** (⌘,) is laid out like System Settings: a sidebar of **General** (open pm at login, show pm in the menu bar), Account (sign-in), Tasks, Planning (calendars), Apps and Agents (the app to start agents in, and your terminal and editor), **Call Transcription** (see below), Keyboard Shortcuts, **Permissions**, Connection (API address and token) and About. It opens on the topic you were last on. The iPhone and iPad show the same topics (without the Mac-only ones: General, Call Transcription and Keyboard Shortcuts) as a list; tap one to open its page.

**The launcher** (Raycast-style): press **⌃⌥Space** from any app. Type to search tasks, projects and clients, or use what is
already listed. The shortcuts below can be changed (or turned off) in **Settings → Keyboard Shortcuts** (split into *From any app* and *In pm*; inside pm, **⌘N** is New task, **⇧⌘N** New recording (Mac, Call Transcription), **⌘K** the launcher and **⌘R** Sync, all in the File menu; **⌘T**, *Go → Jump to Today*, takes the Plan page, or Upcoming's calendar, back to today from whichever day, week or month it shows): click one and press the keys you want (hold Control, Option or Command). A shortcut another app or the system already uses is refused.

- **Create**: *New Task* (also **⌘N** inside pm, from the **File** menu or the **+** at the trailing end of the window's toolbar, which stays on every page, opposite the Back button (from a project's or client's page the form starts on it); and **⌃⌥N** from any app, which opens the New task form in a floating window of its own without bringing pm forward (no title bar or buttons, like the launcher: Esc closes it, and dragging its top edge, where a small grip shows under the pointer, moves it (the launcher's top edge does the same), and it is as compact as Linear's new issue: the client, project and **Create in** place as chips along the top, a large title, the description, then chips for **Assign to** and the due date (the app's own month, as the plan's calendar, with **Today** and **No due date**; choosing a day closes it, and only one list is ever open at a time), a small **Estimate** chip (SDC-228: its menu has the sizes **XS**, **S**, **M**, **L** and **XL**, which are 15, 45, 60, 120 and 240 minutes, with **No estimate** once one is chosen; none chosen to start, so the task has no estimate; pm only), small switches for **Open a PR** and **Merge**, and a small eye button at the end of that row that previews the description, and one line of buttons at the bottom); it starts on the last client, project and **Create in** place you used, which on the Mac is small grey text rather than a boxed field since it is rarely changed from here, and the form is not shown until all of that (and the **Open a PR** and **Merge** switches) is in place, so nothing is seen filling in). The form's buttons are **Cancel** and one split button, like Gmail's Send: its main action is the type of agent last started on the chosen project: **Create & Code** (a task and a coding agent on it) or **Create & Research** (a task and the AI researching it), or plain **Create** with none started yet and no repository folder on this Mac for a coding agent (Return does the main action, and **⌘↩** does it from anywhere in the form, the description included, once a title and project are chosen). The arrow at its end drops down the others, including **Create**, which makes the task alone. A subtask is just **Create subtask**. On iPhone and iPad the split button is at the end of the form, with the arrow's menu beside it; a project with several folders asks which to use. **Open a PR** and **Merge** (**Open a pull request when done** and **Merge when done** on iPhone and iPad) are filled in from the project's settings (a project's own pull request choice, else its client's; merging is off unless the project turned it on) and changeable for that task. On iPhone and iPad it opens the form as a sheet, with the title and description together in one card and who it is for, the due date and the pull request choices together in one group. The web app's New Task dialog is laid out the same way as the Mac's. Once the task is made, the banner that says so has an **Open** button that goes straight to it.
  **With text selected** in the app in front, **⌃⌥N** starts the form from it: a selection of ten words or fewer becomes the **title**, and a longer one becomes the **description** with a title written for it by the model on your Mac (the first sentence when there is no model; type your own title and it is left alone). Select a line in an email or a page, press the shortcut, pick the project. When the description is a list or several paragraphs, **Detect Tasks** (at the bottom left of the Mac's form and above the keyboard on the iPhone's, shown whenever there is any text in the description, however it got there) hands the highlighted part of the description to AI through `pm agent`, or the whole description when nothing is highlighted, as **Make tasks with AI** does in a note (`POST /tasks/from-text`, read with `GET /notes/pm/suggestions/:id`): a list becomes one task per item and prose one per distinct point, since choosing to split is the request (a note's prompt returns nothing when the text asks for nothing); the tasks it finds open in the same review sheet (untick, edit, due dates, a project and place for each), **Create** makes the ticked ones and closes the form, and the single task is never made. It reads the selection through Accessibility, so pm has to be allowed under System Settings → Privacy & Security → Accessibility (**Settings → Permissions** does it); without that the form opens empty, with a toast that says why (once a launch). For an app that does not hand over its selection, pm presses ⌘C for you and puts your clipboard back.
  **Feedback:** the window closes once the task is made, so the confirmation (with its **Open** button) is a banner over pm's window when pm is the app in front, and otherwise a toast at the bottom centre of the screen, where the banner is, over whatever app is in front, including full-screen ones. The toast does not take focus, goes away after a few seconds (not while the pointer is on it) and **Open** brings pm forward on the new task.
- **Agenda**: *Plan My Day* (asks the AI, via the API), *Plan My Week*, *Plan Tomorrow*, *Waiting on Others* (the Tasks page, on its Waiting filter), *End of Day* (the End of Day page), *Weekly Review* (the Weekly Review page: done, slipped, in progress, waiting and coming up, across clients); and, once today has a plan, *Review
  today's plan* and *Approve & book today's plan* (one step, straight from the launcher). Today's blocks are listed under it. Plans from the launcher use your **Plan by** setting (project by default).
- **Tasks**: a task line shows the same status icon as the task lists (open, in progress, done, not planned) and, at its right, the day it is due (red once overdue) or, when it is done, the day it was finished; beside the title, its client, project and where it waits or stands.
- **Views**: each saved view of the Tasks screen, opening it on those filters and sort (see *Tasks filters and saved views* below).
- **Usage**: when Claude's five-hour or weekly limit is at 80% or more (the last reading T3 Code logged), a line says so and opens **Usage**. *Go to Usage* is also a page name you can type. See [usage](usage.md).
- **Overbooked**: a day or week with more planned than the working day holds (*Thursday has 9h planned in a 6h day…*); **↩** pushes the lowest-ranked work to the next day with room, **⌘↩** opens it in Plan. The same warning heads Today, Plan and Upcoming. See [planning](planning.md#overbooking).
- **Update**: when this build is older than the newest release on GitHub, *Update available: 2026.12.092* opens that release (see [operations.md](operations.md#releases)).
  On an iPhone or iPad, when your Mac is serving a newer build (`make send-iphone`, below), *Install the new build from your Mac* shows the install prompt.
- **Up next**: the next meeting or two on today's calendar that is not over, with when it starts and, if it has a call link, **↩** to join it.
- **Needs you** (agent threads waiting on you), **Assigned to you** (tasks someone else put on your list, with who), **Pull requests to fix** (failing checks, requested changes, open comments or a conflict), **Focus**, **Follow up** (waiting tasks whose follow-up day has come), **Due or planned** (today and overdue), **In progress**.
- **Retainers**: *Retainers: 1 behind pace, 2 heading for an overrun*, when the last read of Biz says a client is (it opens Clients). Biz is read in the background when the launcher opens, not again within five minutes, and never before the first frame; a launcher opened before the answer shows the line once it arrives. All on track says nothing.
- **Commands**: *Start Next Task* (the same pick as the menu bar's, under **Create**), *Plan My Day Again* (while today's plan is not booked), *Retainers* (opens Clients, where each retainer is), *Sync All Sources*, *Record a Meeting* (Mac), *Settings* and *Open pm*. Typing also finds a command by what it does (*calendar*, *preferences*, *transcript*).
- It opens at once and stays quick: the lists come from what the app already keeps fresh (the overview, today's tasks and the pull requests), today's plan and events are read together and not again within a few seconds, and typing shows matches among those immediately while the server's search catches up.

Keys: **↩** acts (a task starts an agent, a command runs, a project opens), **⌘↩** opens it in the main window, **⌘P**
copies a task as a prompt, **↑/↓** move, **esc** closes. The cursor is in the search field every time it opens. **⇥** goes from the field to the first line (outlined), **⇥** again to the next, and **⇧⇥** back (from the first line, to the field; typing does too). Hold **⌘** and the first nine lines show a number: **⌘1** to **⌘9** run that line, as **↩** would (the Mac only, and they win over the menu's ⌘1… while the launcher is open). Typing a page's name (*Tasks*, *Notes*, *Clients*…) lists it under **Go to**. pm lives in the menu bar when its window is closed, so the shortcut keeps working.

**Assigned to you**: a task someone else put on your list is flagged at the top of its page with who assigned it and a **Got it** button, and listed in the launcher, until you say you have seen it. Every task someone else assigned also carries a small *Assigned by Dana* pill on its row and on its own page for as long as it is open (the same on the web), and the web app's task lines say the same. Like the web app, the Apple apps read this from the overview, and a source that cannot say who (ClickUp without its webhook) shows *Assigned to you*.

**Settings → Permissions** lists what pm needs from the device, one permission per row with its status (*Allowed*, *Not allowed*, or *Not asked yet*) and a button: **Allow** shows the system's own prompt when it has not been asked, and **Open Settings** goes to the right switch in System Settings once it has been refused (or, for Accessibility, after the prompt). The rows are re-read every moment the page is open, so turning one on in System Settings shows here when you come back. The Mac lists **Notifications**, **Accessibility** (reading the selection for New task), **Microphone** and **System audio** (Call Transcription); the iPhone and iPad list **Notifications**. A rebuilt or re-signed pm counts as a new app to macOS and has to be allowed again.

**Waiting and in review**: a task can be marked **Waiting…** (with the client, or on anyone else: who, optional, and a day to follow up, with quick choices for tomorrow, in 3 days and next week) or **In review** from its menu (the More menu on its page and the right-click or long-press menu on a row); **Back to work** (shown on a held task) starts it again, and so does start, done, or any other change. pm moves the task to the source's own status where it has a fitting one (a ClickUp "Waiting on client", Linear's "In Review", a Jira transition) and otherwise marks it in pm only (GitHub has no statuses); the banner says which. A waiting task shows an hourglass pill ("Waiting on Dana"; with how long and the follow-up day on its page) and an in-review task an eye. On a wide row with more pills than fit beside the title (the Mac and iPad), the waiting or in-review pill, the agent and the pull request drop to a second line under the title, so the title keeps room and no pill wraps its text; a row that fits stays one line (SDC-166). The web app's rows already put pills under the title. A waiting task's day is its **follow-up day**, not its planned or due date: it leaves Today's Overdue, Today and Tomorrow lists, **Start next task**, the menu bar and the widgets, and is listed on **Today** under **Follow up** (its day has come) and **Waiting**; **Upcoming** files it under its follow-up day. **Needs Me** leaves a task out while it waits for a follow-up day that is still ahead, whatever else it would be there (assigned to you, a pull request to fix, an agent waiting on you; SDC-166): it returns on that day, under **Follow up**, or at once, under **New replies**, if someone answers. A waiting task with no follow-up day is not set aside. A waiting task that has been answered shows **Handled** (back to work) and **Wait 3 days** (still waiting; a menu has 1 day and a week) under its title and in its menu, and the same on its page, and in the launcher's *New replies* a tap opens it as before (SDC-196). **Snooze** (SDC-196): the **Snooze** menu in a task's menu (the row's right-click or long-press menu and the page's More menu) sets any open task aside in pm until **Tomorrow**, **Next week** or **Pick a day…** (a small sheet with the date), and **Wake now** ends it. A snoozed task keeps its place in the task lists, dimmed, with a moon and *Snoozed until Dec 19* (no "waiting on"); it leaves Today, plans and Needs Me, and a comment does not wake it. Nothing is written at the task's source (the banner says so). On its day it is listed on Needs Me under **Snooze ended** and in the launcher's empty state, and a notification says so. The launcher's **Snooze…** command asks which task (type to filter) and then until when. The Tasks page's status menu has **Waiting** and **In review**, and Review lists each client's waiting tasks (a *Waiting* tile when there are any). An older server that does not know about them shows tasks as before.

**Tasks filters and saved views** (SDC-229): under the filter box the Tasks screen has a row of filters that scrolls sideways (so it fits a phone): **client**, **project**, **due** (overdue, today, this week, no due date), **priority**, **assignee** (or unassigned), an **Unplanned** switch (no day planned) and a **sort** (due date, last updated, priority, title; the usual order otherwise), beside the state and source filters and the Focus and Stale switches. A sort lists the tasks as one list, not by client. **Views** saves what is showing under a name (**Save view…**; a name already used is replaced), applies one, and deletes one; its title names the view the filters are exactly. Views are kept per person at the server (`saved_views` in `/v1/preferences`), so the web app and the other devices list the same ones. The launcher lists each as a **Views** command (type *saved view*, or its name) that opens Tasks on it.

**Progress** (SDC-196): a parent task shows a *3 of 5* chip (green when complete) on its row, and *Progress* on its page (*3 of 5 sub-issues done*), from its source's own count: GitHub and Linear sub-issues, ClickUp checklist items, Jira subtasks. Nothing shows when the source gives no complete count.

**Comments, assignees and mentions** (SDC-160): a task's row says how long it is expected to take (yours, else its source's) and, where it is not just you (a project that reads everything, or more than one assignee), who has it (*Dana, Sam +1*; its own page always names them). A task with comments shows a speech-bubble chip with the count (*Comment* where the source cannot count, as Linear and ClickUp cannot); hold the pointer over it (or let VoiceOver read it) for *Last comment by Sam, 2 hours ago*. A waiting task someone else has commented on since it was marked waiting says *Reply from Sam* in the accent color. The task's page adds *Opened by Dana · Last comment by Sam, 2 hours ago* under the due date. **Needs Me** has two more sections: **Mentioned you** (GitHub, Linear and ClickUp @-mentions on what pm follows: a tap opens it at its source, the **×** button says *Got it*, and a newer mention on the same thread comes back) and **New replies** (the waiting tasks that have been answered, as ordinary rows). Both are in the page's count, and the launcher lists them when it has nothing typed, under *Mentioned you* and *New replies*. The *Mentions* switch is in **Settings → Notifications**.

**Choosing the page you are on**: picking a page in the sidebar (or the Go menu, the launcher, or the More tab on the iPhone) while a project, client, note or task is pushed on it goes back to that page's top level, as tapping the same item in any navigation does.

**The window's toolbar** (Mac and iPad) has the same buttons on every page, none of them repeated on the page itself: **Settings** and **Sync** (it spins while a sync runs) side by side at the leading end, beside the Back button when there is one, and **New task** at the trailing end. At the bottom of the Mac's sidebar, a status line says *Last synced 5 minutes ago* (*Syncing…* while one runs) above the agent status, which only appears when something is wrong (*pm agent offline* or *API not reachable*); click the sync line to sync now. When this build is older than the newest release on GitHub, *Update available: 2026.12.092* sits between them (More on the iPhone, the same line on the iPad); it opens the release, and so do the *Latest release* line under Settings → About and the *Update* line in the launcher's empty state. A development build is never called out of date (`BuildStatus`, `PM/Core/ReleaseStatus.swift`; the server reads the release, see [operations.md](operations.md#releases)). **Search** (a magnifier, beside New task on the Mac; a field at the top of the iPad's sidebar) opens the launcher, with its shortcut (⌘K by default) in the tooltip. Click a section's name (Overview, Data, Workflows, System) to fold it away or bring it back; which sections are folded is saved with you at the server (`/v1/preferences`), so the web app's sidebar and your other devices match. Buttons and rows light up under the pointer. A page's own controls are in the toolbar too on the Mac, between Settings and New task, not in its title row: **Today** has *Combined | Separate* and `‹ Today ›` (one native grouped control, as Calendar's, not three separate buttons) (the plan's buttons, *Plan my day* and the rest, stay in its title row), and **Plan** has *Day | Week* and `‹ Today ›` (one native grouped control, as Calendar's, not three separate buttons) (the plan's own **Approve & book** (⌘↩), **Save**, **Undo**, **Re-run**, **Unbook** and **Discard** buttons are in the plan's title row, right-aligned beside *Plan* and the day, not in the toolbar; on the iPhone and iPad they stay in the plan's header); **Upcoming** has *List | Calendar* and *All | Tasks | Events* (on the calendar, `‹ Today ›` for the month is in the toolbar too); **Tasks** has the status and source menus (one capsule) and the Focus target and Stale hourglass (a second; open tasks with no activity for the **Stale after** days in Settings → Tasks, stalest first), centred like Upcoming's, with a **Filter tasks** box in a row under the title (the same box Projects has; on the iPhone and iPad too); **Projects** and **Clients** have **Add project** and **Add client** in their title rows; **Notes** has **Record meeting** and **New note** in its title row; a project's page has its task-state menu, **Edit** and a **⋯** menu with **Delete**; a client's page has **Edit**, **Week's summary** (a sheet with the same text the web app's Summary tab shows, with a 7, 14 or 30 day look back and **Copy as markdown**: done, in progress, waiting, coming up, and one line on the retainer's hours when Biz could be read) and **Copy the week's summary**; **Meeting** has its **Record meeting** button beside **Start meeting note**, in the form; and an open task's, event's or pull request's pane has a **panel button** (the sidebar icon, with the panel on the right) last in the toolbar, a gap after Search and New task, which closes it (so does Esc); on the iPad it is at the end of the pane's own bar. The iPhone and iPad keep these in the page's title row.

**The app**: everything the web app shows, in a Linear-style layout (sidebar, dense task lines, status and priority icons, the
open task beside the list; close it with the panel button at the end of the toolbar, or Esc). The icons are Lucide's, the same as the web app's. **Settings → Tasks → Open a task** (Mac and iPad) chooses where a task opens: *In a sidebar* (the default: beside the list, which stays where it is) or *As a page* (it is pushed onto the page it was opened from, and the system's Back button, or Esc, returns to it; every Back in the apps is that standard button). On the Mac a two-finger swipe to the right over a pushed page goes back too, as in Safari and Finder: a small rounded square with a back arrow slides in from the left edge while you swipe, turns dark once you have gone far enough, and letting go then goes back (let go sooner and it slides away). The iPhone and iPad already have the system's edge swipe. Choosing a page in the sidebar closes the open task. Tap a group's heading (Overdue, Focus and so on) to fold its tasks away or bring them back. On Today, the day's own tasks have no heading (the day is named above the list, and the same goes for any other day you look at), and Tomorrow starts folded. Needs Me (in the sidebar's **Work** section, after Today, with a red count; on the iPhone it is the second tab of the tab bar, with the count as its badge, and Tasks moves to More while it is there; and listed only while something is waiting on you: agents waiting on you (a question or approval pending, or idle until you reply: the row says *Agent needs you*, *Agent asked you* (its last message ends on a question) or *Agent idle · 2h*, and a thread whose agent waits on a command it started shows *Agent waiting on a process*, and one that watches its pull request for checks and reviews shows *Agent watching its pull request*; neither is listed), pull requests to fix, pull requests you were asked to review (they open at GitHub), tasks assigned to you, follow-ups that have come due, overdue tasks and tasks in review, in that order, each task once, under a heading per reason; the web app's page, from `GET /attention`; the launcher's *Go to* offers it, its empty state lists *Review requested* and *In review*, and *Go → Needs Me* opens it when there is something to show), Pages: Today (what is overdue or planned or due today and tomorrow, with the day's calendar events among the tasks, each a taller row in its calendar's color (tap it to open its details: calendar, date, time, place, guests and the invitation's text, in the same sidebar a task opens in, or a sheet on the iPhone) (an event with a join link has its **Join** button and does not print the link) (a faint wash and an edge) whose icon, title and time line up with a task's status circle, title and chips: all-day events first, then tasks with no time (late and important first), then everything with a time by the clock, which includes a task that has a block in the day's plan (no row shows its time: where it sits says it, and no row has a chip for the day it is planned for, since the list is by day); a late task has a red edge and tint, an important one (Focus, Urgent or High priority) an amber one, with a tag saying which; `‹ Today ›` in the window's toolbar (under the title on the iPhone and iPad) looks at another day, and the page is on today again whenever it is opened or ⌘T is pressed; the page is named for its day (*Today*, *Tomorrow*, *Yesterday*, each with its date, *Mon, Dec 15*, smaller beside it; else just the date) with the plan's status under the name on every day (*Booked: 3h across 3 blocks*, or *Not planned*), so the bar is as tall on all of them; the page the app opens on; a day that has a plan is laid out **Combined** by default (Mac and iPad, a *Combined | Separate* switch in the toolbar beside `‹ Today ›`, remembered on the device; the iPhone keeps one column): two equal columns, the day's tasks on the left and the plan's blocks on the right, each task beside its own block (a project's block spans the rows of its tasks, and says *Client - Project* where the tasks, which no longer show their client and project, do not; tap it to open that project), with the day's events across both (and, when nothing on your calendar says lunch, the lunch the plan kept clear, dashed; click it to change when and for how long, in **Settings → Planning → Lunch**), all-day events and the tasks with no block first, then everything by the clock, with a quiet *Free 1h* line, and its time, for each stretch of the working day with nothing in it (**Settings → Planning → Today → Show free time**, on by default, with the planning settings so it follows you across devices; no event that blocks time, block or lunch; on today only what is still ahead, gaps under 15 minutes left out; one line tall whatever the time it stands for); in the combined view **Plan my day** / **Review plan** / **Re-plan** / **Open plan** are in the title row, at its right; a day with no plan, and a past day, show the Separate layout (the switch is off). **Separate** is the list of tasks alone (the day's events are not among them) with, on the Mac and iPad, a sidebar beside it that shows the day's plan, the day's **Events** (the iPhone keeps them among its tasks), with **Plan my day** or, once there is a plan, **Review plan** and **Re-plan**, then the day's **Schedule**: the plan's blocks with the events already on your calendar (not the ones pm booked) among them by time, greyed and not tappable, and on the iPhone the same sits above the list), In Progress (with today's plan; Active projects start folded), Plan, End of Day (what got done today and what is still open from today's plan or due dates, each ticked to be carried to the next working day with **Carry**; **Plan** or **Open plan** goes to that day's plan), Upcoming (a **List** of what is overdue, today, tomorrow and later, or a **Calendar** month with a day's tasks and events listed below it; the arrows and **Today** move between months; **All | Tasks | Events** chooses between tasks and the events on your planning calendars, in both; on the calendar a past day is a little greyed and, when tasks were finished on it, says how many and lists them under **Completed**), Tasks (filters and search, with GitHub, ClickUp, Linear and Jira tasks; **New task** makes an issue or task at GitHub, ClickUp or Linear, with a **Today** button beside the due date), Projects (the active ones unless you pick Paused, Done or All beside the search box; a client menu beside it narrows them to one client, as `?client=<slug>` does on the web page),
Usage (under **System**: what agents used and the estimated cost by day, week or month, Claude's limits (each window with its pace, like a retainer's), and by model, client and task; the last read of the logs, with a warning when lines could not be read; a client's page shows its last 90 days; see [usage](usage.md)), Clients (**Add client** in its title row; a status menu under it lists the active clients unless you pick paused, done or all, and **Edit** on a client sets its status like a project's; each client with a retainer shows under its name the hours used out of the total, a slim bar with the pace line across it and a chip for behind, on track or ahead of pace, read from Biz in the background so the list draws first (`seferpm://retainers` still opens Clients; pm also tells you about an overrun or under-use as a **Retainers** notification, see [notifications](notifications.md)); with the week's summary; **Edit** on a client's page changes its name, its color (swatches, any color, or a hex code), **Planned on**: the weekdays, and halves of the day, its work is planned on, which the planner prefers but does not insist on (see [planning](planning.md#client-rhythm)), and a **Retainer** (hours a week, month or quarter); a client with a retainer shows its page a **Retainer** bar with the unarchived time logged in Biz, the share used and its pace, see [accounts](accounts.md#retainers-and-the-time-logged-in-biz)), Connections (last under **System**: a **Sources | Accounts** switch under the title. *Sources*: how each source last synced, with **Sync now** (the sidebar's Sync button shows a sync running), and on Linear's row **Projects and Initiatives**, a page of its own with Linear's projects and initiatives and which pm projects and clients are tied to them, to create a project or client from one. Its **Limits** section (first) shows each connected workspace's plan and, on the Free plan, how many issues are open against Linear's 250 (a bar, *48 left*, *At the limit*), with Linear's other resource limits folded under it (SDC-222). *Accounts*: the connected accounts; `seferpm://sources` and `seferpm://accounts` open each tab), Onboard Client and New Meeting (buttons on the Clients and Notes pages, also **Onboard Client** and **New Meeting** in the launcher's *Create*; they keep Clients or Notes selected in the sidebar). Onboard Client sets up a new client, its Linear initiative and a first project, or a new project, made in Linear and in pm, for a client that is already a Linear initiative; either can also make a private GitHub repository for the project, in your account or an organization you pick, which the project then follows, and a project's own form has **New repository…** beside its GitHub repositories; New Meeting asks for a client and project and starts a note for the meeting and opens it; on the Mac its **Record meeting** button instead opens the Record sheet for that client or project and title, to record and transcribe the call; the date is for the note, a recording starts now). On the Mac the two pages sit on the page's own background, like the rest of the app. The Accounts tab shows each account's status, with **Check**, **Enable**/**Disable** and a trash button to delete it; **Reconnect**, and an Enable that finds the account no longer works, open the web app's Connections page in the browser, since a provider's sign-in comes back to the web app (connect Jira on the web app with a site, an email and an API token). On a task: start, done, reopen, **Close as not planned** (closes it at GitHub as not planned, or cancels it in ClickUp, Linear or Jira), **Delete task…** (More menu on the task's page and sidebar, and the right-click menu on a task: it asks first, then deletes the task at Linear, ClickUp or Jira and from pm for good; a GitHub issue cannot be deleted, so it only has Close as not planned, and neither can a pull request), focus, plan for a day, and
launch (start an agent, a new agent, **Research with AI** for a task that is not code (the AI looks it up on the web and comments the answer on the task, mentioning you, then moves it to In Review; a comment of yours that starts with `/ai`, `@ai`, `/agent`, `/bot` or `/pm`, on the task's page or at its source, asks it more: the **Comment** button's tooltip says so), terminal, editor, copy prompt; **Due date** changes a ClickUp, Linear or Jira task's due date at its source: today, tomorrow, next Monday, in a week, any day, or remove it; a project with several folders asks which to use first). A task's page starts with three lines (the web page does the same): its title with its status at the end; then its due date, when it was last updated and, if it has been started, when, with its client and project chips at the end, which open that client's or project's page (as they do on the web); then the buttons. After them come the **Pull requests** (when there are any), the **Agents**, the description, the comments (folded until there are any; each has a **⋯** menu, SDC-219: **Start an agent from this comment** (a new agent thread on the task with the comment in its prompt), **New task from this comment…** and **New subtask from this comment…**, the New task form started with the comment's text; the launcher has no command for it, since it needs a comment chosen), the subtasks and the notes (with nothing under their heading until there is one). A task's own pull request status is not in the top part: the pull requests section shows it, and the task's source (GitHub, ClickUp, Linear or Jira) and its id sit at the bottom of the page, with, on the Mac, the project's folders at the other end of that line (each as its own name with a button that copies the whole path; the web page does the same). **Copy branch name** is in the More menu (the web page does the same). Beside the due date, in small text, the task says when it was last updated and, if it has been started, when (Linear gives a start day). With room, the buttons sit on one row with **Open in terminal**, **Open in editor** and **Copy as prompt** as icon-only buttons at the end (a terminal icon, since the terminal is whichever you chose in Settings → Apps and Agents); in a narrow pane or on an iPhone they wrap and those three move into **More**, which never repeats a button the page already has (no Start, Mark done, Focus, Start Agent, due date or pull-request actions). **Mark done** is an outlined green button with a check; once a task is done it is replaced by a solid green **Done · Dec 10** badge (a state, not a button) beside **Reopen**, the **due date** sits directly under the title as an outlined button you click to change or remove it (*Due today* with a chevron, in the text color, red once late; a dashed *Set a due date* when there is none; where pm cannot change it, as on GitHub, the day shows without the chevron), the description is edited after **Edit** (the pencil; GitHub, ClickUp and Linear tasks), and **Move to project** in the More menu moves a Linear task to another project that follows Linear. **Add subtask…** (in the More menu, and **Add subtask** beside the *Subtasks* heading) makes a subtask under a GitHub, ClickUp or Linear task, at that source and in the parent's repository, list or team and project (the New task form with a *Subtask of* line in place of the client, project and place; GitHub subtasks have no due date), and **Make a subtask of…** turns the task into a subtask of another open task of the same source and project (Jira keeps subtasks as an issue type of their own, so it has neither). A task with a pull request shows where it stands (CI, review, open comments, merge conflicts: only the problems on a task line, everything in the task's **Pull requests** section, the first on its page; the web page does the same) and, in that section (which lists every pull request the task has: the task itself when it is one, the ones its agents opened and the ones that name it), offers **Re-run failed checks**, **Fix CI with an agent**, **Address review comments with an agent** and **Copy follow-up prompt**, each enabled only when there is something to do. A GitHub pull request's link (its number in the Pull requests section, on a row's pull-request icon, and on an agent run) opens what GitHub says about it instead of leaving pm: beside the page on the Mac and iPad (in the pane a task opens in, closed by the panel button; closing it brings the task back; on a task opened as a page it opens in a pane of its own). A pull request belongs to the page it was opened on: going to another page closes it, a sheet on the iPhone. It shows its state (Draft, Open, Merged or Closed), who opened it and when, its branch, size and labels, how its checks stand (each one listed, failing first, with a link to its run), its reviewers and who has not answered, the open review comments and its description, with **Open on GitHub** at the end. It is read when it opens, with the task's account; pm reads only GitHub's pull requests live, so a Bitbucket one still opens in the browser. The web app does the same in a pane down the right-hand side (a sheet from the bottom on a narrow screen). The Plan page does what the web one does: with no plan yet it is a form laid out like Meeting and the others (a small month first, with the chosen day, or the whole week in Week mode, in the accent color: tap a day to plan another one; then what to keep in mind, *Plan by*, then **Plan my day with AI** or **Plan without AI**, which are disabled, with a note, for a day before today or a week that is over; a past plan cannot be re-run or revised either); then day or week, the calendar
beside the blocks, pick project or task, move or resize a block (its length is right-aligned beside the − + buttons, so it does not shift as it changes), drag a block up or down on the calendar to move it (on iPhone and iPad, press and hold a moment first; drag a block's top or bottom edge to change when it starts or ends, the other edge staying; it snaps to five minutes; over a meeting or outside working hours it is outlined in amber and allowed, as it is over another block; only running past midnight is refused, in red). A small grip marks each edge, **lock** a block (the **Lock** button on its row, saved at once) so a re-run keeps it where it is, the *Ask AI to change the plan* box at the top of *Blocks*, remove or add one, click a calendar event to ignore it, **Re-run** to plan again with that, ask the AI to revise, then **Approve & book** (⌘↩), or unbook or discard. Events marked Free are drawn as dashed outlines over the plan (work can go over them), the time kept clear for lunch is shown the same way, and **Rules this plan follows** lists every rule in force.

**Projects**: a project's page shows its client and every place it lives at its sources (its GitHub and Bitbucket repositories, ClickUp lists, Linear teams and projects, Jira projects), each as a chip with the source's logo that opens it (ClickUp and Linear in their own app when it is installed), as the web page does; a client's page shows the same for its active projects, each link naming its project when there are several. **Add project** on the Projects page, and **Edit** and **Delete** on a project's page (on the Mac, iPhone and iPad). The
form is laid out in the same sections as the web one's **Settings** tab. *General*: client, name, description, status. *Code and agents*: the
folders on your Mac (one row each, with **Choose…** to browse on the Mac; typed on iPhone and iPad), agent app, pull request behaviour, **Merge when done** (off unless turned on), **Move to In Review when merged** (off unless turned on; needs Merge when done; Linear, ClickUp and Jira move the task to their In Review status once its pull request is merged), standing instructions for the AI, base branch,
and the T3 Code provider and model. *Task sources*: only the sources the project already reads from (any with a place followed or an account chosen), each under its logo with a **Remove** button, and an **Add a source** menu for the rest (the web form is the same); only-my-tasks shows once there is one. Each source has the
places it follows shown as chips and **Choose…** / **Add more…** opening a searchable list of what your connected accounts can see (tap
a row to follow it or stop following it; type anything the list lacks, such as a team key `ENG`, a Jira project key `WEB` or a link, and add it as it is; for Bitbucket the list is repositories (`workspace/repo`), and the task's menus offer no start, finish or close for a Bitbucket task, since pm only reads it; **Refresh** reloads the list) and
an **Account** menu to pin the source to one connected account (any, by default). **Settings** also has the app each type of agent uses: coding agents, for Start Agent (T3 Code, Claude Code or Codex), and research agents, for Research with AI (Claude); a project's form can override either.

**Notes**: the **Notes** page (under **Library** in the sidebar; under **More** on iPhone) lists the notes you write in pm, newest first, and a
client's, project's or task's page lists its own (a task's notes show on its project and client too), each with **New note**.
A note is tied to a task, a project, a client or nothing; the **Tied to** menu under its title changes that (Standalone, a
client, or a client's project; a note is tied to a task from that task's page), and its file on your Mac moves to match. A note opens as its Markdown source, lightly highlighted
(headings, emphasis, code, links, list markers), with an eye button at the top that switches between writing and the preview (the same eye is in New task, in the tasks AI proposes, and where a task's description or a comment is written); it saves a second after you stop typing. If
it changed somewhere else in the meantime (the web app, or its file on your Mac) you're asked to **Use theirs** or **Keep mine**.
Highlight text and choose **Make tasks with AI** (the toolbar button, or the text's context menu; with nothing highlighted the toolbar button uses the whole note, however long; AI finds every task once, and the ones under **Action items** come first): `pm agent` asks the AI, and
you review what it suggests, in one compact sheet (the project and, in small grey text, the place along the top; a card per task with its tick, title, description with its own eye, a due date chip and a **Somewhere else** chip that gives it its own project and place; **⌘↩** makes them) before the tasks are made at GitHub, ClickUp or Linear. See
[Notes written in pm](sources.md) for how they sync with `~/.pm/notes` on your Mac.

**Markdown reading** (SDC-216): every Markdown text (a description, a comment, a note's preview, a pull request's body) is read by the same view, `MarkdownView`, and every editor's eye shows it through the same `MarkdownPreview` (with "Nothing written yet." for an empty text), so a change to how Markdown looks is made once. The web app does the same with `Markdown` and `MarkdownPreview`. Beyond headings, lists, checklists, quotes, links and pictures, both read: **tables** (GitHub's pipe tables, with `:--`, `:-:` and `--:` column alignment, inline formatting in a cell and `\|` for a pipe; drawn as a grid in a rounded box with a quiet header and hairlines, the cells wrapping on the Mac and iPhone, a wide table scrolling sideways on the web); **alerts** (a quote whose first line is `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` or `[!CAUTION]` is a callout with a colored edge and its kind as a title); and **fenced code** with its language at the corner and a button that copies it. The web app also reads footnotes and bare-address links (GitHub's flavour); the apps show those as written.

**Pictures in Markdown**: paste a picture into a note's or a description's text (a screenshot, or an image file copied in Finder; on iPhone and iPad the **Paste** in the text's menu) and it is shrunk
(longest side 1600 pt, JPEG, or PNG when it has transparency), kept by pm and written into the text as `![image](address)`. A picture on a line of its own in any
Markdown (`![alt](address)`, or just the address of one) shows as a thumbnail; tap it to see the whole picture (as large as the window allows), pinch to zoom, and **Open the original** from there. When the text has more than one picture, the lightbox steps between them (arrows at its sides, a swipe, or the left and right keys, with "2 of 3" at the top); a task's screenshots, which come from several places, are one gallery. The web app's lightbox does the same. One that cannot be loaded (behind another
system's sign-in) shows as a link. The web app does the same, and also takes pictures dropped into the editor.

A picture that lives in **Linear's own storage** (`https://uploads.linear.app/...`, what Linear makes of a picture pasted into an issue there, or re-hosts from an address) is private to Linear, so the apps
do not ask Linear for it themselves: pm reads it with your connected Linear account (`GET /linear-images?url=`) and hands it on. The text keeps Linear's address; only the drawing goes through pm. Without a connected Linear account it shows as a link.

A picture **committed to a GitHub repository** (`https://github.com/<owner>/<repo>/blob/<sha>/shot.png?raw=true`, how an agent links the screenshots it adds to its pull request) is the same story in a private repository: GitHub answers a plain request with its sign-in page, which only a browser signed in to GitHub gets past. So the apps ask pm (`GET /github-images?url=`), which reads the file with your connected GitHub accounts (the contents API) and hands it on as a picture (PNG, JPEG, GIF or WebP only). If that fails (no account can read it, or it is in a public repository) the app asks GitHub for the address itself. The web app's browser still loads it directly.

**A task's page** (SDC-179) is laid out like Linear's issue: the title (SDC-206: **Edit title…** in the More menu opens a small sheet with the title in a field; **Save**, on only for a title that is different and not empty, changes it at GitHub, ClickUp, Linear or Jira; the web page does the same, as does `PATCH /v1/tasks/:id {"title": "..."}`) and its buttons (*Mark done*, *Focus*, the terminal, editor and copy-prompt icons, **More**), then the description (no heading: a pencil at its end edits it, and a task with none offers **Add a description**), the subtasks, the pull requests, the agents, the notes and the comments. Its properties (status, priority, due day, plan, client, project, who it is for, estimate (SDC-228, SDC-238: one small chip, as New Task has it, saying *None* until a size is chosen (the row's label already says Estimate), whose menu has **XS** 15 minutes, **S** 45, **M** 60, **L** 120 and **XL** 240, and *No estimate* once one is chosen; pm's own, nothing is written at the source, and the planner books a block of that length; a length that is no size, such as the source's, is the chip's text; a finished task shows it as text), when it was updated and started, its source and id, and the project's folders on this Mac) are labelled rows, and a row with nothing to say is left out. With room (a page 760 pt wide or more: a full page on the Mac, an iPad in landscape) they stand in a column beside the text (no heading), as the web's do, in two groups: status, due day, client, project and when it changed, then the rest in grey; without it (the pane beside a list, an iPhone) a line under the title says the status, the due day (a menu), the client and the project, and the rest come last under **Details**. The **Priority** property (SDC-233) is a menu on ClickUp, Linear and Jira tasks (*Urgent*, *High*, *Medium*, *Low* and, except on Jira, *None*, each with its icon; *No priority* when it has none), and the More menu has the same under **Priority**; the web page does the same. GitHub, Bitbucket and notes tasks show their priority (if any) as text. A subtask (SDC-227) says what it is part of: a *Subtask of …* line above its title, a *Part of* row in its properties and, in a list, a *Part of …* chip, each linking to the parent task when pm holds it (plain text when the parent is only at the source); the parent's own page leaves the chip off its subtasks, and the web page does the same. A task with no subtasks shows only a quiet **Add subtask**; **Follow up** (including *Re-run failed checks*) is one menu at the end of the *Pull requests* heading; the Agents heading has one split button, **Code** or **Research** (whichever was last started on the task, else on its project, else **Code** where the project has a folder; filled while the task has no agent, quiet once it has one, when **Code** starts another), with the other type and **Add existing thread…** in its arrow's menu. **Mark done** on a task's page (SDC-202) closes the task and takes you to Today, with a message saying it was marked done and an **Undo** (the web page does the same); marking it done from a list leaves you where you are. The launcher is not affected: it lists tasks and opens them, and the page's actions were already there.

**Leaving a list** (SDC-236): when a change takes a task off the page it is on (done, snoozed, planned for another day, moved), its row fades out and the rows below slide up, instead of the list jumping (`rowsLeaving` in `TaskViews.swift`; nothing moves with Reduce Motion). The web app does the same (`useLeaving` and `TaskRows` in `web/components`): only a task you just changed folds away, so a list that is replaced by a filter or another page swaps as before.

**Select mode** (SDC-232): a task list with more than one open task has a quiet **Select** button at its top right. It puts a checkbox on each row (a tap ticks it instead of opening the task) and floats a bar over the page, above the banner, with the count, **Select all** / **Select none**, **Cancel** and the actions: **Plan** (today, tomorrow, next Monday, in a week, a day to pick, or clear the plan), **Snooze**, **Focus** (**Remove focus** when every ticked task is focused), **Priority** (ClickUp, Linear and Jira tasks; asks first), **Waiting…** (who and a follow-up day, in a sheet), **Move…** (the projects that follow Linear, by client; asks first) and **Mark done** (asks first: it closes each task at its source). One request, `POST /v1/tasks/batch`, changes them; the banner says how many went through and names the first task a source refused and why (`results` has each), and offers **Undo** for plan, snooze, focus and done (a priority, waiting and a move are written at the source and cannot be taken back). The tasks that were refused stay ticked; when all went through select mode ends, and so does moving to another page. An action only takes the ticked tasks it applies to (a finished task cannot be snoozed, a pull request cannot be marked done). The web app does the same (`web/components/BulkBar.js`), and so does the `update_tasks` MCP tool; the `pm` command line leaves it to the apps. The launcher is not affected: selection belongs to a list on screen, and its commands already act on one task.

**Pull requests** on a task's page: each is one row, its state (a colored icon and *Open*, *Merged* or *Closed*), its number, where its checks and review stand (open ones), when pm last looked, and an icon button that opens it where it lives (a thread asked for more after its first pull request merged makes follow-up ones: every one is listed, newest first, SDC-237); under it, small thumbnails of the screenshots in its description. **Agents** come next: each agent is one row (what it is doing, when pm last looked, and quiet icon buttons at its end: message, skill, disconnect where it applies, and open in T3 Code), without the thread's title, since it is nearly always the task's own, and without its pull request, which is in the section above; the screenshots it sent in its thread are thumbnails under it. **Notes** appear there only once the task has one (a note or a recording made from a task is rare): a plain heading with a quiet **+** at its end, like Subtasks and Comments, and the notes in a bordered box. Until then **New note…** and, on the Mac, **Record meeting…** are in the task's **More** menu (and its right-click menu). **Comments** is folded away until the task has one (a chevron opens it; once it has comments it opens by itself): a GitHub, ClickUp or Linear task (and a GitHub pull request) shows its comments under the description, oldest first, each with who wrote it, when (a link to it at the source where there is one) and its text as Markdown, pictures included. A comment the AI posted (research and its replies; pm posts them with your account, so the source names you, and tells them apart by the line they end with) is set apart so it is not taken for yours (SDC-221): an accent border and tint, a robot in place of your picture, **AI** with an **Agent** badge in place of your name, and *via rob* to say it went out from your account, with its opening line ("The AI finished researching this task…", and the mention before it) left out since the style already says it (`by_ai` on `GET /v1/tasks/:id/comments`; a comment that only quotes one is not marked). Below them is a box to write one, the same Markdown text as the description, so a picture can be pasted in the same way; **Comment** adds it at the source, as the account pm reads the project with. They are read live from the source when the task opens, not kept by pm, so one that fails to load says why and offers **Try again**. Jira keeps comments in its own document format, which pm cannot write as Markdown, so its tasks have none (the same as descriptions). ClickUp keeps comments as plain text, so Markdown written there is shown as written, and pictures only as links. The web app does the same (`GET` and `POST /v1/tasks/:id/comments`, and the `list_task_comments` and `add_task_comment` MCP tools); the `pm` command line leaves comments to the apps.

**Screenshots**: a task whose agent worked on a front-facing change shows its screenshots as small thumbnails: under each pull request (the ones in its description) and under each agent (the ones it sent in its thread). The prompt asks the agent to include a few: in the pull request's description when it opens one, otherwise in its last reply as Markdown images with absolute file paths (`![what it shows](/abs/path/shot.png)`). With no pull request, `pm agent` finds those images in the thread's messages after your latest one (`t3 thread show`), once the agent has stopped, and keeps each file (up to eight, 5 MB each) as a picture in pm. With one, pm reads the pull request's description from GitHub when the task opens (GitHub signs a private repository's pictures for a few minutes, so they are not kept). Each shows as a small thumbnail, side by side as many as fit the width, and opens larger on a tap (a row's pictures are one gallery). `GET /tasks/:id/pictures`; the web app does the same, and the `pm` command line leaves screenshots to the apps.

A note tied to a client also shows that client's open projects and tasks beside it (folded above it on iPhone; in the Mac's own right-hand sidebar, which the **panel button** at the end of the toolbar shows and hides, and which remembers which), or just its project's when it is tied to a project. Tap a task to open it (on the Mac it opens in that sidebar, with **Close** back to the list); **New task** there makes one without leaving the note, and it joins the list. On the Mac, **right-click** a task there for the same actions as on any task row: start, mark done, close as not planned, focus, plan for a day, due date, move to a project, start an agent, open in the terminal or the editor, copy as prompt, and open at its source.

**Search**: the search box on the Notes page (web, Mac, iPhone and iPad) keeps the notes whose title, text, client or project has what you typed.

**Sync status**: the Notes page has a bar under its title saying how the copy on your Mac is doing: in step, *N notes waiting for
your Mac*, *the last sync failed* (with why), or *pm agent isn't running*. **Sync now** asks `pm agent` to sync straight away
and shows what came of it (pull down on the list to reload it). A note that is behind its file on the Mac is marked **Waiting
for Mac** in the list; an open note says *Saved · Waiting for Mac* and then *Saved · On your Mac*. A note the agent kept when it
changed on both sides is marked **Conflict copy**, with a note on what to do about it. Saving to pm itself is shown as before
(*Saving…*, *Saved*, *Not saved: …*). The iPhone and iPad have no folder of their own: their notes live in pm and reach the Mac
through the agent.

Settings (⌘,) → Planning has **Plan ahead** (plan the next working day on chosen weekdays at a time, and next week on one weekday at a time, made by the server, see [planning](planning.md#planning-ahead-automatically); a plan it made says *Planned automatically*), and which Google calendars to plan around or ignore, and which existing calendar planned events are added to; like every planning setting they are yours alone (the app is signed in as you). Not in the app yet (use the web app): creating and editing clients, connecting accounts, the other planning settings (hours, breaks, block sizes), source settings and quick links.

## Call Transcription (Mac)

Record a call in any app (Meet in a browser, Zoom, Teams, Slack huddles, ClickUp), transcribe it on this Mac and label who said what.
Nothing leaves the Mac. It records system audio (a Core Audio process tap, so no driver) and your microphone to two separate
16 kHz files, so it works with whatever call app you use. Headphones work best: with speakers the call is also picked up by your mic.

**Settings → Call Transcription** is a numbered checklist. Each step shows *Not installed*, *Installing 42%* (with Cancel), *Installed*,
*Cancelled* (Resume) or *Failed* (Retry, with the reason):

1. **Audio capture**: allow the microphone and *System audio* (macOS lists it under Privacy & Security → Screen & System Audio
   Recording). A refused permission shows a button to that page of System Settings. Below them, choose which microphone to record.
2. **Transcription engine**: [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (open source, Apple silicon), about 31 MB.
3. **Speech model**: *Fast, English (Parakeet)*, the default (about 660 MB); *Whisper small.en* (about 375 MB, about 4× slower); or
   *Whisper medium.en* (about 950 MB, slow). With Parakeet an hour's call takes about 5 to 7 minutes in all on an M-series Mac.
4. **Speaker models**: pyannote segmentation and a CAM++ voice model (about 36 MB) that tell the voices in the call apart.
5. **Test**: *Record 5 seconds and transcribe* records both sources (pm says a sentence aloud through another process so the call
   side has speech even with nothing playing; turn that off to test with a real call), shows a level meter for each, then shows
   what each side said and how many voices it found. The button stays disabled until steps 1–4 are done.

Nothing is bundled with PM.app. Everything is downloaded into `~/Library/Application Support/PM/CallTranscription/` (`bin/` and
`models/`) from URLs pinned in `PM/Mac/CallTranscription/CTCatalog.swift`. Each file's SHA-256 is checked before it is used, and the
engine's binaries must have a valid (ad hoc is fine) code signature. pm removes the quarantine flag only from files it downloaded
and verified. A download resumes where it stopped, and an install interrupted by a quit is cleared on the next launch. **Files**
shows the space used and *Remove all call transcription files*, which returns every step to *Not installed*. The tools run as
low-priority subprocesses on at most half the cores (four at most).

**Recording a meeting.** **Record meeting** is on the Notes page, in the Notes section of a client's or project's page, and, for a task, in the task's **More** menu (**Record meeting…**; so the note is tied to it), and **Start Recording a Meeting…** is in the menu bar item, so it is in reach mid-call. Inside pm, **File → New Recording…** (**⇧⌘N** by default, changeable in Settings → Keyboard Shortcuts) opens the same sheet. It is disabled,
pointing to Settings, until steps 1–4 are done. The sheet takes a title (*Meeting with Example Co* on a client's page) and, on the Notes
page, what the note is for in two steps: **Client** (*Standalone* by default) and then, once a client with projects is chosen,
**Project** (*No project* by default). **New note** on the Notes page asks for the same two steps (on a client's or project's page the
note is already tied to it); this picker is the same on the Mac, iPhone and iPad. Choosing a client changes an untouched title to *Meeting with* that client. Before your first recording it reminds you to tell everyone on the call (recording laws vary). While it
records, the bottom of the sidebar shows a red dot, the time, a level meter for your mic and one for the call, **Pause** and **Stop**
(also in the menu bar item). A paused stretch is left out of the audio, and the times in the transcript allow for it.

Each recording gets its own folder in the notes, inside the folders its client and project give it, with two notes:

- **Notes.md**, yours: it starts with the meeting's heading, *Attendees*, *Notes* and *Action items*, and pm never writes to it.
  It opens as soon as you start recording, with the transcript beside it, so you can jot things down during the call.
- **Transcript.md**, pm's: it fills in as the call goes. PM splits the recording into chunks of about a minute and a half (cut at the first
  quiet moment after 90 seconds, and by 150) and transcribes each one in the background while you talk. On this Mac a minute and a half of
  call takes about 12 seconds to transcribe, so the transcript trails the conversation by roughly two minutes, and when you stop only the
  last chunk is left: the transcript is finished within about 15 seconds, even after an hour-long call. The transcript beside your notes
  scrolls to follow the new text, unless you have scrolled up to read.

```
Acme Co/Site rebuild/Meeting with Acme Co 2026-12-11/
  Notes.md
  Transcript.md
```

Beside Notes.md the transcript can be selected across as many paragraphs as you like and copied, or right-click → **Make tasks with AI**
to turn the highlighted part into tasks (in the notes' project). The client's or project's open tasks are in the right-hand sidebar. The transcript follows along while recording, with a red *Live* mark and **Open** to go to it.
The transcript note itself links back to the notes. **Open notes** in the sidebar's recording panel goes to the notes. If you do
edit Transcript.md during the call: what you add after the transcript or above the *Recording since* line is kept, and a speaker
you rename mid-call stays renamed, but edits inside the transcript only get new lines added at the end. **Delete** on either note of a meeting asks what to delete: **Delete notes**, **Delete transcript** or **Delete both**. Deleting the
transcript also ends the meeting: a recording still going is stopped and a transcription still running is dropped, and the audio is
thrown away (the dialog says so when that applies). Deleting only the notes leaves the transcript, and the meeting, running. A second
meeting with the
same title on the same day gets "… 2". Recordings made before this change are a single note, as they were.

When it is done, Transcript.md reads:

```markdown
# Meeting with Example Co, 11 Dec 2026 · Transcript

*Recorded 10:02–10:47 · 3 speakers*

**Alex Morgan** (10:02): Thanks everyone for joining…

**Speaker 1** (10:03): Happy to be here…
```

Everything from your mic is labelled with your name from your pm account (first and last name, set under Account settings on
the web, read from `GET /v1/me`), or **You** when the account has no name or the app uses the shared access token. The call's voices are **Speaker 1, 2, 3…**, numbered in the order they first speak. A line from
your mic that just repeats the call at the same moment (the call coming out of speakers) is dropped. Speakers keep their numbers
from chunk to chunk: PM keeps a short sample (up to 10 s) of each voice in the meeting and puts the samples in front of each new chunk
before telling the voices apart, so it recognises who is who. If pm quits partway, it carries on at the next launch from the kept
audio (the chunk that was open is recovered too, see *Keeping a recording safe*). Audio is kept no longer than it is needed: each chunk's audio is deleted as soon as it
is transcribed, and the few seconds of voice samples with the rest of the meeting's folder when the note is finished, unless **Keep
recordings** (Settings → Call Transcription → Recording) is set to 1, 7 or 30 days (then the whole meeting's audio is kept that long,
and deleted when pm next starts or finishes a meeting after that). A chunk that fails to transcribe is named at the end of the note. If
the note itself cannot be saved (offline, signed out), the audio is kept for 7 days so it can be recovered, then deleted. Anything
else left in the recordings folder (a Settings test, a folder with no meeting in it) is deleted after an hour. A meeting recording
or being transcribed is never cleaned up. Nothing is ever sent anywhere: the AI features get the transcript, not the audio.

**Keeping a recording safe.** Notes and recordings are what pm must not lose, so the Mac app is built to carry on through trouble:

- *A crash or force quit.* The recording is cut into chunks (about a minute and a half each) and each is closed, saved and transcribed as it
  ends. The chunk that was open when pm ended has all its audio on disk but a header that says it is empty (a WAV's sizes are written when it
  is closed); at the next launch pm sets the header from the file's size, so at most the last fraction of a second is lost, then finishes
  the meeting. A toast says *pm closed while recording…*. **Quit** while recording asks first (**Keep Recording** / **Stop and Quit**) and
  stops cleanly; a shutdown or logout stops it without asking. A restart is a quit: `kill` and `pkill` (SIGTERM, SIGHUP) ask the same
  question, and `make install-mac` and `make run` ask pm to quit (`apple/scripts/quit_mac.sh`) and, if you keep the recording,
  leave the running copy alone instead of replacing it.
- *Two tracks, in step.* The mic and the call move to their next chunk together: if the files for the next chunk cannot both be made, neither
  moves and the current chunk keeps going.
- *The microphone and system audio.* One queue drives the mic engine, so a device change (AirPods, a headset, the Mac waking) cannot race
  with stopping it; if it cannot restart it is tried again every few seconds. The call's tap is built again when the default output
  changes and after wake. A mic that delivers nothing for 10 s is restarted. The recording panel names whatever is wrong (*The microphone
  stopped; trying again…*, *Could not save audio to disk…*, *The disk is almost full*), and recording does not start with under 500 MB free.
  While recording, pm tells macOS not to nap it or end it suddenly.
- *pm unreachable.* Recording never depends on pm. If the server is offline, restarting or signed out while the transcript fills in, the work
  waits, in order, and retries (5 s, 10 s, 20 s, 40 s, then every minute, for about half an hour) with *Waiting for pm…* in the panel. Only then
  does the meeting fail, and one that failed because pm was unreachable is tried again at the next launch while its audio is kept.
- *A flaky connection.* Reading from pm (a GET) is tried again, up to twice, when the connection drops or times out (the Mac has just woken,
  pm is restarting) or pm answers 429 (too many requests) or its proxy 502, 503 or 504 (waiting as long as `Retry-After` says, up to 5 s). A call that changes something is
  only repeated when the connection was refused, which means it never arrived, so nothing is done twice. A screen that goes away mid-request
  no longer shows as "pm is not reachable".
- *Files that can't be read.* `job.json` reads from any version of pm (only the id and start are needed). A meeting folder that holds audio
  but whose job cannot be read is never deleted; Settings → Call Transcription → *Show in Finder* opens the folder.
- *A stuck transcription tool* (it runs `sherpa-onnx`) is stopped after 15 minutes so the chunks behind it are not held up; that chunk is
  named at the end of the note.
- *Notes.* What you type in any note is also kept on this device (Application Support → PM → NoteDrafts) 0.3 s after you stop, until pm has
  saved it. If a save fails (pm unreachable) it is tried again, 5 s, 10 s, 20 s… apart, and *Not saved* shows meanwhile. If the app
  ends first, the text comes back the next time the note opens (*Restored the changes you had not saved*), on the version it was typed
  on, so a note that changed elsewhere meanwhile shows the usual *changed somewhere else* choice instead of being overwritten. This is
  in the iPhone and iPad apps too; the web app and `pm` have their own editors and are unchanged.
- *After a crash.* The recorder logs to Console (subsystem `com.seferdesign.pm`, category `recording`), and macOS's crash and hang reports
  are saved as JSON in Application Support → PM → Diagnostics at the next launch.

**Speaker names.** After each call (Settings → Call Transcription → *Suggest speaker names with AI after each call*, on by default)
PM asks the AI connected to pm, through `pm agent`, who Speaker 1, 2… are, from how people address each other. Each guess shows as a bar
on the note: *Speaker 2 is probably **Dana*** with the line that gave it away, and **Confirm** (renames them throughout), **Change…**
or ✕ (not them). The guesses are kept on this Mac until you deal with them. Nothing happens if pm agent is offline.

**Rename speakers** on a transcript note lists each speaker other than you with a few of their lines and a name field, and replaces the label
throughout. **Suggest names with AI** asks the AI connected to pm (through `pm agent`) to guess from how people address each
other: it fills in its guesses with the line that gave each away, and you check them before renaming. It is only a suggestion.

**Add an AI summary above the transcript** (off by default) asks the same AI for a Summary, Decisions and Action items once the
transcript is saved, and puts them above a *Transcript* heading. Only the transcript is sent, never the audio. Both AI features use
`POST /notes/pm/:id/call-summary` and `POST /notes/pm/:id/speaker-names`, read with `GET /notes/pm/ai/:launch`.

**Suggesting a recording** (on by default, under *Recording* in the same settings; Mac only): while pm runs (the menu bar item keeps it
running with the window closed), it reads the next two hours of your calendar through `GET /calendar/meetings` every five minutes and,
a few minutes before a meeting with a video call (**Notify me**: 1, 2, 5 or 10 minutes before; it still offers one that began up to ten
minutes ago), posts a macOS notification with a **Record** button. macOS asks to allow notifications the first time. The call is a Google Meet or
other conference Google knows about, or a Meet, Zoom, Teams, Webex, GoTo, Whereby, Jitsi, BlueJeans, Chime or Slack huddle link in the
event's location or description. Only calendars that Planning counts are read, and an event you declined, an all-day event and events pm
booked are left out. Choosing **Record** (or the notification) opens the usual Record sheet with the event's title, a link to open the call and
the client, and project, that the meeting most likely belongs to, with the reason, for you to check or change. The place is found from names
first (a client or project named in the title scores most, then the invitation's text, then a guest's email domain such as `dana@acme.example`;
two equally likely clients give no answer), and when those say nothing clear the model that comes with Apple Intelligence is asked on this
Mac, from the same facts and your clients and projects, and its answer is checked against them. Nothing leaves the Mac for that. Each
meeting is suggested once. The iPhone, iPad, web app and `pm` do not record calls, so they do not suggest it.

Mac only: iOS can't record other apps' audio, the web can't install native tools, and the CLI is out of scope. A transcript is an
ordinary note, so it syncs to `~/.pm/notes` and shows in the web app and `pm` like any other.

## iPhone and iPad

The same app, in the same Linear look, laid out for touch (the type is a little larger, tasks take two lines, and the controls
wrap):

- **iPhone Duo opened out**: wide enough for the iPad's layout, so it starts with the sidebar, the page and the open task side by side. Hide the sidebar and it switches to the iPhone's layout below (tab bar, **More**, search and Sync in each page's toolbar, a task as a sheet); a **Show sidebar** button at the top leading corner of each tab's page brings the sidebar back. Folded, it is the iPhone layout throughout.
- **iPhone** (and the iPhone Duo folded): a tab bar with **Today**, **Plan**, **Tasks** and **More**, drawn at the tab bar's full icon size, and a separate round **+** after it that opens *New task* (a tab with iOS 27's *prominent* role, which iOS draws apart from the others; a fifth ordinary tab would push the tab bar into iOS's own More). On a project's or client's page the **+** starts the form on that project or client. Each page has a toolbar with a search item that opens the Launcher, and Today and In Progress add *Sync* (a refresh item that spins while the sync runs), as round Liquid Glass buttons floating over the page; the pages themselves have no New task or Sync buttons there. **More** ends with *Last synced …* (tap to sync) above the agent status. The Launcher is the Mac launcher:
  search tasks and projects, the day's agenda (*Plan My Day / Week / Tomorrow*, review and book today's plan), what needs you,
  focus and due tasks; tap a row to act on it. **More** is grouped like the sidebar, under **Work** (Needs Me while something needs it, In Progress, Upcoming), **Routine** (End of Day, Weekly Review), **Library** (Projects, Clients, Notes) and **System** (Agent Runs, Usage, Connections), with **Settings** last; the pages that are tabs (Today, Plan, Tasks) are not repeated. This is also the layout wherever the iPad or Duo falls back to the tabs.
  A task opens as a sheet, where every action works, including **Start Agent**: it is queued in the cloud and
  `pm agent` on your Mac starts it, so you can start work from your phone.
- **Home Screen actions**: touch and hold the PM icon (3D Touch on older phones) for **New Task**, **Today** and **Plan Day**: the first opens the New task form, the second the Today page, the third the Plan page on today's plan. They are declared in `Info.plist`, so they are there from the first install, and each opens the matching `seferpm://` link (`QuickAction`, `PM/Core/QuickActions.swift`). The Mac has no Home Screen; its menu bar item and the launcher offer New task and Plan my day.
- **Share sheet**: *PM* appears in the share sheet of any app (Safari, Mail, Notes, Messages…). Sharing text or a page opens pm on the New task form, the same one as anywhere else, with what you shared in it: the first line (a page's title) is the task's title and the rest (the text, or the page's address) its description. Pick the project and create it. If it is missing from the row, scroll to **More** and turn it on. It is the `PMShare` extension, which hands the text to the app through a `seferpm://new-task?text=…` link, since an extension has no sign-in of its own.
- **iPad**: the Mac's sidebar, page and open-task panel side by side, laid out like the Mac's: a **Search** field at the top of the sidebar that opens the launcher as a sheet, *Last synced …* (tap to sync) above the agent status (shown only when it is not good, as on the Mac), and in every page's toolbar *Settings* and *Sync* at the leading end and a **+** for *New task* at the trailing end. A project's or client's page starts the form on it.
- Sign in from the sign-in page it shows when there is no server to reach (an iPhone has no local stack): enter the server
  address, or build with `PM_DEFAULT_SERVER` set (below), and it opens pm's sign-in page in a secure sheet.
- Not on iPhone or iPad: the global shortcut, the menu bar item, and reading `~/.pm/config.json` (it signs in itself).

## Setup

```bash
cd apple
make test           # unit tests on the Mac (PM_LIVE_API=1 make test also decodes the local stack's real answers)
make test-contracts # only the decoding of the API's answers saved in contracts/ (what CI's apple job also runs, with the rest)
make run            # build Debug for the Mac and open it
make install-mac    # build Release, install /Applications/PM.app and open it (skipped if that exact version is already installed; FORCE=1 installs anyway)

cp .env.sample .env                 # then set SIMULATOR_ID (make simulators) and, for a phone, DEVICE_ID (make devices)
make test-ios                       # the unit tests in the simulator
make install-simulator              # build, install and launch in the simulator (the local stack at http://127.0.0.1:9101 just works)
make dev                            # rebuild and relaunch in the simulator whenever a file changes
make install-iphone                 # build, install and launch on your iPhone or iPad (needs a development team, below)
make beta                           # archive and upload the iPhone and iPad build to TestFlight (needs apple/.env.beta)
make send-iphone                    # build the iPhone app and serve it on your tailnet, to install from anywhere (below)
```

Xcode 27 is required. The app is signed ad hoc unless `apple/PM/LocalSigning.xcconfig` (git-ignored) sets
`DEVELOPMENT_TEAM = ABCDE12345` (your Apple Developer Team ID, needed for a physical iPhone, an iPad and TestFlight). The Mac app
is not sandboxed, because it reads `~/.pm/config.json` (what `pm login` saved).
**Set `DEVELOPMENT_TEAM` for the Mac too**: macOS keeps the permissions you grant pm (Accessibility, to read the text selected in another app;
the microphone; notifications) against the app's code signature. An ad hoc build has a new signature every time it is built, so macOS treats each
install as a different app and asks again; a build signed with your team keeps one identity, so the permissions stay. `make install-mac` and
`make build-mac` / `make run` therefore sign with the team when there is one, and say so when there is not. `make install-mac` also compares the
installed app's version (`PMVersion` in its Info.plist) with the one it would build (a release tag, or `dev-<commit>`): when they are the same and the checkout has no
uncommitted changes, it logs that it skipped the install and builds nothing; `FORCE=1 make install-mac` installs anyway. In a git worktree (where the git-ignored
`LocalSigning.xcconfig` is not copied) the scripts link the main checkout's, so a worktree's build is signed the same way.

Everything specific to you stays out of the repository. In that same git-ignored file you can name the server the iPhone offers on
its sign-in page (write the `//` as `/$()/`, since xcconfig reads `//` as a comment):

```
DEVELOPMENT_TEAM = ABCDE12345
PM_DEFAULT_SERVER = https:/$()/api.example.com
```

**TestFlight** (`make beta`) needs an App Store Connect API key: copy `apple/.env.beta.sample` to `apple/.env.beta` and fill in
`ASC_KEY_ID`, `ASC_ISSUER_ID` (and `ASC_KEY_PATH` if the `.p8` is not in `~/.appstoreconnect/private_keys/`). The app also has to
exist in App Store Connect with the bundle id `com.seferdesign.pm` (see `APP_BUNDLE_ID` in `apple/Config/Base.xcconfig`). The build
number is a UTC timestamp, so every upload is higher than the last. Downloads for the Mac outside the App Store, automatic updates and
notarization are not set up (`make install-mac` is how the Mac app is installed).

**Away from home** (`make send-iphone`): builds the iPhone and iPad app signed for development (the same Debug build as `make install-iphone`, in a folder of its own that is kept, so only what changed is compiled again: seconds, not an archive), zips it, writes an install page and
manifest, and serves them with `tailscale serve` (HTTPS with a real certificate, tailnet only, never public). On the iPhone, with
Tailscale on, open the address it prints (`https://<this-mac>.<tailnet>.ts.net:38443`), tap **Install**, and iOS installs the app over
the one already there, with no cable, no TestFlight and no waiting for processing (seconds to build, seconds to install).
Add that page to the Home Screen once and it is the same two taps every time. Needs Tailscale on the Mac with **HTTPS Certificates**
turned on (admin console, DNS), the phone registered on your developer account (a first `make install-iphone` does that), and the
Mac awake and online. Like `make install-iphone` it is a development build, so push uses the sandbox service. `OTA_PORT` (38443; the script refuses 443, so it never takes over a port something else serves) and
`OTA_LOCAL_PORT` change the ports; `OTA_BUILD=0 make send-iphone` serves the last build again (after a restart); `make
send-iphone-stop` stops serving. It does so by itself after `OTA_MINUTES` (10; 0 keeps it up), since a build is only needed for a few
minutes and is on your tailnet while it is served: each `make send-iphone` starts the time again, and once it is over the page and
the app's **Check your Mac** say the Mac is not serving a build. `make install-iphone` does this by itself when it cannot reach the phone or the install fails (not
when the build fails): it prints the address instead of just an error, and `IPHONE_FALLBACK=0` turns that off. T3 has a **Send to
iPhone over Tailscale** script for it. A development profile lasts a year, so the app stops opening then until you send a new build.
The files come from a small web server on 127.0.0.1 that `tailscale serve` puts HTTPS in front of, because the Tailscale app is
sandboxed and cannot read your folders itself.

**Told and updated from the phone**: when `make send-iphone` has the build up, it asks pm for a push to your iPhone and iPad
(`POST /v1/notifications/build`, see [notifications](notifications.md#api); it needs `pm login` and push chosen in Settings →
Notifications, and `OTA_NOTIFY=0` skips it). Tapping the notification opens iOS's install prompt straight away: tap it, then **Install**.
Settings → About also has **Builds from your Mac** (iPhone and iPad): the address the Mac serves on, which the app learns from the
first notification or you type once, with **Check your Mac** and **Install** when it has a newer build than the one running (the app
checks when it comes to the front, and the launcher says so too). A build's number is a UTC timestamp, so a bigger one is newer.
After you tap **Install** on iOS's prompt the app says *Installing build …* (it sees the Mac hand out the build, `/status.json`; a Cancel says nothing),
iOS shows the progress on the PM icon and closes PM when it is done, and the first launch of the new build says *Updated to …*.
Both only work from a build that already has this, so the first one after it is installed from the page.

**Connection**: by default the local stack's API, `http://127.0.0.1:9101`, with its development token, or whatever `pm login`
saved. For the cloud pm, open **PM → Settings** (⌘,), enter `https://api.pm.example.com` and **Sign in**: it opens pm's
sign-in page in a secure sheet (saved passwords, passkeys and two-factor work), keeps short-lived tokens in the Keychain and
renews them, and shows up under **Account settings → API keys → Connected apps** on the web. When a server says you are signed
out, the window shows a sign-in page. A Mac build with no team signature (`make run`, `make test`, an ad hoc install) keeps
the sign-in in UserDefaults instead, because the Keychain would ask for your login password after every rebuild. Launches and plans that use AI still need `pm agent` running on the Mac, except plans made in the apps on a device with Apple Intelligence: the app answers those with the on-device model (see [planning](planning.md)) and falls back to the agent when it cannot.

## Appearance

**Settings → Appearance** (an *Appearance* tab under **Settings → Account** on the web) chooses **Light**, **Dark** or **System**, with System, which follows
the device's own setting, the default. The choice is kept on the device (the web app's, in the browser, as a cookie so the page is drawn right from the first
paint), so each can differ.

Under the theme control, a small **Light** and **Dark** sample window shows what each looks like, outlined when it is the one in use (both for System).

Below the theme, a **Tasks** section with a **Preview** list chooses what a task shows in a list: **Agent status**, **Pull request**, **Client**, **Project**, **Source**,
**Source logos** (each source's own logo, or a plain icon when off), **Assigned to you** and **Dates**, all on until turned off. Unlike the theme these are saved with you at the server (`task_preview` in `/v1/preferences`), so the
web app, the Mac and the iPhone and iPad agree. The agent and the pull request are small icons, not words, so a row stays quiet: a sparkle when an agent is
working, an amber speech bubble when it is waiting on you, a robot when one is open and idle; a pull-request icon that is grey while it waits, red when its checks
or review need attention and green when it is approved or passing. Hover one (or let VoiceOver read it) for its name and where the pull request stands; on the
web each opens the agent in T3 Code or the pull request. A task's own page always shows everything, in words.

Above the switches an **example task** is drawn by the same row a list uses, so each switch changes it at once (on the web and in the Apple apps alike). It is made up and cannot be pressed.


## Project timelines

A project's page has a **Timeline** block under its title (SDC-231): a line from the day the project was made to its target date, with its milestones
marked (a diamond; pm's own, a GitHub milestone, the end of a Linear cycle), today (a vertical line), and under it each mark listed with its day, then a
progress bar (*5 of 8 done · 63%*). A client's page has one shared Timeline of all its projects that have dates. In **Edit** a project, **Timeline** sets the
target date (a date picker you can clear; a date a source gives is used until you set one) and the milestones (each saved as you change it, on a project that
exists; the ones a source reports are listed read only). Upcoming lists an active project's target date on its day under *All* (a flag row among the tasks
and events; a flag in the calendar's cells), and a project's search result in the launcher says *Target Dec 20*. See [timeline.md](timeline.md).

## Links out to Linear and ClickUp

A task's **Open in Linear** / **Open in ClickUp** menu item opens the Linear or ClickUp app when it is installed (the Mac or iOS app answers
to `linear://` and `clickup://`, which load the same page as the https link) and the browser when it isn't. The app does not read the web
app's "Open … links in" setting, so a Browser choice there only applies to the web app.

## Opening a started agent

When **Start Agent** (or **Start a new agent**) starts or reopens a T3 Code thread, the banner that says so has an **Open** button, as the web app's toast does. On the Mac it opens the thread in the T3 Code app (`t3code://threads/…`); on an iPhone or iPad, which have no such app, it opens the thread's web link. Claude Code and Codex start in a terminal and have no link, so their banner has no button.

## Notifications

*Settings → Notifications* (a topic of Settings on the Mac, the iPhone and the iPad) holds
your choices, which are the same ones the web app changes ([notifications.md](notifications.md)): **how** you are
told (push, email, both or neither; nothing is sent until you choose), **what** (review requests, your pull requests, overdue
tasks, assignments, agents, failing sources), which of those to **skip for a project** (*Skip for a project*: add a project, tick
what to skip for it; a project's own page also has a folded *Your notifications* section for that one project), the **daily digest** and its time, and **quiet hours**. *Send a test* sends to the
channels you chose and says what happened to each, *Preview* and *Send now* show or send the morning digest, and **Recent** lists
what pm has told you (the new ones marked; tap one to open its task or page, or a pull request in the browser).

- **iPhone and iPad** receive a **push** (APNs). With push or both chosen, the app asks iOS for permission, registers the device
  token with the server (`POST /notifications/devices`, as `sandbox` for a build run from Xcode and `production` for TestFlight and
  the App Store) every time it opens, and shows a push that arrives while it is open as a banner. A tap opens the task or page it
  is about. The token is taken back when you change the channel away from push, or sign out. This needs the **push capability**:
  the iOS build is signed with `aps-environment` (`development` for Debug, `production` for Release, `APS_ENVIRONMENT` in
  `Config/Base.xcconfig`), so the App ID needs Push Notifications turned on (automatic signing does it), and the **server** needs
  your APNs key (`APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_TOPIC`; see [operations.md](operations.md#secrets)). Without it the
  screen says the server has no push key yet.
- **The Mac** does not use APNs. While the app is running (it stays in the menu bar when its window is closed) it asks the server
  every 15 seconds (5 while its window is open) what is due (`POST /notifications/local/claim`; each notification is handed out once)
  and shows each as a macOS notification from pm; a click opens what it points at. It needs permission under System Settings →
  Notifications → pm, which the app asks for when push or both is chosen. When pm is not running nothing is shown.

## Agent Runs

*Agent Runs* (under System in the sidebar on the Mac and iPad, at the end of More on the iPhone) shows how agents did over 30 days, 90 days or a year: runs by
app, model and kind, how many ended in a merged pull request, and the latest runs. A task also lists the runs made on it, under its
description. Only T3 Code threads are followed after they start, so a run in another app counts as not followed.

**Agents**: the second section of a task's page, after its pull requests (as on the web), holds that split button (**Code** or **Research**; each agent has its own open-thread icon), and lists the agent threads connected to the task, each with its app (T3 Code, the only one pm follows), whether it is *Running*, *Waiting on you*, *Idle* or *Done*, an **Open thread** button that opens it in T3 Code (the Mac's app, or the web link on an iPhone or iPad), and when pm last checked it. Each thread that is not *Done* also has a **Message** icon button: a sheet to write to the agent (it goes to the thread as typed, as the next turn of a busy agent or the answer to a question it is waiting on). A `/` at the end of the text suggests the skills on your Mac (from `pm agent`, as `/skill` in Claude Code), tapping one puts it in, and the **Skills** menu lists them all; **⌘↵** sends. The banner says when `pm agent` has handed it over, with an **Open** button for the thread. Turn on **Wait for the reply** and the banner waits until the agent has finished its turn (while the app is open), then offers **Read**: a sheet with the reply as Markdown (or the question the agent ended on) and an **Open thread** button. Beside it, the **Skill** icon menu runs a skill in the thread in two taps without opening it: the ones you ran lately, then **All skills…**, a searchable list of every skill (type to filter, Return runs the first); choosing one sends `/name`. The launcher has no command for this: it needs a thread chosen and a message written, which the task's page already does. Its pull request is in the **Pull requests** section above (*#150 · Open*, with its checks and review). **Add existing thread…**, in the menu beside the Start Agent button, connects a T3 Code thread that was started outside pm: a sheet takes its id (as `t3 thread list` shows it) or its link, and pm follows it like the ones it started (`pm agent` reads its state, pull request and screenshots, and notifies when it needs you). A thread connected this way has a **Disconnect** icon button on its row, which stops following it (it stays in T3 Code). **Threads T3 spawns** (SDC-209): a thread started off one pm follows (a fork of it, or one the agent started from it, and any of theirs) is connected to the same task on its own: `pm agent` finds it in T3 (`t3 thread list` says which thread each was spawned off) and follows it like the others. Its row says *Spawned from* the thread's title (or *Spawned off another thread*), and its state, its pull request and its screenshots show on the task, the pull request in the section above, and it counts for *Needs you* and the notifications. It has no Disconnect button, since pm would find it again. The launcher has no command for it: like Message, it needs a task chosen and an id pasted, which the task's page already does.

## Shortcuts, Siri and Spotlight

The app offers App Intents on the Mac, iPhone and iPad, so Siri, Spotlight and the Shortcuts app can use pm without opening it:

- **What's next** says how many tasks are overdue, or planned or due today and tomorrow, and names the first five. It also hands the
  tasks to a shortcut as a list.
- **Add a task** makes a task in a project (a title, and a due day if you like), at the project's own source, like the New Task window.
- **Start the next task** starts the AI agent on the next task: the earliest of what is overdue, or planned or due today and
  tomorrow that is not a pull request and has no agent working on it or waiting for you.
- **Plan a task for today** plans a task for today, tomorrow or next Monday. pm keeps the plan; nothing
  changes at the task's source.
- **Pull requests waiting** says how many pull requests are open and how many need something done.
- **Start a task** starts the AI agent on a task you choose, through `pm agent` on your Mac, like the launcher.
- **Open a task** and **Open a project** open them in the app.

Tasks and projects are chosen by name (Shortcuts searches pm as you type). They use the sign-in the app already has. Every one of
them is also an API call, so a script can do the same.

## Menu bar (Mac)

The menu bar item shows a number next to its icon when something needs you: an agent waiting for you, or a pull request with failing
checks, changes requested, open comments or a merge conflict. Its menu starts with **Now** (the task an agent or you are on) or
**Next** (the one to start), then how many need you and how many agents are running, then the agents waiting and what is in progress
or focused (five of each). Below are **Start Next Task**, **Plan My Day**, **Search…** (the launcher), **New Task…** and **Open pm**.
A click on a task opens it in the app. The numbers are read every minute, also while the window is closed.

## Widgets (iPhone and iPad)

*PM → Today* and *PM → Pull requests* are Home Screen and Lock Screen widgets. A tap on a task opens it in the app.

- **Today** (small, medium and the rectangular Lock Screen one): the next block of today's plan, and the first tasks of what is
  overdue, or planned or due today and tomorrow.
- **Pull requests** (small, medium, and the circular, rectangular and inline Lock Screen ones): how many pull requests are open and
  how many need something done; the medium one lists the first three.

A widget has no sign-in of its own, so the app writes what they show (today's tasks and plan, the open pull requests) into a
container the app and the widgets share (the App Group `group.com.seferdesign.pm`) each time it reads the server, and asks the
widgets to redraw. The widgets are therefore as fresh as the last time the app ran (it reads every minute while open), and say so.
Until the app has run once they say to open it.

- The App Group has to exist on your Apple Developer account. `make install-iphone` and `make beta` build with
  `-allowProvisioningUpdates`, which registers it the first time, for the app and for both extensions. The simulator needs nothing.
- There is no Mac widget yet: the Mac app is not sandboxed and a widget extension on the Mac must be, so sharing a container between
  them needs signing set up for it that ad hoc builds (`make run`, the tests) cannot do. The Mac has the menu bar item instead.

## Quick capture

- **iPhone and iPad:** *New task in PM* in the share sheet opens pm on the New task form (the same one as the **+** button) with what you shared in it:
  the first line is the title and the rest the description. The form is laid out as the Mac's is, as far as the width allows: where the task goes
  (client, project, place) as chips along the top, a large title, the description, then chips for who it is for, the due date, the pull-request
  switches and the eye that previews the description, and under them **Detect Tasks** (whenever the description has text) and **Create & start** (the arrow beside it has **Create task** alone), above the keyboard.
- **Mac:** the global shortcut for New task (⌃⌥N by default, changeable in Settings → Keyboard Shortcuts) opens the form over any
  app, from the text you had selected (ten words or fewer is the title, longer is the description with a written title), on the project you used last, and **⏎** makes the task, with a toast over the app in front to say so.

## Links into the app

`seferpm://tasks`, `seferpm://plan`, `seferpm://plan/week`, `seferpm://task/12`, `seferpm://project/<client>/<project>`, `seferpm://client/<client>`, and the
name of any page (`seferpm://upcoming`). On the Mac pm has **one window** (a `Window` scene, with window tabs off): a link, from a calendar event or a notification, goes to that window (opening it if you had closed it) and never opens a second window or tab.

A calendar or chat app often makes only `https` addresses clickable, so pm's web app answers `/open/<the same path>` (`https://pm.example.com/open/project/acme/site?to=/projects/1`): it opens the app, and goes to the web page named by `to` (a path on pm's own site) when the app does not take over. It needs no sign-in. Booked plans link to the app with `seferpm://` directly; this page is the way in for anything that only accepts `https` links.

## Choosing from a list

Every choice of one thing (a client, a project, a source or its account, a destination, a task to add to a plan, a setting) is a `RichMenuPicker`:
a field that opens a popover, as the web's `RichSelect` does, with each row carrying its mark (a client's color, a source's logo, an account's picture,
an icon) and a second piece of text, and a check on the current choice. A list of five or more also has a **Search** field, focused as it opens: type to
narrow it (case and accents ignored, the title or the second text), **↑ ↓** to move, **Return** to choose the lit row, **Esc** to close. A short list is just
the rows. On the Mac the list drops down in a panel the app draws itself (`PM/Mac/RichDropdown.swift`), not the system popover, so its corners (10 pt) are the rows' (6 pt) plus the gap around them (4 pt), concentric with the highlight inside; the system popover's are much rounder and cannot be changed. On the iPhone it is a tall bottom sheet with the same 10 pt corners, as in Linear's app, with the search field at the top and larger rows; on the iPad a popover. The Mac has no system focus ring on the app's own controls: the keyboard lights a row or button with the same soft rounded fill as the pointer. Menus that run an action (More, Add a source, a task's context menu) stay native menus.

## How it is built

`apple/PM.xcodeproj` uses synchronised folders, so a new Swift file in `PM/` is part of the app with no project edits.

- `PM/Core`: models (all fields the screens don't need are left out, and the rest optional), `APIClient`, `Connection`,
  `AppSession` (the shared writes: change a task, launch, sync), `AppRouter`, date helpers.
- `PM/UI`: the pages, `Theme` (colors and type), `Components` (status and priority icons, chips, rows), the launcher view, `Icon.swift` (`Lucide("calendar-check")` draws a Lucide icon from `Assets.xcassets/Lucide`; add an icon to the list in `scripts/lucide.py` and run it from `apple/`), `ColorField` (every color field uses it).
- `PM/Mac`: the launcher panel, the global shortcuts and the selected-text reader (macOS only). `PMShare/` is the iPhone and iPad share extension; `PM/Core/NewTaskLink.swift` is the link it opens the app with, compiled into both. `PM/UI/PhoneRoot.swift` is the iPhone's tab layout; `PM/Core/Platform.swift` holds the few differences (pasteboard, device name).
- `PMTests`: Swift Testing. They cover decoding, date logic, the upcoming buckets, the connection, and (with `PM_LIVE_API=1`) the
  running API. `ContractTests` decodes the API's real answers saved in `contracts/`; `make test-contracts` runs only that.
  CI runs `make test` (the Mac, unsigned) on a macOS runner for a pull request that changes `apple/` or `contracts/` (job `apple`
  in `.github/workflows/ci.yml`); `make test-ios` and `PM_LIVE_API=1` run by hand. `TEST_RUNNER_PM_SNAPSHOTS=/some/dir make test` also draws a few views to PNG files.

Models and the API client are `nonisolated`; UI is main-actor by default (Swift 6, as in the Biz app).
