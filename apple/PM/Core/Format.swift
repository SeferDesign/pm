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

    /// From this hour (local time) on, the planner opens on tomorrow rather than today.
    static let planTomorrowFromHour = 14

    /// The day the planner opens on when none is chosen: today, or tomorrow from 2pm.
    static func planning(now: Date = .now) -> String {
        let hour = Calendar.current.component(.hour, from: now)
        return hour >= planTomorrowFromHour ? adding(1, to: today(now: now)) : today(now: now)
    }

    /// Today in this Mac's time zone.
    /// Called for every task shown, so it reads the date's parts instead of making a formatter each time.
    static func today(now: Date = .now) -> String {
        let parts = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: now)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    /// From this hour (local time) a day that has passed is late.
    static let overdueHour = 6

    /// The first day that is not late yet: days before it are overdue. `today`, or the day before until 6am; a `today` that is not
    /// the current day is taken as it is.
    static func lateBefore(today day: String? = nil, now: Date = .now) -> String {
        let current = today(now: now)
        let day = day ?? current
        guard day == current, Calendar.current.component(.hour, from: now) < overdueHour else { return day }
        return adding(-1, to: day)
    }

    /// The moment as local text in this Mac's time zone, "2026-12-14T09:30", the way events give their times (so the two compare as text).
    static func nowLocal(now: Date = .now) -> String {
        let parts = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day, .hour, .minute], from: now)
        return String(format: "%04d-%02d-%02dT%02d:%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0, parts.hour ?? 0, parts.minute ?? 0)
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

    /// The day a date falls on in this Mac's time zone (a date picker's choice, or now).
    static func string(_ date: Date) -> String { today(now: date) }

    private static func utcString(_ date: Date) -> String { String(parser.string(from: date).prefix(10)) }

    static func adding(_ days: Int, to day: String) -> String {
        guard let date = date(day), let moved = calendar.date(byAdding: .day, value: days, to: date) else { return day }
        return utcString(moved)
    }

    static func monday(of day: String) -> String {
        guard let date = date(day) else { return day }
        let weekday = calendar.component(.weekday, from: date)
        return adding(-((weekday + 5) % 7), to: day)
    }

    private static let weekdayFormatter = formatter("EEEE")

    /// "Wednesday".
    static func weekday(_ day: String) -> String {
        guard let date = date(day) else { return day }
        return weekdayFormatter.string(from: date)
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

    /// The month `count` months from `month` ("2026-12"), as "YYYY-MM".
    static func addingMonths(_ count: Int, to month: String) -> String {
        let parts = month.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 2 else { return month }
        let total = parts[0] * 12 + parts[1] - 1 + count
        return String(format: "%04d-%02d", total / 12, total % 12 + 1)
    }

    /// The Sunday on or before a day: calendar grids start their weeks there (plans and the lists around them still count from Monday).
    static func sunday(of day: String) -> String {
        guard let date = date(day) else { return day }
        return adding(-(calendar.component(.weekday, from: date) - 1), to: day)
    }

    /// Every day a month's calendar shows, as whole weeks of seven starting on Sunday (the first and last may spill into the next month).
    static func monthWeeks(_ month: String) -> [[String]] {
        let last = adding(-1, to: "\(addingMonths(1, to: month))-01")
        var weeks: [[String]] = []
        var start = sunday(of: "\(month)-01")
        while start <= last {
            weeks.append((0..<7).map { adding($0, to: start) })
            start = adding(7, to: start)
        }
        return weeks
    }

    private static let monthFormatter = formatter("LLLL yyyy")

    /// "December 2026".
    static func monthLabel(_ month: String) -> String {
        guard let date = date("\(month)-01") else { return month }
        return monthFormatter.string(from: date)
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

    /// A time of day the way this Mac or iPhone writes it: "9:30 AM", "9:30 am" or "09:30", from "09:30" or "2026-12-09T09:30".
    /// A whole hour drops its minutes on a clock with am and pm ("9 AM").
    static func label(_ text: String, locale: Locale = .autoupdatingCurrent) -> String {
        let total = minutes(text)
        let twelveHour = timeFormatter(locale, "j").dateFormat.contains("a")
        let formatter = timeFormatter(locale, twelveHour && total % 60 == 0 ? "j" : "jmm")
        return formatter.string(from: Date(timeIntervalSince1970: TimeInterval(total * 60))).replacingOccurrences(of: "\u{202F}", with: " ").replacingOccurrences(of: "\u{00A0}", with: " ")
    }

    /// The time without am or pm, for a column that is read down the day: "9:30", "1:00" (or "13:00" on a 24-hour clock).
    static func figures(_ text: String, locale: Locale = .autoupdatingCurrent) -> String {
        let formatter = timeFormatter(locale, "jmm")
        var time = formatter.string(from: Date(timeIntervalSince1970: TimeInterval(minutes(text) * 60)))
        for symbol in [formatter.amSymbol, formatter.pmSymbol].compactMap(\.self) { time = time.replacingOccurrences(of: symbol, with: "") }
        return time.trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: "\u{202F}\u{00A0}")))
    }

    /// A formatter for a locale and template, kept: a plan or a day of events labels dozens of times.
    /// (NSCache and the formatters below are safe to share between threads once made; Swift just cannot see it.)
    nonisolated(unsafe) private static let timeFormatters = NSCache<NSString, DateFormatter>()

    private static func timeFormatter(_ locale: Locale, _ template: String) -> DateFormatter {
        let key = "\(locale.identifier)|\(template)" as NSString
        if let found = timeFormatters.object(forKey: key) { return found }
        let formatter = DateFormatter()
        formatter.locale = locale
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.setLocalizedDateFormatFromTemplate(template)
        timeFormatters.setObject(formatter, forKey: key)
        return formatter
    }

    private static let sentenceTime = try? NSRegularExpression(pattern: #"(?<![\d:.T-])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])(?!\s?[apAP]\.?[mM]\b)"#)

    /// Times of day inside a sentence the server (or the AI) wrote, such as "it's already 21:47", in this Mac's or iPhone's own format.
    /// Times already written with am or pm, dates, and times with seconds are left alone.
    static func localize(_ text: String, locale: Locale = .autoupdatingCurrent) -> String {
        guard let sentenceTime else { return text }
        var result = text
        let whole = NSRange(text.startIndex..., in: text)
        for match in sentenceTime.matches(in: text, range: whole).reversed() {
            guard let range = Range(match.range, in: result), let hours = Range(match.range(at: 1), in: text), let minutes = Range(match.range(at: 2), in: text) else { continue }
            let clock = "\(String(format: "%02d", Int(text[hours]) ?? 0)):\(text[minutes])"
            result.replaceSubrange(range, with: label(clock, locale: locale))
        }
        return result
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

nonisolated enum Lanes {
    /// Puts items that overlap in time side by side: each gets a `lane` and the number of `lanes` in its group of overlapping
    /// items. Items that only touch do not share a group. Mirrors `layoutLanes` in the web app.
    static func layout(_ spans: [(top: Double, bottom: Double)]) -> [(lane: Int, lanes: Int)] {
        let order = spans.indices.sorted { a, b in
            if spans[a].top != spans[b].top { return spans[a].top < spans[b].top }
            if spans[a].bottom != spans[b].bottom { return spans[a].bottom > spans[b].bottom }
            return a < b
        }
        var placed = [(lane: Int, lanes: Int)](repeating: (0, 1), count: spans.count)
        var group: [Int] = []
        var groupEnd = -Double.infinity
        func finish() {
            let lanes = (group.map { placed[$0].lane }.max() ?? 0) + 1
            for index in group { placed[index].lanes = lanes }
            group = []
        }
        for index in order {
            if !group.isEmpty && spans[index].top >= groupEnd { finish(); groupEnd = -Double.infinity }
            var laneEnds: [Double] = []
            for member in group {
                let lane = placed[member].lane
                while laneEnds.count <= lane { laneEnds.append(-Double.infinity) }
                laneEnds[lane] = max(laneEnds[lane], spans[member].bottom)
            }
            placed[index].lane = laneEnds.firstIndex { $0 <= spans[index].top } ?? laneEnds.count
            group.append(index)
            groupEnd = max(groupEnd, spans[index].bottom)
        }
        if !group.isEmpty { finish() }
        return placed
    }
}

nonisolated extension ISO8601DateFormatter {
    /// A moment written the way the API writes one ("2026-12-10T03:04:05.000Z", with or without the fraction).
    static func moment(_ text: String) -> Date? {
        fractional.date(from: text) ?? plain.date(from: text)
    }

    nonisolated(unsafe) private static let plain = ISO8601DateFormatter()
    nonisolated(unsafe) private static let fractional: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()
}

nonisolated enum SyncStatus {
    /// "Last synced 5 minutes ago": the sidebar's status line.
    static func text(_ date: Date?, now: Date = Date()) -> String {
        guard let date else { return "Not synced yet" }
        if now.timeIntervalSince(date) < 60 { return "Last synced just now" }
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .full
        return "Last synced \(formatter.localizedString(for: date, relativeTo: now))"
    }
}

/// How long ago an agent thread last changed, in a word.
nonisolated enum AgentTime {
    /// "5m", "2h", "3d" for a moment the API wrote (ISO 8601); nil when it is not known or is under a minute ago.
    static func short(_ moment: String?, now: Date = Date()) -> String? {
        guard let moment, let date = ISO8601DateFormatter.moment(moment) else { return nil }
        let seconds = Int(now.timeIntervalSince(date))
        if seconds < 60 { return nil }
        if seconds >= 86_400 { return "\(seconds / 86_400)d" }
        if seconds >= 3_600 { return "\(seconds / 3_600)h" }
        return "\(seconds / 60)m"
    }
}
