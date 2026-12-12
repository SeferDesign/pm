//! Making, changing and deleting tasks and repositories, and pull requests.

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
        if let Some(day) = plan_day(when, &today())? { body["due_date"] = json!(day); }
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

/// The Linear team to make the project in: the one named by `wanted` (its key, or part of its name), or the only one there is.
pub(crate) fn pick_team(api: &Api, wanted: Option<&str>) -> Result<Value> {
    let found = api.get("/accounts/linear/locations")?;
    let teams: Vec<Value> = found["locations"].as_array().cloned().unwrap_or_default().into_iter().filter(|item| str_of(item, "kind") == "team").collect();
    let names = |list: &[&Value]| list.iter().map(|item| format!("{} ({})", str_of(item, "name"), str_of(item, "id"))).collect::<Vec<_>>().join("; ");
    let all: Vec<&Value> = teams.iter().collect();
    let pick = |list: Vec<&Value>, message: String| match list.as_slice() { [only] => Ok((*only).clone()), _ => Err(coded("invalid_input", message)) };
    match wanted {
        None if teams.is_empty() => Err(coded("invalid_input", found["problems"].as_array().and_then(|list| list.first()).and_then(Value::as_str).unwrap_or("No Linear teams found. Connect a Linear account with `pm connect linear`").to_string())),
        None => pick(all.clone(), format!("Which Linear team? Pass --team: {}", names(&all))),
        Some(wanted) => {
            let lower = wanted.to_lowercase();
            if let Some(exact) = teams.iter().find(|item| str_of(item, "id").to_lowercase() == lower) { return Ok(exact.clone()); }
            let matching: Vec<&Value> = teams.iter().filter(|item| str_of(item, "name").to_lowercase().contains(&lower)).collect();
            let message = if matching.is_empty() { format!("No Linear team matches \"{wanted}\". Yours: {}", names(&all)) } else { format!("\"{wanted}\" matches more than one Linear team: {}", names(&matching)) };
            pick(matching, message)
        }
    }
}

/// The `new_github_repo` an onboarding request carries, when --github-repo was given.
pub(crate) fn repo_request(flags: &RepoFlags) -> Option<Value> {
    let name = flags.github_repo.as_deref()?.trim();
    let mut repo = json!({ "private": !flags.public });
    if !name.is_empty() { repo["name"] = json!(name); }
    if let Some(owner) = flags.github_owner.as_deref().map(str::trim).filter(|owner| !owner.is_empty()) { repo["owner"] = json!(owner); }
    Some(repo)
}

/// The lines onboarding prints for what it made at Linear and GitHub.
pub(crate) fn onboarded_lines(made: &Value) -> Vec<String> {
    let mut lines = vec![str_of(made, "message").to_string()];
    for (label, value) in [("Linear initiative", &made["linear"]["initiative"]), ("Linear project", &made["linear"]["project"]), ("GitHub repository", &made["github"]["repo"])] {
        if !value.is_null() { lines.push(format!("{label:<18} {}", str_of(value, "url"))); }
    }
    lines
}

pub(crate) fn onboard(api: &Api, args: OnboardArgs, out: &Out) -> Result<()> {
    let mut body = json!({ "name": args.name, "management": args.management });
    if let Some(repo) = repo_request(&args.repo) {
        if args.project.as_deref().map(str::trim).filter(|project| !project.is_empty()).is_none() {
            return Err(coded("invalid_input", "A repository is made for the first project: give one with -p \"<project>\""));
        }
        body["new_github_repo"] = repo;
    }
    if let Some(project) = args.project.as_deref().map(str::trim).filter(|project| !project.is_empty()) {
        body["project_name"] = json!(project);
        if args.management == "internal" {
            let team = pick_team(api, args.team.as_deref())?;
            body["linear_team"] = team["id"].clone();
            if !team["account_id"].is_null() { body["linear_account"] = team["account_id"].clone(); }
        }
    }
    let made = api.post("/onboarding", &body)?;
    out.done(onboarded_lines(&made).join("\n"), made);
    Ok(())
}

pub(crate) fn onboard_project(api: &Api, args: OnboardProjectArgs, out: &Out) -> Result<()> {
    let team = pick_team(api, args.team.as_deref())?;
    let mut body = json!({ "kind": "project", "client": args.client, "project_name": args.name, "linear_team": team["id"] });
    if !team["account_id"].is_null() { body["linear_account"] = team["account_id"].clone(); }
    if let Some(repo) = repo_request(&args.repo) { body["new_github_repo"] = repo; }
    let made = api.post("/onboarding", &body)?;
    out.done(onboarded_lines(&made).join("\n"), made);
    Ok(())
}

