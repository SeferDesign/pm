import Foundation
import Testing
@testable import PM

@Suite struct MeetingFollowUpTests {
    private func decode<T: Decodable>(_ json: String) throws -> T {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(T.self, from: Data(json.utf8))
    }

    @Test func theOverviewSaysHowManyMeetingsWaitAndWhich() throws {
        let notices: WorkflowNotices = try decode(##"{"follow_ups":{"count":2,"notes":[{"id":7,"title":"Kickoff"},{"id":5,"title":"Standup"}]}}"##)
        #expect(notices.followUps?.count == 2)
        #expect(notices.followUps?.notes.first?.title == "Kickoff")
        // An older server says nothing, and that is fine.
        let none: WorkflowNotices = try decode("{}")
        #expect(none.followUps == nil)
    }

    @Test func suggestionsCarryTheHintsTheNoteGave() throws {
        let answer: NoteSuggestion = try decode(##"{"id":1,"status":"done","note_id":7,"project":null,"tasks":[{"title":"Send the quote","body":"","due_date":"2030-06-14"},{"title":"Get the logos","body":"","waiting_on":"Dana"},{"title":"Plain","body":""}]}"##)
        #expect(answer.tasks[0].dueDate == "2030-06-14")
        #expect(answer.tasks[1].waitingOn == "Dana")
        #expect(answer.tasks[2].dueDate == nil && answer.tasks[2].waitingOn == nil)
    }

    @Test func aWaitingHoldIsSentWithItsFollowUpDay() throws {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        let body = String(decoding: try encoder.encode(WaitingBody(waitingOn: "Dana", followUpOn: "2030-06-20")), as: UTF8.self)
        #expect(body.contains("\"waiting_on\":\"Dana\"") && body.contains("\"follow_up_on\":\"2030-06-20\"") && body.contains("\"status\":\"waiting\""))
    }

    @Test func aNoteSaysWhetherItsFollowUpWaits() throws {
        let note: PMNote = try decode(##"{"id":3,"path":"a.md","title":"Kickoff","version":1,"follow_up":"pending"}"##)
        #expect(note.followUp == "pending")
    }
}
