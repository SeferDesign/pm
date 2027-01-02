import Foundation

/// One thing waiting on you in Decision mode: a task, a pull request to review or a mention, with the Needs Me section it came from.
nonisolated struct DecisionItem: Identifiable, Sendable {
    enum Kind: Sendable {
        case task(PMTask)
        case review(ReviewRequest)
        case mention(Mention)
        case email(Email)
    }

    var key: String
    var kind: Kind
    /// The section's key ("agents", "overdue", …) and its title ("Agents waiting on you"): why it needs you.
    var section: String
    var reason: String
    /// For merged work to wrap up: what Wrap up and Skip act on.
    var wrapUp: WrapUpItem? = nil
    /// In the overnight section: the run to read.
    var overnight: OvernightRun? = nil
    var id: String { key }
}

/// Needs Me's Decision mode (SDC-241): what is waiting on you, one item at a time, as a loop. Deciding an item (done, snoozed, handled, opened to act
/// on) takes it out; skipping moves it to the back, so the loop only ends when every item has been decided; going back brings the last skipped one
/// forward again. The web app's `lib/decision.js` does the same.
nonisolated struct DecisionQueue: Sendable {
    private(set) var items: [DecisionItem]
    /// How many items the loop started with.
    let total: Int

    init(items: [DecisionItem]) {
        self.items = items
        total = items.count
    }

    /// Needs Me's items in the order of its sections, each once.
    init(attention: Attention) {
        var seen = Set<String>()
        var items: [DecisionItem] = []
        for section in attention.sections {
            for item in section.items where seen.insert(item.key).inserted {
                let kind: DecisionItem.Kind
                if let task = item.task { kind = .task(task) } else if let request = item.request { kind = .review(request) } else if let mention = item.mention { kind = .mention(mention) } else if let email = item.email { kind = .email(email) } else { continue }
                let wrapUp = section.key == "wrap_up" ? item.task.map { WrapUpItem(task: $0, mergedAt: item.mergedAt, canFinish: item.canFinish) } : nil
                items.append(DecisionItem(key: item.key, kind: kind, section: section.key, reason: (section.key == "ai_review" ? AIReview.standing(item.result?.text) : nil) ?? section.title, wrapUp: wrapUp, overnight: item.overnight))
            }
        }
        self.init(items: items)
    }

    var front: DecisionItem? { items.first }
    var left: Int { items.count }
    var decidedCount: Int { total - items.count }
    var canMove: Bool { items.count > 1 }

    /// Skip: the one in front goes to the back.
    mutating func skip() {
        guard canMove else { return }
        items.append(items.removeFirst())
    }

    /// Back: the one at the back comes to the front (undoes a skip).
    mutating func goBack() {
        guard canMove else { return }
        items.insert(items.removeLast(), at: 0)
    }

    /// Decided: that item leaves the loop, wherever it is by now (an answer takes a moment to send, and you may have skipped on).
    mutating func decide(_ key: String) {
        items.removeAll { $0.key == key }
    }
}

/// The two lines of a Needs Me row in the calm look: what it asks or is called, and the one thing that tells why.
nonisolated struct NeedsMeLine: Equatable, Sendable {
    var title: String
    var detail: String?
    var danger = false
    /// The why is good news to act on ("Ready to review"), said in the accent where it stands alone.
    var ready = false

    init(_ item: DecisionItem, question: String?) {
        switch item.kind {
        case .task(let task):
            title = question ?? task.title
            let pull = task.prStatus
            if let run = item.overnight {
                title = task.title
                detail = run.warnings.first.map { String($0.dropLast()) } ?? run.line
                danger = run.status == "failed"
            } else if question != nil {
                detail = task.title
            } else if task.newReply == true, let reply = task.emailReply {
                detail = "\(reply.fromName) replied"
                ready = true
            } else if item.section == "ai_review" {
                detail = item.reason
            } else if let problem = pull.flatMap({ $0.checksFailing ? "CI failing" : $0.changesRequested ? "Changes requested" : $0.hasConflict ? "Merge conflict" : nil }) {
                detail = problem
                danger = true
            } else if pull?.review == "approved" {
                detail = "Approved, ready to merge"
                ready = true
            } else if pull?.checks == "passing" {
                detail = "Ready to review"
                ready = true
            } else if item.section == "assigned", let by = task.assignedBy {
                detail = "From \(by)"
            } else if item.section == "overdue", let due = task.dueDate {
                detail = "Due \(Day.short(due))"
                danger = true
            } else {
                detail = task.projectName ?? task.clientName
            }
        case .review(let request):
            title = request.title
            detail = [request.id, request.author].compactMap(\.self).joined(separator: "  ")
        case .mention(let mention):
            title = mention.title
            detail = mention.by.map { "From \($0)" } ?? mention.ref
        case .email(let email):
            title = email.subject
            detail = email.fromName
        }
    }
}

/// Needs Me's list in four lots, by what is asked of you. The server's sections keep their order within each.
nonisolated enum NeedsMeGroup: Int, CaseIterable, Sendable {
    case overnight, review, answer, new, late

    var title: String {
        switch self {
        case .overnight: "Overnight"
        case .review: "Review"
        case .answer: "Answer"
        case .new: "New to you"
        case .late: "Late"
        }
    }

    init(section: String) {
        switch section {
        case "overnight": self = .overnight
        case "agents", "responses": self = .answer
        case "overdue", "follow_up", "follow_ups": self = .late
        case "mentions", "email", "replies", "assigned", "woke": self = .new
        default: self = .review
        }
    }

    /// The items as the list shows them, so the arrows go down it in order.
    static func ordered(_ items: [DecisionItem]) -> [DecisionItem] {
        allCases.flatMap { group in items.filter { NeedsMeGroup(section: $0.section) == group } }
    }
}

extension NeedsMeLine {
    /// Whose it is (under the title, at the start) and why it is here (at the end). `question` is what an agent asks, the title then.
    static func parts(_ item: DecisionItem, line: NeedsMeLine, question: String?) -> (context: String?, why: String?) {
        let context: String? = switch item.kind {
        case .task(let task): task.projectName ?? task.clientName
        case .review(let request): request.id
        case .mention(let mention): mention.ref
        case .email: nil
        }
        if let run = item.overnight { return (context, run.line) }
        if question != nil { return (context, "Agent asked") }
        if case .review(let request) = item.kind { return (context, request.author) }
        if let detail = line.detail, detail != context {
            let short = ["From ", "Due "].first { detail.hasPrefix($0) }.map { String(detail.dropFirst($0.count)) }
            return (context, short ?? detail)
        }
        return (context, item.section == "responses" ? "Agent responded" : item.section == "woke" ? "Snooze ended" : item.section.hasPrefix("follow_up") ? "Follow up" : nil)
    }
}
