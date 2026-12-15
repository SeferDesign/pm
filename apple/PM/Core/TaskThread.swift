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

    /// "Running", "Waiting on you", "Idle", "Done": what the thread is doing, in a word.
    var statusText: String {
        switch status {
        case "working": "Running"
        case "needs_you": "Waiting on you"
        case "idle": "Idle"
        case "settled": "Done"
        default: status ?? "Unknown"
        }
    }

    /// "Pull request #150 · merged": the thread's pull request, as far as pm knows its number and state.
    var prText: String? {
        guard let url = prUrl else { return nil }
        let number = url.range(of: #"/pull/(\d+)"#, options: .regularExpression).map { String(url[$0].dropFirst("/pull/".count)) }
        let state = ["open", "merged", "closed"].contains(prState ?? "") ? prState : nil
        return ["Pull request" + (number.map { " #\($0)" } ?? ""), state].compactMap { $0 }.joined(separator: " · ")
    }

    /// "#150 · merged": `prText` without the words, for a row with little room.
    var prBrief: String? {
        guard let text = prText else { return nil }
        return text.replacingOccurrences(of: "Pull request ", with: "")
    }

    var displayTitle: String { (title ?? "").isEmpty ? "Agent thread" : title ?? "" }
}
