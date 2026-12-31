//! What a restarted agent had not finished (`POST /launches/recover`): pm queues the AI's work again, and hands back the T3 runs
//! that carried on without the agent (a review, a message waiting for its reply) to be waited for here.

use std::fs::File;
use std::time::Instant;

use anyhow::Result;
use serde_json::{Value, json};

use super::replies::{AWAITED, Awaited, ReviewWatch};
use crate::api::Api;
use crate::launch;
use crate::out::Out;

/// Held for as long as an agent runs. Without it another agent of this kind is running, and what pm has as claimed is that one's.
pub(super) fn only_agent(standby: bool) -> Option<File> {
    let name = if standby { "agent-standby.lock" } else { "agent.lock" };
    let file = File::options().create(true).truncate(false).write(true).open(crate::config::ensure_home().ok()?.join(name)).ok()?;
    file.try_lock().ok().map(|()| file)
}

/// Asks once. An error is worth trying again (pm was not reachable); an older pm that does not know recovery is not.
pub(super) fn recover(api: &Api, host: &str, standby: bool, out: &Out) -> Result<()> {
    let found = match api.post("/launches/recover", &json!({ "host": host, "standby": standby })) {
        Ok(found) => found,
        Err(error) if crate::out::code_of(&error) == "not_found" => return Ok(()),
        Err(error) => return Err(error),
    };
    for item in found["resume"].as_array().into_iter().flatten() {
        let Some(id) = item["id"].as_i64() else { continue };
        let title = item["title"].as_str().unwrap_or("").to_string();
        let link = item["link"].as_str().map(String::from);
        match resume(item) {
            Ok((waiting, review)) => {
                out.say(format!("[{}] {title}: waiting for it again", item["action"].as_str().unwrap_or("")));
                AWAITED.lock().unwrap_or_else(|error| error.into_inner()).push(Awaited { id, title, link, since: Instant::now(), waiting, update: None, review, sent: 0, progress: None, told: None });
            }
            Err(error) => {
                api.post(&format!("/launches/{id}/finish"), &json!({ "ok": false, "message": format!("Mac helper restarted and lost it: {error:#}") }))?;
            }
        }
    }
    Ok(())
}

fn resume(item: &Value) -> Result<(launch::Waiting, Option<ReviewWatch>)> {
    let review = item["action"] == "review";
    // A review restarted before its thread was found is looked for on its branch, as it is the first time.
    let thread = match item["thread_id"].as_str() {
        Some(thread) => thread.to_string(),
        None => launch::find_review(&item["options"]).ok_or_else(|| anyhow::anyhow!("its T3 thread was not found"))?,
    };
    let waiting = launch::watch_reply(thread, review);
    // Its thread is known: nothing to look for.
    let watch = review.then(|| ReviewWatch { repo: Default::default(), branch: String::new(), found: true, looked: Instant::now() });
    Ok((waiting, watch))
}
