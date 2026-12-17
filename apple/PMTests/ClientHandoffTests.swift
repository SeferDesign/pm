import Foundation
import Testing
@testable import PM

@Suite struct ClientHandoffTests {
    private func decode<T: Decodable>(_ json: String) throws -> T {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(T.self, from: Data(json.utf8))
    }

    @Test func theOverviewListsPausedClientsAndWhetherTheirPauseEnded() throws {
        let notices: WorkflowNotices = try decode(##"{"paused":[{"pause_id":4,"client":{"id":1,"slug":"acme","name":"Acme Co"},"kind":"away","starts_on":"2030-01-01","ends_on":"2030-01-10","handed_to":null,"ended":true}]}"##)
        let pause = try #require(notices.paused?.first)
        #expect([pause.client.name, pause.endsOn, "\(pause.ended)"] == ["Acme Co", "2030-01-10", "true"])
        let none: WorkflowNotices = try decode("{}")
        #expect(none.paused == nil)
    }

    @Test func theRecordOfAPauseKeepsWhatWasDecided() throws {
        let brief: ClientPauseBrief = try decode(##"{"client":{"id":1,"slug":"acme","name":"Acme Co","status":"paused"},"pause":{"id":4,"kind":"handoff","starts_on":"2030-01-01","ends_on":null,"handed_to":"Priya","status":"open","decisions":[{"task_id":7,"action":"drop","until":null,"title":"Old"},{"task_id":8,"action":"hand_over","until":"2030-01-10","title":"Hand"}]}}"##)
        #expect(brief.pause?.handedTo == "Priya")
        #expect(brief.pause?.decisions.map(\.action) == ["drop", "hand_over"])
    }

    @Test func applyingSendsOnlyTheChangesAndTheTickForDrops() throws {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        let body = PauseApply(kind: "handoff", from: "2030-01-01", to: "2030-01-10", handedTo: "Priya", decisions: [PauseDecision(taskId: 7, action: "drop")], confirmDrops: true, setStatus: true, note: PauseNote(title: "T", content: "C"))
        let json = String(decoding: try encoder.encode(body), as: UTF8.self)
        for part in ["\"handed_to\":\"Priya\"", "\"confirm_drops\":true", "\"set_status\":true", "\"task_id\":7", "\"action\":\"drop\""] { #expect(json.contains(part), "\(part) in \(json)") }
    }

    @Test func theAnswersOfApplyingAndResumingDecode() throws {
        let applied: PauseApplied = try decode(##"{"results":[{"task_id":7,"action":"drop","ok":true},{"task_id":8,"action":"snooze","ok":false,"error":"GitHub said no"}],"failed":1,"note":{"id":3,"path":"Acme/Note.md"}}"##)
        #expect(applied.failed == 1 && applied.results.last?.error == "GitHub said no" && applied.note?.id == 3)
        let resumed: PauseResumed = try decode(##"{"woke":[{"task_id":1,"title":"A"}],"skipped":[{"task_id":2,"title":"B","why":"Changed since: left as it is"}],"handed_over":[{"task_id":3,"title":"C","handed_to":"Priya"}],"reopened":[]}"##)
        #expect(resumed.woke.count == 1 && resumed.handedOver.first?.handedTo == "Priya")
    }

    @Test func theDecisionsAreDescribedForTheReviewStep() {
        #expect(HandoffSteps.describe(PauseDecision(taskId: 1, action: "hand_over", until: "2030-01-10"), "Priya").hasPrefix("Handed to Priya, follow up"))
        #expect(HandoffSteps.describe(PauseDecision(taskId: 1, action: "drop"), nil) == "Dropped (closed at its source)")
        #expect(Route.clientPause.sidebarItem == .clients)
    }
}
