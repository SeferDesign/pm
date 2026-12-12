//! Connected accounts, webhooks, sync status and Linear ties.

use super::*;

/// One line for a source's webhook: live, waiting for its first event, or not set up.
pub(crate) fn webhook_state(hook: &Value) -> String {
    if hook["live"].as_bool() == Some(true) {
        format!("live, last event {} ({} so far)", clock::ago(str_of(hook, "seen_at")), num(hook, "count"))
    } else if hook["secret_set"].as_bool() == Some(true) {
        "set up, waiting for the first event".into()
    } else {
        "not set up (the timed sync is used)".into()
    }
}

pub(crate) fn webhooks(api: &Api, source: Option<&str>, new_secret: bool, secret: Option<String>, create: bool, out: &Out) -> Result<()> {
    if let Some(source) = source.filter(|source| !["github", "clickup", "linear", "jira"].contains(source)) {
        return Err(coded("invalid_input", format!("{source} is not github, clickup, linear or jira")));
    }
    if (new_secret || secret.is_some() || create) && source.is_none() {
        return Err(coded("invalid_input", "say which source: github, clickup, linear or jira"));
    }
    if create && !matches!(source, Some("clickup" | "linear")) {
        return Err(coded("invalid_input", "--create is for clickup and linear, where pm makes the webhook through their API"));
    }
    if new_secret && secret.is_none() && matches!(source, Some("linear" | "clickup")) {
        return Err(coded("invalid_input", if source == Some("linear") { "Linear makes its own signing secret: add the webhook in Linear, then run `pm webhooks linear --secret <secret>` with the one it shows, or let pm make it with `pm webhooks linear --create`" } else { "ClickUp makes its own signing secret: run `pm webhooks clickup --create`" }));
    }
    if let (Some(source), true) = (source, new_secret || secret.is_some()) {
        let made = api.post(&format!("/webhooks/{source}/secret"), &json!({ "secret": secret }))?;
        let kept = secret.is_some();
        out.done(format!("Send {source} webhooks to\n  {}\n{}\nAdd it at {source} (see docs/sources.md), with content type application/json.",
            str_of(&made, "url"), if kept { "The secret you gave is now what pm checks.".to_string() } else { format!("Signing secret (shown once)\n  {}", str_of(&made, "secret")) }), json!({ "webhook": made }));
        return Ok(());
    }
    if create {
        let made = api.post(&format!("/webhooks/{}/create", source.unwrap_or("clickup")), &json!({}))?;
        let list = |key: &str| made[key].as_array().cloned().unwrap_or_default().iter().filter_map(|item| item.as_str().map(String::from)).collect::<Vec<_>>();
        out.done(format!("Created for: {}\nCould not: {}", if list("made").is_empty() { "nothing".into() } else { list("made").join(", ") }, if list("problems").is_empty() { "nothing".into() } else { list("problems").join("; ") }), json!({ "result": made }));
        return Ok(());
    }
    let listing = api.get("/webhooks")?;
    let hooks: Vec<Value> = listing["webhooks"].as_array().cloned().unwrap_or_default().into_iter().filter(|hook| source.is_none_or(|source| str_of(hook, "source") == source)).collect();
    let text = hooks.iter().map(|hook| format!("{:<8} {}\n         {}", str_of(hook, "source"), webhook_state(hook), str_of(hook, "url"))).collect::<Vec<_>>().join("\n");
    out.done(format!("{text}\n\nWithout a webhook, a source is read every {} minutes; with one working, every {}.", num(&listing, "interval_minutes"), num(&listing, "fallback_minutes")), json!({ "webhooks": hooks }));
    Ok(())
}

