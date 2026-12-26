import Foundation
import Testing
@testable import PM

struct IntentTests {
    private func task(_ id: Int, _ title: String, project: String? = "Site", key: String? = "SDC-1") throws -> PMTask {
        let json = #"{"id":\#(id),"title":"\#(title)","source":"linear","state":"open","focus":false,"external_id":\#(key.map { "\"\($0)\"" } ?? "null"),"project_name":\#(project.map { "\"\($0)\"" } ?? "null")}"#
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(PMTask.self, from: Data(json.utf8))
    }

    @Test func whatsNextSaysHowManyAndNamesAtMostFive() throws {
        #expect(WhatsNextIntent.sentence(for: []) == "Nothing overdue or due by tomorrow.")
        #expect(WhatsNextIntent.sentence(for: [try task(1, "Fix DNS")]) == "1 task: Fix DNS.")
        #expect(WhatsNextIntent.sentence(for: [try task(1, "A"), try task(2, "B"), try task(3, "C")]) == "3 tasks: A, B and C.")
        let many = try (1...8).map { try task($0, "T\($0)") }
        #expect(WhatsNextIntent.sentence(for: many) == "8 tasks: T1, T2, T3, T4 and T5, and 3 more.")
    }

    @Test func aTaskEntityShowsItsKeyAndProject() throws {
        let entity = TaskEntity(try task(7, "Move DNS"))
        #expect(entity.id == 7 && entity.title == "Move DNS" && entity.detail == "SDC-1, Site")
        #expect(TaskEntity(try task(8, "Loose", project: nil, key: nil)).detail == "")
    }
}

struct NextTaskTests {
    private func task(_ id: Int, due: String? = nil, planned: String? = nil, state: String = "open", kind: String = "issue", thread: String? = nil,
                      checks: String? = nil, review: String? = nil, threads: Int = 0, mergeable: String? = nil) throws -> PMTask {
        func quoted(_ value: String?) -> String { value.map { "\"\($0)\"" } ?? "null" }
        let status = kind == "pr" ? #","pr_status":{"checks":\#(quoted(checks)),"review":\#(quoted(review)),"mergeable":\#(quoted(mergeable)),"threads":\#(threads)}"# : ""
        let json = #"{"id":\#(id),"title":"T\#(id)","source":"github","state":"\#(state)","kind":"\#(kind)","focus":false,"due_date":\#(quoted(due)),"planned_for":\#(quoted(planned)),"thread_status":\#(quoted(thread)),"project_name":"Site"\#(status)}"#
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(PMTask.self, from: Data(json.utf8))
    }

    @Test func theNextTaskIsTheEarliestOneNothingIsWorkingOn() throws {
        let tasks = [try task(1, due: "2026-12-01", kind: "pr"), try task(2, due: "2026-12-02", thread: "working"), try task(3, due: "2026-12-12", planned: "2026-12-10"),
                     try task(4, due: "2026-12-11"), try task(5, due: "2026-12-01", state: "done"), try task(6, due: "2027-01-01"), try task(7, due: "2026-12-03", thread: "needs_you")]
        #expect(NextTask.pick(tasks, today: "2026-12-10")?.id == 3)
        #expect(NextTask.pick(Array(tasks.prefix(2)), today: "2026-12-10") == nil)
        #expect(NextTask.pick([], today: "2026-12-10") == nil)
    }

    @Test func aPullRequestNeedsAttentionWhenSomethingIsWrongWithIt() throws {
        #expect(PullRequestList.needsAttention(try task(1, kind: "pr", checks: "failing")))
        #expect(PullRequestList.needsAttention(try task(1, kind: "pr", review: "changes_requested")))
        #expect(PullRequestList.needsAttention(try task(1, kind: "pr", threads: 2)))
        #expect(PullRequestList.needsAttention(try task(1, kind: "pr", mergeable: "conflicting")))
        #expect(!PullRequestList.needsAttention(try task(1, kind: "pr", checks: "passing", review: "approved")))
        #expect(!PullRequestList.needsAttention(try task(1)))
        #expect(PullRequestList.problem(try task(1, kind: "pr", checks: "failing", threads: 2)) == "CI failing, 2 open comments")
    }

