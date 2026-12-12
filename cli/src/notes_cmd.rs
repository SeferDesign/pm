//! `pm note` and `pm meeting`, and how notes are found and linked.

use super::*;

/// The lines `from-to` (1-based, inclusive) of a text, or one line `n`.
pub(crate) fn note_lines(content: &str, range: &str) -> Result<String> {
    let bad = || coded("invalid_input", format!("--lines takes a line or a range like 12-20, not {range}"));
    let (from, to) = match range.split_once('-') {
        Some((from, to)) => (from.trim().parse::<usize>().map_err(|_| bad())?, to.trim().parse::<usize>().map_err(|_| bad())?),
        None => { let line = range.trim().parse::<usize>().map_err(|_| bad())?; (line, line) }
    };
    if from == 0 || to < from {
        return Err(bad());
    }
    let picked: Vec<&str> = content.lines().skip(from - 1).take(to - from + 1).collect();
    if picked.is_empty() {
        return Err(coded("invalid_input", format!("the note has no line {from}")));
    }
    Ok(picked.join("\n"))
}

pub(crate) fn note_command(command: NoteSub, api: &Api, out: &Out) -> Result<()> {
    match command {
        NoteSub::Ls { project, client, task, q } => {
            let path = format!("/notes/pm{}", api::query(&[("project", project.map(|reference| project_id(api, &reference)).transpose()?.map(|id| id.to_string())), ("client", client), ("task", task.map(|id| id.to_string())), ("q", q)]));
            let notes = api.get(&path)?;
            let lines: Vec<String> = notes.as_array().cloned().unwrap_or_default().iter().map(|note| format!(
                "{:>5}  {:<40} {:<28} {:<16} {}", num(note, "id"), str_of(note, "title"), note_tie(note), clock::ago(str_of(note, "updated_at")), str_of(note, "path"))).collect();
            out.done(if lines.is_empty() { "No notes yet. Start one with `pm note new <title>`.".into() } else { lines.join("\n") }, json!({ "notes": notes }));
            Ok(())
        }
        NoteSub::New { title, task, project, client, content } => {
            let project = project.map(|reference| project_id(api, &reference)).transpose()?;
            let note = api.post("/notes/pm", &json!({ "title": title, "task": task, "project": project, "client": client, "content": content }))?;
            out.done(format!("Started note {}, {} ({})", num(&note, "id"), note_tie(&note), str_of(&note, "path")), json!({ "note": note }));
            Ok(())
        }
        NoteSub::Tie { id, task, project, client, none } => {
            let project = project.map(|reference| project_id(api, &reference)).transpose()?;
            let body = if none { json!({ "task": null, "project": null, "client": null }) } else { json!({ "task": task, "project": project, "client": client }) };
            let note = api.put(&format!("/notes/pm/{id}"), &body)?;
            out.done(format!("Note {} is now {} ({})", num(&note, "id"), note_tie(&note), str_of(&note, "path")), json!({ "note": note }));
            Ok(())
        }
        NoteSub::Show { id } => {
            let note = api.get(&format!("/notes/pm/{id}"))?;
            out.done(str_of(&note, "content"), json!({ "note": note }));
            Ok(())
        }
        NoteSub::Outline { id } => {
            let outline = api.get(&format!("/notes/pm/{id}/outline"))?;
            out.done(outline_text(&outline), json!({ "outline": outline }));
            Ok(())
        }
        NoteSub::Rm { id } => {
            let note = api.get(&format!("/notes/pm/{id}"))?;
            api.delete(&format!("/notes/pm/{id}"))?;
            out.done(format!("Deleted {}", str_of(&note, "path")), json!({ "deleted": id }));
            Ok(())
        }
        NoteSub::Sync => {
            let report = pm_notes::sync_folder(api, &notes::today(), true)?;
            out.done(format!("{} ({})", report.summary(), pm_notes::folder()?.display()), json!({ "folder": pm_notes::folder()?, "sent": report.sent, "received": report.received, "deleted_here": report.deleted_here, "deleted_there": report.deleted_there, "moved": report.moved, "conflicts": report.conflicts }));
            Ok(())
        }
        NoteSub::Status => {
            let state = api.get("/notes/sync")?;
            let last = &state["last"];
            let when = if last.is_null() { "never reported (is pm agent running?)".to_string() } else if last["ok"].as_bool() == Some(true) {
                format!("{}, {}", clock::ago(str_of(last, "at")), str_of(last, "summary").trim_end_matches('.').to_lowercase())
            } else {
                format!("failed {}: {}", clock::ago(str_of(last, "at")), str_of(last, "error"))
            };
            let waiting = state["waiting"].as_i64().map_or("unknown".to_string(), |count| count.to_string());
            let copies = state["conflict_copies"].as_i64().unwrap_or(0);
            let text = format!(
                "Agent      {}\nLast sync  {when}\nWaiting    {waiting} of {} notes\nConflicts  {}",
                if state["agent"]["online"].as_bool() == Some(true) { format!("running on {}", str_of(&state["agent"], "host")) } else { "not running (pm agent install)".into() },
                num(&state, "notes"),
                if copies == 0 { "none".to_string() } else { format!("{copies} conflict cop{} to merge and delete (named \"… (conflict date).md\")", if copies == 1 { "y" } else { "ies" }) },
            );
            out.done(text, json!({ "sync": state }));
            Ok(())
        }
        NoteSub::Tasks { id, text, lines, create, project, due } => {
            let note = api.get(&format!("/notes/pm/{id}"))?;
            let selection = match (text, lines) {
                (Some(text), _) => text,
                (None, Some(range)) => note_lines(str_of(&note, "content"), &range)?,
                (None, None) => str_of(&note, "content").to_string(),
            };
            let asked = api.post(&format!("/notes/pm/{id}/tasks"), &json!({ "selection": selection }))?;
            let launch = num(&asked, "id");
            out.say("Asking AI (through pm agent)…");
            let started = std::time::Instant::now();
            let answer = loop {
                let answer = api.get(&format!("/notes/pm/suggestions/{launch}"))?;
                match str_of(&answer, "status") {
                    "done" => break answer,
                    "failed" | "expired" => return Err(anyhow::anyhow!("{}", str_of(&answer, "message"))),
                    _ if started.elapsed() > std::time::Duration::from_secs(300) => return Err(anyhow::anyhow!("AI did not answer within five minutes")),
                    _ => std::thread::sleep(std::time::Duration::from_secs(2)),
                }
            };
            let tasks = answer["tasks"].as_array().cloned().unwrap_or_default();
            if tasks.is_empty() {
                out.done("AI found no tasks in that passage.", json!({ "tasks": tasks }));
                return Ok(());
            }
            if !create {
                let list: Vec<String> = tasks.iter().enumerate().map(|(index, task)| {
                    let body = str_of(task, "body");
                    format!("{}. {}{}", index + 1, str_of(task, "title"), if body.is_empty() { String::new() } else { format!("\n   {}", body.replace('\n', "\n   ")) })
                }).collect();
                out.done(format!("{}\n\nAdd --create to make them.", list.join("\n")), json!({ "tasks": tasks }));
                return Ok(());
            }
            let target = match project {
                Some(reference) => project_id(api, &reference)?,
                None => answer["project"]["id"].as_i64().or_else(|| note["project"]["id"].as_i64())
                    .ok_or_else(|| coded("invalid_input", "the note is not in a project's folder: say which with --project"))?,
            };
            let days = task_due_days(&due, tasks.len(), &today())?;
            let mut made = Vec::new();
            for (task, day) in tasks.iter().zip(days) {
                let mut body = json!({ "project": target, "title": str_of(task, "title"), "body": str_of(task, "body") });
                if let Some(day) = day { body["due_date"] = json!(day); }
                let created = api.post("/tasks", &body)?;
                out.say(str_of(&created, "message"));
                made.push(created);
            }
            out.done(format!("Created {} task{}", made.len(), if made.len() == 1 { "" } else { "s" }), json!({ "created": made }));
            Ok(())
        }
    }
}

