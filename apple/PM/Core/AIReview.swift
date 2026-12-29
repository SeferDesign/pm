import Foundation

/// A second agent's review of one of a task's pull requests (the latest for each): what it would not merge. The web app's `lib/ai-review.js`.
nonisolated struct AIReview: Decodable, Hashable, Identifiable, Sendable {
    nonisolated struct Finding: Decodable, Hashable, Sendable {
        /// "must_fix" or "consider".
        var level: String
        var title: String
        var file: String?
        var line: Int?
        var why: String?

        var isMustFix: Bool { level == "must_fix" }
        var levelText: String { isMustFix ? "Must fix" : "Consider" }
        /// "app/cart.js:12".
        var place: String? { file.flatMap { $0.isEmpty ? nil : $0 }.map { name in line.map { "\(name):\($0)" } ?? name } }
    }

    let id: Int
    var prUrl: String
    var headSha: String?
    /// "running", "passed", "changes" or "failed".
    var status: String
    var findings: [Finding]
    var meetsTask: String?
    var error: String?
    var provider: String?
    var model: String?
    /// The reviewer's thread in T3 Code.
    var link: String?
    /// The findings sent to the author, by their place in `findings`.
    var sent: [Int]?
    var sentAt: String?
    var dismissedAt: String?
    var createdAt: String?
    var finishedAt: String?

    enum State: Sendable { case running, failed, stale, sent, changes, passed }

    /// What Needs Me's result ("2 to fix", "Passed") reads as in a row.
    static func standing(_ result: String?) -> String? {
        result.flatMap { $0.isEmpty ? nil : $0 == "Passed" ? "AI review passed" : "AI review: \($0)" }
    }

    /// The review of the pull request on screen, unless dismissed.
    static func of(_ reviews: [AIReview], url: String) -> AIReview? { reviews.first { $0.prUrl == url && $0.dismissedAt == nil } }

    /// `headSha` is the pull request's commit now, when known: a review of an older one is stale.
    func state(head: String?) -> State {
        if status == "running" { return .running }
        if status == "failed" { return .failed }
        if let head, let headSha, head != headSha { return .stale }
        if sentAt != nil { return .sent }
        return status == "changes" ? .changes : .passed
    }

    var mustFix: Int { findings.filter(\.isMustFix).count }
    /// What is ticked to start with.
    var mustFixIndices: Set<Int> { Set(findings.indices.filter { findings[$0].isMustFix }) }

    func title(_ state: State) -> String {
        switch state {
        case .running: "AI review"
        case .failed: "AI review failed"
        case .stale: "New commits since the AI review"
        case .sent: "AI review: \(sent?.count ?? 0) sent to the author"
        case .passed: "AI review passed"
        case .changes: "AI review: \(mustFix) to fix"
        }
    }

    /// Beside the title, each on its own: how long it has been running, else the model and when it finished.
    func notes(_ state: State, now: Date = Date()) -> [String] {
        let parts: [String?]
        switch state {
        case .running: return [AgentTime.short(createdAt, now: now).map { "Running for \($0)" } ?? "Running"]
        case .failed: return []
        case .passed:
            let consider = findings.count - mustFix
            parts = [model, consider > 0 ? "\(consider) to consider" : nil]
        case .stale, .sent, .changes:
            parts = [model, finishedAt.flatMap(ISO8601DateFormatter.moment).map { $0.formatted(.relative(presentation: .named)) }]
        }
        return parts.compactMap(\.self)
    }

    /// AI review reads GitHub pull requests only, in a folder of the project's.
    static func canReview(_ task: PMTask, url: String?) -> Bool {
        url?.hasPrefix("https://github.com/") == true && !(task.projectRepos ?? task.projectRepoPath.map { [$0] } ?? []).isEmpty
    }
}
