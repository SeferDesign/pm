import Foundation
import Testing
@testable import PM

/// The launcher's part of Wrap Up: a command, a summary line and the first tasks when there is merged work to wrap up, and a search result.
@MainActor
struct WrapUpLauncherTests {
    private static let folder = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("contracts")

    /// Needs Me with `count` merged tasks in its wrap-up section, made from the contract's task.
    private func attention(_ count: Int) throws -> Attention {
        let data = try Data(contentsOf: Self.folder.appendingPathComponent("wrap-ups.json"))
        let queue = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        let first = try #require((queue["items"] as? [[String: Any]])?.first)
        var items: [[String: Any]] = []
        for index in 0..<count {
            var task = try #require(first["task"] as? [String: Any])
            task["id"] = 100 + index
            task["title"] = "Move DNS \(index + 1)"
            items.append(["kind": "task", "key": "task:\(100 + index)", "task": task, "merged_at": "2026-12-16T10:00:00.000Z"])
        }
        let sections: [[String: Any]] = count == 0 ? [] : [["key": "wrap_up", "title": "Merged, to wrap up", "items": items]]
        let body = try JSONSerialization.data(withJSONObject: ["count": count, "sections": sections])
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(Attention.self, from: body)
    }

    private func lines(_ query: String = "", merged count: Int) throws -> [LauncherItem] {
        let session = Shared.session
        let before = session.attention
        defer { session.attention = before }
        session.attention = try attention(count)
        let model = LauncherModel()
        model.reset()
        model.query = query
        model.rebuild()
        return model.items
    }

    @Test func thereIsACommandToWrapUpAMergedPR() throws {
        let command = try #require(try lines(merged: 0).first { $0.title == "Wrap Up a Merged PR" })
        #expect(command.section == "Create" && command.icon == "package-check")
        if case .command(.goTo(let route)) = command.kind { #expect(route == .prWrapUp) } else { Issue.record("not a goTo command") }
        #expect(try lines("wrap up", merged: 0).contains { $0.title == "Wrap Up a Merged PR" })
    }

    @Test func nothingIsListedWhenNothingMerged() throws {
        #expect(try lines(merged: 0).allSatisfy { $0.section != "To wrap up" })
    }

    @Test func oneMergedPRSaysSoWithItsTask() throws {
        let section = try lines(merged: 1).filter { $0.section == "To wrap up" }
        #expect(section.map(\.title) == ["1 merged PR to wrap up", "Wrap up Move DNS 1"])
        if case .command(.wrapUp(let task)) = section[1].kind { #expect(task.id == 100) } else { Issue.record("not a wrapUp command") }
    }

    @Test func manyMergedPRsAreCountedAndOnlyTheFirstThreeListed() throws {
        let section = try lines(merged: 5).filter { $0.section == "To wrap up" }
        #expect(section.first?.title == "5 merged PRs to wrap up")
        #expect(section.first?.subtitle == "Move DNS 1 · Move DNS 2")
        #expect(section.count == 4)
    }

    @Test func searchFindsAMergedTaskToWrapUp() throws {
        let found = try lines("dns 2", merged: 3).filter { $0.section == "Wrap up" }
        #expect(found.map(\.title) == ["Wrap up Move DNS 2"] && found.first?.subtitle == "Merged PR")
    }

    @Test func aRowOnNeedsMeKnowsWhetherWrappingItUpMayFinishTheTask() throws {
        // The queue's items carry `can_finish`, and so do the Needs Me section's: an older server says nothing, and then the row does not try.
        let item = try #require(try attention(1).sections.first?.wrapUps.first)
        #expect(item.canFinish == nil)
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let found = try decoder.decode(Attention.Item.self, from: Data(#"{"kind":"task","key":"task:1","merged_at":"2026-12-16T10:00:00.000Z","can_finish":true}"#.utf8))
        #expect(found.canFinish == true)
        let failed = try decoder.decode(WrapUpResult.self, from: Data(#"{"steps":{"done":{"ok":false,"error":"no"}},"unblocked":[],"still_blocked":[]}"#.utf8))
        let fine = try decoder.decode(WrapUpResult.self, from: Data(#"{"steps":{},"unblocked":[],"still_blocked":[]}"#.utf8))
        #expect(failed.hasFailure && !fine.hasFailure)
    }
}

/// What wrapping up or skipping several merged tasks at once says at its end (SDC-278), as the web app's `bulkWrapSummary` does.
struct BulkWrapUpTests {
    private func result(_ id: Int, error: String? = nil, notDone: String? = nil) -> BulkWrapUp.Result {
        .init(title: "Task \(id)", error: error, notDone: notDone)
    }

    @Test func saysHowMuchWentThrough() {
        #expect(BulkWrapUp.summary([result(1), result(2)], skip: false) == (true, "Wrapped up 2 tasks"))
        #expect(BulkWrapUp.summary([result(1)], skip: true) == (true, "Skipped 1 task"))
        #expect(BulkWrapUp.summary([result(1), result(2, notDone: "no access")], skip: false) == (false, "Wrapped up 2 tasks, but 1 is not done. Task 2 is not done: no access"))
        #expect(BulkWrapUp.summary([result(1), result(2, error: "gone")], skip: false) == (false, "Wrapped up 1 of 2 tasks. Task 2: gone"))
        #expect(BulkWrapUp.summary([result(1, error: "x"), result(2, error: "y")], skip: true) == (false, "Could not skip 2 tasks. Task 1: x; Task 2: y"))
    }
}

/// A long run wraps up in batches, waits when a source says to slow down, and asks that task again (SDC-280), as the web app's `wrapUpInBatches` does.
struct BulkWrapUpPacingTests {
    nonisolated private final class Log: @unchecked Sendable {
        var sleeps: [Double] = []
        var tries: [Int] = []
        var limits: [Int: Int] = [3: 2, 5: 9]
    }

    private func item(_ id: Int) -> WrapUpItem {
        WrapUpItem(task: PMTask(id: id, title: "Task \(id)", source: "linear", state: "open", focus: false), mergedAt: nil, canFinish: true)
    }

    @Test func pausesBetweenBatchesAndAsksAgainWhenLimited() async {
        let log = Log()
        let results = await BulkWrapUp.run((1...7).map(item), pause: 100, waits: [10, 20], sleep: { log.sleeps.append($0) }) { item in
            log.tries.append(item.id)
            let left = log.limits[item.id] ?? 0
            guard left > 0 else { return .init(title: "Task \(item.id)", error: nil, notDone: nil) }
            log.limits[item.id] = left - 1
            return .init(title: "Task \(item.id)", error: nil, notDone: "rate limit exceeded", limited: true)
        }
        // Batches of five: 1-5 and 6-7, a pause between. Task 3 was limited twice and then went through; task 5 never did.
        #expect(log.sleeps == [10, 20, 10, 20, 100])
        #expect(log.tries == [1, 2, 3, 3, 3, 4, 5, 5, 5, 6, 7])
        #expect(results.map(\.notDone) == [nil, nil, nil, nil, "rate limit exceeded", nil, nil])
        #expect(results.allSatisfy { !$0.limited })
    }
}
