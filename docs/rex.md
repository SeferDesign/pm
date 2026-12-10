# Rex

[Rex](https://www.superlogical.com/rex/docs/what-is-rex) is a terminal app with persistent sessions. pm uses its
`rex` command (from PATH, else inside `/Applications/Rex.app`).

- Each project gets one Rex session, labelled with the project's slug, started in the repository folder.
- **Open in Rex** on a task adds a tab to that session, named for the task's branch, in the repository folder.
- **Rex** on a project (or `pm rex <project>`) opens the session, creating it if needed.
- A project with several repository folders asks which one to use (`pm rex <project> --repo <name or path>`); the session is still one per project, and its tab starts in the chosen folder.

pm then brings Rex to the front and switches it to the session, at the new tab (or the session's first window when it
was just created), through the Rex app's `session.select` action. If the Rex app can't be reached, the launch still
succeeds and its message says to pick the session in Rex's sidebar.

Claude Code and Codex agents run in a Rex tab too: pm makes a worktree for the task, then adds a tab to the project's session
(`rex window new <branch> -s <session> -c <worktree> --keep-open --interactive -- sh -c 'exec claude "$(cat <prompt file>)"'`), so the
tab stays open when the agent exits.

Commands pm runs: `rex ls --json`, `rex new <slug> -c <repo> --window <slug> --json`,
`rex window new <branch> -s <session> -c <repo> --json`, `rex client ls --json` (to find the Rex app), and
`rex -C <app> do session.select session_id=<id> window_id=<id>`.
