import Foundation

/// What needs you now, by reason, as `GET /attention` answers it: agents waiting on you, pull requests to fix, pull requests you were asked to
/// review, mentions, answers to what you are waiting on, tasks assigned to you, follow-ups that have come due, overdue tasks and tasks in
/// review. Each shows once, in the first section it fits. A section or item kind this app does not know is skipped, not an error.
nonisolated struct Attention: Decodable, Sendable {
    var count: Int
    var sections: [Section]
    /// Why some email is not shown (an account to connect again, Gmail refusing), when email is included.
    var emailNotice: String? = nil
    /// The email you snoozed in pm (SDC-255): left out of the sections until the day it comes back.
    var emailSnoozed: [Email]? = nil
    /// How many of the items are each project's, by its id ("12": 2), for the sidebar's pinned projects.
    var projects: [String: Int]? = nil
    /// The tasks an agent is at work on now. Not part of the count: nothing is asked of you.
    var working: [Working]? = nil

    nonisolated struct Working: Decodable, Sendable, Identifiable {
        var task: PMTask
        /// The latest thing a research or design run said; nil for a coding agent.
        var line: String?
        /// When it started on this (ISO 8601).
        var since: String?
        var id: Int { task.id }

        /// Its line, else how long it has been at it ("for 12m").
        func detail(now: Date = Date()) -> String? {
            if let line, !line.isEmpty { return line }
            return AgentTime.short(since, now: now).map { "for \($0)" }
        }
    }

    nonisolated struct Section: Decodable, Identifiable, Sendable {
        var key: String
        var title: String
        var items: [Item]
        var id: String { key }
        var tasks: [PMTask] { items.compactMap(\.task) }
        var requests: [ReviewRequest] { items.compactMap(\.request) }
        var mentions: [Mention] { items.compactMap(\.mention) }
        var emails: [Email] { items.compactMap(\.email) }
    }

    /// A task, or (in the review section) a pull request someone asked you to review, or (in the mentions section) a mention: not tasks of pm's.
    nonisolated struct Item: Decodable, Sendable {
        var kind: String
        var key: String
        var task: PMTask?
        var request: ReviewRequest?
        var mention: Mention?
        var email: Email?
        /// In the wrap-up section: when its pull request merged (ISO 8601).
        var mergedAt: String?
        /// In the wrap-up section: whether pm can mark the task done at its source.
        var canFinish: Bool?
        /// What an agent's open thread on the task is asking.
        var question: Question?
        /// What an agent said last, and what follows from it.
        var result: Result?
        /// In the overnight section: the run to read.
        var overnight: OvernightRun?
    }

    nonisolated struct Question: Decodable, Sendable {
        var threadId: String
        var link: String?
        var title: String?
        var body: String?
        var options: [TaskThread.Question.Option]?

        /// As the thread the question card (`DecisionRequestView`) draws. The number only keys the answer being sent.
        func thread(taskID: Int) -> TaskThread {
            TaskThread(id: -taskID, threadId: threadId, link: link, title: title, status: "needs_you",
                       question: .init(title: title, body: body, options: options))
        }
    }

    nonisolated struct Result: Decodable, Sendable {
        var text: String?
        /// "open_pr" or "mark_done".
        var action: String?
        var url: String?
    }

    static let empty = Attention(count: 0, sections: [])

    /// How many of what needs you are a project's.
    func count(project id: Int) -> Int { projects?[String(id)] ?? 0 }

    /// "AI is working on 2 tasks", and the projects they are in, once each. Nil with nothing at work.
    var workingSummary: (title: String, projects: String)? {
        guard let working, !working.isEmpty else { return nil }
        var seen = Set<String>()
        let names = working.compactMap(\.task.projectName).filter { seen.insert($0).inserted }
        return ("AI is working on \(working.count) \(working.count == 1 ? "task" : "tasks")", names.joined(separator: ", "))
    }

    /// Every task that needs you, once each, in the order of the sections.
    var tasks: [PMTask] { sections.flatMap(\.tasks) }
    func tasks(in key: String) -> [PMTask] { sections.first { $0.key == key }?.tasks ?? [] }
}

