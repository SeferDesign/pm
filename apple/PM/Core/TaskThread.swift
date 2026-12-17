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
    /// Connected to the task by hand (an existing thread), rather than started by pm: it can be disconnected again.
    var manual: Bool?
    /// The thread T3 spawned this one off (a fork, or one an agent started from it, SDC-209): pm follows it for the same task.
    var parentThreadId: String?

    /// One of a thread's pull requests: its address and state ("open", "merged" or "closed").
    struct Pull: Codable, Hashable, Sendable {
        var url: String
        var state: String?
    }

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

    var displayTitle: String { (title ?? "").isEmpty ? "Agent thread" : title ?? "" }
}
