import Foundation

/// A project as the form edits it: plain text for everything, turned into the API's body when saved. Blank fields are sent as
/// null, so clearing a field on screen clears it on the server.
nonisolated struct ProjectDraft: Equatable, Sendable {
    enum PullRequest: String, CaseIterable, Sendable {
        case client, yes, no

        var title: String {
            switch self {
            case .client: "Follow the client"
            case .yes: "Open one"
            case .no: "Don't"
            }
        }
    }

    var clientId: Int?
    var name = ""
    var slug = ""
    var description = ""
    var status = "active"
    /// One folder on the Mac per line.
    var repos = ""
    var baseBranch = ""
    /// One GitHub repository (owner/name) per line.
    var githubRepos = ""
    /// One ClickUp list, folder or space per line (ids, `space:123`, or addresses).
    var clickup = ""
    /// One Linear team or project per line (`team:ENG`, a team key, `project:<id>`, or addresses).
    var linear = ""
    /// The Linear account that reads them: set for a project made from a Linear project, left alone otherwise (any account).
    var linearAccountId: Int?
    /// One Jira project per line (`WEB`, `project:WEB`, or a link to the project or one of its issues).
    var jira = ""
    var notesFile = ""
    var instructions = ""
    var pullRequest = PullRequest.client
    var assignedOnly = true
    var agentProvider = ""
    var agentModel = ""
    /// "" follows the choice in Settings.
    var agentApp = ""

    static let statuses = ["active", "paused", "done"]

    init(clientId: Int? = nil) { self.clientId = clientId }

    init(_ project: Project) {
        clientId = project.clientId
        name = project.name
        slug = project.slug
        description = project.description ?? ""
        status = project.status ?? "active"
        repos = (project.repos ?? project.repoPath.map { [$0] } ?? []).joined(separator: "\n")
        baseBranch = project.baseBranch ?? ""
        githubRepos = (project.githubRepos ?? project.githubRepo.map { [$0] } ?? []).joined(separator: "\n")
        clickup = (project.clickupTargets ?? []).compactMap(\.reference).joined(separator: "\n")
        linear = (project.linearTargets ?? []).compactMap(\.reference).joined(separator: "\n")
        jira = (project.jiraTargets ?? []).compactMap(\.jiraReference).joined(separator: "\n")
        notesFile = project.notesFile ?? ""
        instructions = project.instructions ?? ""
        pullRequest = project.autoPr == nil ? .client : project.autoPr == true ? .yes : .no
        assignedOnly = project.assignedOnly ?? true
        agentProvider = project.agentProvider ?? ""
        agentModel = project.agentModel ?? ""
        agentApp = project.agentApp ?? ""
    }

    /// A new project that follows a Linear project: named like it, in the client its initiative is tied to, read by the account that sees it.
    init(following project: LinearProject) {
        clientId = project.suggestedClient?.id
        name = project.name
        linear = "project:\(project.slugId)"
        linearAccountId = project.accountId
    }

    /// A project needs a name, and a new one needs a client.
    func isValid(creating: Bool) -> Bool {
        !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && (!creating || clientId != nil)
    }

    private func text(_ value: String) -> JSONValue {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? .null : .string(trimmed)
    }

    private func lines(_ value: String) -> JSONValue {
        .array(value.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.map(JSONValue.string))
    }

    /// The body for POST /projects (`creating`) or PATCH /projects/:ref.
    func body(creating: Bool) -> [String: JSONValue] {
        var body: [String: JSONValue] = [
            "name": .string(name.trimmingCharacters(in: .whitespacesAndNewlines)),
            // The server makes the slug from the name when it is blank; a project that exists keeps the one it has.
            "slug": slug.trimmingCharacters(in: .whitespaces).isEmpty ? .null : .string(slug.trimmingCharacters(in: .whitespaces)),
            "description": text(description),
            "status": .string(status),
            "repos": lines(repos),
            "base_branch": text(baseBranch),
            "github_repos": lines(githubRepos),
            "clickup_targets": lines(clickup),
            "linear_targets": lines(linear),
            "jira_targets": lines(jira),
            "notes_file": text(notesFile),
            "instructions": text(instructions),
            "auto_pr": pullRequest == .client ? .null : .bool(pullRequest == .yes),
            "assigned_only": .bool(assignedOnly),
            "agent_provider": text(agentProvider),
            "agent_model": text(agentModel),
            "agent_app": text(agentApp)
        ]
        if creating, let clientId { body["client_id"] = .int(clientId) }
        if creating, let linearAccountId { body["linear_account"] = .int(linearAccountId) }
        return body
    }
}
