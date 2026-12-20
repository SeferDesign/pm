//! `pm agent`: the web app runs in Docker and cannot start anything on your Mac, so it queues launches and this loop,
//! running on the Mac, claims each one, runs it, and reports back. `pm agent install` keeps it running with launchd.

use std::cell::{Cell, RefCell};
use std::sync::Mutex;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use base64::Engine;
use serde_json::{Value, json};

use crate::api::Api;
use crate::launch::{self, Action};
use crate::pm_notes;
use crate::out::Out;

pub const LABEL: &str = "com.seferdesign.pm-agent";

pub fn hostname() -> String {
    Command::new("hostname").arg("-s").output().ok()
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "mac".into())
}

/// How long the agent waits between each of its chores: the first while nothing is open, the second while an app is open on
/// someone's screen (the API says so in each claim), so what the Mac holds (notes, threads) reaches the apps sooner.
fn every(viewing: bool, idle: u64, open: u64) -> Duration {
    Duration::from_secs(if viewing { open } else { idle })
}

/// The longest the API is asked to hold a claim (it holds no longer than this either).
const MAX_HOLD: u64 = 25;

/// How long a claim can be held: until the soonest of the agent's chores is due (each is `(idle, open, since it last ran)`), and
/// never more than `MAX_HOLD`. 0 when one is due now.
fn hold_for(viewing: bool, chores: &[(u64, u64, Duration)]) -> u64 {
    chores.iter()
        .map(|(idle, open, since)| every(viewing, *idle, *open).saturating_sub(*since).as_secs_f64().ceil() as u64)
        .min().unwrap_or(MAX_HOLD).min(MAX_HOLD)
}

/// What a claim learned about the API, besides the launch.
#[derive(Default)]
pub struct Poll {
    /// Whether an app is open on someone's screen.
    pub viewing: Cell<bool>,
    /// Whether the API held the claim (a long poll). An older API answers at once, and the agent then pauses itself.
    pub held: Cell<bool>,
    /// What pm's notes are at, as the API last said (it differs after any note is made, saved, moved or deleted). None from an older API.
    pub notes: RefCell<Option<String>>,
}

/// Whether to look at the notes now: when the chore is due, or sooner when the claim says pm's notes changed since the last sync (not
/// again within two seconds, and not while the last attempt failed: that waits for its turn).
fn notes_turn(due: bool, since_last: Duration, failed: bool, seen: Option<&str>, synced: Option<&str>) -> bool {
    due || (!failed && since_last >= Duration::from_secs(2) && seen.is_some() && seen != synced)
}

/// Whether the notes need reading from pm: its notes changed since the last sync (or it cannot say), or the files here did.
fn notes_need_sync(seen: Option<&str>, synced: Option<&str>, files_in_step: bool) -> bool {
    seen.is_none() || seen != synced || !files_in_step
}

