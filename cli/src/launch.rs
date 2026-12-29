//! Starting work on this Mac: an agent (a T3 thread, or Claude Code or Codex in a terminal tab) in a new worktree, a terminal
//! (Rex, Ghostty, iTerm 2 or Terminal), the editor (Zed or VS Code), or the prompt on the clipboard.
//! `pm launch` runs these directly; `pm agent` runs them for launches queued from the web app.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use anyhow::{Context, Result, bail};
use serde_json::{Value, json};

use crate::out::coded;

mod desktop;
mod review;
mod rex;
mod t3;
mod terminal;
pub mod update;
mod work;

// What the modules hold is reached as `launch::name` and by the tests below, as before.
pub use desktop::*;
pub use review::*;
pub use rex::*;
pub use t3::*;
pub use terminal::*;
pub use work::*;

pub const REX_APP_PATH: &str = "/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    T3,
    Claude,
    Codex,
    Terminal,
    Editor,
    Copy,
}

impl Action {
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "t3" => Some(Self::T3),
            "claude" => Some(Self::Claude),
            "codex" => Some(Self::Codex),
            // `rex` is what the terminal launch was called before the terminal could be chosen.
            "terminal" | "rex" => Some(Self::Terminal),
            "editor" => Some(Self::Editor),
            "copy" => Some(Self::Copy),
            _ => None,
        }
    }
}

impl Action {
    /// The command for an agent that runs in a terminal (the app's name), if this is one.
    fn terminal_command(self) -> Option<&'static str> {
        match self {
            Self::Claude => Some("claude"),
            Self::Codex => Some("codex"),
            _ => None,
        }
    }

    /// The app's name for people: "Claude Code", "Codex", "T3 Code".
    pub fn app_name(self) -> &'static str {
        match self {
            Self::T3 => "T3 Code",
            Self::Claude => "Claude Code",
            Self::Codex => "Codex",
            Self::Terminal => "the terminal",
            Self::Editor => "the editor",
            Self::Copy => "the clipboard",
        }
    }
}

/// What a launch did, for people and for the Launches page.
#[derive(Debug, Default)]
pub struct Outcome {
    pub message: String,
    pub url: Option<String>,
    /// The branch a new thread was started on, when it is not the one the task asked for (that one was taken already).
    pub branch: Option<String>,
}

fn text<'a>(value: &'a Value, field: &str) -> Option<&'a str> {
    value.get(field).and_then(Value::as_str).filter(|text| !text.trim().is_empty())
}

/// Runs one launch. `task` is optional for the terminal and the editor, which can open a whole project.
/// What a launch can be told beyond the task and the project.
#[derive(Debug, Default, Clone)]
pub struct Extras {
    /// Start a fresh T3 thread even when one for the task is still open.
    pub new_thread: bool,
    /// The prompt as edited before launching, instead of the task's own.
    pub prompt: Option<String>,
    /// A provider instance and model for this thread, instead of the project's (T3 needs both together).
    pub provider: Option<String>,
    pub model: Option<String>,
    /// Which of the project's folders to start in, as listed (or its name), when the project has more than one.
    pub repo: Option<String>,
    /// The terminal to open (`rex`, `ghostty`, `iterm` or `terminal`), and the editor (`zed` or `vscode`): the person's choice, from the API.
    pub terminal: Option<String>,
    pub editor: Option<String>,
    /// The task's own branch name, which later rounds of a recurring task add `-2`, `-3` to (see `free_branch`).
    pub branch_root: Option<String>,
}

impl Extras {
    /// What a queued launch carries in its `options`.
    pub fn from_options(options: &Value) -> Self {
        let field = |name: &str| options.get(name).and_then(Value::as_str).filter(|text| !text.trim().is_empty()).map(String::from);
        Self { new_thread: options.get("new_thread").and_then(Value::as_bool) == Some(true), prompt: field("prompt"), provider: field("provider"), model: field("model"), repo: field("repo"), terminal: field("terminal"), editor: field("editor"), branch_root: field("branch_root") }
    }
}

/// The provider and model for a thread: the launch's own if it has both, else the project's, else T3's default.
pub fn agent_choice(project: Option<&Value>, extras: &Extras) -> Option<(String, String)> {
    let own = extras.provider.clone().zip(extras.model.clone());
    own.or_else(|| project.and_then(|project| text(project, "agent_provider").zip(text(project, "agent_model")).map(|(provider, model)| (provider.to_string(), model.to_string()))))
}

pub fn run(action: Action, project: Option<&Value>, task: Option<&Value>, editor: Option<&str>, extras: &Extras) -> Result<Outcome> {
    if action == Action::Copy {
        let task = task.ok_or_else(|| coded("invalid_input", "copying a prompt needs a task"))?;
        let prompt = text(task, "prompt").context("the task has no prompt")?;
        copy_to_clipboard(prompt)?;
        return Ok(Outcome { message: format!("Copied the prompt for branch {}", text(task, "branch").unwrap_or("?")), url: None, branch: None });
    }
    let choices = repo_choices(project, task);
    if choices.is_empty() {
        bail!(coded("invalid_input", "set the project's repository folder first (`pm project edit <project> --repo <folder>`)"));
    }
    let asked = match extras.repo.as_deref() {
        Some(asked) => Some(match_repo(&choices, asked)?),
        None => (choices.len() == 1).then(|| choices[0].clone()),
    };
    let folder = |repo: &str| -> Result<PathBuf> {
        let repo = expand_home(repo);
        if !repo.is_dir() {
            bail!(coded("launch_failed", format!("{} is not a folder on this Mac", repo.display())));
        }
        Ok(repo)
    };
    // A project with several folders needs one chosen, except for a T3 thread that is already open, which is found in any of them.
    if action == Action::T3 {
        let repo = asked.as_deref().map(folder).transpose()?;
        let all: Vec<PathBuf> = choices.iter().map(|choice| expand_home(choice)).filter(|path| path.is_dir()).collect();
        return start_t3(repo.as_deref(), &all, &choices, project, task.ok_or_else(|| coded("invalid_input", "a T3 thread needs a task"))?, extras);
    }
    let Some(asked) = asked else { bail!(choose_repo_error(&choices)) };
    let repo = folder(&asked)?;
    match action {
        Action::Terminal => open_terminal(extras.terminal_app()?, &repo, &repo, project, task, None),
        Action::Claude | Action::Codex => start_terminal_agent(action, &repo, project, task.ok_or_else(|| coded("invalid_input", format!("{} needs a task", action.app_name())))?, extras),
        Action::Editor => open_editor(&repo, editor, extras.editor.as_deref()),
        Action::T3 | Action::Copy => unreachable!(),
    }
}

