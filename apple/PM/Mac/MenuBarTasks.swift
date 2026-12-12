import SwiftUI

#if os(macOS)
/// The top of the menu bar menu: agents waiting for you, then what is in progress and starred. One click opens the task in the app.
struct MenuBarTasks: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    var body: some View {
        let (waiting, next) = Self.lists(session.overview)
        if !waiting.isEmpty {
            Section("Agents waiting for you") { ForEach(waiting) { row($0) } }
        }
        if !next.isEmpty {
            Section("In progress") { ForEach(next) { row($0) } }
        }
        if !waiting.isEmpty || !next.isEmpty { Divider() }
    }

    private func row(_ task: PMTask) -> some View {
        Button(Self.label(task)) {
            router.openTask(task.id)
            MainWindow.show()
        }
    }

    /// The tasks whose agent needs you, and the other starred or in-progress ones, five of each at most and none twice.
    nonisolated static func lists(_ overview: Overview?, limit: Int = 5) -> (waiting: [PMTask], next: [PMTask]) {
        guard let overview else { return ([], []) }
        let waiting = Array(((overview.agents ?? []) + overview.active + overview.focus).filter { $0.threadStatus == "needs_you" }.uniqued().prefix(limit))
        let taken = Set(waiting.map(\.id))
        let next = Array((overview.active + overview.focus).filter { !taken.contains($0.id) && $0.state != "done" }.uniqued().prefix(limit))
        return (waiting, next)
    }

    nonisolated static func label(_ task: PMTask) -> String {
        let key = (task.externalId ?? "").isEmpty ? "" : "\(task.externalId ?? "")  "
        let title = task.title.count > 60 ? String(task.title.prefix(59)) + "…" : task.title
        return key + title
    }
}

private extension Array where Element == PMTask {
    nonisolated func uniqued() -> [PMTask] {
        var seen = Set<Int>()
        return filter { seen.insert($0.id).inserted }
    }
}
#endif
