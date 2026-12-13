//! Rex tabs, and the terminal agents (Claude Code, Codex) that run in one, each in a worktree of its own under `~/.pm/worktrees/`.

use super::*;

pub(super) fn rex_binary() -> Result<PathBuf> {
    which("rex").or_else(|| Some(PathBuf::from(REX_APP_PATH)).filter(|path| path.is_file()))
        .ok_or_else(|| coded("launch_failed", "Rex is not installed (no rex on PATH or in /Applications/Rex.app)"))
}

/// The session labelled `label` in `rex ls --json` output.
pub fn rex_session(listing: &str, label: &str) -> Option<String> {
    let value: Value = serde_json::from_str(listing).ok()?;
    value.get("sessions")?.as_array()?.iter()
        .find(|session| session.get("label").and_then(Value::as_str) == Some(label))
        .and_then(|session| session.get("session_id").and_then(Value::as_str)).map(String::from)
}

/// Opens the project's Rex session (one per project, labelled with its slug), with a tab for the task if there is one.
pub(super) fn open_rex(repo: &Path, project: Option<&Value>, task: Option<&Value>) -> Result<Outcome> {
    open_rex_tab(repo, repo, project, task, None)
}

/// `open_rex`, where the task's tab starts in `tab_dir` (a worktree) and may run `command` (an agent) instead of a shell.
pub(super) fn open_rex_tab(repo: &Path, tab_dir: &Path, project: Option<&Value>, task: Option<&Value>, command: Option<&[&str]>) -> Result<Outcome> {
    let rex = rex_binary()?;
    let label = project.and_then(|project| text(project, "slug")).or_else(|| task.and_then(|task| text(task, "project_slug")))
        .map(String::from)
        .unwrap_or_else(|| repo.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| "pm".into()));
    let repo_text = repo.to_string_lossy();
    let listing = run_command(&rex, &["ls", "--json"], None, None)?;
    if !listing.ok {
        bail!(coded("launch_failed", format!("rex ls failed (is Rex running?): {}", listing.stderr.trim())));
    }
    let mut window_id = None;
    let (session, created) = match rex_session(&listing.stdout, &label) {
        Some(session) => (session, false),
        None => {
            let made = run_command(&rex, &["new", &label, "-c", &repo_text, "--window", &label, "--json"], None, None)?;
            if !made.ok {
                bail!(coded("launch_failed", format!("rex new failed: {}", made.stderr.trim())));
            }
            let value: Value = serde_json::from_str(made.stdout.trim()).unwrap_or(Value::Null);
            let id = value.get("session_id").and_then(Value::as_str).map(String::from).unwrap_or_else(|| label.clone());
            window_id = value.pointer("/initial_windows/0/window_id").and_then(Value::as_str).map(String::from);
            (id, true)
        }
    };
    let mut message = format!("{} the Rex session {label}", if created { "Created" } else { "Opened" });
    if let Some(task) = task {
        let window = text(task, "branch").or_else(|| text(task, "title")).unwrap_or("task");
        let tab_text = tab_dir.to_string_lossy();
        let mut args = vec!["window", "new", window, "-s", &session, "-c", &tab_text, "--json"];
        if let Some(command) = command {
            // The agent runs through the login shell with its startup files (so `claude` or `codex` is on PATH), and the tab stays when it exits.
            args.extend(["--keep-open", "--interactive", "--"]);
            args.extend(command);
        }
        let made = run_command(&rex, &args, None, None)?;
        if !made.ok {
            bail!(coded("launch_failed", format!("rex window new failed: {}", made.stderr.trim())));
        }
        window_id = rex_window_id(&made.stdout);
        message = format!("{message} with a tab for {window}");
    }
    // Bring Rex forward, then switch it to the session and the new tab.
    run_command("open", &["-a", "Rex"], None, None).ok();
    if !select_in_rex_app(&rex, &session, window_id.as_deref()) {
        message = format!("{message}; pick it in Rex's sidebar (pm could not switch the Rex app to it)");
    }
    Ok(Outcome { message, url: None })
}

/// The branch's name as one folder name.
pub(super) fn folder_name(branch: &str) -> String {
    branch.chars().map(|letter| if letter.is_ascii_alphanumeric() || matches!(letter, '-' | '_' | '.') { letter } else { '-' }).collect()
}

/// Where Claude Code and Codex get a worktree of their own for a task: `~/.pm/worktrees/<repo>/<branch>`.
pub fn worktree_path(repo: &Path, branch: &str) -> PathBuf {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    home.join(".pm").join("worktrees").join(folder_name(&repo.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| "repo".into()))).join(folder_name(branch))
}

