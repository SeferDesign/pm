//! Updating pm's own apps from its repository on this Mac: check out main, pull, and `make install-mac` (the Mac app) or
//! `make install-iphone` (the iPhone and iPad apps, over the cable or Tailscale), then the `pm` command itself (`cargo install`, the
//! same as `npm run cli:install`), which the agent restarts into once it has reported. It is queued by the Mac and iPhone apps' "Update
//! available" (the repository is a setting, `pm_repo`) and runs here because only this Mac has the repository and the tools.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use anyhow::{Result, bail};

use super::{Reply, Waiting, expand_home, first_line, run_command, which};
use crate::out::coded;

/// How a repository that is not on main is dealt with: the person is asked, and the update is sent again with their answer.
pub enum Update {
    /// The repository is on this branch, not main. Nothing has been changed.
    NeedsSwitch(String),
    /// Checking out main, pulling and installing, with a thread of its own, so the agent goes on with other launches.
    Running(Waiting),
}

/// What `make` is asked for, by where the app is to go. Nothing else is ever run.
pub fn make_target(target: &str) -> Result<&'static str> {
    match target {
        "mac" => Ok("install-mac"),
        "iphone" => Ok("install-iphone"),
        other => bail!(coded("invalid_input", format!("an update goes to the mac or the iphone, not {other}"))),
    }
}

/// The steps, run from the repository. A step that fails stops the rest. The last installs the `pm` command (and so `pm agent`, which
/// the agent then restarts into), so it is never left behind the apps; a repository without `cli/` has nothing to install.
fn script(target: &str) -> Result<String> {
    Ok(format!("git checkout main && git pull --ff-only && make -C apple {} && {{ [ ! -f cli/Cargo.toml ] || cargo install --path cli --locked --force --quiet; }}", make_target(target)?))
}

/// The repository as a folder, checked to be pm's (it has the Apple app's Makefile).
fn folder(repo: &str) -> Result<PathBuf> {
    let path = expand_home(repo);
    if !path.is_dir() {
        bail!(coded("launch_failed", format!("{} is not a folder on this Mac. Change where pm's repository is in Settings", path.display())));
    }
    if !path.join(".git").exists() || !path.join("apple/Makefile").is_file() {
        bail!(coded("launch_failed", format!("{} is not pm's repository (it has no apple/Makefile). Change it in Settings", path.display())));
    }
    Ok(path)
}

fn git(path: &Path, args: &[&str]) -> Result<String> {
    let git = which("git").ok_or_else(|| coded("launch_failed", "git is not on PATH"))?;
    let ran = run_command(git, args, Some(path), None)?;
    if !ran.ok {
        bail!(coded("launch_failed", format!("git {} failed: {}", args.join(" "), first_line(&ran.stderr).unwrap_or("no output"))));
    }
    Ok(ran.stdout.trim().to_string())
}

/// Starts an update. `switch` says the person agreed to leave the branch the repository is on for main.
pub fn start(repo: &str, target: &str, switch: bool) -> Result<Update> {
    let script = script(target)?;
    let path = folder(repo)?;
    let branch = git(&path, &["rev-parse", "--abbrev-ref", "HEAD"])?;
    // Checking out main would carry changes along, and a build of them is not the update. Untracked files are not in the way.
    if !git(&path, &["status", "--porcelain", "--untracked-files=no"])?.is_empty() {
        bail!(coded("launch_failed", format!("{} has uncommitted changes. Commit or stash them, then update again", path.display())));
    }
    if branch != "main" && !switch {
        return Ok(Update::NeedsSwitch(branch));
    }
    let child = Command::new("/bin/sh").args(["-c", &script]).current_dir(&path)
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped())
        .spawn().map_err(|error| coded("launch_failed", format!("could not run the update: {error}")))?;
    let pid = child.id();
    let (sender, reply) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let result = child.wait_with_output().map_err(anyhow::Error::from).map(|output| {
            if output.status.success() {
                Reply { status: "completed".into(), reply: None, error: None }
            } else {
                let both = format!("{}\n{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
                Reply { status: "failed".into(), reply: None, error: Some(tail(&both)) }
            }
        });
        let _ = sender.send(result);
    });
    Ok(Update::Running(Waiting { pid, reply, steps: None }))
}