/// What Needs Me's filters (SDC-281) narrow the page to, the same as the web page's: why it is there (a section's key), a client (its slug), a
/// project (its id, 0 for any) and a source. An empty one filters nothing.
nonisolated struct AttentionFilter: Equatable, Sendable {
    var reason = ""
    var client = ""
    var project = 0
    var source = ""

    var isActive: Bool { !reason.isEmpty || !client.isEmpty || project != 0 || !source.isEmpty }

    /// Where an item comes from: a task's source, a review request's (GitHub), a mention's. Email has none.
    private static func source(of item: Attention.Item) -> String? {
        item.task?.source ?? (item.request != nil ? "github" : item.mention?.source)
    }

    /// Whether an item passes. A review request, mention or email belongs to no client or project, so those two filters leave it out.
    private func matches(_ item: Attention.Item) -> Bool {
        if !client.isEmpty, item.task?.clientSlug != client { return false }
        if project != 0, item.task?.projectId != project { return false }
        if !source.isEmpty, Self.source(of: item) != source { return false }
        return true
    }

    /// The sections with only the items that pass; a section left with none is dropped.
    func apply(to sections: [Attention.Section]) -> [Attention.Section] {
        guard isActive else { return sections }
        return sections.filter { reason.isEmpty || $0.key == reason }.compactMap { section in
            var kept = section
            kept.items = section.items.filter(matches)
            return kept.items.isEmpty ? nil : kept
        }
    }

    /// One choice of a filter, with how many items it holds.
    nonisolated struct Choice<Value: Hashable & Sendable>: Hashable, Sendable {
        var value: Value
        var label: String
        var color: String?
        var count: Int
    }

    /// What the filters can offer, from what is on the page now (a client with nothing waiting is not a choice).
    nonisolated struct Choices: Sendable {
        var reasons: [Choice<String>] = []
        var clients: [Choice<String>] = []
        var projects: [Choice<Int>] = []
        var sources: [Choice<String>] = []
    }

    static func choices(in sections: [Attention.Section]) -> Choices {
        var found = Choices()
        func add<V: Hashable & Sendable>(_ list: inout [Choice<V>], _ value: V, _ label: String, _ color: String?) {
            if let at = list.firstIndex(where: { $0.value == value }) { list[at].count += 1 } else { list.append(Choice(value: value, label: label, color: color, count: 1)) }
        }
        for section in sections {
            found.reasons.append(Choice(value: section.key, label: section.title, color: nil, count: section.items.count))
            for item in section.items {
                if let task = item.task {
                    if let slug = task.clientSlug { add(&found.clients, slug, task.clientName ?? slug, task.clientColor) }
                    if let id = task.projectId { add(&found.projects, id, task.projectName ?? "Project \(id)", task.clientColor) }
                }
                if let source = source(of: item) { add(&found.sources, source, TaskSource.name(source), nil) }
            }
        }
        let byLabel: (String, String) -> Bool = { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
        found.clients.sort { byLabel($0.label, $1.label) }
        found.projects.sort { byLabel($0.label, $1.label) }
        found.sources.sort { byLabel($0.label, $1.label) }
        return found
    }
}

/// A pull request GitHub says you were asked to review.
nonisolated struct ReviewRequest: Decodable, Hashable, Identifiable, Sendable {
    var repo: String
    var number: Int
    var title: String
    var url: String
    var author: String?
    var draft: Bool?
    var id: String { "\(repo)#\(number)" }
}

/// Someone @-mentioned you at GitHub, Linear or ClickUp (on what pm follows). Not a task of pm's: a tap opens it at its source.
nonisolated struct Mention: Decodable, Hashable, Identifiable, Sendable {
    var key: String
    /// "github", "linear" or "clickup".
    var source: String
    /// The issue's or task's own id ("acme/site#7", "ENG-12").
    var ref: String?
    var title: String
    var url: String
    var by: String?
    var excerpt: String?
    var at: String?
    var id: String { key }

    /// "by Dana · Can you look at this?": who and what they said.
    var summary: String {
        [by.map { "by \($0)" }, excerpt.flatMap { $0.isEmpty ? nil : $0 }].compactMap { $0 }.joined(separator: ", ")
    }
    /// "2 hours ago".
    var whenText: String? {
        at.flatMap(ISO8601DateFormatter.moment).map { $0.formatted(.relative(presentation: .named, unitsStyle: .wide)) }
    }
}

extension AppSession {
    /// "Got it": a mention leaves the list (a newer one on the same thread comes back as a new mention).
    @discardableResult func dismissMention(_ mention: Mention) async -> Bool {
        do {
            let _: APIClient.Empty = try await client().send("POST", "/attention/mentions/dismiss", body: ["key": mention.key])
            didChangeData()
            await loadOverview()
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }
}