/// Claims and runs at most one launch. Returns whether there was one. `poll` is set to what the API says. While nothing is queued
/// the API holds the claim for up to `wait` seconds and answers the moment a launch is queued (or an app is opened or closed).
pub fn step(api: &Api, host: &str, editor: Option<&str>, out: &Out, poll: &Poll, wait: u64) -> Result<bool> {
    let claim = api.post("/launches/claim", &json!({ "host": host, "wait": wait, "viewing": poll.viewing.get() }))?;
    poll.viewing.set(claim.get("viewing").and_then(Value::as_bool).unwrap_or(false));
    poll.held.set(claim.get("long_poll").and_then(Value::as_bool).unwrap_or(false));
    poll.notes.replace(claim.get("notes").and_then(Value::as_str).map(String::from));
    let Some(queued) = claim.get("launch").filter(|launch| !launch.is_null()) else { return Ok(false) };
    let id = queued.get("id").and_then(Value::as_i64).context("the claimed launch has no id")?;
    let name = queued.get("action").and_then(Value::as_str).unwrap_or("");
    let title = queued.get("title").and_then(Value::as_str).unwrap_or("");
    let task = claim.get("task").filter(|task| !task.is_null());
    let project = claim.get("project").filter(|project| !project.is_null());
    let result = if name == "pick" {
        // A Finder dialog for the web app's project form; the chosen path goes back as the result.
        let options = queued.get("options").cloned().unwrap_or(Value::Null);
        let extensions: Vec<String> = options["extensions"].as_array()
            .map(|list| list.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default();
        launch::pick(options["kind"].as_str().unwrap_or("folder"), title, options["start"].as_str(), &extensions)
            .map(|path| launch::Outcome { message: format!("Chose {path}"), url: Some(path), branch: None })
    } else if name == "ai" {
        // A question for AI (tasks from a note, a call's summary, who the speakers are): the answer goes back with the finish, for
        // the page waiting on it.
        let request = claim.get("ai").filter(|request| !request.is_null()).context("the AI request was missing")?;
        match launch::run_claude(request) {
            Ok(answer) => {
                let message = ai_message(&answer);
                api.post(&format!("/launches/{id}/finish"), &json!({ "ok": true, "message": message, "output": answer }))?;
                out.say(format!("[ai] {title}: {message}"));
            }
            Err(error) => {
                api.post(&format!("/launches/{id}/finish"), &json!({ "ok": false, "message": format!("{error:#}") }))?;
                out.say(format!("[ai] {title}: {error:#}"));
            }
        }
        return Ok(true);
    } else if name == "message" {
        // A message you wrote in pm for a thread that is open: T3 Code is handed it as typed.
        let options = queued.get("options").unwrap_or(&Value::Null);
        match (options["thread_id"].as_str(), options["text"].as_str()) {
            // "Wait for the reply": the launch stays open, and finishes with what the agent said when its turn ends (see `finish_replies`).
            (Some(thread), Some(message)) if options["wait"].as_bool() == Some(true) => match launch::send_message_waiting(thread, message) {
                Ok(waiting) => {
                    out.say(format!("[message] {title}: sent, waiting for the reply"));
                    let link = options["link"].as_str().map(String::from);
                    AWAITED.lock().unwrap_or_else(|error| error.into_inner()).push(Awaited { id, title: title.to_string(), link, since: Instant::now(), waiting, update: None, sent: 0 });
                    return Ok(true);
                }
                Err(error) => Err(error),
            },
            (Some(thread), Some(message)) => launch::send_message(thread, message, options["link"].as_str()),
            _ => Err(anyhow::anyhow!("the message has no thread or no text")),
        }
    } else if name == "read-thread" {
        // The last thing the agent said in a thread, asked for on a task's page: read from T3 now, sent back with the finish, kept nowhere.
        let options = queued.get("options").unwrap_or(&Value::Null);
        let report = read_thread_report(options["thread_id"].as_str(), options["link"].as_str());
        out.say(format!("[read-thread] {title}: {}", report["message"].as_str().unwrap_or("")));
        api.post(&format!("/launches/{id}/finish"), &report)?;
        return Ok(true);
    } else if name == "research" {
        // The AI looks into a task that is not code, in the background: it finishes with its answer (see `finish_replies`), and pm posts it
        // as a comment on the task.
        let prompt = queued["options"]["prompt"].as_str().context("the research has no prompt")?;
        // Claude is the one research app so far; a launch from an API that does not say means it.
        let started = match queued["options"]["app"].as_str().unwrap_or("claude") {
            "claude" => launch::start_research(prompt),
            other => Err(crate::out::coded("invalid_input", format!("unknown research app {other}: this pm only knows Claude"))),
        };
        match started {
            Ok(waiting) => {
                out.say(format!("[research] {title}: started"));
                AWAITED.lock().unwrap_or_else(|error| error.into_inner()).push(Awaited { id, title: title.to_string(), link: None, since: Instant::now(), waiting, update: None, sent: 0 });
                return Ok(true);
            }
            Err(error) => Err(error),
        }
    } else if name == "design" {
        // The same in the design tools connected in Settings: the AI works in their MCP servers and answers with what it made.
        let options = queued.get("options").unwrap_or(&Value::Null);
        let prompt = options["prompt"].as_str().context("the design work has no prompt")?;
        let servers: Vec<String> = options["tools"].as_array().map(|tools| tools.iter().filter_map(|tool| tool["server"].as_str().map(String::from)).collect()).unwrap_or_default();
        match launch::start_design(prompt, &servers) {
            Ok(waiting) => {
                out.say(format!("[design] {title}: started"));
                AWAITED.lock().unwrap_or_else(|error| error.into_inner()).push(Awaited { id, title: title.to_string(), link: None, since: Instant::now(), waiting, update: None, sent: 0 });
                return Ok(true);
            }
            Err(error) => Err(error),
        }
    } else if name == "update" {
        // "Update available" in an app: pm's own repository on this Mac is brought up to date and installed (`make install-mac` or
        // `make install-iphone`), which takes minutes, so it runs on and finishes later (see `finish_replies`). A repository on another
        // branch finishes at once, asking the person whether it may be switched to main.
        let options = queued.get("options").unwrap_or(&Value::Null);
        let target = options["target"].as_str().unwrap_or("mac").to_string();
        let repo = options["repo"].as_str().context("the update has no repository folder")?;
        match launch::update::start(repo, &target, options["switch"].as_bool() == Some(true)) {
            Ok(launch::update::Update::Running(waiting)) => {
                out.say(format!("[update] {title}: started"));
                AWAITED.lock().unwrap_or_else(|error| error.into_inner()).push(Awaited { id, title: title.to_string(), link: None, since: Instant::now(), waiting, update: Some(target), sent: 0 });
                return Ok(true);
            }
            Ok(launch::update::Update::NeedsSwitch(branch)) => {
                let report = json!({ "ok": true, "message": format!("The repository is on {branch}, not main"), "output": { "state": "needs_switch", "branch": branch } });
                out.say(format!("[update] {title}: on {branch}, asking"));
                api.post(&format!("/launches/{id}/finish"), &report)?;
                return Ok(true);
            }
            Err(error) => Err(error),
        }
    } else if name == "notes-sync" {
        // "Sync now" from the web app or an Apple app: the same sync the agent does when the notes change, and its result goes back.
        pm_notes::sync_folder(api, &pm_notes::today(), true)
            .map(|report| launch::Outcome { message: report.summary(), url: None, branch: None })
    } else if name == "plan" {
        // Claude plans the day or week: it is given the facts and answers in a fixed shape, and pm checks the answer.
        run_plan(api, claim.get("plan"))
    } else {
        match Action::parse(name) {
            Some(action) => launch::run(action, project, task, editor, &launch::Extras::from_options(queued.get("options").unwrap_or(&Value::Null))),
            None => Err(anyhow::anyhow!("unknown action {name}")),
        }
    };
    let report = match &result {
        Ok(outcome) => json!({ "ok": true, "message": outcome.message, "url": outcome.url, "branch": outcome.branch }),
        Err(error) => json!({ "ok": false, "message": format!("{error:#}") }),
    };
    out.say(format!("[{name}] {title}: {}", report["message"].as_str().unwrap_or("")));
    api.post(&format!("/launches/{id}/finish"), &report)?;
    Ok(true)
}

/// A message sent with "wait for the reply" whose launch is still open: it finishes when the thread's run does.
struct Awaited {
    id: i64,
    title: String,
    link: Option<String>,
    since: Instant,
    waiting: launch::Waiting,
    /// Set for an update (where it installs: `mac` or `iphone`) rather than a message or a research.
    update: Option<String>,
    /// How many of the run's lines of progress (`waiting.steps`) pm has been told.
    sent: usize,
}

static AWAITED: Mutex<Vec<Awaited>> = Mutex::new(Vec::new());

/// How long a reply is waited for before giving up (an agent's turn can run for a long while, but not forever).
const REPLY_LIMIT: Duration = Duration::from_secs(2 * 60 * 60);
/// The most of a reply pm keeps (the API keeps the same).
const REPLY_CHARS: usize = 50_000;

/// What goes back for a launch whose message was waited on: how the run ended, and what the agent said (or why it failed).
fn reply_report(result: Result<launch::Reply>, link: Option<&str>) -> Value {
    match result {
        Ok(reply) => {
            let ok = matches!(reply.status.as_str(), "completed" | "waiting" | "answered");
            let message = match reply.status.as_str() {
                "completed" => "The agent replied".to_string(),
                "waiting" => "The agent is waiting for your answer".to_string(),
                "answered" => "Answered the agent's question".to_string(),
                status => reply.error.clone().unwrap_or_else(|| format!("The agent's run ended: {status}")),
            };
            let text = reply.reply.as_deref().map(|text| text.chars().take(REPLY_CHARS).collect::<String>());
            json!({ "ok": ok, "message": message, "url": link, "output": { "status": reply.status, "reply": text, "error": reply.error } })
        }
        Err(error) => json!({ "ok": false, "message": format!("{error:#}"), "url": link }),
    }
}

/// What goes back for a read of a thread's last message: what the agent said (`reply`, none when it has said nothing yet), or why T3 could not be asked.
fn read_thread_report(thread: Option<&str>, link: Option<&str>) -> Value {
    let Some(thread) = thread else { return json!({ "ok": false, "message": "the read has no thread" }) };
    let Some(shown) = launch::thread_messages(thread) else {
        return json!({ "ok": false, "message": "could not read the thread: is T3's command on PATH and the thread still there?", "url": link });
    };
    let reply = launch::last_agent_message(&shown).map(|text| text.chars().take(REPLY_CHARS).collect::<String>());
    let message = if reply.is_some() { "Read the agent's last message" } else { "The agent has not said anything yet" };
    json!({ "ok": true, "message": message, "url": link, "output": { "status": "read", "reply": reply, "error": null } })
}

/// What goes back for an update that ran to its end: that it installed, or the last of what it said when it did not.
fn update_report(result: Result<launch::Reply>, target: &str) -> Value {
    match result {
        Ok(reply) if reply.status == "completed" => {
            let device = if target == "iphone" { "your iPhone" } else { "this Mac" };
            json!({ "ok": true, "message": format!("Updated pm and installed it on {device}"), "output": { "state": "installed" } })
        }
        Ok(reply) => json!({ "ok": false, "message": reply.error.unwrap_or_else(|| format!("The update ended: {}", reply.status)) }),
        Err(error) => json!({ "ok": false, "message": format!("{error:#}") }),
    }
}

/// Tells pm what the AI's research and design work has done since it last did (each tool it called), so the task's page shows the progress
/// while it runs. A failed post is tried again on the next turn.
fn send_progress(api: &Api, item: &mut Awaited) {
    let Some(steps) = &item.waiting.steps else { return };
    let fresh: Vec<String> = steps.lock().unwrap_or_else(|error| error.into_inner()).iter().skip(item.sent).cloned().collect();
    if fresh.is_empty() {
        return;
    }
    // An API that does not know progress (older) answers with an error: the run goes on, only unshown.
    if api.post(&format!("/launches/{}/progress", item.id), &json!({ "steps": fresh })).is_ok() {
        item.sent += fresh.len();
    }
}

/// Finishes the messages whose replies have come (or been waited for too long), and returns how many are still waiting. The agent does
/// this on each turn of its loop, so a long reply never holds up the launches queued behind it.
fn finish_replies(api: &Api, out: &Out) -> usize {
    use std::sync::mpsc::TryRecvError;
    let mut ended = Vec::new();
    let left = {
        let mut list = AWAITED.lock().unwrap_or_else(|error| error.into_inner());
        let mut still = Vec::new();
        for mut item in list.drain(..) {
            send_progress(api, &mut item);
            match item.waiting.reply.try_recv() {
                Ok(result) => ended.push((item, result)),
                Err(TryRecvError::Empty) if item.since.elapsed() < REPLY_LIMIT => still.push(item),
                Err(TryRecvError::Empty) => {
                    let _ = Command::new("kill").arg(item.waiting.pid.to_string()).output();
                    ended.push((item, Err(anyhow::anyhow!("stopped waiting for the reply after two hours"))));
                }
                Err(TryRecvError::Disconnected) => ended.push((item, Err(anyhow::anyhow!("lost track of the reply")))),
            }
        }
        *list = still;
        list.len()
    };
    for (mut item, result) in ended {
        // The last of its progress, which came after the turn's look, goes before the end.
        send_progress(api, &mut item);
        let (label, report) = match &item.update {
            Some(target) => ("update", update_report(result, target)),
            None => ("message", reply_report(result, item.link.as_deref())),
        };
        out.say(format!("[{label}] {}: {}", item.title, report["message"].as_str().unwrap_or("")));
        if let Err(error) = api.post(&format!("/launches/{}/finish", item.id), &report) {
            eprintln!("pm agent: could not report a reply: {error:#}");
        }
        // An update has also installed a new `pm`: restart into it (launchd starts the agent again), now that the result is told.
        if item.update.is_some() && report["ok"] == true {
            restart_if_installed();
        }
    }
    left
}

/// How an AI answer is reported: the number of tasks for tasks from a note, otherwise just that it answered.
fn ai_message(answer: &Value) -> String {
    match answer["tasks"].as_array().map(Vec::len) {
        Some(count) => format!("AI proposed {count} task{}", if count == 1 { "" } else { "s" }),
        None => "AI answered".to_string(),
    }
}

/// Asks Claude for a plan and hands the answer (or why there is none) to the API, which checks it against your calendar.
fn run_plan(api: &Api, plan: Option<&Value>) -> Result<launch::Outcome> {
    let plan = plan.context("the plan request was missing")?;
    let id = plan.get("id").and_then(Value::as_i64).context("the plan has no id")?;
    match launch::run_claude(plan) {
        Ok(answer) => {
            api.post(&format!("/plans/{id}/proposal"), &json!({ "output": answer }))?;
            Ok(launch::Outcome { message: "AI proposed a plan".into(), url: None, branch: None })
        }
        Err(error) => {
            // Tell the web app too, so it shows the rule-based plan with the reason instead of waiting.
            let _ = api.post(&format!("/plans/{id}/proposal"), &json!({ "error": format!("{error:#}") }));
            Err(error)
        }
    }
}

/// Pictures already sent to pm, by file (path, size and time it was changed), so a screenshot is sent once however often the
/// thread is looked at. Forgotten when the agent restarts, which at worst sends a screenshot again.
static SENT: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());

