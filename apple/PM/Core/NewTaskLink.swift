import Foundation

/// The link that opens the New task form with text already in its description: `seferpm://new-task?text=…`. The iPhone and iPad
/// Share extension builds it (it cannot reach the account, so it hands the text to the app), and the app reads it back.
/// With `project=<id>` the app makes the task there straight away instead (the extension's one tap on a project): the first line
/// of the text is the title and the rest the description. This file is compiled into both.
nonisolated enum NewTaskLink {
    static let host = "new-task"
    /// A longer share is cut here, so the link stays one the system will open.
    static let maxLength = 20_000

    /// A link carrying `text`, or nil when there is nothing to carry. With a project, the app makes the task in it without asking.
    static func url(text: String, addingTo project: Int? = nil) -> URL? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        var components = URLComponents()
        components.scheme = "seferpm"
        components.host = host
        components.percentEncodedQuery = "text=" + (String(trimmed.prefix(maxLength)).addingPercentEncoding(withAllowedCharacters: .unreservedCharacters) ?? "")
            + (project.map { "&project=\($0)" } ?? "")
        return components.url
    }

    static func isNewTask(_ url: URL) -> Bool {
        url.scheme == "seferpm" && url.host() == host
    }

    /// The text a New task link carries (empty for a bare `seferpm://new-task`), or nil for any other link.
    static func text(in url: URL) -> String? {
        guard isNewTask(url) else { return nil }
        let value = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "text" }?.value
        return value ?? ""
    }

    /// The project a New task link says to make the task in, when it does.
    static func project(in url: URL) -> Int? {
        guard isNewTask(url) else { return nil }
        return URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "project" }?.value.flatMap { Int($0) }
    }

    /// A task's title and description from shared text: the first line is the title (cut at a word when it is long, the whole line
    /// then also starting the description), and whatever follows is the description.
    static func split(_ text: String, titleLimit: Int = 200) -> (title: String, body: String?) {
        let lines = text.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false)
        guard let first = lines.first.map({ $0.trimmingCharacters(in: .whitespaces) }), !first.isEmpty else { return ("", nil) }
        let rest = lines.count > 1 ? lines[1].trimmingCharacters(in: .whitespacesAndNewlines) : ""
        guard first.count > titleLimit else { return (first, rest.isEmpty ? nil : rest) }
        let cut = String(first.prefix(titleLimit))
        let title = (cut.lastIndex(of: " ").map { String(cut[..<$0]) } ?? cut) + "…"
        return (title, text.trimmingCharacters(in: .whitespacesAndNewlines))
    }
}

private extension CharacterSet {
    /// Letters, digits and - . _ ~ : everything else is escaped, so & = + # and newlines in the text survive the trip.
    nonisolated static let unreservedCharacters = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
}
