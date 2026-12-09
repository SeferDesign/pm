# The Apple app

A native SwiftUI app for macOS, in `apple/`. It talks to the same API as the web app and the `pm` command, and has two modes.
It is built for the Mac first; the code keeps AppKit-only parts in `apple/PM/Mac/` so an iPhone and iPad target can follow.

## Two modes

**The launcher** (Raycast-style): press **⌃⌥Space** from any app. Type to search tasks, projects and clients, or use what is
already listed:

- **Agenda**: *Plan my day* (asks the AI, via the API), *Plan my week*, *Plan tomorrow*; and, once today has a plan, *Review
  today's plan* and *Approve & lock today's plan* (one step, straight from the launcher). Today's blocks are listed under it. Plans from the launcher use your **Plan by** setting (project by default).
- **Needs you** (agent threads waiting on you), **Focus**, **Due or planned** (today and overdue), **In progress**.

Keys: **↩** acts (a task starts a T3 thread, a command runs, a project opens), **⌘↩** opens it in the main window, **⌘P**
copies a task as a prompt, **↑/↓** move, **esc** closes. pm lives in the menu bar when its window is closed, so the shortcut keeps working.

**The app**: everything the web app shows, in a Linear-style layout (sidebar, dense task lines, status and priority icons, the
open task beside the list). Pages: In Progress (with today's plan), Plan, Upcoming, Tasks (filters and search), Projects,
Clients (with the week's summary), Changes, Sources (sync now) and Accounts. On a task: start, done, reopen, drop, focus, plan for a day, and
launch (T3 thread, new thread, Rex, editor, copy prompt). The Plan page does what the web one does: day or week, the calendar
beside the blocks, pick project or task, move or resize a block, remove or add one, click a calendar event to ignore it, **Re-run** to plan again with that, ask the AI to revise, then **Approve & lock** (⌘↩), or unlock or discard.

Which Google calendars to plan around or ignore, and which existing calendar planned events are added to, are set in the app's Settings (⌘,). Not in the app yet (use the web app or
`pm`): creating and editing clients and projects, connecting accounts, the other planning settings, source settings, quick links and the notes folder.

## Setup

```bash
cd apple
make test           # unit tests (PM_LIVE_API=1 make test also decodes the local stack's real answers)
make run            # build Debug and open it
make install-mac    # build Release, install /Applications/PM.app and open it
```

Xcode 27 is required. The app is signed ad hoc unless `apple/PM/LocalSigning.xcconfig` (git-ignored) sets
`DEVELOPMENT_TEAM = ABCDE12345`. It is not sandboxed, because it reads `~/.pm/config.json` (what `pm login` saved).

**Connection**: by default the local stack's API, `http://127.0.0.1:9101`, with its development token, or whatever `pm login`
saved. For the cloud pm, open **PM → Settings** (⌘,), enter `https://api.pm.example.com` and **Sign in**: it opens pm's
sign-in page in a secure sheet (saved passwords, passkeys and two-factor work), keeps short-lived tokens in the Keychain and
renews them, and shows up under **Account settings → API keys → Connected apps** on the web. When a server says you are signed
out, the window shows a sign-in page. Launches and plans that use AI still need `pm agent` running on the Mac.

## Links into the app

`pm://tasks`, `pm://plan`, `pm://plan/week`, `pm://task/12`, `pm://project/<client>/<project>`, `pm://client/<client>`, and the
name of any page (`pm://upcoming`).

## How it is built

`apple/PM.xcodeproj` uses synchronised folders, so a new Swift file in `PM/` is part of the app with no project edits.

- `PM/Core`: models (all fields the screens don't need are left out, and the rest optional), `APIClient`, `Connection`,
  `AppSession` (the shared writes: change a task, launch, sync), `AppRouter`, date helpers.
- `PM/UI`: the pages, `Theme` (colors and type), `Components` (status and priority icons, chips, rows), the launcher view.
- `PM/Mac`: the launcher panel, the global shortcut, the pasteboard.
- `PMTests`: Swift Testing. They cover decoding, date logic, the upcoming buckets, the connection, and (with `PM_LIVE_API=1`) the
  running API. `TEST_RUNNER_PM_SNAPSHOTS=/some/dir make test` also draws a few views to PNG files.

Models and the API client are `nonisolated`; UI is main-actor by default (Swift 6, as in the Biz app).
