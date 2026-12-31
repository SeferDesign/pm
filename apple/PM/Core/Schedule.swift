import Foundation

// A task's repeat (tasks made in pm) and the agent to start when it is due: what `PUT /tasks/:id/schedule` and `POST /tasks` take, and
// what a task's own page is given. The same choices as the web app's (web/lib/repeat.js).

nonisolated struct RepeatRule: Codable, Hashable, Sendable {
    var every: Int
    /// "day", "weekday", "week", "month" or "year".
    var unit: String
    /// "due" (a fixed calendar) or "done" (counted from when it is finished).
    var from: String
}

nonisolated struct ScheduleAgent: Codable, Hashable, Sendable {
    /// "coding", "research" or "design".
    var type: String
    /// "09:00", on the day the task is due.
    var time: String = "09:00"
    /// For a coding agent: the app and folder (nil: the project's), and what it does when it finishes.
    var app: String?
    var repo: String?
    var openPr: Bool?
    var autoMerge: Bool?
    var aiReview: Bool?
    /// Instead of a day: the task whose merged pull request (or completion) starts it.
    var after: Int?
}

/// A list's short form of a task's timed agent.
nonisolated struct DueAgent: Codable, Hashable, Sendable {
    /// "coding", "research" or "design".
    var type: String
    var time: String
    /// Not run yet, or queued or running.
    var pending: Bool
}

extension PMTask {
    /// A repeating task whose agent is still to run by itself: there is nothing to do on it until then, so it is not featured. One an agent
    /// is already on (started by hand) is not waiting. The web's `awaitsScheduledRun`.
    var awaitsScheduledRun: Bool { recurring == true && dueAgent?.pending == true && threadStatus == nil }

    /// A row's words for a repeating task: how often, for one made in pm; a source's own repeat is only said to be one.
    var repeatText: String? {
        guard recurring == true, !isDone else { return nil }
        return source == "pm" ? recurringLabel ?? "Recurring" : "Recurring"
    }

    /// "AI research at 9 AM" on a task's page, when an agent is set to start on the due day.
    var scheduledAgentText: String? {
        guard !isDone, let agent = schedule?.agent, agent.after == nil else { return nil }
        return "\(Self.agentName(agent.type)) at \(Clock.label(agent.time))"
    }

    /// "AI research": the agent still to start by itself on the task's due day.
    var dueAgentText: String? {
        guard let agent = dueAgent, agent.pending, !isDone else { return nil }
        return Self.agentName(agent.type)
    }

    /// A row's date with the time that agent starts: "9 AM on Dec 20", "9 AM today"; the time alone where the row says no day. With no
    /// agent to come, the date as it is. The web's `agentDateText`.
    func agentDateText(_ date: String?) -> String? {
        guard dueAgentText != nil, let time = dueAgent.map({ Clock.label($0.time) }) else { return date }
        guard let date else { return time }
        return ["Today", "Tomorrow", "Yesterday"].contains(date) ? "\(time) \(date.lowercased())" : "\(time) on \(date)"
    }

    private static func agentName(_ type: String) -> String { "AI \(type == "research" ? "research" : type == "design" ? "design" : "coding")" }
}

nonisolated struct TaskSchedule: Codable, Hashable, Sendable {
    var `repeat`: RepeatRule?
    /// Days before its due day that a task of the series first shows; nil: at once.
    var showDays: Int?
    var agent: ScheduleAgent?
    var zone: String?
    /// The task the agent waits for, with its title.
    var after: Waited?
    nonisolated struct Waited: Codable, Hashable, Sendable {
        var id: Int
        var title: String
    }
    /// Why the agent could not be started.
    var runError: String?
}

nonisolated struct ScheduleBody: Encodable, Sendable {
    var `repeat`: RepeatRule?
    var showDays: Int?
    var agent: ScheduleAgent?
    var zone: String = TimeZone.current.identifier

    enum CodingKeys: String, CodingKey { case `repeat`, showDays, agent, zone }

    func encode(to encoder: Encoder) throws {
        var values = encoder.container(keyedBy: CodingKeys.self)
        try values.encodeIfPresent(`repeat`, forKey: .repeat)
        // Sent even when nil: the server reads a missing one as "on the due day" and null as "right away".
        try values.encode(showDays, forKey: .showDays)
        try values.encodeIfPresent(agent, forKey: .agent)
        try values.encode(zone, forKey: .zone)
    }
}

