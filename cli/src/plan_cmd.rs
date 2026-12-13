//! `pm plan` and `pm agenda`: plans and the days they cover.

use super::*;


/// "9 AM" or "09:00" from "2026-12-09T09:00", the way the terminal's language writes a time.
pub(crate) fn clock(local: &str) -> String {
    clock::label(local)
}

/// Who made a plan: the rules, or the AI and which one (Claude through `pm agent`, or Apple's model on a device).
pub(crate) fn source_label(source: &str) -> &str {
    match source {
        "claude" => "AI (Claude)",
        "device" => "AI (Apple FM)",
        other => other,
    }
}

/// A plan as text: its blocks by day with the calendar around them, then what did not fit.
pub(crate) fn plan_text(plan: &Value) -> String {
    let mut lines = vec![format!("{} plan {}{}  [{}, {}, by {}]", str_of(plan, "kind"), str_of(plan, "start_date"),
        if str_of(plan, "kind") == "week" { format!(" to {}", str_of(plan, "end_date")) } else { String::new() }, str_of(plan, "status"), source_label(str_of(plan, "source")), str_of(plan, "by"))];
    if !str_of(plan, "summary").is_empty() {
        lines.push(clock::localize(str_of(plan, "summary")));
    }
    for day in plan["days"].as_array().cloned().unwrap_or_default() {
        let date = str_of(&day, "day");
        lines.push(String::new());
        lines.push(date.to_string());
        let mut rows: Vec<(String, String)> = Vec::new();
        // Events marked free are listed too: they are not booked time, so work can go over them.
        for event in day["events"].as_array().cloned().unwrap_or_default().iter().filter(|event| (event["busy"].as_bool() == Some(true) || event["ignored"].as_bool() == Some(true) || event["free"].as_bool() == Some(true)) && event["all_day"].as_bool() != Some(true)) {
            rows.push((str_of(event, "start_local").to_string(), format!("  {}-{}  {}  ({})", clock(str_of(event, "start_local")), clock(str_of(event, "end_local")), str_of(event, "title"),
                if event["ignored"].as_bool() == Some(true) { "calendar, ignored" } else if event["free"].as_bool() == Some(true) { "calendar, free: work can go over it" } else { "calendar" })));
        }
        if day["lunch"].is_object() {
            rows.push((str_of(&day["lunch"], "start_local").to_string(), format!("  {}-{}  Lunch  (kept clear: nothing on your calendar says lunch)", clock(str_of(&day["lunch"], "start_local")), clock(str_of(&day["lunch"], "end_local")))));
        }
        for block in plan["blocks"].as_array().cloned().unwrap_or_default().iter().filter(|block| str_of(block, "start_local").starts_with(date)) {
            rows.push((str_of(block, "start_local").to_string(), format!("  {}-{}  {}  [{} min] {}{}", clock(str_of(block, "start_local")), clock(str_of(block, "end_local")), str_of(block, "title"), num(block, "minutes"),
                clock::localize(str_of(block, "reason")), if block["on_calendar"].as_bool() == Some(true) { "  ✓ on your calendar" } else { "" })
                + &block["tasks"].as_array().filter(|list| !list.is_empty()).map(|list| format!("\n             {}", list.iter().map(|task| str_of(task, "title")).collect::<Vec<_>>().join("; "))).unwrap_or_default()));
        }
        rows.sort();
        lines.extend(rows.into_iter().map(|(_, row)| row));
    }
    let deferred = plan["deferred"].as_array().cloned().unwrap_or_default();
    if !deferred.is_empty() {
        lines.push(String::new());
        lines.push("Did not fit".into());
        lines.extend(deferred.iter().map(|item| format!("  {}  {}", Some(str_of(item, "title")).filter(|title| !title.is_empty()).unwrap_or("a task"), clock::localize(str_of(item, "reason")))));
    }
    if !str_of(plan, "note").is_empty() {
        lines.push(String::new());
        lines.push(format!("Note: {}", clock::localize(str_of(plan, "note"))));
    }
    lines.join("\n")
}

