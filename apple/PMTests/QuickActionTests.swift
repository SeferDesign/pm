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

    @Test @MainActor func choosingThePageYouAreOnGoesBackToItsTop() {
        let router = AppRouter()
        router.show(.projects)
        router.path = [.project("acme/site"), .task(4)]
        router.show(.projects)
        #expect(router.route == .projects && router.path.isEmpty)
        // Another page still drops what was pushed, as before.
        router.path = [.client("acme")]
        router.show(.today)
        #expect(router.route == .today && router.path.isEmpty)
    }
}

/// Needs My Attention: listed after Today only while something is overdue or in review (or while it is open).
struct AttentionRouteTests {
    @Test func theSidebarListsItAfterTodayOnlyWhenThereIsSomething() {
        #expect(Route.work(needsAttention: false, selected: .today) == [.today, .upcoming, .inProgress])
        #expect(Route.work(needsAttention: true, selected: .today) == [.today, .attention, .upcoming, .inProgress])
        // On its own page it stays listed, so the page does not vanish from under you.
        #expect(Route.work(needsAttention: false, selected: .attention) == [.today, .attention, .upcoming, .inProgress])
        // The Go menu's numbers do not shift as it comes and goes.
        #expect(!Route.sidebarOrder.contains(.attention))
    }
}
