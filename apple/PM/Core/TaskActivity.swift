import Foundation

/// One thing that happened to a task, as `GET /tasks/:id` lists it under `activity`.
nonisolated struct TaskActivity: Decodable, Hashable, Sendable {
    /// "agent", "run", "pull_request" or "wrap_up".
    var kind: String
    var at: String
    var text: String
    var url: String?

    var icon: String {
        switch kind {
        case "agent": "bot"
        case "run": "search"
        case "pull_request": "git-pull-request"
        case "wrap_up": "package-check"
        default: "circle-dot"
        }
    }
}

/// The task page's one list: what happened and what was said, newest first.
nonisolated enum TaskTimeline {
    enum Entry: Identifiable, Sendable {
        case event(TaskActivity)
        case comment(TaskComment)

        var id: String {
            switch self {
            case .event(let event): "event-\(event.kind)-\(event.at)-\(event.text)"
            case .comment(let comment): "comment-\(comment.id)"
            }
        }

        var moment: Date {
            switch self {
            case .event(let event): ISO8601DateFormatter.moment(event.at) ?? .distantPast
            case .comment(let comment): comment.createdDate ?? .distantPast
            }
        }
    }

    /// How many show before "N earlier".
    static let shown = 4

    static func entries(activity: [TaskActivity], comments: [TaskComment]) -> [Entry] {
        (activity.map(Entry.event) + comments.map(Entry.comment)).enumerated()
            .sorted { $0.element.moment == $1.element.moment ? $0.offset < $1.offset : $0.element.moment > $1.element.moment }
            .map(\.element)
    }

    /// The newest ones, and the older ones behind "N earlier".
    static func split(_ entries: [Entry]) -> (latest: [Entry], earlier: [Entry]) {
        (Array(entries.prefix(shown)), Array(entries.dropFirst(shown)))
    }
}
