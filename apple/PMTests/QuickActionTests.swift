import Foundation
import Testing
@testable import PM

/// The Home Screen actions in Info.plist: each is a type the app knows, and opens where its title says.
struct QuickActionTests {
    @Test func everyActionInThePlistIsKnown() throws {
        let items = try #require(Bundle.main.object(forInfoDictionaryKey: "UIApplicationShortcutItems") as? [[String: Any]])
        let types = items.compactMap { $0["UIApplicationShortcutItemType"] as? String }
        #expect(types == QuickAction.allCases.map(\.rawValue))
    }

    @Test @MainActor func theRouterOpensWhatEachActionNames() {
        let router = AppRouter()
        router.handle(QuickAction.planDay.url)
        #expect(router.route == .plan && router.planRequest?.kind == "day")
        router.handle(QuickAction.today.url)
        #expect(router.route == .today)
        #if !os(macOS)
        router.handle(QuickAction.newTask.url)
        #expect(router.showNewTask && router.newTaskText.isEmpty)
        #endif
        #expect(QuickAction(type: "nope") == nil)
    }
}