/// Waits (up to two minutes) for the AI to finish a plan that is still being drafted.
pub(crate) fn wait_for_plan(api: &Api, mut plan: Value, out: &Out) -> Result<Value> {
    let mut waited = 0;
    while str_of(&plan, "status") == "drafting" && waited < 120 {
        if waited == 0 {
            out.say("AI is planning…");
        }
        std::thread::sleep(std::time::Duration::from_secs(2));
        waited += 2;
        plan = api.get(&format!("/plans/{}", num(&plan, "id")))?;
    }
    Ok(plan)
}

pub(crate) fn agenda(api: &Api, args: AgendaArgs, out: &Out) -> Result<()> {
    let date = args.date.clone().unwrap_or_else(planning_day);
    let mut plan = if let Some(id) = args.id {
        api.get(&format!("/plans/{id}"))?
    } else if args.show {
        let found = api.get(&format!("/plans{}", query(&[("date", Some(date.clone())), ("kind", Some(args.kind.clone()))])))?;
        let newest = found.as_array().and_then(|list| list.first()).ok_or_else(|| coded("not_found", "no plan for that yet. Make one with `pm agenda`"))?;
        api.get(&format!("/plans/{}", num(newest, "id")))?
    } else {
        let mut body = json!({ "kind": args.kind, "date": date, "claude": !args.no_claude });
        if let Some(instruction) = &args.instruction {
            body["instruction"] = json!(instruction);
        }
        if let Some(by) = &args.by {
            body["by"] = json!(by);
        }
        api.post("/plans", &body)?
    };
    // A change asked for on an existing plan goes to the AI.
    if let (Some(id), Some(instruction)) = (args.id, &args.instruction) {
        plan = api.post(&format!("/plans/{id}/revise"), &json!({ "instruction": instruction }))?;
    }
    plan = wait_for_plan(api, plan, out)?;
    let plan_id = num(&plan, "id");
    if !args.ignore.is_empty() || !args.unignore.is_empty() {
        let keys = ignored_keys(&plan, &args.ignore, &args.unignore)?;
        plan = api.put(&format!("/plans/{plan_id}/ignored"), &json!({ "ignored": keys }))?;
    }
    if args.rerun {
        plan = api.post(&format!("/plans/{plan_id}/rerun"), &json!({ "claude": !args.no_claude }))?;
        plan = wait_for_plan(api, plan, out)?;
    }
    if args.discard {
        api.delete(&format!("/plans/{plan_id}"))?;
        out.done(format!("Removed plan {plan_id}"), json!({ "removed": plan_id }));
        return Ok(());
    }
    if args.unbook {
        plan = api.post(&format!("/plans/{plan_id}/unlock"), &json!({}))?;
    }
    if args.book {
        plan = api.post(&format!("/plans/{plan_id}/lock"), &json!({}))?;
    }
    let mut text = plan_text(&plan);
    if !args.book && str_of(&plan, "status") != "locked" {
        text.push_str(&format!("\n\nPlan {plan_id}. Put it on your calendar with `pm agenda --id {plan_id} --book`, or ask for a change with `-i \"…\"`."));
    }
    out.done(text, json!({ "plan": plan }));
    Ok(())
}

/// The keys of the events a plan should ignore once `ignore` titles are added and `unignore` ones removed. A word that matches
/// no event is an error, so a typo does not quietly do nothing.
pub(crate) fn ignored_keys(plan: &Value, ignore: &[String], unignore: &[String]) -> Result<Vec<String>> {
    let events: Vec<Value> = plan["days"].as_array().cloned().unwrap_or_default().iter().flat_map(|day| day["events"].as_array().cloned().unwrap_or_default()).collect();
    let mut keys: Vec<String> = events.iter().filter(|event| event["ignored"].as_bool() == Some(true)).map(|event| str_of(event, "key").to_string()).collect();
    for (words, add) in [(ignore, true), (unignore, false)] {
        for word in words {
            let wanted = word.to_lowercase();
            let matches: Vec<&Value> = events.iter().filter(|event| (add && event["busy"].as_bool() == Some(true)) || (!add && event["ignored"].as_bool() == Some(true)))
                .filter(|event| (!add && wanted == "all") || str_of(event, "title").to_lowercase().contains(&wanted)).collect();
            if matches.is_empty() {
                return Err(coded("not_found", format!("no calendar event in this plan matches \"{word}\"")));
            }
            for event in matches {
                let key = str_of(event, "key").to_string();
                if add { if !keys.contains(&key) { keys.push(key); } } else { keys.retain(|item| *item != key); }
            }
        }
    }
    Ok(keys)
}

