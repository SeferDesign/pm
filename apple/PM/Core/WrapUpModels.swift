import Foundation

// The Wrap up workflow (the web app's /workflows/wrap-up): after a task's pull request merges, finish the task, record what shipped,
// tell the client and see what that frees. These mirror what the API answers (contracts/wrap-ups.json, contracts/wrap-up.json).

/// "3 hours ago" for a moment the API wrote.
nonisolated private func agoText(_ moment: String?) -> String? {
    moment.flatMap(ISO8601DateFormatter.moment).map { $0.formatted(.relative(presentation: .named, unitsStyle: .wide)) }
}

/// The merged work waiting to be wrapped up, newest merge first (`GET /wrap-ups`).
nonisolated struct WrapUpQueue: Decodable, Sendable {
    var count: Int
    var items: [WrapUpItem]
}

/// A task whose pull request merged and that is not wrapped up yet, with when it merged (a Needs Me item of that section carries the same).
nonisolated struct WrapUpItem: Decodable, Hashable, Identifiable, Sendable {
    var task: PMTask
    var mergedAt: String?
    /// Whether pm can mark the task done at its source, so wrapping it up from the list may finish it. Absent from an older server: then it does not try.
    var canFinish: Bool?
    var id: Int { task.id }
    /// "Merged 2 hours ago".
    var mergedText: String { agoText(mergedAt).map { "Merged \($0)" } ?? "Merged" }
}

/// One task's wrap-up (`GET /tasks/:id/wrap-up`): what merged, what was saved before, what finishing it frees and whether the AI can draft it.
nonisolated struct WrapUpDetails: Decodable, Sendable {
    var task: PMTask
    var pulls: [WrapUpPull]
    var wrapUp: WrapUpRecord?
    /// The tasks that waited only on this one, and the ones that also wait on others (Linear says what blocks a task; nothing else does).
    var unblocked: [PMTask]
    var stillBlocked: [PMTask]
    var client: WrapUpClient?
    /// Whether pm can mark the task done at its source.
    var canFinish: Bool
    /// Whether the project already finishes a task when its pull request merges.
    var finishOnMerge: Bool
    /// Whether `pm agent` is running, which the AI's draft goes through.
    var agentOnline: Bool

    /// Wrapped up already (not merely skipped).
    var saved: WrapUpRecord? { wrapUp?.status == "done" ? wrapUp : nil }
}

nonisolated struct WrapUpClient: Decodable, Hashable, Sendable {
    var id: Int
    var slug: String
    var name: String
}

/// A merged pull request, read live from GitHub (`details` is nil for one pm cannot read, and `problem` says why).
nonisolated struct WrapUpPull: Decodable, Hashable, Identifiable, Sendable {
    var url: String
    var mergedAt: String?
    var details: Details?
    var problem: String?
    var id: String { url }

    nonisolated struct Details: Decodable, Hashable, Sendable {
        var repo: String
        var number: Int
        var title: String
        var body: String?
        var author: String?
        var additions: Int
        var deletions: Int
        var changedFiles: Int
        var labels: [String]?
    }

    /// "#14" from the address, for one pm cannot read.
    var label: String {
        details.map { "\($0.repo)#\($0.number)" } ?? url.split(separator: "/").last.map { "#\($0)" } ?? "Pull request"
    }
}

/// What was said when a task was wrapped up (or skipped).
nonisolated struct WrapUpRecord: Decodable, Hashable, Sendable {
    /// "done", or "skipped" for a task taken off the list with nothing said.
    var status: String
    var outcomeNote: String?
    var clientUpdate: String?
    var clientNoteId: Int?
    var prUrls: [String]?
    var createdAt: String?

    var whenText: String? { agoText(createdAt) }
}

/// The AI's draft, read back (`GET /tasks/:id/wrap-up/draft/:launch`): `status` is "queued", "running", "done", "failed" or "expired".
nonisolated struct WrapUpDraft: Decodable, Sendable {
    var id: Int
    var status: String
    var outcome: String?
    var clientUpdate: String?
    var message: String?
}

/// The id of a draft being made (`POST /tasks/:id/wrap-up/draft`).
nonisolated struct WrapUpDraftStart: Decodable, Sendable {
    var id: Int
}

/// What `POST /tasks/:id/wrap-up` takes. Each step is optional; `skip` takes the task off the list with nothing said.
nonisolated struct WrapUpBody: Encodable, Sendable {
    var markDone: Bool?
    var outcomeNote: String?
    var clientUpdate: String?
    var addToClientNotes: Bool?
    var today: String
    var skip: Bool?
}

