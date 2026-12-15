import Foundation

/// What needs you now, by reason, as `GET /attention` answers it: agents waiting on you, pull requests to fix, pull requests you were asked to
/// review, tasks assigned to you, follow-ups that have come due, overdue tasks and tasks in review. Each shows once, in the first section it fits.
nonisolated struct Attention: Decodable, Sendable {
    var count: Int
    var sections: [Section]

    nonisolated struct Section: Decodable, Identifiable, Sendable {
        var key: String
        var title: String
        var items: [Item]
        var id: String { key }
        var tasks: [PMTask] { items.compactMap(\.task) }
        var requests: [ReviewRequest] { items.compactMap(\.request) }
    }

    /// A task, or (in the review section) a pull request someone asked you to review, which is not a task of pm's.
    nonisolated struct Item: Decodable, Sendable {
        var kind: String
        var key: String
        var task: PMTask?
        var request: ReviewRequest?
    }

    static let empty = Attention(count: 0, sections: [])

    /// Every task that needs you, once each, in the order of the sections.
    var tasks: [PMTask] { sections.flatMap(\.tasks) }
    func tasks(in key: String) -> [PMTask] { sections.first { $0.key == key }?.tasks ?? [] }
}

/// A pull request GitHub says you were asked to review.
nonisolated struct ReviewRequest: Decodable, Hashable, Identifiable, Sendable {
    var repo: String
    var number: Int
    var title: String
    var url: String
    var author: String?
    var draft: Bool?
    var id: String { "\(repo)#\(number)" }
}