/// What a failed update said last, which is where the reason is: the last few lines, kept short.
fn tail(output: &str) -> String {
    let lines: Vec<&str> = output.lines().map(str::trim).filter(|line| !line.is_empty()).collect();
    let text = lines[lines.len().saturating_sub(5)..].join("\n");
    let skip = text.chars().count().saturating_sub(800);
    let text: String = text.chars().skip(skip).collect();
    if text.is_empty() { "the update failed without saying why".to_string() } else { text }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn run(dir: &Path, program: &str, args: &[&str]) {
        let ok = Command::new(program).args(args).current_dir(dir).env("GIT_AUTHOR_NAME", "t").env("GIT_AUTHOR_EMAIL", "t@example.com")
            .env("GIT_COMMITTER_NAME", "t").env("GIT_COMMITTER_EMAIL", "t@example.com").output().unwrap();
        assert!(ok.status.success(), "{program} {args:?}: {}", String::from_utf8_lossy(&ok.stderr));
    }

    /// A clone of a made-up pm repository whose `make install-mac` just says so, and whose origin has a newer commit.
    fn repo(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("pm-update-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let origin = root.join("origin");
        fs::create_dir_all(origin.join("apple")).unwrap();
        run(&origin, "git", &["init", "-q", "-b", "main"]);
        fs::write(origin.join("apple/Makefile"), "install-mac:\n\t@echo installed the mac app\n\ninstall-iphone:\n\t@echo no phone >&2; exit 3\n").unwrap();
        run(&origin, "git", &["add", "."]);
        run(&origin, "git", &["commit", "-q", "-m", "first"]);
        run(&root, "git", &["clone", "-q", "origin", "clone"]);
        fs::write(origin.join("newer"), "x").unwrap();
        run(&origin, "git", &["add", "."]);
        run(&origin, "git", &["commit", "-q", "-m", "second"]);
        root.join("clone")
    }

    fn finished(waiting: Waiting) -> Reply {
        waiting.reply.recv_timeout(std::time::Duration::from_secs(30)).unwrap().unwrap()
    }

    #[test]
    fn only_the_two_targets_are_made() {
        assert_eq!(make_target("mac").unwrap(), "install-mac");
        assert_eq!(make_target("iphone").unwrap(), "install-iphone");
        assert!(make_target("mac; rm -rf /").is_err());
        assert_eq!(script("iphone").unwrap(), "git checkout main && git pull --ff-only && make -C apple install-iphone && { [ ! -f cli/Cargo.toml ] || cargo install --path cli --locked --force --quiet; }");
    }

    #[test]
    fn a_folder_that_is_not_pm_is_refused() {
        let error = start("/nonexistent/pm", "mac", false).err().unwrap();
        assert!(format!("{error:#}").contains("not a folder"));
        let empty = std::env::temp_dir().join(format!("pm-update-empty-{}", std::process::id()));
        fs::create_dir_all(&empty).unwrap();
        let error = start(empty.to_str().unwrap(), "mac", false).err().unwrap();
        assert!(format!("{error:#}").contains("not pm's repository"));
        let _ = fs::remove_dir_all(&empty);
    }

    #[test]
    fn main_is_pulled_and_installed() {
        let clone = repo("main");
        let Update::Running(waiting) = start(clone.to_str().unwrap(), "mac", false).unwrap() else { panic!("it should run") };
        let reply = finished(waiting);
        assert_eq!((reply.status.as_str(), reply.error), ("completed", None));
        // The pull brought the newer commit.
        assert!(clone.join("newer").is_file());
        let _ = fs::remove_dir_all(clone.parent().unwrap());
    }

    #[test]
    fn another_branch_asks_first_and_is_left_alone_until_the_person_agrees() {
        let clone = repo("branch");
        run(&clone, "git", &["checkout", "-q", "-b", "feature"]);
        let Update::NeedsSwitch(branch) = start(clone.to_str().unwrap(), "mac", false).unwrap() else { panic!("it should ask") };
        assert_eq!(branch, "feature");
        assert_eq!(git(&clone, &["rev-parse", "--abbrev-ref", "HEAD"]).unwrap(), "feature");
        let Update::Running(waiting) = start(clone.to_str().unwrap(), "mac", true).unwrap() else { panic!("it should run") };
        assert_eq!(finished(waiting).status, "completed");
        assert_eq!(git(&clone, &["rev-parse", "--abbrev-ref", "HEAD"]).unwrap(), "main");
        let _ = fs::remove_dir_all(clone.parent().unwrap());
    }

    #[test]
    fn uncommitted_changes_stop_an_update_and_a_failed_install_says_why() {
        let clone = repo("dirty");
        fs::write(clone.join("apple/Makefile"), "changed").unwrap();
        let error = start(clone.to_str().unwrap(), "mac", true).err().unwrap();
        assert!(format!("{error:#}").contains("uncommitted changes"));
        run(&clone, "git", &["checkout", "-q", "apple/Makefile"]);
        let Update::Running(waiting) = start(clone.to_str().unwrap(), "iphone", false).unwrap() else { panic!("it should run") };
        let reply = finished(waiting);
        assert_eq!(reply.status, "failed");
        assert!(reply.error.unwrap().contains("no phone"));
        let _ = fs::remove_dir_all(clone.parent().unwrap());
    }

    #[test]
    fn what_a_failure_said_is_its_last_lines() {
        assert_eq!(tail("a\n\nb\n"), "a\nb");
        assert_eq!(tail("1\n2\n3\n4\n5\n6\n7"), "3\n4\n5\n6\n7");
        assert_eq!(tail("  \n"), "the update failed without saying why");
        assert_eq!(tail(&"x".repeat(2000)).len(), 800);
    }
}
