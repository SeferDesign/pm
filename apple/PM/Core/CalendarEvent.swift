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
    var color: String?
    var videoUrl: String?

    var id: String { key }

    /// The services a link can point at, by host (a subdomain counts: us02web.zoom.us is Zoom). The same list as the web app's `linkService`.
    private static let services: [(name: String, hosts: [String])] = [
        ("Google Meet", ["meet.google.com"]), ("Zoom", ["zoom.us", "zoom.com", "zoomgov.com"]),
        ("Microsoft Teams", ["teams.microsoft.com", "teams.live.com", "teams.cloud.microsoft"]), ("Webex", ["webex.com"]),
        ("GoTo Meeting", ["gotomeet.me", "gotomeeting.com"]), ("Whereby", ["whereby.com"]), ("Jitsi", ["meet.jit.si"]), ("BlueJeans", ["bluejeans.com"]),
        ("Amazon Chime", ["chime.aws"]), ("Slack", ["slack.com"]), ("FaceTime", ["facetime.apple.com"]), ("ClickUp", ["clickup.com"]), ("Notion", ["notion.so", "notion.site"])
    ]

    /// Where a link goes, in a word or two: "Zoom", "Google Meet", "ClickUp"; the host for anything else ("example.com"). Nil when it is not a web link.
    static func service(of link: String) -> String? {
        guard let host = URL(string: link.trimmingCharacters(in: .whitespaces)).flatMap({ url in ["http", "https"].contains(url.scheme?.lowercased() ?? "") ? url.host?.lowercased() : nil }) else { return nil }
        if let found = services.first(where: { service in service.hosts.contains { host == $0 || host.hasSuffix(".\($0)") } }) { return found.name }
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }

    /// Where the call is ("Zoom", "ClickUp"), for an event with a join link: said instead of showing the link itself.
    var joinService: String? { videoUrl.flatMap(Self.service(of:)) }

    /// The location, unless it is only a link (the join button opens that, and `joinService` says where it goes).
    var place: String? {
        guard let location = location?.trimmingCharacters(in: .whitespacesAndNewlines), !location.isEmpty else { return nil }
        return Self.service(of: location) != nil && !location.contains(" ") ? nil : location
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
