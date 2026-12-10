import Foundation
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
}
