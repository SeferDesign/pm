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
