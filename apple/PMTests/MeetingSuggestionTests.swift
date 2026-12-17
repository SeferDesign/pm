#if os(macOS)
import Foundation
import Testing
@testable import PM

struct MeetingSuggestionTests {
    private func meeting(_ title: String, in minutes: Double = 3, long: Double = 30, text: String? = nil, guests: [String] = [], now: Date = Date(timeIntervalSince1970: 1_800_000_000)) -> CalendarMeeting {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return CalendarMeeting(key: "k-\(title)", title: title, start: formatter.string(from: now.addingTimeInterval(minutes * 60)),
                               end: formatter.string(from: now.addingTimeInterval((minutes + long) * 60)), videoUrl: "https://meet.google.com/a-b-c",
                               provider: "Google Meet", attendees: guests.map { .init(email: $0, name: nil) }, description: text, calendar: nil)
    }

    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func client(_ id: Int, _ slug: String, _ name: String, done: Bool = false) -> Client {
        Client(id: id, slug: slug, name: name, status: done ? "done" : "active")
    }

    private func project(_ id: Int, _ name: String, of client: Client) -> Project {
        Project(id: id, slug: name.lowercased(), name: name, clientId: client.id, clientSlug: client.slug, clientName: client.name)
    }

    // MARK: Timing

    @Test func aMeetingIsDueFromTheLeadUntilTenMinutesIn() {
        let meetings = [meeting("Soon", in: 2), meeting("Later", in: 9), meeting("Begun", in: -4), meeting("Long gone", in: -12, long: 60)]
        let due = MeetingTiming.due(meetings, now: now, lead: 180, handled: [])
        #expect(due.map(\.title) == ["Begun", "Soon"])
    }

    @Test func aFinishedOrHandledMeetingIsNotDue() {
        let over = meeting("Over", in: -8, long: 5)
        let done = meeting("Done", in: 1)
        #expect(MeetingTiming.due([over, done], now: now, lead: 180, handled: [done.key]).isEmpty)
    }

    @Test func theStartIsSaidInPlainWords() {
        #expect(MeetingTiming.phrase(meeting("A", in: 2.2), now: now) == "Starts in 3 min")
        #expect(MeetingTiming.phrase(meeting("A", in: 0.5), now: now) == "Starts now")
        #expect(MeetingTiming.phrase(meeting("A", in: -3), now: now) == "Started 3 min ago")
    }

    // MARK: Matching

    @Test func aClientInTheTitleIsTheClient() {
        let acme = client(1, "acme-co", "Acme Co")
        let other = client(2, "birch", "Birch")
        let place = MeetingMatcher.place(for: meeting("Acme Co weekly sync"), clients: [acme, other], projects: [])
        #expect(place?.client == "acme-co")
        #expect(place?.project == nil)
        #expect(place?.reason == "“Acme Co” is in the title")
    }

    @Test func aProjectInTheTitleGivesItsClientToo() {
        let acme = client(1, "acme-co", "Acme Co")
        let site = project(10, "Website refresh", of: acme)
        let app = project(11, "Mobile app", of: acme)
        let place = MeetingMatcher.place(for: meeting("Website refresh: kickoff"), clients: [acme], projects: [site, app])
        #expect(place == MeetingPlace(client: "acme-co", project: 10, reason: "“Website refresh” is in the title"))
    }

    @Test func aGuestsCompanyEmailNamesTheClientButAPersonalOneDoesNot() {
        let acme = client(1, "acme-co", "Acme Co")
        let gmail = client(2, "gmail-fans", "Gmail Fans")
        let found = MeetingMatcher.place(for: meeting("Catch up", guests: ["dana@acme.example", "me@gmail.com"]), clients: [acme, gmail], projects: [])
        #expect(found?.client == "acme-co")
        #expect(found?.reason == "A guest's email is at acme.example")
        #expect(MeetingMatcher.place(for: meeting("Catch up", guests: ["me@gmail.com"]), clients: [gmail], projects: []) == nil)
    }

    @Test func theInvitationsTextCountsLessThanTheTitle() {
        let acme = client(1, "acme-co", "Acme Co")
        let birch = client(2, "birch", "Birch")
        // Birch is in the title and Acme only in the text: Birch wins. Text alone (3) is too little to choose.
        #expect(MeetingMatcher.place(for: meeting("Birch check-in", text: "Also covering Acme Co"), clients: [acme, birch], projects: [])?.client == "birch")
        #expect(MeetingMatcher.place(for: meeting("Check-in", text: "About Acme Co"), clients: [acme], projects: []) == nil)
    }

    @Test func twoEquallyLikelyClientsGiveNoAnswer() {
        let acme = client(1, "acme-co", "Acme Co")
        let birch = client(2, "birch", "Birch")
        #expect(MeetingMatcher.place(for: meeting("Acme Co and Birch"), clients: [acme, birch], projects: []) == nil)
    }

    @Test func aDoneClientIsNeverSuggested() {
        #expect(MeetingMatcher.place(for: meeting("Acme Co sync"), clients: [client(1, "acme-co", "Acme Co", done: true)], projects: []) == nil)
    }

    @Test func aNameIsMatchedAsWholeWordsNotInsideOthers() {
        let ace = client(1, "ace", "Ace")
        #expect(MeetingMatcher.place(for: meeting("Palace tour"), clients: [ace], projects: []) == nil)
        #expect(MeetingMatcher.place(for: meeting("Ace: tour"), clients: [ace], projects: [])?.client == "ace")
    }

    // MARK: The model's answer

    @Test func theModelsAnswerIsCheckedAgainstWhatExists() {
        let acme = client(1, "acme-co", "Acme Co")
        let site = project(10, "Website", of: acme)
        let answer = { (client: String, project: Int) in MeetingPlaceAnswer(client: client, project: project, reason: " because ") }
        #expect(MeetingPlaceModel.checked(answer("acme-co", 10), clients: [acme], projects: [site]) == MeetingPlace(client: "acme-co", project: 10, reason: "because"))
        #expect(MeetingPlaceModel.checked(answer("", 10), clients: [acme], projects: [site])?.client == "acme-co")
        #expect(MeetingPlaceModel.checked(answer("acme-co", 99), clients: [acme], projects: [site])?.project == nil)
        #expect(MeetingPlaceModel.checked(answer("made-up", 0), clients: [acme], projects: [site]) == nil)
        #expect(MeetingPlaceModel.checked(answer("", 0), clients: [acme], projects: [site]) == nil)
        // A project of another client than the one named is not trusted.
        let birch = client(2, "birch", "Birch")
        #expect(MeetingPlaceModel.checked(answer("birch", 10), clients: [acme, birch], projects: [site])?.project == nil)
    }
}
#endif