/// `pm new-repo`: makes a GitHub repository (or, with --owners, lists where one can be made).
pub(crate) fn new_repo(api: &Api, args: NewRepoArgs, out: &Out) -> Result<()> {
    if args.owners {
        let found = api.get("/accounts/github/owners")?;
        let owners = found["owners"].as_array().cloned().unwrap_or_default();
        let mut lines: Vec<String> = owners.iter().map(|owner| format!("{:<30} {}{}", str_of(owner, "login"),
            if str_of(owner, "kind") == "org" { "organization" } else { "personal account" },
            if str_of(owner, "account").is_empty() || str_of(owner, "account") == str_of(owner, "login") { String::new() } else { format!(" (via {})", str_of(owner, "account")) })).collect();
        lines.extend(problems(&found));
        out.done(if lines.is_empty() { "No GitHub account is connected. Run `pm connect github`.".into() } else { lines.join("\n") }, json!({ "owners": owners, "problems": found["problems"] }));
        return Ok(());
    }
    let name = args.name.as_deref().map(str::trim).filter(|name| !name.is_empty()).ok_or_else(|| coded("invalid_input", "Give the repository a name: pm new-repo my-site"))?;
    let mut body = json!({ "name": name, "private": !args.public });
    if let Some(owner) = args.owner.as_deref().map(str::trim).filter(|owner| !owner.is_empty()) { body["owner"] = json!(owner); }
    if let Some(description) = args.description.as_deref().map(str::trim).filter(|text| !text.is_empty()) { body["description"] = json!(description); }
    if let Some(project) = &args.project { body["project"] = json!(project); }
    let made = api.post("/github/repos", &body)?;
    out.done(format!("{}\n{}", str_of(&made, "message"), str_of(&made["repo"], "url")), made);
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

/// `pm pr <id>`: a task's pull request, read live, or its failed checks run again.
pub(crate) fn pull_request(api: &Api, id: u64, rerun: bool, out: &Out) -> Result<()> {
    if rerun {
        let result = api.post(&format!("/tasks/{id}/pull-request/rerun"), &json!({}))?;
        out.done(str_of(&result, "message").to_string(), json!({ "result": result }));
        return Ok(());
    }
    let pull = api.get(&format!("/tasks/{id}/pull-request"))?;
    out.done(pull_text(&pull), json!({ "pull_request": pull }));
    Ok(())
}

/// A pull request's live details as text: the checks (each failing one named), the review, and the open comments.
pub(crate) fn pull_text(pull: &Value) -> String {
    let mut lines = vec![format!("{}  #{}", str_of(pull, "title"), num(pull, "number")), str_of(pull, "url").to_string(), format!("Branch   {}", str_of(pull, "head_ref"))];
    let standing = pr_standing(&json!({ "checks": pull["pr_checks"], "review": pull["pr_review"], "mergeable": pull["pr_mergeable"], "threads": pull["pr_threads"] }));
    lines.push(format!("Standing {}", if standing.is_empty() { "nothing known yet".to_string() } else { standing.trim_start_matches(", ").to_string() }));
    let checks = pull["checks"].as_array().cloned().unwrap_or_default();
    if !checks.is_empty() {
        lines.push(String::new());
        lines.push("Checks".into());
        for check in checks.iter().filter(|check| str_of(check, "state") != "passing") {
            lines.push(format!("  {}  {}{}", str_of(check, "state"), str_of(check, "name"), Some(str_of(check, "url")).filter(|url| !url.is_empty()).map(|url| format!("  {url}")).unwrap_or_default()));
        }
        lines.push(format!("  ({} of {} passing)", checks.iter().filter(|check| str_of(check, "state") == "passing").count(), checks.len()));
    }
    let requested = pull["requested_changes"].as_array().cloned().unwrap_or_default();
    if !requested.is_empty() {
        lines.push(String::new());
        lines.push("Changes requested".into());
        lines.extend(requested.iter().map(|review| format!("  {}: {}", str_of(review, "author"), str_of(review, "body").lines().next().unwrap_or(""))));
    }
    let threads = pull["threads"].as_array().cloned().unwrap_or_default();
    if !threads.is_empty() {
        lines.push(String::new());
        lines.push("Open comments".into());
        for thread in &threads {
            let place = Some(str_of(thread, "path")).filter(|path| !path.is_empty()).map(|path| match thread["line"].as_i64() { Some(line) => format!("{path}:{line}"), None => path.to_string() }).unwrap_or_else(|| "general".into());
            let first = thread["comments"].as_array().and_then(|list| list.first()).cloned().unwrap_or(Value::Null);
            lines.push(format!("  {place}  {}: {}", str_of(&first, "author"), str_of(&first, "body").lines().next().unwrap_or("")));
        }
    }
    lines.join("\n")
}
