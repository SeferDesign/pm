import Foundation
import Testing
@testable import PM

struct EventMeetingTests {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    private let formatter: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private func event(startsIn hours: Double, lasts: Double = 1, allDay: Bool = false, guests: [EventGuest]? = [EventGuest(email: "dana@example.com", name: "Dana Lee")]) -> CalendarEvent {
        let start = now.addingTimeInterval(hours * 3600), end = start.addingTimeInterval(lasts * 3600)
        return CalendarEvent(key: "k", title: "Weekly check-in", allDay: allDay, days: ["2026-12-14"], startLocal: "2026-12-14T09:30", endLocal: "2026-12-14T10:30",
                             attendees: guests, start: formatter.string(from: start), end: formatter.string(from: end))
    }

    @Test func offersANoteForAMeetingWithOtherPeopleNearNow() {
        #expect(event(startsIn: 1).wantsMeetingNote(now: now))
        #expect(event(startsIn: -1).wantsMeetingNote(now: now))
        #expect(event(startsIn: 47).wantsMeetingNote(now: now))
        #expect(event(startsIn: -46).wantsMeetingNote(now: now))
    }

    @Test func notForOneFarOffOrLongOver() {
        #expect(!event(startsIn: 49).wantsMeetingNote(now: now))
        #expect(!event(startsIn: -50).wantsMeetingNote(now: now))
    }

    @Test func notForAllDayEventsOrOnesWithoutGuests() {
        #expect(!event(startsIn: 1, allDay: true).wantsMeetingNote(now: now))
        #expect(!event(startsIn: 1, guests: []).wantsMeetingNote(now: now))
        #expect(!event(startsIn: 1, guests: nil).wantsMeetingNote(now: now))
    }

    @Test func notWithoutTimes() {
        var open = event(startsIn: 1)
        open.start = nil
        #expect(!open.wantsMeetingNote(now: now))
    }

    @Test func readsAPlaceFromTheAPI() throws {
        let json = #"{"key":"k","title":"Check-in","all_day":false,"days":["2026-12-14"],"start_local":"2026-12-14T09:30","end_local":"2026-12-14T10:30","start":"2026-12-14T09:30:00.000Z","end":"2026-12-14T10:30:00.000Z","place":{"client":"lumen-health","project":5,"reason":"A guest's email is at lumenhealth.example"}}"#
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let decoded = try decoder.decode(CalendarEvent.self, from: Data(json.utf8))
        #expect(decoded.place == EventPlace(client: "lumen-health", project: 5, reason: "A guest's email is at lumenhealth.example"))
        #expect(decoded.start == "2026-12-14T09:30:00.000Z")
    }

    @Test func prefillsTheClientTitleDayAndGuests() {
        var meeting = event(startsIn: 1)
        meeting.place = EventPlace(client: "lumen-health", project: nil, reason: "“Lumen” is in the title")
        let prefill = MeetingPrefill(event: meeting, day: "2026-12-14")
        #expect(prefill.client == "lumen-health")
        #expect(prefill.title == "Weekly check-in")
        #expect(prefill.day == "2026-12-14")
        #expect(MeetingAttendees.text(prefill.guests) == "Dana Lee")
        #expect(prefill.reason == "“Lumen” is in the title")
    }

    @Test func writesGuestsByNameElseAddress() {
        let guests = [EventGuest(email: "dana@example.com", name: "Dana Lee"), EventGuest(email: "sam@example.com", name: nil), EventGuest(email: "kim@example.com", name: " ")]
        #expect(MeetingAttendees.text(guests) == "Dana Lee, sam@example.com, kim@example.com")
    }

    @Test func parsesTheAttendeesField() {
        let guests = [EventGuest(email: "dana@example.com", name: "Dana Lee"), EventGuest(email: "sam@example.com", name: nil)]
        let people = MeetingAttendees.parse("Dana Lee, sam@example.com; Robin Fox, Pat <pat@example.com>, lee@example.com,  ,", known: guests)
        #expect(people == [
            .init(name: "Dana Lee", email: "dana@example.com"),
            .init(name: nil, email: "sam@example.com"),
            .init(name: "Robin Fox", email: nil),
            .init(name: "Pat", email: "pat@example.com"),
            .init(name: nil, email: "lee@example.com")
        ])
        #expect(MeetingAttendees.names(people) == ["Dana Lee", "sam@example.com", "Robin Fox", "Pat", "lee@example.com"])
        #expect(MeetingAttendees.parse("").isEmpty)
    }
}
