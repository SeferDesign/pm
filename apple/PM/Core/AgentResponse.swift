import Foundation

/// The AI's answer to a research or design that waits to be read (SDC-312), as `GET /tasks/:id` sends it until the task is changed.
nonisolated struct AgentResponse: Decodable, Hashable, Sendable {
    /// "research" or "design".
    var action: String
    /// It answers a comment of yours, which `asked` is (without the `@ai`).
    var reply: Bool?
    var asked: String?
    /// Everything it said, as Markdown.
    var text: String
    /// Its comment at the source (none for a task in pm).
    var url: String?
    var finishedAt: String?
    /// Whether a reply would be answered (not on a finished task or a pull request). A server that leaves it out only sends answers that take one.
    var canReply: Bool?

    var replyable: Bool { canReply != false }

    var headline: String {
        if reply == true { return "The AI replied" }
        return action == "design" ? "The AI finished its design work" : "The AI finished its research"
    }

    var whenText: String? {
        finishedAt.flatMap(ISO8601DateFormatter.moment).map { $0.formatted(.relative(presentation: .named, unitsStyle: .wide)) }
    }
}
