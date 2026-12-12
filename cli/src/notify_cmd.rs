//! `pm notify`: what pm tells you (the inbox), how you hear about it, and the digest. The server decides what is notable; this
//! only reads and changes your choices. See docs/notifications.md.

use super::*;

const EVENTS: [&str; 6] = ["review_requested", "pr_update", "overdue", "assigned", "agent", "source"];

/// "on" or "off", for a switch.
fn switch(on: bool) -> &'static str {
    if on { "on" } else { "off" }
}

/// One notification: unseen ones are starred, then its kind and title, the body under it and how long ago it came.
pub(crate) fn notification_line(item: &Value) -> String {
    let mark = if item["unseen"].as_bool() == Some(true) { "*" } else { " " };
    let body = Some(str_of(item, "body")).filter(|body| !body.is_empty()).map(|body| format!("\n         {}", body.lines().next().unwrap_or(""))).unwrap_or_default();
    format!("{mark} {:>4}  {:<16} {}{body}\n         {}", num(item, "id"), str_of(item, "kind"), str_of(item, "title"), clock::ago(str_of(item, "created_at")))
}

pub(crate) fn inbox_text(listing: &Value, only_unseen: bool) -> String {
    let items: Vec<&Value> = listing["notifications"].as_array().map(|list| list.iter().filter(|item| !only_unseen || item["unseen"].as_bool() == Some(true)).collect()).unwrap_or_default();
    if items.is_empty() {
        return if only_unseen { "Nothing new.".into() } else { "No notifications yet. Choose how you hear about things with `pm notify config --channel push|email|both`.".into() };
    }
    let mut lines: Vec<String> = items.iter().map(|item| notification_line(item)).collect();
    let unseen = num(listing, "unseen");
    lines.push(if unseen > 0 { format!("\n{unseen} unseen. `pm notify seen` marks them seen.") } else { String::new() });
    lines.join("\n").trim_end().to_string()
}

/// Where the choices stand, as text: the channel and what it needs, each event type, the digest and quiet hours.
pub(crate) fn settings_text(settings: &Value) -> String {
    let channel = str_of(settings, "channel");
    let mut lines = vec![format!("Channel:      {channel}{}", match channel {
        "neither" => " (nothing is sent; choose one with `pm notify config --channel push|email|both`)",
        _ => "",
    })];
    let wants = |name: &str| channel == "both" || channel == name;
    if wants("email") {
        lines.push(format!("Email:        {}{}", or_dash(settings, "email"), if settings["email_available"].as_bool() == Some(true) { "" } else { "  (the server has no email set up, so none is sent)" }));
    }
    if wants("push") {
        let devices: Vec<String> = settings["devices"].as_array().cloned().unwrap_or_default().iter()
            .map(|device| format!("{} ({})", Some(str_of(device, "label")).filter(|label| !label.is_empty()).unwrap_or(str_of(device, "platform")), str_of(device, "environment"))).collect();
        lines.push(format!("iPhone/iPad:  {}{}", if devices.is_empty() { "none registered".into() } else { devices.join(", ") },
            if settings["push_available"].as_bool() == Some(true) { "" } else { "  (the server has no push credential, so none is sent; see docs/notifications.md)" }));
        lines.push("Mac:          shown by the Mac app".into());
    }
    lines.push(String::new());
    lines.push("Tell me about".into());
    for kind in settings["event_types"].as_array().cloned().unwrap_or_default() {
        let key = str_of(&kind, "key");
        lines.push(format!("  {:<4} {:<17} {}", switch(settings["events"][key].as_bool() == Some(true)), key, str_of(&kind, "description")));
    }
    lines.push(String::new());
    lines.push(format!("Digest:       {}{}", switch(settings["digest"].as_bool() == Some(true)), if settings["digest"].as_bool() == Some(true) { format!(" at {} ({})", clock::label(str_of(settings, "digest_time")), str_of(settings, "timezone")) } else { String::new() }));
    lines.push(format!("Quiet hours:  {}{}", switch(settings["quiet_hours"].as_bool() == Some(true)),
        if settings["quiet_hours"].as_bool() == Some(true) { format!(" {} to {}", clock::label(str_of(settings, "quiet_start")), clock::label(str_of(settings, "quiet_end"))) } else { String::new() }));
    if !str_of(settings, "delivery_error").is_empty() {
        lines.push(format!("\nLast problem sending: {}", str_of(settings, "delivery_error")));
    }
    lines.join("\n")
}