/// What a note is tied to, in a few words: "task SDC-19", "project Site rebuild", "client Acme Co", "standalone".
/// What sits beside a note, as a tree: its client (or project), the projects and their open tasks.
pub(crate) fn outline_text(outline: &Value) -> String {
    if outline["client"].is_null() {
        return "This note is not tied to a client, so there are no projects or tasks to show.".into();
    }
    let task_line = |task: &Value, indent: &str| format!("{indent}{:<12} {}{}", str_of(task, "external_id"), str_of(task, "title"),
        if str_of(task, "due_date").is_empty() { String::new() } else { format!("  (due {})", str_of(task, "due_date")) });
    let mut lines = vec![if outline["project"].is_null() { str_of(&outline["client"], "name").to_string() } else { format!("{} · {}", str_of(&outline["client"], "name"), str_of(&outline["project"], "name")) }];
    for project in outline["projects"].as_array().cloned().unwrap_or_default() {
        lines.push(format!("  {} ({})", str_of(&project, "name"), str_of(&project, "status")));
        let tasks = project["tasks"].as_array().cloned().unwrap_or_default();
        if tasks.is_empty() { lines.push("    No open tasks".into()); }
        lines.extend(tasks.iter().map(|task| task_line(task, "    ")));
    }
    let loose = outline["tasks"].as_array().cloned().unwrap_or_default();
    if !loose.is_empty() {
        lines.push("  No project".into());
        lines.extend(loose.iter().map(|task| task_line(task, "    ")));
    }
    lines.join("\n")
}

