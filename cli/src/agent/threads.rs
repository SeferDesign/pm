//! The T3 threads on this Mac that pm follows (or should): what they are doing, told to pm.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use anyhow::Result;
use base64::Engine;
use serde_json::{Value, json};

use crate::api::Api;
use crate::launch;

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

/// How old what `gh` said may be for a task whose page is on someone's screen: a little under the half minute between looks.
const VIEWED_EVERY: Duration = Duration::from_secs(25);

/// What a worktree held, when it was looked at, and T3's last touch of the thread then.
type Looked = HashMap<(String, bool), (Instant, Value, Option<launch::WorkLeft>)>;

/// `launch::work_left`, asked of git again only when the answer is five minutes old or T3 has touched the thread since.
fn work_left(looked: &mut Looked, worktree: &str, ended: bool, touched: &Value) -> Option<launch::WorkLeft> {
    let key = (worktree.to_string(), ended);
    if let Some((_, _, left)) = looked.get(&key).filter(|(at, was, _)| at.elapsed() < SETTLED_EVERY && was == touched) {
        return *left;
    }
    let left = launch::work_left(Path::new(worktree), ended);
    looked.insert(key, (Instant::now(), touched.clone(), left));
    left
}

/// What pm keeps of one thread: `launch::thread_report`, with what is only found by looking further (a pull request GitHub knows, a
/// command it waits on, the screenshots and the question it ended on).
#[allow(clippy::too_many_arguments)]
fn thread_state(api: &Api, task: i64, thread: &str, link: &str, shown: &Value, folders: &mut Option<String>, looked: &mut Looked, viewed: bool) -> Value {
    let mut report = launch::thread_report(task, thread, link, shown);
    let max_age = if viewed { VIEWED_EVERY } else { SETTLED_EVERY };
    // T3 may only count the pull request: ask GitHub for it, so a merge is seen.
    if report["pr_state"].is_null()
        && let Some((url, state)) = launch::github_pull_request(shown, max_age)
    {
        report["pr_url"] = json!(url);
        report["pr_state"] = json!(state);
    }
    // What T3 says of an open pull request can be behind: for a task on screen GitHub is asked, and a merge or close it already told of stays.
    if let Some(url) = report["pr_url"].as_str().filter(|url| url.starts_with("https://github.com/"))
        && report["pr_state"].as_str().is_some_and(|state| state.eq_ignore_ascii_case("open"))
        && let Some(state) = if viewed { launch::github_pull_state(url, max_age) } else { launch::settled_pull_state(url) }
    {
        report["pr_state"] = json!(state);
    }
    // Follow-up questions in a thread that already made a pull request make more of them: all of the thread's, newest first.
    if let (Some(url), Some(state)) = (report["pr_url"].as_str(), report["pr_state"].as_str()) {
        let pulls = launch::thread_pulls(thread, shown, Some((url, state)), max_age);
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
    // A turn that ended with a command still running, or watching its pull request, has said what it had to too.
    let ended = report["status"] != "working" || matches!(report["reason"].as_str(), Some("process" | "watch"));
    if ended {
        let messages = shown;
        let images = thread_pictures(api, messages);
        if !images.is_empty() {
            report["images"] = json!(images);
        }
        // Links to other sites the agent gave (a design, a preview): pm shows them as cards beside the screenshots and decides which sites count.
        let links: Vec<Value> = launch::message_links(messages).into_iter().map(|(url, title)| json!({ "url": url, "title": title })).collect();
        if !links.is_empty() {
            report["links"] = json!(links);
        }
        if let Some(review) = launch::review_written(messages) {
            report["review"] = json!(review);
        }
    }
    if report["status"] != "working" {
        let messages = shown;
        // What it asked, for pm to show as a card: an idle turn that ended on a question or a decision, or a decision written before a
        // question T3 holds open. Null otherwise, so an answered question goes away.
        let asked = if report["status"] == "idle" || (report["status"] == "needs_you" && launch::decision_asked(messages).is_some()) {
            launch::question_asked(messages)
        } else {
            None
        };
        if report["status"] == "idle" && asked.is_some() {
            report["reason"] = json!("question");
        }
        report["question"] = json!(asked);
    }
    // What the thread left in its own worktree: files not committed, commits not pushed. A working thread is mid-change, so it is not
    // looked at (pm clears its warning). A thread in the project's own folder has no worktree: that folder is yours, so it says nothing.
    if report["status"] != "working"
        && let Some(worktree) = shown["thread"]["worktreePath"].as_str()
    {
        let state = |value: &Value| value.as_str().map(str::to_lowercase);
        let ended = |state: Option<String>| matches!(state.as_deref(), Some("merged" | "closed"));
        let open = state(&report["pr_state"]).as_deref() == Some("open") || report["pulls"].as_array().is_some_and(|pulls| pulls.iter().any(|pull| state(&pull["state"]).as_deref() == Some("open")));
        if let Some(left) = work_left(looked, worktree, ended(state(&report["pr_state"])) && !open, &shown["thread"]["updatedAt"]) {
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

/// What `t3` is asked: a test counts the asks instead.
pub(super) trait T3 {
    /// `t3 thread show`, with the latest messages.
    fn show(&self, thread: &str) -> launch::Snapshot;
    /// `t3 thread list` of a project, by its id or a folder in it. None when T3 cannot be asked.
    fn list(&self, project: &str) -> Option<Value>;
}

pub(super) struct Cli;

impl T3 for Cli {
    fn show(&self, thread: &str) -> launch::Snapshot {
        launch::thread_snapshot(thread)
    }
    fn list(&self, project: &str) -> Option<Value> {
        launch::project_threads(project)
    }
}

/// How old a project's listing may be for its finished threads, and how often a finished thread's worktree and pull requests are
/// looked at again when T3 says nothing changed.
const SETTLED_EVERY: Duration = Duration::from_secs(5 * 60);

/// How many finished threads one pass may `show` (each launches T3, about a quarter of a second of CPU). The agent's one loop also
/// holds the claim that tells pm it is online, so hundreds at once (after a start) would keep it silent. The rest wait for the next pass.
const SETTLED_PER_PASS: usize = 20;

/// What `t3 thread show` said of a thread, kept until the project's listing says the thread changed.
struct Shown {
    at: Instant,
    /// The thread's line in the listing then (None: it was not listed, as an archived or deleted thread is not).
    signature: Option<Value>,
    project: Option<String>,
    /// None: T3 says there is no such thread.
    value: Option<Value>,
}

/// The part of a listing's line that says a thread changed. A running thread is touched all the time, and nothing that is read of it
/// changes with that (its messages are read once it stops). One waiting for your input is not: what it asks may have changed.
fn signature(listed: &Value) -> Value {
    let mut signature = listed.clone();
    if signature["status"] == "running" && signature["waitingForInput"] != true && let Some(fields) = signature.as_object_mut() {
        fields.remove("updatedAt");
        fields.remove("itemCount");
    }
    signature
}

fn listed<'a>(listing: &'a Value, thread: &str) -> Option<&'a Value> {
    listing.as_array()?.iter().find(|item| item["threadId"].as_str() == Some(thread))
}

/// What the agent knows of T3's threads between passes, so T3 is launched once per project to list its threads, and once per thread
/// that changed, not once per thread per pass (each launch starts T3's runtime).
#[derive(Default)]
pub(super) struct Threads {
    /// Each project's threads by project id (or by folder while it has none), and when they were listed.
    listings: HashMap<String, (Instant, Option<Value>)>,
    /// The project id of each folder listed.
    folders: HashMap<String, String>,
    shown: HashMap<String, Shown>,
    /// When each finished thread was last looked into, by task and thread.
    evaluated: HashMap<(i64, String), Instant>,
    /// What git last said of each worktree.
    looked: Looked,
    /// What pm was last told of each thread, and when.
    reported: HashMap<(i64, String), (Value, Instant)>,
}

impl Threads {
    /// The listing of a project (its id, or a folder in it), no older than `since` allows.
    fn listing(&mut self, t3: &impl T3, key: &str, fresh: impl Fn(Instant) -> bool) -> Option<Value> {
        let id = self.folders.get(key).cloned().unwrap_or_else(|| key.to_string());
        if let Some((_, listing)) = self.listings.get(&id).filter(|(at, _)| fresh(*at)) {
            return listing.clone();
        }
        let listing = t3.list(key);
        let id = match listing.as_ref().and_then(|listing| listing[0]["projectId"].as_str()) {
            Some(project) => {
                if project != key {
                    self.folders.insert(key.to_string(), project.to_string());
                    self.listings.remove(key);
                }
                project.to_string()
            }
            None => id,
        };
        self.listings.insert(id, (Instant::now(), listing.clone()));
        listing
    }

    /// A message was sent to the thread: look at it and its project again on the next pass.
    pub(super) fn forget(&mut self, thread: &str) {
        // pm marked it as answered, so what it is now is told again, the same or not.
        self.reported.retain(|(_, known), _| known != thread);
        if let Some(project) = self.shown.remove(thread).and_then(|shown| shown.project) {
            self.listings.remove(&project);
        }
    }

    /// The thread as `t3 thread show` has it, launched only when the listing says it changed. `done` threads use a listing up to
    /// `SETTLED_EVERY` old and count against `shows`. The flag says whether it was shown just now.
    fn view(&mut self, t3: &impl T3, thread: &str, done: bool, pass: Instant, shows: &mut usize) -> (launch::Snapshot, bool) {
        let fresh = |at: Instant| if done { at.elapsed() < SETTLED_EVERY } else { at >= pass };
        let project = self.shown.get(thread).and_then(|shown| shown.project.clone());
        let listing = project.as_deref().and_then(|project| self.listing(t3, project, fresh));
        let line = listing.as_ref().and_then(|listing| listed(listing, thread));
        let now = line.map(signature);
        if let Some(shown) = self.shown.get(thread) {
            // Not listed (archived, deleted, or T3 would not list): nothing says when it changes, so it is shown again now and then.
            let stale = now.is_none() && shown.at.elapsed() >= SETTLED_EVERY;
            // A listing that could not be read says nothing either way.
            let unread = project.is_some() && listing.is_none();
            if !stale && (now == shown.signature || unread) {
                if unread {
                    return (launch::Snapshot::Unavailable, false);
                }
                return (snapshot(shown.value.clone(), line), false);
            }
        }
        if done {
            if *shows >= SETTLED_PER_PASS {
                return (launch::Snapshot::Unavailable, false);
            }
            *shows += 1;
        }
        let shown_at = Instant::now();
        let value = match t3.show(thread) {
            launch::Snapshot::Found(value) => Some(value),
            launch::Snapshot::Missing => None,
            launch::Snapshot::Unavailable => return (launch::Snapshot::Unavailable, false),
        };
        let project = value.as_ref().and_then(|value| value["thread"]["projectId"].as_str()).map(String::from).or(project);
        let listing = project.as_deref().and_then(|project| self.listing(t3, project, fresh));
        // A listing made after the show may already say more than the show does (a turn that ended in between): it is not kept, so
        // the thread is shown once more.
        let later = project.as_deref().and_then(|project| self.listings.get(project)).is_some_and(|(at, _)| *at >= shown_at);
        let signature = listing.as_ref().filter(|_| !later).and_then(|listing| listed(listing, thread)).map(signature);
        self.shown.insert(thread.to_string(), Shown { at: Instant::now(), signature, project, value: value.clone() });
        (snapshot(value, None), true)
    }
}

/// What of a report pm shows: its time to the minute, as pm compares it.
fn said(report: &Value) -> Value {
    let mut said = report.clone();
    if let Some(minute) = report["status_since"].as_str().and_then(|since| since.get(..16)) {
        said["status_since"] = json!(minute);
    }
    said
}

fn report_key(report: &Value) -> (i64, String) {
    (report["task_id"].as_i64().unwrap_or_default(), report["thread_id"].as_str().unwrap_or_default().to_string())
}

impl Threads {
    /// The reports that say something pm has not been told, or were last told long enough ago that pm's "checked" time would look old
    /// (sooner for the tasks on screen).
    fn news(&self, reports: Vec<Value>, viewed: &HashSet<i64>) -> Vec<Value> {
        reports.into_iter().filter(|report| {
            let key = report_key(report);
            let again = if viewed.contains(&key.0) { VIEWED_EVERY } else { SETTLED_EVERY };
            self.reported.get(&key).is_none_or(|(was, at)| *was != said(report) || at.elapsed() >= again)
        }).collect()
    }

    fn told(&mut self, reports: &[Value]) {
        for report in reports {
            self.reported.insert(report_key(report), (said(report), Instant::now()));
        }
    }
}

/// A kept `show`, with when T3 last touched the thread as the listing has it.
fn snapshot(value: Option<Value>, line: Option<&Value>) -> launch::Snapshot {
    let Some(mut value) = value else { return launch::Snapshot::Missing };
    if let Some(updated) = line.and_then(|line| line["updatedAt"].as_str()) {
        value["thread"]["updatedAt"] = json!(updated);
    }
    launch::Snapshot::Found(value)
}

/// Checks the T3 threads pm started for tasks and reports what it sees (working, waiting for you, a pull request), so
/// the web app can show it. Quietly does nothing when T3 can't be asked. A thread T3 spawns off one of them (a fork, or one an agent
/// starts from it) belongs to the same task: it is reported with the thread it came from, and watched from then on, so its state and its
/// pull request show on the task.
pub(super) fn watch_threads(api: &Api, t3: &impl T3, threads: &mut Threads) -> Result<()> {
    let watch = api.get("/threads/watch")?;
    let watched: Vec<(i64, String)> = watch.as_array().map(|items| items.iter().filter_map(|item| Some((item["task_id"].as_i64()?, item["thread_id"].as_str()?.to_string()))).collect()).unwrap_or_default();
    // The tasks whose own page is on someone's screen.
    let viewed: HashSet<i64> = watch.as_array().map(|items| items.iter().filter(|item| item["viewed"] == true).filter_map(|item| item["task_id"].as_i64()).collect()).unwrap_or_default();
    // A thread no longer followed is forgotten, so it is told afresh if it is followed again.
    threads.reported.retain(|key, _| watched.contains(key));
    let mut reports = Vec::new();
    // What every process on this Mac has as its working folder, read once, and only if a thread is idle.
    let mut folders: Option<String> = None;
    let pass = Instant::now();
    let mut shows = 0;
    for item in watch.as_array().cloned().unwrap_or_default() {
        let (Some(task), Some(thread), Some(link)) = (item["task_id"].as_i64(), item["thread_id"].as_str(), item["link"].as_str()) else { continue };
        // A thread that is done is only looked into when T3 says it changed (it was used again), else now and then.
        let done = item["settled"].as_bool() == Some(true);
        let (seen, changed_in_t3) = threads.view(t3, thread, done, pass, &mut shows);
        match seen {
            launch::Snapshot::Found(shown) => {
                let key = (task, thread.to_string());
                if !done || changed_in_t3 || threads.evaluated.get(&key).is_none_or(|at| at.elapsed() >= SETTLED_EVERY) {
                    let report = thread_state(api, task, thread, link, &shown, &mut folders, &mut threads.looked, viewed.contains(&task));
                    // Still done, and nothing new to say: no report (it would only touch the time pm last looked).
                    let changed = work_changed(task, thread, &report);
                    if done {
                        threads.evaluated.insert(key, Instant::now());
                    }
                    if !done || report["status"] != "settled" || changed {
                        reports.push(report);
                    }
                }
                let Some(project) = shown["thread"]["projectId"].as_str() else { continue };
                // Listed by `view` already, however old it is allowed to be for this thread.
                let Some(listing) = threads.listing(t3, project, |at| at.elapsed() < SETTLED_EVERY) else { continue };
                for (child, parent, child_link) in launch::spawned_threads(&listing, thread) {
                    if watched.contains(&(task, child.clone())) || reports.iter().any(|report| report["task_id"] == task && report["thread_id"] == child.as_str()) {
                        continue;
                    }
                    if let launch::Snapshot::Found(shown) = threads.view(t3, &child, false, pass, &mut shows).0 {
                        let mut report = thread_state(api, task, &child, &child_link, &shown, &mut folders, &mut threads.looked, viewed.contains(&task));
                        report["parent_thread_id"] = json!(parent);
                        reports.push(report);
                    }
                }
            }
            launch::Snapshot::Missing => {
                let key = (task, thread.to_string());
                if !done || changed_in_t3 || threads.evaluated.get(&key).is_none_or(|at| at.elapsed() >= SETTLED_EVERY) {
                    if done {
                        threads.evaluated.insert(key, Instant::now());
                    }
                    reports.push(json!({ "task_id": task, "thread_id": thread, "link": link, "status": "settled" }));
                }
            }
            launch::Snapshot::Unavailable => {}
        }
    }
    let reports = threads.news(reports, &viewed);
    if !reports.is_empty() {
        api.post("/threads/report", &json!({ "threads": reports }))?;
        threads.told(&reports);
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
pub(super) fn adopt_threads(api: &Api, t3: &impl T3, threads: &mut Threads, max_age: Duration) -> Result<()> {
    let scan = api.get("/threads/adopt")?;
    let strings = |key: &str| -> Vec<String> { scan[key].as_array().map(|items| items.iter().filter_map(|item| item.as_str().map(String::from)).collect()).unwrap_or_default() };
    let (folders, followed) = (strings("folders"), strings("followed"));
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |since| since.as_secs() as i64);
    let mut found: Vec<Value> = Vec::new();
    let mut read = 0;
    for folder in folders.iter().filter(|folder| Path::new(folder).is_dir()) {
        let Some(listing) = threads.listing(t3, folder, |at| at.elapsed() < max_age) else { continue };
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
                    let launch::Snapshot::Found(shown) = t3.show(&stray.id) else { continue };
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

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use super::*;

    /// A T3 with one project: what it lists, and each `show` and `list` asked of it.
    struct Fake {
        lines: RefCell<Vec<Value>>,
        shows: RefCell<Vec<String>>,
        lists: RefCell<usize>,
    }

    impl T3 for Fake {
        fn show(&self, thread: &str) -> launch::Snapshot {
            self.shows.borrow_mut().push(thread.to_string());
            launch::Snapshot::Found(json!({ "thread": { "threadId": thread, "projectId": "p1", "updatedAt": "1" }, "messages": [] }))
        }
        fn list(&self, _project: &str) -> Option<Value> {
            *self.lists.borrow_mut() += 1;
            Some(json!(*self.lines.borrow()))
        }
    }

    fn line(id: &str, status: &str, updated: &str) -> Value {
        json!({ "threadId": id, "projectId": "p1", "status": status, "updatedAt": updated, "itemCount": 1 })
    }

    fn pass(threads: &mut Threads, t3: &Fake, ids: &[&str], done: bool) -> Vec<String> {
        let start = Instant::now();
        let mut shows = 0;
        ids.iter().map(|id| match threads.view(t3, id, done, start, &mut shows).0 {
            launch::Snapshot::Found(shown) => shown["thread"]["updatedAt"].as_str().unwrap_or_default().to_string(),
            launch::Snapshot::Missing => "missing".into(),
            launch::Snapshot::Unavailable => "unavailable".into(),
        }).collect()
    }

    #[test]
    fn a_thread_is_shown_again_only_when_the_listing_says_it_changed() {
        let t3 = Fake { lines: RefCell::new(vec![line("a", "completed", "1"), line("b", "running", "1")]), shows: RefCell::default(), lists: RefCell::default() };
        let mut threads = Threads::default();
        pass(&mut threads, &t3, &["a", "b"], false);
        assert_eq!(*t3.shows.borrow(), ["a", "b"]);
        // The project was first listed after "a" was shown, so that listing does not vouch for what was shown.
        t3.shows.borrow_mut().clear();
        pass(&mut threads, &t3, &["a", "b"], false);
        assert_eq!(*t3.shows.borrow(), ["a"]);
        t3.shows.borrow_mut().clear();
        *t3.lists.borrow_mut() = 0;
        // Nothing changed: one listing for the project, no show.
        pass(&mut threads, &t3, &["a", "b"], false);
        assert_eq!((t3.shows.borrow().len(), *t3.lists.borrow()), (0, 1));
        // A running thread is only touched: its new time is taken from the listing.
        *t3.lines.borrow_mut() = vec![line("a", "completed", "1"), line("b", "running", "2")];
        assert_eq!(pass(&mut threads, &t3, &["a", "b"], false), ["1", "2"]);
        assert!(t3.shows.borrow().is_empty());
        // A turn that ended is read again, and only that thread.
        *t3.lines.borrow_mut() = vec![line("a", "completed", "1"), line("b", "completed", "3")];
        pass(&mut threads, &t3, &["a", "b"], false);
        assert_eq!(*t3.shows.borrow(), ["b"]);
    }

    #[test]
    fn a_thread_is_reported_again_only_when_something_shown_of_it_changed() {
        let mut threads = Threads::default();
        let report = |status: &str, since: &str| json!({ "task_id": 1, "thread_id": "a", "status": status, "status_since": since });
        let none = HashSet::new();
        let first = report("working", "2026-12-28T10:00:05.000Z");
        assert_eq!(threads.news(vec![first.clone()], &none).len(), 1);
        threads.told(std::slice::from_ref(&first));
        // The same, and a running thread touched again within the minute.
        assert!(threads.news(vec![first.clone(), report("working", "2026-12-28T10:00:40.000Z")], &none).is_empty());
        assert_eq!(threads.news(vec![report("idle", "2026-12-28T10:00:40.000Z")], &none).len(), 1);
        // Told again after a while (sooner when its task is on screen), and after a message was sent to it.
        let age = |threads: &mut Threads, age: Duration| threads.reported.values_mut().for_each(|(_, at)| *at = Instant::now().checked_sub(age).unwrap());
        age(&mut threads, VIEWED_EVERY);
        assert!(threads.news(vec![first.clone()], &none).is_empty());
        assert_eq!(threads.news(vec![first.clone()], &HashSet::from([1])).len(), 1);
        age(&mut threads, SETTLED_EVERY);
        assert_eq!(threads.news(vec![first.clone()], &none).len(), 1);
        threads.told(std::slice::from_ref(&first));
        threads.forget("a");
        assert_eq!(threads.news(vec![first], &none).len(), 1);
    }

    #[test]
    fn a_running_thread_waiting_for_input_is_shown_again_when_touched() {
        let mut waiting = line("a", "running", "1");
        assert_eq!(signature(&waiting), signature(&line("a", "running", "2")));
        waiting["waitingForInput"] = json!(true);
        let mut later = waiting.clone();
        later["updatedAt"] = json!("2");
        assert_ne!(signature(&waiting), signature(&later));
    }

    #[test]
    fn finished_threads_cost_nothing_between_listings_and_are_shown_a_few_at_a_time() {
        let ids: Vec<String> = (0..SETTLED_PER_PASS + 5).map(|n| format!("t{n}")).collect();
        let ids: Vec<&str> = ids.iter().map(String::as_str).collect();
        let t3 = Fake { lines: RefCell::new(ids.iter().map(|id| line(id, "completed", "1")).collect()), shows: RefCell::default(), lists: RefCell::default() };
        let mut threads = Threads::default();
        pass(&mut threads, &t3, &ids, true);
        assert_eq!(t3.shows.borrow().len(), SETTLED_PER_PASS);
        pass(&mut threads, &t3, &ids, true);
        // The rest, and the first once more (its project was listed after it).
        assert_eq!(t3.shows.borrow().len(), ids.len() + 1);
        let lists = *t3.lists.borrow();
        pass(&mut threads, &t3, &ids, true);
        assert_eq!((t3.shows.borrow().len(), *t3.lists.borrow()), (ids.len() + 1, lists));
    }

    #[test]
    fn a_thread_that_left_the_listing_or_was_sent_a_message_is_shown_again() {
        let t3 = Fake { lines: RefCell::new(vec![line("a", "completed", "1")]), shows: RefCell::default(), lists: RefCell::default() };
        let mut threads = Threads::default();
        pass(&mut threads, &t3, &["a"], false);
        pass(&mut threads, &t3, &["a"], false);
        t3.shows.borrow_mut().clear();
        t3.lines.borrow_mut().clear();
        pass(&mut threads, &t3, &["a"], false);
        assert_eq!(t3.shows.borrow().len(), 1);
        pass(&mut threads, &t3, &["a"], false);
        assert_eq!(t3.shows.borrow().len(), 1);
        threads.forget("a");
        pass(&mut threads, &t3, &["a"], false);
        assert_eq!(t3.shows.borrow().len(), 2);
    }
}