/// A worktree on `branch` (new, from `base`), reusing the folder when an earlier launch already made it. Returns whether it was new.
pub(super) fn ensure_worktree(repo: &Path, path: &Path, branch: &str, base: &str) -> Result<bool> {
    if path.join(".git").exists() {
        return Ok(false);
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).with_context(|| format!("could not make {}", parent.display()))?;
    }
    // Fresh from the remote, when there is one (a repository without one still works from its own branches).
    if base.starts_with("origin/") {
        run_command("git", &["fetch", "origin", "--quiet"], Some(repo), None).ok();
    }
    let target = path.to_string_lossy();
    let made = run_command("git", &["worktree", "add", "-b", branch, &target, base], Some(repo), None)?;
    if made.ok {
        return Ok(true);
    }
    // The branch exists already (an earlier attempt, or the pull request's): work on it as it is.
    if made.stderr.contains("already exists") || made.stderr.contains("already used by worktree") {
        let reused = run_command("git", &["worktree", "add", &target, branch], Some(repo), None)?;
        if reused.ok {
            return Ok(true);
        }
        bail!(coded("launch_failed", format!("git worktree add failed: {}", first_line(&reused.stderr).unwrap_or("no output"))));
    }
    bail!(coded("launch_failed", format!("git worktree add failed: {}", first_line(&made.stderr).unwrap_or("no output"))))
}

/// Claude Code or Codex: the task's prompt in a new worktree, run in a tab of the project's Rex session.
pub(super) fn start_terminal_agent(action: Action, repo: &Path, project: Option<&Value>, task: &Value, extras: &Extras) -> Result<Outcome> {
    let command = action.terminal_command().context("not an agent that runs in a terminal")?;
    which(command).ok_or_else(|| coded("launch_failed", format!("the {command} command is not on PATH, so pm cannot start {}. Install it, or choose another app in Settings", action.app_name())))?;
    let prompt = extras.prompt.as_deref().or_else(|| text(task, "prompt")).context("the task has no prompt")?;
    let branch = text(task, "branch").context("the task has no branch")?;
    let base = base_branch(repo, project.and_then(|project| text(project, "base_branch")));
    let path = worktree_path(repo, branch);
    let created = ensure_worktree(repo, &path, branch, &base)?;
    // The prompt goes in a file so a long one never has to fit on a command line, and is read back when the agent starts.
    let prompts = path.parent().map(|dir| dir.join(".prompts")).context("no folder for the prompt")?;
    std::fs::create_dir_all(&prompts)?;
    let file = prompts.join(format!("{}.md", folder_name(branch)));
    std::fs::write(&file, prompt).with_context(|| format!("could not write {}", file.display()))?;
    let script = format!("exec {command} \"$(cat \"$1\")\"");
    let file_text = file.to_string_lossy();
    let outcome = open_rex_tab(repo, &path, project, Some(task), Some(&["sh", "-c", &script, "sh", &file_text]))?;
    Ok(Outcome {
        message: format!(
            "Started {} on {branch} {} ({}): {}",
            action.app_name(),
            if created { format!("from {base}") } else { "in its existing worktree".into() },
            path.display(),
            outcome.message
        ),
        url: None,
    })
}

/// The window id in `rex window new --json` output.
pub fn rex_window_id(output: &str) -> Option<String> {
    let value: Value = serde_json::from_str(output.trim()).ok()?;
    value.get("window_id").or_else(|| value.pointer("/window/window_id")).and_then(Value::as_str).map(String::from)
}

/// The Rex app's client id in `rex client ls --json` output (Rex also lists CLI and other clients).
pub fn rex_app_client(listing: &str) -> Option<String> {
    let value: Value = serde_json::from_str(listing.trim()).ok()?;
    let list = value.get("clients").and_then(Value::as_array).cloned().or_else(|| value.as_array().cloned())?;
    list.iter().find(|client| client.pointer("/info/kind").and_then(Value::as_str) == Some("app"))
        .and_then(|client| client.get("client_id").or_else(|| client.get("id")).and_then(Value::as_str)).map(String::from)
}

/// Switches the Rex app to the session, at a window (tab) if given. The app may take a moment to connect after
/// `open -a Rex` starts it, so this retries for a few seconds. Returns whether it worked.
pub(super) fn select_in_rex_app(rex: &Path, session: &str, window: Option<&str>) -> bool {
    let mut args = vec![format!("session_id={session}")];
    if let Some(window) = window {
        args.push(format!("window_id={window}"));
    }
    for attempt in 0..10 {
        if attempt > 0 {
            std::thread::sleep(std::time::Duration::from_millis(500));
        }
        let Some(app) = run_command(rex, &["client", "ls", "--json"], None, None).ok().and_then(|ran| rex_app_client(&ran.stdout)) else { continue };
        let mut command = vec!["-C", app.as_str(), "do", "session.select"];
        command.extend(args.iter().map(String::as_str));
        if run_command(rex, &command, None, None).map(|ran| ran.ok).unwrap_or(false) {
            return true;
        }
    }
    false
}
