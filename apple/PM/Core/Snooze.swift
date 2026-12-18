import Foundation

/// A time a snooze offers (SDC-255): in an hour, this evening, tomorrow morning…. A snooze is a moment (`at`) with the day it falls on where you are, so the
/// server needs no time zone. The web app offers the same ones (`web/lib/snooze.js`).
nonisolated struct SnoozeChoice: Identifiable, Hashable, Sendable {
    var key: String
    var title: String
    var icon: String
    var at: Date
    var id: String { key }

    /// The day it comes back on, where you are.
    var day: String { Day.today(now: at) }
    /// The moment as the API writes one.
    var moment: String { SnoozeChoice.string(at) }

    /// "6:00 PM" for a time today, "Sat 9:00 AM" for another day.
    func note(now: Date = .now, calendar: Calendar = .current) -> String {
        calendar.isDate(at, inSameDayAs: now) ? at.formatted(date: .omitted, time: .shortened) : at.formatted(.dateTime.weekday(.abbreviated).hour().minute())
    }

    /// The hour tomorrow morning, the weekend and next week start at, and when "this evening" is.
    static let morning = 9
    static let evening = 18

    static func string(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }

    private static func roundUp(_ date: Date) -> Date {
        Date(timeIntervalSince1970: (date.timeIntervalSince1970 / 300).rounded(.up) * 300)
    }

    /// What a snooze menu offers at `now`: in an hour; later today (three hours, while it is still today); this evening at six (when it is at least an hour
    /// and a half away); tomorrow morning at nine; this weekend (Saturday at nine, Monday to Thursday); and next week (Monday at nine, unless that is tomorrow).
    static func choices(now: Date = .now, calendar: Calendar = .current) -> [SnoozeChoice] {
        func at(_ offset: Int, hour: Int) -> Date {
            let start = calendar.startOfDay(for: now)
            let day = calendar.date(byAdding: .day, value: offset, to: start) ?? start
            return calendar.date(bySettingHour: hour, minute: 0, second: 0, of: day) ?? day
        }
        var list = [SnoozeChoice(key: "hour", title: "In 1 hour", icon: "clock", at: roundUp(now.addingTimeInterval(3600)))]
        let later = roundUp(now.addingTimeInterval(3 * 3600))
        if calendar.isDate(later, inSameDayAs: now) { list.append(SnoozeChoice(key: "later", title: "Later today", icon: "timer", at: later)) }
        let tonight = at(0, hour: evening)
        if tonight.timeIntervalSince(now) >= 5400 { list.append(SnoozeChoice(key: "evening", title: "This evening", icon: "sunset", at: tonight)) }
        list.append(SnoozeChoice(key: "tomorrow", title: "Tomorrow morning", icon: "sunrise", at: at(1, hour: morning)))
        let weekday = (calendar.component(.weekday, from: now) + 5) % 7 // 0 for Monday
        if weekday <= 3 { list.append(SnoozeChoice(key: "weekend", title: "This weekend", icon: "armchair", at: at(5 - weekday, hour: morning))) }
        if weekday != 6 { list.append(SnoozeChoice(key: "week", title: "Next week", icon: "calendar-days", at: at(7 - weekday, hour: morning))) }
        return list
    }

    /// When a snoozed thing comes back, as words: "Thu, Dec 17, 6:00 PM" for a moment, "Dec 20" for a day alone.
    static func text(day: String?, moment: String?) -> String {
        if let date = moment.flatMap(ISO8601DateFormatter.moment) { return EmailTimes.text(date) }
        return Day.short(day ?? Day.today())
    }
}