pub(crate) fn planning(api: &Api, args: PlanningArgs, out: &Out) -> Result<()> {
    let mut changes = json!({});
    for (name, value) in [("work_start", &args.work_start), ("work_end", &args.work_end), ("preferences", &args.preferences), ("timezone", &args.timezone), ("app_url", &args.app_url)] {
        if let Some(value) = value {
            changes[name] = json!(value);
        }
    }
    if let Some(days) = &args.workdays {
        changes["workdays"] = json!(days.split(',').filter_map(|day| day.trim().parse::<u32>().ok()).collect::<Vec<_>>());
    }
    for (name, value) in [("buffer_minutes", args.buffer), ("default_task_minutes", args.default_minutes), ("task_minutes_min", args.shortest_task), ("task_minutes_max", args.longest_task), ("min_block_minutes", args.min_block), ("max_block_minutes", args.max_block), ("max_focus_minutes", args.max_day)] {
        if let Some(value) = value {
            changes[name] = json!(value);
        }
    }
    if let Some(by) = &args.by {
        changes["plan_by"] = json!(by);
    }
    if let Some(minutes) = args.lunch {
        changes["lunch_minutes"] = json!(minutes);
    }
    if let Some(window) = &args.lunch_window {
        let (start, end) = window.split_once('-').ok_or_else(|| coded("invalid_input", format!("a lunch window looks like 10am-2pm, not \"{window}\"")))?;
        changes["lunch_start"] = json!(start.trim());
        changes["lunch_end"] = json!(end.trim());
    }
    if let Some(state) = &args.claude {
        changes["use_claude"] = json!(state == "on");
    }
    if !args.breaks.is_empty() {
        changes["breaks"] = json!(parse_breaks(&args.breaks)?);
    }
    let settings = if changes.as_object().is_some_and(|map| map.is_empty()) { api.get("/planning/settings")? } else { api.patch("/planning/settings", &changes)? };
    let days = settings["workdays"].as_array().map(|list| list.iter().filter_map(Value::as_i64).map(|day| ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day.rem_euclid(7) as usize]).collect::<Vec<_>>().join(" ")).unwrap_or_default();
    let breaks = settings["breaks"].as_array().filter(|list| !list.is_empty()).map(|list| list.iter().map(|item| format!("{} {}-{}", str_of(item, "label"), clock(str_of(item, "start")), clock(str_of(item, "end")))).collect::<Vec<_>>().join(", ")).unwrap_or_else(|| "none".into());
    let lunch = if num(&settings, "lunch_minutes") > 0 { format!("{} min kept clear between {} and {} when no event says lunch", num(&settings, "lunch_minutes"), clock(str_of(&settings, "lunch_start")), clock(str_of(&settings, "lunch_end"))) } else { "none kept clear".to_string() };
    let rules: Vec<String> = settings["rules"].as_array().cloned().unwrap_or_default().iter().map(|rule| format!("  - {}", clock::localize(str_of(rule, "text")))).collect();
    out.done(format!(
        "Working day    {}-{}  ({days}; {})\nBreaks         {breaks}\nLunch          {lunch}\nRoom           {} min around meetings and between blocks\nBlocks         {}-{} min; {} min when unknown ({}-{} to fit a gap); at most {} min of tasks a day\nPlans by       {}\nAI             {}\nPreferences    {}\n\nRules in use\n{}",
        clock(str_of(&settings, "work_start")), clock(str_of(&settings, "work_end")), str_of(&settings, "zone"), num(&settings, "buffer_minutes"), num(&settings, "min_block_minutes"), num(&settings, "max_block_minutes"),
        num(&settings, "default_task_minutes"), num(&settings, "task_minutes_min"), num(&settings, "task_minutes_max"), num(&settings, "max_focus_minutes"), str_of(&settings, "plan_by"), if settings["use_claude"].as_bool() == Some(true) { "on" } else { "off" },
        Some(str_of(&settings, "preferences")).filter(|text| !text.is_empty()).unwrap_or("none"), rules.join("\n")), json!({ "settings": settings }));
    Ok(())
}

