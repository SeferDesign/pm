//! `pm status`: which API pm talks to, whether the agent is running, how many tasks there are, and whether this `pm` is behind the newest release.

use super::*;

/// Where this build stands against the newest release on GitHub (the API reads it: api/src/release.js).
#[derive(Debug, PartialEq)]
pub(crate) enum Build {
    /// It is the newest release, or a newer one that has not reached GitHub's answer yet.
    Current,
    /// A newer release is out.
    Behind,
    /// Not a numbered release (`dev`, `dev-<commit>`), or the server did not say: there is nothing to compare.
    Unknown,
}

/// `2026.12.092` as numbers to compare; anything else (`dev`, `dev-1a2b3c4`) is not a release.
fn release_numbers(version: &str) -> Option<[u32; 3]> {
    let parts: Vec<&str> = version.split('.').collect();
    let [year, month, number] = parts[..] else { return None };
    let digits = |part: &str| (!part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit())).then(|| part.parse::<u32>().ok()).flatten();
    Some([digits(year)?, digits(month)?, digits(number)?])
}

pub(crate) fn build_against(running: &str, latest: Option<&str>) -> Build {
    match (release_numbers(running), latest.and_then(release_numbers)) {
        (Some(running), Some(latest)) if running < latest => Build::Behind,
        (Some(_), Some(_)) => Build::Current,
        _ => Build::Unknown,
    }
}

/// The Mac's agent, and the standby when there is one.
fn agent_line(agent: &Value) -> String {
    let mac = if agent["online"].as_bool() == Some(true) { format!("running on {}", str_of(agent, "host")) } else { "not running (pm agent install)".into() };
    match &agent["standby"] {
        standby if standby["online"].as_bool() == Some(true) => format!("{mac}; standby on {}", str_of(standby, "host")),
        _ => mac,
    }
}

pub(crate) fn status(api: &Api, out: &Out) -> Result<()> {
    let overview = api.get("/overview")?;
    let agent = &overview["agent"];
    let counts = &overview["counts"];
    // The newest release rides on the pulse; a server that does not say, or does not answer, leaves this line out.
    let latest = api.get("/pulse").ok().map(|pulse| pulse["latest_release"].clone()).filter(Value::is_object);
    let latest_version = latest.as_ref().map(|release| str_of(release, "version"));
    let build = build_against(VERSION, latest_version);
    let mut text = format!(
        "API     {}\nAgent   {}\nTasks   {} open, {} in progress",
        api.site(),
        agent_line(agent),
        num(counts, "open"), num(counts, "active"),
    );
    if let (Build::Behind, Some(release)) = (&build, &latest) {
        text.push_str(&format!(
            "\nPM      {VERSION}, out of date: {} is out ({}). Update: `npm run cli:install` in the pm repository, then `pm agent install`.",
            str_of(release, "version"), str_of(release, "url"),
        ));
    } else {
        text.push_str(&format!("\nPM      {VERSION}"));
    }
    out.done(text, json!({
        "url": api.site(), "counts": counts, "agent": agent,
        "version": VERSION, "latest_release": latest.unwrap_or(Value::Null), "out_of_date": build == Build::Behind,
    }));
    Ok(())
}
