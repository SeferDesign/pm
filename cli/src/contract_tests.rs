//! The API's real answers, saved in `contracts/` at the repository root (made by `npm run contracts:update`, which the API's own
//! tests check against the server), run through what the CLI reads from them. When the API renames or drops a field the CLI
//! prints, the line changes and one of these fails.

use std::fs;

use serde_json::Value;

use super::*;

fn contract(name: &str) -> Value {
    let path = format!("{}/../contracts/{name}.json", env!("CARGO_MANIFEST_DIR"));
    let text = fs::read_to_string(&path).unwrap_or_else(|error| panic!("{path}: {error}"));
    serde_json::from_str(&text).unwrap_or_else(|error| panic!("{path} is not JSON: {error}"))
}

fn items(found: &Value) -> Vec<Value> {
    found.as_array().unwrap_or_else(|| panic!("expected a list, got {found}")).clone()
}

#[test]
fn this_pm_is_in_step_with_the_server_levels_the_contracts_were_made_at() {
    let levels = contract("client-level");
    let (api, minimum) = (levels["api_level"].as_u64().unwrap(), levels["min_client_level"].as_u64().unwrap());
    assert!(u64::from(crate::api::CLIENT_LEVEL) >= minimum, "the server would refuse this pm: raise CLIENT_LEVEL in cli/src/api.rs");
    assert_eq!(u64::from(crate::api::CLIENT_LEVEL), api, "api_level changed: update CLIENT_LEVEL in cli/src/api.rs (and the Apple app's) with it");
}

#[test]
fn a_listed_task_prints_its_id_title_source_place_and_star() {
    let tasks = items(&contract("tasks"));
    let move_dns = tasks.iter().find(|task| task["external_id"] == "acme/site#7").expect("the seeded task");
    let line = task_line(move_dns);
    assert!(line.contains("Move DNS") && line.contains("github"), "{line}");
    assert!(line.contains(&format!("{:>5}", num(move_dns, "id"))), "{line}");
    assert!(line.contains("acme"), "the client is in the place: {line}");
    assert!(line.contains("*"), "a starred task says so: {line}");
    assert!(line.contains("2026-12-20"), "the due date is shown: {line}");
}

#[test]
fn a_task_opened_on_its_own_prints_its_description_and_prompt_source() {
    let task = contract("task");
    let text = task_details(&task);
    assert!(text.contains("Move DNS") && text.contains("Point the records at the new host."), "{text}");
    assert!(task["prompt"].as_str().is_some_and(|prompt| prompt.contains("Move DNS")));
    assert!(task["branch"].as_str().is_some_and(|branch| !branch.is_empty()));
}

#[test]
fn projects_clients_and_accounts_print_their_names() {
    let projects = items(&contract("projects"));
    assert_eq!(project_line(&projects[0]).split_whitespace().nth(1), Some("acme/site"), "{}", project_line(&projects[0]));
    assert!(project_line(&projects[0]).contains("Site"));
    let accounts = contract("accounts");
    let account = account_line(&items(&accounts["accounts"])[0]);
    assert!(account.contains("octo") && account.contains("github"), "{account}");
    assert!(!account_status(&items(&accounts["accounts"])[0]).is_empty());
}

#[test]
fn the_answers_the_cli_reads_for_counts_and_search_have_their_fields() {
    let overview = contract("overview");
    for field in ["open", "active", "focus", "by_source"] {
        assert!(overview["counts"].get(field).is_some(), "overview counts has no {field}");
    }
    for list in ["projects", "focus", "active", "sync"] {
        assert!(overview[list].is_array(), "overview has no {list} list");
    }
    let search = contract("search");
    for list in ["tasks", "projects", "clients"] {
        assert!(search[list].is_array(), "search has no {list} list");
    }
    assert!(contract("pulse")["version"].is_string());
}

#[test]
fn agent_runs_print_who_ran_what_and_how_it_ended() {
    let runs = task_runs_text(&contract("runs"));
    assert!(runs.contains("T3 Code · gpt-5.5") && runs.contains("pull request merged") && runs.contains("https://github.com/acme/site/pull/9"), "{runs}");
    assert!(runs.contains("Claude Code") && runs.contains("did not start"), "{runs}");
    let stats = run_stats_text(&contract("agent-runs"));
    assert!(stats.contains("2 runs, 1 ended in a merged pull request"), "{stats}");
    assert!(stats.contains("By model") && stats.contains("T3 Code · gpt-5.5"), "{stats}");
}

#[test]
fn notifications_and_the_choices_about_them_print_what_the_api_says() {
    let inbox = contract("notifications");
    let text = notify_cmd::inbox_text(&inbox, false);
    assert!(text.contains("review_requested") && text.contains("Review requested: Add search") && text.contains("acme/site#12 by sam"), "{text}");
    assert!(text.starts_with('*') && text.contains("1 unseen"), "{text}");
    let settings = contract("notification-settings");
    let text = notify_cmd::settings_text(&settings);
    assert!(text.contains("Channel:      neither") && text.contains("review_requested") && text.contains("Quiet hours:  on"), "{text}");
    // Every field the CLI changes is one the API says it has.
    let changes = notify_cmd::config_changes(&NotifyConfigArgs { channel: Some("both".into()), events: Some("agent".into()), digest_time: Some("8am".into()), quiet_hours: Some("9pm-7am".into()), ..Default::default() }, &settings).unwrap();
    for field in changes.as_object().unwrap().keys() {
        assert!(settings.get(field).is_some(), "the settings have no {field}");
    }
    assert_eq!(changes["events"].as_object().unwrap().len(), settings["event_types"].as_array().unwrap().len());
}

#[test]
fn an_overbooked_day_prints_its_message_and_what_would_move() {
    let capacity = contract("capacity");
    let warnings = items(&capacity["warnings"]);
    assert_eq!(warnings.len(), 1, "{capacity}");
    let text = capacity_text(&warnings);
    assert!(text.starts_with("! Jun 13 has 7h planned in a 6h day, and 2 tasks are due that week."), "{text}");
    assert!(text.contains("Push 1 task") && text.contains("pm capacity --fix"), "{text}");
    for field in ["day", "kind", "moves", "suggestion", "over_minutes"] {
        assert!(warnings[0].get(field).is_some(), "a capacity warning has no {field}");
    }
}

#[test]
fn a_retainer_biz_cannot_read_says_why() {
    let text = retainer_text(&contract("retainer"));
    assert!(text.starts_with("Retainer: 20h a month"), "{text}");
    assert!(text.contains("Tie this client to a Biz client to read its time"), "{text}");
    let client = items(&contract("clients"))[0].clone();
    assert!(client.get("retainer_hours").is_some() && client.get("retainer_period").is_some());
}
