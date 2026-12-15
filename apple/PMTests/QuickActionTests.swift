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

/// Needs My Attention: listed after Today only while something needs you (or while it is open), and decoded as the server answers it.
struct AttentionRouteTests {
    @Test func theSidebarListsItAfterTodayOnlyWhenThereIsSomething() {
        #expect(Route.work(needsAttention: false, selected: .today) == [.today, .inProgress, .upcoming])
        #expect(Route.work(needsAttention: true, selected: .today) == [.today, .attention, .inProgress, .upcoming])
        // On its own page it stays listed, so the page does not vanish from under you.
        #expect(Route.work(needsAttention: false, selected: .attention) == [.today, .attention, .inProgress, .upcoming])
        // The Go menu's numbers do not shift as it comes and goes.
        #expect(!Route.sidebarOrder.contains(.attention))
    }

    @Test func theAnswerHoldsTasksAndReviewRequestsBySection() throws {
        let json = """
        {"count": 2, "sections": [
          {"key": "reviews", "title": "Review requested", "items": [
            {"kind": "review_request", "key": "review:acme/site#12", "request": {"repo": "acme/site", "number": 12, "title": "Add the footer", "url": "https://github.com/acme/site/pull/12", "author": "dana", "draft": false}}]},
          {"key": "overdue", "title": "Overdue", "items": [
            {"kind": "task", "key": "task:7", "task": {"id": 7, "title": "Fix the table", "state": "open", "kind": "issue", "source": "linear", "focus": false}}]}
        ]}
        """
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let attention = try decoder.decode(Attention.self, from: Data(json.utf8))
        #expect(attention.count == 2)
        #expect(attention.sections.map(\.key) == ["reviews", "overdue"])
        #expect(attention.sections[0].requests.map(\.id) == ["acme/site#12"])
        #expect(attention.tasks.map(\.id) == [7])
        #expect(attention.tasks(in: "overdue").count == 1 && attention.tasks(in: "agents").isEmpty)
    }
}
