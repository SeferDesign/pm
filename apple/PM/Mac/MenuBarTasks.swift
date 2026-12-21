import SwiftUI
import SeferBrand

#if os(macOS)
/// The top of the menu bar menu: the task you are on or should start next, what needs you, agents waiting for you, then what is in
/// progress and focused. One click opens the task in the app.
struct MenuBarTasks: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    var body: some View {
        let current = NextTask.current(overview: session.overview, today: session.todayTasks)
        if let current {
            Button("\(current.started ? "Now" : "Next"): \(Self.label(current.task))", icon: current.started ? "circle-dot" : "target", tint: current.started ? Theme.inProgress : Theme.accent) { open(current.task) }
        }
        let summary = AttentionSummary(overview: session.overview, pullRequests: session.pullRequests).text
        if let summary { Text(summary) }
        if current != nil || summary != nil { Divider() }
        let (waiting, next) = Self.lists(session.overview, excluding: current?.task.id)
        if !waiting.isEmpty {
            Section("Agents waiting for you") { ForEach(waiting) { row($0, icon: "circle-alert", tint: Theme.inProgress) } }
        }
        if !next.isEmpty {
            Section("In progress") { ForEach(next) { row($0, icon: "circle-dot", tint: Theme.accent) } }
        }
        if !waiting.isEmpty || !next.isEmpty { Divider() }
    }

    private func row(_ task: PMTask, icon: String, tint: Color) -> some View {
        Button(Self.label(task), icon: icon, tint: tint) { open(task) }
    }

    private func open(_ task: PMTask) {
        router.openTask(task.id)
        MainWindow.show()
    }

    /// The tasks whose agent needs you, and the other focused or in-progress ones, five of each at most and none twice.
    nonisolated static func lists(_ overview: Overview?, limit: Int = 5, excluding current: Int? = nil) -> (waiting: [PMTask], next: [PMTask]) {
        guard let overview else { return ([], []) }
        let waiting = Array(((overview.agents ?? []) + overview.active + overview.focus).filter { $0.threadStatus == "needs_you" && $0.id != current }.uniqued().prefix(limit))
        let taken = Set(waiting.map(\.id) + [current].compactMap { $0 })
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

/// The menu bar item itself: the icon, and how many things need you next to it.
struct MenuBarLabel: View {
    @Environment(AppSession.self) private var session

    var body: some View {
        let count = AttentionSummary(overview: session.overview, pullRequests: session.pullRequests).count
        HStack(spacing: 3) {
            Image(Lucide.asset("list-todo"))
            if count > 0 { Text("\(count)").monospacedDigit() }
        }
    }
}
#endif