pub(crate) fn status(api: &Api, out: &Out) -> Result<()> {
    let session = api.get("/session")?;
    let overview = api.get("/overview")?;
    let hooks = api.get("/webhooks").map(|listing| listing["webhooks"].as_array().cloned().unwrap_or_default()).unwrap_or_default();
    let agent = &overview["agent"];
    let counts = &overview["counts"];
    let sources = ["markdown", "github", "clickup", "linear", "jira"].iter().map(|source| {
        let run = overview["sync"].as_array().and_then(|runs| runs.iter().find(|run| run["source"] == *source));
        let set_up = session["sources"][source].as_bool() == Some(true);
        let state = match run {
            _ if !set_up => "not set up".to_string(),
            Some(run) if run["ok"].as_bool() == Some(true) && *source == "markdown" => format!("ok, synced {}", clock::ago(str_of(run, "finished_at"))),
            Some(run) if run["ok"].as_bool() == Some(true) => format!("ok, {} tasks, synced {}", num(run, "item_count"), clock::ago(str_of(run, "finished_at"))),
            Some(run) => format!("problem: {}", str_of(run, "message")),
            None => "not synced yet".into(),
        };
        let mut lines = vec![format!("  {source:<9} {state}")];
        if let Some(run) = run {
            for problem in run["problems"].as_array().cloned().unwrap_or_default() {
                lines.push(format!("            - {}: {}{}", Some(str_of(&problem, "name")).filter(|name| !name.is_empty()).unwrap_or(str_of(&problem, "scope")), str_of(&problem, "message"),
                    Some(str_of(&problem, "last_ok_at")).filter(|when| !when.is_empty()).map(|when| format!(" (last worked {})", clock::ago(&when))).unwrap_or_default()));
            }
            if let Some(hook) = hooks.iter().find(|hook| str_of(hook, "source") == *source) {
                lines.push(format!("            live updates: {}", webhook_state(hook)));
            }
            if run["rate_remaining"].is_number() {
                let low = num(run, "rate_remaining") < 50;
                lines.push(format!("            API allowance: {}{} requests left{}", num(run, "rate_remaining"), if run["rate_limit"].is_number() { format!(" of {}", num(run, "rate_limit")) } else { String::new() }, if low { "  (nearly out)" } else { "" }));
            }
        }
        lines.join("\n")
    }).collect::<Vec<_>>().join("\n");
    let text = format!(
        "API     {}\nNotes   {}\nSources\n{sources}\nAgent   {}\nTasks   {} open, {} in progress, {} focus",
        api.site(),
        session["notes_root"].as_str().unwrap_or("not set"),
        if agent["online"].as_bool() == Some(true) { format!("running on {}", str_of(agent, "host")) } else { "not running (pm agent install)".into() },
        num(counts, "open"), num(counts, "active"), num(counts, "focus"),
    );
    out.done(text, json!({ "url": api.site(), "session": session, "counts": counts, "agent": agent, "sync": overview["sync"] }));
    Ok(())
}

/// "   3 github   octo (Octo Cat)"
pub(crate) fn account_line(account: &Value) -> String {
    let name = str_of(account, "name");
    let login = str_of(account, "login");
    let extra = if name.is_empty() || name == login { String::new() } else { format!(" ({name})") };
    format!("{:>4} {:<8} {login}{extra}", num(account, "id"), str_of(account, "provider"))
}

/// Whether an account works: "connected", "needs reconnecting (why)", "disabled" or "not checked yet".
pub(crate) fn account_status(account: &Value) -> String {
    if account["disabled"].as_bool() == Some(true) {
        return "disabled".into();
    }
    match str_of(account, "status") {
        "ok" => "connected".into(),
        "needs_reconnect" => match str_of(account, "status_message") {
            "" => "needs reconnecting".into(),
            why => format!("needs reconnecting: {why}"),
        },
        _ => "not checked yet".into(),
    }
}

