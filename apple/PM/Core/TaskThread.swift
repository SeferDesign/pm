import Foundation

/// An agent thread connected to a task, as pm last saw it in T3 Code: its link, and whether it is running, waiting on you, idle or done.
nonisolated struct TaskThread: Codable, Hashable, Identifiable, Sendable {
    let id: Int
    var threadId: String?
    var link: String?
    var title: String?
    var status: String?
    var prUrl: String?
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

    var displayTitle: String { (title ?? "").isEmpty ? "Agent thread" : title ?? "" }
}
