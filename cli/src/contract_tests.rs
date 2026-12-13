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
fn projects_print_their_names() {
    let projects = items(&contract("projects"));
    assert_eq!(project_line(&projects[0]).split_whitespace().nth(1), Some("acme/site"), "{}", project_line(&projects[0]));
    assert!(project_line(&projects[0]).contains("Site"));
}

#[test]
fn the_answers_the_cli_reads_for_counts_and_search_have_their_fields() {
    let overview = contract("overview");
    for field in ["open", "active"] {
        assert!(overview["counts"].get(field).is_some(), "overview counts has no {field}");
    }
    assert!(overview["agent"].is_object(), "overview has no agent");
    let search = contract("search");
    for list in ["tasks", "projects", "clients"] {
        assert!(search[list].is_array(), "search has no {list} list");
    }
    assert!(contract("pulse")["version"].is_string());
}
