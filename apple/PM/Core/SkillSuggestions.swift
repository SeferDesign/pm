import Foundation

/// A skill on the Mac (`/name` in a message to an agent), as `pm agent` listed it.
nonisolated struct AgentSkill: Codable, Hashable, Identifiable, Sendable {
    var name: String
    var description: String?
    var id: String { name }
}

nonisolated struct AgentSkills: Decodable, Sendable {
    var skills: [AgentSkill]
    /// The names of the skills run lately, newest first (an older API has none).
    var recent: [String]?

    /// The recent skills that are still listed, newest first.
    var recentSkills: [AgentSkill] {
        (recent ?? []).compactMap { name in skills.first { $0.name == name } }
    }

    /// Notes that `name` was just run, so the menu shows it first before pm has been asked again.
    mutating func ran(_ name: String) {
        recent = Array(([name] + (recent ?? []).filter { $0 != name }).prefix(5))
    }
}

/// Suggesting skills while a message is typed: a `/` starts a name, as in Claude Code. The web app's `lib/skills.js` follows the same rules.
nonisolated enum SkillSuggestions {
    /// The `/name` being typed at the end of the text, without its slash: a slash at the start or after a space or line break, and
    /// what follows it. Nil when the end of the text is not in one (a path such as `src/app` or a URL is left alone).
    static func query(in text: String) -> String? {
        guard let found = text.firstMatch(of: /(?:^|\s)\/([\w.:-]*)$/) else { return nil }
        return String(found.output.1)
    }

    /// The skills that fit what was typed after the slash: names starting with it first, then names that hold it, then descriptions that do.
    static func matches(_ skills: [AgentSkill], query: String, limit: Int = 8) -> [AgentSkill] {
        let needle = query.lowercased()
        func rank(_ skill: AgentSkill) -> Int {
            let name = skill.name.lowercased()
            // A plugin's skill (`figma:figma-use`) also answers to the part after the colon.
            if name.hasPrefix(needle) || (name.split(separator: ":").last.map { $0.hasPrefix(needle) } ?? false) { return 0 }
            if name.contains(needle) { return 1 }
            // A word or two is enough to look in descriptions; one letter would match nearly all of them.
            return needle.count >= 3 && (skill.description ?? "").lowercased().contains(needle) ? 2 : 3
        }
        return skills.map { ($0, rank($0)) }.filter { $0.1 < 3 }
            .sorted { ($0.1, $0.0.name) < ($1.1, $1.0.name) }
            .prefix(limit).map(\.0)
    }

    /// The text with the `/query` at its end replaced by `/name ` (a skill chosen from the suggestions), or `/name ` added (chosen from the menu).
    static func applying(_ skill: AgentSkill, to text: String) -> String {
        var start = text.endIndex
        if query(in: text) != nil, let slash = text.lastIndex(of: "/") { start = slash }
        let before = text[..<start]
        let separator = start == text.endIndex && !before.isEmpty && !(before.last?.isWhitespace ?? true) ? " " : ""
        return "\(before)\(separator)/\(skill.name) "
    }
}
