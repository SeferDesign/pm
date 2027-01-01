//! Starting and following T3 Code threads: the thread's branch and base, finding one that is already open, and reading its state back.

use super::*;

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

/// The first of `branch`, `<root>-2`, `<root>-3`, … that `taken` does not say is in use already.
pub fn free_branch(branch: &str, root: &str, taken: impl Fn(&str) -> bool) -> String {
    if !taken(branch) {
        return branch.to_string();
    }
    (2..).map(|round| format!("{root}-{round}")).find(|name| name != branch && !taken(name)).unwrap_or_else(|| branch.to_string())
}

/// Whether the repository has a branch of this name, here or on origin (a worktree cannot be made on one, and a push would meet the other's commits).
fn branch_taken(repo: &Path, name: &str) -> bool {
    let git = |args: &[&str]| run_command("git", args, Some(repo), None).ok().is_some_and(|ran| ran.ok);
    git(&["show-ref", "--verify", "--quiet", &format!("refs/heads/{name}")])
        || git(&["show-ref", "--verify", "--quiet", &format!("refs/remotes/origin/{name}")])
        || git(&["ls-remote", "--exit-code", "--heads", "origin", name])
}

/// The id in `t3 thread start --json` output, whichever name it goes by.
pub fn thread_id(output: &str) -> Option<String> {
    let value: Value = serde_json::from_str(output.trim()).ok()?;
    ["threadId", "thread_id", "id"].iter().find_map(|field| value.get(field).and_then(Value::as_str).map(String::from))
        .or_else(|| value.get("thread").and_then(|thread| thread.get("id")).and_then(Value::as_str).map(String::from))
}

/// `repo` is the folder chosen; without one, `all` (the project's folders) are searched for a thread already open, since
/// starting a new one needs a choice.
pub(super) fn start_t3(repo: Option<&Path>, all: &[PathBuf], choices: &[String], project: Option<&Value>, task: &Value, extras: &Extras) -> Result<Outcome> {
    let t3 = which("t3").ok_or_else(|| coded("launch_failed", "the t3 command is not on PATH. Install T3 Code's CLI"))?;
    let prompt = extras.prompt.as_deref().or_else(|| text(task, "prompt")).context("the task has no prompt")?;
    let branch = text(task, "branch").context("the task has no branch")?;
    let open = if extras.new_thread { None } else if let Some(repo) = repo { find_open_thread(&t3, repo, task) } else { all.iter().find_map(|repo| find_open_thread(&t3, repo, task)) };
    if let Some(open) = open {
        // A prompt of its own (a follow-up on the pull request) cannot be sent into a thread that is already running, so it is copied.
        let copied = extras.prompt.is_some() && copy_to_clipboard(prompt).is_ok();
        let shown = show_in_t3(Some(&open.link));
        return Ok(Outcome { message: reused_thread_message(&open, shown, extras.prompt.is_some(), copied), url: Some(open.link), branch: None });
    }
    let Some(repo) = repo else { bail!(choose_repo_error(choices)) };
    let base = base_branch(repo, project.and_then(|project| text(project, "base_branch")));
    // What has merged since the last fetch belongs in the new worktree (a task may start because the one before it merged). Offline, it
    // starts from what is here.
    if let Some(remote) = base.strip_prefix("origin/") {
        let _ = run_command("git", &["fetch", "--quiet", "origin", remote], Some(repo), None);
    }
    // A recurring task keeps its branch name, and the last round's branch is still there: start this one on the next free name.
    let started_on = free_branch(branch, extras.branch_root.as_deref().unwrap_or(branch), |name| branch_taken(repo, name));
    let renamed;
    let prompt = if started_on == branch { prompt } else { renamed = prompt.replace(branch, &started_on); &renamed };
    let title = text(task, "title").unwrap_or(branch);
    let repo_text = repo.to_string_lossy();
    let choice = agent_choice(project, extras);
    let mut args = vec!["thread", "start", "--title", title, "--worktree", &base, "--branch", &started_on, "--json"];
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
            "Started a T3 thread on {started_on} from {base}{}",
            if shown { "" } else { "; open it from T3 Code's sidebar" },
        ),
        url: link,
        branch: (started_on != branch).then_some(started_on),
    })
}

/// Sends a message to a T3 thread that is already open (`t3 thread send`): a busy thread takes it as its next turn, one waiting on a
/// question as the answer. It is handed over as typed, so a `/skill` line is the thread's agent's to understand. `link` is the thread's,
/// for the one tap that opens it afterwards.
pub fn send_message(thread_id: &str, message: &str, link: Option<&str>) -> Result<Outcome> {
    let t3 = which("t3").ok_or_else(|| coded("launch_failed", "the t3 command is not on PATH. Install T3 Code's CLI"))?;
    if message.trim().is_empty() {
        bail!(coded("invalid_input", "there is no message to send"));
    }
    let ran = run_command(&t3, &["thread", "send", thread_id, "-"], None, Some(message))?;
    if !ran.ok {
        bail!(coded("launch_failed", format!("t3 thread send failed: {}", first_line(&ran.stderr).unwrap_or(first_line(&ran.stdout).unwrap_or("no output")))));
    }
    Ok(Outcome { message: "Sent the message to the thread".into(), url: link.map(String::from), branch: None })
}

