//! Task, project and date lines as the terminal prints them.

use super::*;
use chrono::Datelike;

pub(crate) fn str_of<'a>(value: &'a Value, field: &str) -> &'a str {
    value.get(field).and_then(Value::as_str).unwrap_or("")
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
    let mut dates: String = task_dates(task, &today(), &late_before(chrono::Local::now().naive_local())).iter().map(|date| format!(", {date}")).collect();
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
    chrono::Local::now().format("%F").to_string()
}

/// From this hour (local time) a day that has passed is late.
const OVERDUE_HOUR: i64 = 6;

/// The first day that is not late yet, as YYYY-MM-DD: days before it are overdue. Today, or yesterday until 6am.
pub(crate) fn late_before(now: chrono::NaiveDateTime) -> String {
    (now - chrono::Duration::hours(OVERDUE_HOUR)).format("%F").to_string()
}

/// The dates the web app shows: the start date ("starts" ahead, "started" since) or else the created date, and the
/// due date ("overdue" once past, unless done).
pub(crate) fn task_dates(task: &Value, today: &str, late_before: &str) -> Vec<String> {
    let day = |field: &str| Some(str_of(task, field)).filter(|value| !value.is_empty()).map(|value| value.chars().take(10).collect::<String>());
    let mut dates = Vec::new();
    if let Some(start) = day("start_date") {
        dates.push(format!("{} {start}", if start.as_str() > today { "starts" } else { "started" }));
    } else if let Some(created) = day("source_created_at") {
        dates.push(format!("created {created}"));
    }
    if let Some(due) = day("due_date") {
        let overdue = str_of(task, "state") != "done" && str_of(task, "hold") != "waiting" && due.as_str() < late_before;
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


/// Days since 1970-01-01 for a "YYYY-MM-DD" date, so days can be added and compared.
pub(crate) fn day_number(day: &str) -> Option<i64> {
    let date = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").ok()?;
    Some(i64::from(date.num_days_from_ce()) - UNIX_EPOCH_FROM_CE)
}

pub(crate) fn day_string(number: i64) -> String {
    i32::try_from(number + UNIX_EPOCH_FROM_CE).ok()
        .and_then(chrono::NaiveDate::from_num_days_from_ce_opt)
        .map(|date| date.format("%Y-%m-%d").to_string())
        .unwrap_or_default()
}

/// Day 1 of the Common Era is 0001-01-01, so 1970-01-01 is this many days in.
const UNIX_EPOCH_FROM_CE: i64 = 719_163;

/// 0 for Monday … 6 for Sunday.
pub(crate) fn weekday(number: i64) -> i64 {
    (number + 3).rem_euclid(7)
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
        lines.push("Agents".into());
        lines.extend(threads.iter().map(|thread| format!("  {}  {}", str_of(thread, "status"), Some(str_of(thread, "title")).filter(|title| !title.is_empty()).unwrap_or(str_of(thread, "thread_id")))));
    }
    if let Some(subtasks) = task["subtasks"].as_array().filter(|list| !list.is_empty()) {
        lines.push(String::new());
        lines.push("Subtasks".into());
        lines.extend(subtasks.iter().map(task_line));
    }
    lines.join("\n")
}

/// The day to give a task as its due date: `None` clears it. `today` is "YYYY-MM-DD".
pub(crate) fn due_day(when: &str, today: &str) -> Result<Option<String>> {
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

#[cfg(test)]
mod assigned_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_new_assignment_says_who_when_the_source_does() {
        let by = json!({ "id": 4, "title": "Fix login", "state": "open", "assigned_by": "Dana", "assigned_at": "2026-12-10T04:00:00.000Z" });
        let unknown = json!({ "id": 5, "title": "Quiet", "state": "open", "assigned_at": "2026-12-10T04:00:00.000Z" });
        assert!(assigned_note(&by).starts_with("Assigned by Dana"));
        assert!(assigned_note(&unknown).starts_with("Assigned to you"));
    }
}
