import Foundation
import Testing
@testable import PM

/// What Undo sends: the API's statuses, never a source's wording.
struct TaskRestoreTests {
    private func task(state: String = "open", hold: String? = nil) -> PMTask {
        var task = PMTask(id: 1, title: "Fix", source: "clickup", state: state, focus: false)
        task.status = "Client Review"
        task.hold = hold
        return task
    }

    @Test func aTaskIsOneOfTheAPIsStatuses() {
        #expect(TaskRestore.status(task()) == "open")
        #expect(TaskRestore.status(task(state: "active")) == "in_progress")
        #expect(TaskRestore.status(task(state: "active", hold: "in_review")) == "in_review")
        #expect(TaskRestore.status(task(hold: "waiting")) == "waiting")
        var snoozed = task(state: "active", hold: "waiting")
        snoozed.snoozed = true
        #expect(TaskRestore.status(snoozed) == "in_progress")
        #expect(WrapUpUndo(snoozed).status == "in_progress")
        #expect(WrapUpUndo(nil).status == nil)
    }

    @Test func aWaitingTaskIsReopenedThenMarkedAgain() {
        var waiting = task(hold: "waiting")
        (waiting.holdNote, waiting.followUpOn, waiting.holdSince) = ("Dana", "2026-12-28", "2026-12-20T10:00:00Z")
        let again: [String: JSONValue] = ["status": .string("waiting"), "waiting_on": .string("Dana"), "follow_up_on": .string("2026-12-28"), "waiting_since": .string("2026-12-20T10:00:00Z")]
        #expect(TaskRestore.changes(waiting) == [["status": .string("open")], again])
        // Never closed, so nothing to reopen.
        #expect(TaskRestore.changes(waiting, reopen: false) == [again])
        let undo = WrapUpUndo(waiting)
        #expect([undo.status, undo.waitingOn, undo.followUpOn, undo.waitingSince] == ["waiting", "Dana", "2026-12-28", "2026-12-20T10:00:00Z"])
    }

    @Test func aSnoozeStillAheadIsSetAgain() {
        var snoozed = task(hold: "waiting")
        (snoozed.snoozed, snoozed.followUpOn) = (true, "2999-01-01")
        #expect(TaskRestore.changes(snoozed) == [["status": .string("open")], ["snooze": .string("2999-01-01")]])
    }

    @Test func signingOutForgetsDraftsAndRecentTasks() {
        let defaults = UserDefaults(suiteName: "restore.signout")!
        defaults.removePersistentDomain(forName: "restore.signout")
        var draft = HandoffDraft(from: "2026-12-24")
        draft.note = "Status"
        draft.store("example", in: defaults)
        RecentTasks.add(.init(id: 1, title: "Fix"), to: defaults)
        HandoffDraft.clearAll(in: defaults)
        RecentTasks.clear(defaults)
        #expect(HandoffDraft.load("example", from: defaults) == nil)
        #expect(RecentTasks.read(defaults).isEmpty)
    }
}
