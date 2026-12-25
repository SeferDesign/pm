import Foundation

// What every Undo sends to put a finished task back as it was: the one place the app turns a task into the statuses the API takes.

nonisolated enum TaskRestore {
    /// What a task not yet finished was, as one of the API's statuses. Its own `status` is the source's wording, which the API refuses.
    /// A snooze is pm's own and not a status, so a snoozed task counts as what it is underneath.
    static func status(_ task: PMTask) -> String {
        if task.hold == "waiting" && task.snoozed != true { return "waiting" }
        if task.hold == "in_review" { return "in_review" }
        return base(task)
    }

    private static func base(_ task: PMTask) -> String { task.state == "active" ? "in_progress" : "open" }

    /// The changes that put `task` back, in order. A hold is often pm's mark alone, which leaves a closed task closed at its source,
    /// so `reopen` (the task was finished) opens it there first. A snooze still ahead is set again.
    static func changes(_ task: PMTask, reopen: Bool = true) -> [[String: JSONValue]] {
        let status = status(task)
        var changes: [[String: JSONValue]] = []
        if status != base(task) {
            if reopen { changes.append(["status": .string(base(task))]) }
            var hold: [String: JSONValue] = ["status": .string(status)]
            if status == "waiting" {
                hold["waiting_on"] = task.holdNote.map(JSONValue.string) ?? .null
                hold["follow_up_on"] = task.followUpOn.map(JSONValue.string) ?? .null
                if let since = task.holdSince { hold["waiting_since"] = .string(since) }
            }
            changes.append(hold)
        } else {
            changes.append(["status": .string(status)])
            if task.isAsleep, let day = task.followUpOn {
                var snooze: [String: JSONValue] = ["snooze": .string(day)]
                if let moment = task.snoozedUntil { snooze["snooze_at"] = .string(moment) }
                changes.append(snooze)
            }
        }
        return changes
    }
}

extension AppSession {
    /// Puts a task back as `task` was.
    @discardableResult func restore(_ task: PMTask, reopen: Bool = true) async -> Bool {
        var failure: String?
        do {
            for change in TaskRestore.changes(task, reopen: reopen) {
                let _: PMTask = try await client().send("PATCH", "/tasks/\(task.id)", body: change)
            }
        } catch {
            failure = error.localizedDescription
        }
        didChangeData()
        await loadOverview()
        if let failure { show(.failure, failure) }
        return failure == nil
    }
}
