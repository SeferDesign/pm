# Terminals and editors

**Open in terminal** and **Open in editor** (on a task, in its menu, and on a project) open the project's repository folder on your
Mac, in the app you chose. The choice is saved per person, so everyone who uses the same pm has their own:

- **Open terminal in**: Rex (default), Ghostty, iTerm 2 or Terminal.
- **Open editor in**: Zed (default) or VS Code.

Change them under **Connections → Sources → pm agent** on the web, or **Settings → Apps and Agents** in the Mac, iPhone and iPad apps
(`terminal_app` and `editor_app` in `GET`/`PATCH /preferences`). The API reads them when a launch is queued and puts them in its
options, so `pm agent` needs no account of its own. A launch queued before this existed (`rex`) is a terminal launch.

**Claude Code and Codex agents run in your terminal too** (see the README's *Launching work*): pm makes a worktree for the task, then
opens a tab or window there that runs the agent with the task's prompt. The tab stays open when the agent exits.

## Rex

[Rex](https://www.superlogical.com/rex/docs/what-is-rex) is a terminal app with persistent sessions. pm uses its
`rex` command (from PATH, else inside `/Applications/Rex.app`).

- Each project gets one Rex session, labelled with the project's slug, started in the repository folder.
- **Open in terminal** on a task adds a tab to that session, named for the task's branch, in the repository folder.
- **Open in terminal** on a project opens the session, creating it if needed.
- A project with several repository folders asks which one to use; the session is still one per project, and its tab starts in the chosen folder.

pm then brings Rex to the front and switches it to the session, at the new tab (or the session's first window when it
was just created), through the Rex app's `session.select` action. If the Rex app can't be reached, the launch still
succeeds and its message says to pick the session in Rex's sidebar.

An agent runs in a Rex tab with
`rex window new <branch> -s <session> -c <worktree> --keep-open --interactive -- sh -c 'exec claude "$(cat <prompt file>)"'`.

Commands pm runs: `rex ls --json`, `rex new <slug> -c <repo> --window <slug> --json`,
`rex window new <branch> -s <session> -c <repo> --json`, `rex client ls --json` (to find the Rex app), and
`rex -C <app> do session.select session_id=<id> window_id=<id>`.

## Ghostty, iTerm 2 and Terminal

These have no sessions, so each launch opens a new window (Ghostty, Terminal) or a tab in the front window (iTerm 2), titled with the
task's branch (or the project's slug), in the repository folder or the agent's worktree.

- **Ghostty**: `open -na Ghostty --args --working-directory=<folder> --title=<title>` (an agent adds `--wait-after-command=true -e <your shell> -l -i -c 'exec ...'`, so
  it runs with your shell's PATH and the window stays open afterwards). Ghostty starts a new instance of the app each time, which is how its
  command line opens windows on a Mac.
- **iTerm 2** and **Terminal**: pm drives them with AppleScript (`osascript`) and types `cd <folder> && <command>` into the new tab.
  The first time, macOS asks whether `pm` may control the app (System Settings → Privacy & Security → Automation); allow it.

An app that is not installed fails the launch with a message saying so; choose another in Settings.

## Editors

pm runs the editor's command (`zed`, or `code` for VS Code) with the folder when it is on PATH, and otherwise opens the folder
with the app itself (`open -a Zed`, `open -a "Visual Studio Code"`). An older API that does not name an editor uses
`pm config --editor` (see [cli.md](cli.md)), else the first of zed, code and cursor found.
