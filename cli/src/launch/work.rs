//! What is on this Mac and not yet in pm: threads started outside pm (found by their branch, so a task can follow them), and
//! what a thread left in its worktree (files not committed, commits not pushed).

use super::*;

/// A thread nobody follows, from a project's listing.
#[derive(Debug, PartialEq, Eq, Clone)]
pub struct Stray {
    pub id: String,
    pub link: String,
    pub title: String,
    /// When T3 last touched it (ISO 8601): a thread that has not changed keeps the branch read the last time.
    pub updated: String,
}

/// The threads in a project's listing that nothing follows and that may be work on a task: not done or archived, not spawned off another
/// thread (that one is followed with its parent), and touched since `since` (seconds since 1970). Newest first, as T3 lists them.
pub fn stray_threads(listing: &Value, followed: &[String], since: i64) -> Vec<Stray> {
    listing.as_array().map(|threads| threads.iter().filter_map(|thread| {
        let id = thread["threadId"].as_str()?;
        if thread["settled"].as_bool() == Some(true) || thread["archived"].as_bool() == Some(true) || !thread["parentThreadId"].is_null() || followed.iter().any(|known| known == id) {
            return None;
        }
        let updated = thread["updatedAt"].as_str().unwrap_or_default();
        if crate::clock::epoch_of(updated).is_some_and(|at| at < since) {
            return None;
        }
        Some(Stray { id: id.to_string(), link: thread["link"].as_str().unwrap_or_default().to_string(), title: thread["title"].as_str().unwrap_or_default().to_string(), updated: updated.to_string() })
    }).collect()).unwrap_or_default()
}

/// A thread's own branch, from `t3 thread show --json`: not the default branch it may be working in, which names no task.
pub fn own_branch(shown: &Value) -> Option<String> {
    let thread = shown.get("thread").unwrap_or(shown);
    let branch = thread.get("branch").and_then(Value::as_str)?.trim();
    (!branch.is_empty() && !["main", "master", "trunk", "develop", "HEAD"].contains(&branch)).then(|| branch.to_string())
}

/// What a worktree holds that no one saved: files changed or new and not committed, and commits that are on no remote branch.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub struct WorkLeft {
    pub dirty: u32,
    pub unpushed: u32,
}

/// The files in `git status --porcelain`'s output.
pub fn changed_files(porcelain: &str) -> u32 {
    porcelain.lines().filter(|line| !line.trim().is_empty()).count() as u32
}

