//! Notes written in pm, kept in step with `~/.pm/notes/` on this Mac, both ways. `pm agent` runs a sync every
//! little while; `pm note sync` runs one now.
//!
//! pm keeps the notes; each has a path in that folder and a version that goes up with every save. This side remembers, per
//! file, the version and content it last agreed on with pm (`~/.pm/pm-notes-sync.json`), so it can tell who changed what:
//!
//! - changed here only: sent to pm (with the version it started from, so a newer save there is never overwritten);
//! - changed in pm only: written here;
//! - changed on both sides: pm's version takes the file and yours is kept beside it as "Name (conflict YYYY-MM-DD).md";
//! - deleted on one side and untouched on the other: deleted on both. A deleted file you had edited comes back;
//! - moved in pm (retied to another client, project or task): moved here too, edits and all;
//! - renamed or moved here with its text unchanged: the same note moves in pm (a task tie stays when only the name changed). Renamed
//!   and edited at once, it looks like a delete and a new note.
//!
//! One file pm will not take (a name with `?`, a clash of names that differ only in case) or this side cannot read (over 1 MB, not
//! UTF-8) is left alone and reported as skipped; it never stops the other notes, and an unreadable file is never taken for a deleted one.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::api::Api;
use crate::out::code_of;

/// Today's date in UTC, "2026-12-09" (names conflict copies of notes).
pub fn today() -> String {
    chrono::Utc::now().format("%F").to_string()
}

/// Where the notes are kept on this Mac: `~/.pm/notes` (under PM_HOME when that is set).
pub fn folder() -> Result<PathBuf> {
    Ok(crate::config::home()?.join("notes"))
}
const MAX_FILE_BYTES: u64 = 1024 * 1024;

pub fn hash(content: &str) -> String {
    Sha256::digest(content.as_bytes()).iter().map(|byte| format!("{byte:02x}")).collect()
}

/// A note as pm lists it.
#[derive(Clone, Debug, PartialEq)]
pub struct RemoteNote {
    pub id: i64,
    pub path: String,
    pub version: i64,
    pub hash: String,
    pub deleted: bool,
}

