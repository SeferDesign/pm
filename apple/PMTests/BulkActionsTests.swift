import Foundation
import Testing
@testable import PM

struct BulkActionsTests {
    private var decoder: JSONDecoder {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return decoder
    }

    /// A task as the API sends it; `json` is more fields (a field given twice takes the later one).
    private func task(_ id: Int, _ json: String = "") throws -> PMTask {
        var fields: [String: Any] = ["id": id, "title": "Task \(id)", "source": "linear", "state": "open", "focus": false]
        if !json.isEmpty, let extra = try JSONSerialization.jsonObject(with: Data("{\(json.dropFirst())}".utf8)) as? [String: Any] { fields.merge(extra) { _, new in new } }
        return try decoder.decode(PMTask.self, from: JSONSerialization.data(withJSONObject: fields))
    }

    @Test func anActionIsOnlyOfferedTheTasksItCanWorkOn() throws {
        let tasks = [try task(1), try task(2, #","state":"done""#), try task(3, #","source":"github","kind":"pr""#), try task(4, #","source":"bitbucket""#), try task(5, #","source":"github""#)]
        #expect(BulkRules.eligible(.plan, tasks).map(\.id) == [1, 3, 4, 5])
        #expect(BulkRules.eligible(.done, tasks).map(\.id) == [1, 5])
        #expect(BulkRules.eligible(.waiting, tasks).map(\.id) == [1, 5])
        #expect(BulkRules.eligible(.move, tasks).map(\.id) == [1])
        #expect(BulkRules.eligible(.priority, tasks).map(\.id) == [1])
    }

    @Test func aBatchSaysHowMuchWentThroughAndWhichTaskDidNot() throws {
        let tasks = try [1, 2, 3].map { try task($0) }
        func answer(_ results: [(Int, Bool)]) throws -> BulkAnswer {
            let rows = results.map { #"{"id":\#($0.0),"ok":\#($0.1)\#($0.1 ? "" : #","error":"Merge or close pull requests on GitHub""#)}"# }.joined(separator: ",")
            let ok = results.filter(\.1).count
            return try decoder.decode(BulkAnswer.self, from: Data(#"{"action":"done","total":\#(results.count),"succeeded":\#(ok),"failed":\#(results.count - ok),"results":[\#(rows)]}"#.utf8))
        }
        #expect(BulkRules.summary(.done, answer: try answer([(1, true), (2, true)]), tasks: tasks).text == "Marked done 2 tasks")
        #expect(BulkRules.summary(.plan, answer: try answer([(1, true)]), tasks: tasks, clearsPlan: true).text == "Cleared the plan of 1 task")
        #expect(BulkRules.summary(.focus, answer: try answer([(1, true)]), tasks: tasks, focus: false).text == "Removed focus from 1 task")
        let mixed = BulkRules.summary(.done, answer: try answer([(1, true), (2, false), (3, false)]), tasks: tasks)
        #expect(!mixed.ok)
        #expect(mixed.text == "Marked done 1 of 3 tasks. Task 2: Merge or close pull requests on GitHub (and 1 more)")
        #expect(BulkRules.summary(.done, answer: try answer([(1, false)]), tasks: tasks).text.hasPrefix("Could not change 1 task. Task 1:"))
    }

    @Test func whatABatchChangedCanBeTakenBackGroupByGroup() throws {
        let planned = [try task(1, #","planned_for":"2026-12-18""#), try task(2), try task(3, #","planned_for":"2026-12-18""#)]
        let back = BulkRules.undo(.plan, planned)
        #expect(back?.count == 2)
        #expect(back?[0]["ids"] == .array([.int(1), .int(3)]) && back?[0]["planned_for"] == .string("2026-12-18"))
        #expect(back?[1]["ids"] == .array([.int(2)]) && back?[1]["planned_for"] == .null)
        let snoozed = [try task(1), try task(2, #","snoozed":true,"hold":"waiting","follow_up_on":"2026-12-30""#), try task(3, #","hold":"waiting""#)]
        let snooze = BulkRules.undo(.snooze, snoozed)
        #expect(snooze?.count == 2)
        #expect(snooze?[0]["snooze"] == .null && snooze?[1]["snooze"] == .string("2026-12-30"))
        let done = BulkRules.undo(.done, [try task(1), try task(2, #","state":"active""#)])
        #expect(done?[0]["status"] == .string("open") && done?[1]["status"] == .string("in_progress"))
        #expect(BulkRules.undo(.move, planned) == nil)
        #expect(BulkRules.undo(.waiting, planned) == nil)
        #expect(BulkRules.undo(.priority, planned) == nil)
    }

    @Test func selectModeTicksTasksAndKeepsTheOnesRefused() throws {
        let bulk = BulkSelection()
        let tasks = try [1, 2, 3].map { try task($0) } + [try task(4, #","state":"done""#)]
        bulk.begin(tasks)
        #expect(bulk.selecting && bulk.picked.isEmpty)
        bulk.toggle(tasks[1])
        #expect(bulk.contains(2) && bulk.picked.map(\.id) == [2])
        bulk.toggleAll()
        #expect(bulk.picked.map(\.id) == [1, 2, 3] && bulk.everyone)
        bulk.toggleAll()
        #expect(bulk.picked.isEmpty)
        bulk.toggleAll()
        bulk.keep([3])
        #expect(bulk.picked.map(\.id) == [3])
        bulk.stop()
        #expect(!bulk.selecting && bulk.picked.isEmpty)
    }
}