    @Test func openPullRequestsListTheOnesThatNeedAttentionFirstAndLeaveOtherTasksOut() throws {
        let found = [try task(1, kind: "pr", checks: "passing"), try task(2), try task(3, kind: "pr", checks: "failing"), try task(4, state: "done", kind: "pr")]
        #expect(PullRequestList.open(found).map(\.id) == [3, 1])
        #expect(PullRequestsWaitingIntent.sentence([]) == "No pull requests are open.")
        #expect(PullRequestsWaitingIntent.sentence(PullRequestList.open(found)) == "2 pull requests are open; 1 needs attention.")
        #expect(PullRequestsWaitingIntent.sentence([found[0]]) == "1 pull request is open; none need anything.")
    }

    @Test func theMenuBarCountsWhatNeedsYou() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let json = #"{"counts":{"open":3,"active":2,"focus":1},"projects":[],"focus":[],"active":[],"agents":[{"id":1,"title":"A","source":"linear","state":"active","focus":false,"thread_status":"needs_you"},{"id":2,"title":"B","source":"linear","state":"active","focus":false,"thread_status":"working"}],"sync":[],"agent":{"online":true}}"#
        let overview = try decoder.decode(Overview.self, from: Data(json.utf8))
        let summary = AttentionSummary(overview: overview, pullRequests: [try task(3, kind: "pr", checks: "failing"), try task(4, kind: "pr")])
        #expect(summary == AttentionSummary(waitingAgents: 1, runningAgents: 1, pullRequestsNeedingAttention: 1, pullRequestsOpen: 2))
        #expect(summary.count == 2)
        #expect(summary.text == "2 need you, 1 agent running")
        #expect(AttentionSummary(overview: nil, pullRequests: []).text == nil)
        #expect(NextTask.current(overview: overview, today: [])?.task.id == 2)
    }
}

#if os(macOS)
struct MenuBarTasksTests {
    private func overview(_ json: String) throws -> Overview {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(Overview.self, from: Data(json.utf8))
    }

    @Test func theMenuListsWaitingAgentsFirstAndNoTaskTwice() throws {
        let task = { (id: Int, title: String, thread: String?) in
            #"{"id":\#(id),"title":"\#(title)","source":"linear","state":"active","focus":true,"external_id":"SDC-\#(id)","thread_status":\#(thread.map { "\"\($0)\"" } ?? "null")}"#
        }
        let found = try overview(#"{"counts":{"open":3,"active":2,"focus":1},"projects":[],"focus":[\#(task(1, "Fix DNS", nil)),\#(task(2, "Send quote", "needs_you"))],"active":[\#(task(2, "Send quote", "needs_you")),\#(task(3, "Logo", "working"))],"sync":[],"agent":{"online":true}}"#)
        let lists = MenuBarTasks.lists(found)
        #expect(lists.waiting.map(\.id) == [2])
        #expect(lists.next.map(\.id) == [3, 1])
        #expect(MenuBarTasks.label(lists.waiting[0]) == "SDC-2  Send quote")
        #expect(MenuBarTasks.lists(nil).waiting.isEmpty)
    }
}
#endif

struct WidgetSnapshotTests {
    private func task(_ id: Int, _ title: String, due: String?, thread: String? = nil) throws -> PMTask {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let json = #"{"id":\#(id),"title":"\#(title)","source":"linear","state":"open","focus":false,"due_date":\#(due.map { "\"\($0)\"" } ?? "null"),"thread_status":\#(thread.map { "\"\($0)\"" } ?? "null"),"project_name":"Site"}"#
        return try decoder.decode(PMTask.self, from: Data(json.utf8))
    }