/// `pm accounts check|reconnect|enable|disable|delete <id>`.
pub(crate) fn accounts_command(api: &Api, command: AccountsSub, out: &Out) -> Result<()> {
    let find = |id: u64| -> Result<Value> {
        api.get("/accounts")?["accounts"].as_array().and_then(|list| list.iter().find(|account| num(account, "id") == id as i64).cloned())
            .ok_or_else(|| coded("not_found", format!("no account {id}. See `pm accounts`")))
    };
    // Signing in again is connecting again: Jira with the site and email it already has, the others through the provider's page.
    let reconnect = |account: &Value, no_wait: bool, token: Option<String>| -> Result<()> {
        let jira = JiraLogin { site: Some(str_of(account, "name").to_string()), email: Some(str_of(account, "login").to_string()), token };
        connect(api, str_of(account, "provider"), no_wait, if str_of(account, "provider") == "jira" { jira } else { JiraLogin { site: None, email: None, token: None } }, "Reconnected", out)
    };
    match command {
        AccountsSub::Check { id } => {
            let account = find(id)?;
            let result = api.post(&format!("/accounts/{id}/check"), &json!({}))?;
            let line = format!("{}  {}", account_line(&account), account_status(&result["account"]));
            match str_of(&result, "status") {
                "ok" => out.done(line, json!({ "account": result["account"], "status": "ok" })),
                "needs_reconnect" => out.done(format!("{line}\nRun `pm accounts reconnect {id}` to sign in again."), json!({ "account": result["account"], "status": "needs_reconnect", "message": result["message"] })),
                _ => return Err(coded("error", str_of(&result, "message").to_string())),
            }
            Ok(())
        }
        AccountsSub::Reconnect { id, no_wait, token } => reconnect(&find(id)?, no_wait, token),
        AccountsSub::Enable { id, no_wait, token } => {
            let account = find(id)?;
            let result = api.post(&format!("/accounts/{id}/enable"), &json!({}))?;
            if result["working"].as_bool() == Some(true) {
                out.done(format!("Enabled {}", account_line(&account).trim()), json!({ "account": result["account"] }));
                return Ok(());
            }
            out.say(format!("{} no longer works ({}). Signing in again…", account_line(&account).trim(), str_of(&result, "message")));
            reconnect(&account, no_wait, token)
        }
        AccountsSub::Disable { id } => {
            let account = find(id)?;
            let result = api.post(&format!("/accounts/{id}/disable"), &json!({}))?;
            out.done(format!("Disabled {}. pm stops using it until you run `pm accounts enable {id}`.", account_line(&account).trim()), json!({ "account": result["account"] }));
            Ok(())
        }
        AccountsSub::Delete { id } => {
            let account = find(id)?;
            api.delete(&format!("/accounts/{id}"))?;
            out.done(format!("Deleted {}", account_line(&account).trim()), json!({ "removed": account }));
            Ok(())
        }
    }
}

/// Opens the provider's sign-in page; the web app finishes it. Then waits (up to five minutes) for the account to appear.
/// What Jira needs to connect: it has no sign-in page, so a site, an email and an API token are given instead.
pub(crate) struct JiraLogin {
    pub(crate) site: Option<String>,
    pub(crate) email: Option<String>,
    pub(crate) token: Option<String>,
}

/// `done` is what the result says it did ("Connected" or "Reconnected").
pub(crate) fn connect(api: &Api, provider: &str, no_wait: bool, jira: JiraLogin, done: &str, out: &Out) -> Result<()> {
    if !["github", "clickup", "linear", "jira", "google", "biz"].contains(&provider) {
        return Err(coded("invalid_input", "connect github, clickup, linear, jira, google or biz"));
    }
    if provider == "jira" {
        let site = jira.site.filter(|site| !site.trim().is_empty()).ok_or_else(|| coded("invalid_input", "Jira needs --site, such as acme or acme.atlassian.net"))?;
        let email = jira.email.filter(|email| !email.trim().is_empty()).ok_or_else(|| coded("invalid_input", "Jira needs --email, the address of your Atlassian account"))?;
        let token = match jira.token.filter(|token| !token.trim().is_empty()) {
            Some(token) => token,
            None => rpassword::prompt_password("Jira API token: ").context("could not read the API token (pass --token)")?,
        };
        let made = api.post("/accounts/jira/token", &json!({ "site": site, "email": email, "token": token }))?;
        out.done(format!("{done} {}", account_line(&made["account"]).trim()), json!({ "account": made["account"] }));
        return Ok(());
    } else if jira.site.is_some() || jira.email.is_some() || jira.token.is_some() {
        return Err(coded("invalid_input", "--site, --email and --token are for `pm connect jira`"));
    }
    // An account is new when its id is, or (when signing in to one that exists again) when its last check is.
    let seen = |listing: &Value| -> Vec<(i64, String)> { listing["accounts"].as_array().map(|list| list.iter().map(|account| (num(account, "id"), str_of(account, "checked_at").to_string())).collect()).unwrap_or_default() };
    let before = seen(&api.get("/accounts")?);
    let started = api.post(&format!("/accounts/{provider}/authorize"), &json!({ "return_to": "/accounts" }))?;
    let url = str_of(&started, "url").to_string();
    if no_wait {
        out.done(format!("Open this link to sign in:\n{url}"), json!({ "url": url }));
        return Ok(());
    }
    if std::process::Command::new("open").arg(&url).status().map(|status| !status.success()).unwrap_or(true) {
        out.say(format!("Open this link to sign in:\n{url}"));
    } else {
        out.say("Finish signing in in your browser…");
    }
    for _ in 0..150 {
        std::thread::sleep(std::time::Duration::from_secs(2));
        let listing = api.get("/accounts")?;
        let found = listing["accounts"].as_array().and_then(|list| list.iter()
            .find(|account| str_of(account, "provider") == provider && !before.contains(&(num(account, "id"), str_of(account, "checked_at").to_string()))).cloned());
        if let Some(account) = found {
            out.done(format!("{done} {}", account_line(&account).trim()), json!({ "account": account }));
            return Ok(());
        }
    }
    Err(coded("error", "gave up waiting for the sign-in. Run `pm accounts` to check, or try again"))
}

