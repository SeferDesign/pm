import Foundation
import Observation

/// Select mode on a task list (SDC-232): whether it is on, and which tasks are ticked. The app keeps one (`AppSession.bulk`), so the rows
/// that show a checkbox and the bar that acts on the tasks agree. `scope` is the tasks of the list it was started from (Select all).
@Observable
final class BulkSelection {
    private(set) var selecting = false
    private(set) var chosen: [Int: PMTask] = [:]
    private(set) var scope: [PMTask] = []
    /// A batch is on its way to the server.
    var busy = false

    /// The ticked tasks, as they stood when they were ticked, in the list's order.
    var picked: [PMTask] {
        let order = scope.compactMap { chosen[$0.id] }
        let rest = chosen.values.filter { task in !scope.contains { $0.id == task.id } }
        return order + rest.sorted { $0.id < $1.id }
    }

    /// The tasks Select all would tick: the list's open ones.
    private var open: [PMTask] { scope.filter { !$0.isDone } }
    var everyone: Bool { !open.isEmpty && open.allSatisfy { chosen[$0.id] != nil } }

    func begin(_ tasks: [PMTask], ticking task: PMTask? = nil) {
        scope = tasks
        chosen = task.map { [$0.id: $0] } ?? [:]
        selecting = true
    }

    func stop() {
        selecting = false
        chosen = [:]
        scope = []
    }

    func contains(_ id: Int) -> Bool { chosen[id] != nil }

    func toggle(_ task: PMTask) {
        if chosen[task.id] == nil { chosen[task.id] = task } else { chosen[task.id] = nil }
    }

    func toggleAll() {
        chosen = everyone ? [:] : Dictionary(uniqueKeysWithValues: open.map { ($0.id, $0) })
    }

    /// After a batch some tasks were refused: they stay ticked for another try, the rest are let go.
    func keep(_ ids: [Int]) {
        chosen = chosen.filter { ids.contains($0.key) }
    }
}
