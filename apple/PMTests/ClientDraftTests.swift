import Foundation
import SeferUI
import Testing
@testable import PM

struct ClientDraftTests {
    private func client(color: String?) throws -> Client {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let colorJSON = color.map { "\"\($0)\"" } ?? "null"
        return try decoder.decode(Client.self, from: Data(#"{"id":1,"slug":"acme","name":"Acme","color":\#(colorJSON)}"#.utf8))
    }

    @Test func hexColorsAreReadTheWayTheWebReadsThem() {
        #expect(HexColor.normalize("3A7BD5") == "#3a7bd5")
        #expect(HexColor.normalize(" #3a7bd5 ") == "#3a7bd5")
        #expect(HexColor.normalize("#37d") == "#3377dd")
        #expect(HexColor.normalize("#3a7bd") == nil)
        #expect(HexColor.normalize("blue") == nil)
        #expect(HexColor.normalize("") == nil)
        #expect(HexColor.normalize(nil) == nil)
    }

    @Test func aColorFromThePickerBecomesHex() {
        #expect(HexColor.hex(red: 1, green: 0, blue: 0.5) == "#ff0080")
        #expect(HexColor.hex(red: -1, green: 2, blue: 0) == "#00ff00")
    }

    @Test func theWebPaletteIsOffered() {
        #expect(HexColor.palette.count == 16)
        #expect(HexColor.palette.allSatisfy { HexColor.normalize($0.value) == $0.value })
    }

    @Test func theDraftStartsFromTheClientAndSendsNameAndColor() throws {
        var draft = ClientDraft(try client(color: "#019EFF"))
        #expect(draft.name == "Acme")
        #expect(draft.color == "#019eff")
        draft.name = "  Acme Co  "
        draft.color = "#22C55E"
        let data = try JSONEncoder().encode(draft.body())
        let body = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(body["name"] as? String == "Acme Co")
        #expect(body["color"] as? String == "#22c55e")
    }

    @Test func clearingTheColorSendsABlankOne() throws {
        var draft = ClientDraft(try client(color: nil))
        #expect(draft.color == "")
        draft.color = ""
        let data = try JSONEncoder().encode(draft.body())
        let body = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(body["color"] as? String == "")
        draft.name = "  "
        #expect(!draft.isValid())
    }

    @Test func aRhythmIsEditedAsWeekdaysAndSentAsTheAPIKeepsIt() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let found = try decoder.decode(Client.self, from: Data(#"{"id":1,"slug":"acme","name":"Acme","rhythm":[{"day":2},{"day":4,"part":"morning"}]}"#.utf8))
        var draft = ClientDraft(found)
        #expect(draft.rhythm == [2: "", 4: "morning"])
        #expect(ClientDraft.describe(found.rhythm) == "Tuesdays and Thursday mornings")
        draft.rhythm[5] = "afternoon"
        draft.rhythm[2] = nil
        let body = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(draft.body())) as? [String: Any])
        let sent = try #require(body["rhythm"] as? [[String: Any]])
        #expect(sent.map { $0["day"] as? Int } == [4, 5] && sent.map { $0["part"] as? String } == ["morning", "afternoon"])
        // No days chosen sends null, which clears it.
        draft.rhythm = [:]
        let cleared = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(draft.body())) as? [String: Any])
        #expect(cleared["rhythm"] is NSNull)
        #expect(ClientDraft.describe(nil) == "")
    }

    @Test func aRetainerIsTypedAsHoursAndSentAsANumberOrNull() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let found = try decoder.decode(Client.self, from: Data(#"{"id":1,"slug":"acme","name":"Acme","retainer_hours":12.5,"retainer_period":"weekly"}"#.utf8))
        var draft = ClientDraft(found)
        #expect(draft.retainerHours == "12.5" && draft.retainerPeriod == "weekly")
        draft.retainerHours = "20"
        draft.retainerPeriod = "quarterly"
        var body = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(draft.body())) as? [String: Any])
        #expect(body["retainer_hours"] as? Double == 20 && body["retainer_period"] as? String == "quarterly")
        draft.retainerHours = ""
        #expect(draft.isValid())
        body = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(draft.body())) as? [String: Any])
        #expect(body["retainer_hours"] is NSNull)
        draft.retainerHours = "lots"
        #expect(!draft.isValid())
        draft.retainerHours = "7,5"
        #expect(draft.retainerHoursValue == 7.5)
    }

    @Test func aClientsStatusIsKeptAndSent() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        #expect(ClientDraft().status == "active")
        let found = try decoder.decode(Client.self, from: Data(#"{"id":1,"slug":"acme","name":"Acme","status":"paused"}"#.utf8))
        var draft = ClientDraft(found)
        #expect(draft.status == "paused")
        draft.status = "done"
        let body = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(draft.body())) as? [String: Any])
        #expect(body["status"] as? String == "done")
    }
}
