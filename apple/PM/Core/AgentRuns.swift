import Foundation

/// One launch of an agent on a task and how it ended: what GET /tasks/:id/runs and GET /agent-runs say.
nonisolated struct AgentRun: Decodable, Hashable, Identifiable, Sendable {
    let id: Int
    var taskId: Int?
    var taskTitle: String?
    var app: String
    var provider: String?
    var model: String?
    /// "start", "reopened", "new_thread", "fix_ci" or "address_review".
    var kind: String
    var status: String
    var message: String?
    var threadLink: String?
    var thread: Thread?
    var startedAt: String
    var finishedAt: String?
    /// "merged", "pr_open", "closed", "no_pr", "working", "needs_you", "open", "failed", "starting" or "unknown".
    var outcome: String

    nonisolated struct Thread: Decodable, Hashable, Sendable {
        var status: String
        var prUrl: String?
        var prState: String?
    }

    var appName: String { Self.appName(app) }
    var who: String { model.map { "\(appName), \($0)" } ?? appName }
    var kindText: String { Self.kindText(kind) }
    var outcomeText: String { Self.outcomeText(outcome) }

    nonisolated static func appName(_ app: String) -> String {
        ["t3": "T3 Code", "claude": "Claude Code", "codex": "Codex"][app] ?? app
    }

    nonisolated static func kindText(_ kind: String) -> String {
        ["start": "Started", "reopened": "Reopened a thread", "new_thread": "New thread", "fix_ci": "Fix failing checks", "address_review": "Answer the review"][kind] ?? kind
    }

    nonisolated static func outcomeText(_ outcome: String) -> String {
        [
            "merged": "Pull request merged", "pr_open": "Pull request open", "closed": "Pull request closed",
            "no_pr": "Finished with no pull request", "working": "Working", "needs_you": "Needs you", "open": "Thread open",
            "failed": "Did not start", "starting": "Starting"
        ][outcome] ?? "Not followed"
    }
}

/// How agents did over some days: GET /agent-runs.
nonisolated struct AgentRunStats: Decodable, Sendable {
    var days: Int
    var runs: Int
    var followed: Int
    var merged: Int
    var byApp: [Row]
    var byModel: [Row]
    var byKind: [Row]
    /// How the AI reviews went (nil from an older server).
    var reviews: Reviews?
    var recent: [AgentRun]

    nonisolated struct Reviews: Decodable, Sendable {
        var byReviewer: [Reviewer]
        var byAuthor: [Author]
    }

    nonisolated struct Reviewer: Decodable, Hashable, Identifiable, Sendable {
        var id: String
        var model: String?
        var reviews: Int
        var passed: Int
        var mustFix: Int
        var dismissed: Int
    }

    nonisolated struct Author: Decodable, Hashable, Identifiable, Sendable {
        var id: String
        var app: String
        var model: String?
        var pulls: Int
        var passedFirst: Int
        var reviews: Int
    }

    nonisolated struct Row: Decodable, Hashable, Identifiable, Sendable {
        var id: String
        var app: String?
        var model: String?
        var kind: String?
        var runs: Int
        var merged: Int
        var failed: Int
        var unknown: Int
        var starting: Int

        /// Runs that were followed to an end: the ones a merged share can be said of.
        var followed: Int { runs - unknown - starting }
        var mergedText: String { followed > 0 ? "\(merged) of \(followed) merged" : "not followed" }
    }

    /// "4 runs, 1 ended in a merged pull request (25% of the 4 that were followed)."
    var summary: String {
        guard runs > 0 else { return "No agent has been started in this time." }
        let share = followed > 0 ? " (\(merged * 100 / followed)% of the \(followed) that were followed)" : ""
        return "\(runs) \(runs == 1 ? "run" : "runs"), \(merged) ended in a merged pull request\(share)."
    }
}

/// The latest runs' filters, sent to the server (`GET /agent-runs`), which narrows the list and leaves the totals.
nonisolated struct AgentRunFilter: Equatable, Sendable {
    var app = ""
    /// "default" for runs that named no model.
    var model = ""
    var kind = ""
    var outcome = ""
    var limit = 30

    static let outcomes = ["failed", "needs_you", "merged"]
    static let most = 200

    var isActive: Bool { !app.isEmpty || !model.isEmpty || !kind.isEmpty || !outcome.isEmpty }

    func query(days: Int) -> [String: String] {
        var query = ["days": String(days), "limit": String(limit)]
        if !app.isEmpty { query["app"] = app }
        if !model.isEmpty { query["model"] = model }
        if !kind.isEmpty { query["kind"] = kind }
        if !outcome.isEmpty { query["outcome"] = outcome }
        return query
    }
}

extension AgentRun {
    /// The runs under the day each started on (yours), in the order given.
    static func byDay(_ runs: [AgentRun]) -> [(day: String, runs: [AgentRun])] {
        var days: [(day: String, runs: [AgentRun])] = []
        for run in runs {
            let day = ISO8601DateFormatter.moment(run.startedAt).map(Day.string) ?? String(run.startedAt.prefix(10))
            if days.last?.day == day { days[days.count - 1].runs.append(run) } else { days.append((day, [run])) }
        }
        return days
    }
}