/// The pictures an agent sent in its thread's last reply, kept by pm (`POST /images`): [{ url, alt }]. A file that is gone, too big
/// (5 MB is what pm keeps) or refused is left out.
fn thread_pictures(api: &Api, shown: &Value) -> Vec<Value> {
    let mut kept = Vec::new();
    for (alt, path) in launch::message_pictures(shown) {
        let Ok(meta) = std::fs::metadata(&path) else { continue };
        if !meta.is_file() || meta.len() == 0 || meta.len() > 5 * 1024 * 1024 {
            continue;
        }
        let modified = meta.modified().ok().and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |since| since.as_secs());
        let key = format!("{path}|{}|{modified}", meta.len());
        let known = SENT.lock().ok().and_then(|sent| sent.iter().find(|(known, _)| *known == key).map(|(_, url)| url.clone()));
        let url = match known {
            Some(url) => url,
            None => {
                let Ok(bytes) = std::fs::read(&path) else { continue };
                let data = base64::engine::general_purpose::STANDARD.encode(bytes);
                let Some(url) = api.post("/images", &json!({ "data": data })).ok().and_then(|made| made["url"].as_str().map(String::from)) else { continue };
                if let Ok(mut sent) = SENT.lock() {
                    sent.push((key, url.clone()));
                }
                url
            }
        };
        kept.push(json!({ "url": url, "alt": alt }));
    }
    kept
}

