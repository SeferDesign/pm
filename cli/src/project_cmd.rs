//! `pm project`: reading and changing a project.

use super::*;

pub(crate) fn project(api: &Api, command: ProjectSub, out: &Out) -> Result<()> {
    match command {
        ProjectSub::Show { project } => {
            let project = api.get(&format!("/projects/{}", encode(&project)))?;
            let tasks = project["tasks"].as_array().map(|list| list.iter().map(task_line).collect::<Vec<_>>().join("\n")).unwrap_or_default();
            let text = format!(
                "{}\nClient   {}\nStatus   {}\nRepo     {}\n\n{}",
                project_line(&project), str_of(&project, "client_name"), str_of(&project, "status"), repos_text(&project),
                if tasks.is_empty() { "No open tasks.".into() } else { tasks },
            );
            out.done(text, json!({ "project": project }));
        }
        ProjectSub::Add { client, name, fields } => {
            let mut body = fields_json(&fields);
            body["client"] = json!(client);
            body["name"] = json!(name);
            let project = api.post("/projects", &body)?;
            out.done(format!("Added {}", project_line(&project)), json!({ "project": project }));
        }
        ProjectSub::Rm { project } => {
            let found = api.get(&format!("/projects/{}", encode(&project)))?;
            api.delete(&format!("/projects/{}", num(&found, "id")))?;
            out.done(format!("Removed {}", project_line(&found)), json!({ "removed": found["id"] }));
        }
        ProjectSub::Edit { project, name, status, fields } => {
            let mut body = fields_json(&fields);
            if let Some(name) = name { body["name"] = json!(name); }
            if let Some(status) = status { body["status"] = json!(status); }
            if body.as_object().is_some_and(|map| map.is_empty()) {
                return Err(coded("invalid_input", "nothing to change. Pass --name, --status, --description, --instructions or --repo"));
            }
            let project = api.patch(&format!("/projects/{}", encode(&project)), &body)?;
            out.done(format!("Saved {}", project_line(&project)), json!({ "project": project }));
        }
    }
    Ok(())
}

/// A project's folders on the Mac, comma separated, or a dash.
pub(crate) fn repos_text(project: &Value) -> String {
    let repos = launch::repo_choices(Some(project), None);
    if repos.is_empty() { "-".into() } else { repos.join(", ") }
}

pub(crate) fn fields_json(fields: &ProjectFields) -> Value {
    let mut body = json!({});
    for (name, value) in [("description", &fields.description), ("instructions", &fields.instructions)] {
        if let Some(value) = value {
            body[name] = json!(value);
        }
    }
    if !fields.repo.is_empty() {
        body["repos"] = json!(fields.repo.iter().filter(|value| !value.trim().is_empty()).collect::<Vec<_>>());
    }
    body
}
