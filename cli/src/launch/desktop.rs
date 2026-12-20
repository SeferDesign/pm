//! What launching asks of the Mac itself: Claude answering a question, the clipboard, the file and folder pickers and the editor.

use super::*;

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

/// The most a research may take: it searches and reads pages for a while, but not forever.
const RESEARCH_LIMIT: std::time::Duration = std::time::Duration::from_secs(20 * 60);

/// What `claude -p --output-format json` wrote for a research: its answer as text, or why there is none.
pub fn research_reply(stdout: &str) -> Result<Reply> {
    let envelope: Value = serde_json::from_str(stdout.trim()).map_err(|_| coded("launch_failed", format!("Claude answered with something unreadable: {}", stdout.chars().take(120).collect::<String>())))?;
    let result = envelope.get("result").and_then(Value::as_str).map(str::trim).filter(|text| !text.is_empty());
    if envelope.get("is_error").and_then(Value::as_bool) == Some(true) {
        bail!(coded("launch_failed", format!("Claude said: {}", result.unwrap_or("it could not answer"))));
    }
    let Some(text) = result else { bail!(coded("launch_failed", "Claude ended without an answer (it may have run out of turns)")) };
    Ok(Reply { status: "completed".into(), reply: Some(text.to_string()), error: None })
}

/// Has Claude Code (your own login, no API key) look into a task that is not code: it may search the web and read pages, and nothing
/// else (no files, no commands, no MCP servers, no settings), from a neutral folder. It runs on with a thread of its own, as a message
/// waiting for its reply does (`Waiting`), so the agent goes on with other launches; `reply` has the answer when it ends.
pub fn start_research(prompt: &str) -> Result<Waiting> {
    if prompt.trim().is_empty() {
        bail!(coded("invalid_input", "there is nothing to research"));
    }
    spawn_claude(prompt, &research_args(), RESEARCH_LIMIT, "twenty minutes")
}

/// What Claude Code is run with for a research: web search and reading pages only, and none of the user's own settings or MCP servers.
pub fn research_args() -> Vec<String> {
    ["-p", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--strict-mcp-config", "--disable-slash-commands", "--setting-sources", "",
        "--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch,WebFetch"].iter().map(|arg| arg.to_string()).collect()
}

/// How Claude Code names the tools of an MCP server in its permissions: `mcp__<server>`, the server's name with anything but letters, digits,
/// `_` and `-` as `_` (`claude.ai Figma` is `claude_ai_Figma`).
pub fn mcp_prefix(server: &str) -> String {
    let key: String = server.trim().chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' }).collect();
    format!("mcp__{key}")
}

