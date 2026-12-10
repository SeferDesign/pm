//! Sends your notes folder to a pm that cannot read it (the cloud one). The folder stays the source of truth: every push is
//! the whole folder's markdown files, and the API makes its copy match. `pm agent` does this on its own, when the notes
//! change; `pm notes push` does it now.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use anyhow::{Context, Result};
use serde_json::{Value, json};

use crate::api::Api;
use crate::config::Config;

/// The same limits the API enforces, so a file it would refuse is not sent.
const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
const MAX_FILES: usize = 5000;

pub struct Note {
    pub path: String,
    pub size: u64,
    /// Seconds since 1970 when the file last changed.
    pub modified: u64,
    full: PathBuf,
}

/// The notes folder: `PM_NOTES_DIR`, else `pm config --notes`.
pub fn folder(config: &Config) -> Option<PathBuf> {
    config.notes_dir().map(PathBuf::from).filter(|path| path.is_dir())
}

/// Every markdown file under `root`, hidden and `archive` folders skipped (the API ignores them too), sorted by path.
pub fn collect(root: &Path) -> Vec<Note> {
    let mut notes = Vec::new();
    walk(root, root, &mut notes);
    notes.sort_by(|left, right| left.path.cmp(&right.path));
    notes.truncate(MAX_FILES);
    notes
}

fn walk(directory: &Path, root: &Path, notes: &mut Vec<Note>) {
    let Ok(entries) = fs::read_dir(directory) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        let Ok(metadata) = fs::metadata(&path) else { continue };
        if metadata.is_dir() {
            // pm's own notes travel by themselves (pm_notes.rs), not with the folder.
            let own = directory == root && name.eq_ignore_ascii_case(crate::pm_notes::FOLDER);
            if !name.eq_ignore_ascii_case("archive") && !own {
                walk(&path, root, notes);
            }
        } else if metadata.is_file() && name.to_lowercase().ends_with(".md") && metadata.len() <= MAX_FILE_BYTES {
            let relative = path.strip_prefix(root).unwrap_or(&path).to_string_lossy().replace('\\', "/");
            let modified = metadata.modified().ok().and_then(|time| time.duration_since(UNIX_EPOCH).ok()).map_or(0, |time| time.as_secs());
            notes.push(Note { path: relative, size: metadata.len(), modified, full: path });
        }
    }
}

/// A short text that changes whenever a file is added, removed, edited or renamed, so nothing is sent when nothing changed.
pub fn fingerprint(notes: &[Note]) -> String {
    notes.iter().map(|note| format!("{}:{}:{}", note.path, note.size, note.modified)).collect::<Vec<_>>().join("|")
}

/// Sends the folder. Returns the API's answer ({ written, removed, files, ... }).
pub fn push(api: &Api, root: &Path, notes: &[Note]) -> Result<Value> {
    let mut files = Vec::with_capacity(notes.len());
    for note in notes {
        // A file that vanished or is not text between listing and reading is just left out.
        let Ok(content) = fs::read_to_string(&note.full) else { continue };
        let modified = chrono_free_iso(note.modified);
        files.push(json!({ "path": note.path, "content": content, "modified": modified }));
    }
    let body = json!({ "root": root.to_string_lossy(), "files": files });
    api.put("/notes/snapshot", &body).context("could not send the notes")
}

/// Whether this pm wants the files sent (a cloud one does; the local stack reads the folder itself).
pub fn wanted(api: &Api) -> bool {
    api.get("/session").map(|session| session["notes_from_agent"].as_bool() == Some(true)).unwrap_or(false)
}

/// Today's date in UTC, "2026-12-09" (names conflict copies of notes).
pub fn today() -> String {
    let now = std::time::SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_secs());
    chrono_free_iso(now)[..10].to_string()
}

/// "2026-01-02T03:04:05Z" from seconds since 1970, without a date library.
fn chrono_free_iso(seconds: u64) -> String {
    let days = (seconds / 86_400) as i64;
    let rest = seconds % 86_400;
    // Civil date from days since 1970 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if month <= 2 { year + 1 } else { year };
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z", rest / 3600, rest % 3600 / 60, rest % 60)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn times_are_written_as_iso() {
        assert_eq!(chrono_free_iso(0), "1970-01-01T00:00:00Z");
        assert_eq!(chrono_free_iso(1_767_323_045), "2026-01-02T03:04:05Z");
        assert_eq!(chrono_free_iso(951_782_400), "2000-02-29T00:00:00Z");
    }

    #[test]
    fn only_visible_markdown_is_collected_and_the_fingerprint_notices_changes() {
        let root = std::env::temp_dir().join(format!("pm-notes-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("Acme/archive")).unwrap();
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::write(root.join("Acme/index.md"), "# Acme").unwrap();
        fs::write(root.join("Acme/archive/old.md"), "old").unwrap();
        fs::write(root.join(".obsidian/x.md"), "hidden").unwrap();
        fs::write(root.join("Acme/image.png"), "png").unwrap();
        fs::write(root.join("Blue.md"), "# Blue").unwrap();
        fs::create_dir_all(root.join("pm notes")).unwrap();
        fs::write(root.join("pm notes/Mine.md"), "# Mine").unwrap();
        let notes = collect(&root);
        assert_eq!(notes.iter().map(|note| note.path.as_str()).collect::<Vec<_>>(), ["Acme/index.md", "Blue.md"]);
        let before = fingerprint(&notes);
        fs::write(root.join("Blue.md"), "# Blue, longer").unwrap();
        assert_ne!(before, fingerprint(&collect(&root)));
        fs::remove_dir_all(&root).unwrap();
    }
}
