import Foundation

/// The client page's "Your move": what Needs Me holds for the client's tasks, each once, with a few words on why.
nonisolated enum ClientMoves {
    enum Tone: Sendable { case quiet, ready, danger }

    struct Move: Identifiable, Sendable {
        var task: PMTask
        var reason: String
        var tone: Tone
        var id: Int { task.id }
    }

    static func of(_ attention: Attention, client slug: String) -> [Move] {
        var seen = Set<Int>()
        var moves: [Move] = []
        for section in attention.sections {
            for item in section.items {
                guard let task = item.task, task.clientSlug == slug, seen.insert(task.id).inserted else { continue }
                let why = reason(task, section: section.key, asking: item.question?.title != nil, result: item.result?.text)
                moves.append(Move(task: task, reason: why.0, tone: why.1))
            }
        }
        return moves
    }

    static func reason(_ task: PMTask, section: String, asking: Bool, result: String? = nil) -> (String, Tone) {
        if asking { return ("Asked you", .ready) }
        if section == "wrap_up" { return ("Merged", .quiet) }
        if section == "ai_review", let said = AIReview.standing(result) { return (said, .ready) }
        let pull = task.prStatus
        if pull?.checksFailing == true { return ("CI failing", .danger) }
        if pull?.changesRequested == true { return ("Changes requested", .danger) }
        if pull?.hasConflict == true { return ("Merge conflict", .danger) }
        if pull?.review == "approved" { return ("Approved, ready to merge", .ready) }
        if pull?.checks == "passing" { return ("Ready to review", .ready) }
        switch section {
        case "assigned": return (task.assignedBy.map { "From \($0)" } ?? "Assigned to you", .quiet)
        case "overdue": return (task.dueDate.map { "Due \(Day.short($0))" } ?? "Overdue", .danger)
        case "woke": return ("Snooze ended", .quiet)
        case "follow_up": return ("Follow up", .quiet)
        case "agents": return ("Agent waiting", .quiet)
        case "responses": return ("AI answered", .quiet)
        case "in_review": return ("In review", .quiet)
        case "work_left": return ("Unsaved work", .quiet)
        default: return ("Needs you", .quiet)
        }
    }
}
