import Foundation

// MARK: Linear's projects, and what pm follows of them (GET /linear/overview)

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
    var pmProjects: [LinearFollower]
    var viaTeam: [LinearFollower]

    var finished: Bool { statusType == "completed" || statusType == "canceled" }
}

/// One of Linear's own limits on a resource (labels, views, issues in a team), which does not depend on the plan.
nonisolated struct LinearQuota: Decodable, Hashable, Identifiable, Sendable {
    var key: String
    var name: String
    var description: String?
    var limit: Double
    /// "workspace", "team", "project" or "initiative": what the limit applies to.
    var scope: String

    var id: String { key }
    var scopeLabel: String {
        switch scope {
        case "workspace": "whole workspace"
        case "team": "each team"
        case "project": "each project"
        case "initiative": "each initiative"
        default: scope
        }
    }
}

/// A connected Linear workspace's plan and how full its issue limit is (the web app's Limits section).
nonisolated struct LinearWorkspaceLimits: Decodable, Hashable, Identifiable, Sendable {
    nonisolated enum Level: Sendable { case ok, near, full }

    var id: String
    var workspace: String
    var account: String?
    /// "free", "trial", or the paid plan's name.
    var plan: String
    var trialEndsAt: String?
    var issueCount: Int
    /// Only the Free plan limits issues.
    var issueLimit: Int?
    var issuesCreated: Int?
    var quotas: [LinearQuota]
    var note: String?

    var planName: String { plan.prefix(1).uppercased() + plan.dropFirst() }
    var left: Int? { issueLimit.map { max(0, $0 - issueCount) } }
    /// 0...1.
    var fraction: Double? { issueLimit.map { $0 > 0 ? min(1, Double(issueCount) / Double($0)) : 1 } }
    var level: Level {
        guard let limit = issueLimit else { return .ok }
        return issueCount >= limit ? .full : Double(issueCount) >= Double(limit) * 0.9 ? .near : .ok
    }
}

nonisolated struct LinearOverview: Decodable, Sendable {
    var connected: Bool
    var projects: [LinearProject]
    /// Absent from an older server.
    var limits: [LinearWorkspaceLimits]?
    var problems: [String]?
}
