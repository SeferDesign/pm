# AI review

A second agent reads a pull request and says what it would not merge. You decide what happens with that.

## The reviewer

- A new T3 thread with none of the author's conversation. It gets the task and its description, the client's and project's instructions and the pull request's commits, not the pull request's own description.
- With T3 Code's **Thread groups** on, it sits in one group with the thread that opened the pull request (else the task's newest T3 thread). The reviewer groups itself, as the `t3` command cannot; if it does not, the review is unaffected. Not a side chat: T3 Code's side chat is a fork of the author's conversation.
- Its own worktree at the pull request's head, so it can run tests without touching the author's.
- It is told to change nothing: no commits, pushes, comments or merges. That is an instruction, not a lock.
- It answers in a fixed shape (`t3 thread start --output-schema`): whether the work does what the task asked, and findings, each *Must fix* or *Consider* with file, line, title and why. It passes when nothing is *Must fix*.
- The project's **Review with** provider and model choose who reviews. Left empty, T3 Code's default does.

## When it runs

- **On demand:** **Review** on a task's review card (and in ⌘K on Apple), for an open GitHub pull request of a project with a folder.
- **By itself:** with **AI review** on (beside *Open a PR* in New task and an agent's schedule, and in project settings; off unless turned on). It starts once the pull request an agent opened is open, the task's threads have stopped and the checks are not failing. After **Send to author**, it runs once more when the author has pushed.

AI review turns **Merge** off: you merge.

## What you see

One block on the task's review card:

| State | Block |
| --- | --- |
| Running | How long, what it is doing, **Open in T3 Code** |
| Findings | *N to fix*, *Must fix* ticked, **Send N to author**, **Dismiss** |
| Passed | Passed, with anything to consider |
| New commits | **Review again** |
| Failed | Why, **Try again** |

**Send to author** writes the ticked findings to the author's thread, or starts an agent on them when that thread is gone, as findings to weigh: the author may say why it would not change one.

A finished review is listed in **Needs Me** under *AI review* and notified, and shows under *Needs you* in the launcher. Findings stay in pm, not on GitHub: GitHub does not let an author approve or request changes on their own pull request.

## Sending failures back by itself

A project can **send failing checks and review findings to the agent** (project settings, off unless turned on; `auto_fix`). For a pull request one of pm's agents opened, once that agent has stopped:

- Failing checks are sent to its thread, once for each commit.
- A review with *Must fix* findings on the current commit sends those findings, as **Send to author** does.

Each happens at most twice for a pull request, and pm waits for the agent to have had its turn in between. After that, review findings stay in Needs Me, and checks that still fail are notified once. Nothing is written to a thread that is done, and a thread watching its own pull request is left to it. The task's activity lists what was sent. Who reviewed, who wrote and how it went are on **Agent Runs** under *AI reviews*.

## API

- `POST /v1/tasks/:id/reviews` `{ url? }` starts a review (needs the run permission).
- `POST /v1/tasks/:id/reviews/:review/send` `{ findings: [index] }` and `POST …/dismiss`.
- `GET /v1/tasks/:id` has `ai_reviews`; `ai_review` is accepted on tasks, schedules and projects, with `review_provider` and `review_model` on projects.

`pm agent` starts the reviewer and reports its answer. The CLI has no command for it, on purpose.

## Not built

Merging after a pass, posting them as comments on GitHub, a chip in task lists, and checking that the reviewer left the head commit alone.