/// What pm keeps of one thread: `launch::thread_report`, with what is only found by looking further (a pull request GitHub knows, a
/// command it waits on, the screenshots and the question it ended on).
fn thread_state(api: &Api, task: i64, thread: &str, link: &str, shown: &Value, folders: &mut Option<String>) -> Value {
    let mut report = launch::thread_report(task, thread, link, shown);
    // T3 may only count the pull request: ask GitHub for it, so a merge is seen.
    if report["pr_state"].is_null()
        && let Some((url, state)) = launch::github_pull_request(shown)
    {
        report["pr_url"] = json!(url);
        report["pr_state"] = json!(state);
    }
    // Follow-up questions in a thread that already made a pull request make more of them: all of the thread's, newest first.
    if let (Some(url), Some(state)) = (report["pr_url"].as_str(), report["pr_state"].as_str()) {
        let pulls = launch::thread_pulls(thread, shown, Some((url, state)));
        if !pulls.is_empty() {
            report["pulls"] = json!(pulls);
        }
    }
    // T3 calls a thread idle as soon as its turn ends. A command the agent started that is still running (a build, a test
    // run, a dev server) is what it waits on then, not you: it counts as working, with that as the reason.
    if report["status"] == "idle"
        && let Some(worktree) = shown["thread"]["worktreePath"].as_str()
        && launch::waits_on_a_process(folders.get_or_insert_with(|| launch::process_folders().unwrap_or_default()), std::path::Path::new(worktree))
    {
        report["status"] = json!("working");
        report["reason"] = json!("process");
    }
    // What an agent sent is read once it has stopped (a turn that ended, or a question for you), not while it works.
    // The same messages say whether it ended on a question.
    if report["status"] != "working"
        && let Some(messages) = launch::thread_messages(thread)
    {
        let images = thread_pictures(api, &messages);
        if !images.is_empty() {
            report["images"] = json!(images);
        }
        if report["status"] == "idle" && launch::ends_on_question(&messages) {
            report["reason"] = json!("question");
        }
    }
    // What the thread left in its own worktree: files not committed, commits not pushed. A working thread is mid-change, so it is not
    // looked at (pm clears its warning). A thread in the project's own folder has no worktree: that folder is yours, so it says nothing.
    if report["status"] != "working"
        && let Some(worktree) = shown["thread"]["worktreePath"].as_str()
    {
        let state = |value: &Value| value.as_str().map(str::to_lowercase);
        let ended = |state: Option<String>| matches!(state.as_deref(), Some("merged" | "closed"));
        let open = state(&report["pr_state"]).as_deref() == Some("open") || report["pulls"].as_array().is_some_and(|pulls| pulls.iter().any(|pull| state(&pull["state"]).as_deref() == Some("open")));
        if let Some(left) = launch::work_left(Path::new(worktree), ended(state(&report["pr_state"])) && !open) {
            report["work"] = json!({ "dirty": left.dirty, "unpushed": left.unpushed });
        }
    }
    report
}

/// What each thread's worktree held when it was last reported, so a finished thread is reported again only when that changed (and once after
/// the agent starts, which settles what pm kept from before).
static LAST_WORK: Mutex<Vec<((i64, String), Value)>> = Mutex::new(Vec::new());

