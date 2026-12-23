//! Updating pm's own apps from its repository on this Mac: check out main, pull, and `make install-mac` (the Mac app) or
//! `make install-iphone` (the iPhone and iPad apps, over the cable or Tailscale), then the `pm` command itself (`cargo install`, the
//! same as `npm run cli:install`), which the agent restarts into once it has reported. It is queued by the Mac and iPhone apps' "Update
//! available" (the repository is a setting, `pm_repo`) and runs here because only this Mac has the repository and the tools.

use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use anyhow::{Result, bail};

use super::{Reply, Waiting, expand_home, first_line, run_command, which};
use crate::out::coded;

/// How a repository that is not on main is dealt with: the person is asked, and the update is sent again with their answer.
pub enum Update {
    /// The repository is on this branch, not main. Nothing has been changed.
    NeedsSwitch(String),
    /// Checking out main, pulling and installing, with a thread of its own, so the agent goes on with other launches.
    Running(Waiting, Progress),
}

/// Printed by the script as it reaches a step, for `Progress`.
const BUILD_MARK: &str = "@pm:build";
const COMMAND_MARK: &str = "@pm:command";

/// How long a build is taken to need when this Mac has not finished one yet.
const BUILD_SECONDS: u64 = 150;

#[derive(Clone, Copy, PartialEq, PartialOrd, Debug)]
pub enum Stage {
    Pull,
    Build,
    Install,
    Command,
}

impl Stage {
    pub fn text(self) -> &'static str {
        match self {
            Stage::Pull => "Pulling main…",
            Stage::Build => "Building PM…",
            Stage::Install => "Installing…",
            Stage::Command => "Updating the pm command…",
        }
    }
}

struct Reached {
    stage: Stage,
    since: Instant,
    /// How long the build took, once it has ended.
    built: Option<u64>,
}

/// How far a running update is. The steps say which part it is in; a build, which says nothing until it ends, fills its part of the bar
/// by the time the last one took on this Mac.
#[derive(Clone)]
pub struct Progress {
    reached: Arc<Mutex<Reached>>,
    expected: u64,
}

impl Progress {
    fn new(expected: u64) -> Progress {
        Progress { reached: Arc::new(Mutex::new(Reached { stage: Stage::Pull, since: Instant::now(), built: None })), expected: expected.max(1) }
    }

    /// Takes a line of the update's output, moving to the step it says has been reached. Never back: a second iPhone is built and
    /// installed with the bar where it is.
    fn read(&self, line: &str) {
        let stage = if line == BUILD_MARK {
            Stage::Build
        } else if line == COMMAND_MARK {
            Stage::Command
        } else if line.starts_with("Building ") && line.ends_with(": done") {
            // `run_quiet` (apple/scripts/quiet.sh) says when the build ends.
            Stage::Install
        } else {
            return;
        };
        let mut reached = self.reached.lock().unwrap_or_else(|error| error.into_inner());
        if stage <= reached.stage {
            return;
        }
        if reached.stage == Stage::Build && stage == Stage::Install {
            reached.built = Some(reached.since.elapsed().as_secs());
        }
        reached.stage = stage;
        reached.since = Instant::now();
    }

    /// The step it is on and how much of the whole is done, from 0 to 1.
    pub fn now(&self) -> (Stage, f64) {
        let reached = self.reached.lock().unwrap_or_else(|error| error.into_inner());
        (reached.stage, fraction(reached.stage, reached.since.elapsed().as_secs_f64(), self.expected as f64))
    }

    /// Remembers how long this build took, for the next one's bar.
    pub fn remember(&self, target: &str) {
        let built = self.reached.lock().unwrap_or_else(|error| error.into_inner()).built;
        if let (Some(seconds), Some(path)) = (built, timing_file(target)) {
            // Only the bar is the worse for it if this cannot be written.
            let _ = std::fs::write(path, seconds.to_string());
        }
    }
}

fn fraction(stage: Stage, seconds: f64, expected: f64) -> f64 {
    match stage {
        Stage::Pull => 0.02,
        // It waits short of the end for a build that runs longer than the last.
        Stage::Build => 0.05 + 0.8 * (seconds / expected).min(0.97),
        Stage::Install => 0.86,
        Stage::Command => 0.92,
    }
}

