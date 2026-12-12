//! `pm`: every client project and task in one place, from the terminal. It talks to the pm API (the local Docker stack
//! by default) and starts work on this Mac. Run `pm --help`, or see docs/cli.md.

mod accounts_cmd;
mod agent;
mod api;
mod args;
mod clock;
mod config;
#[cfg(test)]
mod contract_tests;
mod launch;
mod login;
mod notes;
mod notes_cmd;
mod notify_cmd;
mod oauth;
mod out;
mod plan_cmd;
mod pm_notes;
mod project_cmd;
mod render;
mod tasks_cmd;

use std::path::Path;

use anyhow::{Context, Result};
use clap::{Args, Parser, Subcommand};
use serde_json::{Value, json};

use crate::accounts_cmd::*;
use crate::api::{Api, encode, query};
use crate::args::*;
use crate::config::Config;
use crate::launch::Action;
use crate::login::*;
use crate::notes_cmd::*;
use crate::notify_cmd::*;
use crate::out::{Out, coded};
use crate::plan_cmd::*;
use crate::project_cmd::*;
use crate::render::*;
use crate::tasks_cmd::*;

fn main() {
    let json_requested = std::env::args().any(|argument| argument == "--json");
    let cli = match Cli::try_parse() {
        Ok(cli) => cli,
        Err(error) if json_requested && error.use_stderr() => {
            println!("{}", out::usage_failure(&error.to_string()));
            std::process::exit(2);
        }
        Err(error) => error.exit(),
    };
    let out = Out { json: cli.json };
    if let Err(error) = run(cli.command, &out) {
        if out.json {
            println!("{}", out::failure(&error));
        } else {
            eprintln!("pm: {error:#}");
        }
        std::process::exit(1);
    }
}

