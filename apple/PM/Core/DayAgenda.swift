import Foundation

// How Today lists a day: its tasks and its calendar events in one list, with what needs attention marked. The same rules as the
// web app's `web/lib/agenda.js`.

/// What makes a task stand out on Today.
nonisolated enum TaskUrgency: Hashable, Sendable {
    /// Still open on a day that has passed.
    case overdue
    /// In your focus, or marked Urgent or High at its source.
    case important
}

nonisolated extension PMTask {
    /// Pinned to your focus, or Urgent or High priority at its source.
    var isImportant: Bool { focus || ["urgent", "high"].contains((priority ?? "").lowercased()) }

    /// Why an important task is: "Focus", "Urgent" or "High priority" (focus first, as it is yours). Nil when it is not.
    var importanceLabel: String? {
        if focus { return "Focus" }
        switch (priority ?? "").lowercased() {
        case "urgent": return "Urgent"
        case "high": return "High priority"
        default: return nil
        }
    }

    /// Overdue when it is open, not waiting and its day (due or planned) has passed; else important when it is; else nil.
    func urgency(today: String = Day.today()) -> TaskUrgency? {
        if isDone { return nil }
        let late = Day.lateBefore(today: today)
        if !isWaiting, (dueDate.map { $0 < late } ?? false) || (scheduledDay.map { $0 < late } ?? false) { return .overdue }
        return isImportant ? .important : nil
    }
}

/// One line of a day: a calendar event, or a task with the time it is planned for (when the day's plan has one).
nonisolated enum AgendaEntry: Identifiable, Hashable, Sendable {
    case event(EventEntry)
    case task(PMTask, at: String?)

    var id: String {
        switch self {
        case .event(let entry): "event-\(entry.id)"
        case .task(let task, _): "task-\(task.id)"
        }
    }
}

nonisolated enum DayAgenda {
    /// Task ids to the time they are planned for ("2026-12-14T09:30"): the earliest block that holds them (a block may hold several).
    static func plannedTimes(_ plan: Plan?) -> [Int: String] {
        var times: [Int: String] = [:]
        for block in plan?.blocks ?? [] {
            for id in Set([block.taskId].compactMap { $0 } + (block.tasks ?? []).map(\.id)) {
                if let known = times[id], known <= block.startLocal { continue }
                times[id] = block.startLocal
            }
        }
        return times
    }

    /// All-day events first, then the tasks with no time (late and important first, the rest as given), then everything with a time
    /// by the clock: timed events and tasks with a block in the day's plan, which is where they are interspersed.
    static func entries(day: String, today: String = Day.today(), tasks: [PMTask], events: [CalendarEvent], times: [Int: String] = [:]) -> [AgendaEntry] {
        struct Row { var entry: AgendaEntry; var group: Int; var minutes: Int; var rank: Int; var isEvent: Bool; var order: Int }
        var rows: [Row] = []
        for (order, event) in events.enumerated() {
            let startsHere = Clock.day(event.startLocal) == day
            rows.append(Row(entry: .event(EventEntry(event: event, day: day)), group: event.allDay ? 0 : 2,
                            minutes: event.allDay || !startsHere ? 0 : Clock.minutes(event.startLocal), rank: 0, isEvent: true, order: order))
        }
        for (order, task) in tasks.enumerated() {
            let at = times[task.id].flatMap { Clock.day($0) == day ? $0 : nil }
            let rank: Int
            switch task.urgency(today: today) {
            case .overdue: rank = 0
            case .important: rank = 1
            case nil: rank = 2
            }
            rows.append(Row(entry: .task(task, at: at), group: at == nil ? 1 : 2, minutes: at.map(Clock.minutes) ?? 0, rank: rank, isEvent: false, order: order))
        }
        rows.sort { left, right in
            if left.group != right.group { return left.group < right.group }
            if left.group == 1, left.rank != right.rank { return left.rank < right.rank }
            if left.group == 2 {
                if left.minutes != right.minutes { return left.minutes < right.minutes }
                if left.isEvent != right.isEvent { return left.isEvent }
            }
            return left.order < right.order
        }
        return rows.map(\.entry)
    }
}