/// The folders a project can be worked on in: its `repos`, or its one `repo_path` (a task carries them as `project_repos`).
pub fn repo_choices(project: Option<&Value>, task: Option<&Value>) -> Vec<String> {
    let list = |value: &Value, many: &str, one: &str| -> Vec<String> {
        let mut found: Vec<String> = value.get(many).and_then(Value::as_array).map(|list| list.iter().filter_map(Value::as_str).filter(|path| !path.trim().is_empty()).map(String::from).collect()).unwrap_or_default();
        if found.is_empty() && let Some(path) = text(value, one) {
            found.push(path.to_string());
        }
        found
    };
    let own = project.map(|project| list(project, "repos", "repo_path")).unwrap_or_default();
    if own.is_empty() { task.map(|task| list(task, "project_repos", "project_repo_path")).unwrap_or_default() } else { own }
}

/// Which folder was meant by `asked`: one as listed, or its name (the last part) when only one folder has it.
pub fn match_repo(choices: &[String], asked: &str) -> Result<String> {
    let asked = asked.trim();
    let name = |path: &str| path.trim_end_matches('/').rsplit('/').next().unwrap_or(path).to_string();
    if let Some(found) = choices.iter().find(|choice| choice.as_str() == asked || expand_home(choice) == expand_home(asked)) {
        return Ok(found.clone());
    }
    let named: Vec<&String> = choices.iter().filter(|choice| name(choice).eq_ignore_ascii_case(asked)).collect();
    match named.as_slice() {
        [only] => Ok((*only).clone()),
        [] => bail!(coded("invalid_input", format!("{asked} is not one of the project's folders:\n{}", listed(choices)))),
        _ => bail!(coded("invalid_input", format!("more than one folder is called {asked}, so give its whole path:\n{}", listed(choices)))),
    }
}

fn listed(choices: &[String]) -> String {
    choices.iter().map(|choice| format!("  {choice}")).collect::<Vec<_>>().join("\n")
}

fn choose_repo_error(choices: &[String]) -> anyhow::Error {
    coded("invalid_input", format!("the project has {} folders: choose one with --repo <name or path>:\n{}", choices.len(), listed(choices)))
}

pub fn expand_home(path: &str) -> PathBuf {
    match path.strip_prefix("~/") {
        Some(rest) => std::env::var_os("HOME").map(|home| PathBuf::from(home).join(rest)).unwrap_or_else(|| PathBuf::from(path)),
        None => PathBuf::from(path),
    }
}

/// The first program by this name on PATH.
pub fn which(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path).map(|dir| dir.join(name)).find(|candidate| candidate.is_file())
}

struct Ran {
    ok: bool,
    stdout: String,
    stderr: String,
}

