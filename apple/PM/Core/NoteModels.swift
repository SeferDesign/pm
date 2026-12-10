import Foundation

/// A note (GET /notes/pm), tied to a task, a project, a client or nothing (`tie`); a task's note carries its project and
/// client too. `pm agent` keeps a copy in `~/.pm/notes/` on the Mac. Lists leave out `content`; GET /notes/pm/:id has it.
/// Every save names the `version` it started from.
nonisolated struct PMNote: Decodable, Hashable, Identifiable, Sendable {
    nonisolated struct Owner: Decodable, Hashable, Sendable {
        var id: Int
        var slug: String?
        var name: String
        var color: String?
    }

    /// The task a note is tied to.
    nonisolated struct TaskRef: Decodable, Hashable, Sendable {
        var id: Int
        var title: String
        var externalId: String?
        var source: String?
    }

    let id: Int
    var path: String
    var title: String
    var content: String?
    var version: Int
    var tie: String?
    var client: Owner?
    var project: Owner?
    var task: TaskRef?
    var updatedAt: String?

    /// What the note is tied to, in a word or two: "SDC-19 Kickoff", "Site rebuild", "Acme Co", "Standalone".
    var tieText: String {
        if let task { return [task.externalId, task.title].compactMap { $0 }.joined(separator: " ") }
        if let project { return client.map { "\($0.name) · \(project.name)" } ?? project.name }
        return client?.name ?? "Standalone"
    }

    /// The tie as a picker value: "none", "c:<slug>", "p:<id>" or "t:<id>".
    var tieValue: String {
        if let task { return "t:\(task.id)" }
        if let project { return "p:\(project.id)" }
        if let slug = client?.slug { return "c:\(slug)" }
        return "none"
    }

    /// "edited 5m ago".
    var editedText: String? {
        guard let updatedAt, let date = NoteTime.parse(updatedAt) else { return nil }
        return "edited \(NoteTime.relative.localizedString(for: date, relativeTo: .now))"
    }
}

nonisolated enum NoteTime {
    static func parse(_ text: String) -> Date? {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fractional.date(from: text) ?? ISO8601DateFormatter().date(from: text)
    }

    static var relative: RelativeDateTimeFormatter {
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .abbreviated
        return formatter
    }
}

/// What POST /notes/pm takes: a title, and the task, project or client it is tied to (none of them: standalone).
nonisolated struct NewNoteBody: Encodable, Sendable {
    var title: String
    var task: Int?
    var project: Int?
    var client: String?
}

/// PUT /notes/pm/:id that reties a note (and moves its file). All three are sent, nulls included, so "none" unties it.
nonisolated struct NoteTieBody: Encodable, Sendable {
    var task: Int?
    var project: Int?
    var client: String?

    /// From a picker value: "none", "c:<slug>", "p:<id>" or "t:<id>".
    init(value: String) {
        let rest = String(value.dropFirst(2))
        if value.hasPrefix("t:") { task = Int(rest) }
        if value.hasPrefix("p:") { project = Int(rest) }
        if value.hasPrefix("c:") { client = rest }
    }

    private enum Keys: String, CodingKey { case task, project, client }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: Keys.self)
        try container.encode(task, forKey: .task)
        try container.encode(project, forKey: .project)
        try container.encode(client, forKey: .client)
    }
}

/// What PUT /notes/pm/:id takes. An older `baseVersion` is refused with 409.
nonisolated struct NoteSaveBody: Encodable, Sendable {
    var content: String
    var baseVersion: Int
}

nonisolated struct NoteSelectionBody: Encodable, Sendable {
    var selection: String
}

/// The AI question POST /notes/pm/:id/tasks queued for pm agent.
nonisolated struct NoteQuestion: Decodable, Sendable {
    var id: Int
}

/// GET /notes/pm/suggestions/:id: queued or running until pm agent answers; then done (with tasks), failed or expired.
nonisolated struct NoteSuggestion: Decodable, Sendable {
    nonisolated struct Suggested: Decodable, Hashable, Sendable {
        var title: String
        var body: String?
    }
    nonisolated struct Place: Decodable, Hashable, Sendable {
        var id: Int
        var name: String
    }

    var status: String
    var tasks: [Suggested]
    var project: Place?
    var message: String?

    var isFinished: Bool { ["done", "failed", "expired"].contains(status) }
}
