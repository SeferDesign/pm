import Foundation
#if os(iOS)
import WidgetKit
#endif

extension WidgetSnapshot {
    /// The widgets' lists: what Today shows (overdue first, then today, then tomorrow), today's plan and the open pull requests, as the widgets need them.
    static func make(from tasks: [PMTask], plan: [PlanBlock] = [], pullRequests: [PMTask] = [], now: Date = .now, today: String = Day.today(), limit: Int = 12) -> WidgetSnapshot {
        let sections = TodayScreen.sections(tasks, today: today)
        let overdue = Set(sections.first { $0.title == "Overdue" }?.tasks.map(\.id) ?? [])
        let items = sections.flatMap(\.tasks).prefix(limit).map { task in
            Item(id: task.id, title: task.title, key: task.externalId.flatMap { $0.isEmpty ? nil : $0 },
                 project: task.projectName, due: task.dueDate, overdue: overdue.contains(task.id), agentWaiting: task.threadStatus == "needs_you")
        }
        let pulls = PullRequestList.open(pullRequests)
        return WidgetSnapshot(
            updatedAt: now, overdueCount: overdue.count, items: Array(items),
            plan: plan.map { PlanItem(title: $0.title, start: $0.startLocal, end: $0.endLocal) },
            pullRequests: PullRequests(
                waiting: pulls.count, needAttention: pulls.filter(PullRequestList.needsAttention).count,
                items: pulls.prefix(6).map { PullRequestItem(id: $0.id, title: $0.title, project: $0.projectName, problem: PullRequestList.problem($0)) }))
    }
}

extension AppSession {
    /// Gives the iPhone and iPad widgets the current lists (a widget has no sign-in of its own) and the Share extension the projects
    /// to choose from, and asks the widgets to redraw. Does nothing on the Mac, which has no widgets or share sheet.
    func refreshWidget() {
        #if os(iOS)
        let usable = projects.filter { $0.canCreateTasks && $0.status != "done" }
        ProjectChoices.write(usable.map { ProjectChoice(id: $0.id, name: $0.name, client: $0.clientName) })
        let snapshot = WidgetSnapshot.make(from: todayTasks, plan: todayPlan, pullRequests: pullRequests)
        if snapshot.write() { WidgetCenter.shared.reloadAllTimelines() }
        #endif
    }
}
