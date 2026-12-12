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
        #expect(WhatsNextIntent.sentence(for: []) == "Nothing is overdue, or planned or due today or tomorrow.")
        #expect(WhatsNextIntent.sentence(for: [try task(1, "Fix DNS")]) == "1 task: Fix DNS.")
        #expect(WhatsNextIntent.sentence(for: [try task(1, "A"), try task(2, "B"), try task(3, "C")]) == "3 tasks: A, B and C.")
        let many = try (1...8).map { try task($0, "T\($0)") }
        #expect(WhatsNextIntent.sentence(for: many) == "8 tasks: T1, T2, T3, T4 and T5, and 3 more.")
    }

    @Test func aTaskEntityShowsItsKeyAndProject() throws {
        let entity = TaskEntity(try task(7, "Move DNS"))
        #expect(entity.id == 7 && entity.title == "Move DNS" && entity.detail == "SDC-1 · Site")
        #expect(TaskEntity(try task(8, "Loose", project: nil, key: nil)).detail == "")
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

    @Test func aSnapshotSurvivesBeingSavedAndRead() throws {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let original = WidgetSnapshot(updatedAt: Date(timeIntervalSince1970: 1_800_000_000), overdueCount: 2, items: WidgetSnapshot.sample.items)
        #expect(try decoder.decode(WidgetSnapshot.self, from: encoder.encode(original)) == original)
    }
}
