//! Task, project and date lines as the terminal prints them.

use super::*;

pub(crate) fn str_of<'a>(value: &'a Value, field: &str) -> &'a str {
    value.get(field).and_then(Value::as_str).unwrap_or("")
}

pub(crate) fn or_dash<'a>(value: &'a Value, field: &str) -> &'a str {
    Some(str_of(value, field)).filter(|text| !text.is_empty()).unwrap_or("-")
}

pub(crate) fn num(value: &Value, field: &str) -> i64 {
    value.get(field).and_then(|number| number.as_i64().or_else(|| number.as_str().and_then(|text| text.parse().ok()))).unwrap_or(0)
}

/// "  12 [/]* Move DNS  (acme/site, clickup)"
pub(crate) fn task_line(task: &Value) -> String {
    // A finished task closed without doing it (GitHub's "not planned", Linear's canceled) is [-], not [x].
    let not_planned = str_of(task, "state") == "done" && str_of(task, "outcome") == "not_planned";
    let mark = match str_of(task, "state") {
        "active" => "[/]",
        "done" if not_planned => "[-]",
        "done" => "[x]",
        _ => "[ ]",
    };
    let star = if task["focus"].as_bool() == Some(true) { "*" } else { " " };
    let place = match (task.get("client_slug").and_then(Value::as_str), task.get("project_slug").and_then(Value::as_str)) {
        (Some(client), Some(project)) => format!("{client}/{project}"),
        (Some(client), None) => client.to_string(),
        _ => String::new(),
    };
    let mut dates: String = task_dates(task, &today()).iter().map(|date| format!(", {date}")).collect();
    // What the agent is doing, and whether a pull request is open.
    match str_of(task, "thread_status") {
        "needs_you" => dates.push_str(", AGENT NEEDS YOU"),
        "working" => dates.push_str(", agent working"),
        "idle" => dates.push_str(", agent open"),
        _ => {}
    }
    // In review, or waiting on someone (and how long, and the day to follow up).
    if str_of(task, "state") != "done" {
        match str_of(task, "hold") {
            "in_review" => dates.push_str(", IN REVIEW"),
            "waiting" => {
                let who = str_of(task, "hold_note");
                dates.push_str(&format!(", WAITING{}", if who.is_empty() { String::new() } else { format!(" on {who}") }));
                let follow = str_of(task, "follow_up_on");
                if !follow.is_empty() {
                    dates.push_str(&format!(", follow up {follow}"));
                }
            }
            _ => {}
        }
    }
    // Someone else put it on your list.
    if !str_of(task, "assigned_at").is_empty() && str_of(task, "state") != "done" {
        let by = str_of(task, "assigned_by");
        dates.push_str(&if by.is_empty() { ", assigned to you".to_string() } else { format!(", assigned by {by}") });
    }
    // When a finished task ended, and how.
    if str_of(task, "state") == "done" {
        let day: String = str_of(task, "completed_at").chars().take(10).collect();
        dates.push_str(&format!(", {}{}", if not_planned { "not planned" } else { "done" }, if day.is_empty() { String::new() } else { format!(" {day}") }));
    }
    if task["recurring"].as_bool() == Some(true) {
        dates.push_str(", recurring");
    }
    let blockers: Vec<&str> = task["blocked_by"].as_array().map(|list| list.iter().filter_map(|blocker| blocker["id"].as_str()).collect()).unwrap_or_default();
    if !blockers.is_empty() {
        dates.push_str(&format!(", blocked by {}", blockers.join(", ")));
    }
    if num(task, "pr_count") > 0 {
        dates.push_str(", PR open");
    }
    dates.push_str(&pr_standing(&task["pr_status"]));
    if let Some(planned) = Some(str_of(task, "planned_for")).filter(|day| !day.is_empty()) {
        dates.push_str(&format!(", planned {planned}"));
    }
    format!("{:>5} {mark}{star} {}  ({place}, {}{dates})", num(task, "id"), str_of(task, "title"), str_of(task, "source"))
}

/// Today as YYYY-MM-DD on this Mac.
pub(crate) fn today() -> String {
    std::process::Command::new("date").arg("+%F").output().ok()
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string()).unwrap_or_default()
}

