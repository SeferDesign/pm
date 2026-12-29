import Foundation

/// A pull request of a task, opened in the pane beside the page (a sheet on the iPhone). pm reads it from GitHub when the pane opens, with the
/// task's account, and only a task's own pull requests can be read, so the task goes along with the address.
nonisolated struct PullRequestRef: Hashable, Identifiable, Sendable {
    var taskId: Int
    var url: String

    var id: String { "\(taskId) \(url)" }

    /// Whether pm reads this pull request live (GitHub's). Any other (Bitbucket's) stays a link out.
    var readsLive: Bool { Self.readsLive(url) }

    static func readsLive(_ url: String?) -> Bool {
        url?.range(of: #"^https://github\.com/[^/]+/[^/]+/pull/\d+"#, options: .regularExpression) != nil
    }

    /// "#150" for a pull request's address, or "Pull request" when it has no number to read.
    static func label(_ url: String?) -> String {
        guard let url, let found = url.range(of: #"/pull/(\d+)"#, options: .regularExpression) else { return "Pull request" }
        return "#" + url[found].dropFirst("/pull/".count)
    }
}

/// What GET /tasks/:id/pull-request?url= says about one pull request: what it is, how it is going (checks, review, open comments) and what it says.
nonisolated struct PullRequestDetails: Decodable, Hashable, Sendable {
    var number: Int
    var title: String
    var url: String
    var draft: Bool?
    /// "open", "merged" or "closed".
    var state: String?
    var author: String?
    var body: String?
    var headRef: String?
    var baseRef: String?
    var createdAt: String?
    var mergedAt: String?
    var closedAt: String?
    var additions: Int?
    var deletions: Int?
    var changedFiles: Int?
    var commitCount: Int?
    var labels: [String]?
    var reviewers: [Reviewer]?
    var checks: [Check]?
    /// Where Dispatch shows the run of these checks, when the server knows Dispatch.
    var dispatchUrl: String?
    var threads: [ReviewThread]?
    var prChecks: String?
    var prReview: String?
    var prMergeable: String?
    var prThreads: Int?
    /// The commit that was on screen: a merge is refused if more was pushed since.
    var headSha: String?
    /// Whether pm offers to merge it (open, ready, free of conflicts, no check failing, by an account that may).
    var canMerge: Bool?
    /// A preview deployment of it, where the repository has one.
    var previewUrl: String?
    var mergeMethod: String?

    nonisolated struct Reviewer: Decodable, Hashable, Sendable, Identifiable {
        var name: String
        /// "approved", "changes_requested", "commented" or "requested" (asked, has not answered).
        var state: String

        var id: String { name }

        var icon: String {
            switch state {
            case "approved": "circle-check"
            case "changes_requested": "message-square-warning"
            case "commented": "message-square"
            default: "hourglass"
            }
        }

        var text: String {
            switch state {
            case "approved": "Approved"
            case "changes_requested": "Requested changes"
            case "commented": "Commented"
            default: "Review requested"
            }
        }
    }

    nonisolated struct Check: Decodable, Hashable, Sendable, Identifiable {
        var name: String
        /// "passing", "failing" or "pending".
        var state: String
        var url: String?
        var suiteId: Int?

        var id: String { "\(name)#\(suiteId ?? 0)" }

        var icon: String {
            switch state {
            case "passing": "circle-check"
            case "failing": "circle-x"
            default: "circle-dashed"
            }
        }

        var text: String {
            switch state {
            case "passing": "Passing"
            case "failing": "Failing"
            default: "Running"
            }
        }
    }

    nonisolated struct ReviewThread: Decodable, Hashable, Sendable {
        var path: String?
        var line: Int?
        var outdated: Bool?
        var comments: [Comment]?

        nonisolated struct Comment: Decodable, Hashable, Sendable {
            var author: String
            var body: String
        }

        /// "web/Footer.js:42", or "General" for a comment on the pull request itself.
        var place: String { path.map { $0 + (line.map { ":\($0)" } ?? "") + (outdated == true ? " (outdated)" : "") } ?? "General" }
    }

    /// Draft, Open, Merged or Closed.
    var stateText: String {
        switch state {
        case "merged": "Merged"
        case "closed": "Closed"
        default: draft == true ? "Draft" : "Open"
        }
    }

    var isLive: Bool { state != "merged" && state != "closed" }

    /// What it stands at, as for a task: checks, review, open comments and conflicts.
    var standing: PRStatus { PRStatus(checks: prChecks, review: prReview, mergeable: prMergeable, threads: prThreads, headRef: headRef) }

    /// The checks with what needs a look first: failing, then running, then passing.
    var checksByNeed: [Check] {
        let all = checks ?? []
        return ["failing", "pending", "passing"].flatMap { state in all.filter { $0.state == state } }
    }

    /// "1 failing, 1 running, 5 passing"; empty with no checks.
    var checkSummary: String {
        let all = checks ?? []
        return [("failing", "failing"), ("pending", "running"), ("passing", "passing")].compactMap { state, word in
            let count = all.filter { $0.state == state }.count
            return count > 0 ? "\(count) \(word)" : nil
        }.joined(separator: ", ")
    }

    /// When it was opened, merged or closed: "opened", with its moment.
    var happened: (verb: String, moment: Date)? {
        let (verb, text) = state == "merged" ? ("merged", mergedAt) : state == "closed" ? ("closed", closedAt) : ("opened", createdAt)
        return text.flatMap(ISO8601DateFormatter.moment).map { (verb, $0) }
    }
}
