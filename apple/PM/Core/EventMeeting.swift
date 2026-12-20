import Foundation

/// What pm works out of a calendar event that has other people on it: whether it is near enough for a meeting note (or a recording),
/// and what the note starts with (the client, and who was there). The place comes with the event from the API (`place`, matched on
/// the server from the title, the invitation and the guests' email domains).

/// Where an event's note probably belongs, and why (`GET /calendar/events`, `place`).
nonisolated struct EventPlace: Codable, Hashable, Sendable {
    var client: String
    var project: Int?
    var reason: String?
}

nonisolated extension EventGuest {
    /// How the guest is named in a note: their name, else their address.
    var label: String {
        let trimmed = name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return trimmed.isEmpty ? email : trimmed
    }
}

nonisolated extension CalendarEvent {
    /// How far from now an event still offers a meeting note: two days before it starts, two days after it ends.
    static let meetingWindow: TimeInterval = 48 * 3600

    /// Whether to offer a note (and, on the Mac, a recording) for it: it is not all-day, someone other than you is on it, and it is
    /// on now, soon (within 48 hours) or lately over (ended within the last 48 hours).
    func wantsMeetingNote(now: Date = .now) -> Bool {
        guard !allDay, let guests = attendees, !guests.isEmpty,
              let start = start.flatMap(ISO8601DateFormatter.moment), let end = end.flatMap(ISO8601DateFormatter.moment) else { return false }
        return end >= now.addingTimeInterval(-Self.meetingWindow) && start <= now.addingTimeInterval(Self.meetingWindow)
    }
}

/// Who was at a meeting, as the New Meeting note and the recording's Notes.md write them.
nonisolated struct MeetingAttendee: Codable, Hashable, Sendable {
    var name: String?
    var email: String?
}

nonisolated enum MeetingAttendees {
    /// What the Attendees field starts with: the guests' names, else their addresses, apart by commas.
    static func text(_ guests: [EventGuest]) -> String { guests.map(\.label).joined(separator: ", ") }

    /// The names written in the field (`**Attendees:** Dana Lee, sam@example.com`).
    static func names(_ people: [MeetingAttendee]) -> [String] { people.compactMap { $0.name ?? $0.email } }

    /// The people the Attendees field names: apart by commas or semicolons, each "Name", "Name <address>" or an address. A guest of the
    /// event keeps their address when their name or address is left as it was; any other name goes without one.
    static func parse(_ text: String, known: [EventGuest] = []) -> [MeetingAttendee] {
        var people: [MeetingAttendee] = []
        for piece in text.split(whereSeparator: { $0 == "," || $0 == ";" }) {
            let entry = piece.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !entry.isEmpty else { continue }
            if let match = entry.wholeMatch(of: /(.*?)\s*<([^<>\s]+@[^<>\s]+)>/) {
                let name = String(match.1).trimmingCharacters(in: .whitespaces)
                people.append(.init(name: name.isEmpty ? nil : name, email: String(match.2)))
            } else if let guest = known.first(where: { $0.label.caseInsensitiveCompare(entry) == .orderedSame || $0.email.caseInsensitiveCompare(entry) == .orderedSame }) {
                let name = guest.name?.trimmingCharacters(in: .whitespacesAndNewlines)
                people.append(.init(name: name?.isEmpty == false ? name : nil, email: guest.email))
            } else if entry.contains("@"), !entry.contains(where: \.isWhitespace) {
                people.append(.init(name: nil, email: entry))
            } else {
                people.append(.init(name: entry, email: nil))
            }
        }
        return Array(people.prefix(30))
    }
}

/// What the New Meeting page starts with when it is opened from an event.
nonisolated struct MeetingPrefill: Equatable, Sendable {
    var client: String?
    var project: Int?
    var title: String
    /// The event's day, "YYYY-MM-DD".
    var day: String
    var guests: [EventGuest]
    /// Why the client was suggested.
    var reason: String?

    init(event: CalendarEvent, day: String) {
        client = event.place?.client
        project = event.place?.project
        title = event.title
        self.day = day
        guests = event.attendees ?? []
        reason = event.place?.reason
    }
}
