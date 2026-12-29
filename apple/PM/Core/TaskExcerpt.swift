import Foundation

/// The one line under Today's featured task: its latest comment ("Jamie: …"), else how its description begins. As the web's.
nonisolated enum TaskExcerpt {
    /// The first line of Markdown with words in it, without its marks, pictures, tags and code blocks.
    static func firstPlainLine(_ text: String?) -> String? {
        var fenced = false
        for line in (text ?? "").split(whereSeparator: \.isNewline) {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") { fenced.toggle(); continue }
            if fenced { continue }
            let plain = trimmed
                .replacingOccurrences(of: "<!--.*?-->", with: "", options: .regularExpression)
                .replacingOccurrences(of: #"!\[[^\]]*\]\([^)]*\)"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: #"\[([^\]]*)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
                .replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
                .replacingOccurrences(of: #"^(?:#{1,6}|>|[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: "[*_`]", with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespaces)
            if plain.contains(where: { $0.isLetter || $0.isNumber }) { return plain }
        }
        return nil
    }

    static func comment(_ comment: TaskComment) -> String? {
        firstPlainLine(comment.shownBody).map { "\(comment.isAi ? "AI" : comment.authorName): \($0)" }
    }

    /// The comments are read only when the task has some, the task itself only when they say nothing.
    @MainActor static func read(_ task: PMTask, session: AppSession) async -> String? {
        if (task.commentCount ?? 0) > 0 || task.lastCommentAt != nil,
           let comments: [TaskComment] = try? await session.get("/tasks/\(task.id)/comments"),
           let line = comments.last.flatMap(comment) {
            return line
        }
        let detail: TaskDetail? = try? await session.get("/tasks/\(task.id)")
        return firstPlainLine(detail?.task.body)
    }
}