/// "Lunch 12:00-12:30" -> { label, start, end }; "none" gives no breaks.
pub(crate) fn parse_breaks(items: &[String]) -> Result<Vec<Value>> {
    if items.iter().any(|item| item.eq_ignore_ascii_case("none")) {
        return Ok(Vec::new());
    }
    items.iter().map(|item| {
        let (label, times) = item.rsplit_once(' ').map(|(label, times)| (label.trim(), times)).unwrap_or(("Break", item.as_str()));
        let (start, end) = times.split_once('-').ok_or_else(|| coded("invalid_input", format!("a break looks like \"Lunch 12pm-12:30pm\", not \"{item}\"")))?;
        Ok(json!({ "label": label, "start": start, "end": end }))
    }).collect()
}

/// The day the planner opens on: today, or tomorrow from this hour (local time) on.
pub(crate) const PLAN_TOMORROW_FROM_HOUR: i64 = 14;

/// The day to plan when none is given: `today` ("YYYY-MM-DD"), or the next day once `hour` (0-23) is 2pm or later.
pub(crate) fn default_plan_day(today: &str, hour: i64) -> String {
    match day_number(today) {
        Some(number) if hour >= PLAN_TOMORROW_FROM_HOUR => day_string(number + 1),
        _ => today.to_string(),
    }
}

pub(crate) fn planning_day() -> String {
    let hour = std::process::Command::new("date").arg("+%H").output().ok()
        .and_then(|output| String::from_utf8_lossy(&output.stdout).trim().parse::<i64>().ok()).unwrap_or(0);
    default_plan_day(&today(), hour)
}

/// The day to plan a task for, or to make it due: `None` clears it. `today` is "YYYY-MM-DD".
pub(crate) fn plan_day(when: &str, today: &str) -> Result<Option<String>> {
    let now = day_number(today).ok_or_else(|| anyhow::anyhow!("could not read today's date"))?;
    let word = when.trim().to_lowercase();
    let day = match word.as_str() {
        "none" | "clear" | "-" => return Ok(None),
        "today" => now,
        "tomorrow" => now + 1,
        "monday" | "next-monday" => now + 7 - weekday(now),
        _ => match word.strip_prefix('+').and_then(|count| count.parse::<i64>().ok()) {
            Some(count) => now + count,
            None => day_number(&word).ok_or_else(|| coded("invalid_input", "use today, tomorrow, monday, +N, a date like 2026-12-31, or none"))?,
        },
    };
    Ok(Some(day_string(day)))
}

/// The due date for each of `count` proposed tasks from repeated `--due` values: `when` for all of them, or `N=when` for the
/// Nth (counted from 1, as listed); a later value wins. `when` is as `plan_day` reads it.
pub(crate) fn task_due_days(specs: &[String], count: usize, today: &str) -> Result<Vec<Option<String>>> {
    let mut days = vec![None; count];
    for spec in specs {
        let (which, when) = match spec.split_once('=') {
            Some((number, when)) if number.trim().parse::<usize>().is_ok() => (Some(number.trim().parse::<usize>()?), when),
            _ => (None, spec.as_str()),
        };
        let day = plan_day(when, today)?;
        match which {
            Some(number) if number >= 1 && number <= count => days[number - 1] = day,
            Some(number) => return Err(coded("invalid_input", format!("--due {number}=…: there are {count} tasks, numbered from 1"))),
            None => days.iter_mut().for_each(|slot| *slot = day.clone()),
        }
    }
    Ok(days)
}

