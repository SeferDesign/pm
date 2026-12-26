//! Notes written in pm and `~/.pm/notes/` are kept in step, both ways, on a thread of their own. It wakes when a file in the folder
//! changes (the system says so: nothing is polled) and when a claim says pm's notes moved. pm's side is not read unless its notes did,
//! or the files here did (an older pm does not say, and is read every time).

use std::path::Path;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::time::{Duration, Instant};

use notify::{EventKind, RecursiveMode, Watcher};

use crate::api::Api;
use crate::out::Out;
use crate::pm_notes;

/// With nothing said, the folder is still looked at this often: pm's "last synced" is kept current (`tell_in_step`), and a change
/// the system did not report is found.
const LOOK_EVERY: Duration = Duration::from_secs(60);
/// Changes come in bursts (an editor's save is several): wait this long for them to end.
const SETTLE: Duration = Duration::from_secs(1);
/// How long a failed sync is left before it is tried again.
const RETRY_AFTER: Duration = Duration::from_secs(30);

enum Wake {
    Files,
    /// What pm's notes are at, as a claim said.
    Version(Option<String>),
}

pub(super) struct Notes(Sender<Wake>);

impl Notes {
    pub(super) fn version(&self, seen: Option<String>) {
        let _ = self.0.send(Wake::Version(seen));
    }
}

/// Whether the notes need reading from pm: its notes changed since the last sync (or it cannot say), or the files here did.
fn notes_need_sync(seen: Option<&str>, synced: Option<&str>, files_in_step: bool) -> bool {
    seen.is_none() || seen != synced || !files_in_step
}

/// Starts keeping the notes in step with the pm `api` talks to, for as long as the agent runs. The first sync waits for `version`,
/// the first claim's answer.
pub(super) fn start(api: &Api, json: bool) -> Notes {
    let (sender, wakes) = channel();
    let files = sender.clone();
    let api = api.clone();
    std::thread::spawn(move || run(&api, &Out { json }, files, &wakes));
    Notes(sender)
}

/// Watches the notes folder, saying `Files` for anything that changes in it (not for what is only read).
fn watch(root: &Path, sender: Sender<Wake>) -> Option<notify::RecommendedWatcher> {
    std::fs::create_dir_all(root).ok()?;
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        if event.is_ok_and(|event| !matches!(event.kind, EventKind::Access(_))) {
            let _ = sender.send(Wake::Files);
        }
    }).ok()?;
    watcher.watch(&std::fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf()), RecursiveMode::Recursive).ok()?;
    Some(watcher)
}

fn run(api: &Api, out: &Out, files: Sender<Wake>, wakes: &Receiver<Wake>) {
    // Without a watcher the folder is looked at on the turn alone, so more often.
    let watcher = pm_notes::folder().ok().and_then(|root| watch(&root, files));
    let look_every = if watcher.is_some() { LOOK_EVERY } else { Duration::from_secs(10) };
    if watcher.is_none() {
        eprintln!("pm agent: could not watch the notes folder; looking every {} seconds", look_every.as_secs());
    }
    let Some(mut seen) = wakes.iter().find_map(|wake| match wake { Wake::Version(seen) => Some(seen), Wake::Files => None }) else { return };
    // What pm's notes were at when they were last read.
    let mut synced: Option<String> = None;
    let mut failed_at: Option<Instant> = None;
    let mut error = String::new();
    let mut skipped = String::new();
    loop {
        if failed_at.is_none_or(|at| at.elapsed() >= RETRY_AFTER) {
            if !notes_need_sync(seen.as_deref(), synced.as_deref(), pm_notes::files_in_step(api)) {
                pm_notes::tell_in_step(api);
            } else {
                match pm_notes::sync_folder(api, &pm_notes::today(), false) {
                    Ok(report) => {
                        error.clear();
                        failed_at = None;
                        synced = seen.clone();
                        if report.changed() {
                            out.say(report.summary());
                        }
                        // Files left out come back every sync: say so once, and again only when they change.
                        let left = report.skipped.iter().map(|item| format!("{} ({})", item.path, item.reason)).collect::<Vec<_>>().join("; ");
                        if left != skipped {
                            if !left.is_empty() {
                                eprintln!("pm agent: notes not synced: {left}");
                            }
                            skipped = left;
                        }
                    }
                    Err(failure) => {
                        failed_at = Some(Instant::now());
                        let message = format!("{failure:#}");
                        if message != error {
                            eprintln!("pm agent: could not sync pm notes: {message}");
                            error = message;
                        }
                    }
                }
            }
        }
        match wakes.recv_timeout(if failed_at.is_some() { RETRY_AFTER } else { look_every }) {
            Ok(wake) => {
                let mut next = Some(wake);
                while let Some(wake) = next {
                    if let Wake::Version(version) = wake {
                        seen = version;
                    }
                    next = wakes.recv_timeout(SETTLE).ok();
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_notes_are_read_only_when_pm_says_they_changed_or_the_files_did() {
        assert!(!notes_need_sync(Some("3.9"), Some("3.9"), true));
        assert!(notes_need_sync(Some("3.9"), Some("3.9"), false));
        assert!(notes_need_sync(Some("4.10"), Some("3.9"), true));
        assert!(notes_need_sync(Some("3.9"), None, true));
        assert!(notes_need_sync(None, None, true));
    }

    #[test]
    fn a_change_in_the_notes_folder_wakes_the_sync() {
        let root = std::env::temp_dir().join(format!("pm-watch-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let (sender, events) = channel();
        let _watcher = watch(&root, sender).unwrap();
        std::thread::sleep(Duration::from_millis(200));
        std::fs::write(root.join("note.md"), "hello").unwrap();
        assert!(matches!(events.recv_timeout(Duration::from_secs(5)), Ok(Wake::Files)));
        let _ = std::fs::remove_dir_all(&root);
    }
}
