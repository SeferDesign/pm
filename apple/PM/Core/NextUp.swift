import Foundation

/// What Today says comes next: a meeting that is on or starts within the hour, else the next task to start, else the next meeting.
enum NextUp {
    case meeting(CalendarEvent)
    case task(PMTask)

    /// How soon a meeting has to start to come before a task.
    static let soon = 60

    static func pick(events: [CalendarEvent], tasks: [PMTask], today: String, now: Int) -> NextUp? {
        let left = events.filter { event in
            guard !event.allDay, event.free != true, event.days.contains(today) else { return false }
            return Clock.day(event.endLocal) > today || Clock.minutes(event.endLocal) > now
        }.sorted { $0.startLocal < $1.startLocal }
        let meeting = left.first
        if let meeting, Clock.day(meeting.startLocal) < today || Clock.minutes(meeting.startLocal) <= now + soon { return .meeting(meeting) }
        if let task = NextTask.pick(tasks, today: today) { return .task(task) }
        return meeting.map { .meeting($0) }
    }
}

/// "5h of 6h": what is planned on a day against what it holds, as the server counts it. Nil for a day that is not worked.
nonisolated struct DayCapacity: Decodable, Hashable, Sendable {
    var day: String
    var working: Bool
    var capacityMinutes: Int
    var plannedMinutes: Int

    var text: String? {
        guard working && capacityMinutes > 0 else { return nil }
        if plannedMinutes > capacityMinutes { return "\(Clock.duration(plannedMinutes - capacityMinutes)) over" }
        return "\(Clock.duration(plannedMinutes)) of \(Clock.duration(capacityMinutes))"
    }
}

nonisolated struct DayCapacityReport: Decodable, Sendable {
    var days: [DayCapacity]?
}

/// GET /calendar/days-off.
nonisolated struct DaysOff: Decodable, Sendable {
    var days: [String: String]

    /// `day`, or the first after it that is not a day off.
    static func next(from day: String, off: [String: String]) -> String {
        var day = day
        while off[day] != nil { day = Day.adding(1, to: day) }
        return day
    }
}

/// GET /plans/notes: the notes last given to the planner, newest first.
nonisolated struct PlanNotes: Decodable, Sendable {
    var notes: [String]
}