/// `pm linear-ties`: what Linear has and what pm follows of it, and making a pm project or client from a Linear one.
pub(crate) fn linear_ties(api: &Api, command: Option<LinearSub>, out: &Out) -> Result<()> {
    let found = api.get("/linear/overview")?;
    if found["connected"].as_bool() != Some(true) {
        return Err(coded("invalid_input", "No Linear account is connected. Run `pm connect linear`"));
    }
    let projects = found["projects"].as_array().cloned().unwrap_or_default();
    let initiatives = found["initiatives"].as_array().cloned().unwrap_or_default();
    match command {
        None => out.done(linear_ties_text(&found), json!({ "linear": found })),
        Some(LinearSub::Project { linear_project, client, name }) => {
            let keyed: Vec<Value> = projects.iter().map(|project| { let mut item = project.clone(); item["id"] = project["slug_id"].clone(); item }).collect();
            let chosen = match_tie(&keyed, "Linear project", &linear_project).map_err(|message| coded("invalid_input", message))?;
            if let Some(own) = chosen["pm_projects"].as_array().and_then(|list| list.first()) {
                return Err(coded("invalid_input", format!("{} is already followed by {}/{}", str_of(chosen, "name"), str_of(own, "client_slug"), str_of(own, "name"))));
            }
            let client = client.or_else(|| chosen["suggested_client"]["slug"].as_str().map(str::to_string))
                .ok_or_else(|| coded("invalid_input", "Say which client it is for: --client <client>"))?;
            let mut body = json!({ "client": client, "name": name.unwrap_or_else(|| str_of(chosen, "name").to_string()), "linear_targets": [format!("project:{}", str_of(chosen, "slug_id"))] });
            if !chosen["account_id"].is_null() { body["linear_account"] = chosen["account_id"].clone(); }
            let project = api.post("/projects", &body)?;
            out.done(format!("Added {}, following the Linear project {}", project_line(&project), str_of(chosen, "name")), json!({ "project": project }));
        }
        Some(LinearSub::Client { initiative, name }) => {
            let chosen = match_tie(&initiatives, "Linear initiative", &initiative).map_err(|message| coded("invalid_input", message))?;
            if let Some(slug) = chosen["client"]["slug"].as_str() {
                return Err(coded("invalid_input", format!("{} is already tied to {slug}", str_of(chosen, "name"))));
            }
            let client = api.post("/clients", &json!({
                "name": name.unwrap_or_else(|| str_of(chosen, "name").to_string()),
                "linear_initiative": { "id": chosen["id"], "name": chosen["name"], "url": chosen["url"] }
            }))?;
            out.done(format!("Added client {} ({}), tied to the Linear initiative {}", str_of(&client, "name"), str_of(&client, "slug"), str_of(chosen, "name")), json!({ "client": client }));
        }
    }
    Ok(())
}

