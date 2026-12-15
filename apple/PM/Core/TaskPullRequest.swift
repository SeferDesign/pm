import Foundation

/// One pull request on a task's page: its state, where its checks and review stand, and when pm last looked.
nonisolated struct TaskPullRequest: Hashable, Identifiable, Sendable {
    var url: String
    /// "open", "merged" or "closed".
    var state = "open"
    var status: PRStatus?
    /// When pm last looked (ISO 8601).
    var checkedAt: String?
    var id: String { url }

    /// "#41", or "Pull request" when the address has no number (Bitbucket's).
    var number: String {
        url.range(of: #"/pull/(\d+)"#, options: .regularExpression).map { "#" + String(url[$0].dropFirst("/pull/".count)) } ?? "Pull request"
    }

    var stateText: String { state == "merged" ? "Merged" : state == "closed" ? "Closed" : "Open" }

    /// Every pull request a task has, once each: the task itself when it is one, the ones its agents opened (as T3 last said) and the open
    /// ones that name it. The same list the web page shows.
    static func of(_ detail: TaskDetail) -> [TaskPullRequest] {
        let task = detail.task
        var items: [TaskPullRequest] = []
        func add(_ url: String?, _ change: (inout TaskPullRequest) -> Void) {
            guard let url, !url.isEmpty else { return }
            if let at = items.firstIndex(where: { $0.url == url }) { change(&items[at]) } else { var item = TaskPullRequest(url: url); change(&item); items.append(item) }
        }
        if task.kind == "pr" {
            add(task.url) {
                $0.state = !task.isDone ? "open" : (task.status ?? "").localizedCaseInsensitiveContains("merg") ? "merged" : "closed"
                $0.status = task.prStatus
                $0.checkedAt = task.updatedAt
            }
        }
        for thread in detail.threadStates {
            add(thread.prUrl) {
                $0.state = ["open", "merged", "closed"].contains(thread.prState ?? "") ? thread.prState! : "open"
                $0.checkedAt = thread.checkedAt
            }
        }
        for pull in detail.pullRequests {
            add(pull.url) {
                $0.status = pull.prStatus
                $0.checkedAt = $0.checkedAt ?? pull.updatedAt
            }
        }
        // The task's own view of the one pull request it follows, where the pull request itself is not a task pm keeps.
        if task.kind != "pr", let url = task.prUrl, let at = items.firstIndex(where: { $0.url == url }), items[at].status == nil { items[at].status = task.prStatus }
        return items
    }
}
