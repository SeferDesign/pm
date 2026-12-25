import Foundation

/// What a Workflow asks `pm agent` for, as `GET /workflows/drafts/:id` answers: queued or running until it has answered; then done (with the
/// draft), failed or expired. Nothing is sent or saved by a draft.
nonisolated struct WorkflowDraft: Decodable, Sendable {
    nonisolated struct Text: Decodable, Hashable, Sendable {
        var subject: String
        var body: String
    }

    var id: Int
    var status: String
    var draft: Text?
    var message: String?

    var isFinished: Bool { ["done", "failed", "expired"].contains(status) }
}

/// The answer to asking for something that `pm agent` works out: only the launch to read back.
nonisolated struct WorkflowAsked: Decodable, Sendable {
    var id: Int
    var status: String?
}

/// What the Workflows say to the app without being asked (`workflows` in `GET /overview`): lines for the launcher's empty state.
nonisolated struct WorkflowNotices: Decodable, Sendable {
    /// Meeting notes still waiting for their follow-through: how many, and the newest few.
    nonisolated struct FollowUps: Decodable, Sendable {
        nonisolated struct Item: Decodable, Hashable, Identifiable, Sendable {
            var id: Int
            var title: String
        }
        var count: Int
        var notes: [Item]
    }
    var followUps: FollowUps?
    /// Clients that are paused or handed off, each with the day it ends (`ended`: that day has come, time to resume).
    nonisolated struct Paused: Decodable, Hashable, Identifiable, Sendable {
        nonisolated struct Who: Decodable, Hashable, Sendable {
            var id: Int
            var slug: String
            var name: String
        }
        var pauseId: Int
        var client: Who
        var kind: String
        var startsOn: String
        var endsOn: String?
        var handedTo: String?
        var ended: Bool
        var id: Int { pauseId }
    }
    var paused: [Paused]?
}

/// `GET /workflows/meeting-followup/:note`: the note, how its follow-up stands, who was there and the day.
nonisolated struct MeetingFollowUpInfo: Decodable, Sendable {
    var note: PMNote
    var status: String?
    var attendees: [String]
    var date: String?
}

/// What `PATCH /tasks/:id` takes to mark a task as waiting on someone.
nonisolated struct WaitingBody: Encodable, Sendable {
    var status = "waiting"
    var waitingOn: String
    var followUpOn: String?
}

/// What `POST /workflows/meeting-followup/:note/finish` takes.
nonisolated struct FollowUpFinish: Encodable, Sendable {
    var status: String
    var tasksCreated: Int
    var recap: Bool
}

/// `POST …/tasks` and `POST …/recap` answer with the launch to read back.
nonisolated struct EmptyBody: Encodable, Sendable {}

/// `GET /workflows/start-of-week`: the week ahead before it is planned. The clients' retainers are read from `/retainers` (Biz is slow).
nonisolated struct WeekKickoff: Decodable, Sendable {
    nonisolated struct Span: Decodable, Sendable {
        var start: String
        var end: String
    }

    nonisolated struct DayLoad: Decodable, Identifiable, Hashable, Sendable {
        var day: String
        var working: Bool
        var past: Bool
        var events: Int
        var due: Int
        var plannedMinutes: Int
        var capacityMinutes: Int
        var overbooked: Bool
        var message: String?
        /// The day off's name, on a public holiday or a day out of office.
        var holiday: String?
        var id: String { day }
    }

    nonisolated struct Capacity: Decodable, Sendable {
        var warnings: [CapacityWarning]
    }

    nonisolated struct PlanMark: Decodable, Sendable {
        var id: Int
        var status: String
        var isBooked: Bool { status == "locked" }
    }

    var week: Span
    var today: String
    var days: [DayLoad]
    var events: [CalendarEvent]
    var problems: [String]?
    var due: [PMTask]
    var overdue: [PMTask]
    var followUps: [PMTask]
    var waiting: [PMTask]
    var noDueDate: [PMTask]
    var capacity: Capacity
    var plan: PlanMark?
    var markdown: String

    /// How many things are behind or waiting for a decision (the Decisions step's line).
    var toSettle: Int { overdue.count + followUps.count + noDueDate.count }

    /// One day's column of the week calendar: the events that fall on `day`, all-day ones first, then those carried over from the day
    /// before, then by start. `time` is the start on the day it begins ("09:30", for the caller to write as a clock), "All day", or "Continues".
    func events(on day: String) -> [DayEvent] {
        func rank(_ item: DayEvent) -> Int { item.event.allDay ? 0 : item.startsToday ? 2 : 1 }
        return events.filter { $0.days.contains(day) }
            .map { DayEvent(event: $0, startsToday: Clock.day($0.startLocal) == day) }
            .sorted { left, right in
                if rank(left) != rank(right) { return rank(left) < rank(right) }
                if left.event.startLocal != right.event.startLocal { return left.event.startLocal < right.event.startLocal }
                return left.event.title < right.event.title
            }
    }

    /// An event as it appears under one of its days.
    nonisolated struct DayEvent: Identifiable, Hashable, Sendable {
        var event: CalendarEvent
        var startsToday: Bool
        var id: String { event.key }
        /// "All day", "Continues" (a day past its start) or its start as a clock.
        var time: String { event.allDay ? "All day" : startsToday ? Clock.label(event.startLocal) : "Continues" }
    }
}