/// What a thread said to a message sent and waited on (`t3 thread send --wait --json`): how its run ended (`completed`, `waiting` for
/// an answer from you, or a failure's status), what the agent replied, and why it failed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reply {
    pub status: String,
    pub reply: Option<String>,
    pub error: Option<String>,
}

/// Reads `t3 thread send --wait --json`'s output. T3 prints it before it exits 1 (the run failed) or 2 (it waits for an answer), so it
/// is read whatever the exit code was. A message that answered a question the thread was waiting on, with no run to follow, prints
/// `delivery: answered` instead.
pub fn parse_reply(stdout: &str) -> Option<Reply> {
    let value: Value = serde_json::from_str(stdout.trim()).ok()?;
    let text = |field: &str| value.get(field).and_then(Value::as_str).map(str::trim).filter(|text| !text.is_empty()).map(String::from);
    match value.get("status").and_then(Value::as_str) {
        Some(status) => Some(Reply { status: status.to_string(), reply: text("reply"), error: text("error") }),
        None if value.get("delivery").and_then(Value::as_str) == Some("answered") => Some(Reply { status: "answered".into(), reply: None, error: None }),
        None => None,
    }
}

/// A message sent to a thread whose reply is still to come: `t3 thread send --wait` runs on, with a thread of its own to read it, so
/// the agent goes on with other launches. `reply` has the answer when it ends; `pid` is the t3 process, to stop it.
pub struct Waiting {
    pub pid: u32,
    pub reply: std::sync::mpsc::Receiver<Result<Reply>>,
    /// What the run is doing, a line at a time, for the ones that show it (the AI's research and design work); `None` for the rest.
    pub steps: Option<Steps>,
}

/// The lines saying what a run has done so far, which a thread of its own adds to as the run goes on.
pub type Steps = std::sync::Arc<std::sync::Mutex<Vec<String>>>;

/// Sends a message as `send_message` does, and keeps waiting for the agent to finish its turn and reply (see `Waiting`).
pub fn send_message_waiting(thread_id: &str, message: &str) -> Result<Waiting> {
    let t3 = which("t3").ok_or_else(|| coded("launch_failed", "the t3 command is not on PATH. Install T3 Code's CLI"))?;
    if message.trim().is_empty() {
        bail!(coded("invalid_input", "there is no message to send"));
    }
    let mut child = Command::new(&t3).args(["thread", "send", "--wait", "--json", thread_id, "-"])
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
        .spawn().map_err(|error| coded("launch_failed", format!("could not run t3: {error}")))?;
    child.stdin.take().context("no stdin")?.write_all(message.as_bytes())?;
    let pid = child.id();
    let (sender, reply) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let result = child.wait_with_output().map_err(anyhow::Error::from).and_then(|output| {
            let stdout = String::from_utf8_lossy(&output.stdout);
            parse_reply(&stdout).ok_or_else(|| {
                let stderr = String::from_utf8_lossy(&output.stderr);
                coded("launch_failed", format!("t3 thread send failed: {}", first_line(&stderr).unwrap_or(first_line(&stdout).unwrap_or("no output"))))
            })
        });
        let _ = sender.send(result);
    });
    Ok(Waiting { pid, reply, steps: None })
}

/// How long between looks at a thread that is being waited for again.
const LOOK_EVERY: std::time::Duration = std::time::Duration::from_secs(10);

/// How a thread's run ended, from `t3 thread show --json`, or None while it is still going. `structured` wraps the answer as
/// `t3 thread start --wait --json` prints it, which is what a review is read from.
pub fn ended_reply(shown: &Value, structured: bool) -> Option<Reply> {
    let thread = shown.get("thread")?;
    let status = if thread.get("pendingRequestCount").and_then(Value::as_i64).unwrap_or(0) > 0 {
        "waiting"
    } else {
        match thread.get("status").and_then(Value::as_str)? {
            "running" | "waiting" | "queued" | "pending" | "starting" => return None,
            other => other,
        }
    };
    let said = last_agent_message(shown);
    let reply = if structured { Some(json!({ "threadId": thread.get("threadId"), "reply": said, "output": null }).to_string()) } else { said };
    Some(Reply { status: status.to_string(), reply, error: None })
}