/// Whether a report's `work` differs from the last one sent for the thread (a report without any does not). Remembers it.
fn work_changed(task: i64, thread: &str, report: &Value) -> bool {
    let work = &report["work"];
    if work.is_null() {
        return false;
    }
    let Ok(mut last) = LAST_WORK.lock() else { return true };
    let key = (task, thread.to_string());
    match last.iter_mut().find(|(known, _)| *known == key) {
        Some((_, was)) if was == work => false,
        Some((_, was)) => {
            *was = work.clone();
            true
        }
        None => {
            last.push((key, work.clone()));
            true
        }
    }
}

/// How often a finished thread is looked at again (SDC-237: it may have been used for a follow-up since).
const SETTLED_EVERY: Duration = Duration::from_secs(120);

/// How many finished threads one pass looks at (each is a `t3` call of about a quarter of a second). The agent's one loop also holds the
/// claim that tells pm it is online, so a pass over hundreds of them at once kept it silent for over a minute (pm agent offline). Those
/// not reached stay due, and the next pass takes them.
const SETTLED_PER_PASS: usize = 20;

/// Whether a finished thread is due a look: the first time since the agent started, then every `SETTLED_EVERY`.
fn settled_is_due(task: i64, thread: &str) -> bool {
    static LOOKED: Mutex<Vec<((i64, String), Instant)>> = Mutex::new(Vec::new());
    let Ok(mut looked) = LOOKED.lock() else { return true };
    let key = (task, thread.to_string());
    match looked.iter_mut().find(|(known, _)| *known == key) {
        Some((_, at)) if at.elapsed() < SETTLED_EVERY => false,
        Some((_, at)) => {
            *at = Instant::now();
            true
        }
        None => {
            looked.push((key, Instant::now()));
            true
        }
    }
}

/// Checks the T3 threads pm started for tasks and reports what it sees (working, waiting for you, a pull request), so
/// the web app can show it. Quietly does nothing when T3 can't be asked. A thread T3 spawns off one of them (a fork, or one an agent
/// starts from it) belongs to the same task: it is reported with the thread it came from, and watched from then on, so its state and its
/// pull request show on the task.
pub fn watch_threads(api: &Api) -> Result<()> {
    let watch = api.get("/threads/watch")?;
    let watched: Vec<(i64, String)> = watch.as_array().map(|items| items.iter().filter_map(|item| Some((item["task_id"].as_i64()?, item["thread_id"].as_str()?.to_string()))).collect()).unwrap_or_default();
    let mut reports = Vec::new();
    // What every process on this Mac has as its working folder, read once, and only if a thread is idle.
    let mut folders: Option<String> = None;
    // Each project's threads, listed once, for the ones spawned off a thread that was found.
    let mut listings: Vec<(String, Option<Value>)> = Vec::new();
    let mut settled_looked = 0;
    for item in watch.as_array().cloned().unwrap_or_default() {
        let (Some(task), Some(thread), Some(link)) = (item["task_id"].as_i64(), item["thread_id"].as_str(), item["link"].as_str()) else { continue };
        // A thread that is done is only looked at now and then, to see whether it was used again.
        let done = item["settled"].as_bool() == Some(true);
        if done {
            if settled_looked >= SETTLED_PER_PASS || !settled_is_due(task, thread) {
                continue;
            }
            settled_looked += 1;
        }
        match launch::thread_snapshot(thread) {
            launch::Snapshot::Found(shown) => {
                let report = thread_state(api, task, thread, link, &shown, &mut folders);
                // Still done, and nothing new to say: no report (it would only touch the time pm last looked).
                let changed = work_changed(task, thread, &report);
                if done && report["status"] == "settled" && !changed {
                    continue;
                }
                reports.push(report);
                let Some(project) = shown["thread"]["projectId"].as_str() else { continue };
                if !listings.iter().any(|(known, _)| known == project) {
                    listings.push((project.to_string(), launch::project_threads(project)));
                }
                let Some(listing) = listings.iter().find(|(known, _)| known == project).and_then(|(_, listing)| listing.as_ref()) else { continue };
                for (child, parent, child_link) in launch::spawned_threads(listing, thread) {
                    if watched.contains(&(task, child.clone())) || reports.iter().any(|report| report["task_id"] == task && report["thread_id"] == child.as_str()) {
                        continue;
                    }
                    if let launch::Snapshot::Found(shown) = launch::thread_snapshot(&child) {
                        let mut report = thread_state(api, task, &child, &child_link, &shown, &mut folders);
                        report["parent_thread_id"] = json!(parent);
                        reports.push(report);
                    }
                }
            }
            launch::Snapshot::Missing => reports.push(json!({ "task_id": task, "thread_id": thread, "link": link, "status": "settled" })),
            launch::Snapshot::Unavailable => {}
        }
    }
    if !reports.is_empty() {
        api.post("/threads/report", &json!({ "threads": reports }))?;
    }
    Ok(())
}

/// How long a thread can have been left alone and still be looked at for a task: a month, as for the threads pm started.
const ADOPT_WITHIN: i64 = 30 * 86_400;

/// How many threads one pass reads the branch of (each is a `t3` call of about a quarter of a second). The rest wait for the next pass.
const ADOPT_PER_PASS: usize = 12;

/// The branch each thread had when it was last read, by thread and the time T3 last touched it: a thread that has not changed is not read again.
static BRANCHES: Mutex<Vec<(String, String, Option<String>)>> = Mutex::new(Vec::new());

