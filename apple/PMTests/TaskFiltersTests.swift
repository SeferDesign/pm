import Foundation
import Testing
@testable import PM

/// SDC-229: the Tasks screen's filters, sort and saved views.
struct TaskFiltersTests {
    private let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return decoder
    }()

    @Test func noFiltersAskForOpenTasksAndNothingMore() {
        let filters = TaskFilters()
        #expect(!filters.isSet)
        #expect(filters.parameters(today: "2026-12-17") == ["state": "open", "limit": "500", "today": "2026-12-17"])
    }

    @Test func eachFilterIsAskedForByTheServersOwnName() {
        var filters = TaskFilters()
        filters.client = "acme"
        filters.project = "7"
        filters.due = "overdue"
        filters.priority = "urgent"
        filters.assignee = "Dana"
        filters.unplanned = true
        filters.sort = "priority"
        filters.query = " checkout "
        let found = filters.parameters(today: "2026-12-17")
        #expect(found["client"] == "acme" && found["project"] == "7" && found["due"] == "overdue" && found["priority"] == "urgent")
        #expect(found["assignee"] == "Dana" && found["unplanned"] == "true" && found["sort"] == "priority" && found["q"] == "checkout")
        #expect(found["state"] == "open" && found["hold"] == nil)
        #expect(filters.count == 6)
    }

    @Test func waitingIsAMarkOnOpenTasks() {
        var filters = TaskFilters()
        filters.state = "waiting"
        let found = filters.parameters(today: "2026-12-17")
        #expect(found["state"] == "open" && found["hold"] == "waiting")
    }

    @Test func aSavedViewKeepsOnlyWhatIsSetAndComesBackTheSame() {
        var filters = TaskFilters()
        filters.state = "active"
        filters.due = "week"
        filters.focusOnly = true
        filters.sort = "due"
        #expect(filters.saved == ["state": "active", "due": "week", "focus": "true", "sort": "due"])
        let back = TaskFilters(saved: filters.saved)
        #expect(back == filters)
        let view = SavedTaskView(id: "a1", name: "This week", filters: filters.saved)
        #expect(back.matches(view))
        #expect(!TaskFilters().matches(view))
    }

    @Test func aViewFromTheWebReadsInEveryFilter() {
        let web = ["q": "dns", "client": "acme", "project": "3", "source": "linear", "state": "done", "stale": "true", "priority": "none", "assignee": "none", "unplanned": "true"]
        let filters = TaskFilters(saved: web)
        #expect([filters.query, filters.client, filters.project, filters.source, filters.state, filters.priority, filters.assignee] == ["dns", "acme", "3", "linear", "done", "none", "none"])
        #expect(filters.staleOnly && filters.unplanned && !filters.focusOnly)
        #expect(filters.saved == web)
    }

    @Test @MainActor func aViewHasAPageThatChoosingTasksLeaves() {
        let router = AppRouter()
        router.handle(URL(string: "seferpm://view/a1")!)
        #expect(router.route == .tasks && router.taskViewID == "a1")
        router.show(.today)
        #expect(router.taskViewID == "a1", "the iPhone's More tab keeps the page it has")
        router.show(.tasks)
        #expect(router.taskViewID == nil)
        #expect(WebLink.appURL(for: URL(string: "https://pm.example.com/tasks/views/a1")!, webURLs: ["https://pm.example.com"])?.absoluteString == "seferpm://view/a1")
    }

    @Test @MainActor func aViewSetToHideLeavesTheSidebarOnlyWhileEmptyAndNotOpen() {
        let session = AppSession()
        session.savedViews = [SavedTaskView(id: "a", name: "Empty", filters: [:], hideWhenEmpty: true),
                              SavedTaskView(id: "b", name: "Full", filters: [:], hideWhenEmpty: true),
                              SavedTaskView(id: "c", name: "Kept", filters: [:]),
                              SavedTaskView(id: "d", name: "Not counted", filters: [:], hideWhenEmpty: true)]
        session.viewCounts = ["a": 0, "b": 2, "c": 0]
        #expect(session.listedViews(open: nil).map(\.id) == ["b", "c", "d"])
        #expect(session.listedViews(open: "a").map(\.id) == ["a", "b", "c", "d"])
        #expect(WebLink.appURL(for: URL(string: "https://pm.example.com/tasks/views")!, webURLs: ["https://pm.example.com"])?.absoluteString == "seferpm://taskViews")
    }

    @Test func preferencesCarryTheSavedViews() throws {
        let none = try decoder.decode(TaskPreviewPreferences.self, from: Data(#"{"collapsed_sections":[]}"#.utf8))
        #expect(none.savedViews == nil)
        let saved = try decoder.decode(TaskPreviewPreferences.self, from: Data(#"{"saved_views":[{"id":"od1","name":"Overdue for Dana","filters":{"due":"overdue","assignee":"Dana","sort":"priority"}}]}"#.utf8))
        #expect(saved.savedViews?.map(\.name) == ["Overdue for Dana"])
        #expect(saved.savedViews?.first?.filters["assignee"] == "Dana")
    }

    @Test func assigneesComeWithHowManyTasksEachHas() throws {
        let people = try decoder.decode([TaskAssignee].self, from: Data(#"[{"name":"Dana","count":3},{"name":"Sam","count":2}]"#.utf8))
        #expect(people.map(\.id) == ["Dana", "Sam"] && people.first?.count == 3)
    }
}