fn run(command: Cmd, out: &Out) -> Result<()> {
    let mut config = config::load()?;
    match command {
        Cmd::Login(args) => return login(config, args, out),
        Cmd::Logout => return logout(config, out),
        Cmd::Config(args) => {
            if let Some(editor) = args.editor {
                config.editor = Some(editor).filter(|editor| !editor.trim().is_empty());
            }
            if let Some(notes) = args.notes {
                config.notes = Some(notes.trim().to_string()).filter(|notes| !notes.is_empty());
                if let Some(folder) = config.notes.as_deref().filter(|folder| !Path::new(folder).is_dir()) {
                    out.say(format!("Note: {folder} is not a folder (saved anyway)"));
                }
            }
            let path = config::save(&config)?;
            out.done(format!("Saved {}", path.display()), json!({ "editor": config.editor, "notes": config.notes }));
            return Ok(());
        }
        Cmd::Agent(AgentArgs { command: Some(AgentSub::Install), .. }) => return agent::install(out),
        Cmd::Agent(AgentArgs { command: Some(AgentSub::Uninstall), .. }) => return agent::uninstall(out),
        _ => {}
    }
    let api = Api::for_config(&config);
    let editor = config.editor();
    match command {
        Cmd::Login(_) | Cmd::Logout | Cmd::Config(_) => unreachable!(),
        Cmd::PushNotes => notes_push(&config, &api, out),
        Cmd::Status => status(&api, out),
        Cmd::Ls(args) => {
            let path = format!("/tasks{}", query(&[
                ("client", args.client), ("project", args.project), ("source", args.source), ("state", args.state),
                ("focus", args.focus.then(|| "true".into())), ("q", args.q), ("limit", Some(args.limit.to_string())),
            ]));
            let tasks = api.get(&path)?;
            let list = tasks.as_array().cloned().unwrap_or_default();
            let text = if list.is_empty() { "No tasks.".to_string() } else { nested_lines(&list).join("\n") };
            out.done(text, json!({ "tasks": tasks }));
            Ok(())
        }
        Cmd::Show { id } => {
            let task = api.get(&format!("/tasks/{id}"))?;
            out.done(task_details(&task), json!({ "task": task }));
            Ok(())
        }
        Cmd::Prompt { id, copy } => {
            let task = api.get(&format!("/tasks/{id}"))?;
            if copy {
                let outcome = launch::run(Action::Copy, None, Some(&task), None, &launch::Extras::default())?;
                out.done(outcome.message, json!({ "branch": task["branch"], "prompt": task["prompt"] }));
            } else {
                out.done(str_of(&task, "prompt"), json!({ "branch": task["branch"], "prompt": task["prompt"] }));
            }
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
        Cmd::Plan { id, when } => {
            let day = plan_day(&when, &today())?;
            let task = api.patch(&format!("/tasks/{id}"), &json!({ "planned_for": day }))?;
            out.done(match &day { Some(day) => format!("Planned for {day}: {}", task_line(&task)), None => format!("Cleared the plan: {}", task_line(&task)) }, json!({ "task": task }));
            Ok(())
        }
        Cmd::Due { id, when } => {
            let day = plan_day(&when, &today())?;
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
        Cmd::Move { id, project } => {
            let project = project_id(&api, &project)?;
            let task = api.patch(&format!("/tasks/{id}"), &json!({ "project": project }))?;
            let message = task.get("message").and_then(Value::as_str).unwrap_or("Moved");
            out.done(format!("{message}: {}", task_line(&task)), json!({ "task": task }));
            Ok(())
        }
        Cmd::Today => {
            let tasks = api.get("/tasks?scheduled=true&limit=500")?;
            let list: Vec<Value> = tasks.as_array().cloned().unwrap_or_default().into_iter().filter(|task| is_due_soon(task, &today())).collect();
            let text = if list.is_empty() { "Nothing is overdue, or planned or due today or tomorrow. `pm upcoming` shows what is further out.".to_string() } else { upcoming_text(&list, &[], &today()) };
            out.done(text, json!({ "tasks": list }));
            Ok(())
        }
        Cmd::Next { start } => {
            let tasks = api.get("/tasks?scheduled=true&limit=500")?;
            let list = tasks.as_array().cloned().unwrap_or_default();
            let Some(task) = next_task(&list, &today()) else {
                out.done("Nothing is waiting: no task that is overdue, or planned or due today or tomorrow is free to start.", json!({ "task": null }));
                return Ok(());
            };
            if start {
                return run(Cmd::Launch(LaunchArgs { id: num(task, "id") as u64, ..LaunchArgs::default() }), out);
            }
            out.done(task_line(task), json!({ "task": task }));
            Ok(())
        }
        Cmd::Prs => {
            let tasks = api.get("/tasks?kind=pr&limit=200")?;
            // An older server ignores `kind`, so keep only the pull requests here too.
            let mut list: Vec<Value> = tasks.as_array().cloned().unwrap_or_default().into_iter().filter(|task| str_of(task, "kind") == "pr").collect();
            list.sort_by_key(|task| !pr_needs_attention(task));
            let attention = list.iter().filter(|task| pr_needs_attention(task)).count();
            let text = if list.is_empty() { "No open pull requests.".to_string() } else {
                let lines = list.iter().map(|task| format!("{}{}", if pr_needs_attention(task) { "! " } else { "  " }, task_line(task))).collect::<Vec<_>>();
                format!("{}\n({} open, {attention} need attention, marked !)", lines.join("\n"), list.len())
            };
            out.done(text, json!({ "pull_requests": list, "waiting": list.len(), "needs_attention": attention }));
            Ok(())
        }
        Cmd::Upcoming { calendar, show } => {
            let tasks = if show == UpcomingShow::Events { json!([]) } else { api.get("/tasks?scheduled=true&limit=500")? };
            let list = tasks.as_array().cloned().unwrap_or_default();
            let now = today();
            // Events come from the calendars you use for planning: the month asked for, or 45 days back and 90 ahead. A server too old to know them
            // still lists tasks.
            let month = calendar.map(|month| if month.is_empty() { now[..7].to_string() } else { month });
            let range = match &month {
                Some(month) => month_range(month),
                None => day_number(&now).map(|number| (day_string(number - 45), day_string(number + 90))),
            };
            let mut events: Vec<Value> = Vec::new();
            if show != UpcomingShow::Tasks {
                if let Some((from, to)) = range {
                    match api.get(&format!("/calendar/events?from={from}&to={to}")) {
                        Ok(found) => events = found["events"].as_array().cloned().unwrap_or_default(),
                        Err(error) if show == UpcomingShow::Events => return Err(error),
                        Err(error) => eprintln!("Events could not be read: {error}"),
                    }
                }
            }
            if let Some(month) = month {
                // The past days of the month say how many tasks were finished on them (a server that does not know this still shows the month).
                let mut completed = json!({});
                let yesterday = day_number(&now).map(|number| day_string(number - 1)).unwrap_or_default();
                if show != UpcomingShow::Events {
                    if let Some((from, to)) = month_range(&month).filter(|(from, _)| *from <= yesterday) {
                        match api.get(&format!("/calendar/completed?from={from}&to={}", if to < yesterday { to } else { yesterday.clone() })) {
                            Ok(found) => completed = found["days"].clone(),
                            Err(error) => eprintln!("Finished tasks could not be read: {error}"),
                        }
                    }
                }
                let text = calendar_text(&list, &events, &completed, &month, &now).map_err(|message| anyhow::anyhow!(message))?;
                out.done(text, json!({ "month": month, "tasks": tasks, "events": events, "completed": completed }));
                return Ok(());
            }
            let nothing = match show {
                UpcomingShow::Tasks => "No tasks are scheduled. Plan a task with `pm plan <id> today`.",
                UpcomingShow::Events => "No events in the last 45 or next 90 days on the calendars you use.",
                UpcomingShow::All => "Nothing is scheduled. Plan a task with `pm plan <id> today`.",
            };
            let text = if list.is_empty() && events.is_empty() { nothing.to_string() } else { upcoming_text(&list, &events, &now) };
            out.done(text, json!({ "tasks": tasks, "events": events }));
            Ok(())
        }
        Cmd::Changes { keep } => {
            let changes = api.get("/changes?limit=100")?;
            let lines: Vec<String> = changes["events"].as_array().cloned().unwrap_or_default().iter().map(|event| format!(
                "{} {:<14} {}  ({}{})", if event["unseen"].as_bool() == Some(true) { "*" } else { " " }, change_verb(str_of(event, "kind")), str_of(event, "title"),
                str_of(event, "source"), Some(str_of(event, "client_name")).filter(|name| !name.is_empty()).map(|name| format!(", {name}")).unwrap_or_default())).collect();
            let text = if lines.is_empty() { "Nothing has changed yet.".to_string() } else { format!("{}\n(* = new since you last looked)", lines.join("\n")) };
            if !keep && num(&changes, "unseen") > 0 {
                api.post("/changes/seen", &json!({}))?;
            }
            out.done(text, json!({ "changes": changes }));
            Ok(())
        }
        Cmd::Runs { task, days } => {
            match task {
                Some(id) => {
                    let runs = api.get(&format!("/tasks/{id}/runs"))?;
                    out.done(task_runs_text(&runs), json!({ "runs": runs }));
                }
                None => {
                    let stats = api.get(&format!("/agent-runs?days={days}"))?;
                    out.done(run_stats_text(&stats), json!({ "stats": stats }));
                }
            }
            Ok(())
        }
        Cmd::Summary { client, days, copy } => {
            let summary = api.get(&format!("/clients/{}/summary?days={days}", encode(&client)))?;
            let markdown = str_of(&summary, "markdown").to_string();
            if copy {
                launch::copy_text(&markdown)?;
                out.done("Copied the summary.", json!({ "summary": summary }));
            } else {
                out.done(markdown.trim_end(), json!({ "summary": summary }));
            }
            Ok(())
        }
        Cmd::New(args) => new_task(&api, args, out),
        Cmd::Onboard(args) => onboard(&api, args, out),
        Cmd::OnboardProject(args) => onboard_project(&api, args, out),
        Cmd::NewRepo(args) => new_repo(&api, args, out),
        Cmd::Start { id } => set_status(&api, id, "in_progress", out),
        Cmd::Done { id } => set_status(&api, id, "done", out),
        Cmd::Reopen { id } => set_status(&api, id, "open", out),
        Cmd::Drop { id } => set_status(&api, id, "dropped", out),
        Cmd::Delete { id, yes } => delete_task(&api, id, yes, out),
        Cmd::Focus { id, off } => {
            let task = api.patch(&format!("/tasks/{id}"), &json!({ "focus": !off }))?;
            out.done(format!("{} {}", if off { "Unstarred" } else { "Starred" }, str_of(&task, "title")), json!({ "task": task }));
            Ok(())
        }
        Cmd::Launch(args) => {
            let task = api.get(&format!("/tasks/{}", args.id))?;
            let project = match task.get("project_id").and_then(Value::as_i64) {
                Some(id) => Some(api.get(&format!("/projects/{id}"))?),
                None => None,
            };
            let action = if args.rex { Action::Rex } else if args.editor { Action::Editor } else if args.copy { Action::Copy } else {
                // The app asked for, else the project's, else the one chosen in Settings (asked of the API only when it is needed).
                let asked = args.app.as_deref().or(args.t3.then_some("t3"));
                let setting = if asked.is_some() || project.as_ref().is_some_and(|project| !str_of(project, "agent_app").is_empty()) { None } else { api.get("/settings").ok().map(|settings| str_of(&settings, "agent_app").to_string()) };
                launch::agent_app(asked, project.as_ref(), setting.as_deref())
            };
            // A follow-up on the pull request: the server writes the prompt from what GitHub says (a failing check, an open comment).
            let followup = if args.fix_ci { Some("fix_ci") } else if args.address_review { Some("address_review") } else { None };
            let prompt = match followup {
                Some(kind) => Some(str_of(&api.get(&format!("/tasks/{}/pull-request/prompt?kind={kind}", args.id))?, "prompt").to_string()),
                None => None,
            };
            let extras = launch::Extras { new_thread: args.new, prompt, provider: args.provider, model: args.model, repo: args.repo };
            let outcome = launch::run(action, project.as_ref(), Some(&task), editor.as_deref(), &extras)?;
            // An agent started for a task that is not started yet starts it too, as the server does for a launch from the web app.
            // The agent is already running, so a source that refuses (no in-progress status) only costs a note.
            let starts_task = matches!(action, Action::T3 | Action::Claude | Action::Codex) && followup.is_none()
                && str_of(&task, "state") == "open" && str_of(&task, "kind") != "pr";
            let started = if starts_task { api.patch(&format!("/tasks/{}", args.id), &json!({ "status": "in_progress" })).ok().map(|changed| str_of(&changed, "message").to_string()).filter(|message| !message.is_empty()) } else { None };
            let message = match &started { Some(started) => format!("{}\n{started}", outcome.message), None => outcome.message.clone() };
            out.done(&message, json!({ "message": outcome.message, "url": outcome.url, "started": started }));
            Ok(())
        }
        Cmd::Pr { id, rerun } => pull_request(&api, id, rerun, out),
        Cmd::Open { project, repo } => launch_project(&api, &project, Action::Editor, repo, editor.as_deref(), out),
        Cmd::Biz { command } => {
            match command {
                None => {
                    let found = api.get("/biz/clients")?;
                    if found["connected"].as_bool() != Some(true) {
                        return Err(coded("invalid_input", "Biz is not connected. Run `pm connect biz` (Biz has to be running)"));
                    }
                    let lines: Vec<String> = found["clients"].as_array().cloned().unwrap_or_default().iter().map(|client| {
                        let tie = match (client["client"]["slug"].as_str(), client["suggested"]["slug"].as_str()) {
                            (Some(slug), _) => format!("-> {slug}"),
                            (None, Some(slug)) => format!("(same name as {slug}; `pm biz import` ties them)"),
                            _ => "(not in pm; `pm biz import` creates it)".to_string(),
                        };
                        format!("{:>5}  {:<32} {tie}", str_of(client, "id"), str_of(client, "name"))
                    }).collect();
                    out.done(if lines.is_empty() { "Biz has no clients.".to_string() } else { lines.join("\n") }, json!({ "biz": found }));
                }
                Some(BizSub::Import { ids }) => {
                    let result = api.post("/biz/import", &if ids.is_empty() { json!({}) } else { json!({ "ids": ids }) })?;
                    let names = |key: &str| result[key].as_array().cloned().unwrap_or_default().iter().map(|client| str_of(client, "name").to_string()).collect::<Vec<_>>().join(", ");
                    out.done(format!("Created: {}\nTied to existing clients: {}", Some(names("created")).filter(|text| !text.is_empty()).unwrap_or_else(|| "none".into()),
                        Some(names("linked")).filter(|text| !text.is_empty()).unwrap_or_else(|| "none".into())), json!({ "result": result }));
                }
                Some(BizSub::Link { biz_id, client }) => {
                    let saved = api.patch(&format!("/clients/{}", encode(&client)), &json!({ "biz_client_id": biz_id }))?;
                    out.done(format!("Tied {} to Biz client {biz_id}", str_of(&saved, "name")), json!({ "client": saved }));
                }
                Some(BizSub::Unlink { client }) => {
                    let saved = api.patch(&format!("/clients/{}", encode(&client)), &json!({ "biz_client_id": "" }))?;
                    out.done(format!("Untied {} from Biz", str_of(&saved, "name")), json!({ "client": saved }));
                }
            }
            Ok(())
        }
        Cmd::LinearTies { command } => linear_ties(&api, command, out),
        Cmd::Agenda(args) => agenda(&api, args, out),
        Cmd::Calendars { command } => {
            match command {
                Some(CalendarsSub::Sync) => {
                    let result = api.post("/calendars/sync", &json!({}))?;
                    out.done(format!("{} calendars{}", result["calendars"].as_array().map_or(0, Vec::len),
                        result["problems"].as_array().filter(|list| !list.is_empty()).map(|list| format!("\n{}", list.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("\n"))).unwrap_or_default()), json!({ "result": result }));
                }
                Some(CalendarsSub::Target { id }) => {
                    let found = api.get("/calendars")?;
                    let chosen = match id {
                        Some(id) => Some(found["calendars"].as_array().cloned().unwrap_or_default().into_iter().find(|calendar| num(calendar, "id") == id as i64)
                            .ok_or_else(|| coded("not_found", format!("no calendar {id}; `pm calendars` lists them")))?),
                        None => None,
                    };
                    let target = chosen.as_ref().map(|calendar| json!({ "account_id": calendar["account_id"], "calendar_id": calendar["google_id"] }));
                    api.patch("/planning/settings", &json!({ "target_calendar": target }))?;
                    out.done(match &chosen { Some(calendar) => format!("Planned events will be added to {}", str_of(calendar, "name")), None => "Planned events will go on each account's main calendar".to_string() }, json!({ "target": target }));
                }
                Some(sub @ (CalendarsSub::Use { .. } | CalendarsSub::Ignore { .. })) => {
                    let (ids, used) = match sub { CalendarsSub::Use { ids } => (ids, true), CalendarsSub::Ignore { ids } => (ids, false), _ => unreachable!() };
                    let mut calendars = Vec::new();
                    for id in ids { calendars.push(api.patch(&format!("/calendars/{id}"), &json!({ "include_busy": used }))?); }
                    let names: Vec<&str> = calendars.iter().map(|calendar| str_of(calendar, "name")).collect();
                    out.done(format!("{} {}", if used { "Planning around" } else { "Ignoring" }, names.join(", ")), json!({ "calendars": calendars }));
                }
                None => {
                    let found = api.get("/calendars")?;
                    let lines: Vec<String> = found["calendars"].as_array().cloned().unwrap_or_default().iter().map(|calendar| format!(
                        "{:>3}  {:<6} {:<32} {}{}", num(calendar, "id"), if calendar["include_busy"].as_bool() == Some(true) { "use" } else { "ignore" },
                        str_of(calendar, "name"), str_of(calendar, "account_login"), if calendar["is_target"].as_bool() == Some(true) { "  (planned events go here)" } else { "" })).collect();
                    out.done(if lines.is_empty() { "No calendars. Connect Google with `pm connect google`.".to_string() } else { lines.join("\n") }, json!({ "calendars": found }));
                }
            }
            Ok(())
        }
        Cmd::Planning(args) => planning(&api, args, out),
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
            for note in found["notes"].as_array().cloned().unwrap_or_default() {
                lines.push(format!("note     {}", str_of(&note, "file")));
            }
            out.done(if lines.is_empty() { "Nothing found.".to_string() } else { lines.join("\n") }, json!({ "results": found }));
            Ok(())
        }
        Cmd::Go { project, kind } => {
            let session = api.get("/session")?;
            let (entities, notes_paths): (Vec<Value>, Vec<String>) = match project.strip_prefix('@') {
                Some(client) => {
                    let found = api.get(&format!("/clients/{}", encode(client)))?;
                    let path = str_of(&found, "notes_folder").to_string();
                    (found["projects"].as_array().cloned().unwrap_or_default(), vec![path])
                }
                None => {
                    let found = api.get(&format!("/projects/{}", encode(&project)))?;
                    let notes = api.get(&format!("/projects/{}/notes", encode(&project)))?;
                    (vec![found], vec![str_of(&notes, "path").to_string()])
                }
            };
            let found = quick_links(&entities, &notes_paths, &session);
            let wanted: Vec<&(String, String, String)> = found.iter().filter(|(source, _, _)| kind.as_deref().is_none_or(|kind| kind == source)).collect();
            if wanted.is_empty() {
                return Err(coded("not_found", format!("no {} links for {project}", kind.as_deref().unwrap_or("quick"))));
            }
            if kind.is_none() {
                let lines: Vec<String> = wanted.iter().map(|(source, label, url)| format!("{source:<8} {label}  {url}")).collect();
                out.done(lines.join("\n"), json!({ "links": wanted.iter().map(|(source, label, url)| json!({ "source": source, "label": label, "url": url })).collect::<Vec<_>>() }));
                return Ok(());
            }
            for (_, _, url) in &wanted {
                if !std::process::Command::new("open").arg(url).status().map(|status| status.success()).unwrap_or(false) {
                    return Err(coded("launch_failed", format!("could not open {url}")));
                }
            }
            out.done(wanted.iter().map(|(_, label, _)| format!("Opened {label}")).collect::<Vec<_>>().join("\n"), json!({ "opened": wanted.iter().map(|(_, _, url)| url).collect::<Vec<_>>() }));
            Ok(())
        }
        Cmd::Notes { project, list, unlinked } => {
            if unlinked {
                let found = api.get("/notes/unlinked")?;
                let lines: Vec<String> = found.as_array().cloned().unwrap_or_default().iter().map(|item| format!(
                    "{:<40} {:<9} {}", str_of(item, "path"), if str_of(item, "kind") == "dir" { "folder" } else { "document" }, str_of(item, "modified"))).collect();
                out.done(if lines.is_empty() { "Every note belongs to a client.".into() } else { lines.join("\n") }, json!({ "unlinked": found }));
                return Ok(());
            }
            let session = api.get("/session")?;
            let root = session["notes_root"].as_str().ok_or_else(|| coded("invalid_input", "no notes folder is set (NOTES_DIR)"))?;
            let app = session["notes_app"].as_str().unwrap_or("obsidian");
            let open = |url: &str| -> Result<()> {
                let opened = std::process::Command::new("open").arg(url).status().map(|status| status.success()).unwrap_or(false);
                if opened { Ok(()) } else { Err(coded("launch_failed", format!("could not open {url}"))) }
            };
            // A project, or "@client".
            let reference = project.unwrap_or_default();
            let notes = match reference.strip_prefix('@') {
                Some(client) => api.get(&format!("/clients/{}/notes", encode(client)))?,
                None => api.get(&format!("/projects/{}/notes", encode(&reference)))?,
            };
            let path = str_of(&notes, "path").to_string();
            if path.is_empty() {
                return Err(coded("invalid_input", "no notes document or folder yet. Set one with `pm client edit <client> --choose-notes`"));
            }
            let files = notes["files"].as_array().cloned().unwrap_or_default();
            if list {
                let lines: Vec<String> = files.iter().map(|file| format!("{:<44} {}  {}", str_of(file, "file"), str_of(file, "modified"), str_of(file, "title"))).collect();
                out.done(format!("{path}{}\n{}", if notes["fallback"].as_bool() == Some(true) { " (the client's)" } else { "" }, lines.join("\n")), json!({ "notes": notes }));
                return Ok(());
            }
            let full = format!("{}/{}", root.trim_end_matches('/'), path);
            if str_of(&notes, "kind") == "dir" {
                open(&full)?;
                out.done(format!("Opened {path} in Finder"), json!({ "path": full }));
            } else {
                let url = notes_url(app, root, &path, None);
                open(&url)?;
                out.done(format!("Opened {path} in {app}"), json!({ "url": url, "file": path, "app": app }));
            }
            Ok(())
        }
        Cmd::Settings { notes_app, agent_app, clickup_links, linear_links, biz_environment, yes } => {
            let mut changes = json!({});
            if let Some(app) = notes_app { changes["notes_app"] = json!(app); }
            if let Some(app) = agent_app { changes["agent_app"] = json!(app); }
            if let Some(links) = clickup_links { changes["clickup_links"] = json!(links); }
            if let Some(links) = linear_links { changes["linear_links"] = json!(links); }
            if let Some(environment) = biz_environment {
                changes["biz_environment"] = json!(environment);
                changes["force"] = json!(yes);
            }
            let settings = if changes.as_object().is_some_and(|map| map.is_empty()) { api.get("/settings")? } else { api.patch("/settings", &changes)? };
            let choices = settings["notes_apps"].as_array().map(|list| list.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", ")).unwrap_or_default();
            out.done(format!(
                "Notes app      {}  (one of {choices})\nAgent app      {}  (t3, claude or codex)\nClickUp links  {}  (app or web)\nLinear links   {}  (app or web)\nBiz            {}  (live or local)",
                str_of(&settings, "notes_app"), Some(str_of(&settings, "agent_app")).filter(|app| !app.is_empty()).unwrap_or("t3"), str_of(&settings, "clickup_links"), str_of(&settings, "linear_links"), str_of(&settings, "biz_environment"),
            ), json!({ "settings": settings }));
            Ok(())
        }
        Cmd::Rex { project, repo } => launch_project(&api, &project, Action::Rex, repo, editor.as_deref(), out),
        Cmd::Clients => {
            let clients = api.get("/clients")?;
            let text = clients.as_array().map(|list| list.iter().map(|client| format!(
                "{:<24} {:>3} projects {:>4} open {:>3} in progress",
                str_of(client, "slug"), num(client, "project_count"), num(client, "open_count"), num(client, "active_count"),
            )).collect::<Vec<_>>().join("\n")).filter(|text| !text.is_empty()).unwrap_or_else(|| "No clients.".into());
            out.done(text, json!({ "clients": clients }));
            Ok(())
        }
        Cmd::Note(NoteCmd { command }) => note_command(command, &api, out),
        Cmd::Meeting(args) => meeting(&api, args, out),
        Cmd::Client(ClientCmd { command: ClientSub::Add { name, color, notes, auto_pr } }) => {
            let client = api.post("/clients", &json!({ "name": name, "color": color, "notes_folder": notes, "auto_pr": auto_pr.unwrap_or(false) }))?;
            out.done(format!("Added client {} ({})", str_of(&client, "name"), str_of(&client, "slug")), json!({ "client": client }));
            Ok(())
        }
        Cmd::Client(ClientCmd { command: ClientSub::Edit { client, name, color, notes, choose_notes, choose_notes_folder, instructions, auto_pr, archive, linear_initiative, clickup_workspace } }) => {
            let mut body = json!({});
            if let Some(name) = name { body["name"] = json!(name); }
            if let Some(color) = color { body["color"] = json!(color); }
            if let Some(notes) = notes { body["notes_folder"] = json!(notes); }
            if choose_notes || choose_notes_folder {
                let label = str_of(&api.get(&format!("/clients/{}", encode(&client)))?, "name").to_string();
                body["notes_folder"] = json!(choose_notes_path(&api, if choose_notes { "file" } else { "folder" }, &label)?);
            }
            if let Some(archive) = archive { body["archived"] = json!(archive); }
            if let Some(auto_pr) = auto_pr { body["auto_pr"] = json!(auto_pr); }
            if let Some(instructions) = instructions { body["instructions"] = json!(instructions); }
            if let Some(wanted) = linear_initiative { body["linear_initiative"] = pick_tie(&api, "/accounts/linear/initiatives", "initiatives", "Linear initiative", &wanted)?; }
            if let Some(wanted) = clickup_workspace { body["clickup_workspace"] = pick_tie(&api, "/accounts/clickup/workspaces", "workspaces", "ClickUp workspace", &wanted)?; }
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
        Cmd::Sync { source } => {
            let results = api.post("/sync", &json!({ "source": source }))?;
            let text = results.as_object().map(|map| map.iter().map(|(name, result)| format!(
                "{:<9} {} {} tasks{}", name, if result["ok"].as_bool() == Some(true) { "ok  " } else { "FAIL" }, num(result, "count"),
                result.get("message").and_then(Value::as_str).map(|message| format!(" ({message})")).unwrap_or_default(),
            )).collect::<Vec<_>>().join("\n")).unwrap_or_default();
            out.done(text, json!({ "results": results }));
            Ok(())
        }
        Cmd::Agent(args) => agent::run(&api, &config, editor.as_deref(), args.once, out),
        Cmd::Notify { command } => notify(&api, command, out),
        Cmd::Webhooks { source, new_secret, secret, create } => webhooks(&api, source.as_deref(), new_secret, secret, create, out),
        Cmd::Accounts { command: Some(command) } => accounts_command(&api, command, out),
        Cmd::Accounts { command: None } => {
            let listing = api.get("/accounts")?;
            let accounts = listing["accounts"].as_array().cloned().unwrap_or_default();
            let mut lines: Vec<String> = accounts.iter().map(|account| format!("{}  {}", account_line(account), account_status(account))).collect();
            for provider in ["github", "clickup", "linear", "jira"] {
                let status = &listing["providers"][provider];
                if status["token_connect"].as_bool() == Some(true) {
                    if status["oauth"].as_bool() != Some(true) {
                        lines.push(format!("{provider}: TOKEN_ENCRYPTION_KEY is not set, so accounts cannot be kept (see docs/accounts.md)"));
                    }
                } else if status["oauth"].as_bool() != Some(true) {
                    lines.push(format!("{provider}: sign-in not set up (set {}_CLIENT_ID and _CLIENT_SECRET; see docs/accounts.md)", provider.to_uppercase()));
                }
                if status["environment_token"].as_bool() == Some(true) {
                    lines.push(format!("{provider}: the environment token is tried after connected accounts"));
                }
            }
            let text = if lines.is_empty() { "No accounts connected. Run `pm connect github`, `pm connect clickup`, `pm connect linear` or `pm connect jira`.".into() } else { lines.join("\n") };
            out.done(text, json!({ "accounts": listing["accounts"], "providers": listing["providers"] }));
            Ok(())
        }
        Cmd::Connect { provider, no_wait, site, email, token } => connect(&api, &provider, no_wait, JiraLogin { site, email, token }, "Connected", out),
        Cmd::Repos { query, refresh } => {
            let found = api.get(&format!("/accounts/github/repos{}", api::query(&[("refresh", refresh.then(|| "true".into()))])))?;
            let repos: Vec<Value> = found["repos"].as_array().cloned().unwrap_or_default().into_iter()
                .filter(|repo| matches(query.as_deref(), &[str_of(repo, "full_name")])).collect();
            let mut lines: Vec<String> = repos.iter().map(|repo| format!("{:<45} {}{}", str_of(repo, "full_name"),
                if repo["private"].as_bool() == Some(true) { "private, " } else { "" }, str_of(repo, "account"))).collect();
            lines.extend(problems(&found));
            out.done(if lines.is_empty() { "No repositories found.".into() } else { lines.join("\n") }, json!({ "repos": repos, "problems": found["problems"] }));
            Ok(())
        }
        Cmd::Lists { query, refresh } => list_locations(&api, "clickup", query.as_deref(), refresh, "No ClickUp spaces, folders or lists found.", out),
        Cmd::Jira { query, refresh } => list_locations(&api, "jira", query.as_deref(), refresh, "No Jira projects found.", out),
        Cmd::Linear { query, refresh } => list_locations(&api, "linear", query.as_deref(), refresh, "No Linear teams or projects found.", out),
        Cmd::Disconnect { id } => accounts_command(&api, AccountsSub::Delete { id }, out),
    }
}

/// A project's id from its id, slug or client/slug.
fn project_id(api: &Api, reference: &str) -> Result<i64> {
    let project = api.get(&format!("/projects/{}", encode(reference)))?;
    project["id"].as_i64().ok_or_else(|| coded("not_found", format!("no project {reference}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deleting_says_where_the_task_goes() {
        let linear = json!({ "source": "linear", "external_id": "ENG-5", "title": "Fix" });
        assert_eq!(delete_warning(&linear), "Delete ENG-5 \u{201C}Fix\u{201D} in Linear? It is removed there as well as from pm, and that cannot be undone.");
        let github = json!({ "source": "github", "external_id": "acme/app#7", "title": "Bug" });
        assert!(delete_warning(&github).starts_with("GitHub cannot delete issues, so acme/app#7"));
        assert!(delete_warning(&github).ends_with("closed as not planned instead."));
    }

    #[test]
    fn linear_ties_say_what_is_tied_and_what_is_not() {
        let found = json!({
            "projects": [
                { "name": "Website", "slug_id": "aaa", "status": "In Progress", "pm_projects": [{ "client_slug": "acme", "name": "Site" }], "via_team": [] },
                { "name": "Archive", "slug_id": "bbb", "status": "Completed", "pm_projects": [], "via_team": [{ "client_slug": "acme", "name": "Web team" }] },
                { "name": "Billing", "slug_id": "ccc", "status": "Planned", "pm_projects": [], "via_team": [] }
            ],
            "initiatives": [
                { "name": "Acme 2026", "status": "Active", "client": { "slug": "acme" } },
                { "name": "Globex", "status": "Planned", "client": null }
            ]
        });
        let text = linear_ties_text(&found);
        assert!(text.contains("Website") && text.contains("-> acme/Site"));
        assert!(text.contains("read through its team by acme/Web team; `pm linear-ties project bbb`"));
        assert!(text.contains("not in pm; `pm linear-ties project ccc`"));
        assert!(text.contains("-> acme"));
        assert!(text.contains("not in pm; `pm linear-ties client \"Globex\"`"));
    }

    #[test]
    fn quick_links_follow_the_link_settings_and_skip_places_without_an_address() {
        let project = json!({
            "github_repos": ["acme/site", "acme/api"],
            "clickup_targets": [{ "kind": "space", "id": "9", "name": "Client", "url": "https://app.clickup.com/7/v/o/s/9" }, { "kind": "list", "id": "3" }],
            "linear_targets": [{ "kind": "team", "id": "ENG", "name": "Engineering", "url": "https://linear.app/acme/team/ENG/active" }]
        });
        let session = json!({ "notes_root": "/n", "notes_app": "obsidian", "clickup_links": "app", "linear_links": "web" });
        let found = quick_links(&[project], &["Acme/Site.md".to_string()], &session);
        let urls: Vec<&str> = found.iter().map(|(_, _, url)| url.as_str()).collect();
        assert_eq!(urls, vec!["https://github.com/acme/site", "https://github.com/acme/api", "clickup://app.clickup.com/7/v/o/s/9", "https://linear.app/acme/team/ENG/active", "obsidian://open?path=%2Fn%2FAcme%2FSite.md"]);
    }

    #[test]
    fn breaks_are_read_from_words_and_a_plan_is_laid_out_by_day() {
        assert_eq!(parse_breaks(&["Lunch 12:00-12:30".into(), "Walk the dog 15:00-15:15".into()]).unwrap(), vec![json!({ "label": "Lunch", "start": "12:00", "end": "12:30" }), json!({ "label": "Walk the dog", "start": "15:00", "end": "15:15" })]);
        assert_eq!(parse_breaks(&["12:00-12:30".into()]).unwrap()[0]["label"], "Break");
        assert!(parse_breaks(&["Lunch noon".into()]).is_err());
        assert!(parse_breaks(&["none".into()]).unwrap().is_empty());
        let plan = json!({
            "kind": "day", "start_date": "2030-06-12", "end_date": "2030-06-12", "status": "proposed", "source": "claude", "summary": "A light day.", "note": null,
            "days": [{ "day": "2030-06-12", "events": [{ "title": "Call", "busy": true, "start_local": "2030-06-12T10:00", "end_local": "2030-06-12T11:00" }, { "title": "Birthday", "busy": false, "start_local": "2030-06-12T00:00", "end_local": "2030-06-13T00:00" }] }],
            "blocks": [{ "title": "Fix it", "minutes": 60, "reason": "overdue", "start_local": "2030-06-12T08:30", "end_local": "2030-06-12T09:30", "on_calendar": true }],
            "deferred": [{ "title": "Later thing", "reason": "no room" }]
        });
        let text = plan_text(&plan);
        let fix = text.find(&format!("{}-{}  Fix it", clock("08:30"), clock("09:30"))).unwrap();
        let call = text.find(&format!("{}-{}  Call", clock("10:00"), clock("11:00"))).unwrap();
        assert!(fix < call && !text.contains("Birthday"));
        assert!(text.contains("proposed, AI (Claude), by") && text.contains("✓ on your calendar") && text.contains("Later thing  no room") && text.starts_with("day plan 2030-06-12"));
        assert!(Cli::try_parse_from(["pm", "agenda", "week", "--book", "--unbook"]).is_err());
        // The older flag names still work.
        assert!(Cli::try_parse_from(["pm", "agenda", "week", "--lock"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "agenda", "--id", "3", "--unlock"]).is_ok());
    }

    #[test]
    fn plans_understand_words_offsets_and_dates() {
        // 2026-12-09 is a Wednesday.
        assert_eq!(plan_day("today", "2026-12-09").unwrap().as_deref(), Some("2026-12-09"));
        assert_eq!(plan_day("Tomorrow", "2026-12-09").unwrap().as_deref(), Some("2026-12-10"));
        assert_eq!(plan_day("monday", "2026-12-09").unwrap().as_deref(), Some("2026-12-14"));
        assert_eq!(plan_day("monday", "2026-12-14").unwrap().as_deref(), Some("2026-12-21"));
        assert_eq!(plan_day("+30", "2026-12-09").unwrap().as_deref(), Some("2027-01-08"));
        assert_eq!(plan_day("2027-02-28", "2026-12-09").unwrap().as_deref(), Some("2027-02-28"));
        assert_eq!(plan_day("none", "2026-12-09").unwrap(), None);
        assert!(plan_day("someday", "2026-12-09").is_err());
        assert_eq!(day_string(day_number("2028-02-29").unwrap() + 1), "2028-03-01");
        assert_eq!(weekday(day_number("2026-12-09").unwrap()), 2);
    }

    #[test]
    fn proposed_tasks_get_due_dates_for_all_or_one() {
        let say = |values: &[&str]| values.iter().map(|value| value.to_string()).collect::<Vec<_>>();
        assert_eq!(task_due_days(&[], 2, "2026-12-09").unwrap(), vec![None, None]);
        assert_eq!(task_due_days(&say(&["tomorrow"]), 2, "2026-12-09").unwrap(), vec![Some("2026-12-10".into()), Some("2026-12-10".into())]);
        assert_eq!(task_due_days(&say(&["tomorrow", "2=2026-12-31"]), 2, "2026-12-09").unwrap(), vec![Some("2026-12-10".into()), Some("2026-12-31".into())]);
        assert_eq!(task_due_days(&say(&["2=+3"]), 2, "2026-12-09").unwrap(), vec![None, Some("2026-12-12".into())]);
        assert!(task_due_days(&say(&["3=today"]), 2, "2026-12-09").is_err());
        assert!(task_due_days(&say(&["0=today"]), 2, "2026-12-09").is_err());
    }

    #[test]
    fn upcoming_groups_by_day_with_a_planned_day_winning() {
        let tasks = vec![
            json!({ "id": 1, "title": "Late", "state": "open", "due_date": "2026-12-01", "source": "clickup" }),
            json!({ "id": 2, "title": "Planned over due", "state": "open", "due_date": "2026-12-01", "planned_for": "2026-12-10", "source": "clickup" }),
            json!({ "id": 3, "title": "Next week", "state": "open", "due_date": "2026-12-15", "source": "clickup" }),
        ];
        let text = upcoming_text(&tasks, &[], "2026-12-09");
        let order: Vec<&str> = text.lines().filter(|line| !line.starts_with(' ')).collect();
        assert_eq!(order, vec!["Overdue", "Tomorrow", "Next week"]);
    }

    #[test]
    fn upcoming_and_the_calendar_list_events_before_the_tasks_of_their_day() {
        let tasks = vec![json!({ "id": 1, "title": "Write", "state": "open", "planned_for": "2026-12-10", "source": "clickup" })];
        let events = vec![
            json!({ "title": "Standup", "calendar": "Work", "all_day": false, "days": ["2026-12-10"], "start_local": "2026-12-10T09:30", "end_local": "2026-12-10T09:45" }),
            json!({ "title": "Offsite", "calendar": "Personal", "all_day": true, "days": ["2026-12-10", "2026-12-11"], "start_local": "2026-12-10", "end_local": "2026-12-11" }),
        ];
        let text = upcoming_text(&tasks, &events, "2026-12-09");
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines[0], "Tomorrow");
        assert!(lines[1].contains("Event  ") && lines[1].contains("Standup") && lines[1].contains("(Work)"), "{text}");
        assert!(lines[2].contains("all day, through 2026-12-11") && lines[2].contains("Offsite"), "{text}");
        assert!(lines[3].contains("Write"), "{text}");
        // Events alone, and a multi-day event under each of its days in the calendar.
        assert_eq!(upcoming_text(&[], &events, "2026-12-09").lines().count(), 3);
        // An event that is over is under Earlier, last, and is not overdue; one still going on today is today's.
        let past = json!({ "title": "Gone", "calendar": "Work", "all_day": false, "days": ["2026-12-01"], "start_local": "2026-12-01T09:00", "end_local": "2026-12-01T10:00" });
        let going = json!({ "title": "Going", "calendar": "Work", "all_day": true, "days": ["2026-12-08", "2026-12-09"], "start_local": "2026-12-08", "end_local": "2026-12-09" });
        let text = upcoming_text(&[], &[past, going], "2026-12-09");
        let order: Vec<&str> = text.lines().filter(|line| !line.starts_with(' ')).collect();
        assert_eq!(order, vec!["Today", "Earlier"], "{text}");
        assert!(text.contains("2026-12-09  Event") && text.contains("2026-12-01  Event"), "{text}");
        let month = calendar_text(&tasks, &events, &json!({}), "2026-12", "2026-12-09").unwrap();
        assert_eq!(month.matches("Offsite").count(), 2, "{month}");
        // A past day with finished tasks says how many and lists them; it is not overdue, and its count is of what was scheduled.
        let done = json!({ "2026-12-07": [{ "id": 9, "title": "Shipped", "state": "done", "source": "github" }, { "id": 10, "title": "Fixed", "state": "done", "source": "github" }], "2026-12-20": [{ "id": 11, "title": "Future", "state": "done", "source": "github" }] });
        let month = calendar_text(&tasks, &events, &done, "2026-12", "2026-12-09").unwrap();
        assert!(month.contains("Mon 2026-12-07\n  Completed  2 tasks\n") && month.contains("Shipped") && month.contains("Fixed"), "{month}");
        assert!(!month.contains("Mon 2026-12-07 (overdue)") && !month.contains("Future"), "{month}");
        assert_eq!(month_range("2026-12"), Some(("2026-12-01".to_string(), "2026-12-31".to_string())));
        assert_eq!(month_range("2027-02").unwrap().1, "2027-02-28");
        assert_eq!(month_range("december"), None);
    }

    #[test]
    fn calendar_counts_a_months_tasks_by_day() {
        let tasks = vec![
            json!({ "id": 1, "title": "Late", "state": "open", "due_date": "2026-12-01", "source": "clickup" }),
            json!({ "id": 2, "title": "Planned over due", "state": "open", "due_date": "2026-12-01", "planned_for": "2026-12-10", "source": "clickup" }),
            json!({ "id": 3, "title": "Also the 10th", "state": "open", "due_date": "2026-12-10", "source": "clickup" }),
            json!({ "id": 4, "title": "Next month", "state": "open", "due_date": "2027-01-04", "source": "clickup" }),
        ];
        let text = calendar_text(&tasks, &[], &json!({}), "2026-12", "2026-12-09").unwrap();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines[0], "December 2026");
        // 1 December 2026 is a Tuesday: the first week (Sunday first) starts under Tue, and the 9th (today) is bracketed.
        assert_eq!(lines[1], " Sun  Mon  Tue  Wed  Thu  Fri  Sat");
        assert_eq!(lines[2].trim_start(), "1    2    3    4    5");
        assert!(lines[3].trim_start().starts_with('1'));
        assert!(lines[4].contains("[ 9]"));
        assert!(text.contains("Thu 2026-12-10\n") && text.contains("Also the 10th") && !text.contains("Next month"));
        assert!(calendar_text(&tasks, &[], &json!({}), "2027-01", "2026-12-09").unwrap().contains("Mon 2027-01-04"));
        assert!(calendar_text(&tasks, &[], &json!({}), "december", "2026-12-09").is_err());
        assert!(calendar_text(&tasks, &[], &json!({}), "2026-13", "2026-12-09").is_err());
    }

    #[test]
    fn the_next_task_is_the_earliest_one_nothing_is_working_on() {
        let tasks = vec![
            json!({ "id": 1, "state": "open", "due_date": "2026-12-01", "kind": "pr" }),
            json!({ "id": 2, "state": "open", "due_date": "2026-12-02", "thread_status": "working" }),
            json!({ "id": 3, "state": "open", "due_date": "2026-12-12", "planned_for": "2026-12-10" }),
            json!({ "id": 4, "state": "open", "due_date": "2026-12-11" }),
            json!({ "id": 5, "state": "done", "due_date": "2026-12-01" }),
            json!({ "id": 6, "state": "open", "due_date": "2027-01-01" }),
        ];
        assert_eq!(next_task(&tasks, "2026-12-10").map(|task| num(task, "id")), Some(3));
        assert!(next_task(&tasks[..2], "2026-12-10").is_none());
        assert!(next_task(&[], "2026-12-10").is_none());
    }

    #[test]
    fn a_pull_request_needs_attention_when_something_is_wrong_with_it() {
        assert!(pr_needs_attention(&json!({ "pr_status": { "checks": "failing" } })));
        assert!(pr_needs_attention(&json!({ "pr_status": { "review": "changes_requested" } })));
        assert!(pr_needs_attention(&json!({ "pr_status": { "threads": 2 } })));
        assert!(pr_needs_attention(&json!({ "pr_status": { "mergeable": "conflicting" } })));
        assert!(!pr_needs_attention(&json!({ "pr_status": { "checks": "passing", "review": "approved", "threads": 0 } })));
        assert!(!pr_needs_attention(&json!({ "pr_status": null })));
    }

    #[test]
    fn planning_opens_on_tomorrow_from_2pm() {
        assert_eq!(default_plan_day("2026-12-11", 9), "2026-12-11");
        assert_eq!(default_plan_day("2026-12-11", 13), "2026-12-11");
        assert_eq!(default_plan_day("2026-12-11", 14), "2026-12-12");
        assert_eq!(default_plan_day("2026-12-31", 23), "2027-01-01");
    }

    #[test]
    fn today_keeps_only_what_is_overdue_or_due_by_tomorrow() {
        let tasks = vec![
            json!({ "id": 1, "state": "open", "due_date": "2026-12-01" }),
            json!({ "id": 2, "state": "open", "due_date": "2026-12-10T00:00:00Z" }),
            json!({ "id": 3, "state": "open", "due_date": "2026-12-11" }),
            json!({ "id": 4, "state": "open", "due_date": "2026-12-12" }),
            json!({ "id": 5, "state": "open", "due_date": "2026-12-01", "planned_for": "2026-12-20" }),
            json!({ "id": 6, "state": "open" }),
        ];
        let ids: Vec<u64> = tasks.iter().filter(|task| is_due_soon(task, "2026-12-10")).map(|task| num(task, "id") as u64).collect();
        assert_eq!(ids, vec![1, 2, 3]);
    }

    #[test]
    fn subtasks_sit_under_their_parent_or_say_what_they_are_part_of() {
        let tasks = vec![
            json!({ "id": 2, "title": "Child", "state": "open", "parent_id": 1, "parent_title": "Epic", "source": "linear" }),
            json!({ "id": 1, "title": "Epic", "state": "open", "source": "linear" }),
            json!({ "id": 3, "title": "Loose", "state": "open", "parent_id": 9, "parent_title": "Elsewhere", "source": "linear" }),
        ];
        let lines = nested_lines(&tasks);
        assert!(lines[0].contains("Epic") && !lines[0].contains("part of"));
        assert!(lines[1].starts_with("  ↳ ") && lines[1].contains("Child"));
        assert!(lines[2].ends_with("[part of Elsewhere]"));
        assert_eq!(lines.len(), 3);
    }

    #[test]
    fn a_task_line_shows_its_state_focus_and_place() {
        let task = json!({ "id": 12, "state": "active", "focus": true, "title": "Move DNS", "client_slug": "acme", "project_slug": "site", "source": "clickup" });
        assert_eq!(task_line(&task), "   12 [/]* Move DNS  (acme/site, clickup)");
        let busy = json!({ "id": 5, "state": "active", "title": "Fix", "source": "linear", "client_slug": "acme", "thread_status": "needs_you", "pr_count": 1, "planned_for": "2026-12-12" });
        assert_eq!(task_line(&busy), "    5 [/]  Fix  (acme, linear, AGENT NEEDS YOU, PR open, planned 2026-12-12)");
        let dated = json!({ "state": "open", "start_date": "2026-12-10", "source_created_at": "2026-11-01T12:00:00Z", "due_date": "2026-12-01" });
        assert_eq!(task_dates(&dated, "2026-12-08"), vec!["starts 2026-12-10", "OVERDUE 2026-12-01"]);
        let created = json!({ "state": "done", "source_created_at": "2026-11-01T12:00:00Z", "due_date": "2026-12-01" });
        assert_eq!(task_dates(&created, "2026-12-08"), vec!["created 2026-11-01", "due 2026-12-01"]);
        let loose = json!({ "id": 3, "state": "open", "title": "Call", "client_slug": "acme", "source": "github" });
        assert_eq!(task_line(&loose), "    3 [ ]  Call  (acme, github)");
    }

    #[test]
    fn a_finished_task_says_how_it_ended() {
        let done = json!({ "id": 4, "state": "done", "outcome": "completed", "completed_at": "2026-12-10T09:00:00Z", "title": "Ship", "source": "github", "client_slug": "acme" });
        assert_eq!(task_line(&done), "    4 [x]  Ship  (acme, github, done 2026-12-10)");
        let dropped = json!({ "id": 5, "state": "done", "outcome": "not_planned", "completed_at": "2026-12-11T09:00:00Z", "title": "Idea", "source": "linear", "client_slug": "acme" });
        assert_eq!(task_line(&dropped), "    5 [-]  Idea  (acme, linear, not planned 2026-12-11)");
        let unknown = json!({ "id": 6, "state": "done", "title": "Old", "source": "clickup", "client_slug": "acme" });
        assert_eq!(task_line(&unknown), "    6 [x]  Old  (acme, clickup, done)");
    }

    #[test]
    fn launch_takes_one_action_and_project_edits_keep_only_given_fields() {
        assert!(Cli::try_parse_from(["pm", "launch", "4", "--rex", "--editor"]).is_err());
        assert!(Cli::try_parse_from(["pm", "launch", "4", "--copy"]).is_ok());
        let fields = ProjectFields { repo: vec!["~/sites/a".into(), "~/sites/b".into()], github: vec!["acme/a".into(), "acme/b".into()], ..ProjectFields::default() };
        assert_eq!(fields_json(&fields), json!({ "repos": ["~/sites/a", "~/sites/b"], "github_repos": ["acme/a", "acme/b"] }));
        assert_eq!(github_repos_of(&json!({ "github_repo": "acme/old" })), ["acme/old"]);
        assert_eq!(fields_json(&ProjectFields { repo: vec![String::new()], ..ProjectFields::default() }), json!({ "repos": [] }));
        let pinned = ProjectFields { clickup_account: Some("rob".into()), ..ProjectFields::default() };
        assert_eq!(fields_json(&pinned), json!({ "clickup_account": "rob" }));
        let lists = ProjectFields { clickup: vec!["space:9".into(), "42".into()], ..ProjectFields::default() };
        assert_eq!(fields_json(&lists), json!({ "clickup_targets": ["space:9", "42"] }));
        assert_eq!(fields_json(&ProjectFields { agent_app: Some("codex".into()), ..ProjectFields::default() }), json!({ "agent_app": "codex" }));
        assert_eq!(fields_json(&ProjectFields { agent_app: Some("default".into()), ..ProjectFields::default() }), json!({ "agent_app": "" }));
        let follow = ProjectFields { auto_pr: Some("client".into()), ..ProjectFields::default() };
        assert_eq!(fields_json(&follow), json!({ "auto_pr": null }));
        assert_eq!(pr_setting(&json!({ "auto_pr": null, "client_auto_pr": true })), "opened when an agent finishes (client's setting)");
        assert_eq!(pr_setting(&json!({ "auto_pr": false, "client_auto_pr": true })), "not opened unless you ask");
        let everyone = ProjectFields { assigned: Some("all".into()), ..ProjectFields::default() };
        assert_eq!(fields_json(&everyone), json!({ "assigned_only": false }));
        assert!(Cli::try_parse_from(["pm", "project", "edit", "x", "--assigned", "some"]).is_err());
        let cleared = ProjectFields { clickup: vec![String::new()], ..ProjectFields::default() };
        assert_eq!(fields_json(&cleared), json!({ "clickup_targets": [] }));
    }

    #[test]
    fn a_chosen_notes_file_must_be_inside_the_notes_folder() {
        assert_eq!(notes_relative("/Users/me/notes/clients/", "/Users/me/notes/clients/acme/site.md").unwrap(), "acme/site.md");
        assert!(notes_relative("/Users/me/notes/clients", "/Users/me/Desktop/site.md").is_err());
        assert_eq!(notes_url("obsidian", "/Users/me/notes/", "acme/site plan.md", Some(4)), "obsidian://open?path=%2FUsers%2Fme%2Fnotes%2Facme%2Fsite%20plan.md");
        assert_eq!(notes_url("zed", "/Users/me/notes", "acme/site plan.md", Some(4)), "zed://file/Users/me/notes/acme/site%20plan.md:4");
        assert!(Cli::try_parse_from(["pm", "notes"]).is_err());
        // Notes make no tasks, so there is no notes task to open and no `pm add`.
        assert!(Cli::try_parse_from(["pm", "notes", "--task", "3"]).is_err());
        assert!(Cli::try_parse_from(["pm", "add", "site", "Move DNS"]).is_err());
        assert!(Cli::try_parse_from(["pm", "notes", "--unlinked"]).is_ok());
        assert!(matches(Some("SITE"), &["acme/site"]) && matches(None, &["x"]) && !matches(Some("blog"), &["acme/site", "Acme › Clients"]));
        assert!(Cli::try_parse_from(["pm", "project", "edit", "x", "--choose-repo", "--repo", "/a"]).is_err());
    }

    #[test]
    fn a_pull_request_standing_is_said_compactly_and_the_follow_up_flags_fit_together() {
        let line = task_line(&json!({ "id": 3, "title": "Fix", "source": "github", "state": "active", "pr_count": 1,
            "pr_status": { "checks": "failing", "review": "changes_requested", "mergeable": "conflicting", "threads": 3 } }));
        assert!(line.contains(", PR open, CI failing, changes requested, 3 open comments, merge conflict"), "{line}");
        assert_eq!(pr_standing(&json!({ "checks": "passing", "review": "approved", "threads": 0 })), ", CI passing, approved");
        assert_eq!(pr_standing(&json!({ "threads": 1 })), ", 1 open comment");
        assert_eq!(pr_standing(&Value::Null), "");
        let text = pull_text(&json!({ "title": "Fix footer", "number": 9, "url": "https://github.com/a/b/pull/9", "head_ref": "eng-1", "pr_checks": "failing", "pr_threads": 1,
            "checks": [{ "name": "lint", "state": "passing" }, { "name": "test", "state": "failing", "url": "https://ci/test" }], "review": "changes_requested",
            "threads": [{ "path": "src/a.js", "line": 12, "comments": [{ "author": "sam", "body": "Breaks on mobile.\nMore" }] }], "requested_changes": [{ "author": "sam", "body": "Add a test." }] }));
        assert!(text.contains("Standing CI failing, 1 open comment") && text.contains("failing  test  https://ci/test") && !text.contains("lint  ") && text.contains("(1 of 2 passing)"), "{text}");
        assert!(text.contains("src/a.js:12  sam: Breaks on mobile.") && text.contains("sam: Add a test."), "{text}");
        assert!(Cli::try_parse_from(["pm", "pr", "4", "--rerun"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "launch", "4", "--fix-ci"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "launch", "4", "--address-review", "--model", "m", "--provider", "p"]).is_ok());
        for bad in [["--fix-ci", "--address-review"], ["--fix-ci", "--rex"], ["--address-review", "--copy"], ["--fix-ci", "--new"]] {
            assert!(Cli::try_parse_from(["pm", "launch", "4", bad[0], bad[1]]).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn ignoring_events_by_title() {
        let plan = json!({ "days": [{ "events": [
            { "key": "a@1", "title": "Standup", "busy": true, "ignored": false },
            { "key": "b@2", "title": "Dentist", "busy": true, "ignored": false },
            { "key": "c@3", "title": "Old call", "busy": false, "ignored": true }] }] });
        assert_eq!(ignored_keys(&plan, &["stand".into()], &[]).unwrap(), vec!["c@3", "a@1"]);
        assert_eq!(ignored_keys(&plan, &[], &["all".into()]).unwrap(), Vec::<String>::new());
        assert!(ignored_keys(&plan, &["nothing like it".into()], &[]).is_err());
        assert!(ignored_keys(&plan, &[], &["dentist".into()]).is_err());
    }

    #[test]
    fn a_destination_is_picked_by_part_of_its_name() {
        let list = vec![json!({ "label": "GitHub · acme/site" }), json!({ "label": "ClickUp · Web › Backlog" }), json!({ "label": "ClickUp · Web › Inbox" })];
        assert_eq!(str_of(pick_destination(&list, None).unwrap(), "label"), "GitHub · acme/site");
        assert_eq!(str_of(pick_destination(&list, Some("backlog")).unwrap(), "label"), "ClickUp · Web › Backlog");
        assert!(pick_destination(&list, Some("clickup")).is_err());
        assert!(pick_destination(&list, Some("linear")).is_err());
        assert!(Cli::try_parse_from(["pm", "new", "Fix", "-p", "acme/site"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "new", "-p", "acme/site", "--destinations"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "new", "Fix", "-p", "acme/site", "--destinations"]).is_err());
    }

    #[test]
    fn jira_connects_with_a_token_and_projects_follow_jira_keys() {
        assert!(Cli::try_parse_from(["pm", "connect", "jira", "--site", "acme", "--email", "a@b.c", "--token", "x"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "project", "edit", "site", "--jira", "WEB", "--jira", "API", "--jira-account", "a@b.c"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "project", "edit", "site", "--add-jira", "WEB", "--remove-jira", "API"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "project", "edit", "site", "--jira", "WEB", "--add-jira", "API"]).is_err());
        assert!(Cli::try_parse_from(["pm", "jira", "web", "--refresh"]).is_ok());
        let fields = ProjectFields { jira: vec!["WEB".into(), " ".into()], jira_account: Some("a@b.c".into()), ..ProjectFields::default() };
        assert_eq!(fields_json(&fields), json!({ "jira_account": "a@b.c", "jira_targets": ["WEB"] }));
        let jira = json!([{ "kind": "project", "id": "WEB", "name": "Website" }]);
        assert_eq!(edit_targets(&jira, &["API".into()], &["project:web".into()]).unwrap(), json!(["API"]));
        // Jira needs a site and an email before anything is sent; other providers refuse its flags.
        let api = Api::bare("http://127.0.0.1:1");
        let out = Out { json: true };
        let missing = |login: JiraLogin| connect(&api, "jira", true, login, "Connected", &out).unwrap_err().to_string();
        assert!(missing(JiraLogin { site: None, email: Some("a@b.c".into()), token: Some("x".into()) }).contains("--site"));
        assert!(missing(JiraLogin { site: Some("acme".into()), email: None, token: Some("x".into()) }).contains("--email"));
        assert!(connect(&api, "github", true, JiraLogin { site: Some("acme".into()), email: None, token: None }, "Connected", &out).unwrap_err().to_string().contains("pm connect jira"));
        // An account says whether it works, and the account commands parse.
        assert_eq!(account_status(&json!({ "status": "ok", "disabled": false })), "connected");
        assert_eq!(account_status(&json!({ "status": "ok", "disabled": true })), "disabled");
        assert_eq!(account_status(&json!({ "status": "needs_reconnect", "status_message": "revoked" })), "needs reconnecting: revoked");
        assert_eq!(account_status(&json!({ "status": "unknown" })), "not checked yet");
        for command in ["check", "reconnect", "enable", "disable", "delete"] {
            assert!(Cli::try_parse_from(["pm", "accounts", command, "3"]).is_ok());
        }
        assert!(Cli::try_parse_from(["pm", "disconnect", "3"]).is_ok());
        let shown = quick_links(&[json!({ "jira_targets": [{ "kind": "project", "id": "WEB", "name": "Website", "url": "https://acme.atlassian.net/browse/WEB" }] })], &[], &json!({}));
        assert_eq!(shown, vec![("jira".to_string(), "Website".to_string(), "https://acme.atlassian.net/browse/WEB".to_string())]);
    }

    #[test]
    fn a_tie_is_matched_by_id_or_part_of_its_name() {
        let all = vec![json!({ "id": "a1", "name": "Acme 2026" }), json!({ "id": "b2", "name": "Acme Archive" }), json!({ "id": "c3", "name": "Globex" })];
        assert_eq!(str_of(match_tie(&all, "Linear initiative", "c3").unwrap(), "name"), "Globex");
        assert_eq!(str_of(match_tie(&all, "Linear initiative", "glob").unwrap(), "id"), "c3");
        assert!(match_tie(&all, "ClickUp workspace", "acme").unwrap_err().contains("more than one ClickUp workspace"));
        assert!(match_tie(&all, "Linear initiative", "umbrella").unwrap_err().contains("Yours: Acme 2026; Acme Archive; Globex"));
    }

    #[test]
    fn clickup_targets_can_be_added_and_removed_by_id() {
        let current = json!([{ "kind": "space", "id": "9", "name": "Client" }, { "kind": "list", "id": "42" }]);
        let edited = edit_targets(&current, &["folder:7".into()], &["space:9".into()]).unwrap();
        assert_eq!(edited, json!([{ "kind": "list", "id": "42" }, "folder:7"]));
        assert!(edit_targets(&current, &[], &["5".into()]).is_err());
        assert_eq!(clickup_label(&current[0]), "space Client (9)");
        assert_eq!(clickup_label(&current[1]), "list 42");
        assert!(Cli::try_parse_from(["pm", "project", "edit", "x", "--clickup", "1", "--add-clickup", "2"]).is_err());
        let linear = json!([{ "kind": "team", "id": "ENG", "name": "Engineering" }]);
        assert_eq!(edit_targets(&linear, &["project:abc".into()], &["team:eng".into()]).unwrap(), json!(["project:abc"]));
        let teams = ProjectFields { linear: vec!["ENG".into()], linear_account: Some("rob".into()), ..ProjectFields::default() };
        assert_eq!(fields_json(&teams), json!({ "linear_account": "rob", "linear_targets": ["ENG"] }));
        assert_eq!(account_line(&json!({ "id": 3, "provider": "github", "login": "octo", "name": "Octo Cat" })), "   3 github   octo (Octo Cat)");
        assert_eq!(num(&json!({ "n": "7" }), "n"), 7);
    }
    #[test]
    fn a_notes_outline_prints_as_a_tree_and_the_meeting_command_parses() {
        let outline = json!({
            "client": { "name": "Acme Co" }, "project": null,
            "projects": [{ "name": "Site", "status": "active", "tasks": [{ "external_id": "SDC-1", "title": "Hero", "due_date": "2026-12-20" }] }, { "name": "Retainer", "status": "paused", "tasks": [] }],
            "tasks": [{ "external_id": "SDC-5", "title": "Loose", "due_date": null }]
        });
        let text = outline_text(&outline);
        assert!(text.starts_with("Acme Co\n  Site (active)\n    SDC-1"), "{text}");
        assert!(text.contains("(due 2026-12-20)") && text.contains("  Retainer (paused)\n    No open tasks") && text.contains("  No project\n    SDC-5"));
        assert!(outline_text(&json!({ "client": null })).contains("not tied to a client"));
        assert!(Cli::try_parse_from(["pm", "meeting", "acme", "--project", "site", "--title", "Kickoff", "--date", "2026-12-11"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "note", "outline", "3"]).is_ok());
    }

    #[test]
    fn a_github_repository_is_private_and_named_like_the_project_unless_asked() {
        let flags = |args: &[&str]| match Cli::try_parse_from(["pm", "onboard", "Acme", "--management", "external", "-p", "Site"].iter().chain(args)).unwrap().command {
            Cmd::Onboard(parsed) => repo_request(&parsed.repo),
            _ => unreachable!(),
        };
        assert_eq!(flags(&[]), None);
        assert_eq!(flags(&["--github-repo"]), Some(json!({ "private": true })));
        assert_eq!(flags(&["--github-repo=acme-site", "--github-owner", "acme", "--public"]), Some(json!({ "name": "acme-site", "owner": "acme", "private": false })));
        assert!(Cli::try_parse_from(["pm", "onboard", "Acme", "--management", "external", "--public"]).is_err());
        assert!(Cli::try_parse_from(["pm", "onboard-project", "acme", "Portal", "--github-repo"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "new-repo", "site", "--owner", "acme", "--public", "-p", "acme/site", "-d", "The site"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "new-repo", "--owners"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "new-repo"]).is_err());
        assert!(Cli::try_parse_from(["pm", "new-repo", "--owners", "--public"]).is_err());
    }
}
