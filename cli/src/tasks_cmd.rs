//! Making, changing and deleting tasks.

use super::*;

/// The destination whose label contains `wanted` (case-insensitive); an error naming the choices when none or several do.
pub(crate) fn pick_destination<'a>(destinations: &'a [Value], wanted: Option<&str>) -> Result<&'a Value> {
    let Some(wanted) = wanted else { return destinations.first().ok_or_else(|| coded("invalid_input", "This project has nowhere to make tasks")) };
    let wanted = wanted.to_lowercase();
    let matches: Vec<&Value> = destinations.iter().filter(|item| str_of(item, "label").to_lowercase().contains(&wanted)).collect();
    match matches.as_slice() {
        [only] => Ok(only),
        [] => Err(coded("invalid_input", format!("No destination matches \"{wanted}\". Run `pm new -p <project> --destinations` to see them"))),
        _ => Err(coded("invalid_input", format!("\"{wanted}\" matches more than one: {}", matches.iter().map(|item| str_of(item, "label")).collect::<Vec<_>>().join("; ")))),
    }
}

pub(crate) fn new_task(api: &Api, args: NewArgs, out: &Out) -> Result<()> {
    let found = api.get(&format!("/projects/{}/destinations", encode(&args.project)))?;
    let destinations = found["destinations"].as_array().cloned().unwrap_or_default();
    if args.destinations {
        let text = if destinations.is_empty() { "This project has nowhere to make tasks yet: connect it to GitHub, ClickUp or Linear. (pm reads and changes Jira issues but cannot make them.)".to_string() } else { destinations.iter().map(|item| str_of(item, "label").to_string()).collect::<Vec<_>>().join("\n") };
        out.done(text, json!({ "destinations": destinations, "problems": found["problems"] }));
        return Ok(());
    }
    let title = args.title.as_deref().map(str::trim).filter(|title| !title.is_empty()).ok_or_else(|| coded("invalid_input", "Give the task a title: pm new \"Fix the nav\" -p client/project"))?;
    let mut body = json!({ "project": args.project, "title": title, "assign_to_me": !args.unassigned });
    if let Some(text) = &args.body { body["body"] = json!(text); }
    if let Some(when) = &args.due {
        // Today, tomorrow, monday, +N or a date, as `pm due` takes them; "none" is the same as leaving it out.
        if let Some(day) = due_day(when, &today())? { body["due_date"] = json!(day); }
    }
    // Only chosen when asked; otherwise the API uses the project's first.
    if args.destination.is_some() {
        let chosen = pick_destination(&destinations, args.destination.as_deref())?;
        body["destination"] = json!({ "source": chosen["source"], "kind": chosen["kind"], "id": chosen["id"] });
    }
    let task = api.post("/tasks", &body)?;
    let message = task.get("message").and_then(Value::as_str).unwrap_or("Created");
    out.done(format!("{}\n{message}", task_line(&task)), json!({ "task": task }));
    Ok(())
}

/// A description read from a file, or from standard input for `-`.
pub(crate) fn read_description(path: &str) -> Result<String> {
    use std::io::Read;
    if path == "-" {
        let mut text = String::new();
        std::io::stdin().read_to_string(&mut text).context("could not read the description from standard input")?;
        return Ok(text);
    }
    std::fs::read_to_string(path).with_context(|| format!("could not read {path}"))
}

/// What deleting a task says before it happens: where it goes, and that it cannot be undone. GitHub cannot delete issues.
pub(crate) fn delete_warning(task: &Value) -> String {
    let name = format!("{} \u{201C}{}\u{201D}", str_of(task, "external_id"), str_of(task, "title"));
    match str_of(task, "source") {
        "github" => format!("GitHub cannot delete issues, so {name} will be closed as not planned instead."),
        source => format!("Delete {name} in {}? It is removed there as well as from pm, and that cannot be undone.", capitalised(source)),
    }
}

pub(crate) fn capitalised(word: &str) -> String {
    let mut letters = word.chars();
    letters.next().map(|first| first.to_uppercase().collect::<String>() + letters.as_str()).unwrap_or_default()
}

/// `pm delete <id>`: asks (on a terminal) and then deletes at the source. Without a terminal it needs `--yes`.
pub(crate) fn delete_task(api: &Api, id: u64, yes: bool, out: &Out) -> Result<()> {
    use std::io::{IsTerminal, Write};
    let task = api.get(&format!("/tasks/{id}"))?;
    if str_of(&task, "kind") == "pr" {
        anyhow::bail!("Pull requests are closed or merged on GitHub, not deleted");
    }
    if !yes {
        if !std::io::stdin().is_terminal() {
            anyhow::bail!("{} Run it again with --yes to go ahead.", delete_warning(&task));
        }
        print!("{} [y/N] ", delete_warning(&task));
        std::io::stdout().flush().ok();
        let mut answer = String::new();
        std::io::stdin().read_line(&mut answer).context("could not read the answer")?;
        if !matches!(answer.trim().to_lowercase().as_str(), "y" | "yes") {
            out.done("Nothing was deleted.", json!({ "deleted": false }));
            return Ok(());
        }
    }
    let result = api.delete(&format!("/tasks/{id}"))?;
    out.done(str_of(&result, "message"), result.clone());
    Ok(())
}

pub(crate) fn set_status(api: &Api, id: u64, status: &str, out: &Out) -> Result<()> {
    let task = api.patch(&format!("/tasks/{id}"), &json!({ "status": status }))?;
    // GitHub, ClickUp and Linear say what they changed ("Moved ENG-5 to Done").
    let text = match task.get("message").and_then(Value::as_str) {
        Some(message) => format!("{}\n{message}", task_line(&task)),
        None => task_line(&task),
    };
    out.done(text, json!({ "task": task }));
    Ok(())
}

/// Where a pull request stands, as the end of a task line (", CI failing, changes requested, 2 open comments, merge conflict").
/// Only what is known is said; nothing for a task with no pull request.
pub(crate) fn pr_standing(status: &Value) -> String {
    let mut parts: Vec<String> = Vec::new();
    match str_of(status, "checks") {
        "failing" => parts.push("CI failing".into()),
        "passing" => parts.push("CI passing".into()),
        "pending" => parts.push("CI running".into()),
        _ => {}
    }
    match str_of(status, "review") {
        "changes_requested" => parts.push("changes requested".into()),
        "approved" => parts.push("approved".into()),
        "review_required" => parts.push("review needed".into()),
        _ => {}
    }
    match status["threads"].as_i64() {
        Some(1) => parts.push("1 open comment".into()),
        Some(count) if count > 1 => parts.push(format!("{count} open comments")),
        _ => {}
    }
    if str_of(status, "mergeable") == "conflicting" {
        parts.push("merge conflict".into());
    }
    parts.iter().map(|part| format!(", {part}")).collect()
}
