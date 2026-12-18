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

/// A Linear team (or project) one of the connected accounts can see, from GET /accounts/linear/locations.
nonisolated struct LinearLocation: Decodable, Hashable, Sendable {
    var kind: String
    /// The team's key (ENG).
    var id: String
    var name: String
    var accountId: Int?
    var account: String?
    /// Unique across accounts: two Linear workspaces can have a team with the same key.
    var key: String { "\(accountId ?? 0):\(id)" }
}

nonisolated struct LinearLocations: Decodable, Sendable {
    var locations: [LinearLocation]
    var problems: [String]?
}

/// Which sources have an account (or token) connected, from GET /session.
nonisolated struct SessionSources: Decodable, Sendable {
    nonisolated struct Sources: Decodable, Sendable { var linear: Bool; var github: Bool? }
    var sources: Sources
}

/// What POST /onboarding takes. A client: its name and management, with Linear's team and account only for internal work with a
/// first project. A project (`kind` "project"): the client's slug, the project's name, and the Linear team and account.
nonisolated struct OnboardingBody: Encodable, Sendable {
    var kind: String?
    var client: String?
    var name: String?
    var management: String?
    var projectName: String?
    var linearTeam: String?
    var linearAccount: Int?
    /// A GitHub repository to make for the project, which the project then follows.
    var newGithubRepo: NewGithubRepo?

    init(kind: String? = nil, client: String? = nil, name: String? = nil, management: String? = nil, projectName: String? = nil, linearTeam: String? = nil, linearAccount: Int? = nil, newGithubRepo: NewGithubRepo? = nil) {
        self.kind = kind
        self.client = client
        self.name = name
        self.management = management
        self.projectName = projectName
        self.linearTeam = linearTeam
        self.linearAccount = linearAccount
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

/// Which Linear account each initiative is in, from GET /accounts/linear/initiatives.
nonisolated struct LinearInitiativeAccounts: Decodable, Sendable {
    nonisolated struct Item: Decodable, Sendable { var id: String; var accountId: Int? }
    var initiatives: [Item]
}

nonisolated struct Onboarded: Decodable, Sendable {
    var client: Client
    var project: Project?
    var message: String?
}
