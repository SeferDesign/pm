import Foundation

// The quick changes a list makes (a row's menu, its hover buttons, its keys, a drop), each with a way back.

extension AppSession {
    /// Marks a task done (`status` "dropped": closes it as not planned) and offers Undo, which reopens it at its source.
    @discardableResult func finish(_ task: PMTask, as status: String = "done") async -> Bool {
        guard let updated = await update(task, status: status) else { return false }
        showFinished(task, updated, as: status)
        return true
    }

    func showFinished(_ task: PMTask, _ updated: PMTask, as status: String) {
        let said = status == "done" ? "Marked \(task.title) done" : "Closed \(task.title)"
        show(.success, updated.message ?? said, action: BannerAction(label: "Undo") { Task { await self.restore(task) } })
    }

    /// Plans a task for a day (a drop, "Move all"). A waiting task is listed by its follow-up day, so that moves instead.
    @discardableResult func reschedule(taskID: Int, waiting: Bool = false, to day: String) async -> Bool {
        let body = waiting ? Self.changeBody(followUpOn: .some(day)) : Self.changeBody(plannedFor: .some(day))
        do {
            let _: PMTask = try await client().send("PATCH", "/tasks/\(taskID)", body: body)
            didChangeData()
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }

    /// Moves every one of these to a day, then says how many, with Undo back to where each was.
    func moveAll(_ tasks: [PMTask], to day: String) async {
        var moved: [PMTask] = []
        for task in tasks where await reschedule(taskID: task.id, waiting: task.isWaiting, to: day) { moved.append(task) }
        guard !moved.isEmpty else { return }
        let was = moved
        show(.success, "Moved \(was.count) to \(Day.relative(day))", action: BannerAction(label: "Undo") {
            Task {
                for task in was {
                    if task.isWaiting { _ = await self.update(task, followUpOn: .some(task.followUpOn)) } else { _ = await self.update(task, plannedFor: .some(task.plannedFor)) }
                }
            }
        })
    }
}

/// How a client's tasks are ordered: what is in progress, then what is late and due soonest, then by priority, with what is snoozed last.
nonisolated enum TaskOrder {
    static func urgency(_ left: PMTask, _ right: PMTask) -> Bool {
        func key(_ task: PMTask) -> (Int, Int, String, Int, String) {
            (task.isAsleep ? 1 : 0, task.isActive ? 0 : 1, task.dueDate ?? "9999-99-99", -priority(task.priority), task.title.lowercased())
        }
        return key(left) < key(right)
    }

    static func priority(_ name: String?) -> Int {
        switch name?.lowercased() {
        case "urgent": 4
        case "high": 3
        case "medium", "normal": 2
        case "low": 1
        default: 0
        }
    }

    /// The same order, with only the snoozed moved to the end.
    static func snoozedLast(_ tasks: [PMTask]) -> [PMTask] {
        tasks.filter { !$0.isAsleep } + tasks.filter(\.isAsleep)
    }

    /// The task to show once `id` leaves a list: the next one, else the one before.
    static func next(after id: Int, in ids: [Int]) -> Int? {
        guard let index = ids.firstIndex(of: id) else { return nil }
        return ids[index...].dropFirst().first { $0 != id } ?? ids[..<index].last { $0 != id }
    }
}
