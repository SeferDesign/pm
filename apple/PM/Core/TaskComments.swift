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
    /// The AI wrote it. It is posted with your account, so the source names you as the author: the apps set it apart.
    var byAi: Bool?
    /// Only on the answer to a new comment: "Commented on ENG-5".
    var message: String?
    /// Changed after it was written (only comments made in pm are).
    var edited: Bool?

    var createdDate: Date? { createdAt.flatMap(ISO8601DateFormatter.moment) }
    var authorName: String { author ?? "Someone" }
    var isAi: Bool { byAi == true }
    /// The text to show: the AI's comments lose the line that says what they are (and the mention before it), which their style already says.
    var shownBody: String { isAi ? CommentDraft.withoutLeadIn(body) : body }
    var link: URL? { url.flatMap(URL.init(string:)) }
}

/// The body of PATCH /tasks/:id/comments/:comment.
nonisolated struct ChangedTaskComment: Encodable, Sendable {
    var body: String
}

/// The body of POST /tasks/:id/comments.
nonisolated struct NewTaskComment: Encodable, Sendable {
    var body: String
}

/// The `comment` of a launch that starts an agent from one of the task's comments (SDC-219): the server puts it in the agent's prompt.
nonisolated struct LaunchComment: Encodable, Sendable {
    var body: String
    var author: String?
}

/// What a task made from a comment starts with (as the web app's `commentDraft`): the comment's text is the description and its first
/// line the title. The AI's comments carry a line before the answer and the hint on how to reply after it; neither belongs in a task.
nonisolated enum CommentDraft {
    private static let rule = "(?:---|\\*\\*\\*|___)"
    private static let maxTitle = 100

    /// The AI's comment as it is shown: without the line that says what it is (and the mention the source put before it).
    static func withoutLeadIn(_ body: String) -> String {
        body.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: leadIn, with: "", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static let leadIn = "^[\\s\\S]{0,300}?\\bThe AI (?:replied:|(?:finished researching this task\\. Here is what it found|finished the design work on this task\\. Here is what it made):)[ \\t]*\\n+[ \\t]*\(rule)[ \\t]*\\n+"

    /// What a comment says, without the AI's lead-in and reply hint (a comment of anyone else comes back trimmed, as it is).
    static func text(_ body: String) -> String {
        var text = body.trimmingCharacters(in: .whitespacesAndNewlines)
        text = text.replacingOccurrences(of: leadIn, with: "", options: .regularExpression)
        text = text.replacingOccurrences(of: "(?:\\n+[ \\t]*\(rule)[ \\t]*)?\\n+[ \\t]*_?Start a reply with[^\\n]*to ask the AI more\\.?_?\\s*$", with: "", options: .regularExpression)
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// A short title from the first line: no Markdown marks, cut at a word.
    static func title(of text: String) -> String {
        let line = text.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.first { !$0.isEmpty && !["---", "***", "___"].contains($0) } ?? ""
        var plain = line.replacingOccurrences(of: "^(?:#{1,6}\\s+|>\\s*|[-*+]\\s+(?:\\[[ x/]\\]\\s+)?|\\d+[.)]\\s+)+", with: "", options: .regularExpression)
        plain = plain.replacingOccurrences(of: "!?\\[([^\\]]*)\\]\\([^)]*\\)", with: "$1", options: .regularExpression)
        plain = plain.replacingOccurrences(of: "[*_`~]", with: "", options: .regularExpression)
        plain = plain.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        guard plain.count > maxTitle else { return plain }
        let cut = String(plain.prefix(maxTitle))
        let at = cut.lastIndex(of: " ").map { cut.distance(from: cut.startIndex, to: $0) } ?? 0
        return String(cut.prefix(max(at, maxTitle / 2))).trimmingCharacters(in: CharacterSet(charactersIn: " \t.,;:")) + "…"
    }

    static func make(from body: String) -> (title: String, details: String) {
        let text = text(body)
        return (title(of: text), text)
    }
}