pub(crate) fn meeting(api: &Api, args: MeetingArgs, out: &Out) -> Result<()> {
    let project = args.project.map(|reference| project_id(api, &reference)).transpose()?;
    let note = api.post("/workflows/meeting", &json!({ "client": args.client, "project": project, "title": args.title, "date": args.date }))?;
    out.done(format!("Started note {}, {} ({})", num(&note, "id"), note_tie(&note), str_of(&note, "path")), json!({ "note": note }));
    Ok(())
}

pub(crate) fn note_tie(note: &Value) -> String {
    match str_of(note, "tie") {
        "task" => format!("task {}", str_of(&note["task"], "external_id")),
        "project" => format!("project {}", str_of(&note["project"], "name")),
        "client" => format!("client {}", str_of(&note["client"], "name")),
        _ => "standalone".into(),
    }
}

pub(crate) fn notes_push(config: &Config, api: &Api, out: &Out) -> Result<()> {
    let folder = notes::folder(config).ok_or_else(|| coded("invalid_input", "no notes folder: run `pm config --notes <folder>` (or set PM_NOTES_DIR)"))?;
    if !notes::wanted(api) {
        return Err(coded("conflict", "this pm reads the notes folder directly, so there is nothing to send"));
    }
    let found = notes::collect(&folder);
    let result = notes::push(api, &folder, &found)?;
    out.done(
        format!("Sent {} notes from {} ({} changed, {} removed)", num(&result, "files"), folder.display(), num(&result, "written"), num(&result, "removed")),
        json!({ "result": result }),
    );
    Ok(())
}

/// The link that opens a notes file in the chosen app: Obsidian finds the vault holding the path; the editors take
/// a file URL and jump to the line.
pub(crate) fn notes_url(app: &str, root: &str, file: &str, line: Option<u64>) -> String {
    let path = format!("{}/{}", root.trim_end_matches('/'), file);
    if app == "obsidian" {
        return format!("obsidian://open?path={}", api::encode(&path));
    }
    let escaped = path.split('/').map(api::encode).collect::<Vec<_>>().join("/");
    format!("{app}://file{escaped}{}", line.map(|line| format!(":{line}")).unwrap_or_default())
}

/// A Finder dialog for a notes document or folder; returns its path inside the notes folder.
pub(crate) fn choose_notes_path(api: &Api, kind: &str, who: &str) -> Result<String> {
    let session = api.get("/session")?;
    let root = session["notes_root"].as_str().ok_or_else(|| coded("invalid_input", "no notes folder is set (NOTES_DIR)"))?;
    let extensions: Vec<String> = if kind == "file" { vec!["md".into(), "markdown".into()] } else { Vec::new() };
    let chosen = launch::pick(kind, &format!("Choose the notes {} for {who}", if kind == "file" { "document" } else { "folder" }), Some(root), &extensions)?;
    notes_relative(root, &chosen)
}

/// A chosen file's path inside the notes folder, which is how projects name their notes file.
pub(crate) fn notes_relative(root: &str, chosen: &str) -> Result<String> {
    let root = root.trim_end_matches('/');
    chosen.strip_prefix(&format!("{root}/")).map(String::from)
        .ok_or_else(|| coded("invalid_input", format!("{chosen} is not inside the notes folder {root}")))
}
