import Foundation

/// A ClickUp list, folder or space, a Linear team or project, or a Jira project a draft follows: what the API takes back
/// (`reference`: a list's id, `space:123`, `team:ENG`, `project:WEB`, or an address), and what the form shows for it.
nonisolated struct ProjectPlace: Hashable, Identifiable, Sendable {
    var reference: String
    var title: String
    /// "space", "folder", "list", "team" or "project", when known.
    var kind: String?
    /// Who it is, whichever way it was written down: `kind:id` (a link to a space and `space:123` are the same place).
    var identity: String
    var id: String { reference }

    init(reference: String, title: String? = nil, kind: String? = nil, identity: String? = nil) {
        self.reference = reference
        self.title = title ?? reference
        self.kind = kind
        self.identity = identity ?? reference
    }

    /// What the server has: named when it has a name, its kind when it has one.
    init?(_ target: SourceTarget, reference: String?) {
        guard let reference else { return nil }
        self.init(reference: reference, title: target.name.flatMap { $0.isEmpty ? nil : $0 } ?? target.id ?? reference, kind: target.kind,
                  identity: target.id.map { "\(target.kind.flatMap { $0.isEmpty ? nil : $0 } ?? "list"):\($0)" })
    }

    /// "List", "Space", "Team": how a chip or a row says what kind of place it is.
    var kindLabel: String? { kind.flatMap { $0.isEmpty ? nil : $0.capitalized } }
}