/// What a thread's worktree holds that is not saved. A worktree that is gone holds nothing. `pushed_elsewhere` is for a thread whose
/// pull request is merged or closed: its commits are not on any remote branch once the branch is deleted, but they are not lost, so
/// they are not counted. None when git cannot say (not a repository, not installed): what pm last knew stays.
///
/// Git is asked not to take its optional locks, so looking never makes the agent's own `git commit` wait or fail.
pub fn work_left(worktree: &Path, pushed_elsewhere: bool) -> Option<WorkLeft> {
    if !worktree.is_dir() {
        return Some(WorkLeft { dirty: 0, unpushed: 0 });
    }
    let git = |args: &[&str]| run_command("git", args, Some(worktree), None).ok().filter(|ran| ran.ok).map(|ran| ran.stdout);
    let dirty = changed_files(&git(&["--no-optional-locks", "status", "--porcelain"])?);
    let unpushed = if pushed_elsewhere { 0 } else { git(&["rev-list", "--count", "HEAD", "--not", "--remotes"])?.trim().parse().ok()? };
    Some(WorkLeft { dirty, unpushed })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strays_are_the_open_threads_nothing_follows() {
        let listing = json!([
            { "threadId": "a", "link": "l-a", "title": "Fix login", "updatedAt": "2026-12-16T10:00:00.000Z", "settled": false, "archived": false, "parentThreadId": null },
            { "threadId": "followed", "updatedAt": "2026-12-16T10:00:00.000Z", "parentThreadId": null },
            { "threadId": "done", "updatedAt": "2026-12-16T10:00:00.000Z", "settled": true, "parentThreadId": null },
            { "threadId": "archived", "updatedAt": "2026-12-16T10:00:00.000Z", "archived": true, "parentThreadId": null },
            { "threadId": "child", "updatedAt": "2026-12-16T10:00:00.000Z", "parentThreadId": "a" },
            { "threadId": "old", "updatedAt": "2026-01-01T10:00:00.000Z", "parentThreadId": null },
        ]);
        let since = crate::clock::epoch_of("2026-11-17T00:00:00Z").unwrap();
        let found = stray_threads(&listing, &["followed".to_string()], since);
        assert_eq!(found, vec![Stray { id: "a".into(), link: "l-a".into(), title: "Fix login".into(), updated: "2026-12-16T10:00:00.000Z".into() }]);
    }

    #[test]
    fn a_thread_on_the_default_branch_names_no_task() {
        assert_eq!(own_branch(&json!({ "thread": { "branch": "CU-86bd8_Fix-login" } })).as_deref(), Some("CU-86bd8_Fix-login"));
        assert_eq!(own_branch(&json!({ "thread": { "branch": "main" } })), None);
        assert_eq!(own_branch(&json!({ "thread": { "branch": null } })), None);
        assert_eq!(own_branch(&json!({ "thread": { "branch": "  " } })), None);
    }

    #[test]
    fn changed_files_counts_each_line_of_the_status() {
        assert_eq!(changed_files(""), 0);
        assert_eq!(changed_files(" M src/a.js\n?? notes.md\nA  b.js\n"), 3);
    }

    /// A real repository: one commit pushed to a "remote", then a commit and a new file that are not.
    #[test]
    fn a_worktree_says_what_it_holds_that_is_not_saved() {
        let root = std::env::temp_dir().join(format!("pm-work-left-{}", uuid::Uuid::new_v4()));
        let (remote, work, plain) = (root.join("remote.git"), root.join("work"), root.join("plain"));
        for dir in [&remote, &work, &plain] {
            std::fs::create_dir_all(dir).unwrap();
        }
        let run = |dir: &Path, args: &[&str]| {
            let ran = Command::new("git").args(args).current_dir(dir).env("GIT_AUTHOR_NAME", "t").env("GIT_AUTHOR_EMAIL", "t@example.com")
                .env("GIT_COMMITTER_NAME", "t").env("GIT_COMMITTER_EMAIL", "t@example.com").output().unwrap();
            assert!(ran.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&ran.stderr));
        };
        run(&remote, &["init", "--bare", "-b", "main"]);
        run(&work, &["init", "-b", "main"]);
        run(&work, &["remote", "add", "origin", remote.to_str().unwrap()]);
        std::fs::write(work.join("a.txt"), "one").unwrap();
        run(&work, &["add", "."]);
        run(&work, &["commit", "-m", "first"]);
        run(&work, &["push", "origin", "main"]);
        assert_eq!(work_left(&work, false), Some(WorkLeft { dirty: 0, unpushed: 0 }));
        std::fs::write(work.join("a.txt"), "two").unwrap();
        run(&work, &["commit", "-am", "second"]);
        std::fs::write(work.join("b.txt"), "new").unwrap();
        assert_eq!(work_left(&work, false), Some(WorkLeft { dirty: 1, unpushed: 1 }));
        // A merged pull request's commits are not lost, only no longer on a remote branch.
        assert_eq!(work_left(&work, true), Some(WorkLeft { dirty: 1, unpushed: 0 }));
        // A worktree that is gone holds nothing; a folder that is not a repository says nothing.
        assert_eq!(work_left(&root.join("gone"), false), Some(WorkLeft { dirty: 0, unpushed: 0 }));
        assert_eq!(work_left(&plain, false), None);
        std::fs::remove_dir_all(&root).ok();
    }
}
