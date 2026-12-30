import Foundation

// Plans, as GET /plans/:id returns them. Times come twice: as an instant (`start`) and as local text in the planning
// time zone (`startLocal`, "2026-12-09T09:30"). The app only ever shows and sends the local text, so it never deals with zones.

nonisolated struct PlanBlock: Codable, Hashable, Identifiable, Sendable {
    var id: String
    var taskId: Int?
    var title: String
    var startLocal: String
    var endLocal: String
    var minutes: Int
    var reason: String?
    var onCalendar: Bool
    /// Locked: a re-run or a revision keeps the block where it is and plans the rest around it.
    var pinned: Bool? = nil
    /// In a plan by project: the tasks the block is time for.
    var tasks: [TaskRef]? = nil
    /// Whose work it is, for the block's name and color (an older server leaves them out).
    var client: String? = nil
    var clientAbbreviation: String? = nil
    var clientColor: String? = nil
}

extension PlanBlock {
    /// What the blocks add up to, one line a title, in the order they first come.
    nonisolated static func totals(_ blocks: [PlanBlock]) -> [(title: String, minutes: Int)] {
        var lines: [(title: String, minutes: Int)] = []
        for block in blocks.sorted(by: { $0.startLocal < $1.startLocal }) {
            if let index = lines.firstIndex(where: { $0.title == block.title }) { lines[index].minutes += block.minutes } else { lines.append((block.title, block.minutes)) }
        }
        return lines
    }
}

/// How full one day of a plan is: the planned minutes against the working day less its meetings and lunch.
nonisolated struct PlanLoad: Equatable, Sendable {
    var planned: Int
    var available: Int
    var over: Bool { planned > available }
    var free: Int { max(available - planned, 0) }
    var share: Double { available > 0 ? min(Double(planned) / Double(available), 1) : planned > 0 ? 1 : 0 }

    static func of(_ day: PlanDay, blocks: [PlanBlock], workStart: String, workEnd: String) -> PlanLoad {
        let from = Clock.minutes(workStart), to = Clock.minutes(workEnd)
        var busy = day.events.filter { $0.busy && $0.free != true && $0.ignored != true && !$0.allDay }.map { (Clock.minutes($0.startLocal), Clock.minutes($0.endLocal)) }
        if let lunch = day.lunch { busy.append((Clock.minutes(lunch.startLocal), Clock.minutes(lunch.endLocal))) }
        // Meetings that overlap take their time once.
        var taken = 0, reached = from
        for (start, end) in busy.sorted(by: { $0.0 < $1.0 }) {
            let a = max(start, reached), b = min(end, to)
            if b > a { taken += b - a; reached = b }
        }
        let planned = blocks.filter { Clock.day($0.startLocal) == day.day }.reduce(0) { $0 + $1.minutes }
        return PlanLoad(planned: planned, available: max(to - from - taken, 0))
    }
}

nonisolated struct TaskRef: Codable, Hashable, Identifiable, Sendable {
    let id: Int
    var title: String
}

nonisolated struct PlanEvent: Codable, Hashable, Identifiable, Sendable {
    var id: String
    var title: String
    var startLocal: String
    var endLocal: String
    var key: String?
    var ignored: Bool?
    var busy: Bool
    /// Marked "Free" on the calendar: shown, but not booked time, so work can go over it.
    var free: Bool? = nil
    var allDay: Bool
    var calendar: String?
    var pm: Bool?
}

/// The calendar events a plan ignores, by key. The plan is thought through again with their time free.
nonisolated struct IgnoredBody: Encodable, Sendable {
    var ignored: [String]
}

/// A stretch of one day, as local text.
nonisolated struct PlanSpan: Codable, Hashable, Sendable {
    var startLocal: String
    var endLocal: String
}

/// One of the rules a plan follows, in words.
nonisolated struct PlanRule: Codable, Hashable, Identifiable, Sendable {
    var id: String
    var text: String
}

