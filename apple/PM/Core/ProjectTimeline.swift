import Foundation

/// A dated mark on a project's timeline. `id` is set for the ones made in pm (the only ones that can be changed); `source` is "pm", "github" or "linear".
nonisolated struct ProjectMilestone: Codable, Hashable, Sendable {
    var id: Int?
    var name: String
    var date: String
    var source: String?
    var url: String?

    var isOwn: Bool { id != nil }
    /// Unique among a project's marks, for lists.
    var identity: String { "\(source ?? "pm")-\(id ?? 0)-\(date)-\(name)" }
}

/// The tasks a project has done and open. Finished tasks are dropped from pm a month after they were last seen, so the server counts them from its history.
nonisolated struct ProjectProgress: Codable, Hashable, Sendable {
    var done: Int
    var open: Int
    var total: Int
    /// nil when the project has no tasks.
    var percent: Int?
}

/// The layout of a project's timeline (SDC-231), as the web app's `lib/timeline.js` has it: where a start, a target, milestones and today fall on a
/// line, as fractions of its width. Days are "YYYY-MM-DD" text. Only dates and counts: nothing here judges whether a project is on track.
nonisolated enum Timeline {
    /// The days a set of projects share: from the earliest of their days (and today) to the latest, at least a week wide.
    struct Span: Equatable, Sendable {
        var start: String
        var end: String
        var days: Int
        var pad: Int
    }

    struct Mark: Equatable, Sendable, Identifiable {
        enum Kind: Sendable { case milestone, target }
        var kind: Kind
        var name: String
        var day: String
        var source: String?
        /// 0 to 1 along the line.
        var position: Double
        var id: String { "\(kind)-\(day)-\(name)" }
    }

    /// What a project draws: its marks (the target last), its stretch from start to end, today, and how much of the stretch is behind us (0 to 100).
    struct Line: Equatable, Sendable {
        var marks: [Mark]
        var from: Double
        var to: Double
        var now: Double
        var passed: Int
    }

    static func days(from first: String, to second: String) -> Int {
        guard let a = Day.date(first), let b = Day.date(second) else { return 0 }
        return Int((b.timeIntervalSince(a) / 86_400).rounded())
    }

    /// Whether a project has anything to draw: a target date or a milestone.
    static func hasTimeline(_ project: Project) -> Bool {
        project.targetDate != nil || !(project.milestones ?? []).isEmpty
    }

    static func projectDays(_ project: Project) -> [String] {
        [project.startDate].compactMap { $0 } + (project.milestones ?? []).map(\.date) + [project.targetDate].compactMap { $0 }
    }

    static func span(_ projects: [Project], today: String) -> Span {
        let all = ([today] + projects.filter(hasTimeline).flatMap(projectDays)).sorted()
        let first = all.first ?? today, last = all.last ?? today
        let length = max(days(from: first, to: last), 7)
        return Span(start: first, end: last, days: length, pad: max(1, Int((Double(length) * 0.03).rounded())))
    }

    static func position(of day: String, in span: Span) -> Double {
        Double(days(from: span.start, to: day) + span.pad) / Double(span.days + span.pad * 2)
    }

    static func line(_ project: Project, span: Span, today: String) -> Line {
        var marks = (project.milestones ?? []).map { Mark(kind: .milestone, name: $0.name, day: $0.date, source: $0.source, position: position(of: $0.date, in: span)) }
        if let target = project.targetDate {
            marks.append(Mark(kind: .target, name: "Target", day: target, source: project.targetDateSource, position: position(of: target, in: span)))
        }
        marks.sort { left, right in left.day != right.day ? left.day < right.day : left.kind == .milestone && right.kind == .target }
        let end = project.targetDate ?? marks.last?.day ?? today
        let start = project.startDate.flatMap { $0 <= end ? $0 : nil } ?? marks.first?.day ?? today
        let passed: Int
        if today >= end { passed = 100 } else if today <= start { passed = 0 } else {
            passed = Int((Double(days(from: start, to: today)) / Double(max(days(from: start, to: end), 1)) * 100).rounded())
        }
        return Line(marks: marks, from: position(of: start, in: span), to: position(of: end, in: span), now: position(of: today, in: span), passed: passed)
    }

    /// "Due Dec 20 (in 3 days)", "Due today", "Was due Dec 1 (16 days ago)", or nil without a target.
    static func summary(_ project: Project, today: String = Day.today()) -> String? {
        guard let target = project.targetDate else { return nil }
        let away = days(from: today, to: target)
        if away == 0 { return "Due today" }
        let relative = Day.relative(target, today: today)
        let when = ["Tomorrow", "Yesterday"].contains(relative) ? relative.lowercased() : relative
        func count(_ n: Int) -> String { "\(n) \(n == 1 ? "day" : "days")" }
        return away > 0 ? "Due \(when) (in \(count(away)))" : "Was due \(when) (\(count(-away)) ago)"
    }

    /// "7 of 12 done", or nil for a project with no tasks.
    static func progressText(_ progress: ProjectProgress?) -> String? {
        guard let progress, progress.total > 0 else { return nil }
        return "\(progress.done) of \(progress.total) done"
    }

    /// "from Linear" for a target that is a source's rather than pm's own.
    static func sourceText(_ project: Project) -> String? {
        guard project.targetDate != nil, let source = project.targetDateSource, source != "pm" else { return nil }
        return "from \(TaskSource.name(source))"
    }
}