/// Finds work that was started outside pm: the open T3 threads in the folders of pm's projects that no task follows, with the branch each is
/// on. pm matches the branch to a task by the name pm gives branches (`CU-<id>_`, `eng-123-`, `pm-<id>-`), connects the thread to it, and
/// `watch_threads` follows it from then on. A thread on the default branch, or on a branch that names no task, is left alone.
pub fn adopt_threads(api: &Api) -> Result<()> {
    let scan = api.get("/threads/adopt")?;
    let strings = |key: &str| -> Vec<String> { scan[key].as_array().map(|items| items.iter().filter_map(|item| item.as_str().map(String::from)).collect()).unwrap_or_default() };
    let (folders, followed) = (strings("folders"), strings("followed"));
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |since| since.as_secs() as i64);
    let mut found: Vec<Value> = Vec::new();
    let mut read = 0;
    for folder in folders.iter().filter(|folder| Path::new(folder).is_dir()) {
        let Some(listing) = launch::project_threads(folder) else { continue };
        for stray in launch::stray_threads(&listing, &followed, now - ADOPT_WITHIN) {
            // Folders of the same T3 project list the same threads.
            if found.iter().any(|item| item["thread_id"] == stray.id.as_str()) {
                continue;
            }
            let known = BRANCHES.lock().ok().and_then(|known| known.iter().find(|(id, updated, _)| *id == stray.id && *updated == stray.updated).map(|(_, _, branch)| branch.clone()));
            let branch = match known {
                Some(branch) => branch,
                None => {
                    if read >= ADOPT_PER_PASS {
                        continue;
                    }
                    read += 1;
                    let launch::Snapshot::Found(shown) = launch::thread_snapshot(&stray.id) else { continue };
                    let branch = launch::own_branch(&shown);
                    if let Ok(mut known) = BRANCHES.lock() {
                        known.retain(|(id, _, _)| *id != stray.id);
                        known.push((stray.id.clone(), stray.updated.clone(), branch.clone()));
                    }
                    branch
                }
            };
            if let Some(branch) = branch {
                found.push(json!({ "thread_id": stray.id, "link": stray.link, "title": stray.title, "branch": branch, "folder": folder }));
            }
        }
    }
    if !found.is_empty() {
        api.post("/threads/adopt", &json!({ "threads": found }))?;
    }
    Ok(())
}

