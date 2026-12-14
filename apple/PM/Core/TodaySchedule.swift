import Foundation

/// One line of the Today sidebar's schedule: a block of the day's plan, or an event already on your calendar (which pm does not make or change).
nonisolated enum ScheduleRow: Identifiable, Hashable, Sendable {
    case block(PlanBlock)
    case event(CalendarEvent)

    var id: String {
        switch self {
        case .block(let block): "block-\(block.id)"
        case .event(let event): "event-\(event.key)"
        }
    }
}

/// The day's plan blocks and calendar events as one list by time, for the Today sidebar. Events are listed because they are what the blocks are
/// planned around, and are drawn greyed there: they are not tasks.
nonisolated enum TodaySchedule {
    /// All-day events first, then everything by when it starts on `day` (an event that began on an earlier day counts from the start of the day).
    /// An event at the same time as a block comes first. Events that are not on `day` are left out.
    static func rows(blocks: [PlanBlock], events: [CalendarEvent], day: String) -> [ScheduleRow] {
        func minutes(_ event: CalendarEvent) -> Int {
            if event.allDay { return -1 }
            return Clock.day(event.startLocal) == day ? Clock.minutes(event.startLocal) : 0
        }
        let entries: [(row: ScheduleRow, minutes: Int, kind: Int)] =
            events.filter { $0.days.contains(day) }.map { (.event($0), minutes($0), 0) }
            + blocks.map { (.block($0), Clock.minutes($0.startLocal), 1) }
        return entries.enumerated()
            .sorted { ($0.element.minutes, $0.element.kind, $0.offset) < ($1.element.minutes, $1.element.kind, $1.offset) }
            .map(\.element.row)
    }

    /// The time shown beside an event: "All day", its start, or "Until 2 AM" when it began on an earlier day.
    static func label(_ event: CalendarEvent, day: String, locale: Locale = .autoupdatingCurrent) -> String {
        if event.allDay { return "All day" }
        if Clock.day(event.startLocal) == day { return Clock.label(event.startLocal, locale: locale) }
        return Clock.day(event.endLocal) == day ? "Until \(Clock.label(event.endLocal, locale: locale))" : "All day"
    }
}
