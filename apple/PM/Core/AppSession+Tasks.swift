import SDCUpdate
import Foundation
import Observation

extension AppSession {
    // MARK: Changing tasks

    /// `status`, `dueDate` (a day, or `.some(nil)` to remove it), `priority` (urgent, high, medium, low or none), `body` (the description as Markdown, or `.some(nil)` to clear it) and
    /// `project` (an id: moves a pm or Linear task there) and `parent` (an id: makes it a subtask of that task) change a task at its source. `focus` and `plannedFor` are pm's own.
    /// Deletes the task at its source (a GitHub issue is closed as not planned instead) and says what happened. Whether it went through.
    func delete(_ task: PMTask) async -> Bool {
        do {
            let result: TaskDeleted = try await client().send("DELETE", "/tasks/\(task.id)")
            didChangeData()
            show(.success, result.message)
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    func update(_ task: PMTask, status: String? = nil, focus: Bool? = nil, plannedFor: String?? = nil, dueDate: String?? = nil, priority: String? = nil, title: String? = nil, body: String?? = nil, project: Int? = nil, parent: Int? = nil, waitingOn: String?? = nil, followUpOn: String?? = nil, waitAgain: Bool = false, snooze: String?? = nil, snoozeAt: String? = nil, estimateMinutes: Int?? = nil) async -> PMTask? {
        let payload = Self.changeBody(status: status, focus: focus, plannedFor: plannedFor, dueDate: dueDate, priority: priority, title: title, body: body, project: project, parent: parent, waitingOn: waitingOn, followUpOn: followUpOn, waitAgain: waitAgain, snooze: snooze, snoozeAt: snoozeAt, estimateMinutes: estimateMinutes)
        do {
            let updated: PMTask = try await client().send("PATCH", "/tasks/\(task.id)", body: payload)
            didChangeData()
            if let problem = Self.notKept(title: title, body: body, project: project, answer: updated) {
                show(.failure, problem)
                return nil
            }
            // A move or a new description says what it did; the quick changes (done, focus, a day) speak for themselves.
            // Marking a task waiting or in review says where it went (the source's own status, or pm only).
            if let message = updated.message, project != nil || parent != nil || title != nil || body != .none || Self.holdStatuses.contains(status ?? "") { show(.success, message) }
            return updated
        } catch {
            show(.failure, error.localizedDescription)
            return nil
        }
    }

    /// Saves a task's repeat and scheduled agent (neither removes its schedule).
    func setSchedule(_ task: PMTask, _ body: ScheduleBody) async -> PMTask? {
        do {
            let updated: PMTask = try await client().send("PUT", "/tasks/\(task.id)/schedule", body: body)
            didChangeData()
            return updated
        } catch {
            show(.failure, error.localizedDescription)
            return nil
        }
    }

    /// Marks a task done from its own page, then goes back to where you were (or, beside a list, to its next task), with Undo.
    func markDone(_ task: PMTask, leaving router: AppRouter) async {
        let next = TaskOrder.next(after: task.id, in: router.listedTaskIDs)
        guard let updated = await update(task, status: "done") else { return }
        router.leave(task: task.id, next: next)
        showFinished(task, updated, as: "done")
    }

    /// The reply to a waiting task was dealt with: back to work (the same as Back to work).
    @discardableResult func handled(_ task: PMTask) async -> Bool {
        await update(task, status: "in_progress") != nil
    }

    /// The reply was read and the wait goes on: still waiting, to follow up in `days` days; the reply stops being new.
    @discardableResult func waitAgain(_ task: PMTask, days: Int) async -> Bool {
        await waitAgain(task, until: Day.adding(days, to: Day.today()))
    }

    /// Sets the task aside until `day`, or the moment `at` on it (nil wakes it now). pm only: nothing changes at the source, and the banner says so.
    @discardableResult func snooze(_ task: PMTask, until day: String?, at moment: String? = nil) async -> Bool {
        guard await update(task, snooze: .some(day), snoozeAt: moment) != nil else { return false }
        if let day {
            show(.success, "Snoozed until \(SnoozeChoice.text(day: day, moment: moment)). Only in pm: nothing changed in \(task.sourceName).",
                 action: BannerAction(label: "Undo") { Task { _ = await self.update(task, snooze: .some(nil)) } })
        } else { show(.success, "Woke \(task.title)") }
        return true
    }

    /// Snoozes until a time offered by the menus (`SnoozeChoice`), or a moment you picked.
    @discardableResult func snooze(_ task: PMTask, to choice: SnoozeChoice) async -> Bool {
        await snooze(task, until: choice.day, at: choice.moment)
    }

    /// Says you have seen that someone assigned this task to you: it stops being listed as new.
    @discardableResult func markAssignmentSeen(_ task: PMTask) async -> Bool {
        do {
            let _: PMTask = try await client().send("PATCH", "/tasks/\(task.id)", body: ["assignment_seen": true])
            didChangeData()
            await loadOverview()
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }

    /// What went wrong when the server answered a change without making it: a server that does not know a field leaves it alone
    /// and answers as if nothing was asked, so a description or a move that did not take is noticed here.
    nonisolated static func notKept(title: String? = nil, body: String??, project: Int?, answer: PMTask) -> String? {
        if let title, answer.title != title { return "Title not saved. The server may be out of date." }
        if let body {
            let clean = { (text: String?) in (text ?? "").replacingOccurrences(of: "\r\n", with: "\n") }
            let sent = clean(body)
            let expected = sent.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "" : sent
            if clean(answer.body) != expected { return "Description not saved. The server may be out of date." }
        }
        if let project, answer.projectId != project { return "Not moved. The server may be out of date." }
        return nil
    }

    /// The statuses that mark a task rather than move it: with someone else, or being checked.
    nonisolated static let holdStatuses = ["waiting", "in_review"]

    /// The JSON a task change sends: only what is being changed, with `.some(nil)` sent as null.
    nonisolated static func changeBody(status: String? = nil, focus: Bool? = nil, plannedFor: String?? = nil, dueDate: String?? = nil, priority: String? = nil, title: String? = nil, body: String?? = nil, project: Int? = nil, parent: Int? = nil, waitingOn: String?? = nil, followUpOn: String?? = nil, waitAgain: Bool = false, snooze: String?? = nil, snoozeAt: String? = nil, estimateMinutes: Int?? = nil) -> [String: JSONValue] {
        var payload: [String: JSONValue] = [:]
        if let snooze { payload["snooze"] = snooze.map(JSONValue.string) ?? .null }
        if let snoozeAt, snooze != nil { payload["snooze_at"] = .string(snoozeAt) }
        if waitAgain { payload["wait_again"] = .bool(true) }
        if let waitingOn { payload["waiting_on"] = waitingOn.map(JSONValue.string) ?? .null }
        if let followUpOn { payload["follow_up_on"] = followUpOn.map(JSONValue.string) ?? .null }
        if let status { payload["status"] = .string(status) }
        if let focus { payload["focus"] = .bool(focus) }
        if let plannedFor { payload["planned_for"] = plannedFor.map(JSONValue.string) ?? .null }
        if let dueDate { payload["due_date"] = dueDate.map(JSONValue.string) ?? .null }
        if let priority { payload["priority"] = .string(priority) }
        if let title { payload["title"] = .string(title) }
        if let body { payload["body"] = body.map(JSONValue.string) ?? .null }
        if let project { payload["project"] = .int(project) }
        if let parent { payload["parent_id"] = .int(parent) }
        if let estimateMinutes { payload["estimate_minutes"] = estimateMinutes.map(JSONValue.int) ?? .null }
        return payload
    }
}
