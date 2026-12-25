import Foundation

/// What can happen to a task in the Waiting-on sweep, in the order the recap lists them.
nonisolated enum SweepOutcome: String, CaseIterable, Sendable {
    case nudged, snoozed, resolved, dropped, skipped
}

/// What was done in a sweep, for its one-line recap ("Swept 5 follow-ups: 2 nudged, 1 snoozed, 1 resolved, 1 skipped.").
/// The web app's `lib/sweep.js` says the same words.
nonisolated struct SweepTally: Equatable, Sendable {
    private var counts: [SweepOutcome: Int] = [:]

    init() {}
    /// Of what was done with each task: one that was gone back to counts once, with what was done last.
    init(_ outcomes: some Sequence<SweepOutcome>) { outcomes.forEach { add($0) } }

    mutating func add(_ outcome: SweepOutcome) { counts[outcome, default: 0] += 1 }

    func count(_ outcome: SweepOutcome) -> Int { counts[outcome] ?? 0 }

    var total: Int { counts.values.reduce(0, +) }

    var recap: String {
        guard total > 0 else { return "No follow-ups were due." }
        let parts = SweepOutcome.allCases.filter { count($0) > 0 }.map { "\(count($0)) \($0.rawValue)" }
        return "Swept \(total) \(total == 1 ? "follow-up" : "follow-ups"): \(parts.joined(separator: ", "))."
    }
}

/// The Waiting-on sweep (Sweep Follow-ups): every task waiting on someone whose follow-up day has come, one at a time.
nonisolated enum WaitingSweep {
    /// The waiting tasks whose follow-up day is `today` or earlier, the longest overdue first. A snooze waits on nobody, and a task with no
    /// follow-up day has none to come.
    static func due(_ tasks: [PMTask], today: String = Day.today()) -> [PMTask] {
        tasks.filter { $0.isWaiting && !$0.isSnoozed && ($0.followUpOn.map { $0 <= today } ?? false) }
            .sorted { ($0.followUpOn ?? "", $0.id) < ($1.followUpOn ?? "", $1.id) }
    }

    /// The next few still to come, soonest first: any of them can be nudged early.
    static func upcoming(_ tasks: [PMTask], today: String = Day.today(), limit: Int = 5) -> [PMTask] {
        Array(tasks.filter { $0.isWaiting && !$0.isSnoozed && ($0.followUpOn.map { $0 > today } ?? false) }
            .sorted { ($0.followUpOn ?? "", $0.id) < ($1.followUpOn ?? "", $1.id) }.prefix(limit))
    }

    /// "Waiting since today", "Waiting 1 day", "Waiting 12 days".
    static func waitingText(since: String?, now: Date = .now) -> String? {
        guard let since = since.flatMap(ISO8601DateFormatter.moment) else { return nil }
        let days = max(0, Calendar.current.dateComponents([.day], from: Calendar.current.startOfDay(for: since), to: Calendar.current.startOfDay(for: now)).day ?? 0)
        return days == 0 ? "Waiting since today" : "Waiting \(days) \(days == 1 ? "day" : "days")"
    }

    /// The earliest follow-up day still ahead among the waiting tasks.
    static func nextFollowUp(_ tasks: [PMTask], today: String = Day.today()) -> String? {
        tasks.filter { $0.isWaiting && !$0.isSnoozed }.compactMap(\.followUpOn).filter { $0 > today }.min()
    }

    /// A new follow-up day after a nudge: three days on, as Wait again does.
    static func defaultFollowUp(today: String = Day.today()) -> String { Day.adding(3, to: today) }

    /// The days from the task's follow-up day to `today`: positive once it has passed.
    static func daysOver(_ task: PMTask, today: String = Day.today()) -> Int {
        guard let followUp = task.followUpOn.flatMap(Day.date), let now = Day.date(today) else { return 0 }
        return Calendar(identifier: .gregorian).dateComponents([.day], from: followUp, to: now).day ?? 0
    }

    static func lateText(_ days: Int) -> String {
        days <= 0 ? "Follow-up is today" : days == 1 ? "Follow-up was yesterday" : "Follow-up was \(days) days ago"
    }

    /// The launcher's line: "3 follow-ups overdue" (or "due", when none is past today), from the waiting tasks the session already holds.
    /// Nil when nothing is due.
    static func summary(_ tasks: [PMTask], today: String = Day.today()) -> (title: String, subtitle: String, overdue: Bool)? {
        let found = due(tasks, today: today)
        guard let oldest = found.first, let oldestDay = oldest.followUpOn else { return nil }
        let overdue = found.contains { ($0.followUpOn ?? today) < today }
        let count = "\(found.count) \(found.count == 1 ? "follow-up" : "follow-ups")"
        return (title: "\(count) \(overdue ? "overdue" : "due")",
                subtitle: overdue ? "The oldest was due \(Day.short(oldestDay)). Sweep them one at a time" : "Sweep them one at a time",
                overdue: overdue)
    }
}

/// The AI's chaser for a waiting task, or the plain template when it could not write one (`POST /tasks/:id/nudge`, then `GET /tasks/nudges/:id`).
/// `status` is "done" once there is a `message`; until then the answer has an `id` to ask again with.
nonisolated struct Nudge: Decodable, Sendable {
    var id: Int?
    var status: String
    var message: String?
    var fallback: Bool?
    var note: String?
}
