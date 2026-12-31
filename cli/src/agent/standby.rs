//! `pm agent --standby`: for an always-on box beside the Mac. It asks for the same launches, and pm gives it only the AI's work
//! (research, design, planning and questions), and only while the Mac's agent is offline. It does none of the Mac's chores: no
//! threads, notes, skills or usage.

use std::time::Duration;

use anyhow::Result;
use serde_json::json;

use super::{MAX_HOLD, Poll, finish_replies, hostname, recover, step};
use crate::api::Api;
use crate::out::Out;

pub fn run(api: &Api, once: bool, out: &Out) -> Result<()> {
    let host = hostname();
    let poll = Poll { standby: true, ..Poll::default() };
    // A pm that does not know standby agents would hand this one the Mac's work, so it is asked first.
    let mut checked = false;
    let mut last_error = String::new();
    let lock = (!once).then(|| recover::only_agent(true)).flatten();
    let mut recovered = lock.is_none();
    loop {
        if !recovered {
            recovered = recover::recover(api, &host, true, out).is_ok();
        }
        let replies = finish_replies(api, out);
        let ran = check(api, &mut checked).and_then(|()| step(api, &host, None, out, &poll, if once { 0 } else if replies > 0 { 2 } else { MAX_HOLD }));
        if once {
            let ran = ran?;
            while finish_replies(api, out) > 0 {
                std::thread::sleep(Duration::from_secs(1));
            }
            out.done(if ran { "" } else { "Nothing queued." }, json!({ "ran": ran }));
            return Ok(());
        }
        match ran {
            Ok(true) => continue,
            Ok(false) => {
                if !last_error.is_empty() || !poll.held.get() {
                    std::thread::sleep(Duration::from_secs(2));
                }
                last_error.clear();
            }
            Err(error) => {
                let message = format!("{error:#}");
                if message != last_error {
                    eprintln!("pm agent: {message}");
                    last_error = message;
                }
                std::thread::sleep(Duration::from_secs(10));
            }
        }
    }
}

fn check(api: &Api, checked: &mut bool) -> Result<()> {
    if !*checked {
        if api.get("/agent")?.get("standby").is_none() {
            anyhow::bail!("this pm server does not know standby agents yet: deploy the newer pm first");
        }
        *checked = true;
    }
    Ok(())
}