nonisolated struct PlanDay: Codable, Hashable, Identifiable, Sendable {
    var day: String
    var events: [PlanEvent]
    /// Time kept clear for lunch, when nothing on the calendar says lunch.
    var lunch: PlanSpan? = nil
    /// The free stretches of the day: where a block can be dragged to.
    var free: [PlanSpan]? = nil
    var id: String { day }
}

nonisolated struct PlanCandidate: Codable, Hashable, Identifiable, Sendable {
    let id: Int
    var title: String
    var client: String?
    var project: String?
    var why: [String]?
    var estimate: Int?
    var due: String?
    var tasks: [TaskRef]? = nil
    var clientColor: String? = nil
}

/// A project (or, for work with no project, a client) that has work to plan and no block in the plan yet, ranked or not: what "Add a project" offers.
nonisolated struct PlanProject: Codable, Hashable, Identifiable, Sendable {
    /// "p12" for project 12, "c3" for client 3's work that has no project.
    var key: String
    var projectId: Int?
    var clientId: Int?
    var title: String
    var clientColor: String?
    var open: Int
    var id: String { key }
}

nonisolated struct Deferred: Codable, Hashable, Sendable {
    var taskId: Int
    var title: String?
    var reason: String?
}

nonisolated struct PlanSettingsHours: Codable, Hashable, Sendable {
    var workStart: String
    var workEnd: String
}

nonisolated struct Plan: Codable, Hashable, Identifiable, Sendable {
    let id: Int
    var kind: String
    /// "project" (blocks are "Client - project") or "task".
    var by: String? = nil
    /// "auto" for a plan pm made on a schedule (Settings → Planning → Plan ahead); nil for one you asked for.
    var origin: String? = nil
    var startDate: String
    var endDate: String
    var status: String
    var source: String?
    var summary: String?
    var note: String?
    var revision: Int?
    var settings: PlanSettingsHours
    var rules: [PlanRule]? = nil
    var blocks: [PlanBlock]
    var deferred: [Deferred]
    var days: [PlanDay]
    var candidates: [PlanCandidate]
    /// In a plan by project: every project with work that has no block yet (an older server leaves it out).
    var projects: [PlanProject]? = nil
    var problems: [String]
    /// Set while the plan waits on the AI model of the device that asked for it (see `DevicePlanner`).
    var deviceRequest: DeviceRequest? = nil
    /// The AI is changing the plan as it is (rather than making one): its blocks stay on screen.
    var revising: Bool? = nil

    var isLocked: Bool { status == "locked" }
    var isDrafting: Bool { status == "drafting" }
}

/// What GET /plans lists for a day or week.
nonisolated struct PlanListing: Codable, Hashable, Identifiable, Sendable {
    let id: Int
    var kind: String
    var startDate: String
    var status: String
}

nonisolated struct PlanningSettings: Codable, Hashable, Sendable {
    var workStart: String
    var workEnd: String
    var workdays: [Int]
    var bufferMinutes: Int
    var planBy: String? = nil
    var useClaude: Bool
    var zone: String?
}

/// Planning ahead on a schedule (`GET`/`PATCH /planning/settings`, the `auto_*` fields): the next working day on the chosen weekdays at a time,
/// and next week on one weekday at a time. Weekdays are the API's: 0 is Sunday. Times are "HH:MM".
nonisolated struct PlanAheadSettings: Codable, Hashable, Sendable {
    var autoDay = false
    var autoDayDays = [0, 1, 2, 3, 4]
    var autoDayTime = "17:00"
    var autoWeek = false
    var autoWeekDay = 5
    var autoWeekTime = "15:00"

    init() {}

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        autoDay = try container.decodeIfPresent(Bool.self, forKey: .autoDay) ?? false
        autoDayDays = try container.decodeIfPresent([Int].self, forKey: .autoDayDays) ?? [0, 1, 2, 3, 4]
        autoDayTime = try container.decodeIfPresent(String.self, forKey: .autoDayTime) ?? "17:00"
        autoWeek = try container.decodeIfPresent(Bool.self, forKey: .autoWeek) ?? false
        autoWeekDay = try container.decodeIfPresent(Int.self, forKey: .autoWeekDay) ?? 5
        autoWeekTime = try container.decodeIfPresent(String.self, forKey: .autoWeekTime) ?? "15:00"
    }
}

