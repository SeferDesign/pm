import Foundation

/// What needs you now, by reason, as `GET /attention` answers it: agents waiting on you, pull requests to fix, pull requests you were asked to
/// review, mentions, answers to what you are waiting on, tasks assigned to you, follow-ups that have come due, overdue tasks and tasks in
/// review. Each shows once, in the first section it fits. A section or item kind this app does not know is skipped, not an error.
nonisolated struct Attention: Decodable, Sendable {
    var count: Int
    var sections: [Section]
    /// Why some email is not shown (an account to connect again, Gmail refusing), when email is included.
    var emailNotice: String? = nil
    /// The email you snoozed in pm (SDC-255): left out of the sections until the day it comes back.
    var emailSnoozed: [Email]? = nil

    nonisolated struct Section: Decodable, Identifiable, Sendable {
        var key: String
        var title: String
        var items: [Item]
        var id: String { key }
        var tasks: [PMTask] { items.compactMap(\.task) }
        var requests: [ReviewRequest] { items.compactMap(\.request) }
        var mentions: [Mention] { items.compactMap(\.mention) }
        var emails: [Email] { items.compactMap(\.email) }
    }

    /// A task, or (in the review section) a pull request someone asked you to review, or (in the mentions section) a mention: not tasks of pm's.
    nonisolated struct Item: Decodable, Sendable {
        var kind: String
        var key: String
        var task: PMTask?
        var request: ReviewRequest?
        var mention: Mention?
        var email: Email?
        /// In the wrap-up section: when its pull request merged (ISO 8601).
        var mergedAt: String?
        /// In the wrap-up section: whether pm can mark the task done at its source.
        var canFinish: Bool?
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

/// Someone @-mentioned you at GitHub, Linear or ClickUp (on what pm follows). Not a task of pm's: a tap opens it at its source.
nonisolated struct Mention: Decodable, Hashable, Identifiable, Sendable {
    var key: String
    /// "github", "linear" or "clickup".
    var source: String
    /// The issue's or task's own id ("acme/site#7", "ENG-12").
    var ref: String?
    var title: String
    var url: String
    var by: String?
    var excerpt: String?
    var at: String?
    var id: String { key }

    /// "by Dana · Can you look at this?": who and what they said.
    var summary: String {
        [by.map { "by \($0)" }, excerpt.flatMap { $0.isEmpty ? nil : $0 }].compactMap { $0 }.joined(separator: " · ")
    }
    /// "2 hours ago".
    var whenText: String? {
        at.flatMap(ISO8601DateFormatter.moment).map { $0.formatted(.relative(presentation: .named, unitsStyle: .wide)) }
    }
}

extension AppSession {
    /// "Got it": a mention leaves the list (a newer one on the same thread comes back as a new mention).
    @discardableResult func dismissMention(_ mention: Mention) async -> Bool {
        do {
            let _: APIClient.Empty = try await client().send("POST", "/attention/mentions/dismiss", body: ["key": mention.key])
            didChangeData()
            await loadOverview()
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }
}
