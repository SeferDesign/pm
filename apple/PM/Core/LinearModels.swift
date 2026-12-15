import Foundation

// MARK: Linear's projects and initiatives, and what pm follows of them (GET /linear/overview)

/// A pm client named on the Linear screen.
nonisolated struct LinearClientRef: Decodable, Hashable, Sendable {
    var id: Int
    var slug: String
    var name: String
    var color: String?
}

/// A pm project that follows a Linear project (or reads it through its team).
nonisolated struct LinearFollower: Decodable, Hashable, Identifiable, Sendable {
    var id: Int
    var slug: String
    var name: String
    var clientSlug: String?
    var clientName: String?
    /// The way the router addresses it.
    var ref: String { "\(clientSlug ?? "")/\(slug)" }
}

nonisolated struct LinearProject: Decodable, Hashable, Identifiable, Sendable {
    nonisolated struct Team: Decodable, Hashable, Sendable { var key: String; var name: String }
    nonisolated struct Initiative: Decodable, Hashable, Sendable { var id: String; var name: String }

    var id: String
    /// The short id at the end of its address, which is how pm projects follow it.
    var slugId: String
    var name: String
    var url: String?
    var status: String?
    var statusType: String?
    var accountId: Int?
    var account: String?
    var teams: [Team]
    var initiatives: [Initiative]
    var pmProjects: [LinearFollower]
    var viaTeam: [LinearFollower]
    /// The pm client its initiative is tied to, for the client of a project made from it.
    var suggestedClient: LinearClientRef?

    var finished: Bool { statusType == "completed" || statusType == "canceled" }
}

nonisolated struct LinearInitiative: Decodable, Hashable, Identifiable, Sendable {
    var id: String
    var name: String
    var url: String?
    var status: String?
    var projectCount: Int
    var accountId: Int?
    var account: String?
    var client: LinearClientRef?
}

nonisolated struct LinearOverview: Decodable, Sendable {
    var connected: Bool
    var projects: [LinearProject]
    var initiatives: [LinearInitiative]
    var problems: [String]?
}

/// What POST /clients takes to make a client tied to a Linear initiative.
nonisolated struct LinearClientBody: Encodable, Sendable {
    nonisolated struct Initiative: Encodable, Sendable {
        var id: String
        var name: String
        var url: String?
    }
    var name: String
    var linearInitiative: Initiative
}
