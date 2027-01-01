//! `pm agent`: the web app runs in Docker and cannot start anything on your Mac, so it queues launches and this loop,
//! running on the Mac, claims each one, runs it, and reports back. `pm agent install` keeps it running (service.rs).

use std::cell::{Cell, RefCell};
use std::process::Command;
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use serde_json::{Value, json};

use crate::api::Api;
use crate::launch::{self, Action};
use crate::out::Out;
use crate::pm_notes;

mod notes;
mod threads;
use threads::{Cli, Threads, adopt_threads, watch_threads};
mod power;
mod recover;
use power::{Awake, Power};
mod replies;
use replies::{AWAITED, Awaited, ReviewWatch, Thought, finish_replies, read_thread_report, think};

mod service;
pub use service::{install, restart_if_installed, uninstall};
mod standby;
pub use standby::run as run_standby;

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

/// The longest the API is asked to hold a claim.
const MAX_HOLD: u64 = 25;
/// The same while saving power with nothing open: fewer requests, and a queued launch still answers at once.
const SAVING_HOLD: u64 = 45;
/// How often the agents' logs are read.
const USAGE_EVERY: Duration = Duration::from_secs(600);

/// How often threads are checked, and work started outside pm looked for, in seconds as `(nothing open, something open)`. On battery or
/// in Low Power Mode (`saving`) with nothing open, both wait four to five times as long.
fn thread_paces(saving: bool) -> ((u64, u64), (u64, u64)) {
    if saving { ((120, 10), (600, 30)) } else { ((30, 10), (120, 30)) }
}

/// How long a claim can be held: until the soonest of the agent's chores is due (each is `(idle, open, since it last ran)`), and
/// never more than `max`. 0 when one is due now.
fn hold_for(viewing: bool, max: u64, chores: &[(u64, u64, Duration)]) -> u64 {
    chores.iter()
        .map(|(idle, open, since)| every(viewing, *idle, *open).saturating_sub(*since).as_secs_f64().ceil() as u64)
        .min().unwrap_or(max).min(max)
}

/// What a claim learned about the API, besides the launch.
#[derive(Default)]
pub struct Poll {
    /// Whether an app is open on someone's screen.
    pub viewing: Cell<bool>,
    /// Overnight work is waiting or running (`Awake`).
    keep_awake: Cell<bool>,
    /// The tasks whose own page is on someone's screen.
    viewed: RefCell<Vec<i64>>,
    /// Whether the API held the claim (a long poll). An older API answers at once, and the agent then pauses itself.
    pub held: Cell<bool>,
    /// What pm's notes are at, as the API last said (it differs after any note is made, saved, moved or deleted). None from an older API.
    pub notes: RefCell<Option<String>>,
    /// This agent is a standby (see standby.rs).
    pub standby: bool,
    /// The thread a message was last sent to, to be looked at again.
    messaged: RefCell<Option<String>>,
}

