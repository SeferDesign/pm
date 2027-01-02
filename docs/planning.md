# Planning your day and week

pm looks at your Google calendars and your late, in-progress and upcoming tasks, and proposes an agenda for a day or a
week. You approve it in one click, or edit it first. **Booking** a plan creates the calendar events; nothing reaches
your calendar before that.

Open **Plan** in the web app. With no day chosen, the planner opens on today, or on tomorrow
once it is 2pm or later (in your planning time zone on the web, on this Mac or phone in the apps); *Today* goes back.

A week's plan (web, Mac and iPad) is a column a day with no box around it: the day and date (today's circled), a bar of planned time against the working day less meetings and lunch (red when over) with the time free, and blocks tinted with their client's color. Under the days, **Unplanned** lists what did not fit (hover for why) and what else can be added; click one to add it.

## How a plan is made

1. **Free time.** Every calendar you use (Plan → Planning settings → Calendars) is read for the days in question. A Google account you switched **Calendar** off for (Accounts → Google; yours alone) is ignored whole, and none of its calendars is offered for booking.
   Declined, cancelled and "free" (transparent) events and all-day events don't block time; out-of-office does. Events
   marked **Free** still show on the day as a dashed outline over the plan, and work can be booked over them.
   What is left of your work day, minus breaks, lunch and a buffer around meetings, is the free time.
   **Lunch:** if no event with "lunch" in its name (marked Free or not) falls between 10am and 2pm, 30 minutes are kept
   clear for it, as near the middle of that window as the calendar allows, and drawn on the day as "Lunch" (today it stays drawn after its time has passed). A day that has
   a lunch event, or a break named lunch, keeps nothing extra clear; if meetings leave no 30 minutes in the window,
   nothing can be kept.
