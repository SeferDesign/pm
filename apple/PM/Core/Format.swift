import Foundation

/// Days are "YYYY-MM-DD" text everywhere, in the planning time zone, so dates are handled as text and only turned into
/// `Date`s (at noon UTC, which is the same calendar day in every zone) to name weekdays and add days.
nonisolated enum Day {
    private static var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        calendar.firstWeekday = 2
        return calendar
    }

    private static let parser: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyy-MM-dd'T'HH:mm"
        return formatter
    }()

    /// Today in this Mac's time zone.
    static func today(now: Date = .now) -> String {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: now)
    }

    private static func formatter(_ format: String) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = format
        return formatter
    }

    private static let labelFormatter = formatter("EEE, MMM d")
    private static let shortFormatter = formatter("MMM d")

    static func date(_ day: String) -> Date? { parser.date(from: "\(day)T12:00") }

    static func string(_ date: Date) -> String { String(parser.string(from: date).prefix(10)) }

    static func adding(_ days: Int, to day: String) -> String {
        guard let date = date(day), let moved = calendar.date(byAdding: .day, value: days, to: date) else { return day }
        return string(moved)
    }

    static func monday(of day: String) -> String {
        guard let date = date(day) else { return day }
        let weekday = calendar.component(.weekday, from: date)
        return adding(-((weekday + 5) % 7), to: day)
    }

    /// "Wed, Dec 9".
    static func label(_ day: String) -> String {
        guard let date = date(day) else { return day }
        return labelFormatter.string(from: date)
    }

    /// "Dec 9".
    static func short(_ day: String) -> String {
        guard let date = date(day) else { return day }
        return shortFormatter.string(from: date)
    }

    /// "Today", "Tomorrow", "Yesterday", else "Dec 9".
    static func relative(_ day: String, today: String = Day.today()) -> String {
        switch day {
        case today: "Today"
        case adding(1, to: today): "Tomorrow"
        case adding(-1, to: today): "Yesterday"
        default: short(day)
        }
    }
}

nonisolated enum Clock {
    /// Minutes since midnight of "2026-12-09T09:30" or "09:30".
    static func minutes(_ text: String) -> Int {
        let time = text.count > 5 ? String(text.dropFirst(11).prefix(5)) : text
        let parts = time.split(separator: ":").compactMap { Int($0) }
        return parts.count == 2 ? parts[0] * 60 + parts[1] : 0
    }

    /// "09:30" for 570.
    static func text(_ minutes: Int) -> String {
        let clamped = min(max(minutes, 0), 24 * 60 - 1)
        return String(format: "%02d:%02d", clamped / 60, clamped % 60)
    }

    /// "9:30 AM" from "09:30" or "2026-12-09T09:30".
    static func label(_ text: String) -> String {
        let total = minutes(text)
        let hours = total / 60
        let minute = total % 60
        return "\((hours + 11) % 12 + 1)\(minute == 0 ? "" : ":" + String(format: "%02d", minute)) \(hours < 12 ? "AM" : "PM")"
    }

    static func day(_ local: String) -> String { String(local.prefix(10)) }

    /// "45m", "1h", "1h 30m".
    static func duration(_ minutes: Int) -> String {
        let hours = minutes / 60
        let rest = minutes % 60
        if hours == 0 { return "\(rest)m" }
        return rest == 0 ? "\(hours)h" : "\(hours)h \(rest)m"
    }
}