/// The change `pm notify config` asks for, as the API's settings fields. `known` are the event types the server has, so a typo is
/// caught here with a message that lists them.
pub(crate) fn config_changes(args: &NotifyConfigArgs, current: &Value) -> Result<Value> {
    let known: Vec<String> = current["event_types"].as_array().map(|list| list.iter().map(|kind| str_of(kind, "key").to_string()).collect()).filter(|list: &Vec<String>| !list.is_empty())
        .unwrap_or_else(|| EVENTS.iter().map(|name| name.to_string()).collect());
    let check = |name: &str| -> Result<String> {
        let name = name.trim().replace('-', "_");
        if known.contains(&name) { Ok(name) } else { Err(coded("invalid_input", format!("{name} is not an event type ({})", known.join(", ")))) }
    };
    let mut changes = json!({});
    if let Some(channel) = &args.channel {
        changes["channel"] = json!(channel);
    }
    let mut events = serde_json::Map::new();
    if let Some(list) = &args.events {
        // The full list of what is on: everything else is switched off.
        let wanted = list.split(',').filter(|name| !name.trim().is_empty()).map(&check).collect::<Result<Vec<_>>>()?;
        for name in &known {
            events.insert(name.clone(), json!(wanted.contains(name)));
        }
    }
    for name in &args.on {
        events.insert(check(name)?, json!(true));
    }
    for name in &args.off {
        events.insert(check(name)?, json!(false));
    }
    if !events.is_empty() {
        changes["events"] = Value::Object(events);
    }
    if let Some(state) = &args.digest {
        changes["digest"] = json!(state == "on");
    }
    if let Some(time) = &args.digest_time {
        changes["digest_time"] = json!(time.trim());
        // Asking for a time means wanting the digest, unless it was said not to.
        if args.digest.is_none() {
            changes["digest"] = json!(true);
        }
    }
    if let Some(state) = &args.quiet {
        changes["quiet_hours"] = json!(state == "on");
    }
    if let Some(window) = &args.quiet_hours {
        let (start, end) = window.split_once('-').ok_or_else(|| coded("invalid_input", format!("quiet hours look like 21:00-07:00 or 9pm-7am, not \"{window}\"")))?;
        changes["quiet_start"] = json!(start.trim());
        changes["quiet_end"] = json!(end.trim());
        if args.quiet.is_none() {
            changes["quiet_hours"] = json!(true);
        }
    }
    Ok(changes)
}

pub(crate) fn digest_text(digest: &Value) -> String {
    if digest["empty"].as_bool() == Some(true) {
        return "Nothing planned, overdue or waiting on you, so there would be no digest.".into();
    }
    format!("{}\n\n{}", str_of(digest, "title"), str_of(digest, "body"))
}