fn run_command(program: impl AsRef<std::ffi::OsStr>, args: &[&str], cwd: Option<&Path>, stdin: Option<&str>) -> Result<Ran> {
    let program = program.as_ref();
    let mut command = Command::new(program);
    command.args(args).stdout(Stdio::piped()).stderr(Stdio::piped()).stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() });
    if let Some(cwd) = cwd {
        command.current_dir(cwd);
    }
    let mut child = command.spawn().map_err(|error| coded("launch_failed", format!("could not run {}: {error}", program.to_string_lossy())))?;
    if let Some(input) = stdin {
        child.stdin.take().context("no stdin")?.write_all(input.as_bytes())?;
    }
    let output = child.wait_with_output()?;
    Ok(Ran { ok: output.status.success(), stdout: String::from_utf8_lossy(&output.stdout).into(), stderr: String::from_utf8_lossy(&output.stderr).into() })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_branch_that_is_taken_goes_on_to_the_next_free_name() {
        let taken = |names: &'static [&'static str]| move |name: &str| names.contains(&name);
        assert_eq!(free_branch("CU-1_Update", "CU-1_Update", taken(&[])), "CU-1_Update");
        assert_eq!(free_branch("CU-1_Update", "CU-1_Update", taken(&["CU-1_Update"])), "CU-1_Update-2");
        assert_eq!(free_branch("CU-1_Update", "CU-1_Update", taken(&["CU-1_Update", "CU-1_Update-2"])), "CU-1_Update-3");
        // The server's own next round is tried first, then the ones after it.
        assert_eq!(free_branch("CU-1_Update-2", "CU-1_Update", taken(&["CU-1_Update", "CU-1_Update-2"])), "CU-1_Update-3");
        assert_eq!(free_branch("CU-1_Update-2", "CU-1_Update", taken(&["CU-1_Update"])), "CU-1_Update-2");
    }

    #[test]
    fn a_configured_base_branch_is_taken_from_origin() {
        let here = Path::new(".");
        assert_eq!(base_branch(here, Some("develop")), "origin/develop");
        assert_eq!(base_branch(here, Some("upstream/main")), "upstream/main");
    }

    #[test]
    fn thread_ids_are_found_whatever_they_are_called() {
        assert_eq!(thread_id(r#"{"threadId":"t1"}"#).as_deref(), Some("t1"));
        assert_eq!(thread_id(r#"{"thread":{"id":"t2"}}"#).as_deref(), Some("t2"));
        assert_eq!(thread_id("not json"), None);
    }

    #[test]
    fn t3_says_how_a_waited_message_went() {
        let done = parse_reply(r#"{"threadId":"t1","runId":"r1","status":"completed","reply":" Fixed it. ","error":null}"#).unwrap();
        assert_eq!((done.status.as_str(), done.reply.as_deref(), done.error), ("completed", Some("Fixed it."), None));
        let waiting = parse_reply(r#"{"threadId":"t1","runId":"r1","status":"waiting","reply":null,"error":null,"output":{"a":1}}"#).unwrap();
        assert_eq!((waiting.status.as_str(), waiting.reply), ("waiting", None));
        let failed = parse_reply(r#"{"status":"failed","reply":"","error":"boom"}"#).unwrap();
        assert_eq!((failed.reply, failed.error.as_deref()), (None, Some("boom")));
        // The answer to a question the thread was waiting on has no run to follow.
        assert_eq!(parse_reply(r#"{"threadId":"t1","requestId":"q","delivery":"answered"}"#).unwrap().status, "answered");
        assert_eq!(parse_reply("Queued."), None);
        assert_eq!(parse_reply(r#"{"delivery":"queued"}"#), None);
    }

    #[test]
    fn finder_dialogs_are_scripted_safely() {
        assert_eq!(pick_script("folder", "Choose the \"repo\"", Some("/Users/me/sites"), &[]), vec![
            "activate".to_string(),
            r#"POSIX path of (choose folder with prompt "Choose the \"repo\"" default location (POSIX file "/Users/me/sites"))"#.to_string(),
        ]);
        assert_eq!(pick_script("file", "Notes", None, &[".md".into(), "markdown".into()])[1],
            r#"POSIX path of (choose file with prompt "Notes" of type {"md", "markdown"})"#);
    }

    #[test]
    fn an_open_thread_for_the_task_is_found_by_what_pm_knows_or_its_title_and_branch() {
        let listing = json!([
            { "threadId": "a", "title": "Move DNS", "settled": false },
            { "threadId": "b", "title": "Move DNS", "settled": true },
            { "threadId": "c", "title": "Other", "settled": false },
            { "threadId": "d", "title": "Renamed by T3", "settled": false }
        ]);
        assert_eq!(thread_candidates(&listing, &["d".into()], "Move DNS"), vec!["a", "d"]);
        let show = |id: &str, branch: &str, settled: bool| json!({ "thread": { "threadId": id, "title": "Move DNS", "branch": branch, "settled": settled, "archived": false, "link": format!("https://app.t3.codes/threads/env/{id}") } });
        assert_eq!(open_thread(&show("a", "pm-1-move-dns", false), &[], "pm-1-move-dns").map(|thread| thread.link).as_deref(), Some("https://app.t3.codes/threads/env/a"));
        // Same title on another branch is someone else's thread; a thread pm started counts whatever its branch.
        assert!(open_thread(&show("a", "main", false), &[], "pm-1-move-dns").is_none());
        assert!(open_thread(&show("d", "renamed", false), &["d".into()], "pm-1-move-dns").is_some());
        assert!(open_thread(&show("a", "pm-1-move-dns", true), &[], "pm-1-move-dns").is_none());
        assert_eq!(thread_id_of_link("https://app.t3.codes/threads/env/abc-1/").as_deref(), Some("abc-1"));
        assert_eq!(thread_id_of_link("https://app.t3.codes/threads/env/mcp%3A79db-2?x=1").as_deref(), Some("mcp:79db-2"));
        assert_eq!(thread_id_of_link("https://app.t3.codes/threads/env/100%").as_deref(), Some("100%"));
    }

    #[test]
    fn claudes_answer_is_the_structured_output_or_the_json_in_its_text() {
        let structured = json!({ "is_error": false, "result": "{\"ignored\":1}", "structured_output": { "summary": "ok", "blocks": [] } }).to_string();
        assert_eq!(claude_answer(&structured).unwrap()["summary"], "ok");
        let text_only = json!({ "is_error": false, "result": "Here you go:\n{\"summary\":\"from text\",\"blocks\":[]}\nThanks" }).to_string();
        assert_eq!(claude_answer(&text_only).unwrap()["summary"], "from text");
        let failed = json!({ "is_error": true, "result": "Not logged in · Please run /login" }).to_string();
        assert!(claude_answer(&failed).unwrap_err().to_string().contains("Not logged in"));
        assert!(claude_answer("not json").is_err());
        assert!(claude_answer(&json!({ "is_error": false, "result": "no plan here" }).to_string()).is_err());
    }

    #[test]
    fn a_research_is_the_text_claude_ended_with() {
        let done = json!({ "is_error": false, "result": "  ## Summary\nUse A.  " }).to_string();
        let reply = research_reply(&done).unwrap();
        assert_eq!((reply.status.as_str(), reply.reply.as_deref(), reply.error), ("completed", Some("## Summary\nUse A."), None));
        let failed = json!({ "is_error": true, "result": "Not logged in · Please run /login" }).to_string();
        assert!(research_reply(&failed).unwrap_err().to_string().contains("Not logged in"));
        // Out of turns: no result at all.
        assert!(research_reply(&json!({ "is_error": false, "subtype": "error_max_turns" }).to_string()).unwrap_err().to_string().contains("without an answer"));
        assert!(research_reply(&json!({ "is_error": false, "result": "  " }).to_string()).is_err());
        assert!(research_reply("not json").is_err());
        assert_eq!(crate::out::code_of(&start_research("  ").map(|_| ()).unwrap_err()), "invalid_input");
    }

    #[test]
    fn a_runs_progress_is_the_tools_it_called() {
        let event = json!({ "type": "assistant", "message": { "content": [
            { "type": "thinking", "thinking": "" },
            { "type": "text", "text": "Let me look." },
            { "type": "tool_use", "name": "WebSearch", "input": { "query": "best  invoice\napps" } },
            { "type": "tool_use", "name": "WebFetch", "input": { "url": "https://example.com/pricing/" } },
            { "type": "tool_use", "name": "mcp__claude_ai_Figma__get_design_context", "input": {} },
            { "type": "tool_use", "name": "Other", "input": {} }
        ] } });
        assert_eq!(step_lines(&event), ["Searching the web: best invoice apps", "Reading example.com/pricing", "claude ai Figma: get design context", "Other"]);
        assert!(step_lines(&json!({ "type": "user", "message": { "content": [{ "type": "tool_result" }] } })).is_empty());
        assert!(step_lines(&json!({ "type": "system" })).is_empty());
        let long = json!({ "type": "assistant", "message": { "content": [{ "type": "tool_use", "name": "WebSearch", "input": { "query": "x".repeat(400) } }] } });
        assert_eq!(step_lines(&long)[0].chars().count(), 140);
    }

    #[test]
    fn a_stream_ends_with_its_result_line() {
        let result = json!({ "type": "result", "is_error": false, "result": "Use A." }).to_string();
        assert_eq!(stream_outcome(Some(&result), "", true, "").unwrap().reply.as_deref(), Some("Use A."));
        // Failed after it said why: that is the error; with nothing said, stderr is.
        let failed = json!({ "type": "result", "is_error": true, "result": "Not logged in" }).to_string();
        assert!(stream_outcome(Some(&failed), "", false, "").unwrap_err().to_string().contains("Not logged in"));
        assert!(stream_outcome(None, "", false, "boom\nmore").unwrap_err().to_string().contains("claude failed: boom"));
        // Whole JSON instead of a stream (an older claude) still reads.
        assert_eq!(stream_outcome(None, &json!({ "is_error": false, "result": "ok" }).to_string(), true, "").unwrap().reply.as_deref(), Some("ok"));
        assert!(stream_outcome(None, "", true, "").is_err());
    }

    #[test]
    fn design_work_may_use_its_tools_servers_and_nothing_else() {
        let args = design_args(&["doop".to_string(), "claude.ai Figma".to_string()]);
        let allowed = args.iter().position(|arg| arg == "--allowedTools").unwrap();
        assert_eq!(args[allowed + 1], "WebSearch,WebFetch,mcp__doop,mcp__claude_ai_Figma");
        // The user's own MCP servers must load (no --strict-mcp-config), but only their user settings.
        assert!(!args.contains(&"--strict-mcp-config".to_string()));
        assert_eq!(args[args.iter().position(|arg| arg == "--setting-sources").unwrap() + 1], "user");
        assert!(research_args().contains(&"--strict-mcp-config".to_string()));
        // Both stream what they do (`stream-json` needs `--verbose`), which is how progress is shown.
        for args in [&args, &research_args()] {
            assert_eq!(args[args.iter().position(|arg| arg == "--output-format").unwrap() + 1], "stream-json");
            assert!(args.contains(&"--verbose".to_string()));
        }
        assert_eq!(mcp_prefix(" my.server "), "mcp__my_server");
        assert_eq!(crate::out::code_of(&start_design("  ", &["doop".into()]).map(|_| ()).unwrap_err()), "invalid_input");
        assert_eq!(crate::out::code_of(&start_design("do it", &[" ".into()]).map(|_| ()).unwrap_err()), "invalid_input");
    }

    #[test]
    fn a_launch_carries_its_prompt_and_model_over_the_projects() {
        let options = json!({ "new_thread": true, "prompt": "Do exactly this.", "provider": "claudeAgent", "model": "claude-sonnet-5-5" });
        let extras = Extras::from_options(&options);
        assert!(extras.new_thread);
        assert_eq!(extras.prompt.as_deref(), Some("Do exactly this."));
        let project = json!({ "agent_provider": "codex", "agent_model": "gpt-5" });
        assert_eq!(agent_choice(Some(&project), &extras), Some(("claudeAgent".into(), "claude-sonnet-5-5".into())));
        assert_eq!(agent_choice(Some(&project), &Extras::default()), Some(("codex".into(), "gpt-5".into())));
        // T3 needs both, so half a choice is ignored.
        assert_eq!(agent_choice(Some(&json!({ "agent_model": "gpt-5" })), &Extras::default()), None);
        assert!(!Extras::from_options(&Value::Null).new_thread);
    }

    #[test]
    fn a_thread_report_says_whether_the_agent_is_working_or_waiting_for_you() {
        let thread = |extra: Value| { let mut base = json!({ "thread": { "threadId": "t", "title": "Fix", "status": "running", "pendingRequestCount": 0, "settled": false, "archived": false } }); base["thread"].as_object_mut().unwrap().extend(extra.as_object().unwrap().clone()); base };
        let status = |shown: Value| thread_report(1, "t", "https://l", &shown)["status"].as_str().unwrap().to_string();
        assert_eq!(status(thread(json!({}))), "working");
        assert_eq!(status(thread(json!({ "pendingRequestCount": 2 }))), "needs_you");
        assert_eq!(status(thread(json!({ "status": "completed" }))), "idle");
        assert_eq!(status(thread(json!({ "settled": true, "status": "completed", "pendingRequestCount": 2 }))), "settled");
        let with_pr = thread_report(1, "t", "https://l", &thread(json!({ "linkedPullRequest": { "url": "https://github.com/a/b/pull/3", "state": "open" } })));
        assert_eq!((with_pr["pr_url"].as_str(), with_pr["pr_state"].as_str(), with_pr["pending_requests"].as_i64()), (Some("https://github.com/a/b/pull/3"), Some("open"), Some(0)));
        assert_eq!(thread_report(1, "t", "https://fallback", &json!({ "thread": {} }))["link"], "https://fallback");
    }

    #[test]
    fn a_thread_waiting_on_its_pull_request_or_a_command_is_working_not_idle() {
        let watch = json!({ "taskId": "pull-request-watch:github.com/a/b#3", "kind": "monitor", "description": "Watching pull request #3", "awaited": true });
        let build = json!({ "taskId": "bg-1", "kind": "command", "description": "npm test", "awaited": true });
        let report = |status: &str, tasks: Value| thread_report(1, "t", "https://l", &json!({ "thread": { "threadId": "t", "status": status, "pendingRequestCount": 0, "pendingBackgroundTasks": tasks } }));
        let watching = report("waiting", json!([watch.clone()]));
        assert_eq!((watching["status"].as_str(), watching["reason"].as_str()), (Some("working"), Some("watch")));
        let waiting = report("waiting", json!([build.clone()]));
        assert_eq!((waiting["status"].as_str(), waiting["reason"].as_str()), (Some("working"), Some("process")));
        // Nothing awaited is just idle; a thread that is running is working with no reason.
        assert_eq!((report("completed", json!([]))["status"].as_str(), report("completed", json!([]))["reason"].as_str()), (Some("idle"), None));
        assert_eq!((report("running", json!([watch]))["status"].as_str(), report("running", json!([build]))["reason"].as_str()), (Some("working"), None));
        // A thread T3 still calls settled that is running again (used for a follow-up) is working; one that only waits stays done.
        let settled = |status: &str| thread_report(1, "t", "https://l", &json!({ "thread": { "threadId": "t", "status": status, "settled": true, "pendingRequestCount": 0 } }))["status"].as_str().unwrap().to_string();
        assert_eq!((settled("running"), settled("completed"), settled("waiting")), ("working".to_string(), "settled".to_string(), "settled".to_string()));
        assert_eq!(thread_report(1, "t", "https://l", &json!({ "thread": { "status": "running", "archived": true } }))["status"], "settled");
        // A task T3 does not await (a monitor left running) does not hold the thread.
        assert_eq!(report("completed", json!([{ "taskId": "m", "kind": "monitor", "awaited": false }]))["status"], "idle");
    }

    #[test]
    fn the_threads_t3_spawned_off_a_thread_are_found_through_every_generation() {
        let listing = json!([
            { "threadId": "root", "link": "l/root", "parentThreadId": null },
            { "threadId": "fork", "link": "l/fork", "parentThreadId": "root", "relationshipToParent": "fork" },
            { "threadId": "grandchild", "link": "l/grandchild", "parentThreadId": "fork" },
            { "threadId": "archived", "link": "l/archived", "parentThreadId": "root", "archived": true },
            { "threadId": "other", "link": "l/other", "parentThreadId": "elsewhere" },
            { "threadId": "loop", "link": "l/loop", "parentThreadId": "loop" }
        ]);
        let found = spawned_threads(&listing, "root");
        let ids: Vec<&str> = found.iter().map(|(id, _, _)| id.as_str()).collect();
        assert_eq!(ids, vec!["fork", "grandchild"]);
        assert_eq!(found[1], ("grandchild".to_string(), "fork".to_string(), "l/grandchild".to_string()));
        assert!(spawned_threads(&listing, "other").is_empty());
        assert!(spawned_threads(&json!({}), "root").is_empty());
    }

    #[test]
    fn a_thread_report_says_since_when_the_thread_has_been_as_it_is() {
        let shown = json!({ "thread": { "threadId": "t", "status": "completed", "updatedAt": "2026-12-15T14:56:56.276Z" } });
        assert_eq!(thread_report(1, "t", "https://l", &shown)["status_since"], "2026-12-15T14:56:56.276Z");
        assert!(thread_report(1, "t", "https://l", &json!({ "thread": {} }))["status_since"].is_null());
    }

    #[test]
    fn a_reply_that_ends_on_a_question_is_told_from_one_that_just_stops() {
        let said = |messages: Value| ends_on_question(&json!({ "messages": messages }));
        assert!(said(json!([{ "role": "user", "text": "go" }, { "role": "assistant", "text": "Done with the header.\n\nShall I do the footer too?" }])));
        assert!(said(json!([{ "role": "assistant", "text": "Which one do you want: **A** or **B?**" }])));
        assert!(!said(json!([{ "role": "assistant", "text": "Done. Why it works: the cache is cleared.\nAll set." }])));
        // Only what came after your last message counts.
        assert!(!said(json!([{ "role": "assistant", "text": "Ready?" }, { "role": "user", "text": "yes" }])));
        assert!(!said(json!([])));
        assert!(!ends_on_question(&json!({})));
    }

    #[test]
    fn what_an_agent_asks_is_its_decision_or_its_closing_question() {
        let asked = |messages: Value| question_asked(&json!({ "messages": messages }));
        let decision = "## Decision: Keep it?\n\nOptions:\n1. **Yes**\n2. **No**";
        // A decision counts though its last line is an option, and is found behind a later reply.
        assert_eq!(asked(json!([{ "role": "assistant", "text": decision }, { "role": "assistant", "text": "Waiting." }])).as_deref(), Some(decision));
        assert_eq!(asked(json!([{ "role": "assistant", "text": "Footer too?" }])).as_deref(), Some("Footer too?"));
        assert_eq!(asked(json!([{ "role": "assistant", "text": decision }, { "role": "user", "text": "yes" }, { "role": "assistant", "text": "Done." }])), None);
        assert_eq!(asked(json!([{ "role": "assistant", "text": "A decision: none needed." }])), None);
    }

    #[test]
    fn a_command_an_agent_waits_on_is_told_from_its_own_program_and_helpers() {
        for waits in ["npm run dev", "/usr/local/bin/node /w/node_modules/.bin/vite --port 3000", "cargo test --release", "sleep 300", "xcodebuild -scheme PM build", "python3 -m pytest tests"] {
            assert!(is_awaited(waits), "{waits}");
        }
        for not in ["-zsh", "/bin/bash", "claude --resume abc", "codex exec", "/usr/local/bin/node /w/tools/mcp-server.js", "npx -y some-mcp-server", "/usr/bin/vim notes.md", "node script.js", "ps -o command"] {
            assert!(!is_awaited(not), "{not}");
        }
    }

    #[test]
    fn the_processes_in_a_worktree_are_read_from_lsof() {
        let lsof = "p100\nn/work/tree\np101\nn/work/tree/web\np102\nn/work/tree-other\np103\nn/elsewhere\np101\nn/work/tree/api\n";
        assert_eq!(pids_in(lsof, Path::new("/work/tree")), vec!["100", "101"]);
        assert!(pids_in("", Path::new("/work/tree")).is_empty());
        assert!(!waits_on_a_process(lsof, Path::new("/nowhere")));
    }

    #[test]
    fn a_pull_request_is_only_looked_up_at_github_when_t3_counts_one() {
        let thread = |count: i64, worktree: &str| json!({ "thread": { "branch": "eng-1", "worktreePath": worktree, "pullRequestCount": count } });
        assert_eq!(github_pull_request(&thread(0, "/tmp"), std::time::Duration::ZERO), None);
        assert_eq!(github_pull_request(&thread(1, "/no/such/folder"), std::time::Duration::ZERO), None);
        assert_eq!(github_pull_request(&json!({ "thread": {} }), std::time::Duration::ZERO), None);
    }

    #[test]
    fn the_pull_requests_an_agent_names_are_its_follow_ups() {
        let shown = json!({ "messages": [
            { "role": "user", "text": "see https://github.com/other/repo/pull/1" },
            { "role": "assistant", "text": "Opened https://github.com/acme/site/pull/222. Next [PR](https://github.com/acme/site/pull/230)." },
            { "role": "assistant", "text": "Done: https://github.com/acme/site/pull/230, https://github.com/acme/site/pull/231/files and https://github.com/Acme/Other/pull/5 (see https://github.com/acme/site/issues/4)" }
        ] });
        let mentioned = mentioned_pulls(&shown);
        assert_eq!(mentioned, ["https://github.com/acme/site/pull/222", "https://github.com/acme/site/pull/230", "https://github.com/acme/site/pull/231", "https://github.com/Acme/Other/pull/5"]);
        // Only the thread's repo counts, and no more than T3 counted (the latest named kept), with its own pull request always in.
        let primary = "https://github.com/acme/site/pull/231";
        assert_eq!(thread_pull_urls(&mentioned, primary, 3), ["https://github.com/acme/site/pull/222", "https://github.com/acme/site/pull/230", primary]);
        assert_eq!(thread_pull_urls(&mentioned, primary, 2), ["https://github.com/acme/site/pull/230", primary]);
        assert_eq!(thread_pull_urls(&[], primary, 3), [primary]);
        // One pull request, or none to go on: nothing to add.
        assert!(thread_pulls("t", &json!({ "thread": { "pullRequestCount": 1 } }), Some((primary, "open")), std::time::Duration::ZERO).is_empty());
        assert!(thread_pulls("t", &json!({ "thread": { "pullRequestCount": 3 } }), None, std::time::Duration::ZERO).is_empty());
    }

    #[test]
    fn a_follow_up_prompt_is_copied_when_its_thread_is_reused() {
        let open = OpenThread { link: "l".into(), title: "Fix footer".into(), branch: "eng-1".into() };
        assert_eq!(reused_thread_message(&open, true, false, false), "Opened the T3 thread already working on this (Fix footer, eng-1)");
        assert_eq!(reused_thread_message(&open, false, true, true), "Opened the T3 thread already working on this (Fix footer, eng-1); open it from T3 Code's sidebar. Prompt copied: paste it into the thread");
        assert!(reused_thread_message(&open, true, true, false).contains("could not be copied"));
    }

    #[test]
    fn t3_thread_links_become_app_links() {
        let web = "https://app.t3.codes/threads/6f9a20c1-env/83c88ff9-thread";
        assert_eq!(t3_app_link(web).as_deref(), Some("t3code://threads/6f9a20c1-env/83c88ff9-thread"));
        assert_eq!(t3_app_link(&format!("{web}/?x=1")).as_deref(), Some("t3code://threads/6f9a20c1-env/83c88ff9-thread"));
        assert_eq!(t3_app_link("https://app.t3.codes/new"), None);
        assert_eq!(t3_app_link("https://app.t3.codes/threads/only-one"), None);
        assert_eq!(thread_link(&format!(r#"{{"threadId":"t","link":"{web}"}}"#)).as_deref(), Some(web));
    }

    #[test]
    fn the_rex_app_and_new_windows_are_found() {
        let clients = json!({ "clients": [
            { "client_id": "client:cli", "info": { "kind": "cli" } },
            { "client_id": "client:app", "info": { "kind": "app", "name": "Rex" } }
        ] }).to_string();
        assert_eq!(rex_app_client(&clients).as_deref(), Some("client:app"));
        assert_eq!(rex_app_client(r#"{"clients":[]}"#), None);
        assert_eq!(rex_window_id(r#"{"window_id":"window:1","label":"x"}"#).as_deref(), Some("window:1"));
        assert_eq!(rex_window_id(r#"{"window":{"window_id":"window:2"}}"#).as_deref(), Some("window:2"));
    }

    #[test]
    fn rex_sessions_are_found_by_label() {
        let listing = json!({ "sessions": [{ "session_id": "session:1", "label": "site" }, { "session_id": "session:2", "label": "app" }] }).to_string();
        assert_eq!(rex_session(&listing, "app").as_deref(), Some("session:2"));
        assert_eq!(rex_session(&listing, "nope"), None);
    }

    #[test]
    fn a_launch_carries_the_terminal_and_editor_chosen() {
        let extras = Extras::from_options(&json!({ "terminal": "ghostty", "editor": "vscode", "repo": "/a" }));
        assert_eq!(extras.terminal_app().unwrap(), Terminal::Ghostty);
        assert_eq!(extras.editor.as_deref(), Some("vscode"));
        // Without a choice (an older API) the terminal is Rex.
        assert_eq!(Extras::default().terminal_app().unwrap(), Terminal::Rex);
        let unknown = Extras::from_options(&json!({ "terminal": "warp" })).terminal_app().unwrap_err();
        assert_eq!(crate::out::code_of(&unknown), "invalid_input");
        assert_eq!(Terminal::parse("iterm"), Some(Terminal::ITerm));
        assert_eq!(Terminal::parse("terminal"), Some(Terminal::Apple));
        assert_eq!(EditorApp::parse("zed"), Some(EditorApp::Zed));
        assert_eq!(EditorApp::parse("vscode"), Some(EditorApp::VsCode));
        assert_eq!(EditorApp::parse("vim"), None);
        let unknown = open_editor(Path::new("/tmp"), None, Some("vim")).unwrap_err();
        assert_eq!(crate::out::code_of(&unknown), "invalid_input");
    }

    #[test]
    fn a_terminal_is_told_where_to_start_and_what_to_run() {
        let dir = Path::new("/Users/me/my sites/web");
        assert_eq!(shell_line(dir, None), "cd '/Users/me/my sites/web'");
        let command = ["sh", "-c", "exec claude \"$(cat \"$1\")\"", "sh", "/tmp/it's.md"];
        assert_eq!(shell_line(dir, Some(&command)), "cd '/Users/me/my sites/web' && sh -c 'exec claude \"$(cat \"$1\")\"' sh '/tmp/it'\\''s.md'");
        assert_eq!(iterm_script("sdc-1", "cd /a")[8..10], ["set name to \"sdc-1\"".to_string(), "write text \"cd /a\"".to_string()]);
        assert!(terminal_script("say \"hi\"", "cd /a").contains(&"set custom title of opened to \"say \\\"hi\\\"\"".to_string()));
        assert_eq!(ghostty_args(dir, "web", None, "/bin/zsh"), ["--working-directory=/Users/me/my sites/web", "--title=web"]);
        let agent = ghostty_args(dir, "sdc-1", Some(&["sh", "-c", "exec claude", "sh", "/tmp/p.md"]), "/bin/zsh");
        assert_eq!(agent[2..], ["--wait-after-command=true", "-e", "/bin/zsh", "-l", "-i", "-c", "exec sh -c 'exec claude' sh /tmp/p.md"]);
    }

    #[test]
    fn launches_need_a_repository_folder_and_t3_needs_a_task() {
        let error = run(Action::T3, Some(&json!({ "name": "Site" })), None, None, &Extras::default()).unwrap_err();
        assert_eq!(crate::out::code_of(&error), "invalid_input");
        let missing = run(Action::Editor, Some(&json!({ "repos": ["/no/such/folder"] })), None, None, &Extras::default()).unwrap_err();
        assert!(missing.to_string().contains("is not a folder"));
        // An older server only sends the one folder.
        let older = run(Action::Editor, Some(&json!({ "repo_path": "/no/such/folder" })), None, None, &Extras::default()).unwrap_err();
        assert!(older.to_string().contains("is not a folder"));
        let here = std::env::current_dir().unwrap();
        let no_task = run(Action::T3, Some(&json!({ "repo_path": here.to_string_lossy() })), None, None, &Extras::default()).unwrap_err();
        assert!(no_task.to_string().contains("needs a task"));
        assert_eq!(Action::parse("terminal"), Some(Action::Terminal));
        assert_eq!(Action::parse("rex"), Some(Action::Terminal));
        assert_eq!(Action::parse("claude"), Some(Action::Claude));
        assert_eq!(Action::parse("codex"), Some(Action::Codex));
    }

    #[test]
    fn the_last_thing_an_agent_said_is_its_latest_message_with_text() {
        let shown = json!({ "messages": [
            { "role": "assistant", "text": "First." },
            { "role": "user", "text": "Go on" },
            { "role": "assistant", "text": "  Done with the header.\n\nShall I do the footer?  " },
            { "role": "assistant", "text": "   " },
            { "role": "user", "text": "Yes please" },
        ] });
        assert_eq!(last_agent_message(&shown).as_deref(), Some("Done with the header.\n\nShall I do the footer?"));
        assert_eq!(last_agent_message(&json!({ "messages": [{ "role": "user", "text": "Hello" }] })), None);
        assert_eq!(last_agent_message(&json!({})), None);
    }

    #[test]
    fn the_pictures_an_agent_sent_are_the_markdown_images_with_a_path_in_its_last_reply() {
        let shown = json!({ "messages": [
            { "role": "assistant", "text": "Old: ![Before](/tmp/old.png)" },
            { "role": "user", "text": "Looks off, fix it" },
            { "role": "assistant", "text": "Fixed. ![Desktop](/tmp/a/desktop.png) and ![Phone width](</tmp/a/phone.JPG> \"title\")\n![Web](https://example.com/w.png) ![Relative](shots/r.png) ![Doc](/tmp/a/notes.md)" },
            { "role": "assistant", "text": "Again ![Desktop](/tmp/a/desktop.png) ![Wide](/tmp/a/wide.webp)" },
        ] });
        let found = message_pictures(&shown);
        assert_eq!(found, [
            ("Desktop".to_string(), "/tmp/a/desktop.png".to_string()),
            ("Phone width".to_string(), "/tmp/a/phone.JPG".to_string()),
            ("Wide".to_string(), "/tmp/a/wide.webp".to_string()),
        ]);
        assert!(message_pictures(&json!({ "messages": [{ "role": "assistant", "text": "No pictures, only ![broken](" }] })).is_empty());
        assert!(message_pictures(&json!({})).is_empty());
        // At most eight, the latest.
        let many: Vec<Value> = (0..10).map(|n| json!({ "role": "assistant", "text": format!("![{n}](/tmp/{n}.png)") })).collect();
        let kept = message_pictures(&json!({ "messages": many }));
        assert_eq!((kept.len(), kept[0].0.as_str(), kept[7].0.as_str()), (8, "2", "9"));
    }

    #[test]
    fn the_links_an_agent_gave_are_the_web_addresses_in_its_last_reply_without_its_pictures() {
        let shown = json!({ "messages": [
            { "role": "assistant", "text": "Old: https://old.example.com/a" },
            { "role": "user", "text": "Looks off, fix it" },
            { "role": "assistant", "text": "Fixed. Design: [Case studies](https://figma.example.com/design/x?a=1&b=2), preview <https://preview.example.com/p>.\n![Shot](https://cdn.example.com/s.png) and plain https://doop.example.com/c/1, again https://doop.example.com/c/1)." },
            { "role": "assistant", "text": "No link in http alone, nor in httpx://nope" },
        ] });
        assert_eq!(message_links(&shown), [
            ("https://figma.example.com/design/x?a=1&b=2".to_string(), "Case studies".to_string()),
            ("https://preview.example.com/p".to_string(), String::new()),
            ("https://doop.example.com/c/1".to_string(), String::new()),
        ]);
        assert!(message_links(&json!({})).is_empty());
        let many: Vec<Value> = (0..10).map(|n| json!({ "role": "assistant", "text": format!("https://s{n}.example.com/") })).collect();
        let kept = message_links(&json!({ "messages": many }));
        assert_eq!((kept.len(), kept[0].0.as_str(), kept[7].0.as_str()), (8, "https://s2.example.com/", "https://s9.example.com/"));
    }

    #[test]
    fn a_worktree_for_a_branch_lives_under_pm() {
        let path = worktree_path(Path::new("/Users/me/sites/web"), "41/start thread");
        assert!(path.ends_with(".pm/worktrees/web/41-start-thread"), "{}", path.display());
        assert_eq!(Action::Claude.terminal_command(), Some("claude"));
        assert_eq!(Action::T3.terminal_command(), None);
    }

    #[test]
    fn a_terminal_agent_starts_in_a_new_worktree_of_the_repository() {
        let root = std::env::temp_dir().join(format!("pm-worktree-test-{}", std::process::id()));
        let repo = root.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        let git = |args: &[&str]| assert!(run_command("git", args, Some(&repo), None).unwrap().ok, "git {args:?}");
        git(&["init", "-q", "-b", "main"]);
        git(&["-c", "user.email=a@example.com", "-c", "user.name=A", "commit", "-q", "--allow-empty", "-m", "start"]);
        let path = root.join("trees").join("sdc-1");
        assert!(ensure_worktree(&repo, &path, "sdc-1", "main").unwrap());
        assert!(path.join(".git").exists());
        // Asked again, the folder is reused.
        assert!(!ensure_worktree(&repo, &path, "sdc-1", "main").unwrap());
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn a_project_with_several_folders_needs_one_chosen() {
        let project = json!({ "repos": ["/Users/me/sites/web", "/Users/me/sites/api"] });
        let choices = repo_choices(Some(&project), None);
        assert_eq!(choices, ["/Users/me/sites/web", "/Users/me/sites/api"]);
        // A task from the API carries its project's folders as project_repos.
        assert_eq!(repo_choices(None, Some(&json!({ "project_repos": ["/a"] }))), ["/a"]);
        assert_eq!(match_repo(&choices, "api").unwrap(), "/Users/me/sites/api");
        assert_eq!(match_repo(&choices, "/Users/me/sites/web").unwrap(), "/Users/me/sites/web");
        assert!(match_repo(&choices, "docs").unwrap_err().to_string().contains("not one of the project's folders"));
        assert!(match_repo(&["/a/app".into(), "/b/app".into()], "app").unwrap_err().to_string().contains("whole path"));
        let error = run(Action::Editor, Some(&project), None, None, &Extras::default()).unwrap_err();
        assert!(error.to_string().contains("has 2 folders"));
        let asked = Extras { repo: Some("nope".into()), ..Extras::default() };
        assert!(run(Action::Terminal, Some(&project), None, None, &asked).unwrap_err().to_string().contains("not one of"));
        assert_eq!(Extras::from_options(&json!({ "repo": "/a" })).repo.as_deref(), Some("/a"));
    }
}