/// What Claude Code is run with for design work: web search and reading pages, and the tools of the design tools' MCP servers (Doop, Figma…) as
/// the user has them set up in Claude Code, which is why their own user settings are read (project settings are not, and nothing else is
/// allowed: no files, no commands).
pub fn design_args(servers: &[String]) -> Vec<String> {
    let mut allowed = vec!["WebSearch".to_string(), "WebFetch".to_string()];
    allowed.extend(servers.iter().map(|server| mcp_prefix(server)));
    ["-p", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--disable-slash-commands", "--setting-sources", "user", "--tools", "WebSearch,WebFetch", "--allowedTools"]
        .iter().map(|arg| arg.to_string()).chain(std::iter::once(allowed.join(","))).collect()
}

/// Has Claude Code work in the design tools connected in Settings (`servers`: the names of their MCP servers in Claude Code), the same way:
/// in the background, answering with a summary of what it made.
pub fn start_design(prompt: &str, servers: &[String]) -> Result<Waiting> {
    if prompt.trim().is_empty() {
        bail!(coded("invalid_input", "there is nothing to design"));
    }
    let servers: Vec<String> = servers.iter().map(|server| server.trim().to_string()).filter(|server| !server.is_empty()).collect();
    if servers.is_empty() {
        bail!(coded("invalid_input", "no design tool is connected: add Doop or Figma in Settings"));
    }
    spawn_claude(prompt, &design_args(&servers), DESIGN_LIMIT, "forty minutes")
}

/// The most design work may take: it reads a canvas and builds in it, which is slower than reading pages.
const DESIGN_LIMIT: std::time::Duration = std::time::Duration::from_secs(40 * 60);

/// The longest a line of progress is kept.
const STEP_CHARS: usize = 140;

fn clip(text: &str) -> String {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.chars().count() <= STEP_CHARS { text } else { format!("{}…", text.chars().take(STEP_CHARS - 1).collect::<String>().trim_end()) }
}

/// What a tool call says, for the line of progress: "Searching the web: pricing of X", "Reading example.com/page", "doop: create frame".
pub fn describe_tool(name: &str, input: &Value) -> String {
    let field = |key: &str| input.get(key).and_then(Value::as_str).map(str::trim).filter(|text| !text.is_empty());
    match name {
        "WebSearch" => field("query").map_or("Searching the web".to_string(), |query| format!("Searching the web: {query}")),
        "WebFetch" => field("url").map_or("Reading a page".to_string(), |url| format!("Reading {}", url.trim_start_matches("https://").trim_start_matches("http://").trim_end_matches('/'))),
        _ => match name.strip_prefix("mcp__").and_then(|rest| rest.split_once("__")) {
            // `mcp__claude_ai_Figma__get_design_context`: the tool of the server, as words.
            Some((server, tool)) => format!("{}: {}", server.replace('_', " "), tool.replace('_', " ")),
            None => name.to_string(),
        },
    }
}

/// The lines of progress one line of `claude -p --output-format stream-json` adds: a tool the AI called (the rest, what it says and
/// what the tools answered, is not progress; its answer comes at the end).
pub fn step_lines(event: &Value) -> Vec<String> {
    if event.get("type").and_then(Value::as_str) != Some("assistant") {
        return Vec::new();
    }
    event["message"]["content"].as_array().map(|blocks| blocks.iter()
        .filter(|block| block.get("type").and_then(Value::as_str) == Some("tool_use"))
        .map(|block| clip(&describe_tool(block.get("name").and_then(Value::as_str).unwrap_or("a tool"), &block["input"])))
        .collect()).unwrap_or_default()
}

/// How a run of Claude Code ended, from what it wrote: its last `result` line (the envelope `--output-format json` writes whole), else
/// whatever else came out, and when it failed with nothing, what it said on stderr.
pub fn stream_outcome(result: Option<&str>, other: &str, success: bool, stderr: &str) -> Result<Reply> {
    match result.map(str::trim).filter(|line| !line.is_empty()).or(Some(other.trim()).filter(|text| !text.is_empty())) {
        Some(envelope) => research_reply(envelope),
        None if !success => Err(coded("launch_failed", format!("claude failed: {}", first_line(stderr).unwrap_or("no output")))),
        None => research_reply(""),
    }
}

/// Runs `claude` with `args`, the prompt on its stdin, from a neutral folder, and gives up on it after `limit` (`limit_text` in the error).
/// What it does as it goes (each tool it calls) is in `steps` of what comes back, for the one waiting on it to show.
fn spawn_claude(prompt: &str, args: &[String], limit: std::time::Duration, limit_text: &'static str) -> Result<Waiting> {
    let claude = which("claude").ok_or_else(|| coded("launch_failed", "the claude command is not on PATH. Install Claude Code and sign in with `claude`"))?;
    let mut child = Command::new(&claude)
        .args(args)
        .current_dir(std::env::temp_dir()).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
        .spawn().map_err(|error| coded("launch_failed", format!("could not run claude: {error}")))?;
    child.stdin.take().context("no stdin")?.write_all(prompt.as_bytes())?;
    let pid = child.id();
    let steps: Steps = Steps::default();
    let followed = steps.clone();
    let (sender, reply) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let (done, ended) = std::sync::mpsc::channel();
        std::thread::spawn(move || { let _ = done.send(follow_claude(child, &followed)); });
        let result = match ended.recv_timeout(limit) {
            Ok(Ok(outcome)) => outcome,
            Ok(Err(error)) => Err(error.into()),
            Err(_) => {
                let _ = Command::new("kill").args(["-9", &pid.to_string()]).status();
                Err(coded("launch_failed", format!("Claude took longer than {limit_text}")))
            }
        };
        let _ = sender.send(result);
    });
    Ok(Waiting { pid, reply, steps: Some(steps) })
}

