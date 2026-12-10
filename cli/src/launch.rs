//! Starting work on this Mac: an agent (a T3 thread, or Claude Code or Codex in a Rex tab) in a new worktree, a Rex tab, the
//! editor, or the prompt on the clipboard.
//! `pm launch` runs these directly; `pm agent` runs them for launches queued from the web app.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use anyhow::{Context, Result, bail};
use serde_json::{Value, json};

use crate::out::coded;

pub const REX_APP_PATH: &str = "/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    T3,
    Claude,
    Codex,
    Rex,
    Editor,
    Copy,
}

impl Action {
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "t3" => Some(Self::T3),
            "claude" => Some(Self::Claude),
            "codex" => Some(Self::Codex),
            "rex" => Some(Self::Rex),
            "editor" => Some(Self::Editor),
            "copy" => Some(Self::Copy),
            _ => None,
        }
    }
}

/// The apps an agent can start in, as the API lists them.
pub const AGENT_APPS: [&str; 3] = ["t3", "claude", "codex"];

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
            Self::Rex => "Rex",
            Self::Editor => "the editor",
            Self::Copy => "the clipboard",
        }
    }
}

/// The app an agent starts in: the one asked for, else the project's, else the one chosen in Settings, else T3.
pub fn agent_app(asked: Option<&str>, project: Option<&Value>, setting: Option<&str>) -> Action {
    [asked, project.and_then(|project| text(project, "agent_app")), setting].into_iter().flatten()
        .find(|name| AGENT_APPS.contains(name)).and_then(Action::parse)
        .unwrap_or(Action::T3)
}

/// What a launch did, for people and for the Launches page.
#[derive(Debug, Default)]
pub struct Outcome {
    pub message: String,
    pub url: Option<String>,
}

fn text<'a>(value: &'a Value, field: &str) -> Option<&'a str> {
    value.get(field).and_then(Value::as_str).filter(|text| !text.trim().is_empty())
}

/// Runs one launch. `task` is optional for Rex and the editor, which can open a whole project.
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
}

