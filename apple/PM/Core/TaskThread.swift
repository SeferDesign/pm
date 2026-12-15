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
    var checkedAt: String?
    /// Since when the thread has been as it is (T3's last update), and what pm found behind its status ("process", "watch" or "question").
    var statusSince: String?
    var reason: String?
    /// Connected to the task by hand (an existing thread), rather than started by pm: it can be disconnected again.
    var manual: Bool?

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

    var displayTitle: String { (title ?? "").isEmpty ? "Agent thread" : title ?? "" }
}