/// The lines `pm linear-ties` prints: each Linear project and initiative, and what in pm is tied to it.
pub(crate) fn linear_ties_text(found: &Value) -> String {
    let list = |value: &Value| value.as_array().cloned().unwrap_or_default();
    let names = |value: &Value| list(value).iter().map(|item| format!("{}/{}", str_of(item, "client_slug"), str_of(item, "name"))).collect::<Vec<_>>().join(", ");
    let mut lines = vec!["Projects".to_string()];
    for project in list(&found["projects"]) {
        let tie = if !list(&project["pm_projects"]).is_empty() {
            format!("-> {}", names(&project["pm_projects"]))
        } else {
            let through = if list(&project["via_team"]).is_empty() { String::new() } else { format!("; read through its team by {}", names(&project["via_team"])) };
            format!("not in pm{through}; `pm linear-ties project {}`", str_of(&project, "slug_id"))
        };
        lines.push(format!("  {:<30} {:<12} {tie}", str_of(&project, "name"), str_of(&project, "status")));
    }
    lines.push("Initiatives".to_string());
    for initiative in list(&found["initiatives"]) {
        let tie = match initiative["client"]["slug"].as_str() {
            Some(slug) => format!("-> {slug}"),
            None => format!("not in pm; `pm linear-ties client \"{}\"`", str_of(&initiative, "name")),
        };
        lines.push(format!("  {:<30} {:<12} {tie}", str_of(&initiative, "name"), str_of(&initiative, "status")));
    }
    lines.join("\n")
}

/// What to tie a client to (a Linear initiative, a ClickUp workspace), as the API takes it: matched by id or by part of
/// its name; Null for "none" or "".
pub(crate) fn pick_tie(api: &Api, path: &str, key: &str, what: &str, wanted: &str) -> Result<Value> {
    if wanted.is_empty() || wanted.eq_ignore_ascii_case("none") { return Ok(Value::Null); }
    let found = api.get(path)?;
    let all = found[key].as_array().cloned().unwrap_or_default();
    match match_tie(&all, what, wanted) {
        Ok(item) => Ok(json!({ "id": item["id"], "name": item["name"], "url": item["url"] })),
        Err(message) => Err(coded("invalid_input", match found["problems"].as_array().and_then(|list| list.first()).and_then(Value::as_str) {
            Some(problem) if all.is_empty() => problem.to_string(),
            _ => message,
        })),
    }
}

pub(crate) fn match_tie<'a>(all: &'a [Value], what: &str, wanted: &str) -> std::result::Result<&'a Value, String> {
    if let Some(exact) = all.iter().find(|item| str_of(item, "id") == wanted) { return Ok(exact); }
    let lower = wanted.to_lowercase();
    let matches: Vec<&Value> = all.iter().filter(|item| str_of(item, "name").to_lowercase().contains(&lower)).collect();
    let names = |list: &[&Value]| list.iter().map(|item| str_of(item, "name")).collect::<Vec<_>>().join("; ");
    match matches.as_slice() {
        [only] => Ok(only),
        [] => Err(format!("No {what} matches \"{wanted}\". Yours: {}", names(&all.iter().collect::<Vec<_>>()))),
        _ => Err(format!("\"{wanted}\" matches more than one {what}: {}", names(&matches))),
    }
}

/// ClickUp spaces, folders and lists, Linear teams and projects, or Jira projects, the accounts can see.
pub(crate) fn list_locations(api: &Api, provider: &str, query: Option<&str>, refresh: bool, empty: &str, out: &Out) -> Result<()> {
    let found = api.get(&format!("/accounts/{provider}/locations{}", api::query(&[("refresh", refresh.then(|| "true".into()))])))?;
    let locations: Vec<Value> = found["locations"].as_array().cloned().unwrap_or_default().into_iter()
        .filter(|item| matches(query, &[str_of(item, "name"), str_of(item, "path")])).collect();
    let mut lines: Vec<String> = locations.iter().map(|item| format!("{:<22} {}  ({})",
        format!("{}:{}", str_of(item, "kind"), str_of(item, "id")), str_of(item, "name"), str_of(item, "path"))).collect();
    lines.extend(problems(&found));
    out.done(if lines.is_empty() { empty.to_string() } else { lines.join("\n") }, json!({ "locations": locations, "problems": found["problems"] }));
    Ok(())
}

/// "space Client Work (9012)" or "team Engineering (ENG)", or "space 9012" before a sync has fetched its name.
pub(crate) fn clickup_label(target: &Value) -> String {
    let (kind, id, name) = (str_of(target, "kind"), str_of(target, "id"), str_of(target, "name"));
    if name.is_empty() { format!("{kind} {id}") } else { format!("{kind} {name} ({id})") }
}
