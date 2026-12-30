import Foundation
import Observation

/// A link in a note to something in pm: a task, a client or a project (`https://pm.example.com/tasks/51`, `/clients/acme`,
/// `/projects/7` on the web app's address, or the app's own `seferpm://task/51`), or an issue at its source (GitHub, Linear, ClickUp,
/// Jira) that pm may hold. What is pm's opens here, not on the web page; an issue at its source opens where the link goes.
nonisolated enum TaskLink {
    nonisolated enum Target: Hashable, Sendable {
        /// A pm task, by id.
        case task(Int)
        /// A pm client, by slug.
        case client(String)
        /// A pm project, by id.
        case project(Int)
        /// A pm note, by id. It is an inline link with its own words (never a chip, and nothing is read for it).
        case note(Int)
        /// An issue at its source, by the address it was linked at; the server says whether pm holds it.
        case source(String)

        /// The page of pm's web app this is, for the Copy URL action (nil for an issue at its source, which has its own address).
        var webPath: String? {
            switch self {
            case .task(let id): "/tasks/\(id)"
            case .client(let slug): "/clients/\(slug)"
            case .project(let id): "/projects/\(id)"
            case .note(let id): "/notes/\(id)"
            case .source: nil
            }
        }
    }

    nonisolated struct Found: Equatable, Sendable {
        var range: Range<String.Index>
        /// The words of a `[words](address)` link; nil for a bare address.
        var label: String?
        var address: String
        var target: Target
    }

    /// The pm page a link points at, or nil for any other link. A web address only counts on one of `webURLs` (the addresses the web
    /// app is known by), so a link to another site's `/tasks/51` is left alone.
    static func pmTarget(of address: String, webURLs: [String]) -> Target? {
        guard let url = URL(string: address.trimmingCharacters(in: .whitespaces)) else { return nil }
        let parts = url.pathComponents.filter { $0 != "/" }
        if url.scheme == AppLink.scheme {
            // A project's `project/client/slug` cannot be read for a chip, only `projects/7`. Singular and plural both open (`AppRouter.handle`).
            switch (url.host(), parts.first, parts.count) {
            case ("task", let id?, 1), ("tasks", let id?, 1): return Int(id).map(Target.task)
            case ("projects", let id?, 1): return Int(id).map(Target.project)
            case ("client", let slug?, 1), ("clients", let slug?, 1): return .client(slug)
            case ("note", let id?, 1), ("notes", let id?, 1): return Int(id).map(Target.note)
            default: return nil
            }
        }
        guard webURLs.contains(where: { URL(string: $0).map { url.scheme == $0.scheme && url.host() == $0.host() && url.port == $0.port } ?? false }),
              parts.count == 2 else { return nil }
        switch parts[0] {
        case "tasks": return Int(parts[1]).map(Target.task)
        case "projects": return Int(parts[1]).map(Target.project)
        case "clients": return parts[1] == "new" ? nil : .client(parts[1])
        case "notes": return Int(parts[1]).map(Target.note)
        default: return nil
        }
    }

    /// Whether a link looks like one to an issue at its source, so the server is worth asking whether pm holds it (the server makes the
    /// real decision: api/src/task-links.js).
    static func looksLikeSourceLink(_ address: String) -> Bool {
        guard let url = URL(string: address.trimmingCharacters(in: .whitespaces)), url.scheme == "https" || url.scheme == "http",
              let host = url.host()?.lowercased() else { return false }
        let parts = url.pathComponents.filter { $0 != "/" }
        let key = /^[A-Za-z][A-Za-z0-9]*-\d+$/
        switch host {
        case "github.com": return parts.count >= 4 && ["issues", "pull"].contains(parts[2]) && Int(parts[3]) != nil
        case "linear.app": return parts.count >= 3 && parts[1] == "issue"
        case "app.clickup.com": return parts.count >= 2 && parts[0] == "t"
        default: return parts.count == 2 && parts[0] == "browse" && parts[1].wholeMatch(of: key) != nil
        }
    }

    /// Every link to a task, client, project or issue in a line of text, as written in Markdown (`[words](address)`,
    /// `[address](<address>)`) or pasted bare.
    static func links(in text: String, webURLs: [String]) -> [Found] {
        // `[words](address)` and `[address](<address>)` (which is how a phone writes a pasted link down), `<address>`, or a bare address.
        let pattern = /\[([^\]]*)\]\(<?([^)>\s]*)>?\)|<((?:https?|seferpm):\/\/[^\s<>]+)>|(?:https?|seferpm):\/\/[^\s<>)\]`*]*[^\s<>)\]`*.,;:!?]/
        let code = codeSpans(in: text)
        return text.matches(of: pattern).compactMap { match in
            // An address written as code is an example, not a link.
            guard !code.contains(where: { $0.contains(match.range.lowerBound) }) else { return nil }
            let label = match.output.1.map(String.init)
            let address = match.output.2.map(String.init) ?? match.output.3.map(String.init) ?? String(match.output.0)
            if let target = pmTarget(of: address, webURLs: webURLs) { return Found(range: match.range, label: label, address: address, target: target) }
            // Only the address counts, not the words: another system may rewrite them (Linear turns them into the issue's name).
            guard looksLikeSourceLink(address) else { return nil }
            return Found(range: match.range, label: label, address: address, target: .source(address))
        }
    }

    /// The inline code spans: a run of backticks up to the next run of the same length. Looked for a line at a time, so a stray
    /// backtick does not hide the links further down.
    private static func codeSpans(in text: String) -> [Range<String.Index>] {
        var spans: [Range<String.Index>] = []
        for line in text.split(whereSeparator: \.isNewline) {
            var index = line.startIndex
            func run() -> Int {
                let start = index
                while index < line.endIndex, line[index] == "`" { line.formIndex(after: &index) }
                return line.distance(from: start, to: index)
            }
            while index < line.endIndex {
                if line[index] == "\\" {
                    index = line.index(index, offsetBy: 2, limitedBy: line.endIndex) ?? line.endIndex
                } else if line[index] == "`" {
                    let start = index
                    let length = run()
                    let after = index
                    var closed = false
                    while !closed, let next = line[index...].firstIndex(of: "`") {
                        index = next
                        closed = run() == length
                    }
                    if closed { spans.append(start..<index) } else { index = after }
                } else {
                    line.formIndex(after: &index)
                }
            }
        }
        return spans
    }

    /// What a line is made of, when it holds nothing but such links (the line is shown as chips); nil for any other line.
    static func onlyTasks(in text: String, webURLs: [String]) -> [Target]? {
        let found = links(in: text, webURLs: webURLs)
        // A link to a note stays inline in its line: it is words, not a chip.
        guard !found.isEmpty, !found.contains(where: { if case .note = $0.target { true } else { false } }) else { return nil }
        var rest = text
        for link in found.reversed() { rest.removeSubrange(link.range) }
        return rest.allSatisfy { $0.isWhitespace || $0 == "," } ? found.map(\.target) : nil
    }

    /// The text with each link to a pm task, client or project made to open it in the app, showing its title (once it is known) rather
    /// than the address or the link's words. Anything that could not be read is left alone.
    /// (An issue at its source keeps its link: it opens where it goes.)
    static func opening(in text: String, webURLs: [String], infos: [Target: TaskChipInfo], except missing: Set<Target> = [], titlingSources: Bool = false) -> String {
        var result = text
        for link in links(in: text, webURLs: webURLs).reversed() where !missing.contains(link.target) {
            let inApp: String
            switch link.target {
            case .task(let id): inApp = "task/\(id)"
            case .client(let slug): inApp = "client/\(slug)"
            // A project is opened by client and slug, which are known once it is read.
            case .project: guard let route = infos[link.target]?.route else { continue }; inApp = "project/\(route)"
            case .note(let id): inApp = "note/\(id)"
            case .source(let address):
                // In a chat it is a chip too, so a bare address is written as a link that carries the issue's title.
                guard titlingSources, let title = infos[link.target]?.title else { continue }
                result.replaceSubrange(link.range, with: "[\(escaped(title))](<\(address)>)")
                continue
            }
            // A note is not read for its title: it opens with the words it was linked with.
            let words = infos[link.target]?.title ?? link.label.flatMap { $0.isEmpty || $0 == link.address ? nil : $0 } ?? "Open"
            result.replaceSubrange(link.range, with: "[\(escaped(words))](\(AppLink.scheme)://\(inApp))")
        }
        return result
    }

    private static func escaped(_ words: String) -> String {
        words.replacingOccurrences(of: "[", with: "\\[").replacingOccurrences(of: "]", with: "\\]")
    }
}