/// Claims and runs at most one launch. Returns whether there was one. `poll` is set to what the API says. While nothing is queued
/// the API holds the claim for up to `wait` seconds and answers the moment a launch is queued (or an app is opened or closed).
pub fn step(api: &Api, host: &str, editor: Option<&str>, out: &Out, poll: &Poll, wait: u64) -> Result<bool> {
    let claim = api.post("/launches/claim", &json!({ "host": host, "wait": wait, "viewing": poll.viewing.get(), "viewed_tasks": *poll.viewed.borrow(), "standby": poll.standby }))?;
    poll.viewed.replace(claim.get("viewed_tasks").and_then(Value::as_array).map(|list| list.iter().filter_map(Value::as_i64).collect()).unwrap_or_default());
    poll.viewing.set(claim.get("viewing").and_then(Value::as_bool).unwrap_or(false));
    poll.held.set(claim.get("long_poll").and_then(Value::as_bool).unwrap_or(false));
    poll.keep_awake.set(!poll.standby && claim.get("keep_awake").and_then(Value::as_bool).unwrap_or(false));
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
        // the page waiting on it. It is asked in the background, so the launches queued behind it are not held up.
        let request = claim.get("ai").filter(|request| !request.is_null()).context("the AI request was missing")?;
        think(api, out, Thought { id, title: title.to_string(), plan: None }, request.clone());
        return Ok(true);
    } else if name == "message" {
        // A message you wrote in pm for a thread that is open: T3 Code is handed it as typed.
        let options = queued.get("options").unwrap_or(&Value::Null);
        poll.messaged.replace(options["thread_id"].as_str().map(String::from));
        match (options["thread_id"].as_str(), options["text"].as_str()) {
            // "Wait for the reply": the launch stays open, and finishes with what the agent said when its turn ends (see `finish_replies`).
            (Some(thread), Some(message)) if options["wait"].as_bool() == Some(true) => match launch::send_message_waiting(thread, message) {
                Ok(waiting) => {
                    out.say(format!("[message] {title}: sent, waiting for the reply"));
                    let link = options["link"].as_str().map(String::from);
                    AWAITED.lock().unwrap_or_else(|error| error.into_inner()).push(Awaited { id, title: title.to_string(), link, since: Instant::now(), waiting, update: None, review: None, sent: 0, progress: None, told: None });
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
                AWAITED.lock().unwrap_or_else(|error| error.into_inner()).push(Awaited { id, title: title.to_string(), link: None, since: Instant::now(), waiting, update: None, review: None, sent: 0, progress: None, told: None });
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
                AWAITED.lock().unwrap_or_else(|error| error.into_inner()).push(Awaited { id, title: title.to_string(), link: None, since: Instant::now(), waiting, update: None, review: None, sent: 0, progress: None, told: None });
                return Ok(true);
            }
            Err(error) => Err(error),
        }
    } else if name == "review" {
        // An AI review of a pull request: a T3 thread of its own, waited for in the background (see `finish_replies`).
        match launch::start_review(title, queued.get("options").unwrap_or(&Value::Null)) {
            Ok(launch::Review { waiting, repo, branch }) => {
                out.say(format!("[review] {title}: started"));
                let review = Some(ReviewWatch { repo, branch, found: false, looked: Instant::now() });
                AWAITED.lock().unwrap_or_else(|error| error.into_inner()).push(Awaited { id, title: title.to_string(), link: None, since: Instant::now(), waiting, update: None, review, sent: 0, progress: None, told: None });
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
            Ok(launch::update::Update::Running(waiting, progress)) => {
                out.say(format!("[update] {title}: started"));
                AWAITED.lock().unwrap_or_else(|error| error.into_inner()).push(Awaited { id, title: title.to_string(), link: None, since: Instant::now(), waiting, update: Some(target), review: None, sent: 0, progress: Some(progress), told: None });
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
        // Claude plans the day or week: it is given the facts and answers in a fixed shape, and pm checks the answer. Also in the background.
        let plan = claim.get("plan").context("the plan request was missing")?;
        let plan_id = plan.get("id").and_then(Value::as_i64).context("the plan has no id")?;
        think(api, out, Thought { id, title: title.to_string(), plan: Some(plan_id) }, plan.clone());
        return Ok(true);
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

/// Asks the API for launches, forever (or once with `once`): the request is held until one is queued, up to 25 seconds or until the
/// agent's next chore is due (an API that does not hold it is asked every two seconds). A dropped connection is retried, not fatal.
/// While an app is open threads are checked every 10 seconds (not 30, or 120 while saving power). The cloud keeps the sources themselves fresh (and more often while an app is open).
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
    // Threads started outside pm are looked for every two minutes (every half minute while an app is open), in listings kept a while
    // (`adopt_threads`).
    let mut last_adopt = Instant::now() - Duration::from_secs(3600);
    let mut adopt_error = String::new();
    let poll = Poll::default();
    let viewing = &poll.viewing;
    // What agents used is read from this Mac's logs every ten minutes, and what changed is sent to pm.
    let mut last_usage = Instant::now() - Duration::from_secs(3600);
    let mut usage = crate::usage::Usage::new();
    let mut usage_error = String::new();
    // The skills on this Mac (for the `/` suggestions in a message box) are read every ten minutes (every minute while an app is open),
    // and sent to pm only when they changed.
    let mut last_skills = Instant::now() - Duration::from_secs(3600);
    let mut sent_skills: Option<Value> = None;
    let mut skills_error = String::new();
    let mut threads = Threads::default();
    // Notes written in pm and `~/.pm/notes/` are kept in step by a thread of their own, woken by the folder's changes and by what
    // each claim says pm's notes are at, so it does not cut the claim short.
    let notes = notes::start(api, out.json);
    let mut told_notes: Option<Option<String>> = None;
    let mut power = Power::default();
    let mut awake = Awake::default();
    let mut viewed: Vec<i64> = Vec::new();
    let lock = recover::only_agent(false);
    let mut recovered = lock.is_none();
    loop {
        if !recovered {
            recovered = recover::recover(api, &host, false, out).is_ok();
        }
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
        if last_usage.elapsed() >= USAGE_EVERY {
            last_usage = Instant::now();
            match crate::usage::sync(api, &mut usage) {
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
        if let Some(thread) = poll.messaged.take() {
            threads.forget(&thread);
        }
        // A task's page on screen counts as something open, and one just opened is looked at at once.
        let opened = poll.viewed.borrow().iter().any(|task| !viewed.contains(task));
        viewed.clone_from(&poll.viewed.borrow());
        let saving = !viewing.get() && viewed.is_empty() && power.saving();
        let (thread_pace, adopt_pace) = thread_paces(saving);
        if opened || last_threads.elapsed() >= every(viewing.get(), thread_pace.0, thread_pace.1) {
            last_threads = Instant::now();
            if let Err(error) = watch_threads(api, &Cli, &mut threads) {
                eprintln!("pm agent: could not check threads: {error:#}");
            }
        }
        if last_adopt.elapsed() >= every(viewing.get(), adopt_pace.0, adopt_pace.1) {
            last_adopt = Instant::now();
            match adopt_threads(api, &Cli, &mut threads, every(viewing.get(), 600, 300)) {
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
        let usage_secs = USAGE_EVERY.as_secs();
        let max = if saving { SAVING_HOLD } else { MAX_HOLD };
        let wait = hold_for(viewing.get(), max, &[(usage_secs, usage_secs, last_usage.elapsed()), (600, 60, last_skills.elapsed()), (thread_pace.0, thread_pace.1, last_threads.elapsed()), (adopt_pace.0, adopt_pace.1, last_adopt.elapsed())]);
        // Replies being waited for are looked at every couple of seconds, so a claim is not held longer than that meanwhile.
        let wait = if replies > 0 { wait.min(2) } else { wait };
        let claimed = step(api, &host, editor, out, &poll, wait);
        awake.set(poll.keep_awake.get());
        // The first claim that answers says where pm's notes are (an older pm never does); later ones, that they moved.
        let seen = poll.notes.borrow().clone();
        if claimed.is_ok() && told_notes.as_ref() != Some(&seen) {
            told_notes = Some(seen.clone());
            notes.version(seen);
        }
        match claimed {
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

#[cfg(test)]
mod tests {
    use super::replies::{REPLY_CHARS, ai_message, reply_report, update_report};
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
    fn a_claim_is_held_until_the_next_chore_is_due() {
        let secs = Duration::from_secs;
        // Nothing is due for a while: hold as long as allowed.
        assert_eq!(hold_for(false, MAX_HOLD, &[(600, 120, secs(10)), (15, 5, secs(0)), (30, 10, secs(0))]), 15);
        assert_eq!(hold_for(false, MAX_HOLD, &[(600, 120, secs(10)), (60, 5, secs(0))]), 25);
        // The soonest chore sets it, rounded up, and an app being open shortens it.
        assert_eq!(hold_for(false, MAX_HOLD, &[(15, 5, secs(12)), (30, 10, secs(0))]), 3);
        assert_eq!(hold_for(true, MAX_HOLD, &[(15, 5, Duration::from_millis(1500)), (30, 10, secs(0))]), 4);
        // A chore due now means no waiting.
        assert_eq!(hold_for(false, MAX_HOLD, &[(15, 5, secs(15))]), 0);
        assert_eq!(hold_for(false, MAX_HOLD, &[(15, 5, secs(60))]), 0);
    }

    #[test]
    fn chatter_slows_while_saving_power() {
        assert_eq!(thread_paces(false), ((30, 10), (120, 30)));
        assert_eq!(thread_paces(true), ((120, 10), (600, 30)));
        assert_eq!(hold_for(false, SAVING_HOLD, &[(120, 10, Duration::ZERO)]), SAVING_HOLD);
    }
}
