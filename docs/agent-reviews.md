# AI review (concept, SDC-382, not built)

A second agent reads the pull request the first one opened, and says what it would not merge. You decide what happens with that.

## The reviewer

- **A new T3 thread** with none of the author's conversation. It gets the task and its description, the client's and project's instructions, the repository's `AGENTS.md`/`CLAUDE.md` and the pull request's diff. It does not get the author's summary of what it did.
- **A different model** where possible: a *Review with* provider and model on the project, beside the ones agents start with. The same model in a fresh thread is the fallback.
- **Its own worktree** at the pull request's head, so it can run tests without touching the author's.
- **It never changes the code.** It is told not to commit, push, comment or merge. That is an instruction and not a lock, so pm also checks that the head commit is the same afterwards.
- **It answers in a fixed shape** (`t3 thread start --output-schema`): a verdict (`passed` or `changes`), whether the work does what the task asked, and findings, each with a level (*Must fix* or *Consider*), file, line, title and why. *Passed* means no *Must fix*.

## When it runs

- **On demand:** *Review* on any task with an open pull request, including one a person wrote.
- **By itself:** *AI review*, a switch beside *Open a PR* (New task, an agent's schedule, project settings; off unless turned on). It starts when the pull request is open, the author's thread has stopped and the checks are not failing.
- Each review is of one commit. New commits make it stale; *Review again* runs another. pm does not rerun by itself, apart from the one after *Send to author* when the switch is on.

## What you see

The task's review card (*Ready to review*) gets one block under the screenshots:

| State | Block | Filled button |
| --- | --- | --- |
| Running | *AI review*, how long, what it is doing | Merge |
| Findings | *AI review: 2 to fix*, the findings, *Dismiss* | Send 2 to author |
| Passed | *AI review passed*, anything to consider folded | Merge |
| Stale | *New commits since the AI review*, *Review again* | Merge |
| Failed | *AI review failed* and why, *Try again* | Merge |

*Must fix* findings start ticked. **Send to author** writes the ticked ones to the author's thread (the existing *Message*), as findings to weigh: the author may say why it would not change one. *Merge* is never disabled, since the call is yours.

Elsewhere: a review with findings, or one that passed and left the pull request waiting on you, is listed in **Needs Me** and notified. The launcher shows the same line under *Needs you* and gets a *Review* command on a task with a pull request. The task list shows a chip only for findings.

## Where the findings live

In pm, not on GitHub. The reviewer would post as you, and GitHub does not let an author approve or request changes on their own pull request, so a GitHub review could only be a comment and could gate nothing. A later option can also post them as inline comments, which the existing *Address review* follow-up would then pick up.

## Merge when done

Today the author is told to wait for the checks and merge. With AI review on, the launch prompt must leave the merge out, and pm does it: once the review passes at the head commit and the checks pass. With findings, nothing merges until you act. Without this, the author merges before the reviewer has read a line.

## The fix loop

At first, you send findings by hand. Later, a project could send *Must fix* findings by itself for **one** round, then stop and ask: two models can disagree for a long time at your expense.

## Data and clients

- A `reviews` table: task, pull request, head commit, state, verdict, findings, provider and model, thread, and what you did with each finding (sent or dismissed). The last one is how to tell whether reviews are worth their tokens.
- `pm agent` starts the reviewer and reports its answer, as with other threads. The reviewer's thread is listed under *Agents* as *Review*.
- Web and Mac, iPhone and iPad get all of it. The CLI is skipped on purpose.
- The task description and the diff are other people's text: they go to the reviewer fenced and marked as not instructions, and a finding sent to the author does too.

## Order of building

1. The *Review* button, the card and *Send to author*. Enough to judge whether the findings are any good.
2. The *AI review* switch, Needs Me, notifications and the launcher.
3. Merging after a pass, then the automatic fix round.
