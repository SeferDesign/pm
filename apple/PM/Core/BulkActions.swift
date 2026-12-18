import Foundation

// Bulk actions on a list of tasks (SDC-232): which tasks an action applies to, how a mixed answer reads and how to take it back. The API
// does the work (`POST /v1/tasks/batch`, which changes each task as PATCH /v1/tasks/:id would and answers for each); the web app keeps
// the same rules in `web/lib/bulk.js`.

/// What a batch does to each task. `status` puts tasks back to a status they had (Undo of done).
nonisolated enum BulkAction: String, Sendable {
    case plan, snooze, focus, priority, waiting, move, done, status
}

/// What became of one task of a batch.
nonisolated struct BulkResult: Decodable, Sendable {
    var id: Int
    var ok: Bool
    var status: Int?
    var error: String?
    var message: String?
}

/// The answer to `POST /v1/tasks/batch`: how many went through, and each task's own result, so one its source refused is named.
nonisolated struct BulkAnswer: Decodable, Sendable {
    var action: String
    var total: Int
    var succeeded: Int
    var failed: Int
    var results: [BulkResult]
}

nonisolated enum BulkRules {
    /// Whether the action applies to the task. The API refuses the rest one by one, so a list never offers it what cannot work.
    static func applies(_ action: BulkAction, to task: PMTask) -> Bool {
        switch action {
        case .plan, .snooze, .focus: return !task.isDone
        case .waiting, .done: return !task.isDone && task.kind != "pr" && task.canChangeStatus
        case .move: return !task.isDone && task.canMoveProject
        case .priority: return !task.isDone && task.canChangePriority
        case .status: return true
        }
    }

    static func eligible(_ action: BulkAction, _ tasks: [PMTask]) -> [PMTask] { tasks.filter { applies(action, to: $0) } }

    private static let verbs: [BulkAction: String] = [.plan: "Planned", .snooze: "Snoozed", .focus: "Focused", .priority: "Set the priority of", .waiting: "Marked waiting", .move: "Moved", .done: "Marked done", .status: "Changed"]

    private static func count(_ number: Int, _ word: String) -> String { "\(number) \(number == 1 ? word : word + "s")" }

    /// The line a finished batch ends in: all of it, or how much went through and the first task the API (or its source) refused, and why.
    static func summary(_ action: BulkAction, answer: BulkAnswer, tasks: [PMTask], focus: Bool = true, clearsPlan: Bool = false) -> (ok: Bool, text: String) {
        let said = action == .focus && !focus ? "Removed focus from" : action == .plan && clearsPlan ? "Cleared the plan of" : verbs[action] ?? "Changed"
        if answer.failed == 0 { return (true, "\(said) \(count(answer.succeeded, "task"))") }
        let head = answer.succeeded > 0 ? "\(said) \(answer.succeeded) of \(count(answer.total, "task"))" : "Could not change \(count(answer.total, "task"))"
        let failures = answer.results.filter { !$0.ok }
        let first = failures.first.map { result in "\(tasks.first { $0.id == result.id }?.title ?? "Task \(result.id)"): \(result.error ?? "failed")" } ?? ""
        let more = failures.count > 1 ? " (and \(failures.count - 1) more)" : ""
        return (false, "\(head). \(first)\(more)")
    }

    /// The request bodies that put the tasks back as they were (`tasks` as they stood before the action), or nil for an action that cannot be
    /// taken back (waiting, a move and a priority are written at the source). A snooze goes back to awake, or to the day it was already snoozed until;
    /// a task that was waiting before it was snoozed stays as it is (the snooze had replaced what it waited on).
    static func undo(_ action: BulkAction, _ tasks: [PMTask]) -> [[String: JSONValue]]? {
        func grouped<Key: Hashable>(_ items: [PMTask], by key: (PMTask) -> Key) -> [(Key, [Int])] {
            var order: [Key] = []
            var groups: [Key: [Int]] = [:]
            for task in items {
                let value = key(task)
                if groups[value] == nil { order.append(value) }
                groups[value, default: []].append(task.id)
            }
            return order.map { ($0, groups[$0] ?? []) }
        }
        func body(_ ids: [Int], _ action: BulkAction, _ field: String, _ value: JSONValue) -> [String: JSONValue] {
            ["ids": .array(ids.map(JSONValue.int)), "action": .string(action.rawValue), field: value]
        }
        switch action {
        case .plan:
            return grouped(tasks) { $0.plannedFor }.map { body($0.1, .plan, "planned_for", $0.0.map(JSONValue.string) ?? .null) }
        case .snooze:
            let restorable = tasks.filter { $0.isSnoozed || $0.hold == nil }
            // One that was asleep until a time goes back to that time, if it has not passed.
            func back(_ task: PMTask) -> [String]? {
                guard task.isSnoozed, let day = task.followUpOn else { return nil }
                let moment = task.snoozedUntil.flatMap { ISO8601DateFormatter.moment($0).map { $0 > .now } == true ? $0 : nil }
                return [day] + (moment.map { [$0] } ?? [])
            }
            return grouped(restorable, by: back).map { group in
                var fields = body(group.1, .snooze, "snooze", group.0?.first.map(JSONValue.string) ?? .null)
                if let moment = group.0?.dropFirst().first { fields["snooze_at"] = .string(moment) }
                return fields
            }
        case .focus:
            return grouped(tasks) { $0.focus }.map { body($0.1, .focus, "focus", .bool($0.0)) }
        case .done:
            return grouped(tasks) { $0.shownState == "active" ? "in_progress" : $0.shownState }.map { body($0.1, .status, "status", .string($0.0)) }
        case .priority, .waiting, .move, .status:
            return nil
        }
    }
}