/// The dates the web app shows: the start date ("starts" ahead, "started" since) or else the created date, and the
/// due date ("overdue" once past, unless done).
pub(crate) fn task_dates(task: &Value, today: &str) -> Vec<String> {
    let day = |field: &str| Some(str_of(task, field)).filter(|value| !value.is_empty()).map(|value| value.chars().take(10).collect::<String>());
    let mut dates = Vec::new();
    if let Some(start) = day("start_date") {
        dates.push(format!("{} {start}", if start.as_str() > today { "starts" } else { "started" }));
    } else if let Some(created) = day("source_created_at") {
        dates.push(format!("created {created}"));
    }
    if let Some(due) = day("due_date") {
        let overdue = str_of(task, "state") != "done" && str_of(task, "hold") != "waiting" && !today.is_empty() && due.as_str() < today;
        dates.push(format!("{} {due}", if overdue { "OVERDUE" } else { "due" }));
    }
    dates
}

pub(crate) fn project_line(project: &Value) -> String {
    let counts = if project.get("open_count").is_some() {
        format!("  {} open, {} in progress", num(project, "open_count"), num(project, "active_count"))
    } else {
        String::new()
    };
    format!("{:>4} {}/{}  {}{counts}", num(project, "id"), str_of(project, "client_slug"), str_of(project, "slug"), str_of(project, "name"))
}

/// Task lines with each subtask under its parent when the parent is listed too (`  ↳`); a subtask whose parent isn't
/// listed says what it's part of.
pub(crate) fn nested_lines(tasks: &[Value]) -> Vec<String> {
    let ids: std::collections::HashSet<i64> = tasks.iter().map(|task| num(task, "id")).collect();
    let parent_of = |task: &Value| Some(num(task, "parent_id")).filter(|id| *id != 0 && ids.contains(id));
    let mut lines = Vec::new();
    let mut placed = std::collections::HashSet::new();
    fn place(task: &Value, depth: usize, tasks: &[Value], parent_of: &dyn Fn(&Value) -> Option<i64>, placed: &mut std::collections::HashSet<i64>, lines: &mut Vec<String>) {
        if !placed.insert(num(task, "id")) {
            return;
        }
        let line = task_line(task);
        lines.push(if depth == 0 {
            match str_of(task, "parent_title") {
                "" => line,
                parent => format!("{line}  [part of {parent}]"),
            }
        } else {
            format!("{}↳ {}", "  ".repeat(depth), line.trim_start())
        });
        for child in tasks.iter().filter(|child| parent_of(child) == Some(num(task, "id"))) {
            place(child, depth + 1, tasks, parent_of, placed, lines);
        }
    }
    for task in tasks.iter().filter(|task| parent_of(task).is_none()) {
        place(task, 0, tasks, &parent_of, &mut placed, &mut lines);
    }
    for task in tasks {
        place(task, 0, tasks, &parent_of, &mut placed, &mut lines);
    }
    lines
}


/// Days since 1970-01-01 for a "YYYY-MM-DD" date (proleptic Gregorian), so days can be added and compared.
pub(crate) fn day_number(day: &str) -> Option<i64> {
    let mut parts = day.split('-').map(|part| part.parse::<i64>().ok());
    let (year, month, date) = (parts.next()??, parts.next()??, parts.next()??);
    if parts.next().is_some() || !(1..=12).contains(&month) || !(1..=31).contains(&date) {
        return None;
    }
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let year_of_era = year - era * 400;
    let day_of_year = (153 * (if month > 2 { month - 3 } else { month + 9 }) + 2) / 5 + date - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    Some(era * 146_097 + day_of_era - 719_468)
}

pub(crate) fn day_string(number: i64) -> String {
    let z = number + 719_468;
    let era = z.div_euclid(146_097);
    let day_of_era = z - era * 146_097;
    let year_of_era = (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let mp = (5 * day_of_year + 2) / 153;
    let date = day_of_year - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{date:02}")
}

/// 0 for Monday … 6 for Sunday.
pub(crate) fn weekday(number: i64) -> i64 {
    (number + 3).rem_euclid(7)
}

/// The day a task counts for: a waiting task's is its follow-up day (none when it has none), any other's is the day it is planned for, else its due date.
pub(crate) fn scheduled_day(task: &Value) -> &str {
    if str_of(task, "hold") == "waiting" {
        return str_of(task, "follow_up_on");
    }
    Some(str_of(task, "planned_for")).filter(|day| !day.is_empty()).unwrap_or(str_of(task, "due_date"))
}

/// A task whose day (planned, else due) is tomorrow or earlier: what `pm today` lists.
pub(crate) fn is_due_soon(task: &Value, today: &str) -> bool {
    let day = scheduled_day(task);
    match (day_number(day.get(..10).unwrap_or(day)), day_number(today)) {
        (Some(number), Some(now)) => number <= now + 1,
        _ => false,
    }
}

/// The task to start next: of what `pm today` lists (overdue, or planned or due today or tomorrow), the one with the earliest day
/// that is not finished, not a pull request and has no agent working on it or waiting for you. Ties keep the list's order.
pub(crate) fn next_task<'a>(tasks: &'a [Value], today: &str) -> Option<&'a Value> {
    let day = |task: &'a Value| -> &'a str {
        let day = scheduled_day(task);
        day.get(..10).unwrap_or(day)
    };
    tasks.iter()
        .filter(|task| is_due_soon(task, today) && !matches!(str_of(task, "state"), "done" | "dropped") && str_of(task, "kind") != "pr"
            && !matches!(str_of(task, "thread_status"), "working" | "needs_you"))
        .min_by_key(|task| day(task))
}

