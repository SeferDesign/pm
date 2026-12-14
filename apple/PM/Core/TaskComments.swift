import Foundation

/// One comment on a task, read live from its source: what GET /tasks/:id/comments says (and POST answers with the one made).
/// The text is Markdown. Not kept by pm, so it has no revision of its own: a list is simply read again.
nonisolated struct TaskComment: Decodable, Hashable, Identifiable, Sendable {
    let id: String
    var author: String?
    var avatarUrl: String?
    var body: String
    var createdAt: String?
    var updatedAt: String?
    var url: String?
    /// Only on the answer to a new comment: "Commented on ENG-5".
    var message: String?

    var createdDate: Date? { createdAt.flatMap(ISO8601DateFormatter.moment) }
    var authorName: String { author ?? "Someone" }
    var link: URL? { url.flatMap(URL.init(string:)) }
}

/// The body of POST /tasks/:id/comments.
nonisolated struct NewTaskComment: Encodable, Sendable {
    var body: String
}
