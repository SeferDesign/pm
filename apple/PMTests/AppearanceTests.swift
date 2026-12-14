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
