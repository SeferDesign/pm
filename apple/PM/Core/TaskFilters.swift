import Foundation

/// A named set of the Tasks page's filters and sort, kept per person at the server (`saved_views` in `/preferences`), so the web app and the
/// Apple apps list the same ones. `filters` uses the page's own names (q, client, project, source, state, focus, stale, due, priority,
/// assignee, unplanned, sort), all text, and leaves out whatever is not set.
nonisolated struct SavedTaskView: Codable, Hashable, Identifiable, Sendable {
    var id: String
    var name: String
    var filters: [String: String]
    /// Left out of the sidebar while it lists no task.
    var hideWhenEmpty: Bool?
}

/// How many tasks a saved view lists (`GET /tasks/views`); nil when the view can't be read, so it is never taken for empty.
nonisolated struct SavedViewCount: Decodable, Sendable {
    var id: String
    var count: Int?
}

/// Who has open tasks (`GET /tasks/assignees`), for the assignee filter.
nonisolated struct TaskAssignee: Codable, Hashable, Identifiable, Sendable {
    var name: String
    var count: Int
    var id: String { name }
}

/// What the Tasks screen shows: state, source, client, project, due, priority, assignee, sort and the switches. `"all"` (and `"usual"` for the
/// sort) mean no filter. It turns into the API's query and into what a saved view keeps, and back.
nonisolated struct TaskFilters: Hashable, Sendable {
    var state = "open"
    var source = "all"
    /// A client's slug.
    var client = "all"
    /// A project's id, as text.
    var project = "all"
    /// overdue, today, week or none.
    var due = "all"
    /// urgent, high, medium, low or none.
    var priority = "all"
    /// A name, or "none" for unassigned.
    var assignee = "all"
    /// due, updated, priority or title; "usual" keeps the server's order.
    var sort = "usual"
    var focusOnly = false
    var staleOnly = false
    /// Only tasks with no day planned.
    var unplanned = false
    var query = ""

    init() {}

    /// From a saved view's `filters`.
    init(saved: [String: String]) {
        state = saved["state"] ?? "open"
        source = saved["source"] ?? "all"
        client = saved["client"] ?? "all"
        project = saved["project"] ?? "all"
        due = saved["due"] ?? "all"
        priority = saved["priority"] ?? "all"
        assignee = saved["assignee"] ?? "all"
        sort = saved["sort"] ?? "usual"
        focusOnly = saved["focus"] == "true"
        staleOnly = saved["stale"] == "true"
        unplanned = saved["unplanned"] == "true"
        query = saved["q"] ?? ""
    }

    /// What a saved view keeps: only what is set (the default state, Open, is left out).
    var saved: [String: String] {
        var found: [String: String] = [:]
        if state != "open" { found["state"] = state }
        if source != "all" { found["source"] = source }
        if client != "all" { found["client"] = client }
        if project != "all" { found["project"] = project }
        if due != "all" { found["due"] = due }
        if priority != "all" { found["priority"] = priority }
        if assignee != "all" { found["assignee"] = assignee }
        if sort != "usual" { found["sort"] = sort }
        if focusOnly { found["focus"] = "true" }
        if staleOnly { found["stale"] = "true" }
        if unplanned { found["unplanned"] = "true" }
        let text = query.trimmingCharacters(in: .whitespaces)
        if !text.isEmpty { found["q"] = text }
        return found
    }

    /// Whether anything is set, so there is something to save or clear.
    var isSet: Bool { !saved.isEmpty }

    /// Waiting, Snoozed and In review are marks on open tasks, not states of their own.
    var held: Bool { ["waiting", "snoozed", "in_review"].contains(state) }

    /// How many of the filters (not the sort) are set, for the badge on the filters button.
    var count: Int { saved.keys.filter { $0 != "sort" && $0 != "q" }.count }

    /// The API's query for `GET /tasks`. `today` is the day it is for the person (the due filter is measured from it).
    func parameters(today: String) -> [String: String] {
        var found = ["state": held ? "open" : state, "limit": "500", "today": today]
        if held { found["hold"] = state }
        for (key, value) in saved where !["state", "q"].contains(key) { found[key] = value }
        if let text = saved["q"] { found["q"] = text }
        return found
    }

    /// The tasks that carry the mark a held state asks for. A server that does not know the filter answers with every open task, and none of
    /// them carries the mark.
    func keeping(_ tasks: [PMTask]) -> [PMTask] {
        guard held else { return tasks }
        return tasks.filter { state == "waiting" ? ($0.isWaiting && !$0.isSnoozed) : state == "snoozed" ? $0.isSnoozed : $0.isInReview }
    }

    /// Whether these are the filters a saved view keeps.
    func matches(_ view: SavedTaskView) -> Bool { saved == TaskFilters(saved: view.filters).saved }
}

/// The calm Tasks page's usual order: by the day a task is for.
nonisolated enum DueGroups {
    static let titles = ["Overdue", "Today", "This week", "Later"]

    /// Which group a day falls in: "This week" is the six days after today; a task with no day is Later.
    static func title(_ day: String?, today: String, now: Date = .now) -> String {
        guard let day else { return "Later" }
        // Until 6am, yesterday's tasks are listed with today's.
        return day < Day.lateBefore(today: today, now: now) ? "Overdue" : day <= today ? "Today" : day <= Day.adding(6, to: today) ? "This week" : "Later"
    }

    /// The groups that hold something, each by day, then the most important first.
    static func groups(_ tasks: [PMTask], today: String, now: Date = .now) -> [(title: String, tasks: [PMTask])] {
        let found = Dictionary(grouping: tasks) { title($0.scheduledDay, today: today, now: now) }
        return titles.compactMap { name in
            found[name].map { (name, $0.sorted(by: comesFirst)) }
        }
    }

    private static func comesFirst(_ left: PMTask, _ right: PMTask) -> Bool {
        let days = (left.scheduledDay ?? "9", right.scheduledDay ?? "9")
        if days.0 != days.1 { return days.0 < days.1 }
        let priorities = (TaskOrder.priority(left.priority), TaskOrder.priority(right.priority))
        return priorities.0 == priorities.1 ? TaskOrder.urgency(left, right) : priorities.0 > priorities.1
    }
}