/// The time the planner keeps clear for lunch on a day with no lunch of its own on the calendar: how long, and the window it goes in. Yours, at the server
/// (`/planning/settings`); 0 minutes turns it off.
nonisolated struct LunchSettings: Codable, Hashable, Sendable {
    var lunchMinutes = 30
    var lunchStart = "10:00"
    var lunchEnd = "14:00"

    init() {}

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        lunchMinutes = try container.decodeIfPresent(Int.self, forKey: .lunchMinutes) ?? 30
        lunchStart = try container.decodeIfPresent(String.self, forKey: .lunchStart) ?? "10:00"
        lunchEnd = try container.decodeIfPresent(String.self, forKey: .lunchEnd) ?? "14:00"
    }
}

/// How Today shows the day, with the planning settings (yours, at the server): whether the combined view fills in the stretches with nothing scheduled.
nonisolated struct TodayViewSettings: Codable, Hashable, Sendable {
    static let workweek = [1, 2, 3, 4, 5]

    var showFreeTime = true
    /// The working days (0 is Sunday), read for Today's card. `WorkHours` is what changes them, so they are never sent from here.
    var workdays = workweek

    init() {}

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        showFreeTime = try container.decodeIfPresent(Bool.self, forKey: .showFreeTime) ?? true
        workdays = try container.decodeIfPresent([Int].self, forKey: .workdays) ?? Self.workweek
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(showFreeTime, forKey: .showFreeTime)
    }

    private enum CodingKeys: String, CodingKey { case showFreeTime, workdays }
}

nonisolated struct BlockEdit: Codable, Hashable, Sendable {
    var id: String
    var taskId: Int?
    var startLocal: String
    var endLocal: String
    var reason: String?
    /// Sent as it is on screen; left out, the API keeps the lock the block has.
    var pinned: Bool? = nil
}

/// One of your Google calendars. `includeBusy` is "plan around this one"; a calendar with it off is never read.
nonisolated struct PlanCalendar: Codable, Hashable, Identifiable, Sendable {
    var id: Int
    var accountId: Int
    var accountLogin: String?
    var name: String
    var color: String?
    var accessRole: String?
    var includeBusy: Bool
    var isTarget: Bool?
    var googleId: String
    /// You switched this calendar's Google account off for calendars, so it is never read.
    var accountOff: Bool?
}

nonisolated struct TargetCalendar: Codable, Hashable, Sendable {
    var accountId: Int
    var calendarId: String
}

nonisolated struct TargetBody: Encodable, Sendable {
    var targetCalendar: TargetCalendar?
    // A missing target has to reach the API as null, which clears it.
    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(targetCalendar, forKey: .targetCalendar)
    }
    enum CodingKeys: String, CodingKey { case targetCalendar }
}

nonisolated struct CalendarList: Codable, Sendable {
    var calendars: [PlanCalendar]
    var target: TargetCalendar?
}

nonisolated struct CalendarUse: Encodable, Sendable {
    var includeBusy: Bool
}



/// The working week (`GET`/`PATCH /planning/settings`). Times are "HH:MM"; weekdays are the API's: 0 is Sunday.
nonisolated struct WorkHours: Codable, Hashable, Sendable {
    nonisolated struct Break: Codable, Hashable, Sendable {
        var label: String
        var start: String
        var end: String
    }

    var workStart: String
    var workEnd: String
    var workdays: [Int]
    var breaks: [Break]
}

/// The planner's lengths, in minutes (`GET`/`PATCH /planning/settings`).
nonisolated struct BlockSizes: Codable, Hashable, Sendable {
    var bufferMinutes: Int
    var defaultTaskMinutes: Int
    var taskMinutesMin: Int
    var taskMinutesMax: Int
    var minBlockMinutes: Int
    var maxBlockMinutes: Int
    var maxFocusMinutes: Int
}
