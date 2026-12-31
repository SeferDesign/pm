//! The runs `pm agent` started that take a while and finish later: a message sent with "wait for the reply", an update of pm's own apps, and the
//! AI's research and design work. Each is kept in `AWAITED` until it ends, and `finish_replies` (on each turn of the agent's loop) tells pm how it
//! went, and what it has done so far while it runs.

use std::sync::Mutex;
use std::sync::mpsc::Receiver;
use std::process::Command;
use std::time::{Duration, Instant};

use anyhow::Result;
use serde_json::{Value, json};

use super::restart_if_installed;
use crate::api::Api;
use crate::launch;
use crate::out::Out;

/// A message sent with "wait for the reply" whose launch is still open: it finishes when the thread's run does.
pub(super) struct Awaited {
    pub(super) id: i64,
    pub(super) title: String,
    pub(super) link: Option<String>,
    pub(super) since: Instant,
    pub(super) waiting: launch::Waiting,
    /// Set for an update (where it installs: `mac` or `iphone`) rather than a message or a research.
    pub(super) update: Option<String>,
    /// Set for an AI review: where its thread is looked for while it runs.
    pub(super) review: Option<ReviewWatch>,
    /// How many of the run's lines of progress (`waiting.steps`) pm has been told.
    pub(super) sent: usize,
    /// How far an update is, and the step and percentage pm was last told.
    pub(super) progress: Option<launch::update::Progress>,
    pub(super) told: Option<(launch::update::Stage, u32)>,
}

/// A review's thread, looked for until it is found, so it can be opened from the task while it works.
pub(super) struct ReviewWatch {
    pub(super) repo: std::path::PathBuf,
    pub(super) branch: String,
    pub(super) found: bool,
    pub(super) looked: Instant,
}

/// How often a review's thread is looked for until it is found.
const FIND_EVERY: Duration = Duration::from_secs(10);

fn find_review_thread(api: &Api, item: &mut Awaited) {
    let Some(watch) = item.review.as_mut().filter(|watch| !watch.found && watch.looked.elapsed() >= FIND_EVERY) else { return };
    watch.looked = Instant::now();
    if let Some((thread, link)) = launch::review_thread(&watch.repo, &watch.branch) {
        watch.found = api.post(&format!("/launches/{}/progress", item.id), &json!({ "thread_id": thread, "link": link })).is_ok();
    }
}

pub(super) static AWAITED: Mutex<Vec<Awaited>> = Mutex::new(Vec::new());

/// A question or a plan being asked of the AI on its own thread.
pub(super) struct Thought {
    pub(super) id: i64,
    pub(super) title: String,
    /// The plan the answer proposes; none for a question.
    pub(super) plan: Option<i64>,
}

static THINKING: Mutex<Vec<(Thought, Receiver<Result<Value>>)>> = Mutex::new(Vec::new());

/// The most asked at once; one more is waited for where it is, as they all were once.
const AT_ONCE: usize = 4;

/// Asks the AI (`launch::run_claude`, which gives up by itself) without holding up the agent's loop.
pub(super) fn think(api: &Api, out: &Out, thought: Thought, request: Value) {
    if THINKING.lock().unwrap_or_else(|error| error.into_inner()).len() >= AT_ONCE {
        return answer(api, out, thought, launch::run_claude(&request));
    }
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || { let _ = sender.send(launch::run_claude(&request)); });
    THINKING.lock().unwrap_or_else(|error| error.into_inner()).push((thought, receiver));
}

/// Tells pm what the AI said (a plan's proposal too, or why there is none, so the web app stops waiting) and finishes the launch.
fn answer(api: &Api, out: &Out, thought: Thought, result: Result<Value>) {
    let Thought { id, title, plan } = thought;
    let result = result.and_then(|answer| {
        if let Some(plan) = plan {
            api.post(&format!("/plans/{plan}/proposal"), &json!({ "output": answer }))?;
            return Ok(("AI proposed a plan".to_string(), None));
        }
        Ok((ai_message(&answer), Some(answer)))
    });
    let report = match result {
        Ok((message, output)) => json!({ "ok": true, "message": message, "output": output }),
        Err(error) => {
            if let Some(plan) = plan {
                let _ = api.post(&format!("/plans/{plan}/proposal"), &json!({ "error": format!("{error:#}") }));
            }
            json!({ "ok": false, "message": format!("{error:#}") })
        }
    };
    out.say(format!("[{}] {title}: {}", if plan.is_some() { "plan" } else { "ai" }, report["message"].as_str().unwrap_or("")));
    if let Err(error) = api.post(&format!("/launches/{id}/finish"), &report) {
        eprintln!("pm agent: could not report an answer: {error:#}");
    }
}