/// What a chip shows of what it links to.
nonisolated struct TaskChipInfo: Equatable, Sendable {
    enum Kind: Sendable { case task, client, project, note }

    var kind: Kind = .task
    var id: Int
    var title: String
    /// A task's state (open, active, done, dropped).
    var state: String = "open"
    /// "github", "linear", "clickup" or "jira": shown on a chip for an issue at its source.
    var source: String?
    /// A client's color.
    var color: String?
    /// Where the app opens it: a client's slug, a project's client and slug (client/slug).
    var route: String?
    /// A project's client.
    var detail: String?
}

/// What the chips in a text need from the server: where the web app is (to know which links are pm's), and what they name.
@MainActor @Observable
final class TaskChipLoader {
    /// nil until the server has been asked.
    private(set) var webURLs: [String]?
    private(set) var tasks: [TaskLink.Target: TaskChipInfo] = [:]
    /// What could not be read (deleted, not the signed-in person's, or not held by pm): its link stays plain.
    private(set) var missing: Set<TaskLink.Target> = []
    private var asked: Set<TaskLink.Target> = []
    private var askedForWebURL = false
    private let session: AppSession
    /// Stands in for the server (tests).
    private let reader: ((TaskLink.Target) async -> TaskChipInfo?)?

    init(session: AppSession = Shared.session, reader: ((TaskLink.Target) async -> TaskChipInfo?)? = nil) {
        self.session = session
        self.reader = reader
    }

