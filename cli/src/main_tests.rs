//! Tests for the pieces `pm` wires together in dispatch.rs.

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
fn due_dates_understand_words_offsets_and_dates() {
    // 2026-12-09 is a Wednesday.
    assert_eq!(due_day("today", "2026-12-09").unwrap().as_deref(), Some("2026-12-09"));
    assert_eq!(due_day("Tomorrow", "2026-12-09").unwrap().as_deref(), Some("2026-12-10"));
    assert_eq!(due_day("monday", "2026-12-09").unwrap().as_deref(), Some("2026-12-14"));
    assert_eq!(due_day("monday", "2026-12-14").unwrap().as_deref(), Some("2026-12-21"));
    assert_eq!(due_day("+30", "2026-12-09").unwrap().as_deref(), Some("2027-01-08"));
    assert_eq!(due_day("2027-02-28", "2026-12-09").unwrap().as_deref(), Some("2027-02-28"));
    assert_eq!(due_day("none", "2026-12-09").unwrap(), None);
    assert!(due_day("someday", "2026-12-09").is_err());
    assert_eq!(day_string(day_number("2028-02-29").unwrap() + 1), "2028-03-01");
    assert_eq!(weekday(day_number("2026-12-09").unwrap()), 2);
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
    assert_eq!(task_dates(&dated, "2026-12-08", "2026-12-08"), vec!["starts 2026-12-10", "OVERDUE 2026-12-01"]);
    let created = json!({ "state": "done", "source_created_at": "2026-11-01T12:00:00Z", "due_date": "2026-12-01" });
    assert_eq!(task_dates(&created, "2026-12-08", "2026-12-08"), vec!["created 2026-11-01", "due 2026-12-01"]);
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
fn stale_takes_a_number_of_days_or_the_setting() {
    let stale = |arguments: &[&str]| match Cli::try_parse_from(arguments).expect("parses").command {
        Cmd::Ls(args) => args.stale,
        _ => panic!("not ls"),
    };
    assert_eq!(stale(&["pm", "ls", "--stale"]), Some("true".to_string()));
    assert_eq!(stale(&["pm", "ls", "--stale", "60"]), Some("60".to_string()));
    assert_eq!(stale(&["pm", "ls"]), None);
}

#[test]
fn project_edits_keep_only_given_fields() {
    let fields = ProjectFields { repo: vec!["~/sites/a".into(), "~/sites/b".into()], description: Some("A site".into()), ..ProjectFields::default() };
    assert_eq!(fields_json(&fields), json!({ "repos": ["~/sites/a", "~/sites/b"], "description": "A site" }));
    assert_eq!(fields_json(&ProjectFields { repo: vec![String::new()], ..ProjectFields::default() }), json!({ "repos": [] }));
    assert_eq!(fields_json(&ProjectFields { instructions: Some(String::new()), ..ProjectFields::default() }), json!({ "instructions": "" }));
    assert_eq!(fields_json(&ProjectFields::default()), json!({}));
}

#[test]
fn a_pull_request_standing_is_said_compactly() {
    let line = task_line(&json!({ "id": 3, "title": "Fix", "source": "github", "state": "active", "pr_count": 1,
        "pr_status": { "checks": "failing", "review": "changes_requested", "mergeable": "conflicting", "threads": 3 } }));
    assert!(line.contains(", PR open, CI failing, changes requested, 3 open comments, merge conflict"), "{line}");
    assert_eq!(pr_standing(&json!({ "checks": "passing", "review": "approved", "threads": 0 })), ", CI passing, approved");
    assert_eq!(pr_standing(&json!({ "threads": 1 })), ", 1 open comment");
    assert_eq!(pr_standing(&Value::Null), "");
}

/// pm's command line is thin on purpose (see AGENTS.md, "The CLI is thin"): tasks, clients, projects, notes and what the agent
/// needs. A command added here has to be one of those, so planning, calendars, sources, accounts, notifications and working on
/// a task (launching an agent, opening an editor) stay in the web and Apple apps.
#[test]
fn the_command_line_keeps_to_core_commands() {
    use clap::CommandFactory;
    let mut names: Vec<String> = Cli::command().get_subcommands().map(|command| command.get_name().to_string()).collect();
    names.sort();
    let expected = ["agent", "client", "clients", "config", "delete", "describe", "done", "drop", "due", "in-review", "login", "logout", "ls", "new", "note", "project", "projects", "reopen", "search", "show", "start", "status", "url"];
    assert_eq!(names, expected, "pm's CLI is thin: keep new commands for tasks, clients, projects and the agent (see AGENTS.md)");
    for gone in ["plan", "today", "agenda", "calendars", "connect", "launch", "usage", "notify", "accounts", "sync", "onboard", "settings"] {
        assert!(Cli::try_parse_from(["pm", gone]).is_err(), "{gone} is not a pm command");
    }
}

#[test]
fn a_build_is_behind_only_when_a_newer_numbered_release_is_out() {
    use crate::status_cmd::{Build, build_against};
    assert_eq!(build_against("2026.12.090", Some("2026.12.092")), Build::Behind);
    assert_eq!(build_against("2026.11.999", Some("2026.12.001")), Build::Behind);
    assert_eq!(build_against("2026.12.092", Some("2026.12.092")), Build::Current);
    assert_eq!(build_against("2026.12.093", Some("2026.12.092")), Build::Current);
    assert_eq!(build_against("2027.01.001", Some("2026.12.092")), Build::Current);
    // A development build, or a server that says nothing, has nothing to be compared with.
    assert_eq!(build_against("dev", Some("2026.12.092")), Build::Unknown);
    assert_eq!(build_against("dev-1a2b3c4", Some("2026.12.092")), Build::Unknown);
    assert_eq!(build_against("2026.12.090", None), Build::Unknown);
    assert_eq!(build_against("2026.12.090", Some("v2")), Build::Unknown);
    assert_eq!(build_against("2026.12.090.1", Some("2026.12.092")), Build::Unknown);
}

#[test]
fn a_day_is_not_late_until_six_the_next_morning() {
    let at = |text: &str| chrono::NaiveDateTime::parse_from_str(text, "%FT%R").unwrap();
    assert_eq!(late_before(at("2026-12-09T05:59")), "2026-12-08");
    assert_eq!(late_before(at("2026-12-09T06:00")), "2026-12-09");
}