/// A pull request that wants something done: failing checks, changes requested, open review comments or a merge conflict.
pub(crate) fn pr_needs_attention(task: &Value) -> bool {
    let status = &task["pr_status"];
    str_of(status, "checks") == "failing" || str_of(status, "review") == "changes_requested"
        || status["threads"].as_i64().unwrap_or(0) > 0 || str_of(status, "mergeable") == "conflicting"
}

/// When an event is on one of its days, as `event_line` writes it: "9:00 AM-9:30 AM", "from 11:00 PM", "until 2:00 AM" or "all day".
pub(crate) fn event_when(event: &Value, day: &str) -> String {
    let (start, end) = (str_of(event, "start_local"), str_of(event, "end_local"));
    let (start_day, end_day) = (start.get(..10).unwrap_or(start), end.get(..10).unwrap_or(end));
    if event["all_day"].as_bool() == Some(true) {
        return if end_day > start_day { format!("all day, through {end_day}") } else { "all day".to_string() };
    }
    match (start_day == day, end_day == day) {
        (true, true) => format!("{}-{}", clock::label(start), clock::label(end)),
        (true, false) => format!("from {}", clock::label(start)),
        (false, true) => format!("until {}", clock::label(end)),
        _ => "all day".to_string(),
    }
}

/// "Event  9:00 AM-9:30 AM  Standup  (Work)": a calendar event, marked so it is not taken for a task.
pub(crate) fn event_line(event: &Value, day: &str) -> String {
    let calendar = str_of(event, "calendar");
    format!("Event  {}  {}{}", event_when(event, day), str_of(event, "title"), if calendar.is_empty() { String::new() } else { format!("  ({calendar})") })
}

/// The first day an event is listed under (its `days` are the days it falls on in the range asked for).
fn event_days(event: &Value) -> Vec<&str> {
    event["days"].as_array().map(|days| days.iter().filter_map(Value::as_str).collect()).unwrap_or_default()
}

/// Scheduled tasks and calendar events under Overdue, Today, Tomorrow, Later this week, Next week and Later, as the web app groups them
/// (events before the tasks of the same day, each under the first of its days that is not past). An event that is over is not overdue:
/// it is not listed.
pub(crate) fn upcoming_text(tasks: &[Value], events: &[Value], today: &str) -> String {
    let now = day_number(today).unwrap_or(0);
    let end_of_week = now + 6 - weekday(now);
    let groups = ["Overdue", "Today", "Tomorrow", "Later this week", "Next week", "Later"];
    // (day, 0 for an event and 1 for a task so events come first, the line)
    let mut buckets: Vec<Vec<(String, u8, String)>> = vec![Vec::new(); groups.len()];
    let bucket_of = |number: i64| if number < now { 0 } else if number == now { 1 } else if number == now + 1 { 2 } else if number <= end_of_week { 3 } else if number <= end_of_week + 7 { 4 } else { 5 };
    for task in tasks {
        let day = scheduled_day(task);
        let Some(number) = day_number(day.get(..10).unwrap_or(day)) else { continue };
        buckets[bucket_of(number)].push((day.get(..10).unwrap_or(day).to_string(), 1, task_line(task)));
    }
    for event in events {
        let days = event_days(event);
        // One still going on today is today's; one that is over is not listed.
        let Some(day) = days.iter().find(|day| **day >= today).copied() else { continue };
        let Some(number) = day_number(day) else { continue };
        buckets[bucket_of(number)].push((day.to_string(), 0, event_line(event, day)));
    }
    let mut lines = Vec::new();
    for (name, mut list) in groups.iter().zip(buckets) {
        if list.is_empty() {
            continue;
        }
        list.sort_by(|left, right| (&left.0, left.1).cmp(&(&right.0, right.1)));
        lines.push((*name).to_string());
        lines.extend(list.iter().map(|(day, _, line)| format!("  {day}  {line}")));
    }
    lines.join("\n")
}

