import Foundation
import Observation

/// A link in a note to a task: one of pm's own (`https://pm.example.com/tasks/51` on the web app's address, or the app's own
/// `seferpm://task/51`), or an issue at its source (GitHub, Linear, ClickUp, Jira) that pm may hold. A pm task opens here, not on the
/// web page; an issue at its source opens where the link goes.
nonisolated enum TaskLink {
    nonisolated enum Target: Hashable, Sendable {
        /// A pm task, by id.
        case pm(Int)
        /// An issue at its source, by the address it was linked at; the server says whether pm holds it.
        case source(String)
    }

    nonisolated struct Found: Equatable, Sendable {
        var range: Range<String.Index>
        /// The words of a `[words](address)` link; nil for a bare address.
        var label: String?
        var address: String
        var target: Target
    }

    /// The pm task a link points at, or nil for any other link. A web address only counts on one of `webURLs` (the addresses the web
    /// app is known by), so a link to another site's `/tasks/51` is left alone.
    static func id(of address: String, webURLs: [String]) -> Int? {
        guard let url = URL(string: address.trimmingCharacters(in: .whitespaces)) else { return nil }
        let parts = url.pathComponents.filter { $0 != "/" }
        if url.scheme == AppLink.scheme {
            guard url.host() == "task", let id = parts.first, parts.count == 1 else { return nil }
            return Int(id)
        }
        guard webURLs.contains(where: { URL(string: $0).map { url.scheme == $0.scheme && url.host() == $0.host() && url.port == $0.port } ?? false }) else { return nil }
        guard parts.count == 2, parts[0] == "tasks" else { return nil }
        return Int(parts[1])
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

    /// Every link to a task in a line of text, as written in Markdown (`[words](address)`, `[address](<address>)`) or pasted bare.
    static func links(in text: String, webURLs: [String]) -> [Found] {
        let pattern = /\[([^\]]*)\]\(<?([^)>\s]*)>?\)|https?:\/\/[^\s<>)\]]+/
        return text.matches(of: pattern).compactMap { match in
            let label = match.output.1.map(String.init)
            let address = match.output.2.map(String.init) ?? String(match.output.0)
            if let id = id(of: address, webURLs: webURLs) { return Found(range: match.range, label: label, address: address, target: .pm(id)) }
            // Words the writer chose for a link to an issue at its source stay a plain link; only a pasted address becomes a chip.
            guard looksLikeSourceLink(address), label == nil || label == address else { return nil }
            return Found(range: match.range, label: label, address: address, target: .source(address))
        }
    }

    /// The tasks a line is made of, when it holds nothing but links to tasks (the line is shown as chips); nil for any other line.
    static func onlyTasks(in text: String, webURLs: [String]) -> [Target]? {
        let found = links(in: text, webURLs: webURLs)
        guard !found.isEmpty else { return nil }
        var rest = text
        for link in found.reversed() { rest.removeSubrange(link.range) }
        return rest.allSatisfy { $0.isWhitespace || $0 == "," } ? found.map(\.target) : nil
    }

    /// The text with each link to a pm task made to open the task in the app, a pasted address showing the task's title (once it is
    /// known) rather than the address. Words the writer chose for a link stay, and a task that could not be read is left alone.
    /// (An issue at its source keeps its link: it opens where it goes.)
    static func opening(in text: String, webURLs: [String], titles: [Int: String], except missing: Set<Int> = []) -> String {
        var result = text
        for link in links(in: text, webURLs: webURLs).reversed() {
            guard case .pm(let id) = link.target, !missing.contains(id) else { continue }
            let words: String
            if let label = link.label, label != link.address, !label.isEmpty { words = label } else { words = titles[id] ?? "Task \(id)" }
            let safe = words.replacingOccurrences(of: "[", with: "\\[").replacingOccurrences(of: "]", with: "\\]")
            result.replaceSubrange(link.range, with: "[\(safe)](\(AppLink.scheme)://task/\(id))")
        }
        return result
    }
}

/// What a chip shows of a task.
nonisolated struct TaskChipInfo: Equatable, Sendable {
    var id: Int
    var title: String
    var state: String
    /// "github", "linear", "clickup" or "jira": shown on a chip for an issue at its source.
    var source: String?
}

/// What the chips in a text need from the server: where the web app is (to know which links are pm's), and the tasks they name.
@MainActor @Observable
final class TaskChipLoader {
    /// nil until the server has been asked.
    private(set) var webURLs: [String]?
    private(set) var tasks: [TaskLink.Target: TaskChipInfo] = [:]
    /// Tasks that could not be read (deleted, not the signed-in person's, or not held by pm): their links stay plain.
    private(set) var missing: Set<TaskLink.Target> = []
    private var asked: Set<TaskLink.Target> = []
    private var askedForWebURL = false

    var missingTasks: Set<Int> { Set(missing.compactMap { if case .pm(let id) = $0 { id } else { nil } }) }
    var titles: [Int: String] { Dictionary(uniqueKeysWithValues: tasks.compactMap { if case .pm(let id) = $0.key { (id, $0.value.title) } else { nil } }) }

    func loadWebURL() async {
        guard !askedForWebURL else { return }
        askedForWebURL = true
        webURLs = await Shared.session.webURLs()
    }

    func load(_ targets: [TaskLink.Target]) async {
        for target in targets where !asked.contains(target) {
            asked.insert(target)
            let found: TaskChipInfo?
            switch target {
            case .pm(let id):
                found = (try? await Shared.session.get("/tasks/\(id)") as PMTask).map { TaskChipInfo(id: $0.id, title: $0.title, state: $0.state, source: nil) }
            case .source(let address):
                found = (try? await Shared.session.get("/tasks/lookup", query: ["url": address]) as PMTask.Lookup).map { TaskChipInfo(id: $0.id, title: $0.title, state: $0.state, source: $0.source) }
            }
            if let found { tasks[target] = found } else { missing.insert(target) }
        }
    }
}

/// Where the web app is, and every address it is known by, from GET /session.
nonisolated struct SessionWebAddress: Decodable, Sendable {
    var webUrl: String?
    var webUrls: [String]?
}
