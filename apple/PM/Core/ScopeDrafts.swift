import Foundation

/// A milestone AI proposed, to edit or untick.
nonisolated struct ScopeMilestoneDraft: Identifiable, Hashable, Sendable {
    let id: String
    var include = true
    var name: String
    var date: Date
}

/// A task AI proposed, to edit or untick. `milestone` is a milestone draft's id ("" for none), so renaming one keeps its tasks.
nonisolated struct ScopeTaskDraft: Identifiable, Hashable, Sendable {
    let id: Int
    var include = true
    var title: String
    var body: String
    /// A size's minutes, or 0 for none.
    var minutes: Int
    var hasDue: Bool
    var due: Date
    var milestone: String
    var preview = false
}

/// What AI proposed, as the drafts you edit (the web app's `web/lib/scope.js`): the project, its milestones, and the tasks under them.
nonisolated struct ScopeDrafts: Sendable {
    var name: String
    var details: String
    var hasTarget: Bool
    var target: Date
    var milestones: [ScopeMilestoneDraft]
    var tasks: [ScopeTaskDraft]

    /// Nothing proposed yet.
    init() {
        name = ""
        details = ""
        hasTarget = false
        target = Date()
        milestones = []
        tasks = []
    }

    init(_ proposal: ScopeAnswer.Proposal) {
        name = proposal.project.name
        details = proposal.project.description
        let target = proposal.project.targetDate.flatMap(Day.date)
        hasTarget = target != nil
        self.target = target ?? Date()
        milestones = proposal.milestones.enumerated().map { ScopeMilestoneDraft(id: "m\($0.offset)", name: $0.element.name, date: Day.date($0.element.date) ?? Date()) }
        let ids = Dictionary(milestones.map { ($0.name, $0.id) }, uniquingKeysWith: { first, _ in first })
        tasks = proposal.tasks.enumerated().map { index, task in
            let due = task.dueDate.flatMap(Day.date)
            return ScopeTaskDraft(id: index, title: task.title, body: task.body, minutes: task.estimateMinutes ?? 0, hasDue: due != nil, due: due ?? Date(),
                                  milestone: task.milestone.flatMap { ids[$0] } ?? "")
        }
    }

    /// The milestones that will be made: ticked, with a name, by day.
    var keptMilestones: [ScopeMilestoneDraft] {
        milestones.filter { $0.include && !$0.name.trimmingCharacters(in: .whitespaces).isEmpty }.sorted { $0.date < $1.date }
    }

    /// The tasks that will be made: ticked, with a title.
    var keptTasks: [ScopeTaskDraft] { tasks.filter { $0.include && !$0.title.trimmingCharacters(in: .whitespaces).isEmpty } }

    /// The tasks under their milestones in date order, then the ones under none; a group with no tasks is left out, and a task whose milestone
    /// was unticked goes under none.
    var groups: [(milestone: ScopeMilestoneDraft?, tasks: [Int])] {
        let live = keptMilestones
        var found: [(milestone: ScopeMilestoneDraft?, tasks: [Int])] = live.map { ($0, []) }
        var loose: [Int] = []
        for task in tasks {
            if let at = live.firstIndex(where: { $0.id == task.milestone }) { found[at].tasks.append(task.id) } else { loose.append(task.id) }
        }
        found.append((nil, loose))
        return found.filter { !$0.tasks.isEmpty }
    }

    /// "12 tasks · 46h estimated" for the ones that will be made.
    var summary: String {
        let kept = keptTasks
        let minutes = kept.reduce(0) { $0 + $1.minutes }
        return "\(kept.count) task\(kept.count == 1 ? "" : "s")" + (minutes > 0 ? " · \(Clock.duration(minutes)) estimated" : "")
    }
}
