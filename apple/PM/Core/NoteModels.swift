import Foundation

/// A note written in pm (GET /notes/pm). `pm agent` keeps it in step with `<notes folder>/pm notes/` on the Mac. Lists leave
/// out `content`; GET /notes/pm/:id has it. Every save names the `version` it started from.
nonisolated struct PMNote: Decodable, Hashable, Identifiable, Sendable {
    nonisolated struct Owner: Decodable, Hashable, Sendable {
        var id: Int
        var slug: String?
        var name: String
        var color: String?
    }

    let id: Int
    var path: String
    var title: String
    var content: String?
    var version: Int
    var client: Owner?
    var project: Owner?
    var updatedAt: String?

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

/// What POST /notes/pm takes: a title, and the project (or client) whose folder it goes in.
nonisolated struct NewNoteBody: Encodable, Sendable {
    var title: String
    var project: Int?
    var client: String?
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
