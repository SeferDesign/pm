//! Runs a parsed command: the one place each `pm` subcommand is matched to what does it.

use super::*;

pub(crate) fn run(command: Cmd, out: &Out) -> Result<()> {
    let mut config = config::load()?;
    match command {
        Cmd::Login(args) => return login(config, args, out),
        Cmd::Logout => return logout(config, out),
        Cmd::Config(args) => {
            if let Some(editor) = args.editor {
                config.editor = Some(editor).filter(|editor| !editor.trim().is_empty());
            }
            let path = config::save(&config)?;
            out.done(format!("Saved {}", path.display()), json!({ "editor": config.editor }));
            return Ok(());
        }
        Cmd::Agent(AgentArgs { command: Some(AgentSub::Install), standby, .. }) => return agent::install(standby, out),
        Cmd::Agent(AgentArgs { command: Some(AgentSub::Uninstall), .. }) => return agent::uninstall(out),
        _ => {}
    }
    let api = Api::for_config(&config);
    let editor = config.editor();
    match command {
        Cmd::Login(_) | Cmd::Logout | Cmd::Config(_) => unreachable!(),
        Cmd::Status => status(&api, out),
        Cmd::Ls(args) => {
            // Waiting and in review are marks on open tasks.
            let (state, hold) = match args.state.as_deref() {
                Some(held @ ("waiting" | "in_review")) => (Some("open".to_string()), Some(held.to_string())),
                _ => (args.state, None),
            };
            let path = format!("/tasks{}", query(&[
                ("client", args.client), ("project", args.project), ("source", args.source), ("state", state), ("hold", hold),
                ("stale", args.stale.clone()), ("q", args.q), ("limit", Some(args.limit.to_string())),
            ]));
            let tasks = api.get(&path)?;
            let list = tasks.as_array().cloned().unwrap_or_default();
            let text = if list.is_empty() {
                if args.stale.is_some() { "No stale tasks.".to_string() } else { "No tasks.".to_string() }
            } else if args.stale.is_some() {
                // The stalest first, each with how long it has been quiet (an older server ignores the filter and lists everything).
                list.iter().map(|task| match task.get("idle_days").and_then(Value::as_u64) { Some(days) => format!("{}  quiet {days}d", task_line(task)), None => task_line(task) }).collect::<Vec<_>>().join("\n")
            } else { nested_lines(&list).join("\n") };
            out.done(text, json!({ "tasks": tasks }));
            Ok(())
        }
        Cmd::Show { id } => {
            let task = api.get(&format!("/tasks/{id}"))?;
            out.done(task_details(&task), json!({ "task": task }));
            Ok(())
        }
        Cmd::Url { id, copy } => {
            // The task must exist; the address is the server's own web address with the task's page on it.
            let task = api.get(&format!("/tasks/{id}"))?;
            let session = api.get("/session")?;
            let web = session["web_url"].as_str().ok_or_else(|| coded("not_found", "the server does not know its web address; set PUBLIC_APP_URL on it"))?;
            let url = format!("{}/tasks/{}", web.trim_end_matches('/'), task["id"].as_u64().unwrap_or(id));
            if copy {
                launch::copy_text(&url)?;
                out.done(format!("Copied {url}"), json!({ "url": url }));
            } else {
                out.done(url.clone(), json!({ "url": url }));
            }
            Ok(())
        }
        Cmd::Due { id, when } => {
            let day = due_day(&when, &today())?;
            let task = api.patch(&format!("/tasks/{id}"), &json!({ "due_date": day }))?;
            let message = task.get("message").and_then(Value::as_str).unwrap_or("Changed the due date");
            out.done(format!("{message}: {}", task_line(&task)), json!({ "task": task }));
            Ok(())
        }
        Cmd::Describe { id, text, file, clear } => {
            let body = match (text, file, clear) {
                (_, _, true) => Value::Null,
                (Some(text), _, _) => json!(text),
                (None, Some(path), _) => json!(read_description(&path)?),
                (None, None, false) => return Err(coded("invalid_input", "Give the description: pm describe 12 \"text\", --file PATH, or --clear")),
            };
            let task = api.patch(&format!("/tasks/{id}"), &json!({ "body": body }))?;
            let message = task.get("message").and_then(Value::as_str).unwrap_or("Changed the description");
            out.done(format!("{message}: {}", task_line(&task)), json!({ "task": task }));
            Ok(())
        }
        Cmd::New(args) => new_task(&api, args, out),
        Cmd::Start { id } => set_status(&api, id, "in_progress", out),
        Cmd::InReview { id } => set_status(&api, id, "in_review", out),
        Cmd::Done { id } => set_status(&api, id, "done", out),
        Cmd::Reopen { id } => set_status(&api, id, "open", out),
        Cmd::Drop { id } => set_status(&api, id, "dropped", out),
        Cmd::Delete { id, yes } => delete_task(&api, id, yes, out),
        Cmd::Search { text } => {
            let found = api.get(&format!("/search{}", query(&[("q", Some(text.join(" ")))])))?;
            let mut lines = Vec::new();
            for task in found["tasks"].as_array().cloned().unwrap_or_default() {
                lines.push(format!("task     {}", task_line(&task).trim_start()));
            }
            for project in found["projects"].as_array().cloned().unwrap_or_default() {
                lines.push(format!("project  {}", project_line(&project).trim_start()));
            }
            for client in found["clients"].as_array().cloned().unwrap_or_default() {
                lines.push(format!("client   {}  {}", str_of(&client, "slug"), str_of(&client, "name")));
            }
            out.done(if lines.is_empty() { "Nothing found.".to_string() } else { lines.join("\n") }, json!({ "results": found }));
            Ok(())
        }
        Cmd::Clients { status } => {
            let clients = api.get(&format!("/clients{}", query(&[("status", Some(status.unwrap_or_else(|| "active".into())))])))?;
            let text = clients.as_array().map(|list| list.iter().map(|client| format!(
                "{:<24} {:>3} projects {:>4} open {:>3} in progress{}",
                str_of(client, "slug"), num(client, "project_count"), num(client, "open_count"), num(client, "active_count"),
                match str_of(client, "status") { "paused" => "  (paused)", "done" => "  (done)", _ => "" },
            )).collect::<Vec<_>>().join("\n")).filter(|text| !text.is_empty()).unwrap_or_else(|| "No clients.".into());
            out.done(text, json!({ "clients": clients }));
            Ok(())
        }
        Cmd::Note(NoteCmd { command }) => note_command(command, &api, out),
        Cmd::Client(ClientCmd { command: ClientSub::Add { name, color } }) => {
            let client = api.post("/clients", &json!({ "name": name, "color": color }))?;
            out.done(format!("Added client {} ({})", str_of(&client, "name"), str_of(&client, "slug")), json!({ "client": client }));
            Ok(())
        }
        Cmd::Client(ClientCmd { command: ClientSub::Edit { client, name, color, instructions, status } }) => {
            let mut body = json!({});
            if let Some(name) = name { body["name"] = json!(name); }
            if let Some(color) = color { body["color"] = json!(color); }
            if let Some(status) = status { body["status"] = json!(status); }
            if let Some(instructions) = instructions { body["instructions"] = json!(instructions); }
            let client = api.patch(&format!("/clients/{}", encode(&client)), &body)?;
            out.done(format!("Saved client {} ({})", str_of(&client, "name"), str_of(&client, "slug")), json!({ "client": client }));
            Ok(())
        }
        Cmd::Projects { client, status, q } => {
            let projects = api.get(&format!("/projects{}", query(&[("client", client), ("status", status), ("q", q)])))?;
            let text = projects.as_array().map(|list| list.iter().map(project_line).collect::<Vec<_>>().join("\n"))
                .filter(|text| !text.is_empty()).unwrap_or_else(|| "No projects.".into());
            out.done(text, json!({ "projects": projects }));
            Ok(())
        }
        Cmd::Project(ProjectCmd { command }) => project(&api, command, out),
        Cmd::Agent(args) if args.standby => agent::run_standby(&api, args.once, out),
        Cmd::Agent(args) => agent::run(&api, editor.as_deref(), args.once, out),
    }
}

/// A project's id from its id, slug or client/slug.
pub(crate) fn project_id(api: &Api, reference: &str) -> Result<i64> {
    let project = api.get(&format!("/projects/{}", encode(reference)))?;
    project["id"].as_i64().ok_or_else(|| coded("not_found", format!("no project {reference}")))
}