impl Extras {
    /// What a queued launch carries in its `options`.
    pub fn from_options(options: &Value) -> Self {
        let field = |name: &str| options.get(name).and_then(Value::as_str).filter(|text| !text.trim().is_empty()).map(String::from);
        Self { new_thread: options.get("new_thread").and_then(Value::as_bool) == Some(true), prompt: field("prompt"), provider: field("provider"), model: field("model"), repo: field("repo") }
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
        return Ok(Outcome { message: format!("Copied the prompt for branch {}", text(task, "branch").unwrap_or("?")), url: None });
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
        Action::Rex => open_rex(&repo, project, task),
        Action::Claude | Action::Codex => start_terminal_agent(action, &repo, project, task.ok_or_else(|| coded("invalid_input", format!("{} needs a task", action.app_name())))?, extras),
        Action::Editor => open_editor(&repo, editor),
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

// ------------------------------------------------------------------------------------------------ asking Claude

/// The answer in `claude -p --output-format json` output: the checked, structured one, else the JSON in its text.
pub fn claude_answer(stdout: &str) -> Result<Value> {
    let envelope: Value = serde_json::from_str(stdout.trim()).map_err(|_| coded("launch_failed", format!("Claude answered with something unreadable: {}", stdout.chars().take(120).collect::<String>())))?;
    if envelope.get("is_error").and_then(Value::as_bool) == Some(true) {
        bail!(coded("launch_failed", format!("Claude said: {}", envelope.get("result").and_then(Value::as_str).unwrap_or("it could not answer"))));
    }
    if let Some(answer) = envelope.get("structured_output").filter(|answer| !answer.is_null()) {
        return Ok(answer.clone());
    }
    let text = envelope.get("result").and_then(Value::as_str).unwrap_or("");
    serde_json::from_str(text.trim()).or_else(|_| {
        let (start, end) = (text.find('{'), text.rfind('}'));
        match (start, end) {
            (Some(start), Some(end)) if end > start => serde_json::from_str(&text[start..=end]),
            _ => serde_json::from_str("null"),
        }
    }).ok().filter(|answer: &Value| !answer.is_null()).ok_or_else(|| coded("launch_failed", "Claude did not give a plan in the expected shape"))
}

/// Runs Claude Code headlessly with your own login (so your subscription, no API key) for one request:
/// `{ system, prompt, schema, model }`. It is given no tools, no settings, no MCP servers and no session, so it only
/// answers, and a few thousand tokens go in rather than your whole setup. Gives up after four minutes.
pub fn run_claude(request: &Value) -> Result<Value> {
    let claude = which("claude").ok_or_else(|| coded("launch_failed", "the claude command is not on PATH. Install Claude Code and sign in with `claude`"))?;
    let prompt = text(request, "prompt").context("the request has no prompt")?;
    let schema = request.get("schema").map(Value::to_string).context("the request has no schema")?;
    let mut args: Vec<String> = ["-p", "--output-format", "json", "--no-session-persistence", "--tools", "", "--strict-mcp-config", "--disable-slash-commands", "--setting-sources", "", "--json-schema"]
        .iter().map(|arg| arg.to_string()).collect();
    args.push(schema);
    if let Some(system) = text(request, "system") {
        args.extend(["--append-system-prompt".into(), system.to_string()]);
    }
    if let Some(model) = text(request, "model") {
        args.extend(["--model".into(), model.to_string()]);
    }
    // From a neutral folder, so no project's CLAUDE.md or settings leak into the request.
    let neutral = std::env::temp_dir();
    let mut command = Command::new(&claude);
    command.args(&args).current_dir(neutral).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command.spawn().map_err(|error| coded("launch_failed", format!("could not run claude: {error}")))?;
    let pid = child.id();
    child.stdin.take().context("no stdin")?.write_all(prompt.as_bytes())?;
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || { let _ = sender.send(child.wait_with_output()); });
    match receiver.recv_timeout(std::time::Duration::from_secs(240)) {
        Ok(Ok(output)) => {
            let stdout = String::from_utf8_lossy(&output.stdout);
            if !output.status.success() && stdout.trim().is_empty() {
                bail!(coded("launch_failed", format!("claude failed: {}", first_line(&String::from_utf8_lossy(&output.stderr)).unwrap_or("no output"))));
            }
            claude_answer(&stdout)
        }
        Ok(Err(error)) => Err(error.into()),
        Err(_) => {
            let _ = Command::new("kill").args(["-9", &pid.to_string()]).status();
            bail!(coded("launch_failed", "Claude took longer than four minutes"))
        }
    }
}

/// Puts text on the clipboard (macOS `pbcopy`).
pub fn copy_text(text: &str) -> Result<()> {
    copy_to_clipboard(text)
}

fn copy_to_clipboard(text: &str) -> Result<()> {
    let ran = run_command("pbcopy", &[], None, Some(text))?;
    if !ran.ok {
        bail!(coded("launch_failed", format!("pbcopy failed: {}", ran.stderr.trim())));
    }
    Ok(())
}

/// The branch a new worktree starts from: the project's base branch, else origin's default branch, else HEAD.
pub fn base_branch(repo: &Path, configured: Option<&str>) -> String {
    if let Some(base) = configured.map(str::trim).filter(|base| !base.is_empty()) {
        return if base.contains('/') { base.to_string() } else { format!("origin/{base}") };
    }
    let git = |args: &[&str]| run_command("git", args, Some(repo), None).ok().filter(|ran| ran.ok).map(|ran| ran.stdout.trim().to_string());
    git(&["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]).filter(|name| !name.is_empty())
        .or_else(|| git(&["rev-parse", "--abbrev-ref", "HEAD"]).filter(|name| !name.is_empty() && name != "HEAD"))
        .unwrap_or_else(|| "HEAD".into())
}

/// The id in `t3 thread start --json` output, whichever name it goes by.
pub fn thread_id(output: &str) -> Option<String> {
    let value: Value = serde_json::from_str(output.trim()).ok()?;
    ["threadId", "thread_id", "id"].iter().find_map(|field| value.get(field).and_then(Value::as_str).map(String::from))
        .or_else(|| value.get("thread").and_then(|thread| thread.get("id")).and_then(Value::as_str).map(String::from))
}

/// `repo` is the folder chosen; without one, `all` (the project's folders) are searched for a thread already open, since
/// starting a new one needs a choice.
fn start_t3(repo: Option<&Path>, all: &[PathBuf], choices: &[String], project: Option<&Value>, task: &Value, extras: &Extras) -> Result<Outcome> {
    let t3 = which("t3").ok_or_else(|| coded("launch_failed", "the t3 command is not on PATH. Install T3 Code's CLI"))?;
    let prompt = extras.prompt.as_deref().or_else(|| text(task, "prompt")).context("the task has no prompt")?;
    let branch = text(task, "branch").context("the task has no branch")?;
    let open = if extras.new_thread { None } else if let Some(repo) = repo { find_open_thread(&t3, repo, task) } else { all.iter().find_map(|repo| find_open_thread(&t3, repo, task)) };
    if let Some(open) = open {
        // A prompt of its own (a follow-up on the pull request) cannot be sent into a thread that is already running, so it is copied.
        let copied = extras.prompt.is_some() && copy_to_clipboard(prompt).is_ok();
        let shown = show_in_t3(Some(&open.link));
        return Ok(Outcome { message: reused_thread_message(&open, shown, extras.prompt.is_some(), copied), url: Some(open.link) });
    }
    let Some(repo) = repo else { bail!(choose_repo_error(choices)) };
    let base = base_branch(repo, project.and_then(|project| text(project, "base_branch")));
    let title = text(task, "title").unwrap_or(branch);
    let repo_text = repo.to_string_lossy();
    let choice = agent_choice(project, extras);
    let mut args = vec!["thread", "start", "--title", title, "--worktree", &base, "--branch", branch, "--json"];
    if let Some((provider, model)) = &choice {
        args.extend(["--provider", provider, "--model", model]);
    }
    args.extend([&*repo_text, "-"]);
    let mut ran = run_command(&t3, &args, Some(repo), Some(prompt))?;
    // A folder T3 has not seen yet: add it as a project and try once more.
    if !ran.ok && format!("{}{}", ran.stderr, ran.stdout).to_lowercase().contains("project") {
        let added = run_command(&t3, &["project", "add", &repo_text], Some(repo), None)?;
        if added.ok {
            ran = run_command(&t3, &args, Some(repo), Some(prompt))?;
        }
    }
    if !ran.ok {
        bail!(coded("launch_failed", format!("t3 thread start failed: {}", first_line(&ran.stderr).unwrap_or(first_line(&ran.stdout).unwrap_or("no output")))));
    }
    let id = thread_id(&ran.stdout);
    // Switch the T3 Code app to the new thread, and bring it to the front.
    let link = thread_link(&ran.stdout).or_else(|| id.as_deref().and_then(|id| find_thread_link(&t3, repo, id)));
    let shown = show_in_t3(link.as_deref());
    Ok(Outcome {
        message: format!(
            "Started a T3 thread on {branch} from {base}{}{}",
            id.as_ref().map(|id| format!(" ({id})")).unwrap_or_default(),
            if shown { "" } else { "; open it from T3 Code's sidebar" },
        ),
        url: link,
    })
}

/// T3 Code's desktop app, by bundle id (the same for its beta build).
const T3_APP_ID: &str = "com.t3tools.t3code";

/// Shows T3 Code in front of everything else, on the thread when there is a link to it. The thread's web link, rewritten as a
/// t3code:// link, opens it in the desktop app (starting the app if it is not running); then the app itself is asked to come
/// forward, because a link handed over from a background process (`pm agent`) can leave the window behind the others.
/// Reports whether the app was opened.
pub fn show_in_t3(link: Option<&str>) -> bool {
    let thread = link.and_then(t3_app_link).map(|app_link| run_command("open", &[&app_link], None, None).map(|ran| ran.ok).unwrap_or(false)).unwrap_or(false);
    let app = run_command("open", &["-b", T3_APP_ID], None, None).map(|ran| ran.ok).unwrap_or(false);
    thread || app
}

/// What a launch says when it switched to a thread already working on the task. With a prompt of its own, it says the prompt was
/// copied (or could not be), since the thread cannot be given it.
pub fn reused_thread_message(open: &OpenThread, shown: bool, had_prompt: bool, copied: bool) -> String {
    format!(
        "Opened the T3 thread already working on this ({}{}){}{}",
        open.title, if open.branch.is_empty() { String::new() } else { format!(", {}", open.branch) },
        if shown { "" } else { "; open it from T3 Code's sidebar" },
        match (had_prompt, copied) {
            (true, true) => ". Prompt copied: paste it into the thread",
            (true, false) => ". The prompt could not be copied; run `pm launch <id> --fix-ci` (or --address-review) again, or use `pm prompt`",
            _ => "",
        },
    )
}

pub struct OpenThread {
    pub link: String,
    pub title: String,
    pub branch: String,
}

/// The thread id at the end of a T3 thread link. Ids can carry a colon, which links write as %3A.
pub fn thread_id_of_link(link: &str) -> Option<String> {
    link.split(['?', '#']).next()?.trim_end_matches('/').rsplit('/').next().filter(|id| !id.is_empty()).map(percent_decode)
}

/// "mcp%3Aabc" -> "mcp:abc". Anything that is not a valid escape is left as it is.
fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        let escaped = bytes.get(index + 1..index + 3).filter(|_| bytes[index] == b'%')
            .and_then(|hex| std::str::from_utf8(hex).ok()).and_then(|hex| u8::from_str_radix(hex, 16).ok());
        match escaped {
            Some(byte) => { out.push(byte); index += 3; }
            None => { out.push(bytes[index]); index += 1; }
        }
    }
    String::from_utf8(out).unwrap_or_else(|_| text.to_string())
}

/// The project's threads worth checking for a task: ones pm started for it before, and ones with the task's title
/// (pm names threads after their task). Settled and archived threads are done with, so they are left out.
pub fn thread_candidates(listing: &Value, known: &[String], title: &str) -> Vec<String> {
    listing.as_array().map(|threads| threads.iter()
        .filter(|thread| thread["settled"].as_bool() != Some(true) && thread["archived"].as_bool() != Some(true))
        .filter_map(|thread| {
            let id = thread.get("threadId").and_then(Value::as_str)?;
            let matches = known.iter().any(|known| known == id) || thread.get("title").and_then(Value::as_str) == Some(title);
            matches.then(|| id.to_string())
        })
        .take(5).collect()).unwrap_or_default()
}

/// A thread from `t3 thread show --json` that is still open and belongs to the task: one pm started for it, or one on
/// the task's branch.
pub fn open_thread(shown: &Value, known: &[String], branch: &str) -> Option<OpenThread> {
    let thread = shown.get("thread")?;
    if thread["settled"].as_bool() == Some(true) || thread["archived"].as_bool() == Some(true) {
        return None;
    }
    let id = thread.get("threadId").and_then(Value::as_str)?;
    let on_branch = thread.get("branch").and_then(Value::as_str) == Some(branch);
    if !on_branch && !known.iter().any(|known| known == id) {
        return None;
    }
    Some(OpenThread {
        link: thread.get("link").and_then(Value::as_str)?.to_string(),
        title: thread.get("title").and_then(Value::as_str).unwrap_or("").to_string(),
        branch: thread.get("branch").and_then(Value::as_str).unwrap_or("").to_string(),
    })
}

/// An open T3 thread already working on this task, if there is one. Any trouble asking T3 just means "none".
fn find_open_thread(t3: &Path, repo: &Path, task: &Value) -> Option<OpenThread> {
    let known: Vec<String> = task["threads"].as_array().map(|links| links.iter().filter_map(Value::as_str).filter_map(thread_id_of_link).collect()).unwrap_or_default();
    let title = text(task, "title").unwrap_or("");
    let branch = text(task, "branch").unwrap_or("");
    let repo_text = repo.to_string_lossy();
    let listed = run_command(t3, &["thread", "list", "--json", "--project", &repo_text], Some(repo), None).ok().filter(|ran| ran.ok)?;
    let listing: Value = serde_json::from_str(listed.stdout.trim()).ok()?;
    thread_candidates(&listing, &known, title).iter().find_map(|id| {
        let shown = run_command(t3, &["thread", "show", id, "--json", "--messages", "0"], Some(repo), None).ok().filter(|ran| ran.ok)?;
        open_thread(&serde_json::from_str(shown.stdout.trim()).ok()?, &known, branch)
    })
}

/// What `t3 thread show` made of a thread.
pub enum Snapshot {
    Found(Value),
    /// T3 says there is no such thread (deleted), so there is nothing more to watch.
    Missing,
    /// T3 could not be asked (not running, not installed): try again later.
    Unavailable,
}

pub fn thread_snapshot(thread_id: &str) -> Snapshot {
    let Some(t3) = which("t3") else { return Snapshot::Unavailable };
    let Ok(ran) = run_command(&t3, &["thread", "show", thread_id, "--json", "--messages", "0"], None, None) else { return Snapshot::Unavailable };
    match serde_json::from_str::<Value>(ran.stdout.trim()) {
        Ok(value) if value.get("thread").is_some_and(|thread| !thread.is_null()) => Snapshot::Found(value),
        Ok(_) => Snapshot::Missing,
        Err(_) if { let said = format!("{}{}", ran.stdout, ran.stderr).to_lowercase(); said.contains("not found") || said.contains("no longer available") } => Snapshot::Missing,
        Err(_) => Snapshot::Unavailable,
    }
}

/// What pm keeps of a thread, from `t3 thread show --json`: working, needs_you (a question or approval is waiting),
/// idle, or settled (done with, or archived), and its pull request if it has one.
pub fn thread_report(task_id: i64, thread_id: &str, link: &str, shown: &Value) -> Value {
    let thread = shown.get("thread").unwrap_or(shown);
    let pending = thread.get("pendingRequestCount").and_then(Value::as_i64).unwrap_or(0);
    let state = |flag: &str| thread.get(flag).and_then(Value::as_bool) == Some(true);
    let status = if state("settled") || state("archived") { "settled" } else if pending > 0 { "needs_you" } else if thread.get("status").and_then(Value::as_str) == Some("running") { "working" } else { "idle" };
    let pr = thread.get("linkedPullRequest").filter(|pr| !pr.is_null())
        .or_else(|| thread.get("pullRequests").and_then(Value::as_array).and_then(|list| list.first()));
    let pick = |names: &[&str]| pr.and_then(|pr| names.iter().find_map(|name| pr.get(*name).and_then(Value::as_str))).map(String::from);
    json!({
        "task_id": task_id, "thread_id": thread_id, "link": thread.get("link").and_then(Value::as_str).unwrap_or(link),
        "title": thread.get("title"), "status": status, "pending_requests": pending,
        "pr_url": pick(&["url", "htmlUrl", "html_url"]), "pr_state": pick(&["state", "status"]),
    })
}

/// The thread's web link in `t3 thread start --json` output, if it has one.
pub fn thread_link(output: &str) -> Option<String> {
    let value: Value = serde_json::from_str(output.trim()).ok()?;
    value.get("link").or_else(|| value.pointer("/thread/link")).and_then(Value::as_str).map(String::from)
}

/// The thread's web link from `t3 thread list --json`, for when `start` does not print one.
fn find_thread_link(t3: &Path, repo: &Path, id: &str) -> Option<String> {
    let repo_text = repo.to_string_lossy();
    let listed = run_command(t3, &["thread", "list", "--json", "--project", &repo_text], Some(repo), None).ok().filter(|ran| ran.ok)?;
    let threads: Value = serde_json::from_str(listed.stdout.trim()).ok()?;
    threads.as_array()?.iter()
        .find(|thread| thread.get("threadId").and_then(Value::as_str) == Some(id))
        .and_then(|thread| thread.get("link")).and_then(Value::as_str).map(String::from)
}

/// "https://app.t3.codes/threads/<environment>/<thread>" -> "t3code://threads/<environment>/<thread>", the link the
/// desktop app answers by showing that thread.
pub fn t3_app_link(link: &str) -> Option<String> {
    let rest = link.split_once("/threads/")?.1;
    let mut parts = rest.split(['?', '#']).next()?.trim_end_matches('/').split('/');
    let (environment, thread) = (parts.next()?, parts.next()?);
    if environment.is_empty() || thread.is_empty() || parts.next().is_some() {
        return None;
    }
    Some(format!("t3code://threads/{environment}/{thread}"))
}

fn first_line(text: &str) -> Option<&str> {
    text.lines().map(str::trim).find(|line| !line.is_empty())
}

fn rex_binary() -> Result<PathBuf> {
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
fn open_rex(repo: &Path, project: Option<&Value>, task: Option<&Value>) -> Result<Outcome> {
    open_rex_tab(repo, repo, project, task, None)
}

/// `open_rex`, where the task's tab starts in `tab_dir` (a worktree) and may run `command` (an agent) instead of a shell.
fn open_rex_tab(repo: &Path, tab_dir: &Path, project: Option<&Value>, task: Option<&Value>, command: Option<&[&str]>) -> Result<Outcome> {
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
fn folder_name(branch: &str) -> String {
    branch.chars().map(|letter| if letter.is_ascii_alphanumeric() || matches!(letter, '-' | '_' | '.') { letter } else { '-' }).collect()
}

/// Where Claude Code and Codex get a worktree of their own for a task: `~/.pm/worktrees/<repo>/<branch>`.
pub fn worktree_path(repo: &Path, branch: &str) -> PathBuf {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    home.join(".pm").join("worktrees").join(folder_name(&repo.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| "repo".into()))).join(folder_name(branch))
}

/// A worktree on `branch` (new, from `base`), reusing the folder when an earlier launch already made it. Returns whether it was new.
fn ensure_worktree(repo: &Path, path: &Path, branch: &str, base: &str) -> Result<bool> {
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
fn start_terminal_agent(action: Action, repo: &Path, project: Option<&Value>, task: &Value, extras: &Extras) -> Result<Outcome> {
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
fn select_in_rex_app(rex: &Path, session: &str, window: Option<&str>) -> bool {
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

/// A string inside AppleScript double quotes.
fn applescript_string(text: &str) -> String {
    format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\""))
}

/// The AppleScript for a Finder "choose folder" or "choose file" dialog that prints the chosen POSIX path.
pub fn pick_script(kind: &str, prompt: &str, start: Option<&str>, extensions: &[String]) -> Vec<String> {
    let mut choose = if kind == "file" { "choose file".to_string() } else { "choose folder".to_string() };
    choose.push_str(&format!(" with prompt {}", applescript_string(prompt)));
    if kind == "file" && !extensions.is_empty() {
        let types: Vec<String> = extensions.iter().map(|extension| applescript_string(extension.trim_start_matches('.'))).collect();
        choose.push_str(&format!(" of type {{{}}}", types.join(", ")));
    }
    if let Some(start) = start {
        choose.push_str(&format!(" default location (POSIX file {})", applescript_string(start)));
    }
    vec!["activate".into(), format!("POSIX path of ({choose})")]
}

/// Shows the Finder dialog and returns the chosen path (folders without the trailing slash). Cancelling is an error
/// with the code `cancelled`.
pub fn pick(kind: &str, prompt: &str, start: Option<&str>, extensions: &[String]) -> Result<String> {
    // Start where asked if that folder exists, otherwise wherever Finder last was.
    let start = start.map(expand_home).filter(|path| path.is_dir());
    let start_text = start.as_ref().map(|path| path.to_string_lossy().into_owned());
    let mut args = Vec::new();
    for line in pick_script(kind, prompt, start_text.as_deref(), extensions) {
        args.push("-e".to_string());
        args.push(line);
    }
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let ran = run_command("osascript", &args, None, None)?;
    if !ran.ok {
        if ran.stderr.contains("-128") {
            bail!(coded("cancelled", "Cancelled"));
        }
        bail!(coded("launch_failed", format!("the Finder dialog failed: {}", ran.stderr.trim())));
    }
    let path = ran.stdout.trim();
    Ok(if path.len() > 1 { path.trim_end_matches('/').to_string() } else { path.to_string() })
}

/// The editor to open folders with: the configured one, else Zed, else VS Code.
pub fn editor_command(configured: Option<&str>) -> Option<String> {
    configured.map(String::from).or_else(|| ["zed", "code", "cursor"].iter().find(|name| which(name).is_some()).map(|name| name.to_string()))
}

fn open_editor(repo: &Path, configured: Option<&str>) -> Result<Outcome> {
    let editor = editor_command(configured).ok_or_else(|| coded("launch_failed", "no editor found. Set one with `pm config --editor zed`"))?;
    let mut parts = editor.split_whitespace();
    let program = parts.next().unwrap_or("zed");
    let mut args: Vec<&str> = parts.collect();
    let repo_text = repo.to_string_lossy();
    args.push(&repo_text);
    let ran = run_command(program, &args, None, None)?;
    if !ran.ok {
        bail!(coded("launch_failed", format!("{program} failed: {}", ran.stderr.trim())));
    }
    Ok(Outcome { message: format!("Opened {} in {program}", repo.display()), url: None })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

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
        assert_eq!(status(thread(json!({ "settled": true, "pendingRequestCount": 2 }))), "settled");
        let with_pr = thread_report(1, "t", "https://l", &thread(json!({ "linkedPullRequest": { "url": "https://github.com/a/b/pull/3", "state": "open" } })));
        assert_eq!((with_pr["pr_url"].as_str(), with_pr["pr_state"].as_str(), with_pr["pending_requests"].as_i64()), (Some("https://github.com/a/b/pull/3"), Some("open"), Some(0)));
        assert_eq!(thread_report(1, "t", "https://fallback", &json!({ "thread": {} }))["link"], "https://fallback");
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
        assert_eq!(Action::parse("rex"), Some(Action::Rex));
        assert_eq!(Action::parse("claude"), Some(Action::Claude));
        assert_eq!(Action::parse("codex"), Some(Action::Codex));
    }

    #[test]
    fn an_agent_starts_in_the_asked_app_then_the_projects_then_the_settings() {
        let project = json!({ "agent_app": "codex" });
        assert_eq!(agent_app(None, None, None), Action::T3);
        assert_eq!(agent_app(None, Some(&project), Some("claude")), Action::Codex);
        assert_eq!(agent_app(Some("claude"), Some(&project), None), Action::Claude);
        assert_eq!(agent_app(None, Some(&json!({ "agent_app": "" })), Some("claude")), Action::Claude);
        // Only agent apps count: a setting of rex or editor is ignored.
        assert_eq!(agent_app(Some("rex"), None, Some("editor")), Action::T3);
        assert_eq!(Action::Claude.app_name(), "Claude Code");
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
        assert!(run(Action::Rex, Some(&project), None, None, &asked).unwrap_err().to_string().contains("not one of"));
        assert_eq!(Extras::from_options(&json!({ "repo": "/a" })).repo.as_deref(), Some("/a"));
    }
}
