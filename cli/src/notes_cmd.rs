//! `pm note`: notes written in pm.

use super::*;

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
        NoteSub::Show { id } => {
            let note = api.get(&format!("/notes/pm/{id}"))?;
            out.done(str_of(&note, "content"), json!({ "note": note }));
            Ok(())
        }
        NoteSub::Rm { id } => {
            let note = api.get(&format!("/notes/pm/{id}"))?;
            api.delete(&format!("/notes/pm/{id}"))?;
            out.done(format!("Deleted {}", str_of(&note, "path")), json!({ "deleted": id }));
            Ok(())
        }
        NoteSub::Sync => {
            let report = pm_notes::sync_folder(api, &pm_notes::today(), true)?;
            out.done(format!("{} ({})", report.summary(), pm_notes::folder()?.display()), json!({ "folder": pm_notes::folder()?, "sent": report.sent, "received": report.received, "deleted_here": report.deleted_here, "deleted_there": report.deleted_there, "moved": report.moved, "renamed": report.renamed, "conflicts": report.conflicts, "skipped": report.skipped.iter().map(|item| json!({ "path": item.path, "reason": item.reason })).collect::<Vec<_>>() }));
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
    }
}

/// What a note is tied to, in a few words: "task SDC-19", "project Site rebuild", "client Acme Co", "standalone".
pub(crate) fn note_tie(note: &Value) -> String {
    match str_of(note, "tie") {
        "task" => format!("task {}", str_of(&note["task"], "external_id")),
        "project" => format!("project {}", str_of(&note["project"], "name")),
        "client" => format!("client {}", str_of(&note["client"], "name")),
        _ => "standalone".into(),
    }
}
