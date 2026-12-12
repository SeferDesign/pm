import Foundation
import Observation

/// A link in a note to one of pm's own tasks: `https://pm.example.com/tasks/51` (on the web app's address), or the app's own
/// `seferpm://task/51`. In the app these open the task here, not the web page.
nonisolated enum TaskLink {
    nonisolated struct Found: Equatable, Sendable {
        var range: Range<String.Index>
        /// The words of a `[words](address)` link; nil for a bare address.
        var label: String?
        var address: String
        var id: Int
    }

    /// The task a link points at, or nil for any other link. A web address only counts on one of `webURLs` (the addresses the web app
    /// is known by), so a link to another site's `/tasks/51` is left alone.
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

    /// Every link to a task in a line of text, as written in Markdown (`[words](address)`, `[address](<address>)`) or pasted bare.
    static func links(in text: String, webURLs: [String]) -> [Found] {
        let pattern = /\[([^\]]*)\]\(<?([^)>\s]*)>?\)|https?:\/\/[^\s<>)\]]+/
        return text.matches(of: pattern).compactMap { match in
            let label = match.output.1.map(String.init)
            let address = match.output.2.map(String.init) ?? String(match.output.0)
            guard let id = id(of: address, webURLs: webURLs) else { return nil }
            return Found(range: match.range, label: label, address: address, id: id)
        }
    }

    /// The tasks a line is made of, when it holds nothing but links to tasks (the line is shown as chips); nil for any other line.
    static func onlyTasks(in text: String, webURLs: [String]) -> [Int]? {
        let found = links(in: text, webURLs: webURLs)
        guard !found.isEmpty else { return nil }
        var rest = text
        for link in found.reversed() { rest.removeSubrange(link.range) }
        return rest.allSatisfy { $0.isWhitespace || $0 == "," } ? found.map(\.id) : nil
    }

    /// The text with each link to a task made to open the task in the app, a pasted address showing the task's title (once it is
    /// known) rather than the address. Words the writer chose for a link stay, and a task that could not be read is left alone.
    static func opening(in text: String, webURLs: [String], titles: [Int: String], except missing: Set<Int> = []) -> String {
        var result = text
        for link in links(in: text, webURLs: webURLs).reversed() where !missing.contains(link.id) {
            let words: String
            if let label = link.label, label != link.address, !label.isEmpty { words = label } else { words = titles[link.id] ?? "Task \(link.id)" }
            let safe = words.replacingOccurrences(of: "[", with: "\\[").replacingOccurrences(of: "]", with: "\\]")
            result.replaceSubrange(link.range, with: "[\(safe)](\(AppLink.scheme)://task/\(link.id))")
        }
        return result
    }
}

/// What the chips in a text need from the server: where the web app is (to know which links are pm's), and the tasks they name.
@MainActor @Observable
final class TaskChipLoader {
    /// nil until the server has been asked.
    private(set) var webURLs: [String]?
    private(set) var tasks: [Int: PMTask] = [:]
    /// Tasks that could not be read (deleted, or not the signed-in person's): their links stay plain.
    private(set) var missing: Set<Int> = []
    private var asked: Set<Int> = []
    private var askedForWebURL = false

    func loadWebURL() async {
        guard !askedForWebURL else { return }
        askedForWebURL = true
        webURLs = await Shared.session.webURLs()
    }

    func load(_ ids: [Int]) async {
        for id in ids where !asked.contains(id) {
            asked.insert(id)
            if let task: PMTask = try? await Shared.session.get("/tasks/\(id)") { tasks[id] = task } else { missing.insert(id) }
        }
    }
}

/// Where the web app is, and every address it is known by, from GET /session.
nonisolated struct SessionWebAddress: Decodable, Sendable {
    var webUrl: String?
    var webUrls: [String]?
}
