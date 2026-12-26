import Foundation
#if os(iOS)
import WidgetKit
#endif

extension WidgetSnapshot {
    /// The widgets' lists: what Today shows (overdue first, then today, then tomorrow), today's plan and the open pull requests, as the widgets need them.
    static func make(from tasks: [PMTask], plan: [PlanBlock] = [], pullRequests: [PMTask] = [], attention: Attention? = nil, now: Date = .now, today: String = Day.today(), limit: Int = 12) -> WidgetSnapshot {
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
                items: pulls.prefix(6).map { PullRequestItem(id: $0.id, title: $0.title, project: $0.projectName, problem: PullRequestList.problem($0)) }),
            needsMe: attention.map { needsMe(from: $0, limit: limit) })
    }

    private static func needsMe(from attention: Attention, limit: Int) -> NeedsMe {
        let sections = attention.sections.filter { !$0.items.isEmpty }
        let items = sections.flatMap { section in
            section.items.compactMap { item -> NeedsMeItem? in
                let shown: (String, String?)? = if let task = item.task { (task.title, task.projectName) }
                    else if let request = item.request { (request.title, request.repo) }
                    else if let mention = item.mention { (mention.title, mention.by) }
                    else if let email = item.email { (email.subject, email.fromName) }
                    else { nil }
                return shown.map { NeedsMeItem(id: item.key, reason: section.key, title: $0.0, context: $0.1, taskID: item.task?.id) }
            }
        }
        return NeedsMe(count: attention.count, reasons: sections.map { NeedsMeReason(key: $0.key, title: $0.title, count: $0.items.count) },
                       items: Array(items.prefix(limit)))
    }
}

extension AppSession {
    /// Gives the iPhone and iPad widgets the current lists (a widget has no sign-in of its own), and asks them to redraw. Does nothing on the Mac, which has no widgets or share sheet.
    func refreshWidget() {
        #if os(iOS)
        var snapshot = WidgetSnapshot.make(from: todayTasks, plan: todayPlan, pullRequests: pullRequests, attention: attentionAnswered ? attention : nil)
        // Needs Me that did not answer this time keeps what it last said.
        if !attentionAnswered { snapshot.needsMe = WidgetSnapshot.read()?.needsMe }
        if snapshot.write() { WidgetCenter.shared.reloadAllTimelines() }
        #endif
    }

    /// Takes the lists off the widgets on signing out: the next person must not read them.
    func clearWidget() {
        #if os(iOS)
        if let url = SharedContainer.url(WidgetSnapshot.fileName) { try? FileManager.default.removeItem(at: url) }
        WidgetCenter.shared.reloadAllTimelines()
        #endif
    }
}
