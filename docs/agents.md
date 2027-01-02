# Launching work

The API runs in Docker and cannot start apps on your Mac, so the web app **queues** a launch and `pm agent`, running on
the Mac, picks it up at once (its request for work is held open by the API, up to 25 seconds, and answers the moment a launch is queued), runs it, and reports back (the web app shows the result as a message). Queued launches expire
after 10 minutes (an `/ai` reply you asked for waits three days).

## Start after another task

On a task's page (web, Mac, iPhone and iPad), **Start** in the Agents section takes **When due** or **After** another open task of the project. The agent then starts once that task's pull request is merged, or the task is done, however long that takes. A new worktree is made after `git fetch`, so it has the merged work. Tasks cannot wait for each other, a repeating task cannot wait, and one whose task was dropped or removed does not start and says why. It is the scheduled agent with `agent.after` (a task id) in `PUT /v1/tasks/:id/schedule`; the CLI leaves it to the apps.

## Run tonight

Queue a task's agent for the night and read what it did in the morning: **Run tonight…** in the menu of the task page's agent button, **Tonight** under **Start** on the task, **Run tonight** on a task in ⌘K, or **Tonight** beside a task under **End of day** on Today (web, Mac, iPhone and iPad). Choose code, research or design, and add a note if you like. It starts at 10 PM in your time zone, or at once if it is already night; **Start now** and **Cancel** are on the waiting run, and **Cancel** on a running one (it leaves the queue; an agent already working is not stopped). A run whose agent has finished its turn but left a command running, or is watching its pull request, counts as finished at 6 AM. The Mac helper runs it, two at a time (`OVERNIGHT_PARALLEL`), and keeps the Mac awake while it is plugged in and work is queued (a closed lid may still sleep). The CLI leaves it to the apps.

A task from another source (GitHub, ClickUp, Linear, Jira, Bitbucket) is **left alone there**: queuing and running it changes no status or due date and posts no comment. The agent commits but is told not to push, open a pull request, merge or change the task. This is an instruction, not a lock: if a pull request turns up anyway, the card says so. Tasks made in pm work as usual, except that nothing is merged.

The result is under **Overnight**, first on Needs Me:

- A code run ends with a review: what changed, what the agent decided on its own, what it checked and did not, and **before and after screenshots** of every screen it changed. If the review or the screenshots are missing, pm asks for them once, then says on the card that they are missing.
- A research or design run's answer stays in pm.
- From the card: **Open pull request** (**Push to pull request** when the task already has one open) or **Post comment** when you are happy for it to go out, **In review**, **Mark done**, **Snooze** (the result waits with the task and is back when the snooze ends), **Chat with Agent**, or **Dismiss**.

Queuing, starting, cancelling and sending work out need Run, as other launches do. The API is `GET`/`POST /v1/overnight`, `POST /v1/overnight/:id/start`, `/pull-request`, `/comment` and `DELETE /v1/overnight/:id`.

## If the Mac helper restarts

What it was waiting for is not lost. As it starts it asks pm for what it had not finished (`POST /v1/launches/recover`): research, design, planning and questions are queued again (twice at most), and an AI review or a message waiting for its reply, which carried on in T3 Code, is waited for again. Anything else is marked failed.

## Start Agent

