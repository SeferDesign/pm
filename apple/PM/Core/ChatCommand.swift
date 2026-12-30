import Foundation

/// One of your Claude Code commands or skills, which a chat runs when a message starts with its `/name`. pm reads the file itself and
/// sends its instructions with the message: the chat gets no settings, hooks, files or commands of this Mac from it.
nonisolated struct ChatCommand: Equatable, Identifiable, Sendable {
    var name: String
    var detail = ""
    var file: URL

    var id: String { name }

    /// Those in `~/.claude`, and in the plugins that are installed and switched on there. A project's own are left out: a chat has none.
    static func load(home: URL = Connection.homeDirectory) -> [ChatCommand] {
        let claude = home.appending(path: ".claude")
        var found = read(claude, prefix: "")
        let enabled = json(claude.appending(path: "settings.json"))?["enabledPlugins"] as? [String: Bool] ?? [:]
        let installed = json(claude.appending(path: "plugins/installed_plugins.json"))?["plugins"] as? [String: [[String: Any]]] ?? [:]
        for (plugin, installs) in installed where enabled[plugin] == true {
            guard let path = installs.first(where: { $0["scope"] as? String == "user" })?["installPath"] as? String else { continue }
            found += read(URL(fileURLWithPath: path), prefix: "\(plugin.prefix { $0 != "@" }):")
        }
        var seen = Set<String>()
        return found.filter { seen.insert($0.name).inserted }.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    /// The skills (`skills/<name>/SKILL.md`) and commands (`commands/**.md`, a folder becoming `folder:name`) under a folder. A skill
    /// comes first, as it wins over a command of the same name.
    private static func read(_ root: URL, prefix: String) -> [ChatCommand] {
        let files = FileManager.default
        var found: [ChatCommand] = []
        // By path, so a skills folder (or a skill) that is a link is followed.
        let skills = root.appending(path: "skills")
        for folder in (try? files.contentsOfDirectory(atPath: skills.resolvingSymlinksInPath().path)) ?? [] {
            let file = skills.appending(path: "\(folder)/SKILL.md")
            if let command = command(file, name: folder, prefix: prefix) { found.append(command) }
        }
        let commands = root.appending(path: "commands").resolvingSymlinksInPath()
        for path in files.enumerator(atPath: commands.path)?.compactMap({ $0 as? String }) ?? [] where path.hasSuffix(".md") {
            let name = path.dropLast(3).replacingOccurrences(of: "/", with: ":")
            if let command = command(commands.appending(path: path), name: name, prefix: prefix) { found.append(command) }
        }
        return found
    }

    private static func command(_ file: URL, name: String, prefix: String) -> ChatCommand? {
        guard let text = try? String(contentsOf: file, encoding: .utf8) else { return nil }
        let facts = parse(text).facts
        // One Claude Code keeps to itself is not offered here either.
        guard facts["user-invocable"] != "false" else { return nil }
        let own = facts["name"].flatMap { $0.isEmpty || $0.contains(where: \.isWhitespace) ? nil : $0 }
        return ChatCommand(name: prefix + (own ?? name), detail: facts["description"] ?? "", file: file)
    }

    private static func json(_ file: URL) -> [String: Any]? {
        (try? Data(contentsOf: file)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
    }

    /// A file's frontmatter (each value on one line, however it was wrapped) and the instructions under it.
    static func parse(_ text: String) -> (facts: [String: String], body: String) {
        let lines = text.replacingOccurrences(of: "\r\n", with: "\n").split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        guard lines.first == "---", let end = lines.dropFirst().firstIndex(of: "---") else { return ([:], text) }
        var facts: [String: String] = [:]
        var key: String?
        for line in lines[1..<end] {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if line.first?.isWhitespace == true {
                if let key { facts[key] = [facts[key] ?? "", trimmed].filter { !$0.isEmpty }.joined(separator: " ") }
            } else if let colon = line.firstIndex(of: ":") {
                let name = String(line[..<colon])
                var value = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
                if [">", "|", ">-", "|-"].contains(value) { value = "" }
                if value.count > 1, let quote = value.first, "\"'".contains(quote), value.last == quote { value = String(value.dropFirst().dropLast()) }
                facts[name] = value
                key = name
            }
        }
        return (facts, lines[(end + 1)...].joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines))
    }

    /// Fuzzy: the letters in order anywhere in the name, the closest first; then the ones whose description has the words.
    static func matches(_ query: String, in commands: [ChatCommand]) -> [ChatCommand] {
        let needle = query.lowercased()
        guard !needle.isEmpty else { return commands }
        func score(_ command: ChatCommand) -> Int? {
            let name = command.name.lowercased()
            if name.hasPrefix(needle) { return 0 }
            if name.split(whereSeparator: { "-_:".contains($0) }).contains(where: { $0.hasPrefix(needle) }) { return 1 }
            if name.contains(needle) { return 2 }
            var rest = name[...]
            var gaps = 0
            for letter in needle {
                guard let at = rest.firstIndex(of: letter) else { return needle.count > 2 && command.detail.lowercased().contains(needle) ? 10_000 : nil }
                gaps += rest.distance(from: rest.startIndex, to: at)
                rest = rest[rest.index(after: at)...]
            }
            return 3 + gaps
        }
        return commands.enumerated().compactMap { index, command in score(command).map { ($0, index, command) } }
            .sorted { ($0.0, $0.1) < ($1.0, $1.1) }.map(\.2)
    }

    /// What goes with a message that starts with one of these names: its instructions, with the words after the name put where it asks
    /// for them (`$ARGUMENTS`, `$1`…). Nil for any other message.
    static func instructions(for message: String, in commands: [ChatCommand]) -> String? {
        guard message.first == "/" else { return nil }
        let name = message.dropFirst().prefix { !$0.isWhitespace }
        guard let command = commands.first(where: { $0.name == name }), let text = try? String(contentsOf: command.file, encoding: .utf8) else { return nil }
        let arguments = message.dropFirst(name.count + 1).trimmingCharacters(in: .whitespacesAndNewlines)
        let words = arguments.split(whereSeparator: \.isWhitespace).map(String.init)
        // In one pass, so a `$1` among your own words stays as written.
        let body = parse(text).body.replacing(/\$(ARGUMENTS|[1-9])/) { match in
            guard let number = Int(match.output.1) else { return arguments }
            return words.indices.contains(number - 1) ? words[number - 1] : ""
        }
        return "<command name=\"\(command.name)\">\n\(body.prefix(40_000))\n</command>"
    }
}

/// The `/` list of a chat.
@MainActor
final class ChatCommandSource: AutocompleteSource {
    let triggers = [AutocompleteTrigger(character: "/", place: .textStart, spaces: false, limit: 80)]
    private let load: () -> [ChatCommand]
    private var commands: [ChatCommand]?

    init(_ load: @escaping () -> [ChatCommand]) { self.load = load }

    func items(for token: AutocompleteToken) -> [AutocompleteItem] {
        // Read again each time a `/` is typed.
        if commands == nil || token.query.isEmpty { commands = load() }
        return ChatCommand.matches(token.query, in: commands ?? []).map {
            AutocompleteItem(id: $0.id, title: "/\($0.name)", subtitle: $0.detail, icon: "terminal", insert: "/\($0.name) ", leavesReturn: $0.name == token.query)
        }
    }
}