/// A project as the form edits it, turned into the API's body when saved. Blank fields are sent as null, so clearing a field on
/// screen clears it on the server.
nonisolated struct ProjectDraft: Equatable, Sendable {
    enum PullRequest: String, CaseIterable, Sendable {
        case client, yes, no

        var title: String {
            switch self {
            case .client: "Follow the client"
            case .yes: "Open one when done"
            case .no: "Don't unless asked"
            }
        }

        var icon: String {
            switch self {
            case .client: "users"
            case .yes: "git-pull-request"
            case .no: "git-pull-request-closed"
            }
        }
    }

    var clientId: Int?
    var name = ""
    var slug = ""
    var description = ""
    var taskKey = ""
    var status = "active"
    /// The day the project is due ("YYYY-MM-DD"), or "" for none. A date a source reports is used only while this is empty.
    var targetDate = ""
    /// The folders on the Mac agents work in, the first being the main one.
    var repos: [String] = []
    var baseBranch = ""
    /// The GitHub repositories (owner/name) it follows.
    var githubRepos: [String] = []
    var clickup: [ProjectPlace] = []
    var linear: [ProjectPlace] = []
    var jira: [ProjectPlace] = []
    /// The Bitbucket repositories (workspace/repo) it follows.
    var bitbucketRepos: [String] = []
    /// The connected account that reads each source's places: nil is any account that can see them.
    var githubAccountId: Int?
    var clickupAccountId: Int?
    var linearAccountId: Int?
    var jiraAccountId: Int?
    var bitbucketAccountId: Int?
    var instructions = ""
    var pullRequest = PullRequest.client
    /// Merge when an agent finishes (off unless turned on).
    var autoMerge = false
    /// Move the task to In Review once its pull request is merged (off unless turned on; only for a project that merges when done).
    var reviewOnMerge = false
    /// Mark the task done once its pull request is merged (off unless turned on; only for a project that merges when done). It takes the place of In Review.
    var finishOnMerge = false
    /// A second agent reviews each pull request; it takes the place of merging when done.
    var aiReview = false
    var autoFix = false
    var reviewProvider = ""
    var reviewModel = ""
    var assignedOnly = true
    var agentProvider = ""
    var agentModel = ""
    /// "" follows the choice in Settings.
    var agentApp = ""
    var researchApp = ""

    static let statuses = ["active", "paused", "done"]

    init(clientId: Int? = nil) { self.clientId = clientId }

    init(_ project: Project) {
        clientId = project.clientId
        name = project.name
        slug = project.slug
        description = project.description ?? ""
        taskKey = project.taskKey ?? ""
        status = project.status ?? "active"
        targetDate = project.ownTargetDate ?? ""
        repos = project.repos ?? project.repoPath.map { [$0] } ?? []
        baseBranch = project.baseBranch ?? ""
        githubRepos = project.githubRepos ?? project.githubRepo.map { [$0] } ?? []
        clickup = (project.clickupTargets ?? []).compactMap { ProjectPlace($0, reference: $0.reference) }
        linear = (project.linearTargets ?? []).compactMap { ProjectPlace($0, reference: $0.reference) }
        jira = (project.jiraTargets ?? []).compactMap { ProjectPlace($0, reference: $0.jiraReference) }
        bitbucketRepos = project.bitbucketRepos ?? []
        githubAccountId = project.githubAccountId
        clickupAccountId = project.clickupAccountId
        linearAccountId = project.linearAccountId
        jiraAccountId = project.jiraAccountId
        bitbucketAccountId = project.bitbucketAccountId
        instructions = project.instructions ?? ""
        pullRequest = project.autoPr == nil ? .client : project.autoPr == true ? .yes : .no
        autoMerge = project.autoMerge ?? false
        reviewOnMerge = project.reviewOnMerge ?? false
        finishOnMerge = project.finishOnMerge ?? false
        aiReview = project.aiReview ?? false
        autoFix = project.autoFix ?? false
        reviewProvider = project.reviewProvider ?? ""
        reviewModel = project.reviewModel ?? ""
        assignedOnly = project.assignedOnly ?? true
        agentProvider = project.agentProvider ?? ""
        agentModel = project.agentModel ?? ""
        agentApp = project.agentApp ?? ""
        researchApp = project.researchApp ?? ""
    }

    /// A project needs a name, and a new one needs a client.
    func isValid(creating: Bool) -> Bool {
        !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && (!creating || clientId != nil)
    }

    private func text(_ value: String) -> JSONValue {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? .null : .string(trimmed)
    }

    private func strings(_ values: [String]) -> JSONValue {
        .array(values.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.map(JSONValue.string))
    }

    private func account(_ id: Int?) -> JSONValue { id.map(JSONValue.int) ?? .null }

    /// Whether the project reads from a source ("github", "clickup", "linear", "jira", "bitbucket"): it follows a place there, or an account is chosen.
    func reads(from source: String) -> Bool {
        switch source {
        case "github": !githubRepos.isEmpty || githubAccountId != nil
        case "clickup": !clickup.isEmpty || clickupAccountId != nil
        case "linear": !linear.isEmpty || linearAccountId != nil
        case "jira": !jira.isEmpty || jiraAccountId != nil
        case "bitbucket": !bitbucketRepos.isEmpty || bitbucketAccountId != nil
        default: false
        }
    }

    /// Stops reading from a source: its places and its account are emptied.
    mutating func clear(_ source: String) {
        switch source {
        case "github": githubRepos = []; githubAccountId = nil
        case "clickup": clickup = []; clickupAccountId = nil
        case "linear": linear = []; linearAccountId = nil
        case "jira": jira = []; jiraAccountId = nil
        case "bitbucket": bitbucketRepos = []; bitbucketAccountId = nil
        default: break
        }
    }

    /// The body for POST /projects (`creating`) or PATCH /projects/:ref.
    func body(creating: Bool) -> [String: JSONValue] {
        var body: [String: JSONValue] = [
            "name": .string(name.trimmingCharacters(in: .whitespacesAndNewlines)),
            // The server makes the slug from the name when it is blank; a project that exists keeps the one it has.
            "slug": slug.trimmingCharacters(in: .whitespaces).isEmpty ? .null : .string(slug.trimmingCharacters(in: .whitespaces)),
            "description": text(description),
            "task_key": text(taskKey.uppercased()),
            "status": .string(status),
            "target_date": targetDate.isEmpty ? .null : .string(targetDate),
            "repos": strings(repos),
            "base_branch": text(baseBranch),
            "github_repos": strings(githubRepos),
            "clickup_targets": strings(clickup.map(\.reference)),
            "linear_targets": strings(linear.map(\.reference)),
            "jira_targets": strings(jira.map(\.reference)),
            "bitbucket_repos": strings(bitbucketRepos),
            "github_account_id": account(githubAccountId),
            "clickup_account_id": account(clickupAccountId),
            "linear_account_id": account(linearAccountId),
            "jira_account_id": account(jiraAccountId),
            "bitbucket_account_id": account(bitbucketAccountId),
            "instructions": text(instructions),
            "auto_pr": pullRequest == .client ? .null : .bool(pullRequest == .yes),
            "auto_merge": .bool(autoMerge),
            "review_on_merge": .bool(reviewOnMerge),
            "finish_on_merge": .bool(finishOnMerge),
            "ai_review": .bool(aiReview),
            "auto_fix": .bool(autoFix),
            "review_provider": text(reviewProvider),
            "review_model": text(reviewModel),
            "assigned_only": .bool(assignedOnly),
            "agent_provider": text(agentProvider),
            "agent_model": text(agentModel),
            "agent_app": text(agentApp),
            "research_app": text(researchApp)
        ]
        if creating, let clientId { body["client_id"] = .int(clientId) }
        return body
    }
}

/// The sources a project can read its tasks from, in the order the form lists them.
nonisolated enum TaskSource {
    static let all = ["github", "clickup", "linear", "jira", "bitbucket"]

    static func name(_ source: String) -> String {
        ["github": "GitHub", "clickup": "ClickUp", "linear": "Linear", "jira": "Jira", "bitbucket": "Bitbucket"][source] ?? source.capitalized
    }
}
