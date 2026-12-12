import Foundation
#if os(iOS)
import WidgetKit
#endif

extension WidgetSnapshot {
    /// The Today widget's list: what Today shows (overdue first, then today, then tomorrow), as the widget needs it.
    static func make(from tasks: [PMTask], now: Date = .now, today: String = Day.today(), limit: Int = 12) -> WidgetSnapshot {
        let sections = TodayScreen.sections(tasks, today: today)
        let overdue = Set(sections.first { $0.title == "Overdue" }?.tasks.map(\.id) ?? [])
        let items = sections.flatMap(\.tasks).prefix(limit).map { task in
            Item(id: task.id, title: task.title, key: task.externalId.flatMap { $0.isEmpty ? nil : $0 },
                 project: task.projectName, due: task.dueDate, overdue: overdue.contains(task.id), agentWaiting: task.threadStatus == "needs_you")
        }
        return WidgetSnapshot(updatedAt: now, overdueCount: overdue.count, items: Array(items))
    }
}

extension AppSession {
    /// Gives the iPhone and iPad widget the current Today list (the widget has no sign-in of its own), and asks it to redraw.
    func refreshWidget() async {
        #if os(iOS)
        guard let tasks: [PMTask] = try? await get("/tasks", query: ["scheduled": "true", "limit": "500"]) else { return }
        let snapshot = WidgetSnapshot.make(from: tasks)
        if snapshot.write() { WidgetCenter.shared.reloadAllTimelines() }
        #endif
    }
}
