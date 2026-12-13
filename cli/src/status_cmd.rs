//! `pm status`: which API pm talks to, whether the agent is running, and how many tasks there are.

use super::*;

pub(crate) fn status(api: &Api, out: &Out) -> Result<()> {
    let overview = api.get("/overview")?;
    let agent = &overview["agent"];
    let counts = &overview["counts"];
    let text = format!(
        "API     {}\nAgent   {}\nTasks   {} open, {} in progress",
        api.site(),
        if agent["online"].as_bool() == Some(true) { format!("running on {}", str_of(agent, "host")) } else { "not running (pm agent install)".into() },
        num(counts, "open"), num(counts, "active"),
    );
    out.done(text, json!({ "url": api.site(), "counts": counts, "agent": agent }));
    Ok(())
}