/// The first and last day of a month ("2026-12"), as "YYYY-MM-DD"; None if it is not one.
pub(crate) fn month_range(month: &str) -> Option<(String, String)> {
    let (year, number) = month.split_once('-').and_then(|(year, number)| Some((year.parse::<i64>().ok()?, number.parse::<usize>().ok()?)))?;
    if !(1..=12).contains(&number) || month.len() != 7 {
        return None;
    }
    let (next_year, next_number) = if number == 12 { (year + 1, 1) } else { (year, number + 1) };
    Some((format!("{year:04}-{number:02}-01"), day_string(day_number(&format!("{next_year:04}-{next_number:02}-01"))? - 1)))
}

/// A month ("2026-12") as a calendar of the scheduled tasks and events (a day's count under its number; weeks start on Sunday), then each
/// day's events and tasks. `completed` is the tasks finished on each past day (`{ "2026-12-10": [task, …] }`): a day that has some
/// says how many, and lists them, apart from what was scheduled.
pub(crate) fn calendar_text(tasks: &[Value], events: &[Value], completed: &Value, month: &str, today: &str) -> Result<String, String> {
    const NAMES: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    let bad = || format!("\"{month}\" is not a month: use YYYY-MM, like {}.", today.get(..7).unwrap_or("2026-12"));
    let (year, number) = month.split_once('-').and_then(|(year, number)| Some((year.parse::<i64>().ok()?, number.parse::<usize>().ok()?))).ok_or_else(bad)?;
    if !(1..=12).contains(&number) || month.len() != 7 {
        return Err(bad());
    }
    let first = day_number(&format!("{year:04}-{number:02}-01")).ok_or_else(bad)?;
    let (next_year, next_number) = if number == 12 { (year + 1, 1) } else { (year, number + 1) };
    let end = day_number(&format!("{next_year:04}-{next_number:02}-01")).ok_or_else(bad)?;
    // Each day's entries: (0 for an event and 1 for a task so events come first, the line).
    let mut days: std::collections::BTreeMap<i64, Vec<(u8, String)>> = std::collections::BTreeMap::new();
    for task in tasks {
        let day = scheduled_day(task);
        if let Some(found) = day_number(day.get(..10).unwrap_or(day)).filter(|found| (first..end).contains(found)) {
            days.entry(found).or_default().push((1, task_line(task)));
        }
    }
    for event in events {
        for day in event_days(event) {
            if let Some(found) = day_number(day).filter(|found| (first..end).contains(found)) {
                days.entry(found).or_default().push((0, event_line(event, day)));
            }
        }
    }
    let now = day_number(today).unwrap_or(0);
    for (day, list) in completed.as_object().into_iter().flatten() {
        let Some(found) = day_number(day).filter(|found| (first..end).contains(found) && *found < now) else { continue };
        let Some(list) = list.as_array().filter(|list| !list.is_empty()) else { continue };
        let entries = days.entry(found).or_default();
        entries.push((2, format!("Completed  {} {}", list.len(), if list.len() == 1 { "task" } else { "tasks" })));
        entries.extend(list.iter().map(|task| (3, format!("  {}", task_line(task)))));
    }
    for list in days.values_mut() {
        list.sort_by_key(|entry| entry.0);
    }
    let mut lines = vec![format!("{} {year}", NAMES[number - 1]), " Sun  Mon  Tue  Wed  Thu  Fri  Sat".to_string()];
    // The grid's weeks start on Sunday (`weekday` counts from Monday).
    let mut start = first - (weekday(first) + 1) % 7;
    while start < end {
        let (mut numbers, mut counts) = (String::new(), String::new());
        for found in start..start + 7 {
            if (first..end).contains(&found) {
                let date = found - first + 1;
                numbers.push_str(&if found == now { format!("[{date:>2}]") } else { format!(" {date:>2} ") });
                // The count is of what was scheduled (events and tasks), not of what was finished.
                counts.push_str(&days.get(&found).map(|list| list.iter().filter(|entry| entry.0 < 2).count()).filter(|count| *count > 0).map(|count| format!("{count:>3} ")).unwrap_or_else(|| "    ".to_string()));
            } else {
                numbers.push_str("    ");
                counts.push_str("    ");
            }
            numbers.push(' ');
            counts.push(' ');
        }
        lines.push(numbers.trim_end().to_string());
        lines.push(counts.trim_end().to_string());
        start += 7;
    }
    if days.is_empty() {
        lines.push(String::new());
        lines.push("Nothing is scheduled this month.".to_string());
    }
    for (found, list) in &days {
        lines.push(String::new());
        lines.push(format!("{} {}{}", ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][weekday(*found) as usize], day_string(*found), if *found == now { " (today)" } else if *found < now && list.iter().any(|entry| entry.0 == 1) { " (overdue)" } else { "" }));
        lines.extend(list.iter().map(|(_, line)| format!("  {line}")));
    }
    Ok(lines.join("\n"))
}

