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
            // Waiting and in review are marks on open tasks.
            let (state, hold) = match args.state.as_deref() {
                Some(held @ ("waiting" | "in_review")) => (Some("open".to_string()), Some(held.to_string())),
                _ => (args.state, None),
            };
            let path = format!("/tasks{}", query(&[
                ("client", args.client), ("project", args.project), ("source", args.source), ("state", state), ("hold", hold),
                ("focus", args.focus.then(|| "true".into())), ("stale", args.stale.clone()), ("q", args.q), ("limit", Some(args.limit.to_string())),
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
            let text = match &day { Some(day) => format!("Planned for {day}: {}", task_line(&task)), None => format!("Cleared the plan: {}", task_line(&task)) };
            // Planning a day past what it holds says so, and what to do about it.
            let warnings = day.as_deref().map(|day| capacity_warnings(&api, day, day)).unwrap_or_default();
            let text = if warnings.is_empty() { text } else { format!("{text}\n{}", capacity_text(&warnings)) };
            out.done(text, json!({ "task": task, "capacity_warnings": warnings }));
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
        Cmd::Assigned { seen, ids } => {
            if !ids.is_empty() && !seen {
                return Err(anyhow::anyhow!("Task ids go with --seen: `pm assigned --seen 12 14`"));
            }
            let found = api.get("/tasks?assigned=true&limit=50")?;
            let list = only_assigned(found.as_array().cloned().unwrap_or_default());
            let text = assigned_text(&list);
            if seen {
                let chosen: Vec<&Value> = list.iter().filter(|task| ids.is_empty() || ids.contains(&(num(task, "id") as u64))).collect();
                for task in &chosen {
                    api.patch(&format!("/tasks/{}", num(task, "id")), &json!({ "assignment_seen": true }))?;
                }
                out.done(format!("{text}

Marked {} seen.", chosen.len()), json!({ "tasks": list, "seen": chosen.len() }));
            } else {
                out.done(text, json!({ "tasks": list }));
            }
            Ok(())
        }
        Cmd::Today => {
            let tasks = api.get("/tasks?scheduled=true&limit=500")?;
            let list: Vec<Value> = tasks.as_array().cloned().unwrap_or_default().into_iter().filter(|task| is_due_soon(task, &today())).collect();
            let text = if list.is_empty() { "Nothing is overdue, or planned or due today or tomorrow. `pm upcoming` shows what is further out.".to_string() } else { upcoming_text(&list, &[], &today()) };
            // Days and weeks booked past what the working day holds (a server too old to know says nothing).
            let now = today();
            let warnings = capacity_warnings(&api, &now, &day_number(&now).map(|number| day_string(number + 1)).unwrap_or_else(|| now.clone()));
            let text = if warnings.is_empty() { text } else { format!("{}\n\n{text}", capacity_text(&warnings)) };
            out.done(text, json!({ "tasks": list, "capacity_warnings": warnings }));
            Ok(())
        }
        Cmd::Capacity { fix } => capacity(&api, fix, out),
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
            // Events come from the calendars you use for planning: the month asked for, or today and the 90 days ahead. A server too old to know them
            // still lists tasks.
            let month = calendar.map(|month| if month.is_empty() { now[..7].to_string() } else { month });
            let range = match &month {
                Some(month) => month_range(month),
                None => day_number(&now).map(|number| (now.clone(), day_string(number + 90))),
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
                UpcomingShow::Events => "No events in the next 90 days on the calendars you use.",
                UpcomingShow::All => "Nothing is scheduled. Plan a task with `pm plan <id> today`.",
            };
            let text = if list.is_empty() && events.is_empty() { nothing.to_string() } else { upcoming_text(&list, &events, &now) };
            let warnings = if show == UpcomingShow::Events { Vec::new() } else { capacity_warnings(&api, &now, &day_number(&now).map(|number| day_string(number + 27)).unwrap_or_else(|| now.clone())) };
            let text = if warnings.is_empty() { text } else { format!("{}\n\n{text}", capacity_text(&warnings)) };
            out.done(text, json!({ "tasks": tasks, "events": events, "capacity_warnings": warnings }));
            Ok(())
        }
        Cmd::Usage { task, client, by, days, sync } => {
            if sync {
                let rows = usage::sync(&api, &mut usage::Cache::default())?;
                out.say(format!("Read the agent logs on this Mac and sent {rows} daily totals."));
            }
            let usage = match (task, client) {
                (Some(id), _) => api.get(&format!("/tasks/{id}/usage"))?,
                (None, Some(client)) => api.get(&format!("/clients/{}/usage{}", encode(&client), query(&[("days", days.map(|days| days.to_string()))])))?,
                (None, None) => api.get(&format!("/usage{}", query(&[("by", Some(by)), ("days", days.map(|days| days.to_string()))])))?,
            };
            out.done(usage::usage_text(&usage), json!({ "usage": usage }));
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
        Cmd::Review { days, copy } => {
            let review = api.get(&format!("/review?days={days}"))?;
            let markdown = str_of(&review, "markdown").to_string();
            if copy {
                launch::copy_text(&markdown)?;
                out.done("Copied the review.", json!({ "review": review }));
            } else {
                out.done(markdown.trim_end(), json!({ "review": review }));
            }
            Ok(())
        }
        Cmd::Wrapup { carry, to, skip, copy } => {
            let wrapup = api.get("/wrapup")?;
            let markdown = str_of(&wrapup, "markdown").to_string();
            if carry {
                let ids: Vec<i64> = wrapup["unfinished"].as_array().map(|tasks| tasks.iter().filter_map(|task| task["id"].as_i64()).filter(|id| !skip.contains(id)).collect()).unwrap_or_default();
                if ids.is_empty() {
                    out.done("Nothing to carry over.", json!({ "wrapup": wrapup, "moved": 0 }));
                    return Ok(());
                }
                let mut body = json!({ "task_ids": ids });
                if let Some(day) = &to {
                    body["to"] = json!(day);
                }
                let result = api.post("/wrapup/carry", &body)?;
                let moved = result["moved"].as_i64().unwrap_or(0);
                out.done(&format!("Planned {moved} task{} for {}.", if moved == 1 { "" } else { "s" }, str_of(&result, "to")), json!({ "wrapup": wrapup, "carried": result }));
            } else if copy {
                launch::copy_text(&markdown)?;
                out.done("Copied the wrap-up.", json!({ "wrapup": wrapup }));
            } else {
                out.done(markdown.trim_end(), json!({ "wrapup": wrapup }));
            }
            Ok(())
        }
        Cmd::New(args) => new_task(&api, args, out),
        Cmd::Onboard(args) => onboard(&api, args, out),
        Cmd::OnboardProject(args) => onboard_project(&api, args, out),
        Cmd::NewRepo(args) => new_repo(&api, args, out),
        Cmd::Start { id } => set_status(&api, id, "in_progress", out),
        Cmd::InReview { id } => set_status(&api, id, "in_review", out),
        Cmd::Wait { id, on, until } => {
            let mut body = json!({ "status": "waiting" });
            if let Some(who) = on {
                body["waiting_on"] = json!(who);
            }
            if let Some(day) = until {
                body["follow_up_on"] = json!(plan_day(&day, &today())?);
            }
            let task = api.patch(&format!("/tasks/{id}"), &body)?;
            let text = match task.get("message").and_then(Value::as_str) {
                Some(message) => format!("{}\n{message}", task_line(&task)),
                None => task_line(&task),
            };
            out.done(text, json!({ "task": task }));
            Ok(())
        }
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
        Cmd::Settings { notes_app, agent_app, clickup_links, linear_links, biz_environment, stale_days, yes } => {
            let mut changes = json!({});
            if let Some(app) = notes_app { changes["notes_app"] = json!(app); }
            if let Some(app) = agent_app { changes["agent_app"] = json!(app); }
            if let Some(links) = clickup_links { changes["clickup_links"] = json!(links); }
            if let Some(links) = linear_links { changes["linear_links"] = json!(links); }
            if let Some(days) = stale_days { changes["stale_days"] = json!(days); }
            if let Some(environment) = biz_environment {
                changes["biz_environment"] = json!(environment);
                changes["force"] = json!(yes);
            }
            let settings = if changes.as_object().is_some_and(|map| map.is_empty()) { api.get("/settings")? } else { api.patch("/settings", &changes)? };
            let choices = settings["notes_apps"].as_array().map(|list| list.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", ")).unwrap_or_default();
            out.done(format!(
                "Notes app      {}  (one of {choices})\nAgent app      {}  (t3, claude or codex)\nClickUp links  {}  (app or web)\nLinear links   {}  (app or web)\nBiz            {}  (live or local)\nStale after    {} days  (`pm ls --stale`)",
                str_of(&settings, "notes_app"), Some(str_of(&settings, "agent_app")).filter(|app| !app.is_empty()).unwrap_or("t3"), str_of(&settings, "clickup_links"), str_of(&settings, "linear_links"), str_of(&settings, "biz_environment"), settings["stale_days"].as_u64().unwrap_or(30),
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
        Cmd::Client(ClientCmd { command: ClientSub::Add { name, color, notes, auto_pr, rhythm, retainer_hours, retainer_period } }) => {
            let mut body = json!({ "name": name, "color": color, "notes_folder": notes, "auto_pr": auto_pr.unwrap_or(false) });
            if let Some(rhythm) = rhythm { body["rhythm"] = parse_rhythm(&rhythm)?; }
            retainer_fields(&mut body, retainer_hours, retainer_period);
            let client = api.post("/clients", &body)?;
            out.done(format!("Added client {} ({})", str_of(&client, "name"), str_of(&client, "slug")), json!({ "client": client }));
            Ok(())
        }
        Cmd::Client(ClientCmd { command: ClientSub::Edit { client, name, color, notes, choose_notes, choose_notes_folder, instructions, auto_pr, rhythm, retainer_hours, retainer_period, archive, linear_initiative, clickup_workspace } }) => {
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
            if let Some(rhythm) = rhythm { body["rhythm"] = parse_rhythm(&rhythm)?; }
            retainer_fields(&mut body, retainer_hours, retainer_period);
            if let Some(wanted) = linear_initiative { body["linear_initiative"] = pick_tie(&api, "/accounts/linear/initiatives", "initiatives", "Linear initiative", &wanted)?; }
            if let Some(wanted) = clickup_workspace { body["clickup_workspace"] = pick_tie(&api, "/accounts/clickup/workspaces", "workspaces", "ClickUp workspace", &wanted)?; }
            let client = api.patch(&format!("/clients/{}", encode(&client)), &body)?;
            let rhythm = rhythm_text(&client["rhythm"]);
            out.done(format!("Saved client {} ({}){}", str_of(&client, "name"), str_of(&client, "slug"), if rhythm.is_empty() { String::new() } else { format!(", planned on {rhythm}") }), json!({ "client": client }));
            Ok(())
        }
        Cmd::Client(ClientCmd { command: ClientSub::Retainer { client } }) => {
            let retainer = api.get(&format!("/clients/{}/retainer", encode(&client)))?;
            out.done(retainer_text(&retainer), json!({ "retainer": retainer }));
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
pub(crate) fn project_id(api: &Api, reference: &str) -> Result<i64> {
    let project = api.get(&format!("/projects/{}", encode(reference)))?;
    project["id"].as_i64().ok_or_else(|| coded("not_found", format!("no project {reference}")))
}