/// What it answers: each step says for itself how it went, so one that failed does not hide the others.
nonisolated struct WrapUpResult: Decodable, Sendable {
    var task: PMTask?
    var wrapUp: WrapUpRecord?
    var steps: Steps
    var unblocked: [PMTask]
    var stillBlocked: [PMTask]

    nonisolated struct Steps: Decodable, Sendable {
        var done: Step?
        var clientNote: Step?
    }

    nonisolated struct Step: Decodable, Sendable {
        var ok: Bool
        var message: String?
        var error: String?
        var noteId: Int?
    }
}

extension Attention.Section {
    /// The Needs Me section "Merged, to wrap up" as the queue's items.
    var wrapUps: [WrapUpItem] { items.compactMap { item in item.task.map { WrapUpItem(task: $0, mergedAt: item.mergedAt, canFinish: item.canFinish) } } }
}

extension WrapUpResult {
    /// Whether a step that was asked for failed (the task could not be marked done, the client's note could not be added).
    var hasFailure: Bool { [steps.done, steps.clientNote].contains { $0?.ok == false } }
}

extension AppSession {
    /// Wraps a merged task up straight from a list: marks it done where pm can and records it with nothing said (`skip`: takes it off the list instead).
    /// The lists reload; a banner says how it went.
    func wrapUp(_ item: WrapUpItem, skip: Bool = false) async {
        let body = skip ? WrapUpBody(today: Day.today(), skip: true)
                        : WrapUpBody(markDone: (item.canFinish ?? false) && !item.task.isDone, today: Day.today())
        do {
            let answer: WrapUpResult = try await client().send("POST", "/tasks/\(item.id)/wrap-up", body: body)
            didChangeData()
            await loadOverview()
            if skip { show(.success, "Skipped “\(item.task.title)”") }
            else if answer.hasFailure { show(.failure, "Wrapped up “\(item.task.title)”, but it is not done: \(answer.steps.done?.error ?? "the source refused")") }
            else { show(.success, "Wrapped up “\(item.task.title)”") }
        } catch {
            show(.failure, error.localizedDescription)
        }
    }
}

extension AppSession {
    /// Wraps up or skips several merged tasks one after the other (SDC-278), then reloads once and says how it went in one banner.
    func wrapUp(_ items: [WrapUpItem], skip: Bool = false) async {
        var results: [BulkWrapUp.Result] = []
        for item in items {
            let body = skip ? WrapUpBody(today: Day.today(), skip: true)
                            : WrapUpBody(markDone: (item.canFinish ?? false) && !item.task.isDone, today: Day.today())
            do {
                let answer: WrapUpResult = try await client().send("POST", "/tasks/\(item.id)/wrap-up", body: body)
                results.append(.init(title: item.task.title, error: nil, notDone: !skip && answer.hasFailure ? (answer.steps.done?.error ?? "the source refused") : nil))
            } catch {
                results.append(.init(title: item.task.title, error: error.localizedDescription, notDone: nil))
            }
        }
        didChangeData()
        await loadOverview()
        let summary = BulkWrapUp.summary(results, skip: skip)
        show(summary.ok ? .success : .failure, summary.text)
    }
}

/// What a run of wrapping up or skipping several tasks says at its end (the web app's `bulkWrapSummary`).
nonisolated enum BulkWrapUp {
    struct Result: Sendable {
        var title: String
        /// The request failed.
        var error: String?
        /// The task was wrapped up but its source refused to mark it done.
        var notDone: String?
    }

    static func summary(_ results: [Result], skip: Bool) -> (ok: Bool, text: String) {
        let verb = skip ? "Skipped" : "Wrapped up"
        let failed = results.filter { $0.error != nil }
        let notDone = results.filter { $0.error == nil && $0.notDone != nil }
        let total = "\(results.count) \(results.count == 1 ? "task" : "tasks")"
        let done = results.count - failed.count
        var lines = failed.map { "\($0.title): \($0.error ?? "")" } + notDone.map { "\($0.title) is not done: \($0.notDone ?? "")" }
        let more = lines.count > 3 ? " and \(lines.count - 3) more" : ""
        lines = Array(lines.prefix(3))
        let detail = lines.isEmpty ? "" : ". " + lines.joined(separator: "; ") + more
        if !failed.isEmpty {
            return (false, (done > 0 ? "\(verb) \(done) of \(total)" : "Could not \(skip ? "skip" : "wrap up") \(total)") + detail)
        }
        if !notDone.isEmpty { return (false, "\(verb) \(total), but \(notDone.count) \(notDone.count == 1 ? "is" : "are") not done" + detail) }
        return (true, "\(verb) \(total)")
    }
}

extension Attention {
    /// The tasks whose pull request merged and that are not wrapped up, newest merge first, from what Needs Me already holds.
    var wrapUps: [WrapUpItem] { sections.first { $0.key == "wrap_up" }?.wrapUps ?? [] }
}