2. **Candidates.** Open tasks are ranked: overdue and missed plans first, then tasks planned or due in the range, tasks
   in progress, focus tasks, and a bonus for priority. A waiting task (with the client, or someone else) is left out until its follow-up day, and is offered then. A task blocked by another that is still open (Linear's *blocked by*) ranks lower, and is left out unless it would score well anyway. Done tasks and pull requests are left out. What is planned
   depends on **Plan by** (below): by **project** (the default) the tasks of one project become a single item, named
   "Client - project", and a block is time on that project; by **task**, each task is its own item and block.
   A task with no estimate and no subtasks is one block of 60 minutes by default. In a gap between 30 and 90 minutes long it takes the whole
   gap, so short gaps are used and a 90-minute window is not wasted; in a longer gap it takes 60. (The AI is told the same limits.) A task
   with subtasks keeps the 60 as it is, and a task with an estimate (yours, or ClickUp's time estimate) uses that. Your own estimate is a **size** (SDC-228), set on the task or when it is made: **XS** 15 minutes, **S** 45, **M** 60, **L** 120, **XL** 240 (`estimate_minutes` in the API, pm only: nothing is written at the source). It wins over the source's estimate, so a sized task gets a block of that length instead of the default 60.
3. **A rule-based plan** is made at once, so there is always something to review: tasks go into free time in rank
   order, split at your longest block, never past a due date, never beyond the day's cap.
4. **The AI's plan** (if enabled) replaces it when ready, usually within a minute. While it works, the calendar is dimmed under a "Planning… 12s" pill; the quick plan is not drawn, and neither are its blocks (except the ones you locked, which stay on the calendar and in the list where they are), its summary or its "did not fit" list, which appear once the plan is made that says who is planning (Claude through `pm agent`, or Apple FM on a device). The model on a device can take 10 to 30 seconds. If the AI does not answer in three
   minutes, or answers with something that does not fit your free time, the rule-based plan stays and says why.
5. **You review.** Move a block (its start time, or drag it up or down on the calendar: it snaps to five minutes, and goes anywhere you drop it, even over a meeting, outside working hours or on top of another block (the two are drawn side by side), where it only gets a quiet warning; it cannot run past midnight or go onto a day the plan does not cover), resize it (minutes, or drag its top or bottom edge on the calendar: the other edge stays, it snaps to five minutes, and it is between 5 minutes and 8 hours long; the same quiet warnings apply; a small grip on each edge shows where to pull), remove it, add a task or **Add a project**: any active client or project the plan has no block for yet, with open work or without (in a plan by task the same list also has the tasks worth planning). When the day is full it goes after working hours. What you add by hand stays through a **Re-run**. `POST /plans/:id/tasks` takes `project_id` or `client_id` besides `task_id`, the plan's `projects` lists what can be added, and a block with no task behind it has `task_id: null`, or tell the AI what to change
   ("keep the afternoon clear"). Then **Approve & book**.
   **Lock a block** (the **Lock** button on its row, web and Apple apps; a lock is saved the moment you set it) to keep it through a **Re-run** or an AI revision: a locked block stays exactly where it is, its time is not free for anything else (with the usual gap around it, and it counts toward the day's most), and the rest of the plan is made around it. A task or project is planned only for what its estimate has left after its locked time (none left, or no estimate: not planned again). The AI is told what is locked and cannot move it. Unlock it to let the next re-run plan it afresh. **Blocks that were booked are locked by default**: unbooking a plan locks every block it had, and a booked block that is edited stays locked, so you can edit and book a plan again, or re-run it, without the blocks you already had being replaced. Unlock a block yourself to let a re-run move it. Re-run, Ask AI and Add a task all save what you changed so far first, so a lock or a move is never lost to them; a re-run then replaces every block that is not locked or added by hand or by Ask AI. **Ask AI to change the plan** changes the plan you have rather than making a new one: the AI answers only with blocks to add, move or remove, so every other block stays exactly where it is. It can add any active client or project; what you ask for wins over the day's most, and if it clashes or does not fit it goes in the next free time, or after working hours. A locked block is never changed. If the AI fails, the plan is left as it was. In the API a block has `pinned: true`, sent with the blocks of `PATCH /plans/:id` (left out, the block keeps the lock it has).
   **Click a calendar event** to have the planner ignore it (a meeting you will skip, a placeholder). Ignoring only tells
   the planner: the event on your calendar is never changed. Its time becomes free in this plan at once, and it shrinks to
   a faint outline of its hour plus a chip above the day (not crossed out); click the chip to count it again (a block already in that hour
   moves to "did not fit"). Blocks are not re-planned until you press **Re-run**, which plans the day again from scratch
   with the same request (your instruction) and settings, counting everything you ignored as free, and asks the AI again when
   it is on. Re-run replaces edits you made by hand, except for blocks you locked or added. This is for this plan only; a booked plan has to be unbooked first.
   (To ignore a whole calendar, use Accounts → Google.)
   **Nothing is planned in the past**: a day before today, or a week that is over, cannot be planned (the API answers 409, and the apps and web page disable the buttons and say why). A plan already made for such days stays to look at, but cannot be re-run or revised. A week that has begun is planned from today on.
6. **Booking** creates one calendar event per block on the existing calendar you chose (Accounts → Google → "Add planned events to", or Planning settings; by default your main calendar). pm never creates a calendar of its own. Each event is titled after the block: "Client - project" in a plan by project (its
   description is just two links to that project in pm (`App:` opens it in the Mac, iPhone or iPad app, a `seferpm://` link, [see](apple.md#links-into-the-app); `Web:` in the browser; each is an HTML anchor on its own line, which Google Calendar shows as a link), so the detail stays in one place). Every description ends with a blank line and *Added by pm on* the date, time and time zone it was booked, the zone by its plain name (for example `Mon, Dec 14 @ 11:47 AM Central`), the task's title in a plan by task, with its reason and link. **Unbook** removes them; **Discard** removes the plan and its
   events. The events pm creates are marked, and never count as busy time in later plans.

Meetings and blocks that overlap in time are drawn side by side. On a phone every day is full width, with its hour labels, and
**Approve & book** comes first.

Plans are checked on the way in: a block outside your free time, overlapping another, or for an unknown task is dropped,
whether it came from the AI or from an edit.

## Client rhythm

A client can have a **rhythm**: the weekdays (and, if you like, only the mornings or afternoons) its work is planned on, such as *Tuesdays and Thursday
mornings*. Set it in the client's form (**Planned on**, web and Apple apps), or
with the MCP server's `update_client`. With none, a client's work can go on any day.

- **It is a suggestion, not a rule.** **The quick plan** puts a client's tasks in its days first, and in the morning (before noon) or afternoon
  where it says so, so the client gets whole slots instead of scraps spread over the week. What does not fit there is then placed on any
  other day that still has room, so work is not left unplanned while there is time. A day plan for a day outside the rhythm still
  plans that client's work, but only in the time the rest leaves free.
- **It gives way** to what cannot wait: a task that is already **late**, one **due** before the client's next rhythm day (when no rhythm day comes before its due
  date in the range), and a task **you planned** for another day, which stays on the day you chose.
- **The AI** is told each client's rhythm beside its tasks (`rhythm: Tuesdays and Thursday mornings`) and asked to prefer those slots and group
  that client's work there, but to use other time rather than leave work unplanned. Its plan is not rejected for ignoring the rhythm (it is still checked against your free time),
  so say in the plan's instruction if it should be strict. The quick plan is always the baseline.
- A task you add to a plan by hand goes where there is room: the rhythm is for what the planner chooses.

## Paused clients

A client whose status is **Paused** (set by hand, or by the Hand off / pause a client workflow, see [workflows.md](workflows.md)) is not planned: its tasks are
left out of the planner's candidates, of the overbooking warnings (so they hold no time in a day or week) and of the retainer notifications (a retainer
behind pace is not news while the client is paused). Nothing is hidden: its tasks are still listed on Tasks, Upcoming and the client's page, and a task you
add to a plan by hand is planned as usual. Set the client back to Active and it is planned again.

## Overbooking

pm warns when a day (or a week) has more planned in it than the working day holds, for example *Thursday is 3h over*. The warning shows at the top of **Today**, **Plan** (for the day or week on screen) and **Upcoming**
(the next four weeks) on the web and in the Apple apps, in the MCP
server (`get_capacity`) and as an **Overbooked** line in the launcher's empty state. One button (the Apple launcher line,
`relieve_capacity`) **pushes the lowest-ranked work to the next day with room**.

- **What is planned.** Every open task with a day: the one you planned it for, else its due date (as Upcoming lists it). A late task counts
  against today. Each counts as long as the planner would make its block: its estimate (yours, else its source's), else the usual time for a
  task with none (60 minutes by default, **Planning settings → Default task time**).
- **What a day holds.** The working day (Planning settings) minus fixed breaks and lunch, and never more than **Most task time in a day**
  (6 hours by default). A day off holds nothing and is never warned about, though what is planned on it still counts toward its week. A week
  holds what is left of its working days, so this week counts from today.
  The calendar is not read: it is about what you have asked of the day, not about meetings; the planner still fits blocks around those.
- **A week** is warned about when it is over even though no single day is.
- **What moves.** The lowest-ranked tasks planned for that day (ranked as the planner ranks them: focus, in progress, priority and so
  on count for more), one at a time, each to the first working day after it with room for it, until the day fits. A task that is late, or is due
  before the day it would go to, stays. A week pushes work to the following weeks. Only the day pm keeps for the task changes (never a due
  date or anything at a source), so *Clear the plan* on the task undoes it.
- **Where it is computed.** In the API, `GET /v1/capacity?from=&to=` and `POST /v1/capacity/relieve` (`{ day }` or `{ week }`), so every client says
  the same thing.

## Planning ahead automatically

pm can make the plan for you, so tomorrow or next week is waiting when you sit down. **Plan → Planning settings → Plan ahead** (web) and **Settings → Planning → Plan ahead**
(Mac, iPhone and iPad) set it, for you alone:

- **Plan the next working day** on the weekdays you pick, at a time you pick (by default Sunday to Thursday at 5pm, so the evening before). Friday plans Monday: the day planned is the
  next one of your **work days**, never a Saturday you do not work.
- **Plan next week** on one weekday at a time (by default Friday at 3pm). "Next week" is the week that starts on the next Monday, whichever day it runs on.

Both are off until you switch them on. The plan is made like any other: **the rule-based plan at once, and the AI's when it is on and `pm agent` is running** (it is asked in the
background, so nothing needs to be open). It is a **proposal to review**: nothing reaches your calendar until you approve and book it, and it says *Planned automatically* beside
its status. The server makes it, so it happens with every app closed; a run that finds the server down is still made for up to six hours after its time. Each day or week is planned once per
run day, and what is not possible (a week with no working days left) is skipped.

**A plan you made yourself is never touched.** If you planned a day before its run (a day plan of your own, or a week plan of your own that covers it, proposed or booked), the
run for that day is skipped and nothing is said. The weekly run skips just those days: it plans the rest of the week, leaves out the tasks your own plans have on those days, and
is skipped altogether when you have planned every working day.

**A day or week pm planned earlier is adjusted, not replaced**, booked or not. The automatic run keeps every block that still works, and changes only what has to change:

- a block **you added or asked the AI for** stays where it is, even after hours or under a new meeting, and is removed only once its task is done;
- any other block whose task is done, waiting or no longer needs planning is **removed**;
- any other block that no longer fits (a meeting now sits on it, or your free time changed) is **moved** into the time that is left, or removed when there is none;
- a task that is **new since the plan was made** (it was not among the tasks the plan weighed) is **added** where there is room, or listed under *did not fit*;
- what you took out of a plan by hand is **not put back**, and nothing you moved is moved again. The AI is not asked again: **Re-run** or *ask the AI to revise* on the plan when you want that.

What changed is kept with the plan (*Adjusted automatically: Added Reply to the client at 9:50 AM; Moved Write the launch copy to 2 PM; Removed Fix the footer (it is done, waiting or no longer needs planning).*) and is told in the
notification; the plan page does not show it. When nothing changed, nothing is written and nobody is told. A **booked** plan whose blocks change goes back to *Proposed*, as it does when you edit it by hand: its events stay on your calendar until you book it again, and then
the removed ones go.

**Being told.** When a plan is ready (or adjusted, or could not be made) pm records a **Plans made ahead** notification (`kind: plan`), which reaches you as a push, an email or both, as you chose in
Settings → Notifications (see [notifications](notifications.md)); it is on by default for everyone who chose a channel, and can be switched off there. For the AI's plan it is sent once
the AI has answered, or after three minutes when it has not (the rule-based plan stays).

Technically: `PATCH /planning/settings` takes `auto_day`, `auto_day_days` (0 is Sunday), `auto_day_time`, `auto_week`, `auto_week_day` and `auto_week_time`. The API server checks everyone once a minute
(`AUTO_PLAN_INTERVAL_SECONDS`; `0` turns it off): `api/src/planning/auto.js`. Each run is recorded once per person, kind and day (`auto_plan_runs`), and a plan carries `origin: "auto"` and the ids of the tasks it weighed
(`considered`), which is how a later run tells what is new. The `pm` command does not plan.

## Wrapping up the day

**End of day** (a folded section at the bottom of Today on web, Mac, iPhone and iPad, since SDC-281; the `get_day_wrapup` MCP tool; in the launcher *End of Day*, which opens Today) closes the day. `/wrapup` redirects to it. It lists what got **done** today
(by the day in your planning time zone) and what is **still open**: tasks planned for today (**Planned today**), due today with no plan (**Due today**) and anything planned or due
earlier that is still open (**From earlier**), each as the standard task row (status, chips, actions, the same as in any list) with a tick before it and the reason after its chips; a task you have not finished is never drawn as a plain line like the done ones. Every open task is ticked; **Carry** plans the ticked ones for the next working day (from your work days setting, so a Friday carries to Monday)
and **Plan** opens that day's plan, to book what is left of it.

Carrying only changes the day pm keeps for a task (`planned_for`). Nothing changes at the task's source, and the events a booked plan put on your calendar stay as the record of the day.
Nothing is planned in the past: a day before today is refused (409).

A task its source starts again (a monthly ClickUp task, or a Linear one made by a recurring template, which reopen when finished) begins a new round, so the day pm planned for the last round is cleared when a sync sees it reopened after being finished, or its due date moved past a plan that is already over. Otherwise it would be listed as overdue with a due date weeks away. A plan for a day still to come stays.

`GET /wrapup?day=YYYY-MM-DD` (today when not given) answers `day`, `today`, `next_day`, `zone`, `done`, `unfinished` (tasks, each with a `reason`: `planned`, `due` or `earlier`), `next_plan`
(the plan already made for `next_day`, if any) and `markdown`. `POST /wrapup/carry` takes `{ "task_ids": [12, 13], "to": "2026-12-14" }` (`to` defaults to the next working day) and answers
`{ "to", "moved" }`.

## Reviewing the week

**Weekly Review** (the look-back half of the **Week** page, for a week that is over, and its *So far* step for the current week; web, Mac, iPhone and iPad; the `get_weekly_review` MCP tool, which takes `week` for one week) looks back across every client at once, before you plan
the next week: what got **done**, what **slipped** (planned or due before today and still open), what is **in progress** and what is
**coming up**, grouped by client, for the last 7, 14 or 30 days, with the same thing as Markdown to copy into an update. A client's own
page has the same for one client under *Summary*. In the launcher it is *Week*, under Agenda.

## Starting the week

**Start of Week** (the kickoff half of **Week**, under Plan and Review; web, Mac, iPhone and iPad; the `get_week_kickoff` MCP tool) is the look-ahead before the week planner: the week's
days with their meetings and due tasks, the days that are overbooked, what is overdue or waiting for a follow-up, tasks that have no due date
and the retainers behind pace, then a button to the week planner. See [workflows.md](workflows.md#start-of-week). On a Monday the Mac launcher's
empty state says *It's Monday: plan the week* until the week has a plan.

## Sweeping follow-ups

**Follow-ups** (web: `/workflows/waiting-sweep`; Mac, iPhone and iPad: the page of the same name) goes through every task you are waiting on whose follow-up day has come
(today or earlier; a snooze waits on nobody, and a waiting task with no follow-up day has none to come), the longest overdue first, one at a time.
The list is taken when the page opens, so acting on one does not reshuffle the rest. Open it from **Needs Me** (while a *Follow up* section is
there), the **Tasks** page's *Waiting* view, the search palette or the launcher (*Follow-ups*, under *Actions* on the web with the other workflows; the Apple launcher's
empty state also opens with a line such as *3 follow-ups overdue*). For each task you choose:

- **Nudge**: the AI writes a short message to whoever the task waits on (the *Waiting on* note), which you edit and **Copy**. **Copy & wait again** copies it
  and sets the next follow-up day (in 3 days to start with, so the task does not come straight back). pm sends nothing.
- **Snooze**: a new follow-up day. The task keeps who it waits on, and it counts as waiting from now (it is the lists' *Wait again*, not the Snooze that sets a task aside).
- **Resolve**: no longer waiting, back to active (the source's own status where it has one, as *Handled* does).
- **Drop**: closes it as not planned at its source, after asking.
- **Skip** (⌘→ on the web and Mac) leaves it as it is.

On the web the card also shows the latest comment and how long you have been waiting, **Back** (⌘←) returns to a card, Resolve, Snooze and Drop can be undone, ⌘↩ in the draft is **Copy & wait again** (with **Open in Mail** beside it), and with nothing due the next follow-ups are listed to nudge early.

It ends with a one-line recap, *Swept 5 follow-ups: 2 nudged, 1 snoozed, 1 resolved, 1 skipped.*, to copy. A waiting task someone has replied to is in the sweep, marked *They replied*.

**The chaser, and the AI.** `POST /tasks/:id/nudge` queues the question for the AI through `pm agent`, like a call's summary, and `GET /tasks/nudges/:launch` is read until it
answers. The AI is given the task's title, its client and project, the first 1,500 characters of its description, who it waits on, and how long (days since it was marked, and
days past the follow-up day); nothing else leaves the machine. When the agent is not running, or **Let AI propose plans** is off in the planning settings, or the AI fails or
takes too long, the answer is a plain template (*Hi Dana, just checking in on…*) with a note saying why, so Nudge always gives you something to start from.

## The rules in force

The rules a plan follows are listed in the app, worked out from your settings so the list is always the one in use:
**Rules this plan follows** on the Plan page, at the top of Planning settings, in the Mac and iPhone Plan page, and under
(and as `rules` in the JSON of a plan or of the settings). They cover work days and hours, breaks, meetings and
buffers, free events, lunch, block sizes, how tasks are ranked, due dates, how a plan is checked, the AI and booking.

## The AI, and your subscription

The AI is Claude, and it plans through **your Claude subscription**, with no API key: `pm agent` on your Mac runs `claude -p` (Claude
Code's non-interactive mode) with the request and takes back structured JSON. That means:

- `pm agent` must be running (`pm agent install` keeps it running) and `claude` must be signed in on the Mac.
- **The AI sees event titles and times** from your calendars, plus task titles, due dates, projects, clients and your
  preferences. Nothing else leaves the machine, and nothing goes to the AI when "Let AI propose plans" is off.
- If the agent is not running, you still get the rule-based plan right away.
- Other AI features (Tasks from a note, **Scope a project**, see [workflows.md](workflows.md)) run the same way: through `pm agent` on your Mac, with the text you give them and, for a project you add to, its open task titles and milestones. Nothing is made until you confirm.

### On an Apple device

In the Mac, iPhone and iPad apps the AI can be the model that comes with Apple Intelligence, running on the device itself, so the
plan needs neither `pm agent` nor your Claude subscription, and **nothing leaves the device** (the app sends only the answer to pm).
This is automatic: when you make a plan, re-run it or ask the AI to revise it in an Apple app and the device has the model
(Apple Intelligence on and ready), the app answers the request itself and the plan says "By AI (Apple FM)" (a plan from Claude says "By AI (Claude)"). Plans made on the
web keep using Claude through `pm agent`; they cannot use the device's model.

- The model is small. pm checks its answer exactly as it checks Claude's, so a block that does not fit your free time is dropped,
  and if none fit you keep the rule-based plan with a note. Re-run, or ask for a change, to try again.
- If the request is too big for the model's context (a busy week), or the model fails or refuses, pm says why and asks the AI
  through `pm agent` instead (the plan stays rule-based, with the reason, if the agent is not running).
- Technically: with `engine: "device"` on `POST /plans`, `/plans/:id/rerun` or `/plans/:id/revise` (a revision also needs `changes: true`, saying the model can answer with changes; an older app gets `pm agent`), the API keeps the AI request on the
  plan (`device_request` while it is drafting, no launch queued for the agent), and the app brings the answer back to
  `POST /plans/:id/proposal`, as `pm agent` does. A plan nobody answers in three minutes settles on the rule-based one.

## Events in Upcoming

`GET /calendar/events?from=YYYY-MM-DD&to=YYYY-MM-DD` (both days inclusive, in your planning time zone, at most 200 days) lists the events on
the calendars that count, for the **Upcoming** page: `events` (each with `key`, `title`, `all_day`, `free`, `days` (the days it falls
on within the range; an all-day or overnight event can have several), `start` and `end` (instants), `start_local` and `end_local` (in the
planning zone; for an all-day event its first and last day), `location`, `calendar`, `account` (the Google account the calendar is on; one invitation on several of your calendars is shown once, under the account that owns the calendar rather than one it is shared with), `color`, `description` (the invitation's text, plain), `attendees` (the guests: `email` and `name`), `place` (for an event with guests: the client, and project, it is probably for, `{ client, project, reason }`, matched from the title, the invitation and the guests' email domains like the Mac's recording suggestions, or null when nothing is clear) and `video_url`: the video call, or else a location that is itself a link, which Join opens), `problems` (calendars that
could not be read) and `zone`. Declined events and the ones pm booked itself (those are the plan's tasks, already shown as tasks) are left
out; events marked Free are kept. pm only reads them. An event's details pane names its calendar and Google account.

**Birthdays.** An all-day event with *birthday* in its title is shown as a small chip above the list (a cake and the name), not as a row, with a
**Message** button that opens Messages with *Happy birthday, Jane!* filled in. An event from Google's own Birthdays calendar also carries
`birthday_contact` (the contact it is for, "people/c123"). `GET /calendar/birthday-contact?account=<the event's account>&contact=<birthday_contact>&name=<whose>`
reads that contact's phone number from Google's People API (the `contacts.readonly` scope; a mobile number first), or, with no contact or no
number on it, searches your contacts for the name, and answers `{ phone }` (null when there is none). `reconnect: true` says the account was
connected before pm asked to read contacts (connect it again under Sources), and `problem` that Google refused (the People API is not on in the
Cloud project). Nothing of a contact is kept; the number is looked up when Message is pressed, and Messages opens with no one chosen when there is none.

**Speed.** Everything that reads the calendars (this list, a plan, the meetings to record) shares one cache. Each calendar is read from
Google at once with the others, asking only for the fields pm uses (if Google refuses the list, for everything), and for a window of days
around what was asked (at least a fortnight: three days back, eleven ahead), so stepping from day to day on Today, or opening a plan for
the same day, does not go back to Google; requests that come at the same moment share one read. What was read is kept fresh for two
minutes, and forgotten at once after a calendar sync, a change of which calendars count, or booking or unbooking a plan. Pages that only
*show* events (this list: Today and Upcoming) are answered at once from what was read up to 30 minutes ago, even when it is no longer fresh,
and it is read again behind the answer: the next visit is current, and an event added at Google shows up on the visit after the one that
asked. Making or revising a plan always reads fresh. The web Today page does not wait for the events: it shows the tasks first
("Reading your calendar…") and the events arrive among them. `GET /plans` also gives each plan's
`task_times` (task id to the time it is planned for, `2026-12-14T09:30`), which is what Today needs, without reading the whole plan. A planned day on Today reads the plan itself for its blocks, shown in a column beside the tasks they are for.

Upcoming has a filter, **All** (the default: tasks and events), **Tasks** or **Events**, for both the list and the calendar. The list looks
from today to 90 days ahead for events (an event that is over is not listed, and is not "overdue"; one
still going on today is today's); the calendar reads the days its month grid shows. The web app keeps the
filter in the address (`?show=events`), and the Mac, iPhone and iPad apps have it beside
List | Calendar.

**Opening an event** (click or tap its row, anywhere events are listed: Today and Upcoming, or its chip on the web calendar) shows what it holds: the calendar, date and time, location, guests and the invitation's text, with **Join** when it has a video call. On the web that is a pane down the right-hand side on a wide screen and a sheet from the bottom on a narrow one; in the Mac and iPad apps it is the inspector a task opens in (beside the page, even when Settings makes tasks open as pages), and on the iPhone a sheet. pm only reads events, so the pane changes nothing.

## Finished tasks on the Upcoming calendar

`GET /calendar/completed?from=YYYY-MM-DD&to=YYYY-MM-DD` (the same range rules as `/calendar/events`) lists the tasks finished on each day,
by the day in your planning time zone: `days` (`{ "2026-12-10": [task, …] }`, the latest first) and `zone`. Tasks closed as not planned and
pull requests are not counted: it is what you got done. The Upcoming calendar uses it for its past days (before today): such a day is a
little greyed (less than a day of another month) and, if tasks were finished on it, says "3 tasks completed" in its own colour; choosing the
day lists them under **Completed**, apart from what was scheduled. It is not shown under the **Events** filter.
says it too, under each past day (`completed` in its `--json`).

## Meetings to record

`GET /calendar/meetings` (query `ahead` and `behind`, in minutes: default 180 and 15) lists the events on the calendars that count that have a
video call and that you are going to: not declined, not all-day, not booked by pm. Each has `key`, `title`, `start`, `end`, `video_url`,
`provider` (Google Meet, Zoom, Microsoft Teams, Webex…), `attendees` (up to 20 guests other than you, and not rooms), a plain-text
`description` and `calendar`. The call comes from Google's own conference data or `hangoutLink`, else from a link to a known video service in
the event's location or description. Only the Mac app uses it, to suggest recording a meeting as it starts (see
[Call Transcription](apple.md#call-transcription-mac)); the web app and `pm` do not.

## Times

Times are shown the way you write them: "8:50 PM" or "8:50 pm" on a 12-hour clock, "20:50" on a 24-hour one. The web app uses your
browser's language, the Mac and iPhone apps the language and clock set in System Settings, and the `pm` command the language of
your terminal (`LC_ALL`, `LC_TIME` or `LANG`; set `PM_CLOCK=12` or `PM_CLOCK=24` to choose). Anywhere you type a time (settings,
`--work-start`, `--break`) you can use either way: `8:50pm`, `8:50 PM` and `20:50` are the same time, and pm stores `20:50`.

## Settings

**Plan → Planning settings**. None of it is built in, and **every person who signs in has their own**: work
hours and days, breaks and lunch, block sizes, plan by, whether the AI plans and which model, your preferences (the instructions
told to the AI), the time zone, the event prefix, which calendars are used and which one planned events are added to. Changing yours
changes nobody else's, and a plan is made, shown and booked with the settings of the person it was made for (a plan made before this
belongs to nobody and is shown with the settings of whoever opens it). Until you save yours you plan with the shared values, which are what
the settings were before this and what a credential with no person behind it (the development token) reads and writes; once you save, your
copy is yours and no longer follows them. Which calendars are used is also yours: a calendar you have not chosen about follows the shared
choice on the calendar itself (on, except for read-only ones such as holidays).



| Setting | Default |
| --- | --- |
| Work day | 8:30am to 4:30pm |
| Work days | Monday to Friday |
| Breaks | none (for example `12pm-12:45pm`) |
| Show free time | On: Today's plan column fills in the stretches of the working day with nothing scheduled (not drawn to scale). A display choice: the planner does not read it. Yours, like every setting here |
| Lunch | 30 minutes kept clear when no event says lunch, in a window of 10am to 2pm (0 turns it off). Yours, like every setting here: on the web under Plan → Planning settings, in the Apple apps under Settings → Planning → Lunch. A plan already made keeps the lunch it was made with |
| Plan by | project ("Client - project" events); or task. Pick the other when you make a plan, or change the default here |
| Gap between blocks and around meetings | 10 minutes |
| A task with no estimate and no subtasks | 60 minutes, stretched to as much as 90 or squeezed to as little as 30 to fit the gap it goes in |
| Shortest / longest block | 25 / 120 minutes |
| Most planned in a day | 360 minutes |
| Plan ahead | off; when on, the next working day on Sunday to Thursday at 5pm, and next week on Friday at 3pm |
| AI proposes plans / model | on / the default model |
| Your preferences | blank (told to the AI each time) |
| Event title prefix | blank |
| pm address for event links | blank: the address you book the plan from if it is a real domain, else pm's public address (`PUBLIC_APP_URL`, `PM_WEB_URLS`), else `http://localhost:9102` |
| Time zone | the server's |
| Calendars to use or ignore (in Planning settings, not Accounts), and the calendar planned events are added to | all calendars except read-only ones such as holidays; events go on the main calendar of the first account |

## One-time setup (Google)

Google only signs people in through an app registered with it, so create one. This is the part pm cannot do for you.

1. Go to <https://console.cloud.google.com> and create a project (or pick one).
2. **APIs & Services → Library → Google Calendar API → Enable.** For [email on Needs Me](email.md) also enable the **Gmail API**. For a birthday's **Message** button (below) also enable the **People API**.
3. **APIs & Services → OAuth consent screen** (Google Auth platform): choose *External*, fill in the app name and your
   email, and add the scope `https://www.googleapis.com/auth/calendar` (and `https://www.googleapis.com/auth/gmail.modify` for email, and `https://www.googleapis.com/auth/contacts.readonly` for the Message button).
   - Under *Audience*, set the publishing status to **In production**. Left as *Testing*, Google expires the sign-in
     after 7 days and you would have to reconnect weekly. (An unverified app in production shows a warning screen once;
     choose *Advanced → continue*. Only you use it.)
4. **Credentials → Create credentials → OAuth client ID → Web application.** Add these **Authorized redirect URIs**:
   - `http://localhost:9102/connect/google/callback`
   - `https://pm.example.com/connect/google/callback` (the cloud pm)
   - `https://my-mac.my-tailnet.ts.net:8443/connect/google/callback` (optional: to connect from another
     device over Tailscale; use your own Tailscale name if it differs)

   Google does not accept `pm.localhost`, so sign in from `http://localhost:9102` or the Tailscale address, not `pm.localhost`.
5. Put the client id and secret in `.env`:

   ```
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   ```

   `GOOGLE_REDIRECT_URI` is optional (default `http://localhost:9102/connect/google/callback`).
6. `npm run restart`, then **Accounts → Connect Google account** . Connect each Google account
   whose calendars should count. Your calendars are read as soon as it is connected. An account connected before email was added
   has to be connected again once, to grant Gmail.
7. For AI plans: `npm run cli:install` (to get the newest `pm`), then `pm agent install`.

## Troubleshooting

- *"Google needs connecting again"*: the refresh token was revoked (or the consent screen is still in *Testing*). Connect
  again from Accounts.
- *The AI never answers*: check `pm status` shows the agent online, and run `claude -p "hi"` in a terminal.
- *A meeting is missing from the free time*: its calendar is set to Ignore (Accounts → Google), or the event is marked
  free (it still shows as a dashed outline), declined or all-day.
- *There is a gap I did not ask for around noon*: that is lunch. Add an event with "lunch" in its name, or set Lunch to 0 in
  Planning settings.
- *Times look an hour off*: set the time zone in Planning settings.

Anything that says a time uses the same format: the timeline, the rules, the plan's summary and notes and each block's reason (the AI
writes "21:47"; every client shows it as "9:47 PM" or however you write it, even against an older server), the "Why now" text in the
calendar events pm books (in the language of the request that books the plan), and `pm` and the apps' sync times (`pm status` says "synced 3 minutes ago").
