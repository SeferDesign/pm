import Foundation

/// How far along a task is by its own parts, as its source counts them (sub-issues, checklist items, subtasks).
nonisolated struct TaskProgress: Equatable, Sendable {
    var done: Int
    var total: Int
    var title: String
    var text: String { "\(done) of \(total)" }
    var complete: Bool { done == total }
}

extension PMTask {
    /// The source's own count, or nil for a finished task or one whose source says nothing. `done` never passes `total`.
    var progress: TaskProgress? {
        guard !isDone, let total = childrenTotal, total > 0 else { return nil }
        let done = min(max(childrenDone ?? 0, 0), total)
        let words = ["github": "sub-issues", "linear": "sub-issues", "clickup": "checklist items", "jira": "subtasks", "pm": "subtasks"][source] ?? "parts"
        return TaskProgress(done: done, total: total, title: "\(done) of \(total) \(words) done")
    }
}
