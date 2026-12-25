import Foundation

/// A hand-off or pause that has not been applied, kept on this device per client, so leaving the page loses nothing.
nonisolated struct HandoffDraft: Codable, Equatable, Sendable {
    var kind = "away"
    var from: String
    var back: String?
    var handedTo = ""
    var picks: [PauseDecision] = []
    var noteTitle = ""
    var note = ""
    var saveNote = true
    var awaySubject = ""
    var away = ""
    var setStatus = true

    /// Nothing decided or written yet: not worth keeping.
    var isUntouched: Bool {
        kind == "away" && back == nil && handedTo.isEmpty && picks.allSatisfy { $0.action == "leave" } && noteTitle.isEmpty && note.isEmpty && awaySubject.isEmpty && away.isEmpty
    }

    private static func key(_ slug: String) -> String { "handoff.\(slug)" }

    static func load(_ slug: String, from defaults: UserDefaults = .standard) -> HandoffDraft? {
        defaults.data(forKey: key(slug)).flatMap { try? JSONDecoder().decode(HandoffDraft.self, from: $0) }
    }

    func store(_ slug: String, in defaults: UserDefaults = .standard) {
        guard !slug.isEmpty else { return }
        if isUntouched { Self.clear(slug, in: defaults) } else { defaults.set(try? JSONEncoder().encode(self), forKey: Self.key(slug)) }
    }

    static func clear(_ slug: String, in defaults: UserDefaults = .standard) { defaults.removeObject(forKey: key(slug)) }

    /// Every client's, for signing out.
    static func clearAll(in defaults: UserDefaults = .standard) {
        for name in defaults.dictionaryRepresentation().keys where name.hasPrefix(key("")) { defaults.removeObject(forKey: name) }
    }
}

/// A new message in the mail app, with no one in To yet unless given.
nonisolated enum Mail {
    static func url(to: String = "", subject: String = "", body: String) -> URL? {
        var parts = URLComponents()
        parts.scheme = "mailto"
        parts.path = to
        let items = [subject.isEmpty ? nil : URLQueryItem(name: "subject", value: subject), URLQueryItem(name: "body", value: body)].compactMap(\.self)
        // Mail apps read "+" as a plus, so spaces go as %20 (what URLComponents writes) and a plus is escaped.
        parts.queryItems = items
        parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        return parts.url
    }
}