In T3 Code (the default; choose another app below): if a T3 thread for the task is still open (one pm started, or one with the task's title on its branch, and not settled or archived), switches T3 to it. Otherwise `t3 thread start` in a new worktree from origin's default branch (or the project's base branch), on a branch named for the task (`CU-<id>_<Name>` for ClickUp, `<number>-<name>` for GitHub, `pm-<id>-<name>` otherwise), with the task as the prompt.

A task that comes back under the same id (a recurring ClickUp task: finishing it starts the next one) gets a branch for each round, so the worktree and branch of the last one are never in the way: once the pull request of the task's last run is merged or closed, the next launch is on `CU-<id>_<Name>-2`, then `-3`, and so on (a task that merges straight into the default branch counts its round as over when the thread settles), and it starts a thread of its own instead of reopening one from an earlier round; until then a launch carries on with the round's branch.

The task's `branch` and prompt always name the branch the next launch will use. `pm agent` also checks the repository before it starts a new thread: when that branch already exists, here or on origin (a task whose earlier work had no pull request to end its round, or one started before this existed), it starts on the next free name (`-2`, `-3`, …), names it in the prompt it sends, and tells pm, which keeps the name with the run so the next round counts from it. Adds the folder to T3 first if needed, then switches the T3 Code app to the new thread. A task that is not started yet is also marked in progress at its source.

Once a task has an agent, the button in a task list reads **Start a new agent** and always starts another (the task's page has **Open Agent** beside it, with **Start a new agent** in the menu next to it, and the More menu reopens the one working on it).

## AI review

A second agent can review the pull request the first one opens: see [agent-reviews.md](agent-reviews.md).

## Read an agent's last message

The **Read the agent's last message** button on an agent in a task's page (**Last reply** on the web; an icon on Mac, iPhone and iPad) shows the last thing the agent said in its thread, as Markdown, in a dialog that says *Reading the thread…* until it arrives. Nothing is kept: `pm agent` reads it from T3 Code on your Mac (`t3 thread show`) when you press the button, and the answer comes back with the launch (`output` `{ status: "read", reply }`; `reply` is null when the agent has not said anything yet), which pm prunes after a day. It works for a thread that is done too. `POST /v1/launches` with `action: read-thread`, `task_id` and `thread_id`; follow it at `GET /v1/launches/:id`.

The launcher does not list it: it needs a thread picked, and the task's page is where the threads are.

## Message an agent

The **Message** button on an agent in a task's page (web, Mac, iPhone and iPad; on the web the Activity box's **AI** mode does the same) writes to a T3 thread that is already open: `pm agent` hands the text to `t3 thread send` as typed, so a busy agent takes it as its next turn and one waiting on a question as the answer. A `/` suggests skills as you type, as in Claude Code, from the skills on your Mac (`~/.claude/skills`, `~/.claude/commands` and your installed plugins' `plugin:name`), which `pm agent` keeps up to date in pm (`GET` and `PUT /v1/agent/skills`); a **Skills** button inserts the `/` for you.

The **Skill** icon menu beside **Message** runs one in two clicks, without opening the thread: the skills you ran lately (`recent` in `GET /v1/agent/skills`, from your earlier messages), then **All skills…**, a searchable list of every skill (type to filter, Enter runs the first); choosing one sends `/name`.

**Wait for the reply** (a checkbox in the message box) makes pm wait for the agent to finish its turn and show what it said: `pm agent` runs `t3 thread send --wait` beside its other work (so a long turn holds nothing up), the launch stays running until the agent has replied (or two hours have passed), and finishes with `output` `{ status, reply, error }` (`completed`, or `waiting` when the agent ended on a question for you); the page shows a toast with **Read**, which opens the reply as Markdown. A thread that is done takes no messages. `POST /v1/launches` with `action: message`, `task_id`, `thread_id`, `text` and, to wait, `wait: true`; follow it at `GET /v1/launches/:id`.

## Follow-up pull requests

A thread that is asked for more after its pull request was merged makes new ones (SDC-237). `pm agent` finds them when T3 counts more than one for a thread (the ones the agent named in its messages, in the same repository, read at GitHub with `gh`), and the task's *Pull requests* section lists every one, newest first, each with its state (web, Mac, iPhone and iPad). A thread with an open follow-up keeps being watched after its first one is merged, and a finished thread is looked at again every 2 minutes (for a month after it was started), so one that is used again for a follow-up goes back to *Running* in the task's Agents section instead of staying *Done*.

## Add an existing thread

**Add an existing thread…**, in the menu beside Start Agent in a task's Agents section (web, Mac, iPhone and iPad), connects a T3 thread that was started outside pm (paste its id, as `t3 thread list` shows it, or its link). pm then follows it as one it started: `pm agent` reads its state, pull request and screenshots, a notification comes when it needs you, and **Start agent** switches to it while it is open.

It is kept until it is done (or its pull request is merged or closed), and the **Disconnect** icon on its row stops following it (it stays in T3 Code; a thread pm started has no Disconnect). `POST /v1/tasks/:id/threads` (`{ thread }`) and `DELETE /v1/tasks/:id/threads/:row`; the CLI leaves it to the apps.

## Work started outside pm

A thread started in T3 Code (or from a terminal) for a task, without pm, is found and connected for you. Within 10 minutes (5 while an app is open) `pm agent` lists the open T3 threads in the folders of pm's projects that no task follows and reads each one's branch (once, until the thread changes). pm connects a thread to the open task whose branch name it is, the names pm gives branches (`CU-<id>_…`, `eng-123-…`, `pm-<id>-…`), also after the task was renamed (the identifier is what counts); a GitHub issue's number is the same in every repository, so it counts only for a project whose folder the thread is in, and when exactly one issue has it.

Nothing is guessed from a thread's title, a thread on the default branch is left alone, and one that is done, archived or spawned off another thread is not looked at. It then shows in the task's Agents section (*Found by its branch*) like one you added by hand, and **Disconnect** stops following it for good (pm remembers). `GET /v1/threads/adopt` (where to look and what is already known) and `POST /v1/threads/adopt` (`{ threads: [{ thread_id, link, title, branch, folder }] }`, answers `{ adopted }`); the CLI has no command for it, the agent does it.

## Work left in a worktree

When a thread stops (idle, needs you or done) in a worktree of its own, `pm agent` looks at it with `git status` and `git rev-list HEAD --not --remotes` (never taking git's optional locks, so it cannot get in the way of the agent's own commit) and tells pm the files not committed and the commits on no remote branch. They show as a chip on the task (*3 uncommitted · 2 unpushed*, in lists, the Decide dialog and the task's Agents section; web, Mac, iPhone and iPad) and, once the thread has stopped, in Needs Me under **Agent work not saved**.

A working thread is not looked at (its warning clears); a thread in the project's own folder has no worktree of its own, so it says nothing; a merged or closed pull request's commits are not counted as unpushed (the branch is usually deleted after a merge), but files not committed still are. `thread_dirty` and `thread_unpushed` on a task, `work_dirty`, `work_unpushed` and `adopted` on a thread of `thread_states`; reports carry `work: { dirty, unpushed }`.

## Research with AI

For a task that is not code (*Research best open source CRMs*): **Research with AI**, in the task's More menu and the menu beside Start Agent (web, Mac, iPhone and iPad), for an open GitHub, ClickUp or Linear task. `pm agent` runs `claude -p` on your Mac with your own Claude login, in no repository and with web search and page reading only (no files, commands or MCP servers), from a prompt made of the task, its description and the client's and project's instructions. It takes minutes and does not hold up other launches.

When it is done, pm posts its answer as a comment on the task at its source, mentioning you (`@login` on GitHub, a profile link on Linear, a tag on ClickUp), and moves the task to In Review (the source's own status where it has one, else pm's mark alone, as for GitHub issues). A task not yet started is also marked in progress when it starts. **Talking back:** the answer is posted as you (pm only holds your credentials), so its comments end with *Start a reply with `/ai` to ask the AI more* (`@ai` on a task that lives in pm, whose comments the AI posts as the AI, naming whoever asked so they get a mention notification), which is also how pm tells them from yours.

A comment of yours that starts with `@ai` or `/ai` (also `agent`, `bot` and `pm`, with either `/` or `@`: `/ai`, `@bot`, `/pm`) is a reply: pm queues another research (another design run on a design task, see **Design with AI**) with the task, the conversation so far (the AI's comments as the AI's) and your message, and the answer comes as the next comment, moving the task back to In Review.

It works for a comment made on the task's page and one made at the source (GitHub, Linear or ClickUp, through its webhook, so only where webhooks are live); only comments by one of your own connected accounts count, so no one else on a shared task can start the AI. `@ai` and the others are real names on GitHub, ClickUp and Linear and notify whoever has them, so `/ai` is the safe one there; on a task in pm nobody's address is at stake, so `@ai` and `@agent` are what the comment box suggests. The AI's comments are set apart everywhere (a robot avatar, *AI*, an *Agent* badge, a tinted border).

If the AI fails, or the comment cannot be posted, the launch fails with the reason, a notification says so, and the answer stays with the launch.

**From a comment** (SDC-219): every comment on a task's page (web, Mac, iPhone and iPad), the AI's answer most of all, has an actions menu: **Start an agent from this comment** (a coding agent in a new thread of the task, whose prompt is the task's with the comment added as what to work from; it appears in the task's Agents section like any other; `POST /v1/launches` with `{ task_id, action: "agent", comment: { body, author } }`), **New task from this comment…** and **New subtask from this comment…**, which open the New task form started with the comment's text (the AI's lead-in and reply hint left out, the first line as the title). `POST /v1/launches` with `{ task_id, action: "research", prompt? }`; **Progress** (SDC-286): both run in the background and say nothing until they comment, so the task's **Agents** section lists each run as a row (web, Mac, iPhone and iPad): *Waiting for pm agent* (queued; *Not started* if pm agent never picked it up within ten minutes), *Running* with how long and what it is doing now, *Done* or *Failed* with the reason. `pm agent` runs Claude with `--output-format stream-json` and sends each tool it calls (*Searching the web: …*, *Reading example.com/page*, *doop: create frame*) to `POST /v1/launches/:id/progress` `{ steps: ["…"] }` as it goes; the latest 40 are kept with the run, under a **What it did** fold that stays after it ends.

While a run is open the row is read every three seconds, and the page reloads once the last one ends (the comment is there by then). Runs that ended in the last week (the latest five) are listed; `GET /v1/tasks/:id` has them as `background_runs` (no prompt, only `{ id, action, status, message, reply, steps: [{ at, text }], created_at, started_at, finished_at }`) and `GET /v1/tasks/:id/background-runs` has just those. An older `pm agent` that sends no progress still shows the run's state. The CLI leaves it to the apps. The answer then waits under **Agent responded** on Needs Me, and **Decide** shows it in full with what you asked.

## Design with AI

For a task that is design work (*Design the pricing page*): connect your design tools once, then **Design** (the Agents section's split button and **Create & Design** in New Task, on the web, Mac, iPhone and iPad) for an open GitHub, ClickUp or Linear task.

**Connecting:** under **Sources → pm agent → Design tools** (the Apple apps' too, and their Settings → Apps and Agents), **Connect a design tool**: Doop (a local instance's address goes in *Address*), Figma or *Another tool*, each with its **MCP server in Claude Code** (what `claude mcp list` shows: `doop` and `claude.ai Figma` by default) and optional notes for the agent. pm keeps no logins: the tools are the MCP servers you already set up in Claude Code, and Design is offered only while one is connected. `pm agent` runs `claude -p` on your Mac with your own Claude login, in no repository, allowed web search, page reading and the tools of those MCP servers only (no files or commands), from a prompt made of the task, its description, the client's and project's instructions and the list of connected tools.

It takes minutes and does not hold up other launches. When it is done pm posts what it made (a summary with links to each canvas, frame or file) as a comment on the task mentioning you, and moves it to In Review, as Research does. **Talking back:** a reply to that comment (`/ai …`, as for Research) is another design run in the same tools, with the conversation so far, so the AI goes on changing what it made; each answer is the next comment.

Replies follow the last run you started yourself: after **Research with AI** they are answered on the web, as they are while no design tool is connected. `GET`/`PATCH /v1/settings` carry `design_tools` (the whole list, `{ id, kind: doop|figma|other, name, server, url, notes }`), `GET /v1/tasks/:id` has `design_tools` (`{ id, kind, name }`), `POST /v1/launches` takes `{ task_id, action: "design", prompt? }` (409 with no tool connected), and `last_agent_type` can be `design`. The CLI leaves it to the apps.

## Open in terminal

Opens the terminal you chose (Rex by default; see [terminal.md](terminal.md)) in the repository folder. Rex opens the project's session (one per project, named with its slug) with a new tab for the task and switches the Rex app to it; Ghostty, iTerm 2 and Terminal open a new window or tab.

## Open in editor

Opens the repository folder in the editor you chose (Zed by default, or VS Code).

## Copy as prompt

Copies the task, written as a prompt, to the clipboard.

## Choosing the apps

**Which terminal and editor open.** Under **Settings → Mac helper** (and the Apple apps' Settings), **Open terminal in** (Rex, Ghostty, iTerm 2 or Terminal) and **Open editor in** (Zed or VS Code) are saved per person: each person's launches use their own. **pm repository** (the same place, and the Apple apps' Settings → Apps and Agents) is where pm itself is checked out on your Mac: with it set, *Update available* in the Mac and iPhone apps updates from it through pm agent instead of opening the release (see docs/operations.md).

**Which app an agent starts in.** Agents come in types, and each type has its own default app. **Coding** agents (Start Agent) use the app you
chose under **Settings → Mac helper → Coding agents in** (T3 Code, Claude Code or Codex); **research** agents
(Research with AI) use **Research agents in** (Claude, the one so far); **design** work (Design) runs in Claude too, in the design tools connected under **Design tools** just below. A project can use other apps for either (its settings; `default` follows
the account's setting again). The Start Agent menu picks a coding app for a single launch. `GET`/`PATCH /v1/settings` carry `agent_app` and
`research_app` (with `agent_apps` and `research_apps`), and a project `agent_app` and `research_app`.

| App | What starts |
| --- | --- |
| T3 Code (default) | The T3 thread described above. pm follows it afterwards: the Agents section shows when it is working or needs you. |
| Claude Code | A git worktree on the task's branch (from origin's default branch or the project's base branch) under `~/.pm/worktrees/<repository>/<branch>`, then `claude` with the task as its prompt in a new tab of your terminal, started in that worktree. |
| Codex | The same with `codex`. |

Claude Code and Codex need their command on PATH (run `pm agent install` again after changing PATH), your terminal installed, and the task's
prompt goes through a file (`~/.pm/worktrees/<repository>/.prompts/`). pm does not follow them afterwards, and a model or provider
(T3 Code's) does not apply to them.

A project with more than one repository folder asks which to use before it starts an agent, opens a terminal or the editor (the web and Apple apps show a list). The one exception is switching to a T3 thread that is already open for the task: pm finds it in any of the folders.

Agents don't push or open pull requests unless asked: the prompt says so. Turn that on for a client (its settings) and its agents push the branch and open a pull request when they finish;
a project can follow its client or set its own.
Merging is off too. Turn on **Merge when an agent finishes** for a project and the prompt tells the agent that, on success and with nothing more to
ask you, it waits for the pull request's checks to pass and merges it, or, when no pull request is opened, merges the branch into the default
branch. With **Merge when done** on, **Move to In Review when the pull request is merged** (also per project, off unless turned on) moves the task to its In Review status once `pm agent` sees the agent's pull request merged: Linear, ClickUp and Jira, where the team or list has such a status (GitHub has none, so nothing changes there). **Mark the task done when the pull request is merged** (also per project, off unless turned on, and in place of In Review when both are on) finishes the task at its source instead, and leaves it on Needs Me under **Merged, to wrap up** for the [Wrap up workflow](workflows.md#wrap-up). The New Task form has one split button, like Gmail's Send.

Its main action is the type of agent last started on that project: **Create & Code** (a task and a coding agent on it, the same as pressing Code on the new task; a project with several folders asks which to use) or **Create & Research** (a task and the AI researching it); with none started yet it is **Create & Code** where the project has a repository folder and plain **Create** where it has none. The arrow at its end drops down the others (**Create & Code** needs the folder, **Create** makes the task alone).

A task's own Agents section has the same split button, **Code** or **Research** first by what was last started on that task, else on its project (`last_agent_type` on `GET /v1/tasks/:id` and `GET /v1/projects`: `coding`, `research` or null), with the other type, another coding agent and *Add an existing thread…* in the arrow's menu. It ends with **Open a pull request when done** and **Merge when done** boxes, filled in from the project's settings
and changeable for that one task.
For a change people will see, the prompt also asks for a few screenshots: in the pull request when one is opened, otherwise as images in the agent's last reply. When a pull request is opened and the repository is on GitHub, the prompt also asks for screenshots, diagrams and reports to be attached to it as [GitHub artifacts](https://docs.github.com/en/pull-requests/reference/pull-request-artifacts) (a GitHub preview, turned on per account; images and video need GitHub's `gh pr-artifact` extension). When an agent needs a decision, the prompt asks it to write it with options and a recommendation, and pm shows it as a card to answer from (on the task and in Needs Me's **Decide**). **Decide** also shows the task's artifacts that bear on the decision, and highlights the choice the AI would make, with why. A task's **Artifacts** section gathers those screenshots and any link to another site the agent gave (as a card with the page's Open Graph picture, title and description, read through pm and remembered only in memory): see [apple.md](apple.md).
pm shows them on the task as small thumbnails under its pull request and its agent (see [apple.md](apple.md)): a pull request's are read from its description at GitHub, a reply's are
found in the T3 thread by `pm agent` and kept by pm.
