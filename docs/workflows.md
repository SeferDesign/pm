# Workflows

A workflow is a short guided flow for a job you do now and then, rather than a page you keep open. Each lives at `/workflows/<name>` on
the web and has a screen in the Mac, iPhone and iPad app. They are reached from the page they belong to, from **⌘K** (the search
palette on the web, the launcher in the app) and, for Wrap up, from Needs Me. The `pm` command has none of them on purpose (it is thin:
see [cli.md](cli.md)).

| Workflow | Where | What it does |
| --- | --- | --- |
| **Onboard Client** | Clients → *Onboard Client* | Sets up a client or a project in pm and, when work is managed in Linear, there too; can make a GitHub repository. |
| **New Meeting** | Notes → *New Meeting* | Starts a note for a meeting with its agenda, notes and action items, tied to a client and optionally one of its projects (`POST /v1/workflows/meeting`). |
| **Wrap up** | Needs Me → *Merged, to wrap up*, a task's More menu → *Wrap up…*, ⌘K → *Wrap Up a Merged PR* | Closes the loop on a task once its pull request merged. See below. |

## Wrap up

After a pull request merges, nothing about its task has changed unless you made it so. **Wrap up** shows the task and the pull
requests that merged for it (title, size, description, screenshots), then lets you do any of these, each optional:

1. **Mark the task done** at its source (a GitHub issue is closed). Already done: nothing to do.
2. **Say what shipped.** *Draft with AI* writes a short note from the task and its pull requests; you edit it. The AI runs through
   `pm agent` on your Mac like a call's summary does, so the button is off while it is not running. The note is kept in pm and is shown
   on the task page under *Wrapped up*. Nothing is posted at the source.
3. **Tell the client.** One line in plain words ("The new checkout is live"), drafted by the same AI request. With *Add to the client's
   notes* it is added, dated, at the top of the client's **Client updates** note (made on first use, in the client's folder, and mirrored
   to `~/.pm/notes` by `pm agent` like any note).
4. **See what is unblocked**: open tasks that named this one as their blocker, and those that still wait on something else. Only Linear
   says what blocks a task, so only Linear tasks are found.

Each step answers for itself: if the source refuses *done*, the note and the client's line are still saved, and the answer says which
step failed. *Skip it* takes a task off the list without a note.

**Finding them.** A task whose agent's pull request merged in the last 30 days, and that you have not wrapped up or skipped, is listed
on Needs Me under **Merged, to wrap up** (it counts toward the Needs Me number, and comes before *In review*, so a merged task that is in
review shows once, there), on the Wrap up page, and in the launcher. pm learns of a merge from `pm agent`'s report of the thread, so a
pull request you merge by hand without an agent is not found: use *Wrap up…* in the task's More menu, which works on any task. It is
not a notification: nothing is sent when a pull request merges.

**Finishing the task for you.** Off by default, each project can **mark the task done when its pull request is merged** (Project →
*Mark the task done when the pull request is merged*; `finish_on_merge`). It applies where *Move to In Review when merged* does (a
task that merges when done) and takes its place if both are on. It only finishes the task: the note and the client's line are still
written in Wrap up, where the task stays listed.

### API

| | |
| --- | --- |
| `GET /v1/wrap-ups` | `{ count, items: [{ task, merged_at }] }`: the list above, newest merge first. |
| `GET /v1/tasks/:id/wrap-up` | The task, its merged pull requests (read live from GitHub; `details` is null with a `problem` when one cannot be read), what was saved (`wrap_up`), `unblocked`, `still_blocked`, the client, `can_finish`, `finish_on_merge` and `agent_online`. |
| `POST /v1/tasks/:id/wrap-up/draft` | Asks the AI (202 with the launch id; 409 when `pm agent` is not running). `GET /v1/tasks/:id/wrap-up/draft/:launch` answers `{ status, outcome, client_update, message }`. |
| `POST /v1/tasks/:id/wrap-up` | `{ mark_done, outcome_note, client_update, add_to_client_notes, skip, today }`. Answers the task, the saved `wrap_up`, a `steps` object (`done`, `client_note`, each `{ ok, … }`) and what is now unblocked. |
| `GET /v1/tasks/:id` | Also has `wrap_up` (null until wrapped up or skipped). |

Wrapping up again replaces the saved note; the client's line is added to the client's notes only once for the same text.