/// Waits for a thread's run without the `t3` command that started it (the agent that ran it has been restarted), by looking at
/// the thread until it ends. `pid` 0: there is no process to stop.
pub fn watch_reply(thread_id: String, structured: bool) -> Waiting {
    let (sender, reply) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        loop {
            match thread_snapshot(&thread_id) {
                Snapshot::Found(shown) => {
                    if let Some(ended) = ended_reply(&shown, structured) {
                        let _ = sender.send(Ok(ended));
                        return;
                    }
                }
                Snapshot::Missing => {
                    let _ = sender.send(Err(anyhow::anyhow!("the thread is gone")));
                    return;
                }
                Snapshot::Unavailable => {}
            }
            std::thread::sleep(LOOK_EVERY);
        }
    });
    Waiting { pid: 0, reply, steps: None }
}

/// T3 Code's desktop app, by bundle id (the same for its beta build).
pub(super) const T3_APP_ID: &str = "com.t3tools.t3code";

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
pub(super) fn percent_decode(text: &str) -> String {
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
pub(super) fn find_open_thread(t3: &Path, repo: &Path, task: &Value) -> Option<OpenThread> {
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

/// With the latest 12 messages, so one launch of T3 says all a report needs.
pub fn thread_snapshot(thread_id: &str) -> Snapshot {
    let Some(t3) = which("t3") else { return Snapshot::Unavailable };
    let Ok(ran) = run_command(&t3, &["thread", "show", thread_id, "--json", "--messages", "12"], None, None) else { return Snapshot::Unavailable };
    match serde_json::from_str::<Value>(ran.stdout.trim()) {
        Ok(value) if value.get("thread").is_some_and(|thread| !thread.is_null()) => Snapshot::Found(value),
        Ok(_) => Snapshot::Missing,
        Err(_) if { let said = format!("{}{}", ran.stdout, ran.stderr).to_lowercase(); said.contains("not found") || said.contains("no longer available") } => Snapshot::Missing,
        Err(_) => Snapshot::Unavailable,
    }
}

/// A project's threads (`t3 thread list --json --project <id>`), for the ones T3 spawned off a thread pm follows. None when T3 cannot be asked.
pub fn project_threads(project_id: &str) -> Option<Value> {
    let t3 = which("t3")?;
    let ran = run_command(&t3, &["thread", "list", "--json", "--project", project_id], None, None).ok().filter(|ran| ran.ok)?;
    serde_json::from_str(ran.stdout.trim()).ok()
}

/// The threads T3 spawned off `root` (a fork of it, or one an agent started from it) and off those in turn, as (thread id, the thread it came
/// from, link), from a project's listing. Archived ones are left out, and a thread that lists its own ancestor is not followed round.
pub fn spawned_threads(listing: &Value, root: &str) -> Vec<(String, String, String)> {
    let threads = listing.as_array().map(Vec::as_slice).unwrap_or_default();
    let mut found: Vec<(String, String, String)> = Vec::new();
    let mut parents = vec![root.to_string()];
    while let Some(parent) = parents.pop() {
        for thread in threads {
            let (Some(id), Some(link)) = (thread["threadId"].as_str(), thread["link"].as_str()) else { continue };
            if thread["parentThreadId"].as_str() != Some(parent.as_str()) || thread["archived"].as_bool() == Some(true) || id == root || found.iter().any(|(known, _, _)| known == id) {
                continue;
            }
            found.push((id.to_string(), parent.clone(), link.to_string()));
            parents.push(id.to_string());
        }
    }
    found
}

/// The latest messages of a thread (`t3 thread show --json --messages 12`), for the pictures in them. None when T3 cannot be asked.
pub fn thread_messages(thread_id: &str) -> Option<Value> {
    let t3 = which("t3")?;
    let ran = run_command(&t3, &["thread", "show", thread_id, "--json", "--messages", "12"], None, None).ok()?;
    serde_json::from_str(ran.stdout.trim()).ok()
}

/// The last thing the agent said in a thread: its latest message with text, whoever wrote after it. None when it has said nothing yet.
pub fn last_agent_message(shown: &Value) -> Option<String> {
    let messages = shown.get("messages").and_then(Value::as_array)?;
    messages.iter().rev()
        .filter(|message| message["role"] == "assistant")
        .filter_map(|message| message["text"].as_str().map(str::trim))
        .find(|text| !text.is_empty())
        .map(String::from)
}

/// The pictures an agent sent since you last wrote to it: Markdown images with an absolute path to a picture file
/// (`![what it shows](/abs/path/shot.png)`) in its messages after your latest one, as (alt text, path), at most eight, the
/// latest kept, each once. A web address or a relative path is not one: only what is on this Mac can be sent on.
pub fn message_pictures(shown: &Value) -> Vec<(String, String)> {
    let messages = shown.get("messages").and_then(Value::as_array).cloned().unwrap_or_default();
    let since = messages.iter().rposition(|message| message["role"] == "user").map_or(0, |at| at + 1);
    let mut found: Vec<(String, String)> = Vec::new();
    for message in messages[since..].iter().filter(|message| message["role"] == "assistant") {
        let text = message["text"].as_str().unwrap_or_default();
        let mut rest = text;
        while let Some(at) = rest.find("![") {
            rest = &rest[at + 2..];
            let Some(close) = rest.find("](") else { break };
            let alt = &rest[..close];
            let after = &rest[close + 2..];
            let Some(end) = after.find(')') else { break };
            // The address may be wrapped in <>, and followed by a title.
            let path = after[..end].split_whitespace().next().unwrap_or_default().trim_matches(|c| c == '<' || c == '>');
            rest = &after[end..];
            let lower = path.to_lowercase();
            let is_picture = [".png", ".jpg", ".jpeg", ".gif", ".webp"].iter().any(|ext| lower.ends_with(ext));
            if path.starts_with('/') && is_picture && !alt.contains('\n') && !found.iter().any(|(_, known)| known == path) {
                found.push((alt.trim().to_string(), path.to_string()));
            }
        }
    }
    let skip = found.len().saturating_sub(8);
    found.split_off(skip)
}

/// The links to other sites an agent gave since you last wrote to it: web addresses in its messages after your latest one (Markdown
/// links, `<address>` or bare), as (address, link text), at most eight, the latest kept, each once. Pictures (`![alt](address)`) are
/// not links. Which sites count (not GitHub's or Linear's own pages, say) is pm's to decide: this reads every address it finds.
pub fn message_links(shown: &Value) -> Vec<(String, String)> {
    let messages = shown.get("messages").and_then(Value::as_array).cloned().unwrap_or_default();
    let since = messages.iter().rposition(|message| message["role"] == "user").map_or(0, |at| at + 1);
    let mut found: Vec<(String, String)> = Vec::new();
    for message in messages[since..].iter().filter(|message| message["role"] == "assistant") {
        let text = message["text"].as_str().unwrap_or_default();
        let mut from = 0;
        while let Some(at) = text[from..].find("http").map(|at| at + from) {
            let rest = &text[at..];
            if !(rest.starts_with("http://") || rest.starts_with("https://")) {
                from = at + 4;
                continue;
            }
            let end = rest.find(|c: char| c.is_whitespace() || matches!(c, ')' | '>' | '<' | '"' | '\'' | '`')).unwrap_or(rest.len());
            let address = rest[..end].trim_end_matches(['.', ',', ';', ':', '!', '?', ']', '*', '_']);
            from = at + end.max(1);
            let before = &text[..at];
            // `[text](address)` has its text; `![text](address)` is a picture.
            let mut label = String::new();
            if let Some(opening) = before.strip_suffix("](").or_else(|| before.strip_suffix("](<")) {
                let line = opening.rsplit('\n').next().unwrap_or_default();
                if let Some(open) = line.rfind('[') {
                    if line[..open].ends_with('!') {
                        continue;
                    }
                    label = line[open + 1..].trim().to_string();
                }
            }
            if address.len() > 8 && !found.iter().any(|(known, _)| known == address) {
                found.push((address.to_string(), label));
            }
        }
    }
    let skip = found.len().saturating_sub(8);
    found.split_off(skip)
}

/// What pm keeps of a thread, from `t3 thread show --json`: working (also "waiting" in T3's words, on a command or a pull request
/// watch it holds open), needs_you (a question or approval is waiting), idle, or settled (done with, or archived), and its pull request if it has one.
pub fn thread_report(task_id: i64, thread_id: &str, link: &str, shown: &Value) -> Value {
    let thread = shown.get("thread").unwrap_or(shown);
    let pending = thread.get("pendingRequestCount").and_then(Value::as_i64).unwrap_or(0);
    let state = |flag: &str| thread.get(flag).and_then(Value::as_bool) == Some(true);
    // T3 says "waiting" for a thread whose turn ended while it still awaits something it holds open: a background command or a
    // monitor, such as the watch on its pull request (waiting for checks and reviews). That is not waiting on you.
    let awaited: Vec<&Value> = thread.get("pendingBackgroundTasks").and_then(Value::as_array).map(|tasks| tasks.iter().filter(|task| task.get("awaited").and_then(Value::as_bool) != Some(false)).collect()).unwrap_or_default();
    let t3_status = thread.get("status").and_then(Value::as_str);
    let waits = t3_status == Some("waiting") || (t3_status != Some("running") && !awaited.is_empty());
    // A thread that was settled and is used again (a follow-up question, SDC-237) is running while T3 may still call it settled:
    // what it is doing counts, not the flag ("waiting" does not: a finished thread can still hold the watch on its pull request).
    // An archived one stays done.
    let in_use = t3_status == Some("running");
    let status = if state("archived") || (state("settled") && !in_use) { "settled" } else if pending > 0 { "needs_you" } else if waits || t3_status == Some("running") { "working" } else { "idle" };
    let watching = awaited.iter().any(|task| ["taskId", "description"].iter().any(|key| task.get(*key).and_then(Value::as_str).is_some_and(|text| text.to_lowercase().contains("pull-request-watch") || text.to_lowercase().contains("pull request"))));
    let pr = thread.get("linkedPullRequest").filter(|pr| !pr.is_null())
        .or_else(|| thread.get("pullRequests").and_then(Value::as_array).and_then(|list| list.first()));
    let pick = |names: &[&str]| pr.and_then(|pr| names.iter().find_map(|name| pr.get(*name).and_then(Value::as_str))).map(String::from);
    json!({
        "task_id": task_id, "thread_id": thread_id, "link": thread.get("link").and_then(Value::as_str).unwrap_or(link),
        "title": thread.get("title"), "status": status, "pending_requests": pending,
        // Why a working thread is not working: it watches its pull request ("watch"), or waits on something else it started ("process").
        "reason": if status == "working" && waits { Some(if watching { "watch" } else { "process" }) } else { None },
        // When T3 last touched the thread: how long it has been idle, or waiting.
        "status_since": thread.get("updatedAt").and_then(Value::as_str),
        "pr_url": pick(&["url", "htmlUrl", "html_url"]), "pr_state": pick(&["state", "status"]),
    })
}

/// What `gh` last said, by question: it is not asked again until the answer is older than the caller accepts.
static GH_SAID: std::sync::Mutex<Vec<(String, std::time::Instant, Option<String>)>> = std::sync::Mutex::new(Vec::new());

fn gh_cached(key: String, max_age: std::time::Duration, ask: impl FnOnce() -> Option<String>) -> Option<String> {
    if let Some(answer) = GH_SAID.lock().ok().and_then(|said| said.iter().find(|(known, at, _)| *known == key && at.elapsed() < max_age).map(|(_, _, answer)| answer.clone())) {
        return answer;
    }
    let answer = ask();
    if let Ok(mut said) = GH_SAID.lock() {
        said.retain(|(known, at, _)| *known != key && at.elapsed() < std::time::Duration::from_secs(3600));
        said.push((key, std::time::Instant::now(), answer.clone()));
    }
    answer
}

/// A thread's pull request when T3 only counts it (`pullRequestCount` with no `linkedPullRequest`, as for a pull request opened
/// with `gh` rather than linked in T3): asks GitHub for the pull request on the thread's branch, from the thread's worktree.
/// Returns its url and state in lower case ("open", "merged", "closed"). Any trouble (no `gh`, no worktree) means none. An answer up to
/// `max_age` old is used again, unless T3 has touched the thread since (a running one is touched all the time).
pub fn github_pull_request(shown: &Value, max_age: std::time::Duration) -> Option<(String, String)> {
    let thread = shown.get("thread").unwrap_or(shown);
    if thread.get("pullRequestCount").and_then(Value::as_i64).unwrap_or(0) == 0 {
        return None;
    }
    let branch = thread.get("branch").and_then(Value::as_str).filter(|branch| !branch.is_empty())?;
    let worktree = Path::new(thread.get("worktreePath").and_then(Value::as_str)?);
    if !worktree.is_dir() {
        return None;
    }
    let touched = if thread.get("status").and_then(Value::as_str) == Some("running") { "running" } else { thread.get("updatedAt").and_then(Value::as_str).unwrap_or_default() };
    let said = gh_cached(format!("view|{}|{branch}|{touched}", worktree.display()), max_age, || {
        run_command(which("gh")?, &["pr", "view", branch, "--json", "state,url"], Some(worktree), None).ok().filter(|ran| ran.ok).map(|ran| ran.stdout)
    })?;
    let pr: Value = serde_json::from_str(said.trim()).ok()?;
    Some((pr.get("url")?.as_str()?.to_string(), pr.get("state")?.as_str()?.to_lowercase()))
}

/// The GitHub pull requests an agent named in its messages, once each, as "https://github.com/owner/repo/pull/N" in the order they were
/// first mentioned. Only the agent's own messages count: what you wrote may quote anyone's.
pub fn mentioned_pulls(shown: &Value) -> Vec<String> {
    const PREFIX: &str = "https://github.com/";
    let mut found: Vec<String> = Vec::new();
    for message in shown.get("messages").and_then(Value::as_array).into_iter().flatten().filter(|message| message["role"] == "assistant") {
        let text = message["text"].as_str().unwrap_or_default();
        for (at, _) in text.match_indices(PREFIX) {
            let word: &str = text[at + PREFIX.len()..].split(|c: char| !(c.is_ascii_alphanumeric() || "-_./".contains(c))).next().unwrap_or_default();
            let parts: Vec<&str> = word.split('/').collect();
            let number: String = parts.get(3).map(|part| part.chars().take_while(char::is_ascii_digit).collect()).unwrap_or_default();
            if parts.len() >= 4 && parts[2] == "pull" && !parts[0].is_empty() && !parts[1].is_empty() && !number.is_empty() {
                let url = format!("{PREFIX}{}/{}/pull/{number}", parts[0], parts[1]);
                if !found.contains(&url) {
                    found.push(url);
                }
            }
        }
    }
    found
}

/// "owner/repo" of a GitHub pull request's address, in lower case.
fn pull_repo(url: &str) -> Option<String> {
    let rest = url.strip_prefix("https://github.com/")?;
    let mut parts = rest.split('/');
    Some(format!("{}/{}", parts.next()?, parts.next()?).to_lowercase())
}

/// Which of the pull requests an agent named are the thread's own: those in the repo of its pull request (the one T3 or GitHub gave
/// for the thread), `count` at most (the number T3 says the thread opened), the latest named kept, and always `primary`.
pub fn thread_pull_urls(mentioned: &[String], primary: &str, count: usize) -> Vec<String> {
    let repo = pull_repo(primary);
    let others: Vec<&String> = mentioned.iter().filter(|url| url.as_str() != primary && pull_repo(url) == repo).collect();
    let keep = count.saturating_sub(1).min(others.len());
    let mut urls: Vec<String> = others[others.len() - keep..].iter().map(|url| url.to_string()).collect();
    urls.push(primary.to_string());
    urls
}

/// The newest `count` messages of a thread (`t3 thread show --json --messages N`). None when T3 cannot be asked.
fn thread_messages_of(thread_id: &str, count: usize) -> Option<Value> {
    let t3 = which("t3")?;
    let ran = run_command(&t3, &["thread", "show", thread_id, "--json", "--messages", &count.to_string()], None, None).ok()?;
    serde_json::from_str(ran.stdout.trim()).ok()
}

/// The pull requests an agent named, by thread, count and the time T3 last touched it.
static MENTIONED_PULLS: std::sync::Mutex<Vec<(String, Vec<String>)>> = std::sync::Mutex::new(Vec::new());

/// A pull request that is merged or closed stays that way: asked for once.
static SETTLED_PULLS: std::sync::Mutex<Vec<(String, String)>> = std::sync::Mutex::new(Vec::new());

/// What `gh` already said of a pull request that is merged or closed.
pub fn settled_pull_state(url: &str) -> Option<String> {
    SETTLED_PULLS.lock().ok().and_then(|known| known.iter().find(|(known, _)| known == url).map(|(_, state)| state.clone()))
}

/// A GitHub pull request's state in lower case ("open", "merged", "closed"), as `gh` said it at most `max_age` ago. None when `gh` cannot say.
pub fn github_pull_state(url: &str, max_age: std::time::Duration) -> Option<String> {
    if let Some(state) = settled_pull_state(url) {
        return Some(state);
    }
    let said = gh_cached(format!("state|{url}"), max_age, || {
        run_command(which("gh")?, &["pr", "view", url, "--json", "state"], None, None).ok().filter(|ran| ran.ok).map(|ran| ran.stdout)
    })?;
    let state = serde_json::from_str::<Value>(said.trim()).ok()?.get("state")?.as_str()?.to_lowercase();
    if state != "open" && let Ok(mut known) = SETTLED_PULLS.lock() {
        known.push((url.to_string(), state.clone()));
    }
    Some(state)
}

/// Every pull request a thread opened, as [{ url, state }], newest first: its first one, and the follow-ups made in the same thread
/// (changes asked for after it was merged). T3 only counts them (`pullRequestCount`), so they are found in what the agent said, and
/// read at GitHub. Empty when the thread has one at most, or none could be read.
pub fn thread_pulls(thread_id: &str, shown: &Value, primary: Option<(&str, &str)>, max_age: std::time::Duration) -> Vec<Value> {
    let thread = shown.get("thread").unwrap_or(shown);
    let count = thread.get("pullRequestCount").and_then(Value::as_i64).unwrap_or(0);
    let Some((primary_url, primary_state)) = primary.filter(|_| count > 1) else { return Vec::new() };
    // What the agent said only changes when T3 touches the thread, so it is read again then and not on every look. 200 messages go back far enough.
    // A running thread is touched all the time: it is read once as it runs, and again when it stops.
    let touched = if thread.get("status").and_then(Value::as_str) == Some("running") { "running" } else { thread.get("updatedAt").and_then(Value::as_str).unwrap_or_default() };
    let key = format!("{thread_id}|{count}|{touched}");
    let known = MENTIONED_PULLS.lock().ok().and_then(|known| known.iter().find(|(known, _)| *known == key).map(|(_, urls)| urls.clone()));
    let mentioned = match known {
        Some(urls) => urls,
        None => {
            let Some(messages) = thread_messages_of(thread_id, 200) else { return Vec::new() };
            let urls = mentioned_pulls(&messages);
            if let Ok(mut known) = MENTIONED_PULLS.lock() {
                known.retain(|(known, _)| !known.starts_with(&format!("{thread_id}|")));
                known.push((key, urls.clone()));
            }
            urls
        }
    };
    let mut pulls: Vec<(u64, Value)> = Vec::new();
    for url in thread_pull_urls(&mentioned, primary_url, count as usize) {
        let state = if url == primary_url { Some(primary_state.to_lowercase()) } else { github_pull_state(&url, max_age) };
        let number = url.rsplit('/').next().and_then(|number| number.parse().ok()).unwrap_or(0);
        if let Some(state) = state {
            pulls.push((number, json!({ "url": url, "state": state })));
        }
    }
    pulls.sort_by_key(|(number, _)| std::cmp::Reverse(*number));
    if pulls.len() < 2 { Vec::new() } else { pulls.into_iter().map(|(_, pull)| pull).collect() }
}

/// The thread's web link in `t3 thread start --json` output, if it has one.
pub fn thread_link(output: &str) -> Option<String> {
    let value: Value = serde_json::from_str(output.trim()).ok()?;
    value.get("link").or_else(|| value.pointer("/thread/link")).and_then(Value::as_str).map(String::from)
}

/// The thread's web link from `t3 thread list --json`, for when `start` does not print one.
pub(super) fn find_thread_link(t3: &Path, repo: &Path, id: &str) -> Option<String> {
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

pub(super) fn first_line(text: &str) -> Option<&str> {
    text.lines().map(str::trim).find(|line| !line.is_empty())
}

/// Whether the agent's last reply ends on a question for you: its latest message since your last one, whose last line ends in a
/// question mark (Markdown emphasis, quotes and brackets after it do not count). A guess, but a good one: it only separates
/// "asked you something" from "stopped", and never moves a thread out of idle.
pub fn ends_on_question(shown: &Value) -> bool {
    let messages = shown.get("messages").and_then(Value::as_array).cloned().unwrap_or_default();
    let since = messages.iter().rposition(|message| message["role"] == "user").map_or(0, |at| at + 1);
    messages[since..].iter().rev().find(|message| message["role"] == "assistant")
        .and_then(|message| message["text"].as_str())
        .and_then(|text| text.lines().rev().map(str::trim).find(|line| !line.is_empty()))
        .is_some_and(|line| line.trim_end_matches(['*', '_', '`', '"', '\'', ')', ']', '>', ' ']).ends_with('?'))
}

/// The agent's replies with text since your last message, newest first.
fn replies(shown: &Value) -> impl Iterator<Item = &str> {
    let messages = shown.get("messages").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    let since = messages.iter().rposition(|message| message["role"] == "user").map_or(0, |at| at + 1);
    messages[since..].iter().rev().filter(|message| message["role"] == "assistant")
        .filter_map(|message| message["text"].as_str()).filter(|text| !text.trim().is_empty())
}

/// Whether a line is the heading the launch prompt asks a decision to start with (`## Decision: …`).
fn is_decision_heading(line: &str) -> bool {
    let Some(rest) = line.trim_start().strip_prefix('#') else { return false };
    let text = rest.trim_start_matches(['#', ' ', '*', '\t']).to_ascii_lowercase();
    text.strip_prefix("decision").is_some_and(|after| after.trim_start_matches([' ', '*']).starts_with(':'))
}

/// The latest reply since your last message that asks for a decision, as written.
pub fn decision_asked(shown: &Value) -> Option<&str> {
    replies(shown).find(|text| text.lines().any(is_decision_heading))
}

/// What the agent is asking you, as it wrote it (at most 8000 characters, the end kept): the reply with a decision, else, for a turn that
/// ended on a question, that last reply. None when it asks nothing.
pub fn question_asked(shown: &Value) -> Option<String> {
    let text = decision_asked(shown).or_else(|| ends_on_question(shown).then(|| replies(shown).next()).flatten())?;
    let skip = text.chars().count().saturating_sub(8000);
    Some(text.chars().skip(skip).collect())
}

/// The review packet of overnight work: the latest reply since your last message with a `## Review` heading (at most 10000
/// characters, the start kept). pm reads it into the task's card in the morning.
pub fn review_written(shown: &Value) -> Option<String> {
    let heading = |line: &str| line.trim_start().strip_prefix('#').is_some_and(|rest| rest.trim_start_matches(['#', ' ', '*', '\t']).to_ascii_lowercase().starts_with("review"));
    replies(shown).find(|text| text.lines().any(heading)).map(|text| text.chars().take(10_000).collect())
}

/// The working directory of every process on this Mac, as `lsof` prints it (`-F`: p<pid>, c<command>, n<path> lines). None when
/// `lsof` cannot be run.
pub fn process_folders() -> Option<String> {
    let ran = run_command("lsof", &["+c", "0", "-d", "cwd", "-Fpn"], None, None).ok()?;
    Some(ran.stdout)
}

/// The process ids whose working directory is the folder or inside it.
pub fn pids_in(folders: &str, worktree: &Path) -> Vec<String> {
    let root = std::fs::canonicalize(worktree).unwrap_or_else(|_| worktree.to_path_buf());
    let mut pid = "";
    let mut found: Vec<String> = Vec::new();
    for line in folders.lines() {
        if let Some(id) = line.strip_prefix('p') {
            pid = id;
        } else if let Some(path) = line.strip_prefix('n')
            && Path::new(path).starts_with(&root)
            && !pid.is_empty()
            && !found.iter().any(|known| known == pid)
        {
            found.push(pid.to_string());
        }
    }
    found
}

/// Whether a command line is something an agent waits on (a build, a test run, a dev server, a sleep) rather than the agent's
/// own program, a shell, or a helper it started for the session (an MCP server).
pub fn is_awaited(command: &str) -> bool {
    let lower = command.to_lowercase();
    if lower.contains("mcp") {
        return false;
    }
    let program = lower.split_whitespace().next().unwrap_or_default();
    let name = program.rsplit('/').next().unwrap_or_default();
    const NEVER: &[&str] = &["zsh", "bash", "sh", "fish", "dash", "login", "claude", "codex", "opencode", "gemini", "cursor-agent", "t3", "lsof", "ps", "agent-device", "pm"];
    const WAITS: &[&str] = &["npm", "pnpm", "yarn", "bun", "cargo", "rustc", "make", "xcodebuild", "gradle", "mvn", "pytest", "jest", "vitest", "playwright", "docker", "sleep", "tail", "watch", "swift", "go", "dotnet", "gh", "vite", "next", "webpack", "tsc", "esbuild"];
    const RUNTIMES: &[&str] = &["node", "python", "python3", "ruby", "deno"];
    if NEVER.contains(&name) {
        false
    } else if WAITS.contains(&name) {
        true
    } else if RUNTIMES.contains(&name) {
        let args = lower.split_whitespace().skip(1).collect::<Vec<_>>();
        ["dev", "watch", "serve", "test", "build", "start", "vitest", "jest", "playwright", "next", "vite"].iter().any(|word| args.iter().any(|arg| arg.contains(word)))
    } else {
        false
    }
}

/// Whether something the agent started is still running in its worktree: a process there that `is_awaited`. `folders` is
/// `process_folders()`, read once for all threads.
pub fn waits_on_a_process(folders: &str, worktree: &Path) -> bool {
    let pids = pids_in(folders, worktree);
    if pids.is_empty() {
        return false;
    }
    let list = pids.iter().take(60).cloned().collect::<Vec<_>>().join(",");
    let Some(ran) = run_command("ps", &["-o", "command=", "-p", &list], None, None).ok() else { return false };
    ran.stdout.lines().any(is_awaited)
}

#[cfg(test)]
mod resume_tests {
    use super::*;

    #[test]
    fn a_thread_taken_up_again_ends_when_its_run_does() {
        let shown = |status: &str, pending: i64| json!({ "thread": { "threadId": "t1", "status": status, "pendingRequestCount": pending }, "messages": [{ "role": "assistant", "text": "Done" }] });
        assert!(ended_reply(&shown("running", 0), false).is_none());
        assert!(ended_reply(&shown("waiting", 0), false).is_none());
        assert_eq!(ended_reply(&shown("completed", 0), false), Some(Reply { status: "completed".into(), reply: Some("Done".into()), error: None }));
        assert_eq!(ended_reply(&shown("running", 1), false).map(|reply| reply.status), Some("waiting".into()));
        let review = ended_reply(&shown("completed", 0), true).and_then(|reply| reply.reply).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&review).unwrap()["reply"], "Done");
    }
}

#[cfg(test)]
mod review_tests {
    use super::*;

    #[test]
    fn the_review_is_the_latest_reply_since_your_message_that_has_one() {
        let shown = |messages: Value| json!({ "messages": messages });
        let written = |text: &str| review_written(&shown(json!([{ "role": "assistant", "text": text }])));
        assert_eq!(written("Done.\n\n## Review\nScreens changed: no"), Some("Done.\n\n## Review\nScreens changed: no".into()));
        assert_eq!(written("I reviewed it."), None);
        let earlier = json!([{ "role": "assistant", "text": "## Review\nold" }, { "role": "user", "text": "Again" }, { "role": "assistant", "text": "On it" }]);
        assert_eq!(review_written(&shown(earlier)), None);
    }
}
