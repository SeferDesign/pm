import Foundation

/// One entry of `GET /calendar/events`: an event on a calendar you use for planning, with the days it falls on in the range asked for.
/// Upcoming shows these beside tasks. pm only reads them: nothing here changes the calendar.
nonisolated struct CalendarEvent: Codable, Hashable, Identifiable, Sendable {
    /// Names the event (and its start), the same across reads.
    var key: String
    var title: String
    var allDay: Bool
    var free: Bool?
    /// The days it falls on within the range asked for, "YYYY-MM-DD".
    var days: [String]
    var location: String?
    /// Local time in the planning zone, "2026-12-09T09:30"; for an all-day event the first and the last day.
    var startLocal: String
    var endLocal: String
    var calendar: String?
    /// The Google account the calendar belongs to.
    var account: String?
    var color: String?
    var videoUrl: String?
    /// On Google's Birthdays calendar: whose birthday it is, as a contact ("people/c123"), which is how the number to message is found.
    var birthdayContact: String?
    /// The invitation's text (plain) and the guests, for the details pane.
    var description: String?
    var attendees: [EventGuest]?
    /// When it starts and ends, as moments ("2026-12-10T03:04:05.000Z").
    var start: String?
    var end: String?
    /// The client (and project) a note for it probably belongs to, and why: matched by pm from the title, the invitation and the guests' addresses.
    var place: EventPlace?

    var id: String { key }

    /// The location, unless it is only a link (the Join button opens that, so the link itself is not printed).
    var locationText: String? {
        guard let location = location?.trimmingCharacters(in: .whitespacesAndNewlines), !location.isEmpty else { return nil }
        let isLink = !location.contains(where: \.isWhitespace) && ["http://", "https://"].contains { location.lowercased().hasPrefix($0) } && URL(string: location)?.host != nil
        return isLink ? nil : location
    }

    /// Whether it has already ended, on the day it is listed under: only on today itself (`now` is local text, "2026-12-14T09:30").
    /// An all-day event lasts the whole day, and one that runs past midnight is not over until its end.
    func hasEnded(on day: String, now: String) -> Bool {
        !allDay && day == String(now.prefix(10)) && endLocal <= now
    }

    /// When it is on `day`: "9:30 AM – 9:45 AM", "From 11 PM", "Until 2 AM" or "All day".
    func when(on day: String, locale: Locale = .autoupdatingCurrent) -> String {
        let startDay = Clock.day(startLocal), endDay = Clock.day(endLocal)
        if allDay { return endDay > startDay ? "All day, through \(Day.short(endDay))" : "All day" }
        switch (startDay == day, endDay == day) {
        case (true, true): return "\(Clock.label(startLocal, locale: locale)) – \(Clock.label(endLocal, locale: locale))"
        case (true, false): return "From \(Clock.label(startLocal, locale: locale))"
        case (false, true): return "Until \(Clock.label(endLocal, locale: locale))"
        default: return "All day"
        }
    }
}

/// A guest of an event (not you).
nonisolated struct EventGuest: Codable, Hashable, Identifiable, Sendable {
    var email: String
    var name: String?
    var id: String { email }
}

nonisolated struct CalendarEvents: Decodable, Sendable {
    var events: [CalendarEvent]
    var problems: [String]?
}

/// `GET /calendar/completed`: the tasks finished on each day, by the day in your planning time zone.
nonisolated struct CompletedTasks: Decodable, Sendable {
    var days: [String: [PMTask]]
}

/// An event listed under one of its days.
nonisolated struct EventEntry: Identifiable, Hashable, Sendable {
    var event: CalendarEvent
    var day: String
    var id: String { "\(event.key)-\(day)" }
}

// MARK: Birthdays

nonisolated extension CalendarEvent {
    /// An all-day event with "birthday" in its title ("Jane Doe's birthday", "Birthday: Sam"): shown as a small strip above a list, not
    /// as a row in it. The same rule as the web app's `isBirthday`.
    var isBirthday: Bool {
        allDay && title.range(of: #"\bbirthday\b"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// Whose birthday it is, from the title: "Jane Doe's birthday" and "Birthday: Jane Doe" are both "Jane Doe". Empty when it names no one.
    var birthdayName: String {
        var name = title
            .replacingOccurrences(of: #"\b(?:happy\s+)?birthday\b"#, with: " ", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: #"['’]s\b"#, with: " ", options: .regularExpression)
        name.unicodeScalars.removeAll { $0.value > 0x238C && $0.properties.isEmoji || $0.value == 0x200D || $0.value == 0xFE0F }
        let edges = CharacterSet(charactersIn: ":–—-,!.()").union(.whitespacesAndNewlines)
        return name.trimmingCharacters(in: edges).split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    /// The text a Message to them starts with: "Happy birthday, Jane!" (their first name), or "Happy birthday!" when the title names no one.
    var birthdayMessage: String {
        guard let first = birthdayName.split(separator: " ").first else { return "Happy birthday!" }
        return "Happy birthday, \(first)!"
    }

    /// Opens Messages with the text filled in, to `phone` when it is known and else to no one yet (pick them there). The `?&body=` form
    /// is the one iOS and macOS both read.
    func birthdayMessageURL(phone: String? = nil) -> URL? {
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: "&=+,")
        return birthdayMessage.addingPercentEncoding(withAllowedCharacters: allowed).flatMap { URL(string: "sms:\(phone ?? "")?&body=\($0)") }
    }
}

/// `GET /calendar/birthday-contact`: the number to message for a birthday, found in your Google contacts.
nonisolated struct BirthdayContact: Decodable, Sendable {
    var phone: String?
    /// The Google account was connected before pm could read contacts.
    var reconnect: Bool?
    var problem: String?
}

nonisolated extension AgendaEntry {
    /// The event, when this line is a birthday.
    var birthday: EventEntry? {
        if case .event(let entry) = self, entry.event.isBirthday { return entry }
        return nil
    }
}