fn timing_file(target: &str) -> Option<PathBuf> {
    Some(crate::config::home().ok()?.join(format!("update-{}-seconds", make_target(target).ok()?)))
}

fn expected_build(target: &str) -> u64 {
    timing_file(target).and_then(|path| std::fs::read_to_string(path).ok()).and_then(|text| text.trim().parse().ok()).unwrap_or(BUILD_SECONDS)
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
    Ok(format!("exec 2>&1; git checkout main && git pull --ff-only && echo {BUILD_MARK} && make -C apple {} && echo {COMMAND_MARK} && {{ [ ! -f cli/Cargo.toml ] || cargo install --path cli --locked --force --quiet; }}", make_target(target)?))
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
    let mut child = Command::new("/bin/sh").args(["-c", &script]).current_dir(&path)
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|error| coded("launch_failed", format!("could not run the update: {error}")))?;
    let pid = child.id();
    let progress = Progress::new(expected_build(target));
    let seen = progress.clone();
    let (sender, reply) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut said = Vec::new();
        if let Some(output) = child.stdout.take() {
            for line in BufReader::new(output).split(b'\n').map_while(Result::ok) {
                let line = String::from_utf8_lossy(&line).trim().to_string();
                seen.read(&line);
                if line != BUILD_MARK && line != COMMAND_MARK {
                    said.push(line);
                }
            }
        }
        let result = child.wait().map_err(anyhow::Error::from).map(|status| {
            if status.success() {
                Reply { status: "completed".into(), reply: None, error: None }
            } else {
                Reply { status: "failed".into(), reply: None, error: Some(tail(&said.join("\n"))) }
            }
        });
        let _ = sender.send(result);
    });
    Ok(Update::Running(Waiting { pid, reply, steps: None }, progress))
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
        assert_eq!(script("iphone").unwrap(), "exec 2>&1; git checkout main && git pull --ff-only && echo @pm:build && make -C apple install-iphone && echo @pm:command && { [ ! -f cli/Cargo.toml ] || cargo install --path cli --locked --force --quiet; }");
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
        let Update::Running(waiting, _) = start(clone.to_str().unwrap(), "mac", false).unwrap() else { panic!("it should run") };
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
        let Update::Running(waiting, _) = start(clone.to_str().unwrap(), "mac", true).unwrap() else { panic!("it should run") };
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
        let Update::Running(waiting, _) = start(clone.to_str().unwrap(), "iphone", false).unwrap() else { panic!("it should run") };
        let reply = finished(waiting);
        assert_eq!(reply.status, "failed");
        assert!(reply.error.unwrap().contains("no phone"));
        let _ = fs::remove_dir_all(clone.parent().unwrap());
    }

    #[test]
    fn progress_follows_the_steps_and_never_goes_back() {
        let progress = Progress::new(100);
        assert_eq!(progress.now(), (Stage::Pull, 0.02));
        progress.read("@pm:build");
        assert_eq!(progress.now().0, Stage::Build);
        progress.read("Building PM (Release): done");
        assert_eq!(progress.now(), (Stage::Install, 0.86));
        progress.read("@pm:build");
        assert_eq!(progress.now().0, Stage::Install);
        progress.read("@pm:command");
        assert_eq!(progress.now(), (Stage::Command, 0.92));
        assert_eq!(fraction(Stage::Build, 50.0, 100.0), 0.45);
        assert!(fraction(Stage::Build, 1000.0, 100.0) < fraction(Stage::Install, 0.0, 100.0));
    }

    #[test]
    fn what_a_failure_said_is_its_last_lines() {
        assert_eq!(tail("a\n\nb\n"), "a\nb");
        assert_eq!(tail("1\n2\n3\n4\n5\n6\n7"), "3\n4\n5\n6\n7");
        assert_eq!(tail("  \n"), "the update failed without saying why");
        assert_eq!(tail(&"x".repeat(2000)).len(), 800);
    }
}
