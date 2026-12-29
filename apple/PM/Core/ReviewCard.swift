import Foundation

/// What the task page's review card says about its open pull request, the same words as the web page's.
nonisolated enum ReviewCard {
    /// The pull request the card is about: the first open one.
    static func pull(_ pulls: [TaskPullRequest]) -> TaskPullRequest? { pulls.first { $0.state == "open" } }

    /// "Ready to review" when it can be merged as it stands, else what is in the way. `details` is GitHub's answer; until it is read
    /// (or for a pull request pm cannot read) what pm last saw stands in.
    static func title(_ details: PullRequestDetails?, status: PRStatus?) -> String {
        if details?.state == "merged" { return "Merged" }
        if details?.state == "closed" { return "Closed" }
        if details?.draft == true { return "Draft" }
        let standing = details?.standing ?? status
        guard let standing else { return "Pull request" }
        if standing.hasConflict { return "Merge conflict" }
        if standing.checksFailing { return "CI failing" }
        if standing.changesRequested { return "Changes requested" }
        if standing.checks == "pending" { return "Checks running" }
        // GitHub has not said yet whether it merges cleanly.
        return standing.mergeable == "mergeable" ? "Ready to review" : "Pull request"
    }
}

/// The body of POST /tasks/:id/pull-request/merge.
nonisolated struct MergePullBody: Encodable, Sendable {
    var url: String
    var headSha: String
}

nonisolated struct MergedPull: Decodable, Sendable {
    var url: String?
    var message: String?
}
