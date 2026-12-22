import Foundation

/// An agent thread connected to a task, as pm last saw it in T3 Code: its link, and whether it is running, waiting on you, idle or done.
nonisolated struct TaskThread: Codable, Hashable, Identifiable, Sendable {
    let id: Int
    var threadId: String?
    var link: String?
    var title: String?
    var status: String?
    var prUrl: String?
    var prState: String?
    /// Every pull request the thread opened, newest first (follow-ups made in it after the first was merged, SDC-237). `prUrl` is the one T3 links to it.
    var pulls: [Pull]?
    var checkedAt: String?
    /// When pm first saw one of its pull requests merged (ISO 8601).
    var mergedAt: String?
    /// Since when the thread has been as it is (T3's last update), and what pm found behind its status ("process", "watch" or "question").
    var statusSince: String?
    var reason: String?
    /// What the agent asked when its turn ended on a question or a decision, as a card to decide from (SDC-303).
    var question: Question?
    /// Connected to the task by hand (an existing thread), rather than started by pm: it can be disconnected again.
    var manual: Bool?
    /// Found by `pm agent` from its branch, which names the task (it was started outside pm), rather than started or connected by a person.
    var adopted: Bool?
    /// What the thread left in its own worktree: files not committed and commits on no remote branch, when it last stopped (nil or 0 when nothing).
    var workDirty: Int?
    var workUnpushed: Int?
    /// The thread T3 spawned this one off (a fork, or one an agent started from it, SDC-209): pm follows it for the same task.
    var parentThreadId: String?

    /// One of a thread's pull requests: its address and state ("open", "merged" or "closed").
    struct Pull: Codable, Hashable, Sendable {
        var url: String
        var state: String?
    }

    /// A question as a card: its title and text, the choices it offered and the screenshots it sent with it.
    struct Question: Codable, Hashable, Sendable {
        struct Option: Codable, Hashable, Sendable {
            var label: String
            var detail: String?
            var recommended: Bool?
        }
        struct Picture: Codable, Hashable, Sendable {
            var url: String
            var alt: String?
        }
        var title: String?
        var body: String?
        var options: [Option]?
        var images: [Picture]?
    }

    /// The question it is waiting on: a thread that is working or done asks nothing.
    var openQuestion: Question? { threadId == nil || status == "working" || status == "settled" ? nil : question }

    /// "Running", "Waiting on you", "Idle", "Done": what the thread is doing, in a word.
    var statusText: String {
        switch status {
        case "working": reason == "process" ? "Waiting on a process" : reason == "watch" ? "Watching its pull request" : "Running"
        case "needs_you": "Waiting on you"
        case "idle": reason == "question" ? "Asked you" : "Idle"
        case "settled": "Done"
        default: status ?? "Unknown"
        }
    }

    /// "for 2h": how long the thread has been idle or waiting, or nil when it is done, only just changed, or pm does not know.
    func statusDuration(now: Date = Date()) -> String? {
        guard status != "settled" else { return nil }
        return AgentTime.short(statusSince, now: now).map { "for \($0)" }
    }

    /// "Pull request #150 · merged": the thread's pull request, as far as pm knows its number and state.
    var prText: String? {
        guard let url = prUrl else { return nil }
        let number = url.range(of: #"/pull/(\d+)"#, options: .regularExpression).map { String(url[$0].dropFirst("/pull/".count)) }
        let state = ["open", "merged", "closed"].contains(prState ?? "") ? prState : nil
        return ["Pull request" + (number.map { " #\($0)" } ?? ""), state].compactMap { $0 }.joined(separator: " · ")
    }

    /// "Spawned from Fix the header": where a spawned thread came from, by the title of the thread it was spawned off when that is on the task too.
    func spawnedText(among threads: [TaskThread]) -> String? {
        guard let parent = parentThreadId else { return nil }
        let title = threads.first { $0.threadId == parent }?.title ?? ""
        return title.isEmpty ? "Spawned off another thread" : "Spawned from \(title)"
    }

    /// "3 uncommitted · 2 unpushed", the chip for work left only in the worktree; nil when there is none.
    var workLeft: WorkLeft? { WorkLeft(dirty: workDirty, unpushed: workUnpushed) }

    var displayTitle: String { (title ?? "").isEmpty ? "Agent thread" : title ?? "" }
}

/// What an agent left that is saved nowhere but its worktree on the Mac: files not committed and commits not on any remote branch.
nonisolated struct WorkLeft: Hashable, Sendable {
    let dirty: Int
    let unpushed: Int

    /// Nil when there is nothing left.
    init?(dirty: Int?, unpushed: Int?) {
        self.dirty = dirty ?? 0
        self.unpushed = unpushed ?? 0
        if self.dirty <= 0 && self.unpushed <= 0 { return nil }
    }

    /// "3 uncommitted · 2 unpushed": the chip.
    var short: String {
        [dirty > 0 ? "\(dirty) uncommitted" : nil, unpushed > 0 ? "\(unpushed) unpushed" : nil].compactMap { $0 }.joined(separator: " · ")
    }

    /// "3 files not committed, 2 commits not pushed": the tooltip.
    var text: String {
        [dirty > 0 ? "\(dirty) \(dirty == 1 ? "file" : "files") not committed" : nil,
         unpushed > 0 ? "\(unpushed) \(unpushed == 1 ? "commit" : "commits") not pushed" : nil].compactMap { $0 }.joined(separator: ", ")
    }
}