pub(crate) fn notify(api: &Api, command: Option<NotifySub>, out: &Out) -> Result<()> {
    match command.unwrap_or(NotifySub::Ls { all: false, unseen: false, limit: None }) {
        NotifySub::Ls { all, unseen, limit } => {
            let limit = if all { 200 } else { limit.unwrap_or(20) };
            let listing = api.get(&format!("/notifications{}", query(&[("limit", Some(limit.to_string()))])))?;
            out.done(inbox_text(&listing, unseen), json!({ "notifications": listing["notifications"], "unseen": listing["unseen"] }));
        }
        NotifySub::Seen => {
            let seen = api.post("/notifications/seen", &json!({}))?;
            out.done("Marked everything seen.", json!({ "unseen": seen["unseen"], "seen_id": seen["seen_id"] }));
        }
        NotifySub::Settings => {
            let settings = api.get("/notifications/settings")?;
            out.done(settings_text(&settings), json!({ "settings": settings }));
        }
        NotifySub::Config(args) => {
            let current = api.get("/notifications/settings")?;
            let changes = config_changes(&args, &current)?;
            if changes.as_object().is_none_or(|map| map.is_empty()) {
                out.done(settings_text(&current), json!({ "settings": current }));
                return Ok(());
            }
            let settings = api.patch("/notifications/settings", &changes)?;
            out.done(format!("Saved.\n\n{}", settings_text(&settings)), json!({ "settings": settings }));
        }
        NotifySub::Test => {
            let result = api.post("/notifications/test", &json!({}))?;
            let line = |name: &str, label: &str| match str_of(&result, name) {
                "off" => format!("{label}: not chosen"),
                text => format!("{label}: {text}"),
            };
            out.done(format!("{}\n{}", line("email", "Email"), line("push", "Push")), json!({ "result": result }));
        }
        NotifySub::Digest { send } => {
            let digest = if send { api.post("/notifications/digest", &json!({}))? } else { api.get("/notifications/digest")? };
            let text = if send && digest["empty"].as_bool() != Some(true) { format!("Sent your digest.\n\n{}", digest_text(&digest)) } else { digest_text(&digest) };
            out.done(text, json!({ "digest": digest }));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> Value {
        json!({
            "channel": "both", "events": { "review_requested": true, "pr_update": true, "overdue": false, "assigned": false, "agent": true, "source": true },
            "digest": true, "digest_time": "08:00", "quiet_hours": true, "quiet_start": "21:00", "quiet_end": "07:00",
            "event_types": EVENTS.iter().map(|key| json!({ "key": key, "label": key, "description": format!("about {key}") })).collect::<Vec<_>>(),
            "email": "me@example.com", "timezone": "UTC", "email_available": true, "push_available": false, "agent_online": false,
            "devices": [{ "id": 1, "platform": "ios", "environment": "sandbox", "label": "iPhone" }], "delivery_error": "Push failed: BadDeviceToken"
        })
    }

    fn args(change: impl FnOnce(&mut NotifyConfigArgs)) -> NotifyConfigArgs {
        let mut args = NotifyConfigArgs::default();
        change(&mut args);
        args
    }

    #[test]
    fn the_inbox_stars_what_is_unseen_and_says_how_to_clear_it() {
        let listing = json!({ "unseen": 1, "notifications": [
            { "id": 2, "kind": "agent", "title": "Agent finished: Hero", "body": "The thread is done.", "created_at": "2026-12-09T00:00:00Z", "unseen": true },
            { "id": 1, "kind": "overdue", "title": "Overdue: Brief", "body": null, "created_at": "2026-12-08T00:00:00Z", "unseen": false }
        ] });
        let text = inbox_text(&listing, false);
        assert!(text.contains("*    2  agent") && text.contains("Agent finished: Hero") && text.contains("The thread is done."), "{text}");
        assert!(text.contains("     1  overdue") && text.contains("1 unseen. `pm notify seen`"), "{text}");
        let only = inbox_text(&listing, true);
        assert!(only.contains("Agent finished") && !only.contains("Overdue: Brief"), "{only}");
        assert_eq!(inbox_text(&json!({ "notifications": [], "unseen": 0 }), true), "Nothing new.");
        assert!(inbox_text(&json!({ "notifications": [] }), false).contains("pm notify config --channel"));
    }

    #[test]
    fn the_settings_say_what_each_channel_needs_and_what_went_wrong() {
        let text = settings_text(&settings());
        assert!(text.contains("Channel:      both") && text.contains("me@example.com") && text.contains("iPhone (sandbox)"), "{text}");
        assert!(text.contains("no push credential") && text.contains("shown by the Mac app"), "{text}");
        assert!(text.contains("on   review_requested") && text.contains("off  overdue"), "{text}");
        assert!(text.contains("Digest:       on at") && text.contains("Quiet hours:  on"), "{text}");
        assert!(text.contains("Last problem sending: Push failed: BadDeviceToken"), "{text}");
        let neither = settings_text(&json!({ "channel": "neither", "events": {}, "event_types": [] }));
        assert!(neither.contains("nothing is sent") && !neither.contains("iPhone/iPad"), "{neither}");
    }

    #[test]
    fn config_flags_become_the_settings_the_api_takes() {
        let changes = config_changes(&args(|a| { a.channel = Some("push".into()); a.digest_time = Some("7:30am".into()); a.quiet_hours = Some("9pm-7am".into()); }), &settings()).unwrap();
        assert_eq!(changes, json!({ "channel": "push", "digest_time": "7:30am", "digest": true, "quiet_start": "9pm", "quiet_end": "7am", "quiet_hours": true }));
        let off = config_changes(&args(|a| { a.digest_time = Some("8am".into()); a.digest = Some("off".into()); a.quiet = Some("off".into()); }), &settings()).unwrap();
        assert_eq!((off["digest"].clone(), off["quiet_hours"].clone()), (json!(false), json!(false)));
        assert_eq!(config_changes(&args(|_| {}), &settings()).unwrap(), json!({}));
    }

    #[test]
    fn event_types_are_set_as_a_list_or_one_at_a_time() {
        let list = config_changes(&args(|a| a.events = Some("review_requested, pr-update".into())), &settings()).unwrap();
        assert_eq!(list["events"], json!({ "review_requested": true, "pr_update": true, "overdue": false, "assigned": false, "agent": false, "source": false }));
        let some = config_changes(&args(|a| { a.on = vec!["assigned".into()]; a.off = vec!["overdue".into()]; }), &settings()).unwrap();
        assert_eq!(some["events"], json!({ "assigned": true, "overdue": false }));
        let wrong = config_changes(&args(|a| a.on = vec!["nope".into()]), &settings()).unwrap_err();
        assert!(format!("{wrong}").contains("nope is not an event type (review_requested,"), "{wrong}");
        assert!(config_changes(&args(|a| a.quiet_hours = Some("always".into())), &settings()).is_err());
    }

    #[test]
    fn a_digest_says_what_it_holds_or_that_there_is_none() {
        assert!(digest_text(&json!({ "empty": true })).contains("no digest"));
        assert_eq!(digest_text(&json!({ "empty": false, "title": "Your day: 1 task for today", "body": "Today\n- Brief" })), "Your day: 1 task for today\n\nToday\n- Brief");
    }
}
