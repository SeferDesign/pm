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
    // An event that is over is not listed, and is not overdue; one still going on today is today's.
    let past = json!({ "title": "Gone", "calendar": "Work", "all_day": false, "days": ["2026-12-01"], "start_local": "2026-12-01T09:00", "end_local": "2026-12-01T10:00" });
    let going = json!({ "title": "Going", "calendar": "Work", "all_day": true, "days": ["2026-12-08", "2026-12-09"], "start_local": "2026-12-08", "end_local": "2026-12-09" });
    let text = upcoming_text(&[], &[past, going], "2026-12-09");
    let order: Vec<&str> = text.lines().filter(|line| !line.starts_with(' ')).collect();
    assert_eq!(order, vec!["Today"], "{text}");
    assert!(text.contains("2026-12-09  Event") && !text.contains("Gone"), "{text}");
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

#[test]
fn stale_takes_a_number_of_days_or_the_setting() {
    let stale = |arguments: &[&str]| match Cli::try_parse_from(arguments).expect("parses").command {
        Cmd::Ls(args) => args.stale,
        _ => panic!("not ls"),
    };
    assert_eq!(stale(&["pm", "ls", "--stale"]), Some("true".to_string()));
    assert_eq!(stale(&["pm", "ls", "--stale", "60"]), Some("60".to_string()));
    assert_eq!(stale(&["pm", "ls"]), None);
    assert!(Cli::try_parse_from(["pm", "settings", "--stale-days", "0"]).is_err());
}

#[test]
fn a_rhythm_is_read_from_weekdays_and_said_in_words() {
    assert_eq!(parse_rhythm("tue, thu:morning,Fri:pm").unwrap(), json!([{ "day": 2 }, { "day": 4, "part": "morning" }, { "day": 5, "part": "afternoon" }]));
    assert_eq!(parse_rhythm("none").unwrap(), Value::Null);
    assert!(parse_rhythm("funday").is_err() && parse_rhythm("tue:evening").is_err());
    assert_eq!(rhythm_text(&json!([{ "day": 2 }, { "day": 4, "part": "morning" }])), "Tuesdays and Thursday mornings");
    assert_eq!(rhythm_text(&Value::Null), "");
}

#[test]
fn a_waiting_task_counts_for_its_follow_up_day_and_says_who_it_waits_on() {
    let waiting = json!({ "id": 7, "title": "Logo feedback", "state": "open", "source": "clickup", "hold": "waiting", "hold_note": "Dana", "follow_up_on": "2026-12-18", "due_date": "2026-12-01", "planned_for": "2026-12-02" });
    assert_eq!(scheduled_day(&waiting), "2026-12-18");
    assert_eq!(scheduled_day(&json!({ "hold": "waiting", "due_date": "2026-12-01" })), "");
    assert_eq!(scheduled_day(&json!({ "hold": "in_review", "planned_for": "2026-12-10", "due_date": "2026-12-01" })), "2026-12-10");
    // Not late, whatever its due date says; it is due for attention when its follow-up day comes.
    assert!(!is_due_soon(&waiting, "2026-12-12"));
    assert!(is_due_soon(&waiting, "2026-12-17"));
    let line = task_line(&waiting);
    assert!(line.contains("WAITING on Dana, follow up 2026-12-18") && !line.contains("OVERDUE"), "{line}");
    assert!(task_line(&json!({ "id": 8, "title": "Ship", "state": "active", "source": "linear", "hold": "in_review" })).contains("IN REVIEW"));
    assert!(Cli::try_parse_from(["pm", "wait", "7", "--on", "Dana", "--until", "+3"]).is_ok());
    assert!(Cli::try_parse_from(["pm", "in-review", "7"]).is_ok());
    assert!(Cli::try_parse_from(["pm", "ls", "--state", "waiting"]).is_ok());
}

#[test]
fn wrapup_can_carry_what_is_left_and_skip_some() {
    assert!(Cli::try_parse_from(["pm", "wrapup"]).is_ok());
    assert!(Cli::try_parse_from(["pm", "wrapup", "--carry", "--skip", "3", "--skip", "4", "--to", "2026-12-14"]).is_ok());
    match Cli::try_parse_from(["pm", "wrapup", "--carry", "--skip", "3", "--skip", "4"]).unwrap().command {
        Cmd::Wrapup { carry, skip, .. } => assert!(carry && skip == vec![3, 4]),
        _ => panic!("not the wrap-up command"),
    }
}

#[test]
fn a_retainer_says_hours_used_pace_and_where_it_ends() {
    let found = json!({ "configured": true, "available": true, "hours": 20.0, "period": "weekly", "period_start": "2026-12-07", "period_end": "2026-12-13",
        "used_minutes": 1080, "retainer_minutes": 1200, "billable_minutes": 960, "percent": 90, "elapsed_percent": 60, "expected_minutes": 720, "projected_minutes": 1800,
        "pace": "ahead", "message": "Ahead of pace: 18h used of 20h (90%) with 60% of the week gone, heading for 30h, 10h over the 20h retainer." });
    let text = retainer_text(&found);
    assert!(text.starts_with("Retainer: 20h a week (2026-12-07 to 2026-12-13)\nAhead of pace: 18h used of 20h (90%)"), "{text}");
    assert!(text.contains("Used      18h of 20h (90%), 60% of the period gone (about 12h expected)") && text.contains("Projected 30h  (billable 16h)"), "{text}");
    assert!(retainer_text(&json!({ "configured": false })).starts_with("No retainer is set."));
    let mut body = json!({});
    retainer_fields(&mut body, Some(12.5), Some("quarterly".into()));
    assert_eq!(body, json!({ "retainer_hours": 12.5, "retainer_period": "quarterly" }));
    retainer_fields(&mut body, Some(0.0), None);
    assert_eq!(body["retainer_hours"], Value::Null);
    assert_eq!(duration_text(390), "6h 30m");
    assert!(Cli::try_parse_from(["pm", "client", "retainer", "acme"]).is_ok());
    assert!(Cli::try_parse_from(["pm", "client", "edit", "acme", "--retainer-hours", "20", "--retainer-period", "monthly"]).is_ok());
    assert!(Cli::try_parse_from(["pm", "client", "edit", "acme", "--retainer-period", "daily"]).is_err());
}