const WEEKDAYS: [&str; 7] = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/// "tue,thu:morning,fri:pm" -> [{ day: 2 }, { day: 4, part: "morning" }, { day: 5, part: "afternoon" }]; "none" (or "") clears it (null).
pub(crate) fn parse_rhythm(text: &str) -> Result<Value> {
    let text = text.trim().to_lowercase();
    if text.is_empty() || matches!(text.as_str(), "none" | "any" | "clear") {
        return Ok(Value::Null);
    }
    let mut list = Vec::new();
    for item in text.split(',').map(str::trim).filter(|item| !item.is_empty()) {
        let (day, part) = item.split_once(':').map(|(day, part)| (day.trim(), Some(part.trim()))).unwrap_or((item, None));
        let number = WEEKDAYS.iter().position(|name| day.len() >= 3 && name.starts_with(day)).ok_or_else(|| coded("invalid_input", format!("\"{day}\" is not a weekday: use mon, tue, wed, thu, fri, sat or sun")))?;
        let part = match part {
            None | Some("") | Some("all") | Some("day") => None,
            Some("morning") | Some("am") | Some("mornings") => Some("morning"),
            Some("afternoon") | Some("pm") | Some("afternoons") => Some("afternoon"),
            Some(other) => return Err(coded("invalid_input", format!("\"{other}\" is not a part of the day: use morning or afternoon"))),
        };
        list.push(match part { Some(part) => json!({ "day": number, "part": part }), None => json!({ "day": number }) });
    }
    Ok(Value::Array(list))
}

/// A client's rhythm in words: "Tuesdays and Thursday mornings". Empty for none.
pub(crate) fn rhythm_text(rhythm: &Value) -> String {
    let phrases: Vec<String> = rhythm.as_array().map(|list| list.iter().filter_map(|item| {
        let name = WEEKDAYS.get(item["day"].as_u64()? as usize)?;
        let name = format!("{}{}", name[..1].to_uppercase(), &name[1..]);
        Some(match item["part"].as_str() { Some(part) => format!("{name} {part}s"), None => format!("{name}s") })
    }).collect()).unwrap_or_default();
    match phrases.split_last() {
        Some((last, rest)) if !rest.is_empty() => format!("{} and {last}", rest.join(", ")),
        Some((only, _)) => only.clone(),
        None => String::new(),
    }
}

/// `--retainer-hours` and `--retainer-period` into a client's request body (0 hours clears the retainer).
pub(crate) fn retainer_fields(body: &mut Value, hours: Option<f64>, period: Option<String>) {
    if let Some(hours) = hours { body["retainer_hours"] = if hours > 0.0 { json!(hours) } else { Value::Null }; }
    if let Some(period) = period { body["retainer_period"] = json!(period); }
}

/// "8h", "6h 30m", "45m" from minutes.
pub(crate) fn duration_text(minutes: i64) -> String {
    let (hours, rest) = (minutes.max(0) / 60, minutes.max(0) % 60);
    match (hours, rest) { (0, rest) => format!("{rest}m"), (hours, 0) => format!("{hours}h"), (hours, rest) => format!("{hours}h {rest}m") }
}

/// A client's retainer as `GET /clients/:ref/retainer` says it.
pub(crate) fn retainer_text(retainer: &Value) -> String {
    if retainer["configured"].as_bool() != Some(true) {
        return "No retainer is set. `pm client edit <client> --retainer-hours 20 --retainer-period monthly` sets one.".to_string();
    }
    let period = str_of(retainer, "period");
    let header = format!("Retainer: {}h a {}", retainer["hours"].as_f64().unwrap_or(0.0), match period { "weekly" => "week", "quarterly" => "quarter", _ => "month" });
    if retainer["available"].as_bool() != Some(true) {
        return format!("{header}\n{}.", str_of(retainer, "reason"));
    }
    format!(
        "{header} ({} to {})\n{}\nUsed      {} of {} ({}%), {}% of the period gone (about {} expected)\nProjected {}  (billable {})\nTime logged in Biz and not yet on an invoice.",
        str_of(retainer, "period_start"), str_of(retainer, "period_end"), str_of(retainer, "message"),
        duration_text(num(retainer, "used_minutes")), duration_text(num(retainer, "retainer_minutes")), num(retainer, "percent"), num(retainer, "elapsed_percent"),
        duration_text(num(retainer, "expected_minutes")), duration_text(num(retainer, "projected_minutes")), duration_text(num(retainer, "billable_minutes")),
    )
}
