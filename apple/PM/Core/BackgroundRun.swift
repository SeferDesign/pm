import Foundation

/// A run of the AI's research or design work on a task (`pm agent` runs it in the background on the Mac), as the task's Agents section lists it (SDC-286):
/// where it is, and what it has done so far, line by line (the tools it called, which pm agent sends as it goes).
nonisolated struct BackgroundRun: Codable, Hashable, Identifiable, Sendable {
    let id: Int
    /// "research" or "design".
    var action: String
    /// "queued", "running", "done", "failed" or "expired".
    var status: String
    var message: String?
    /// A reply to a comment, rather than a first look.
    var reply: Bool?
    var steps: [Step]?
    var createdAt: String?
    var startedAt: String?
    var finishedAt: String?

    struct Step: Codable, Hashable, Sendable {
        var at: String?
        var text: String
    }

    /// Still going (queued, or running): its section keeps looking for what it has done.
    var isOpen: Bool { status == "queued" || status == "running" }

    var kindText: String {
        let kind = action == "design" ? "Design" : "Research"
        return reply == true ? "\(kind): reply to a comment" : kind
    }

    var icon: String { action == "design" ? "palette" : "search" }

    var statusText: String {
        switch status {
        case "queued": "Waiting for the Mac helper"
        case "running": "Running"
        case "done": "Done"
        case "failed": "Failed"
        case "expired": "Not started"
        default: status
        }
    }

    /// What the run says it is doing now (its latest step), or why it ended.
    var nowText: String {
        switch status {
        case "queued": "Waiting for the Mac helper. Is it running on your Mac?"
        case "expired": "The Mac helper did not pick it up within ten minutes, so it was dropped."
        case "failed": message ?? steps?.last?.text ?? "It failed."
        case "done": message ?? "Done."
        default: steps?.last?.text ?? "Starting…"
        }
    }

    /// "45s", "3m 20s", "1h 5m": how long it has gone on, or took; nil before it started.
    func duration(now: Date = Date()) -> String? {
        guard let begun = (startedAt ?? (status == "queued" ? nil : createdAt)).flatMap(ISO8601DateFormatter.moment) else { return nil }
        let ended = finishedAt.flatMap(ISO8601DateFormatter.moment) ?? now
        let seconds = max(0, Int(ended.timeIntervalSince(begun).rounded()))
        if seconds < 60 { return "\(seconds)s" }
        let minutes = seconds / 60
        if minutes < 60 { return "\(minutes)m \(String(format: "%02d", seconds % 60))s" }
        return "\(minutes / 60)h \(minutes % 60)m"
    }
}