/// Keeps the tasks that someone else assigned to you and you have not seen. A server that does not know the question answers every task,
/// so the answer is checked here too.
pub(crate) fn only_assigned(list: Vec<Value>) -> Vec<Value> {
    list.into_iter().filter(|task| !str_of(task, "assigned_at").is_empty() && str_of(task, "assigned_ack_at").is_empty()).collect()
}

/// Tasks someone else assigned to you, each with who and when (the source may not say who).
pub(crate) fn assigned_text(list: &[Value]) -> String {
    if list.is_empty() {
        return "Nothing new has been assigned to you.".into();
    }
    let lines: Vec<String> = list.iter().map(|task| format!("  {}\n      {}", task_line(task), assigned_note(task))).collect();
    format!("Assigned to you ({}), `pm assigned --seen` says you have seen them\n{}", list.len(), lines.join("\n"))
}

/// "Assigned by Dana, 2 hours ago", or "Assigned to you" when the source does not say who.
pub(crate) fn assigned_note(task: &Value) -> String {
    let by = str_of(task, "assigned_by");
    let at = str_of(task, "assigned_at");
    let when = if at.is_empty() { String::new() } else { format!(", {}", crate::clock::ago(at)) };
    if by.is_empty() { format!("Assigned to you{when}") } else { format!("Assigned by {by}{when}") }
}

pub(crate) fn task_details(task: &Value) -> String {
    let mut lines = vec![task_line(task)];
    if !str_of(task, "assigned_at").is_empty() && str_of(task, "assigned_ack_at").is_empty() {
        lines.push(assigned_note(task));
    }
    let parent = str_of(task, "parent_title");
    if !parent.is_empty() {
        let id = num(task, "parent_id");
        lines.push(format!("Part of  {parent}{}", if id != 0 { format!(" (task {id})") } else { String::new() }));
    }
    for (label, field) in [("Status", "status"), ("Section", "section"), ("Created", "source_created_at"), ("Start", "start_date"), ("Due", "due_date"), ("URL", "url"), ("File", "file"), ("Branch", "branch")] {
        let value = str_of(task, field);
        if !value.is_empty() {
            lines.push(format!("{label:<8} {value}"));
        }
    }
    let repos = launch::repo_choices(None, Some(task));
    if !repos.is_empty() {
        lines.push(format!("{:<8} {}", if repos.len() > 1 { "Repos" } else { "Repo" }, repos.join(", ")));
    }
    let body = str_of(task, "body");
    if !body.is_empty() {
        lines.push(String::new());
        lines.push(body.to_string());
    }
    if let Some(pulls) = task["pull_requests"].as_array().filter(|list| !list.is_empty()) {
        lines.push(String::new());
        lines.push("Pull requests".into());
        lines.extend(pulls.iter().map(|pull| format!("  {}  {}", str_of(pull, "external_id"), str_of(pull, "title"))));
    }
    if let Some(threads) = task["thread_states"].as_array().filter(|list| !list.is_empty()) {
        lines.push(String::new());
        lines.push("Agents in T3 Code".into());
        lines.extend(threads.iter().map(|thread| format!("  {}  {}", str_of(thread, "status"), Some(str_of(thread, "title")).filter(|title| !title.is_empty()).unwrap_or(str_of(thread, "thread_id")))));
    }
    if let Some(subtasks) = task["subtasks"].as_array().filter(|list| !list.is_empty()) {
        lines.push(String::new());
        lines.push("Subtasks".into());
        lines.extend(subtasks.iter().map(task_line));
    }
    lines.join("\n")
}

/// "T3 Code", "Codex": how an agent app is named.
pub(crate) fn app_label(app: &str) -> &str {
    match app {
        "t3" => "T3 Code",
        "claude" => "Claude Code",
        "codex" => "Codex",
        other => other,
    }
}