/// What a sync needs from pm. The API answers it; the tests use a stand-in.
pub trait Remote {
    fn list(&self) -> Result<Vec<RemoteNote>>;
    fn content(&self, id: i64) -> Result<String>;
    fn create(&self, path: &str, content: &str) -> Result<RemoteNote>;
    /// None when the note moved on from `base` (or is gone) since.
    fn update(&self, id: i64, content: &str, base: i64) -> Result<Option<RemoteNote>>;
    /// False when the note moved on from `base` since.
    fn delete(&self, id: i64, base: i64) -> Result<bool>;
    /// Moves a note to `path` (its file was renamed or moved here). None when the note moved on from `base`, or `path` is not one pm takes.
    fn rename(&self, id: i64, path: &str, base: i64) -> Result<Option<RemoteNote>>;
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Synced {
    pub id: i64,
    pub version: i64,
    pub hash: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct State {
    /// The pm and the folder this state is for; a different one starts afresh.
    pub site: String,
    pub folder: String,
    pub files: BTreeMap<String, Synced>,
}

#[derive(Debug, Default, PartialEq)]
pub struct Report {
    pub sent: usize,
    pub received: usize,
    pub deleted_here: usize,
    pub deleted_there: usize,
    pub moved: usize,
    /// Files renamed or moved here, followed in pm as the same note.
    pub renamed: usize,
    pub conflicts: Vec<String>,
    /// Files left out of this sync, each with why. They come back every sync, so they do not count as a change.
    pub skipped: Vec<Skipped>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Skipped {
    pub path: String,
    pub reason: String,
}

impl Report {
    pub fn changed(&self) -> bool {
        self.sent + self.received + self.deleted_here + self.deleted_there + self.moved + self.renamed + self.conflicts.len() > 0
    }

    pub fn summary(&self) -> String {
        let mut parts = Vec::new();
        for (count, what) in [(self.sent, "sent to pm"), (self.received, "written here"), (self.deleted_there, "deleted in pm"), (self.deleted_here, "deleted here"), (self.moved, "moved here"), (self.renamed, "renamed in pm")] {
            if count > 0 {
                parts.push(format!("{count} {what}"));
            }
        }
        if !self.conflicts.is_empty() {
            parts.push(format!("{} changed on both sides (yours kept as {})", self.conflicts.len(), self.conflicts.join(", ")));
        }
        if !self.skipped.is_empty() {
            let names: Vec<&str> = self.skipped.iter().take(3).map(|item| item.path.as_str()).collect();
            let more = self.skipped.len().saturating_sub(3);
            parts.push(format!("{} not synced ({}{})", self.skipped.len(), names.join(", "), if more > 0 { format!(" and {more} more") } else { String::new() }));
        }
        if parts.is_empty() { "Notes are in step.".into() } else { format!("Notes: {}.", parts.join(", ")) }
    }
}

fn record(note: &RemoteNote) -> Synced {
    Synced { id: note.id, version: note.version, hash: note.hash.clone() }
}

/// What is in the notes folder: the markdown files pm can keep (relative path → content), and the ones it cannot read, with why.
#[derive(Debug, Default)]
pub struct Scan {
    pub files: BTreeMap<String, String>,
    pub unreadable: BTreeMap<String, String>,
}

/// Every markdown file in the folder (hidden folders skipped).
pub fn scan(root: &Path) -> Scan {
    let mut found = Scan::default();
    walk(root, root, &mut found);
    found
}

fn walk(directory: &Path, root: &Path, found: &mut Scan) {
    let Ok(entries) = fs::read_dir(directory) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        let Ok(metadata) = fs::metadata(&path) else { continue };
        if metadata.is_dir() {
            walk(&path, root, found);
        } else if metadata.is_file() && name.to_lowercase().ends_with(".md") {
            let relative = path.strip_prefix(root).unwrap_or(&path).to_string_lossy().replace('\\', "/");
            if metadata.len() > MAX_FILE_BYTES {
                found.unreadable.insert(relative, "it is over 1 MB".into());
            } else {
                match fs::read_to_string(&path) {
                    Ok(content) => { found.files.insert(relative, content); }
                    Err(_) => { found.unreadable.insert(relative, "it is not UTF-8 text".into()); }
                }
            }
        }
    }
}

fn write_file(root: &Path, relative: &str, content: &str) -> Result<()> {
    let full = root.join(relative);
    if let Some(parent) = full.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(&full, content).with_context(|| format!("could not write {}", full.display()))
}

fn remove_file(root: &Path, relative: &str) {
    let full = root.join(relative);
    let _ = fs::remove_file(&full);
    // Folders that are empty now, up to (not including) the notes folder itself.
    let mut parent = full.parent().map(Path::to_path_buf);
    while let Some(directory) = parent {
        if directory == root || fs::remove_dir(&directory).is_err() {
            break;
        }
        parent = directory.parent().map(Path::to_path_buf);
    }
}

/// "Name (conflict 2026-12-09).md" next to the file, or "… 2", "… 3" if that is taken.
pub fn conflict_path(relative: &str, day: &str, taken: &BTreeSet<String>) -> String {
    let stem = relative.strip_suffix(".md").or_else(|| relative.strip_suffix(".MD")).unwrap_or(relative);
    let mut candidate = format!("{stem} (conflict {day}).md");
    let mut index = 2;
    while taken.contains(&candidate.to_lowercase()) {
        candidate = format!("{stem} (conflict {day} {index}).md");
        index += 1;
    }
    candidate
}

/// Whether an error is about one file (pm will not take it, or it changed meanwhile) and so leaves the rest of the sync alone.
/// Being offline, signed out or a failing server stops the whole sync instead.
fn about_one_file(error: &anyhow::Error) -> bool {
    matches!(code_of(error), "invalid_input" | "conflict" | "not_found")
}

/// Files that were renamed or moved here with their text unchanged: gone from the path the last sync left them at, and a new file
/// with the same text beside it. The same note is moved in pm, so its task, its follow-up and its id stay; they would be lost if it were
/// taken for a delete and a new note.
fn follow_renames(remote: &dyn Remote, state: &mut State, remote_notes: &mut BTreeMap<String, RemoteNote>, scan: &Scan) -> Result<usize> {
    let gone: Vec<(String, Synced)> = state.files.iter()
        .filter(|(path, _)| !scan.files.contains_key(*path) && !scan.unreadable.contains_key(*path))
        .filter(|(path, known)| remote_notes.get(*path).is_some_and(|note| !note.deleted && note.id == known.id && note.hash == known.hash))
        .map(|(path, known)| (path.clone(), known.clone()))
        .collect();
    let mut fresh: Vec<(String, String)> = scan.files.iter()
        .filter(|(path, _)| !state.files.contains_key(*path) && !remote_notes.contains_key(*path))
        .map(|(path, content)| (path.clone(), hash(content)))
        .collect();
    let mut renamed = 0;
    for (from, known) in gone {
        let Some(at) = fresh.iter().position(|(_, text)| *text == known.hash) else { continue };
        let to = fresh[at].0.clone();
        let version = remote_notes[&from].version;
        match remote.rename(known.id, &to, version) {
            Ok(Some(saved)) => {
                fresh.remove(at);
                state.files.remove(&from);
                state.files.insert(to.clone(), record(&saved));
                remote_notes.remove(&from);
                remote_notes.insert(to, saved);
                renamed += 1;
            }
            Ok(None) => {}
            Err(error) if about_one_file(&error) => {}
            Err(error) => return Err(error),
        }
    }
    Ok(renamed)
}

/// One sync of `root` (`~/.pm/notes`) with pm. `day` names conflict copies.
pub fn sync(remote: &dyn Remote, root: &Path, state: &mut State, day: &str) -> Result<Report> {
    let mut report = Report::default();
    let mut remote_notes: BTreeMap<String, RemoteNote> = remote.list()?.into_iter().map(|note| (note.path.clone(), note)).collect();
    // A folder that has gone (a drive not mounted, iCloud not synced yet) is not "you deleted every note".
    if !root.is_dir() {
        if !state.files.is_empty() {
            anyhow::bail!("{} is missing, so nothing was synced", root.display());
        }
        fs::create_dir_all(root).with_context(|| format!("could not create {}", root.display()))?;
    }
    report.moved = move_files(root, state, &remote_notes);
    let mut found = scan(root);
    let known: BTreeSet<String> = state.files.keys().cloned().chain(remote_notes.values().filter(|note| !note.deleted).map(|note| note.path.clone())).collect();
    spell_folders(root, &mut found.files, &known);
    report.renamed = follow_renames(remote, state, &mut remote_notes, &found)?;
    let unreadable = found.unreadable;
    let local = found.files;
    report.skipped = unreadable.iter().map(|(path, why)| Skipped { path: path.clone(), reason: format!("{why}, so pm leaves it alone") }).collect();
    let mut taken: BTreeSet<String> = local.keys().chain(remote_notes.keys()).map(|path| path.to_lowercase()).collect();
    let paths: BTreeSet<String> = local.keys().chain(remote_notes.keys()).chain(state.files.keys()).cloned().collect();
    let mut failed = Vec::new();

    let mut one = |path: &str| -> Result<()> {
        // A file this side cannot read is not a file that was deleted.
        if unreadable.contains_key(path) {
            return Ok(());
        }
        let known = state.files.get(path).cloned();
        let there = remote_notes.get(path).filter(|note| !note.deleted);
        let here = local.get(path);
        match (here, there) {
            (Some(content), Some(note)) => {
                let local_hash = hash(content);
                if local_hash == note.hash {
                    state.files.insert(path.to_string(), record(note));
                    return Ok(());
                }
                // Who changed it is told by content: a move or retie in pm bumps the version but changes nothing here.
                let changed_here = known.as_ref().is_none_or(|known| known.hash != local_hash);
                let changed_there = known.as_ref().is_none_or(|known| known.hash != note.hash);
                // When pm moved on since the list, the update is refused and it is treated as changed on both sides below.
                if changed_here && !changed_there && let Some(saved) = remote.update(note.id, content, note.version)? {
                    state.files.insert(path.to_string(), record(&saved));
                    report.sent += 1;
                    return Ok(());
                }
                if changed_here {
                    // Both changed: pm's version takes the file; yours is kept as a new note beside it.
                    let copy = conflict_path(path, day, &taken);
                    taken.insert(copy.to_lowercase());
                    write_file(root, &copy, content)?;
                    let made = remote.create(&copy, content)?;
                    state.files.insert(copy.clone(), record(&made));
                    report.conflicts.push(copy);
                }
                let fresh = remote.content(note.id)?;
                write_file(root, path, &fresh)?;
                state.files.insert(path.to_string(), Synced { id: note.id, version: note.version, hash: hash(&fresh) });
                report.received += 1;
            }
            (Some(content), None) => {
                let deleted_there = remote_notes.get(path).is_some_and(|note| note.deleted);
                if deleted_there && known.as_ref().is_some_and(|known| known.hash == hash(content)) {
                    remove_file(root, path);
                    state.files.remove(path);
                    report.deleted_here += 1;
                } else {
                    // A new file, or one you edited after it was deleted in pm: it becomes (or is again) a note.
                    let made = remote.create(path, content)?;
                    state.files.insert(path.to_string(), record(&made));
                    report.sent += 1;
                }
            }
            (None, Some(note)) => {
                if known.as_ref().is_some_and(|known| known.id == note.id && known.hash == note.hash) {
                    // Deleted here, untouched in pm since.
                    if remote.delete(note.id, note.version)? {
                        state.files.remove(path);
                        report.deleted_there += 1;
                        return Ok(());
                    }
                }
                // New in pm, or changed there after you deleted it here: pm's version comes back.
                let fresh = remote.content(note.id)?;
                write_file(root, path, &fresh)?;
                state.files.insert(path.to_string(), Synced { id: note.id, version: note.version, hash: hash(&fresh) });
                report.received += 1;
            }
            (None, None) => {
                state.files.remove(path);
            }
        }
        Ok(())
    };
    for path in &paths {
        // One file pm turns away must not hold up the others.
        if let Err(error) = one(path) {
            if !about_one_file(&error) {
                return Err(error);
            }
            failed.push(Skipped { path: path.clone(), reason: format!("{error:#}") });
        }
    }
    report.skipped.extend(failed);
    Ok(report)
}

/// Notes pm moved since the last sync (a new tie, a new name): their files move too, so they are not taken for a deleted
/// note and a new one. A file already at the new place is left for the sync to sort out.
fn move_files(root: &Path, state: &mut State, remote: &BTreeMap<String, RemoteNote>) -> usize {
    let mut moved = 0;
    let by_id: BTreeMap<i64, &RemoteNote> = remote.values().filter(|note| !note.deleted).map(|note| (note.id, note)).collect();
    let moves: Vec<(String, String)> = state.files.iter()
        .filter_map(|(path, known)| by_id.get(&known.id).filter(|note| &note.path != path).map(|note| (path.clone(), note.path.clone())))
        .collect();
    for (from, to) in moves {
        let (old, new) = (root.join(&from), root.join(&to));
        // On a disk that ignores case (the Mac's), a rename of the letters' case finds the file itself at the new name.
        let same = same_file(&old, &new);
        if !old.is_file() || (new.exists() && !same) {
            continue;
        }
        if let Some(parent) = new.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if fs::rename(&old, &new).is_ok() {
            if !same {
                remove_file(root, &from); // tidies the folders it left empty
            }
            if let Some(known) = state.files.remove(&from) {
                state.files.insert(to, known);
            }
            moved += 1;
        }
    }
    moved
}

/// Whether two paths are one file on this disk.
fn same_file(one: &Path, other: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    matches!((fs::metadata(one), fs::metadata(other)), (Ok(a), Ok(b)) if a.dev() == b.dev() && a.ino() == b.ino())
}

/// A folder whose letters' case differs on a disk that ignores case is the same folder: list its files under pm's spelling, or
/// each would be taken for a new note beside a deleted one. A file's own name is left as found (that is a rename).
fn spell_folders(root: &Path, files: &mut BTreeMap<String, String>, known: &BTreeSet<String>) {
    let name = |path: &str| path.rsplit('/').next().unwrap_or(path).to_string();
    let respelled: Vec<(String, String)> = known.iter()
        .filter(|path| !files.contains_key(*path))
        .filter_map(|path| {
            let found = files.keys().find(|found| !known.contains(*found) && found.to_lowercase() == path.to_lowercase()
                && name(found) == name(path) && same_file(&root.join(found), &root.join(path)))?;
            Some((found.clone(), path.clone()))
        })
        .collect();
    for (found, path) in respelled {
        if let Some(content) = files.remove(&found) {
            files.insert(path, content);
        }
    }
}

// ------------------------------------------------------------------------------------------------------------ the API

fn remote_note(value: &Value) -> Option<RemoteNote> {
    Some(RemoteNote {
        id: value["id"].as_i64()?,
        path: value["path"].as_str()?.to_string(),
        version: value["version"].as_i64()?,
        hash: value["hash"].as_str()?.to_string(),
        deleted: value["deleted"].as_bool().unwrap_or(false),
    })
}

impl Remote for Api {
    fn list(&self) -> Result<Vec<RemoteNote>> {
        let found = self.get("/notes/pm?deleted=true")?;
        Ok(found.as_array().map(|list| list.iter().filter_map(remote_note).collect()).unwrap_or_default())
    }

    fn content(&self, id: i64) -> Result<String> {
        Ok(self.get(&format!("/notes/pm/{id}"))?["content"].as_str().unwrap_or("").to_string())
    }

    fn create(&self, path: &str, content: &str) -> Result<RemoteNote> {
        let made = self.post("/notes/pm", &json!({ "path": path, "content": content }))?;
        remote_note(&made).context("pm did not return the new note")
    }

    fn update(&self, id: i64, content: &str, base: i64) -> Result<Option<RemoteNote>> {
        match self.put(&format!("/notes/pm/{id}"), &json!({ "content": content, "base_version": base })) {
            Ok(saved) => Ok(remote_note(&saved)),
            Err(error) if matches!(code_of(&error), "conflict" | "not_found") => Ok(None),
            Err(error) => Err(error),
        }
    }

    fn rename(&self, id: i64, path: &str, base: i64) -> Result<Option<RemoteNote>> {
        // `place`: a file moved to another folder is tied by its new folders, as one made there would be.
        match self.put(&format!("/notes/pm/{id}"), &json!({ "path": path, "place": true, "base_version": base })) {
            Ok(saved) => Ok(remote_note(&saved)),
            Err(error) if matches!(code_of(&error), "conflict" | "not_found" | "invalid_input") => Ok(None),
            Err(error) => Err(error),
        }
    }

    fn delete(&self, id: i64, base: i64) -> Result<bool> {
        match self.delete(&format!("/notes/pm/{id}?base_version={base}")) {
            Ok(_) => Ok(true),
            Err(error) if code_of(&error) == "conflict" => Ok(false),
            Err(error) if code_of(&error) == "not_found" => Ok(true),
            Err(error) => Err(error),
        }
    }
}

fn state_path() -> Result<PathBuf> {
    Ok(crate::config::home()?.join("pm-notes-sync.json"))
}

/// Whether the files in `root` are as `state` says the last sync left them: the same files with the same text. Then, with pm's notes
/// unchanged too, a sync has nothing to do and need not read pm's list.
pub fn in_step(root: &Path, state: &State) -> bool {
    if !root.is_dir() {
        return false;
    }
    let found = scan(root);
    // A file that cannot be read is not synced, so it is neither a difference nor a file the last sync should have had.
    let known = state.files.keys().filter(|path| !found.unreadable.contains_key(*path)).count();
    found.files.len() == known && found.files.iter().all(|(path, content)| state.files.get(path).is_some_and(|known| known.hash == hash(content)))
}

/// `in_step` for `~/.pm/notes/` and the state kept for the pm `api` talks to (false when there is none yet, or it is for another).
pub fn files_in_step(api: &Api) -> bool {
    let (Ok(root), Ok(file)) = (folder(), state_path()) else { return false };
    let Some(state) = fs::read_to_string(&file).ok().and_then(|text| serde_json::from_str::<State>(&text).ok()) else { return false };
    state.site == api.site() && state.folder == root.to_string_lossy() && in_step(&root, &state)
}

/// How often pm is told what it was already told.
const REPORT_EVERY: Duration = Duration::from_secs(5 * 60);

/// A look that found everything in step: pm is told again what it was last told (at most every five minutes), so its "last synced" stays current.
pub fn tell_in_step(api: &Api) {
    let mut last = LAST_TOLD.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let Some((text, at)) = last.as_mut() else { return };
    if at.elapsed() < REPORT_EVERY {
        return;
    }
    if let Ok(payload) = serde_json::from_str::<Value>(text) && api.post("/notes/sync/report", &payload).is_ok() {
        *at = Instant::now();
    }
}

/// What was last told to pm, and when, so an unchanged "all in step" is not repeated every few seconds.
static LAST_TOLD: Mutex<Option<(String, Instant)>> = Mutex::new(None);

/// What pm is told after a sync, so the Mac, iPhone and iPad apps and the web app can show it: how it went, and which version
/// of each note the files here have (a note that is behind it is "waiting" for the next sync).
fn told_payload(result: &Result<Report>, state: &State) -> Value {
    match result {
        Ok(report) => json!({
            "ok": true, "host": crate::agent::hostname(), "summary": report.summary(), "sent": report.sent, "received": report.received,
            "conflicts": report.conflicts,
            "skipped": report.skipped.iter().map(|item| json!({ "path": item.path, "reason": item.reason })).collect::<Vec<_>>(),
            "synced": state.files.values().map(|file| (file.id.to_string(), file.version)).collect::<BTreeMap<_, _>>(),
        }),
        Err(error) => json!({ "ok": false, "host": crate::agent::hostname(), "error": format!("{error:#}") }),
    }
}

/// Best effort: a pm that is down, or older than this, just doesn't hear about it. `force` tells it even when nothing changed.
fn tell_pm(api: &Api, result: &Result<Report>, state: &State, force: bool) {
    let payload = told_payload(result, state);
    let text = payload.to_string();
    let mut last = LAST_TOLD.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let fresh = last.as_ref().is_some_and(|(told, at)| *told == text && at.elapsed() < REPORT_EVERY);
    if fresh && !force {
        return;
    }
    if api.post("/notes/sync/report", &payload).is_ok() {
        *last = Some((text, Instant::now()));
    }
}

/// Syncs `~/.pm/notes/` with the pm `api` talks to, keeping what it agreed on in `~/.pm/pm-notes-sync.json`, and tells pm how it
/// went (`force`: even if that is what it was last told).
pub fn sync_folder(api: &Api, day: &str, force: bool) -> Result<Report> {
    // The agent's notes thread and a "Sync now" launch never sync at once.
    static SYNCING: Mutex<()> = Mutex::new(());
    let _syncing = SYNCING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    crate::config::ensure_home()?;
    let root = folder()?;
    let file = state_path()?;
    let mut state: State = fs::read_to_string(&file).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default();
    let (site, folder) = (api.site().to_string(), root.to_string_lossy().to_string());
    if state.site != site || state.folder != folder {
        state = State { site, folder, files: BTreeMap::new() };
    }
    let result = sync(api, &root, &mut state, day);
    // Whatever was agreed before an error is kept, so the next sync doesn't redo it.
    crate::config::ensure_home()?;
    fs::write(&file, serde_json::to_string_pretty(&state)?).with_context(|| format!("could not save {}", file.display()))?;
    tell_pm(api, &result, &state, force);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[derive(Default)]
    struct Fake {
        notes: RefCell<Vec<(RemoteNote, String)>>,
        /// Paths pm turns away, as one with a `?` in its name.
        refuse: RefCell<Vec<String>>,
    }

    impl Fake {
        fn put(&self, path: &str, content: &str) -> i64 {
            let mut notes = self.notes.borrow_mut();
            let id = notes.len() as i64 + 1;
            notes.push((RemoteNote { id, path: path.into(), version: 1, hash: hash(content), deleted: false }, content.into()));
            id
        }
        fn edit(&self, id: i64, content: &str) {
            let mut notes = self.notes.borrow_mut();
            let (note, text) = notes.iter_mut().find(|(note, _)| note.id == id).unwrap();
            note.version += 1;
            note.hash = hash(content);
            *text = content.into();
        }
        fn text(&self, path: &str) -> Option<String> {
            self.notes.borrow().iter().find(|(note, _)| note.path == path && !note.deleted).map(|(_, text)| text.clone())
        }
    }

    impl Remote for Fake {
        fn list(&self) -> Result<Vec<RemoteNote>> {
            Ok(self.notes.borrow().iter().map(|(note, _)| note.clone()).collect())
        }
        fn content(&self, id: i64) -> Result<String> {
            Ok(self.notes.borrow().iter().find(|(note, _)| note.id == id).unwrap().1.clone())
        }
        fn create(&self, path: &str, content: &str) -> Result<RemoteNote> {
            if self.refuse.borrow().iter().any(|refused| refused == path) {
                return Err(crate::out::coded("invalid_input", "A note path is a relative .md file"));
            }
            let existing = self.notes.borrow().iter().position(|(note, _)| note.path == path);
            if let Some(index) = existing {
                let mut notes = self.notes.borrow_mut();
                let (note, text) = &mut notes[index];
                assert!(note.deleted, "created over a live note");
                note.deleted = false;
                note.version += 1;
                note.hash = hash(content);
                *text = content.into();
                return Ok(note.clone());
            }
            let id = self.put(path, content);
            Ok(self.notes.borrow()[id as usize - 1].0.clone())
        }
        fn update(&self, id: i64, content: &str, base: i64) -> Result<Option<RemoteNote>> {
            let version = self.notes.borrow().iter().find(|(note, _)| note.id == id).unwrap().0.version;
            if version != base {
                return Ok(None);
            }
            self.edit(id, content);
            Ok(self.notes.borrow().iter().find(|(note, _)| note.id == id).map(|(note, _)| note.clone()))
        }
        fn rename(&self, id: i64, path: &str, base: i64) -> Result<Option<RemoteNote>> {
            let mut notes = self.notes.borrow_mut();
            if notes.iter().any(|(note, _)| note.path == path) {
                return Ok(None);
            }
            let (note, _) = notes.iter_mut().find(|(note, _)| note.id == id).unwrap();
            if note.version != base {
                return Ok(None);
            }
            note.path = path.into();
            note.version += 1;
            Ok(Some(note.clone()))
        }
        fn delete(&self, id: i64, base: i64) -> Result<bool> {
            let mut notes = self.notes.borrow_mut();
            let (note, _) = notes.iter_mut().find(|(note, _)| note.id == id).unwrap();
            if note.version != base {
                return Ok(false);
            }
            note.deleted = true;
            note.version += 1;
            Ok(true)
        }
    }

    fn folder(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("pm-note-sync-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn read(root: &Path, path: &str) -> Option<String> {
        fs::read_to_string(root.join(path)).ok()
    }

    #[test]
    fn the_files_are_in_step_until_one_is_added_edited_or_removed() {
        let root = folder("in-step");
        let pm = Fake::default();
        let mut state = State::default();
        // Nothing synced yet, and a file waiting to go: not in step.
        fs::write(root.join("Idea.md"), "# Idea").unwrap();
        pm.put("Acme/Kickoff.md", "# Kickoff");
        assert!(!in_step(&root, &state));
        sync(&pm, &root, &mut state, "2026-12-09").unwrap();
        assert!(in_step(&root, &state));
        // An edit, a new file, a removed file and a missing folder each say it is not.
        fs::write(root.join("Idea.md"), "# Idea, edited").unwrap();
        assert!(!in_step(&root, &state));
        sync(&pm, &root, &mut state, "2026-12-09").unwrap();
        assert!(in_step(&root, &state));
        fs::write(root.join("New.md"), "new").unwrap();
        assert!(!in_step(&root, &state));
        fs::remove_file(root.join("New.md")).unwrap();
        fs::remove_file(root.join("Idea.md")).unwrap();
        assert!(!in_step(&root, &state));
        assert!(!in_step(&root.join("gone"), &state));
    }

    #[test]
    fn notes_flow_both_ways_and_deletes_follow() {
        let root = folder("flow");
        let pm = Fake::default();
        let mut state = State::default();
        let kickoff = pm.put("Acme/Kickoff.md", "# Kickoff");
        fs::write(root.join("Idea.md"), "# Idea").unwrap();
        let first = sync(&pm, &root, &mut state, "2026-12-09").unwrap();
        assert_eq!((first.sent, first.received), (1, 1));
        assert_eq!(read(&root, "Acme/Kickoff.md").as_deref(), Some("# Kickoff"));
        assert_eq!(pm.text("Idea.md").as_deref(), Some("# Idea"));
        assert!(!sync(&pm, &root, &mut state, "2026-12-09").unwrap().changed());

        // Edited in pm, then here.
        pm.edit(kickoff, "# Kickoff\n\n- call");
        assert_eq!(sync(&pm, &root, &mut state, "d").unwrap().received, 1);
        fs::write(root.join("Acme/Kickoff.md"), "# Kickoff\n\n- call\n- quote").unwrap();
        assert_eq!(sync(&pm, &root, &mut state, "d").unwrap().sent, 1);
        assert_eq!(pm.text("Acme/Kickoff.md").as_deref(), Some("# Kickoff\n\n- call\n- quote"));

        // Deleted here: deleted in pm. Deleted in pm: deleted here, and its empty folder goes.
        fs::remove_file(root.join("Idea.md")).unwrap();
        assert_eq!(sync(&pm, &root, &mut state, "d").unwrap().deleted_there, 1);
        assert_eq!(pm.text("Idea.md"), None);
        pm.delete(kickoff, pm.list().unwrap()[0].version).unwrap();
        assert_eq!(sync(&pm, &root, &mut state, "d").unwrap().deleted_here, 1);
        assert!(!root.join("Acme").exists());
        assert!(state.files.is_empty());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_note_changed_on_both_sides_keeps_both_versions() {
        let root = folder("conflict");
        let pm = Fake::default();
        let mut state = State::default();
        let id = pm.put("Plan.md", "one");
        sync(&pm, &root, &mut state, "2026-12-09").unwrap();
        pm.edit(id, "theirs");
        fs::write(root.join("Plan.md"), "mine").unwrap();
        let report = sync(&pm, &root, &mut state, "2026-12-09").unwrap();
        assert_eq!(report.conflicts, ["Plan (conflict 2026-12-09).md"]);
        assert_eq!(read(&root, "Plan.md").as_deref(), Some("theirs"));
        assert_eq!(read(&root, "Plan (conflict 2026-12-09).md").as_deref(), Some("mine"));
        assert_eq!(pm.text("Plan (conflict 2026-12-09).md").as_deref(), Some("mine"));
        assert!(!sync(&pm, &root, &mut state, "2026-12-09").unwrap().changed());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_note_moved_in_pm_moves_here_with_your_edits() {
        let root = folder("moved");
        let pm = Fake::default();
        let mut state = State::default();
        let id = pm.put("Acme/Plan.md", "one");
        sync(&pm, &root, &mut state, "d").unwrap();
        fs::write(root.join("Acme/Plan.md"), "one, edited here").unwrap();
        {
            let mut notes = pm.notes.borrow_mut();
            let note = &mut notes[id as usize - 1].0;
            note.path = "Acme/Site/SDC-1 Plan.md".into();
            note.version += 1;
        }
        let report = sync(&pm, &root, &mut state, "d").unwrap();
        assert_eq!((report.moved, report.sent, report.conflicts.len()), (1, 1, 0));
        assert_eq!(read(&root, "Acme/Site/SDC-1 Plan.md").as_deref(), Some("one, edited here"));
        assert!(!root.join("Acme/Plan.md").exists());
        assert_eq!(pm.text("Acme/Site/SDC-1 Plan.md").as_deref(), Some("one, edited here"));
        assert!(!sync(&pm, &root, &mut state, "d").unwrap().changed());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_change_of_letter_case_keeps_the_note_and_your_edits() {
        for to in ["Acme/Kickoff.md", "acme/kickoff.md"] {
            let pm = Fake::default();
            let id = pm.put("Acme/kickoff.md", "one");
            let root = folder(if to.starts_with('A') { "case-name" } else { "case-folder" });
            let mut state = State::default();
            sync(&pm, &root, &mut state, "2026-12-09").unwrap();
            pm.notes.borrow_mut()[id as usize - 1].0.path = to.into();
            pm.notes.borrow_mut()[id as usize - 1].0.version += 1;
            fs::write(root.join("Acme/kickoff.md"), "mine").unwrap();
            for _ in 0..3 {
                let report = sync(&pm, &root, &mut state, "2026-12-09").unwrap();
                assert_eq!((report.deleted_there, report.deleted_here, report.conflicts.len(), report.skipped.len()), (0, 0, 0, 0), "{to}: {report:?}");
            }
            assert_eq!(pm.text(to).as_deref(), Some("mine"), "{to}");
            assert_eq!(pm.notes.borrow().len(), 1);
        }
    }

    #[test]
    fn a_missing_folder_is_not_taken_as_every_note_deleted() {
        let root = folder("missing");
        let pm = Fake::default();
        let mut state = State::default();
        pm.put("A.md", "a");
        sync(&pm, &root, &mut state, "d").unwrap();
        fs::remove_dir_all(&root).unwrap();
        assert!(sync(&pm, &root, &mut state, "d").is_err());
        assert_eq!(pm.text("A.md").as_deref(), Some("a"));
    }

    #[test]
    fn one_file_pm_turns_away_does_not_stop_the_others() {
        let root = folder("refused");
        let pm = Fake::default();
        let mut state = State::default();
        fs::write(root.join("A first.md"), "a").unwrap();
        fs::write(root.join("What's next?.md"), "b").unwrap();
        fs::write(root.join("Z last.md"), "z").unwrap();
        pm.refuse.borrow_mut().push("What's next?.md".into());
        let report = sync(&pm, &root, &mut state, "d").unwrap();
        assert_eq!(report.sent, 2);
        assert_eq!(report.skipped.len(), 1);
        assert_eq!(report.skipped[0].path, "What's next?.md");
        assert_eq!(pm.text("Z last.md").as_deref(), Some("z"));
        // It is still the only thing left over, and said again each time.
        assert_eq!(sync(&pm, &root, &mut state, "d").unwrap().skipped.len(), 1);
        assert!(report.summary().contains("1 not synced (What's next?.md)"));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_file_that_cannot_be_read_is_not_a_deleted_note() {
        let root = folder("unreadable");
        let pm = Fake::default();
        let mut state = State::default();
        fs::write(root.join("Plan.md"), "one").unwrap();
        sync(&pm, &root, &mut state, "d").unwrap();
        // Saved again as something that is not UTF-8 text.
        fs::write(root.join("Plan.md"), [0xff, 0xfe, 0x00, 0x61]).unwrap();
        let report = sync(&pm, &root, &mut state, "d").unwrap();
        assert_eq!((report.deleted_there, report.skipped.len()), (0, 1));
        assert_eq!(pm.text("Plan.md").as_deref(), Some("one"));
        assert!(in_step(&root, &state));
        // Readable again: it is an edit like any other.
        fs::write(root.join("Plan.md"), "two").unwrap();
        assert_eq!(sync(&pm, &root, &mut state, "d").unwrap().sent, 1);
        assert_eq!(pm.text("Plan.md").as_deref(), Some("two"));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_file_renamed_here_is_the_same_note_in_pm() {
        let root = folder("renamed");
        let pm = Fake::default();
        let mut state = State::default();
        let id = pm.put("Acme/Untitled.md", "# Kickoff\n\n- call");
        sync(&pm, &root, &mut state, "d").unwrap();
        fs::rename(root.join("Acme/Untitled.md"), root.join("Acme/Kickoff.md")).unwrap();
        let report = sync(&pm, &root, &mut state, "d").unwrap();
        assert_eq!((report.renamed, report.sent, report.deleted_there), (1, 0, 0));
        let listed = pm.list().unwrap();
        assert_eq!(listed.len(), 1, "no second note");
        assert_eq!((listed[0].id, listed[0].path.as_str()), (id, "Acme/Kickoff.md"));
        assert!(!sync(&pm, &root, &mut state, "d").unwrap().changed());
        // Renamed and edited at once cannot be told from a new note: it is a delete and a new note, as before.
        fs::write(root.join("Acme/Kickoff.md"), "# Kickoff\n\n- call\n- quote").unwrap();
        sync(&pm, &root, &mut state, "d").unwrap();
        fs::rename(root.join("Acme/Kickoff.md"), root.join("Acme/Other.md")).unwrap();
        fs::write(root.join("Acme/Other.md"), "# Other").unwrap();
        let report = sync(&pm, &root, &mut state, "d").unwrap();
        assert_eq!((report.renamed, report.sent, report.deleted_there), (0, 1, 1));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn conflict_copies_get_a_free_name() {
        let taken: BTreeSet<String> = ["a/plan (conflict d).md".to_string()].into();
        assert_eq!(conflict_path("a/Plan.md", "d", &BTreeSet::new()), "a/Plan (conflict d).md");
        assert_eq!(conflict_path("a/Plan.md", "d", &taken), "a/Plan (conflict d 2).md");
    }

    #[test]
    fn pm_is_told_which_version_of_each_note_the_files_have() {
        let mut state = State::default();
        state.files.insert("Acme/A.md".into(), Synced { id: 3, version: 5, hash: "x".into() });
        let told = told_payload(&Ok(Report { sent: 1, conflicts: vec!["A (conflict 2026-12-09).md".into()], ..Report::default() }), &state);
        assert_eq!((told["ok"].as_bool(), told["synced"]["3"].as_i64(), told["sent"].as_i64()), (Some(true), Some(5), Some(1)));
        assert_eq!(told["conflicts"][0], "A (conflict 2026-12-09).md");
        // A failed sync says what went wrong and nothing about the files.
        let failed = told_payload(&Err(anyhow::anyhow!("the folder is missing")), &state);
        assert_eq!((failed["ok"].as_bool(), failed["error"].as_str()), (Some(false), Some("the folder is missing")));
        assert!(failed.get("synced").is_none());
    }
}
