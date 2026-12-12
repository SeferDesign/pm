//! `pm project`: reading and changing a project, and its quick links.

use super::*;

pub(crate) fn launch_project(api: &Api, reference: &str, action: Action, repo: Option<String>, editor: Option<&str>, out: &Out) -> Result<()> {
    let project = api.get(&format!("/projects/{}", encode(reference)))?;
    let outcome = launch::run(action, Some(&project), None, editor, &launch::Extras { repo, ..launch::Extras::default() })?;
    out.done(&outcome.message, json!({ "message": outcome.message }));
    Ok(())
}

pub(crate) fn project(api: &Api, command: ProjectSub, out: &Out) -> Result<()> {
    match command {
        ProjectSub::Show { project } => {
            let project = api.get(&format!("/projects/{}", encode(&project)))?;
            let tasks = project["tasks"].as_array().map(|list| list.iter().map(task_line).collect::<Vec<_>>().join("\n")).unwrap_or_default();
            let text = format!(
                "{}\nClient   {}\nStatus   {}\nRepo     {}\nGitHub   {}{}\nClickUp  {}{}\nLinear   {}{}\nJira     {}{}\nPulls    {}\nPRs      {}\nAgent    {}\nNotes    {}\n\n{}",
                project_line(&project), str_of(&project, "client_name"), str_of(&project, "status"), repos_text(&project),
                { let repos = github_repos_of(&project); if repos.is_empty() { "-".to_string() } else { repos.join(", ") } }, pinned(&project, "github_account_id"),
                project["clickup_targets"].as_array().filter(|list| !list.is_empty())
                    .map(|list| list.iter().map(clickup_label).collect::<Vec<_>>().join(", ")).unwrap_or_else(|| "-".into()),
                pinned(&project, "clickup_account_id"),
                project["linear_targets"].as_array().filter(|list| !list.is_empty())
                    .map(|list| list.iter().map(clickup_label).collect::<Vec<_>>().join(", ")).unwrap_or_else(|| "-".into()),
                pinned(&project, "linear_account_id"),
                project["jira_targets"].as_array().filter(|list| !list.is_empty())
                    .map(|list| list.iter().map(clickup_label).collect::<Vec<_>>().join(", ")).unwrap_or_else(|| "-".into()),
                pinned(&project, "jira_account_id"),
                if project["assigned_only"].as_bool() == Some(false) { "all open issues and tasks" } else { "issues and tasks assigned to me" },
                pr_setting(&project),
                agent_setting(&project),
                or_dash(&project, "notes_file"),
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
        ProjectSub::Edit { project, name, status, add_clickup, remove_clickup, add_linear, remove_linear, add_jira, remove_jira, add_github, remove_github, add_repo, remove_repo, choose_repo, choose_notes, choose_notes_folder, fields } => {
            let mut body = fields_json(&fields);
            if choose_repo || !add_repo.is_empty() || !remove_repo.is_empty() || choose_notes || choose_notes_folder {
                let current = api.get(&format!("/projects/{}", encode(&project)))?;
                let label = str_of(&current, "name").to_string();
                if choose_repo || !add_repo.is_empty() || !remove_repo.is_empty() {
                    let mut repos = launch::repo_choices(Some(&current), None);
                    for asked in &remove_repo {
                        let found = launch::match_repo(&repos, asked)?;
                        repos.retain(|repo| *repo != found);
                    }
                    repos.extend(add_repo.iter().cloned());
                    if choose_repo {
                        let start = repos.last().map(String::as_str).unwrap_or("~/sites");
                        repos.push(launch::pick("folder", &format!("Choose a repository folder for {label}"), Some(start), &[])?);
                    }
                    body["repos"] = json!(repos);
                }
                if choose_notes || choose_notes_folder {
                    body["notes_file"] = json!(choose_notes_path(api, if choose_notes { "file" } else { "folder" }, &label)?);
                }
            }
            if !add_github.is_empty() || !remove_github.is_empty() {
                let current = api.get(&format!("/projects/{}", encode(&project)))?;
                let mut repos = github_repos_of(&current);
                for asked in &remove_github {
                    let before = repos.len();
                    repos.retain(|repo| !repo.eq_ignore_ascii_case(asked.trim()));
                    if repos.len() == before {
                        return Err(coded("not_found", format!("the project does not follow {asked}")));
                    }
                }
                repos.extend(add_github.iter().cloned());
                body["github_repos"] = json!(repos);
            }
            let editing_clickup = !add_clickup.is_empty() || !remove_clickup.is_empty();
            let editing_linear = !add_linear.is_empty() || !remove_linear.is_empty();
            let editing_jira = !add_jira.is_empty() || !remove_jira.is_empty();
            if editing_clickup || editing_linear || editing_jira {
                let current = api.get(&format!("/projects/{}", encode(&project)))?;
                if editing_clickup {
                    body["clickup_targets"] = edit_targets(&current["clickup_targets"], &add_clickup, &remove_clickup)?;
                }
                if editing_linear {
                    body["linear_targets"] = edit_targets(&current["linear_targets"], &add_linear, &remove_linear)?;
                }
                if editing_jira {
                    body["jira_targets"] = edit_targets(&current["jira_targets"], &add_jira, &remove_jira)?;
                }
            }
            if let Some(name) = name { body["name"] = json!(name); }
            if let Some(status) = status { body["status"] = json!(status); }
            if body.as_object().is_some_and(|map| map.is_empty()) {
                return Err(coded("invalid_input", "nothing to change. Pass --repo, --add-repo, --github, --add-github, --remove-github, --remove-repo, --instructions, --agent-provider, --agent-model, --auto-pr, --choose-repo, --choose-notes, --github, --clickup, --add-clickup, --remove-clickup, --linear, --add-linear, --remove-linear, --jira, --add-jira, --remove-jira, --assigned, --github-account, --clickup-account, --linear-account, --jira-account, --base, --notes, --name or --status"));
            }
            let project = api.patch(&format!("/projects/{}", encode(&project)), &body)?;
            out.done(format!("Saved {}", project_line(&project)), json!({ "project": project }));
        }
    }
    Ok(())
}

/// Whether any of the texts contains the query, ignoring case (no query matches everything).
pub(crate) fn matches(query: Option<&str>, texts: &[&str]) -> bool {
    query.is_none_or(|query| texts.iter().any(|text| text.to_lowercase().contains(&query.to_lowercase())))
}

pub(crate) fn problems(found: &Value) -> Vec<String> {
    found["problems"].as_array().map(|list| list.iter().filter_map(Value::as_str).map(|problem| format!("(could not read {problem})")).collect()).unwrap_or_default()
}

/// "claudeAgent / claude-opus-5-5", with "+ instructions" when the project has standing instructions.
pub(crate) fn agent_setting(project: &Value) -> String {
    let app = match str_of(project, "agent_app") {
        "" => "the app chosen in Settings".to_string(),
        name => launch::agent_app(Some(name), None, None).app_name().to_string(),
    };
    let model = match (str_of(project, "agent_provider"), str_of(project, "agent_model")) {
        (provider, model) if !provider.is_empty() && !model.is_empty() => format!("{app}, {provider} / {model}"),
        _ => app,
    };
    if str_of(project, "instructions").is_empty() { model } else { format!("{model}, with standing instructions") }
}

/// "opened when an agent finishes (client's setting)" and the like.
/// The GitHub repositories a project follows: `github_repos`, or the one `github_repo` of an older server.
pub(crate) fn github_repos_of(project: &Value) -> Vec<String> {
    let many: Vec<String> = project["github_repos"].as_array().map(|list| list.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default();
    if many.is_empty() && !str_of(project, "github_repo").is_empty() { vec![str_of(project, "github_repo").to_string()] } else { many }
}

/// A project's folders on the Mac, comma separated, or a dash.
pub(crate) fn repos_text(project: &Value) -> String {
    let repos = launch::repo_choices(Some(project), None);
    if repos.is_empty() { "-".into() } else { repos.join(", ") }
}

pub(crate) fn pr_setting(project: &Value) -> String {
    let own = project["auto_pr"].as_bool();
    let on = own.unwrap_or(project["client_auto_pr"].as_bool() == Some(true));
    format!("{}{}", if on { "opened when an agent finishes" } else { "not opened unless you ask" }, if own.is_none() { " (client's setting)" } else { "" })
}

pub(crate) fn pinned(project: &Value, field: &str) -> String {
    match num(project, field) {
        0 => String::new(),
        id => format!(" (account #{id})"),
    }
}

pub(crate) fn fields_json(fields: &ProjectFields) -> Value {
    let mut body = json!({});
    for (name, value) in [
        ("base_branch", &fields.base), ("notes_file", &fields.notes), ("description", &fields.description),
        ("instructions", &fields.instructions), ("agent_provider", &fields.agent_provider), ("agent_model", &fields.agent_model),
        ("github_account", &fields.github_account), ("clickup_account", &fields.clickup_account), ("linear_account", &fields.linear_account), ("jira_account", &fields.jira_account),
    ] {
        if let Some(value) = value {
            body[name] = json!(value);
        }
    }
    if let Some(app) = &fields.agent_app {
        body["agent_app"] = json!(if app == "default" { "" } else { app.as_str() });
    }
    if let Some(auto_pr) = &fields.auto_pr {
        body["auto_pr"] = match auto_pr.as_str() { "on" => json!(true), "off" => json!(false), _ => Value::Null };
    }
    if let Some(assigned) = &fields.assigned {
        body["assigned_only"] = json!(assigned == "mine");
    }
    if !fields.github.is_empty() {
        body["github_repos"] = json!(fields.github.iter().filter(|value| !value.trim().is_empty()).collect::<Vec<_>>());
    }
    if !fields.repo.is_empty() {
        body["repos"] = json!(fields.repo.iter().filter(|value| !value.trim().is_empty()).collect::<Vec<_>>());
    }
    if !fields.clickup.is_empty() {
        body["clickup_targets"] = json!(fields.clickup.iter().filter(|value| !value.trim().is_empty()).collect::<Vec<_>>());
    }
    if !fields.linear.is_empty() {
        body["linear_targets"] = json!(fields.linear.iter().filter(|value| !value.trim().is_empty()).collect::<Vec<_>>());
    }
    if !fields.jira.is_empty() {
        body["jira_targets"] = json!(fields.jira.iter().filter(|value| !value.trim().is_empty()).collect::<Vec<_>>());
    }
    body
}

/// A project's ClickUp, Linear or Jira targets with some added (as typed; the API checks them) and some removed by id (or
/// Linear team key, in any case).
pub(crate) fn edit_targets(current: &Value, add: &[String], remove: &[String]) -> Result<Value> {
    let mut targets: Vec<Value> = current.as_array().cloned().unwrap_or_default();
    for id in remove {
        let id = id.rsplit(':').next().unwrap_or(id).trim();
        let before = targets.len();
        targets.retain(|target| !str_of(target, "id").eq_ignore_ascii_case(id));
        if targets.len() == before {
            return Err(coded("not_found", format!("the project does not follow {id}")));
        }
    }
    targets.extend(add.iter().map(|value| json!(value)));
    Ok(Value::Array(targets))
}

/// (source, label, url) for a project's or client's repository, ClickUp, Linear and Jira places and notes, the way the web
/// app's quick links are: ClickUp and Linear open their apps unless the browser is chosen.
pub(crate) fn quick_links(entities: &[Value], notes_paths: &[String], session: &Value) -> Vec<(String, String, String)> {
    let app_scheme = |setting: &str, scheme: &str, url: &str| -> String {
        let rest = url.trim_start_matches("https://").trim_start_matches("http://");
        if session[setting].as_str().unwrap_or("app") == "app" { format!("{scheme}://{rest}") } else { url.to_string() }
    };
    let mut found: Vec<(String, String, String)> = Vec::new();
    let mut add = |source: &str, label: String, url: String| {
        if !url.is_empty() && !found.iter().any(|(_, _, known)| *known == url) {
            found.push((source.to_string(), label, url));
        }
    };
    for entity in entities {
        for repo in github_repos_of(entity) {
            add("github", repo.clone(), format!("https://github.com/{repo}"));
        }
        for (source, field, setting, scheme) in [("clickup", "clickup_targets", "clickup_links", "clickup"), ("linear", "linear_targets", "linear_links", "linear")] {
            for target in entity[field].as_array().cloned().unwrap_or_default() {
                let url = str_of(&target, "url");
                if !url.is_empty() {
                    let name = Some(str_of(&target, "name")).filter(|name| !name.is_empty()).map(String::from).unwrap_or_else(|| format!("{} {}", str_of(&target, "kind"), str_of(&target, "id")));
                    add(source, name, app_scheme(setting, scheme, url));
                }
            }
        }
    }
    for entity in entities {
        // Jira has no desktop-app link: its projects open in the browser.
        for target in entity["jira_targets"].as_array().cloned().unwrap_or_default() {
            let name = Some(str_of(&target, "name")).filter(|name| !name.is_empty()).map(String::from).unwrap_or_else(|| format!("project {}", str_of(&target, "id")));
            add("jira", name, str_of(&target, "url").to_string());
        }
    }
    let (root, app) = (session["notes_root"].as_str().unwrap_or(""), session["notes_app"].as_str().unwrap_or("obsidian"));
    for path in notes_paths.iter().filter(|path| !path.is_empty() && !root.is_empty()) {
        let url = if path.to_lowercase().ends_with(".md") { notes_url(app, root, path, None) } else { format!("{}/{}", root.trim_end_matches('/'), path) };
        add("notes", path.rsplit('/').next().unwrap_or(path).trim_end_matches(".md").to_string(), url);
    }
    found
}