    @Test func theWidgetListsOverdueFirstAndFlagsAgentsWaiting() throws {
        let tasks = [try task(1, "Today thing", due: "2026-12-12", thread: "needs_you"), try task(2, "Late thing", due: "2026-12-01"), try task(3, "Far off", due: "2027-02-01")]
        let snapshot = WidgetSnapshot.make(from: tasks, now: Date(timeIntervalSince1970: 0), today: "2026-12-12")
        #expect(snapshot.items.map(\.id) == [2, 1])
        #expect(snapshot.overdueCount == 1)
        #expect(snapshot.items[0].overdue && !snapshot.items[1].overdue)
        #expect(snapshot.items[1].agentWaiting)
    }

    @Test func theSnapshotCarriesTodaysPlanAndTheOpenPullRequests() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let pull = { (id: Int, checks: String) in
            try decoder.decode(PMTask.self, from: Data(#"{"id":\#(id),"title":"PR\#(id)","source":"github","state":"active","kind":"pr","focus":false,"project_name":"Site","pr_status":{"checks":"\#(checks)"}}"#.utf8))
        }
        let block = try decoder.decode(PlanBlock.self, from: Data(#"{"id":"b1","title":"Site work","start_local":"2026-12-12T09:30","end_local":"2026-12-12T11:00","minutes":90,"on_calendar":false}"#.utf8))
        let snapshot = WidgetSnapshot.make(from: [], plan: [block], pullRequests: [try pull(1, "passing"), try pull(2, "failing")], now: Date(timeIntervalSince1970: 0), today: "2026-12-12")
        #expect(snapshot.pullRequests?.waiting == 2 && snapshot.pullRequests?.needAttention == 1)
        #expect(snapshot.pullRequests?.items.map(\.id) == [2, 1])
        #expect(snapshot.pullRequests?.items.first?.problem == "CI failing")
        #expect(snapshot.upcomingPlan(now: "2026-12-12T10:00").map(\.title) == ["Site work"])
        #expect(snapshot.upcomingPlan(now: "2026-12-12T11:00").isEmpty)
    }

    @Test func theSnapshotListsNeedsMeByReason() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let json = #"{"count":2,"sections":[{"key":"agents","title":"Agents waiting on you","items":[{"kind":"task","key":"task:1","task":{"id":1,"title":"Fix DNS","source":"linear","state":"open","focus":false,"project_name":"Site"}}]},{"key":"reviews","title":"Review requested","items":[{"kind":"review_request","key":"review:acme/shop#8","request":{"repo":"acme/shop","number":8,"title":"Faster checkout","url":"https://example.com/8"}}]}]}"#
        let attention = try decoder.decode(Attention.self, from: Data(json.utf8))
        let needs = try #require(WidgetSnapshot.make(from: [], attention: attention).needsMe)
        #expect(needs.count == 2)
        #expect(needs.reasons.map(\.key) == ["agents", "reviews"])
        #expect(needs.items.map(\.taskID) == [1, nil])
        #expect(needs.items.map(\.context) == ["Site", "acme/shop"])
        // Not read yet is not the same as nothing waiting.
        #expect(WidgetSnapshot.make(from: []).needsMe == nil)
        #expect(WidgetSnapshot.make(from: [], attention: .empty).needsMe?.count == 0)
    }

    @Test func aSnapshotAnOlderAppWroteStillReads() throws {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let old = #"{"updatedAt":"2026-12-12T08:00:00Z","overdueCount":1,"items":[]}"#
        let snapshot = try decoder.decode(WidgetSnapshot.self, from: Data(old.utf8))
        #expect(snapshot.plan == nil && snapshot.pullRequests == nil && snapshot.needsMe == nil && snapshot.overdueCount == 1)
    }

    @Test func aSnapshotSurvivesBeingSavedAndRead() throws {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let original = WidgetSnapshot(updatedAt: Date(timeIntervalSince1970: 1_800_000_000), overdueCount: 2, items: WidgetSnapshot.sample.items)
        #expect(try decoder.decode(WidgetSnapshot.self, from: encoder.encode(original)) == original)
    }
}