/// Asks the API for launches, forever (or once with `once`): the request is held until one is queued, up to 25 seconds or until the
/// agent's next chore is due (an API that does not hold it is asked every two seconds). A dropped connection is retried, not fatal.
/// While an app is open the notes are kept in step every 5 seconds (not 30) and threads are checked every 10 (not 30). The cloud keeps the sources themselves fresh (and more often while an app is open).
pub fn run(api: &Api, editor: Option<&str>, once: bool, out: &Out) -> Result<()> {
    let host = hostname();
    if once {
        let ran = step(api, &host, editor, out, &Poll::default(), 0)?;
        // A message that waits for its reply is not done until the agent has replied.
        while finish_replies(api, out) > 0 {
            std::thread::sleep(Duration::from_secs(1));
        }
        out.done(if ran { "" } else { "Nothing queued." }, json!({ "ran": ran }));
        return Ok(());
    }
    out.say(format!("pm agent on {host}, watching {} for launches. Ctrl-C stops it.", api.site()));
    let mut last_error = String::new();
    let mut last_threads = Instant::now() - Duration::from_secs(60);
    // Threads started outside pm are looked for every two minutes (every half minute while an app is open).
    let mut last_adopt = Instant::now() - Duration::from_secs(3600);
    let mut adopt_error = String::new();
    let mut last_own_notes = Instant::now() - Duration::from_secs(3600);
    let mut own_notes_error = String::new();
    let mut own_notes_skipped = String::new();
    // What pm's notes were at when they were last read, and whether the last try failed (so it waits for its turn rather than retrying at once).
    let mut synced_notes: Option<String> = None;
    let mut own_notes_failed = false;
    let poll = Poll::default();
    let viewing = &poll.viewing;
    // What agents used is read from this Mac's logs every ten minutes (every two while an app is open) and sent to pm.
    let mut last_usage = Instant::now() - Duration::from_secs(3600);
    let mut usage_cache = crate::usage::Cache::default();
    let mut usage_error = String::new();
    // The skills on this Mac (for the `/` suggestions in a message box) are read every ten minutes (every minute while an app is open),
    // and sent to pm only when they changed.
    let mut last_skills = Instant::now() - Duration::from_secs(3600);
    let mut sent_skills: Option<Value> = None;
    let mut skills_error = String::new();
    loop {
        let replies = finish_replies(api, out);
        if last_skills.elapsed() >= every(viewing.get(), 600, 60) {
            last_skills = Instant::now();
            match crate::skills::sync(api, &mut sent_skills) {
                Ok(_) => skills_error.clear(),
                Err(error) => {
                    let message = format!("{error:#}");
                    if message != skills_error {
                        eprintln!("pm agent: could not send skills: {message}");
                        skills_error = message;
                    }
                }
            }
        }
        if last_usage.elapsed() >= every(viewing.get(), 600, 120) {
            last_usage = Instant::now();
            match crate::usage::sync(api, &mut usage_cache) {
                Ok(_) => usage_error.clear(),
                Err(error) => {
                    // An older pm that does not know /usage says so once, not every ten minutes.
                    let message = format!("{error:#}");
                    if message != usage_error {
                        eprintln!("pm agent: could not send usage: {message}");
                        usage_error = message;
                    }
                }
            }
        }
        // Notes written in pm and `~/.pm/notes/` are kept in step, both ways. pm's side is not read unless the claim says its notes changed
        // (an older pm does not say, and is read every time); the files here are looked at on each turn, which costs no request.
        let seen = poll.notes.borrow().clone();
        if notes_turn(last_own_notes.elapsed() >= every(viewing.get(), 30, 5), last_own_notes.elapsed(), own_notes_failed, seen.as_deref(), synced_notes.as_deref()) {
            last_own_notes = Instant::now();
            if !notes_need_sync(seen.as_deref(), synced_notes.as_deref(), pm_notes::files_in_step(api)) {
                pm_notes::tell_in_step(api);
            } else {
                match pm_notes::sync_folder(api, &pm_notes::today(), false) {
                    Ok(report) => {
                        own_notes_error.clear();
                        own_notes_failed = false;
                        synced_notes = seen;
                        if report.changed() {
                            out.say(report.summary());
                        }
                        // Files left out come back every sync: say so once, and again only when they change.
                        let skipped = report.skipped.iter().map(|item| format!("{} ({})", item.path, item.reason)).collect::<Vec<_>>().join("; ");
                        if skipped != own_notes_skipped {
                            if !skipped.is_empty() {
                                eprintln!("pm agent: notes not synced: {skipped}");
                            }
                            own_notes_skipped = skipped;
                        }
                    }
                    Err(error) => {
                        own_notes_failed = true;
                        let message = format!("{error:#}");
                        if message != own_notes_error {
                            eprintln!("pm agent: could not sync pm notes: {message}");
                            own_notes_error = message;
                        }
                    }
                }
            }
        }
        if last_threads.elapsed() >= every(viewing.get(), 30, 10) {
            last_threads = Instant::now();
            if let Err(error) = watch_threads(api) {
                eprintln!("pm agent: could not check threads: {error:#}");
            }
        }
        if last_adopt.elapsed() >= every(viewing.get(), 120, 30) {
            last_adopt = Instant::now();
            match adopt_threads(api) {
                Ok(()) => adopt_error.clear(),
                Err(error) => {
                    // An older pm that does not know /threads/adopt says so once, not every two minutes.
                    let message = format!("{error:#}");
                    if message != adopt_error {
                        eprintln!("pm agent: could not look for work started outside pm: {message}");
                        adopt_error = message;
                    }
                }
            }
        }
        let wait = hold_for(viewing.get(), &[(600, 120, last_usage.elapsed()), (600, 60, last_skills.elapsed()), (30, 5, last_own_notes.elapsed()), (30, 10, last_threads.elapsed()), (120, 30, last_adopt.elapsed())]);
        // Replies being waited for are looked at every couple of seconds, so a claim is not held longer than that meanwhile.
        let wait = if replies > 0 { wait.min(2) } else { wait };
        match step(api, &host, editor, out, &poll, wait) {
            Ok(true) => continue,
            Ok(false) => last_error.clear(),
            Err(error) => {
                let message = format!("{error:#}");
                if message != last_error {
                    eprintln!("pm agent: {message}");
                    last_error = message;
                }
                std::thread::sleep(Duration::from_secs(3));
            }
        }
        // An API that held the claim has already waited; one that did not is asked again in two seconds.
        if !poll.held.get() {
            std::thread::sleep(Duration::from_secs(2));
        }
    }
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// The launchd job: runs `pm agent` at login and restarts it if it stops, with your current PATH so it finds t3, rex,
/// git and the editor.
pub fn plist(program: &Path, path_env: &str, home: &str, log: &Path) -> String {
    format!(r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>{LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>{}</string><string>agent</string></array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>{}</string>
    <key>HOME</key><string>{}</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>{}</string>
  <key>StandardErrorPath</key><string>{}</string>
</dict>
</plist>
"#, escape(&program.to_string_lossy()), escape(path_env), escape(home), escape(&log.to_string_lossy()), escape(&log.to_string_lossy()))
}

fn plist_path() -> Result<PathBuf> {
    let home = std::env::var_os("HOME").context("HOME is not set")?;
    Ok(PathBuf::from(home).join("Library/LaunchAgents").join(format!("{LABEL}.plist")))
}

fn domain() -> String {
    let uid = Command::new("id").arg("-u").output().ok().map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string()).unwrap_or_default();
    format!("gui/{uid}")
}

pub fn install(out: &Out) -> Result<()> {
    let program = std::env::current_exe().context("could not find the pm program")?;
    let home = std::env::var("HOME").context("HOME is not set")?;
    let log = crate::config::ensure_home()?.join("agent.log");
    let path = plist_path()?;
    std::fs::create_dir_all(path.parent().unwrap())?;
    std::fs::write(&path, plist(&program, &std::env::var("PATH").unwrap_or_default(), &home, &log))?;
    let domain = domain();
    Command::new("launchctl").args(["bootout", &format!("{domain}/{LABEL}")]).output().ok();
    // launchd unloads the old job in the background, and loading the new one straight away can fail with an I/O error.
    let mut loaded = Command::new("launchctl").args(["bootstrap", &domain, &path.to_string_lossy()]).output()?;
    for _ in 0..8 {
        if loaded.status.success() {
            break;
        }
        std::thread::sleep(Duration::from_millis(750));
        loaded = Command::new("launchctl").args(["bootstrap", &domain, &path.to_string_lossy()]).output()?;
    }
    if !loaded.status.success() {
        anyhow::bail!("launchctl bootstrap failed: {}", String::from_utf8_lossy(&loaded.stderr).trim());
    }
    out.done(
        format!("pm agent now runs in the background and at login.\nLog: {}\nJob: {}", log.display(), path.display()),
        json!({ "plist": path, "log": log }),
    );
    Ok(())
}

/// Restarts the background agent, if it is installed, so it reads the saved settings again (it keeps the ones it started with).
/// Returns whether there was one to restart.
pub fn restart_if_installed() -> bool {
    let Ok(path) = plist_path() else { return false };
    if !path.exists() {
        return false;
    }
    Command::new("launchctl").args(["kickstart", "-k", &format!("{}/{LABEL}", domain())]).output().map(|done| done.status.success()).unwrap_or(false)
}

pub fn uninstall(out: &Out) -> Result<()> {
    let path = plist_path()?;
    Command::new("launchctl").args(["bootout", &format!("{}/{LABEL}", domain())]).output().ok();
    if path.exists() {
        std::fs::remove_file(&path)?;
    }
    out.done("pm agent stopped and removed.", json!({ "removed": path }));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_reply_is_reported_by_how_the_run_ended() {
        let reply = |status: &str, text: Option<&str>, error: Option<&str>| launch::Reply { status: status.into(), reply: text.map(String::from), error: error.map(String::from) };
        let done = reply_report(Ok(reply("completed", Some("All done"), None)), Some("https://t3/x"));
        assert_eq!((done["ok"].as_bool(), done["message"].as_str(), done["url"].as_str()), (Some(true), Some("The agent replied"), Some("https://t3/x")));
        assert_eq!(done["output"], json!({ "status": "completed", "reply": "All done", "error": null }));
        // A thread that asks you something is a good ending: the question is its reply.
        let asked = reply_report(Ok(reply("waiting", None, None)), None);
        assert_eq!((asked["ok"].as_bool(), asked["message"].as_str()), (Some(true), Some("The agent is waiting for your answer")));
        let failed = reply_report(Ok(reply("failed", None, Some("out of credit"))), None);
        assert_eq!((failed["ok"].as_bool(), failed["message"].as_str()), (Some(false), Some("out of credit")));
        assert_eq!(reply_report(Ok(reply("interrupted", None, None)), None)["message"], "The agent's run ended: interrupted");
        assert_eq!(reply_report(Err(anyhow::anyhow!("no t3")), None)["ok"], false);
        // A long reply is cut where pm keeps it.
        let long = reply_report(Ok(reply("completed", Some(&"x".repeat(REPLY_CHARS + 10)), None)), None);
        assert_eq!(long["output"]["reply"].as_str().map(str::len), Some(REPLY_CHARS));
    }

    #[test]
    fn an_update_is_reported_as_installed_or_by_what_it_said() {
        let done = update_report(Ok(launch::Reply { status: "completed".into(), reply: None, error: None }), "iphone");
        assert_eq!((done["ok"].as_bool(), done["output"]["state"].as_str(), done["message"].as_str()), (Some(true), Some("installed"), Some("Updated pm and installed it on your iPhone")));
        let failed = update_report(Ok(launch::Reply { status: "failed".into(), reply: None, error: Some("make: *** [install-mac] Error 2".into()) }), "mac");
        assert_eq!((failed["ok"].as_bool(), failed["message"].as_str()), (Some(false), Some("make: *** [install-mac] Error 2")));
        assert_eq!(update_report(Err(anyhow::anyhow!("lost track")), "mac")["message"], "lost track");
    }

    #[test]
    fn ai_answers_are_reported_by_what_they_hold() {
        assert_eq!(ai_message(&json!({ "tasks": [{ "title": "a" }] })), "AI proposed 1 task");
        assert_eq!(ai_message(&json!({ "tasks": [] })), "AI proposed 0 tasks");
        assert_eq!(ai_message(&json!({ "summary": "x" })), "AI answered");
    }

    #[test]
    fn the_agent_works_faster_while_an_app_is_open() {
        assert_eq!(every(false, 15, 5), Duration::from_secs(15));
        assert_eq!(every(true, 15, 5), Duration::from_secs(5));
    }

    #[test]
    fn the_notes_are_read_only_when_pm_says_they_changed_or_the_files_did() {
        let secs = Duration::from_secs;
        // Not due, and pm's notes are as they were: nothing to do. Not due, but they changed: now (not again within two seconds, or while failing).
        assert!(!notes_turn(false, secs(10), false, Some("3.9"), Some("3.9")));
        assert!(notes_turn(false, secs(10), false, Some("4.10"), Some("3.9")));
        assert!(!notes_turn(false, secs(1), false, Some("4.10"), Some("3.9")));
        assert!(!notes_turn(false, secs(10), true, Some("4.10"), Some("3.9")));
        // An older pm does not say, so it is looked at on the chore's turn only.
        assert!(!notes_turn(false, secs(10), false, None, None));
        assert!(notes_turn(true, secs(30), true, None, None));
        // On a turn: read pm's list unless its notes and the files are both as the last sync left them.
        assert!(!notes_need_sync(Some("3.9"), Some("3.9"), true));
        assert!(notes_need_sync(Some("3.9"), Some("3.9"), false));
        assert!(notes_need_sync(Some("4.10"), Some("3.9"), true));
        assert!(notes_need_sync(Some("3.9"), None, true));
        assert!(notes_need_sync(None, None, true));
    }

    #[test]
    fn a_claim_is_held_until_the_next_chore_is_due() {
        let secs = Duration::from_secs;
        // Nothing is due for a while: hold as long as allowed.
        assert_eq!(hold_for(false, &[(600, 120, secs(10)), (15, 5, secs(0)), (30, 10, secs(0))]), 15);
        assert_eq!(hold_for(false, &[(600, 120, secs(10)), (60, 5, secs(0))]), 25);
        // The soonest chore sets it, rounded up, and an app being open shortens it.
        assert_eq!(hold_for(false, &[(15, 5, secs(12)), (30, 10, secs(0))]), 3);
        assert_eq!(hold_for(true, &[(15, 5, Duration::from_millis(1500)), (30, 10, secs(0))]), 4);
        // A chore due now means no waiting.
        assert_eq!(hold_for(false, &[(15, 5, secs(15))]), 0);
        assert_eq!(hold_for(false, &[(15, 5, secs(60))]), 0);
    }

    #[test]
    fn the_launchd_job_runs_the_agent_with_this_path() {
        let text = plist(Path::new("/Users/me/.cargo/bin/pm"), "/opt/homebrew/bin:/usr/bin", "/Users/me", Path::new("/Users/me/.pm/agent.log"));
        assert!(text.contains("<string>/Users/me/.cargo/bin/pm</string><string>agent</string>"));
        assert!(text.contains("<key>PATH</key><string>/opt/homebrew/bin:/usr/bin</string>"));
        assert!(text.contains(LABEL));
        assert!(plist(Path::new("/a&b"), "", "", Path::new("/l")).contains("/a&amp;b"));
    }
}
