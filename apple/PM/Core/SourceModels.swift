import Foundation

// What the pm API returns for connecting a source and onboarding a client: the repositories, locations and owners an account can see,
// and the answer to onboarding. Split from Models.swift, which the file-size test keeps under 900 lines.

/// A GitHub or Bitbucket repository one of the connected accounts can see, from GET /accounts/{github,bitbucket}/repos.
nonisolated struct GithubRepo: Decodable, Hashable, Sendable {
    var fullName: String
    var description: String?
    var `private`: Bool?
    /// The login of the account that sees it.
    var account: String?
}

nonisolated struct GithubRepos: Decodable, Sendable {
    var repos: [GithubRepo]
    var problems: [String]?
}

/// A ClickUp space, folder or list, a Linear team or project, or a Jira project a connected account can see, from
/// GET /accounts/{clickup,linear,jira}/locations.
nonisolated struct SourceLocation: Decodable, Hashable, Sendable {
    var kind: String
    var id: String
    var name: String
    /// Where it sits: "Workspace › Space › Folder".
    var path: String?
    var account: String?

    /// What a project's `*_targets` takes for it: a ClickUp list is its bare id, anything else is `kind:id`.
    var reference: String { kind == "list" ? id : "\(kind):\(id)" }
}

nonisolated struct SourceLocations: Decodable, Sendable {
    var locations: [SourceLocation]
    var problems: [String]?
}

/// Which sources have an account (or token) connected, from GET /session.
nonisolated struct SessionSources: Decodable, Sendable {
    nonisolated struct Sources: Decodable, Sendable { var linear: Bool; var github: Bool? }
    var sources: Sources
}

/// What POST /onboarding takes. A client (the default): its name and optionally a first project. A project (`kind` "project"): the
/// client's slug and the project's name. Either can ask for an empty GitHub repository. Nothing is made in Linear or ClickUp.
nonisolated struct OnboardingBody: Encodable, Sendable {
    var kind: String?
    var client: String?
    var name: String?
    var projectName: String?
    /// A GitHub repository to make for the project, which the project then follows.
    var newGithubRepo: NewGithubRepo?
    /// Where the first project's tasks already are, and the account that reads each.
    var githubRepos: [String]?
    var clickupTargets: [String]?
    var linearTargets: [String]?
    var githubAccountId: Int?
    var clickupAccountId: Int?
    var linearAccountId: Int?

    /// Links what was chosen for the first project (a new repository leaves no room for a linked one).
    mutating func link(_ project: ProjectDraft) {
        guard projectName != nil else { return }
        if newGithubRepo == nil, !project.githubRepos.isEmpty { githubRepos = project.githubRepos; githubAccountId = project.githubAccountId }
        if !project.clickup.isEmpty { clickupTargets = project.clickup.map(\.reference); clickupAccountId = project.clickupAccountId }
        if !project.linear.isEmpty { linearTargets = project.linear.map(\.reference); linearAccountId = project.linearAccountId }
    }

    init(kind: String? = nil, client: String? = nil, name: String? = nil, projectName: String? = nil, newGithubRepo: NewGithubRepo? = nil) {
        self.kind = kind
        self.client = client
        self.name = name
        self.projectName = projectName
        self.newGithubRepo = newGithubRepo
    }
}

/// A GitHub repository to make (POST /github/repos, or `new_github_repo` in POST /onboarding): empty, and private unless said otherwise.
nonisolated struct NewGithubRepo: Encodable, Equatable, Sendable {
    var name: String
    /// An organization, or the account's own login.
    var owner: String
    var `private`: Bool
    /// The connected GitHub account that makes it (nil: any that can).
    var account: Int?
}

/// Where a connected GitHub account can make a repository, from GET /accounts/github/owners.
nonisolated struct GithubOwner: Decodable, Hashable, Sendable {
    var login: String
    /// "user" or "org".
    var kind: String
    var avatarUrl: String?
    var accountId: Int?
    var account: String?

    /// Unique across accounts: two of them can both belong to one organization.
    var key: String { "\(accountId.map(String.init) ?? ""):\(login)" }
}

nonisolated struct GithubOwners: Decodable, Sendable {
    var owners: [GithubOwner]
    var problems: [String]?
}

/// What POST /github/repos answers.
nonisolated struct MadeRepo: Decodable, Sendable {
    nonisolated struct Repo: Decodable, Sendable { var fullName: String; var url: String }
    var repo: Repo
    var message: String?
}

nonisolated struct Onboarded: Decodable, Sendable {
    nonisolated struct Github: Decodable, Sendable { var repo: MadeRepo.Repo? }
    var client: Client
    var project: Project?
    var github: Github?
    var message: String?
}