/// What a run came to, in words.
pub(crate) fn outcome_label(outcome: &str) -> &str {
    match outcome {
        "merged" => "pull request merged",
        "pr_open" => "pull request open",
        "closed" => "pull request closed",
        "no_pr" => "finished with no pull request",
        "working" => "working",
        "needs_you" => "needs you",
        "open" => "thread open",
        "failed" => "did not start",
        "starting" => "starting",
        _ => "not followed",
    }
}

fn kind_label(kind: &str) -> &str {
    match kind {
        "reopened" => "reopened a thread",
        "new_thread" => "new thread",
        "fix_ci" => "fix failing checks",
        "address_review" => "answer the review",
        _ => "started",
    }
}

/// A task's agent runs, newest first: when, which app and model, what kind, and how it ended.
pub(crate) fn task_runs_text(runs: &Value) -> String {
    let list = runs.as_array().cloned().unwrap_or_default();
    if list.is_empty() {
        return "No agent has been started on this task.".to_string();
    }
    list.iter().map(|run| {
        let model = Some(str_of(run, "model")).filter(|model| !model.is_empty()).map(|model| format!(" · {model}")).unwrap_or_default();
        let pull = run["thread"]["pr_url"].as_str().map(|url| format!("  {url}")).unwrap_or_default();
        format!("{}  {}{model}  {}, {}{pull}", str_of(run, "started_at").get(..10).unwrap_or(""), app_label(str_of(run, "app")), kind_label(str_of(run, "kind")), outcome_label(str_of(run, "outcome")))
    }).collect::<Vec<_>>().join("\n")
}

/// How agents did: the totals, then runs by app, by model and by kind.
pub(crate) fn run_stats_text(stats: &Value) -> String {
    let days = num(stats, "days");
    if num(stats, "runs") == 0 {
        return format!("No agent has been started in the last {days} days.");
    }
    let followed = num(stats, "followed");
    let share = if followed > 0 { format!(" ({}% of the {followed} that were followed)", num(stats, "merged") * 100 / followed) } else { String::new() };
    let mut lines = vec![format!("Last {days} days: {} runs, {} ended in a merged pull request{share}.", num(stats, "runs"), num(stats, "merged"))];
    for (title, key) in [("By app", "by_app"), ("By model", "by_model"), ("By kind", "by_kind")] {
        let rows = stats[key].as_array().cloned().unwrap_or_default();
        if rows.is_empty() {
            continue;
        }
        lines.push(String::new());
        lines.push(title.to_string());
        for row in rows {
            let name = match key {
                "by_app" => app_label(str_of(&row, "app")).to_string(),
                "by_model" => format!("{} · {}", app_label(str_of(&row, "app")), Some(str_of(&row, "model")).filter(|model| !model.is_empty()).unwrap_or("default model")),
                _ => kind_label(str_of(&row, "kind")).to_string(),
            };
            let followed = num(&row, "runs") - num(&row, "unknown") - num(&row, "starting");
            lines.push(format!("  {name:<28} {:>3} runs, {} merged of {followed} followed, {} did not start", num(&row, "runs"), num(&row, "merged"), num(&row, "failed")));
        }
    }
    lines.join("\n")
}

#[cfg(test)]
mod assigned_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_new_assignment_says_who_when_the_source_does_and_stays_quiet_about_it_when_not() {
        let by = json!({ "id": 4, "title": "Fix login", "state": "open", "assigned_by": "Dana", "assigned_at": "2026-12-10T04:00:00.000Z" });
        let unknown = json!({ "id": 5, "title": "Quiet", "state": "open", "assigned_at": "2026-12-10T04:00:00.000Z" });
        assert!(assigned_note(&by).starts_with("Assigned by Dana"));
        assert!(assigned_note(&unknown).starts_with("Assigned to you"));
        let text = assigned_text(&[by, unknown]);
        assert!(text.starts_with("Assigned to you (2)") && text.contains("Fix login") && text.contains("Quiet"));
        assert_eq!(assigned_text(&[]), "Nothing new has been assigned to you.");
        // A server that ignores the question answers every task; an acknowledged one is not new either.
        let plain = json!({ "id": 6, "title": "Plain", "state": "open" });
        let seen = json!({ "id": 7, "title": "Seen", "assigned_at": "2026-12-10T04:00:00.000Z", "assigned_ack_at": "2026-12-10T05:00:00.000Z" });
        assert!(only_assigned(vec![plain, seen]).is_empty());
    }
}