nonisolated enum RepeatChoice: String, CaseIterable, Sendable {
    case none, daily, weekdays, weekly, fortnightly, monthly, yearly, custom, done

    static let units = ["day", "week", "month", "year"]

    private var preset: RepeatRule? {
        switch self {
        case .daily: RepeatRule(every: 1, unit: "day", from: "due")
        case .weekdays: RepeatRule(every: 1, unit: "weekday", from: "due")
        case .weekly: RepeatRule(every: 1, unit: "week", from: "due")
        case .fortnightly: RepeatRule(every: 2, unit: "week", from: "due")
        case .monthly: RepeatRule(every: 1, unit: "month", from: "due")
        case .yearly: RepeatRule(every: 1, unit: "year", from: "due")
        case .none, .custom, .done: nil
        }
    }

    static func of(_ rule: RepeatRule?) -> RepeatChoice {
        guard let rule else { return .none }
        if rule.from == "done" { return .done }
        return allCases.first { $0.preset == rule } ?? .custom
    }

    /// The rule this choice stands for. `custom` and `done` start from the rule there was, else 2 weeks.
    func rule(from old: RepeatRule?) -> RepeatRule? {
        if self == .none { return nil }
        if let preset { return preset }
        let unit = old.map(\.unit).flatMap { Self.units.contains($0) ? $0 : nil } ?? "week"
        // A custom interval starts at one no preset has, so the choice stays Custom.
        let every = self == .done ? old?.every ?? 2 : max(old?.every ?? 3, 3)
        return RepeatRule(every: every, unit: unit, from: self == .done ? "done" : "due")
    }

    /// "Weekly on Monday", for a series due on `due`.
    func title(due: Date, calendar: Calendar = .current) -> String {
        let english = Locale(identifier: "en_US")
        let weekday = due.formatted(Date.FormatStyle(locale: english, calendar: calendar, timeZone: calendar.timeZone).weekday(.wide))
        let monthDay = due.formatted(Date.FormatStyle(locale: english, calendar: calendar, timeZone: calendar.timeZone).month(.abbreviated).day())
        let day = calendar.component(.day, from: due)
        let suffix = (11...13).contains(day) ? "th" : [1: "st", 2: "nd", 3: "rd"][day % 10] ?? "th"
        return switch self {
        case .none: "Does not repeat"
        case .daily: "Daily"
        case .weekdays: "Weekdays"
        case .weekly: "Weekly on \(weekday)"
        case .fortnightly: "Every 2 weeks on \(weekday)"
        case .monthly: "Monthly on the \(day)\(suffix)"
        case .yearly: "Yearly on \(monthDay)"
        case .custom: "Custom…"
        case .done: "After it’s done…"
        }
    }

    /// What a narrow column shows once it is chosen: "Weekly, Mon".
    func brief(due: Date, calendar: Calendar = .current) -> String {
        let style = Date.FormatStyle(locale: Locale(identifier: "en_US"), calendar: calendar, timeZone: calendar.timeZone)
        let full = title(due: due, calendar: calendar)
        return switch self {
        case .weekly: "Weekly, \(due.formatted(style.weekday(.abbreviated)))"
        case .fortnightly: "2 weeks, \(due.formatted(style.weekday(.abbreviated)))"
        case .monthly: full.replacingOccurrences(of: " on the ", with: ", ")
        case .yearly: full.replacingOccurrences(of: " on ", with: ", ")
        case .custom: "Custom"
        case .done: "After done"
        case .none, .daily, .weekdays: full
        }
    }

    /// "On the due day", "3 days before", "1 week before".
    static func showTitle(_ days: Int?) -> String {
        guard let days else { return "Right away" }
        if days == 0 { return "On the due day" }
        if days % 7 == 0 { return days == 7 ? "1 week before" : "\(days / 7) weeks before" }
        return days == 1 ? "1 day before" : "\(days) days before"
    }
}
