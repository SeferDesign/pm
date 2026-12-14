import SwiftUI
import Testing
@testable import PM

struct AppearanceTests {
    @Test func theSystemIsTheDefault() {
        #expect(AppearanceMode.stored(nil) == .system)
        #expect(AppearanceMode.stored("nonsense") == .system)
        #expect(AppearanceMode.stored("light") == .light)
        #expect(AppearanceMode.stored("dark") == .dark)
    }

    @Test func onlyLightAndDarkForceAScheme() {
        #expect(AppearanceMode.light.colorScheme == .light)
        #expect(AppearanceMode.dark.colorScheme == .dark)
        #expect(AppearanceMode.system.colorScheme == nil)
        #expect(AppearanceMode.allCases.map(\.title) == ["Light", "Dark", "System"])
    }
}

struct LunchSettingsTests {
    private func decode(_ json: String) throws -> LunchSettings {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(LunchSettings.self, from: Data(json.utf8))
    }

    @Test func lunchIsReadFromThePlanningSettingsAndDefaultsWhenAnOlderServerLeavesItOut() throws {
        let set = try decode(#"{"lunch_minutes":45,"lunch_start":"11:00","lunch_end":"13:30","work_start":"08:00"}"#)
        #expect(set.lunchMinutes == 45)
        #expect(Clock.minutes(set.lunchStart) == 660)
        #expect(Clock.minutes(set.lunchEnd) == 810)
        let none = try decode("{}")
        #expect(none == LunchSettings())
        #expect(none.lunchMinutes == 30 && none.lunchStart == "10:00" && none.lunchEnd == "14:00")
    }

    @Test func onlyLunchIsSentWhenItIsChanged() throws {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        var lunch = LunchSettings()
        lunch.lunchMinutes = 0
        let json = try #require(String(data: encoder.encode(lunch), encoding: .utf8))
        #expect(json.contains("\"lunch_minutes\":0") && json.contains("lunch_start") && json.contains("lunch_end"))
        #expect(!json.contains("work_start"))
    }
}

struct OpenAppsTests {
    @Test func theTerminalAndEditorAreReadFromThePreferencesAndStartAsRexAndZed() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let saved = try decoder.decode(OpenApps.self, from: Data(#"{"collapsed_sections":["system"],"terminal_app":"ghostty","editor_app":"vscode"}"#.utf8))
        #expect([saved.terminalApp, saved.editorApp] == ["ghostty", "vscode"])
        #expect([OpenApps().terminalApp, OpenApps().editorApp] == ["rex", "zed"])
        #expect(OpenApps.terminals.map(\.id) == ["rex", "ghostty", "iterm", "terminal"])
        #expect(OpenApps.editors.map(\.id) == ["zed", "vscode"])
    }
}