    func loadWebURL() async {
        guard !askedForWebURL else { return }
        askedForWebURL = true
        let found = await session.webURLs()
        webURLs = found
        // Nothing known yet (the server could not be reached as the note opened): ask again next time.
        if found.isEmpty { askedForWebURL = false }
    }

    func load(_ targets: [TaskLink.Target]) async {
        for target in targets where !asked.contains(target) {
            if case .note = target { continue }
            asked.insert(target)
            // A task of its own, which a new set of links does not cancel: a text still being written restarts `load`, and the new
            // one leaves what is already asked for to this one.
            let found = await Task { await read(target) }.value
            if let found { tasks[target] = found } else { missing.insert(target) }
        }
    }

    private func read(_ target: TaskLink.Target) async -> TaskChipInfo? {
        if let reader { return await reader(target) }
        switch target {
        case .task(let id):
            return (try? await session.get("/tasks/\(id)") as PMTask).map { TaskChipInfo(id: $0.id, title: $0.title, state: $0.shownState) }
        case .client(let slug):
            return (try? await session.get("/clients/\(slug)", query: ["brief": "true"]) as Client).map {
                TaskChipInfo(kind: .client, id: $0.id, title: $0.name, color: $0.color, route: $0.slug)
            }
        case .project(let id):
            return (try? await session.get("/projects/\(id)", query: ["brief": "true"]) as Project).map {
                TaskChipInfo(kind: .project, id: $0.id, title: $0.name, route: "\($0.clientSlug ?? "")/\($0.slug)", detail: $0.clientName)
            }
        case .note:
            return nil
        case .source(let address):
            return (try? await session.get("/tasks/lookup", query: ["url": address]) as PMTask.Lookup).map { TaskChipInfo(id: $0.id, title: $0.title, state: $0.outcome == "not_planned" && $0.state == "done" ? "dropped" : $0.state, source: $0.source) }
        }
    }
}

/// Where the web app is, and every address it is known by, from GET /session.
nonisolated struct SessionWebAddress: Decodable, Sendable {
    var webUrl: String?
    var webUrls: [String]?
}
