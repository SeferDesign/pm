import Foundation

/// What a task's Decide card can do when no agent is asking, in the card's order: the card draws these, and their names are what the AI
/// chooses between. The web app's `actionNames` in `lib/decision-recommendation.js`.
nonisolated enum CardAction: CaseIterable, Sendable {
    case wrapUp, skipWrapUp, details, fix, openPullRequest, reply, markDone, gotIt, handled, waitThreeDays, snooze, chat, startAgent, waiting

    var title: String {
        switch self {
        case .wrapUp: "Wrap up"
        case .skipWrapUp: "Skip wrap-up"
        case .details: "Details"
        case .fix: "Fix with agent"
        case .openPullRequest: "Open pull request"
        case .reply: "Reply"
        case .markDone: "Mark done"
        case .gotIt: "Got it"
        case .handled: "Handled"
        case .waitThreeDays: "Wait 3 days"
        case .snooze: "Snooze"
        case .chat: "Chat with Agent"
        case .startAgent: "Start an agent"
        case .waiting: "Waiting…"
        }
    }

    /// Whether it can be pressed: starting an agent needs the project's repository folder.
    func isEnabled(_ task: PMTask) -> Bool { self != .startAgent || task.projectRepoPath != nil }

    static func list(_ task: PMTask, wrappingUp: Bool, hasResponse: Bool) -> [CardAction] {
        let statusChangeable = task.kind != "pr" && task.canChangeStatus && !task.isDone
        let chats = task.threadStatus != nil && task.threadLink != nil
        return allCases.filter { action in
            switch action {
            case .wrapUp, .skipWrapUp, .details: wrappingUp
            case .fix: (task.prStatus.map { $0.checksFailing || $0.changesRequested } ?? false) && task.projectRepoPath != nil
            case .openPullRequest: task.prUrl.flatMap(URL.init(string:)) != nil
            case .reply: hasResponse
            case .markDone: statusChangeable
            case .gotIt: task.isNewlyAssigned
            case .handled, .waitThreeDays: ReplyOutcomes.applies(to: task) && task.canChangeStatus
            case .snooze: !task.isDone
            case .chat: chats
            case .startAgent: !chats && !task.isDone
            case .waiting: statusChangeable && task.hold != "waiting"
            }
        }
    }
}

/// What the AI is asked about a card (SDC-335): the card and the ask made ahead of it (SDC-346) build it here, so they ask the same thing
/// and share the answer. `key` is nil while there is nothing to ask.
nonisolated struct DecisionAsk: Sendable {
    var key: String?
    var request: RecommendationRequest

    private static func key(_ about: [String], _ choices: [String]) -> String? {
        choices.count > 1 ? (about + choices).joined(separator: "\n") : nil
    }

    /// The thread whose choices the AI is asked about: the first that offers some.
    static func openThread(_ asking: [TaskThread]) -> TaskThread? { asking.first { !($0.openQuestion?.options ?? []).isEmpty } }

    /// A task's card: an agent's choices when it marked none of them itself, else the card's actions. A question with no choices, or one
    /// the agent already recommends an answer to, asks nothing. `asking` and `response` are what was read of the task.
    static func task(_ task: PMTask, item: DecisionItem, asking: [TaskThread], response: AgentResponse?) -> DecisionAsk {
        let open = openThread(asking)
        let choices: [String]
        if asking.isEmpty {
            choices = CardAction.list(task, wrappingUp: item.wrapUp != nil, hasResponse: response != nil).filter { $0.isEnabled(task) }.map(\.title)
        } else if asking.contains(where: { $0.openQuestion?.options?.contains { $0.recommended == true } == true }) {
            choices = []
        } else {
            choices = open?.openQuestion?.options?.map(\.label) ?? []
        }
        let about = [item.key, task.sourceUpdatedAt ?? "", task.lastCommentAt ?? "", open?.openQuestion?.title ?? "", response?.finishedAt ?? ""]
        return DecisionAsk(key: key(about, choices), request: RecommendationRequest(choices: choices, taskId: task.id, why: item.reason))
    }

    /// An email's card. `latest` is what its newest message says, nil until read. Delete is left out: it is never recommended.
    static func email(_ email: Email, item: DecisionItem, latest: String?) -> DecisionAsk {
        let choices = ["Reply", "Archive", "Task", "Snooze"]
        // The day it came, not "2 hours ago": the same email has to read the same later, to be answered once.
        let context = ["Email: \(email.subject)", "From: \(email.fromName)", email.at.map { "Received: \($0.prefix(10))" }, latest.flatMap { $0.isEmpty ? nil : $0 } ?? email.snippet]
            .compactMap(\.self).joined(separator: "\n")
        return DecisionAsk(key: latest.flatMap { key([item.key, $0], choices) }, request: RecommendationRequest(choices: choices, context: context, why: item.reason))
    }
}

extension AppSession {
    /// Asks the AI about everything in the queue before its card is opened, so the recommendation is there when it is (SDC-346). One at a
    /// time: the Mac helper answers only a few at once, and a card you open asks for its own meanwhile.
    func recommendAhead(_ attention: Attention) {
        aheadQueue = attention
        guard aheadRun == nil else { return }
        aheadRun = Task {
            while !Task.isCancelled, let next = aheadQueue {
                aheadQueue = nil
                await askAhead(next)
            }
            aheadRun = nil
        }
    }

    /// One pass over the queue. An item already answered and unchanged is not read again; the pass stops when the AI cannot be asked.
    func askAhead(_ attention: Attention) async {
        let questions = Dictionary(attention.sections.flatMap(\.items).compactMap { item in
            item.question.map { (item.key, "\($0.threadId) \($0.title ?? "") \($0.body ?? "")") }
        }, uniquingKeysWith: { first, _ in first })
        for item in DecisionQueue(attention: attention).items {
            // A newer answer from the server is waiting: start over with that.
            if Task.isCancelled || aheadQueue != nil { return }
            let ask: DecisionAsk
            let stamp: String
            switch item.kind {
            case .task(let task):
                stamp = [Day.today(), item.key, item.section, String(task.hashValue), questions[item.key] ?? ""].joined(separator: "\n")
                if aheadAnswered.contains(stamp) { continue }
                var detail: TaskDetail?
                if task.threadStatus != nil || task.hold == "in_review" {
                    // Could not be read: looked at again next time.
                    guard let found: TaskDetail = try? await get("/tasks/\(task.id)") else { continue }
                    detail = found
                }
                ask = .task(task, item: item, asking: detail?.threadStates.filter { $0.openQuestion != nil } ?? [], response: detail?.agentResponse)
            case .email(let email):
                stamp = [Day.today(), item.key, String(email.hashValue)].joined(separator: "\n")
                if aheadAnswered.contains(stamp) { continue }
                guard let thread = try? await emailThread(email) else { continue }
                ask = .email(email, item: item, latest: thread.latestText ?? "")
            case .review, .mention:
                continue
            }
            if let key = ask.key {
                _ = await recommendation(key, ask.request)
                if recommendationAsks[key] == nil { return }
            }
            aheadAnswered.insert(stamp)
        }
    }
}