/// Reports the answers that have come, and returns how many are still being thought about.
fn finish_thoughts(api: &Api, out: &Out) -> usize {
    use std::sync::mpsc::TryRecvError;
    let mut ended = Vec::new();
    let left = {
        let mut list = THINKING.lock().unwrap_or_else(|error| error.into_inner());
        let mut still = Vec::new();
        for (thought, receiver) in list.drain(..) {
            match receiver.try_recv() {
                Ok(result) => ended.push((thought, result)),
                Err(TryRecvError::Empty) => still.push((thought, receiver)),
                Err(TryRecvError::Disconnected) => ended.push((thought, Err(anyhow::anyhow!("lost track of the answer")))),
            }
        }
        *list = still;
        list.len()
    };
    for (thought, result) in ended {
        answer(api, out, thought, result);
    }
    left
}

/// How long a reply is waited for before giving up (an agent's turn can run for a long while, but not forever).
const REPLY_LIMIT: Duration = Duration::from_secs(2 * 60 * 60);
/// The most of a reply pm keeps (the API keeps the same).
pub(super) const REPLY_CHARS: usize = 50_000;

/// What goes back for a launch whose message was waited on: how the run ended, and what the agent said (or why it failed).
pub(super) fn reply_report(result: Result<launch::Reply>, link: Option<&str>) -> Value {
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
pub(super) fn read_thread_report(thread: Option<&str>, link: Option<&str>) -> Value {
    let Some(thread) = thread else { return json!({ "ok": false, "message": "the read has no thread" }) };
    let Some(shown) = launch::thread_messages(thread) else {
        return json!({ "ok": false, "message": "could not read the thread: is T3's command on PATH and the thread still there?", "url": link });
    };
    let reply = launch::last_agent_message(&shown).map(|text| text.chars().take(REPLY_CHARS).collect::<String>());
    let message = if reply.is_some() { "Read the agent's last message" } else { "The agent has not said anything yet" };
    json!({ "ok": true, "message": message, "url": link, "output": { "status": "read", "reply": reply, "error": null } })
}

/// What goes back for an update that ran to its end: that it installed, or the last of what it said when it did not.
pub(super) fn update_report(result: Result<launch::Reply>, target: &str) -> Value {
    match result {
        Ok(reply) if reply.status == "completed" => {
            let device = if target == "iphone" { "your iPhone" } else { "this Mac" };
            json!({ "ok": true, "message": format!("Updated pm and installed it on {device}"), "output": { "state": "installed" } })
        }
        Ok(reply) => json!({ "ok": false, "message": reply.error.unwrap_or_else(|| format!("The update ended: {}", reply.status)) }),
        Err(error) => json!({ "ok": false, "message": format!("{error:#}") }),
    }
}

/// Tells pm how far an update is (its step and how much is done, for the apps' progress bar), or what the AI's research and design work has
/// done since it last did (each tool it called), so the task's page shows the progress while it runs. A failed post is tried again on the next turn.
fn send_progress(api: &Api, item: &mut Awaited) {
    if let Some(progress) = &item.progress {
        let (stage, fraction) = progress.now();
        let now = Some((stage, (fraction * 100.0) as u32));
        if item.told != now && api.post(&format!("/launches/{}/progress", item.id), &json!({ "steps": [stage.text()], "fraction": fraction })).is_ok() {
            item.told = now;
        }
        return;
    }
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
pub(super) fn finish_replies(api: &Api, out: &Out) -> usize {
    use std::sync::mpsc::TryRecvError;
    let thinking = finish_thoughts(api, out);
    let mut ended = Vec::new();
    let left = {
        let mut list = AWAITED.lock().unwrap_or_else(|error| error.into_inner());
        let mut still = Vec::new();
        for mut item in list.drain(..) {
            send_progress(api, &mut item);
            find_review_thread(api, &mut item);
            match item.waiting.reply.try_recv() {
                Ok(result) => ended.push((item, result)),
                Err(TryRecvError::Empty) if item.since.elapsed() < REPLY_LIMIT => still.push(item),
                Err(TryRecvError::Empty) => {
                    // 0 is a run taken up again after a restart: it has no process of ours (and `kill 0` would be everyone).
                    if item.waiting.pid != 0 {
                        let _ = Command::new("kill").arg(item.waiting.pid.to_string()).output();
                    }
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
            None if item.review.is_some() => ("review", launch::review_report(result)),
            None => ("message", reply_report(result, item.link.as_deref())),
        };
        out.say(format!("[{label}] {}: {}", item.title, report["message"].as_str().unwrap_or("")));
        if let Err(error) = api.post(&format!("/launches/{}/finish", item.id), &report) {
            eprintln!("pm agent: could not report a reply: {error:#}");
        }
        if let (Some(progress), Some(target)) = (&item.progress, &item.update)
            && report["ok"] == true
        {
            progress.remember(target);
        }
        // An update has also installed a new `pm`: restart into it (launchd starts the agent again), now that the result is told.
        if item.update.is_some() && report["ok"] == true {
            restart_if_installed();
        }
    }
    left + thinking
}

/// How an AI answer is reported: the number of tasks for tasks from a note, otherwise just that it answered.
pub(super) fn ai_message(answer: &Value) -> String {
    match answer["tasks"].as_array().map(Vec::len) {
        Some(count) => format!("AI proposed {count} task{}", if count == 1 { "" } else { "s" }),
        None => "AI answered".to_string(),
    }
}