/// Reads a run of Claude Code to its end, a line at a time, adding what it does to `steps` as it goes.
fn follow_claude(mut child: std::process::Child, steps: &Steps) -> std::io::Result<Result<Reply>> {
    use std::io::{BufRead, BufReader, Read};
    let stderr = child.stderr.take().map(|mut pipe| std::thread::spawn(move || { let mut text = String::new(); let _ = pipe.read_to_string(&mut text); text }));
    let (mut result, mut other) = (None, String::new());
    if let Some(stdout) = child.stdout.take() {
        for line in BufReader::new(stdout).lines().map_while(std::result::Result::ok) {
            match serde_json::from_str::<Value>(&line) {
                Ok(event) if event.get("type").and_then(Value::as_str) == Some("result") => result = Some(line),
                Ok(event) => steps.lock().unwrap_or_else(|error| error.into_inner()).extend(step_lines(&event)),
                Err(_) => other.push_str(&line),
            }
        }
    }
    let status = child.wait()?;
    let stderr = stderr.and_then(|reader| reader.join().ok()).unwrap_or_default();
    Ok(stream_outcome(result.as_deref(), &other, status.success(), &stderr))
}

/// Puts text on the clipboard (macOS `pbcopy`).
pub fn copy_text(text: &str) -> Result<()> {
    copy_to_clipboard(text)
}

pub(super) fn copy_to_clipboard(text: &str) -> Result<()> {
    let ran = run_command("pbcopy", &[], None, Some(text))?;
    if !ran.ok {
        bail!(coded("launch_failed", format!("pbcopy failed: {}", ran.stderr.trim())));
    }
    Ok(())
}

/// A string inside AppleScript double quotes.
pub(super) fn applescript_string(text: &str) -> String {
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

/// The editors "Open in editor" can use, by the API's name (`editor_app`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EditorApp {
    Zed,
    VsCode,
}

impl EditorApp {
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "zed" => Some(Self::Zed),
            "vscode" => Some(Self::VsCode),
            _ => None,
        }
    }

    pub fn app_name(self) -> &'static str {
        match self {
            Self::Zed => "Zed",
            Self::VsCode => "VS Code",
        }
    }

    /// The command line tool the app installs, which opens a folder without a new instance.
    fn command(self) -> &'static str {
        match self {
            Self::Zed => "zed",
            Self::VsCode => "code",
        }
    }

    /// The app's name as `open -a` knows it, for when its command is not on PATH.
    fn bundle_name(self) -> &'static str {
        match self {
            Self::Zed => "Zed",
            Self::VsCode => "Visual Studio Code",
        }
    }
}

/// The editor to open folders with when the API does not name one: the one set with `pm config --editor`, else Zed, else VS Code.
pub fn editor_command(configured: Option<&str>) -> Option<String> {
    configured.map(String::from).or_else(|| ["zed", "code", "cursor"].iter().find(|name| which(name).is_some()).map(|name| name.to_string()))
}

/// Opens the folder in the editor the person chose (`app`, from the API), through its command if it is on PATH and otherwise
/// through the app itself. Without a choice (an older API) it is the configured editor, else the first one found.
pub(super) fn open_editor(repo: &Path, configured: Option<&str>, app: Option<&str>) -> Result<Outcome> {
    let repo_text = repo.to_string_lossy();
    if let Some(name) = app {
        let editor = EditorApp::parse(name).ok_or_else(|| coded("invalid_input", format!("{name} is not an editor pm knows (zed, vscode)")))?;
        let ran = if which(editor.command()).is_some() {
            run_command(editor.command(), &[&repo_text], None, None)?
        } else if app_installed(editor.bundle_name()) {
            run_command("open", &["-a", editor.bundle_name(), &repo_text], None, None)?
        } else {
            bail!(coded("launch_failed", format!("{} is not installed. Install it, or choose another editor in Settings", editor.app_name())));
        };
        if !ran.ok {
            bail!(coded("launch_failed", format!("{} failed: {}", editor.app_name(), ran.stderr.trim())));
        }
        return Ok(Outcome { message: format!("Opened {} in {}", repo.display(), editor.app_name()), url: None, branch: None });
    }
    let editor = editor_command(configured).ok_or_else(|| coded("launch_failed", "no editor found. Choose one in Settings"))?;
    let mut parts = editor.split_whitespace();
    let program = parts.next().unwrap_or("zed");
    let mut args: Vec<&str> = parts.collect();
    args.push(&repo_text);
    let ran = run_command(program, &args, None, None)?;
    if !ran.ok {
        bail!(coded("launch_failed", format!("{program} failed: {}", ran.stderr.trim())));
    }
    Ok(Outcome { message: format!("Opened {} in {program}", repo.display()), url: None, branch: None })
}
