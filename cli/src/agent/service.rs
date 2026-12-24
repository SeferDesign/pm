//! `pm agent install`: keeps the agent running in the background, with launchd on macOS and a systemd user service on Linux.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use anyhow::{Context, Result};
use serde_json::json;

use crate::out::Out;

pub const LABEL: &str = "com.seferdesign.pm-agent";
const UNIT: &str = "pm-agent.service";

fn escape(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// The launchd job: runs `pm agent` at login and restarts it if it stops, with your current PATH so it finds t3, rex,
/// git and the editor.
fn plist(program: &Path, standby: bool, path_env: &str, home: &str, log: &Path) -> String {
    let flag = if standby { "<string>--standby</string>" } else { "" };
    format!(r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>{LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>{}</string><string>agent</string>{flag}</array>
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

/// The systemd user service that does the same on Linux.
fn unit(program: &Path, standby: bool, path_env: &str, log: &Path) -> String {
    // systemd reads `\` and `"` inside quotes, `%` as a specifier everywhere, and `$` as a variable in a command.
    let quoted = |text: &str| text.replace('\\', "\\\\").replace('"', "\\\"").replace('%', "%%");
    let log = log.to_string_lossy().replace('%', "%%");
    format!(
        "[Unit]\nDescription=pm agent\n\n[Service]\nExecStart=\"{}\" agent{}\nEnvironment=\"PATH={}\"\nRestart=always\nRestartSec=10\nStandardOutput=append:{log}\nStandardError=append:{log}\n\n[Install]\nWantedBy=default.target\n",
        quoted(&program.to_string_lossy()).replace('$', "$$"), if standby { " --standby" } else { "" }, quoted(path_env),
    )
}

/// Where the job or service is written.
fn service_path() -> Result<PathBuf> {
    let home = PathBuf::from(std::env::var_os("HOME").context("HOME is not set")?);
    Ok(if cfg!(target_os = "macos") { home.join("Library/LaunchAgents").join(format!("{LABEL}.plist")) } else { home.join(".config/systemd/user").join(UNIT) })
}

fn domain() -> String {
    let uid = Command::new("id").arg("-u").output().ok().map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string()).unwrap_or_default();
    format!("gui/{uid}")
}

fn systemctl(args: &[&str]) -> Result<()> {
    let ran = Command::new("systemctl").arg("--user").args(args).output().context("could not run systemctl")?;
    if !ran.status.success() {
        anyhow::bail!("systemctl --user {} failed: {}", args.join(" "), String::from_utf8_lossy(&ran.stderr).trim());
    }
    Ok(())
}

fn load(path: &Path) -> Result<()> {
    if !cfg!(target_os = "macos") {
        systemctl(&["daemon-reload"])?;
        systemctl(&["enable", UNIT])?;
        return systemctl(&["restart", UNIT]);
    }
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
    Ok(())
}

pub fn install(standby: bool, out: &Out) -> Result<()> {
    let program = std::env::current_exe().context("could not find the pm program")?;
    let home = std::env::var("HOME").context("HOME is not set")?;
    let log = crate::config::ensure_home()?.join("agent.log");
    let path = service_path()?;
    // Installing again (after an update) keeps a standby a standby; `pm agent uninstall` first to make it an ordinary agent.
    let standby = standby || std::fs::read_to_string(&path).is_ok_and(|written| written.contains("--standby"));
    let path_env = std::env::var("PATH").unwrap_or_default();
    std::fs::create_dir_all(path.parent().unwrap())?;
    std::fs::write(&path, if cfg!(target_os = "macos") { plist(&program, standby, &path_env, &home, &log) } else { unit(&program, standby, &path_env, &log) })?;
    load(&path)?;
    let mut text = format!("pm agent {}now runs in the background and at {}.\nLog: {}\nJob: {}", if standby { "(standby) " } else { "" }, if cfg!(target_os = "macos") { "login" } else { "startup" }, log.display(), path.display());
    // Without lingering, a user's services stop when they sign out, and do not start until they sign in.
    if !cfg!(target_os = "macos") && !Command::new("loginctl").arg("enable-linger").output().is_ok_and(|ran| ran.status.success()) {
        text.push_str("\nTo keep it running while you are signed out: sudo loginctl enable-linger $USER");
    }
    out.done(text, json!({ "plist": path, "log": log, "standby": standby }));
    Ok(())
}

/// Restarts the background agent, if it is installed, so it reads the saved settings again (it keeps the ones it started with).
/// Returns whether there was one to restart.
pub fn restart_if_installed() -> bool {
    let Ok(path) = service_path() else { return false };
    if !path.exists() {
        return false;
    }
    if !cfg!(target_os = "macos") {
        return systemctl(&["restart", UNIT]).is_ok();
    }
    Command::new("launchctl").args(["kickstart", "-k", &format!("{}/{LABEL}", domain())]).output().map(|done| done.status.success()).unwrap_or(false)
}

pub fn uninstall(out: &Out) -> Result<()> {
    let path = service_path()?;
    if cfg!(target_os = "macos") {
        Command::new("launchctl").args(["bootout", &format!("{}/{LABEL}", domain())]).output().ok();
    } else {
        systemctl(&["disable", "--now", UNIT]).ok();
    }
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
    fn the_launchd_job_runs_the_agent_with_this_path() {
        let text = plist(Path::new("/Users/me/.cargo/bin/pm"), false, "/opt/homebrew/bin:/usr/bin", "/Users/me", Path::new("/Users/me/.pm/agent.log"));
        assert!(text.contains("<string>/Users/me/.cargo/bin/pm</string><string>agent</string></array>"));
        assert!(text.contains("<key>PATH</key><string>/opt/homebrew/bin:/usr/bin</string>"));
        assert!(text.contains(LABEL));
        assert!(plist(Path::new("/a&b"), true, "", "", Path::new("/l")).contains("/a&amp;b</string><string>agent</string><string>--standby</string>"));
    }

    #[test]
    fn the_linux_service_runs_the_standby_with_this_path() {
        let text = unit(Path::new("/home/me/.cargo/bin/pm"), true, "/usr/local/bin:/usr/bin", Path::new("/home/me/.pm/agent.log"));
        assert!(text.contains("ExecStart=\"/home/me/.cargo/bin/pm\" agent --standby\n"));
        assert!(text.contains("Environment=\"PATH=/usr/local/bin:/usr/bin\"\n"));
        assert!(text.contains("StandardOutput=append:/home/me/.pm/agent.log\n"));
        assert!(unit(Path::new("/a$b"), false, "100%", Path::new("/l")).contains("ExecStart=\"/a$$b\" agent\nEnvironment=\"PATH=100%%\""));
    }
}
