import Foundation
import SDCChat

/// Something in pm that can be put into a text: typing `@` or `#` lists these.
nonisolated struct ChatReference: Hashable, Identifiable, Sendable {
    var kind: ChatAttachment.Kind
    var number: Int
    var title: String
    var detail: String?
    /// A client's slug.
    var slug: String?

    var id: String { "\(kind.rawValue)-\(number)" }

    var link: String {
        switch kind {
        case .client: "\(AppLink.scheme)://client/\(slug ?? "")"
        case .project: "\(AppLink.scheme)://projects/\(number)"
        case .note: "\(AppLink.scheme)://note/\(number)"
        default: "\(AppLink.scheme)://task/\(number)"
        }
    }

    private var target: TaskLink.Target {
        switch kind {
        case .client: .client(slug ?? "")
        case .project: .project(number)
        case .note: .note(number)
        default: .task(number)
        }
    }

    /// Its page on the web app; the app's own link when the web app's address is not known.
    func address(web: String?) -> String {
        guard let web, let path = target.webPath else { return link }
        return (web.hasSuffix("/") ? String(web.dropLast()) : web) + path
    }

    /// `[Title](address)`, with the title's brackets escaped.
    func markdown(web: String?) -> String {
        let label = title.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "[", with: "\\[").replacingOccurrences(of: "]", with: "\\]")
        return "[\(label)](\(address(web: web)))"
    }

    static func matches(_ query: String, tasks: [PMTask], projects: [Project], clients: [Client], notes: [PMNote], limit: Int = 7) -> [ChatReference] {
        let needle = query.lowercased()
        func fits(_ words: [String?]) -> Bool { needle.isEmpty || words.compactMap { $0 }.joined(separator: " ").lowercased().contains(needle) }
        var seen = Set<String>()
        var found: [ChatReference] = []
        found += tasks.filter { fits([$0.title, $0.clientName, $0.projectName]) }.prefix(limit).map { ChatReference(kind: .task, number: $0.id, title: $0.title, detail: $0.projectName) }
        // Everything else needs a word to go on.
        if !needle.isEmpty || found.isEmpty {
            found += projects.filter { fits([$0.name, $0.clientName]) }.prefix(3).map { ChatReference(kind: .project, number: $0.id, title: $0.name, detail: $0.clientName) }
            found += clients.filter { fits([$0.name]) }.prefix(3).map { ChatReference(kind: .client, number: $0.id, title: $0.name, detail: "Client", slug: $0.slug) }
            found += notes.prefix(3).map { ChatReference(kind: .note, number: $0.id, title: $0.title, detail: "Note") }
        }
        // Tasks first, but leaving room for the other kinds.
        let others = found.filter { $0.kind != .task }
        let ordered = Array(found.filter { $0.kind == .task }.prefix(max(limit - others.count, 3))) + others
        return Array(ordered.filter { seen.insert($0.id).inserted }.prefix(limit))
    }

    /// Reads what pm holds about it, as the words sent with the message.
    @MainActor
    func attachment(from session: AppSession) async throws -> ChatAttachment {
        var lines = ["\(kind.rawValue.capitalized): \(title)", "Link: \(link)"]
        func fact(_ label: String, _ value: String?) { if let value, !value.isEmpty { lines.append("\(label): \(value)") } }
        func list(_ tasks: [PMTask]) {
            let open = tasks.filter { !$0.isDone }
            if !open.isEmpty { lines.append("Open tasks:") }
            lines += open.prefix(30).map { "- [\($0.title)](\(AppLink.scheme)://task/\($0.id))\($0.dueDate.map { " (due \($0))" } ?? "")" }
        }
        switch kind {
        case .project:
            let found: ProjectDetail = try await session.get("/projects/\(number)")
            fact("Client", found.project.clientName)
            fact("Target date", found.project.targetDate)
            fact("Description", found.project.description)
            list(found.tasks)
        case .client:
            let summary: ClientSummary = try await session.get("/clients/\(slug ?? "")/summary")
            let found: ClientDetail = try await session.get("/clients/\(slug ?? "")")
            lines.append(summary.markdown)
            list(found.tasks)
        case .note:
            let note: PMNote = try await session.get("/notes/pm/\(number)")
            lines.append(note.content ?? "")
        default:
            let found: TaskDetail = try await session.get("/tasks/\(number)")
            let task = found.task
            fact("Client", task.clientName)
            fact("Project", task.projectName)
            fact("Status", task.status ?? task.state)
            fact("Priority", task.priority)
            fact("Due", task.dueDate)
            fact("Source", task.url)
            fact("Description", task.body)
            list(found.subtasks)
            let comments: [TaskComment] = (try? await session.get("/tasks/\(number)/comments")) ?? []
            if !comments.isEmpty { lines.append("Latest comments:") }
            lines += comments.suffix(10).map { "- \($0.author ?? "Someone"): \($0.body)" }
        }
        return ChatAttachment(kind: kind, name: title, text: String(lines.joined(separator: "\n").prefix(40_000)), link: link)
    }
}