/// What POST /tasks/batch takes to set one due date (or clear it).
nonisolated struct BatchDue: Encodable, Sendable {
    var ids: [Int]
    var action = "due"
    var dueDate: String?
}

/// The answer of POST /tasks/batch, as far as a Workflow reads it: how many worked, and why the others did not.
nonisolated struct BatchAnswer: Decodable, Sendable {
    nonisolated struct Result: Decodable, Sendable {
        var id: Int
        var ok: Bool
        var error: String?
    }

    var succeeded: Int
    var failed: Int
    var results: [Result]
}

/// Where a week is against today, which decides what the Week page shows (SDC-281): a past week its review, the current one both, a future one the look ahead.
nonisolated enum WeekMode: String, Sendable {
    case past, current, future

    /// The mode of the week that starts on `start` (a Monday), seen from `today`.
    static func of(start: String, today: String = Day.today()) -> WeekMode {
        let end = Day.adding(6, to: start)
        return end < today ? .past : start > today ? .future : .current
    }

    /// The Monday the Week page opens on: this week, or next from Saturday (what `GET /workflows/start-of-week` does with no week).
    static func defaultStart(today: String = Day.today()) -> String {
        let monday = Day.monday(of: today)
        guard let date = Day.date(today), [1, 7].contains(Calendar(identifier: .gregorian).component(.weekday, from: date)) else { return monday }
        return Day.adding(7, to: monday)
    }
}

/// The launcher's "It's Monday: plan the week" line: Monday (and Sunday from the hour the planner opens on tomorrow) until a week plan exists.
nonisolated enum StartOfWeekLine {
    /// The Monday of the week the line is about, or nil when it is not the time for it.
    static func week(now: Date = .now) -> String? {
        let today = Day.today(now: now)
        guard let date = Day.date(today) else { return nil }
        let weekday = Calendar(identifier: .gregorian).component(.weekday, from: date) // 1 = Sunday, 2 = Monday
        let hour = Calendar.current.component(.hour, from: now)
        if weekday == 2 { return today }
        if weekday == 1, hour >= Day.planTomorrowFromHour { return Day.adding(1, to: today) }
        return nil
    }

    static func title(now: Date = .now) -> String {
        Day.today(now: now) == week(now: now) ? "It's Monday: plan the week" : "Tomorrow is Monday: plan the week"
    }
}

// MARK: Hand off or pause a client

/// What was decided about one task of a client that is paused or handed off.
nonisolated struct PauseDecision: Codable, Hashable, Sendable {
    var taskId: Int
    var action: String
    var until: String?
    var title: String?
}

/// A time a client was paused or handed off, as the server keeps it for resuming.
nonisolated struct ClientPauseRecord: Decodable, Hashable, Sendable {
    var id: Int
    var kind: String
    var startsOn: String
    var endsOn: String?
    var handedTo: String?
    var status: String
    var decisions: [PauseDecision]
}

/// `GET /workflows/client-pause/:client`: what there is to decide for a client.
nonisolated struct ClientPauseChecklist: Decodable, Sendable {
    nonisolated struct Who: Decodable, Hashable, Sendable {
        var id: Int
        var slug: String
        var name: String
        var color: String?
        var status: String?
    }
    nonisolated struct Tasks: Decodable, Sendable {
        var open: [PMTask]
        var waiting: [PMTask]
        var inReview: [PMTask]
        var total: Int
        var truncated: Bool?
    }
    var client: Who
    var from: String
    var to: String?
    var tasks: Tasks
    var events: [CalendarEvent]
    var pause: ClientPauseRecord?
}

/// `?brief=true`: the client and its open pause, without reading calendars.
nonisolated struct ClientPauseBrief: Decodable, Sendable {
    var client: ClientPauseChecklist.Who
    var pause: ClientPauseRecord?
}

nonisolated struct PauseDraftBody: Encodable, Sendable {
    var purpose: String
    var kind: String
    var from: String
    var to: String?
    var handedTo: String?
    var decisions: [PauseDecision]
}

nonisolated struct PauseNote: Encodable, Sendable {
    var title: String
    var content: String
}

nonisolated struct PauseApply: Encodable, Sendable {
    var kind: String
    var from: String
    var to: String?
    var handedTo: String?
    var decisions: [PauseDecision]
    var confirmDrops: Bool
    var setStatus: Bool
    var note: PauseNote?
}

nonisolated struct PauseApplied: Decodable, Sendable {
    nonisolated struct Result: Decodable, Identifiable, Sendable {
        var taskId: Int
        var action: String
        var ok: Bool
        var error: String?
        var id: Int { taskId }
    }
    nonisolated struct NoteRef: Decodable, Sendable {
        var id: Int
        var path: String
    }
    var results: [Result]
    var failed: Int
    var note: NoteRef?
}

nonisolated struct PauseResume: Encodable, Sendable {
    var reopen: [Int]
}

nonisolated struct PauseResumed: Decodable, Sendable {
    nonisolated struct Item: Decodable, Hashable, Sendable {
        var taskId: Int
        var title: String?
        var handedTo: String?
        var why: String?
    }
    var woke: [Item]
    var skipped: [Item]
    var handedOver: [Item]
    var reopened: [Item]
}
