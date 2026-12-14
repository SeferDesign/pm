import Foundation

/// Tokens and an estimated cost for some usage: the totals `GET /usage`, a task's or a client's usage and each of their groups carry.
nonisolated struct UsageTotals: Decodable, Hashable, Sendable {
    var inputTokens = 0
    var outputTokens = 0
    var cacheReadTokens = 0
    var cacheCreationTokens = 0
    var totalTokens = 0
    var costUsd = 0.0
    /// Tokens of models with no price, which the cost leaves out.
    var unpricedTokens = 0

    var cachedTokens: Int { cacheReadTokens + cacheCreationTokens }

    /// "$12.40", "<$0.01", or "unknown" when none of the tokens had a price. It is an estimate, so screens label it so.
    var costText: String {
        if totalTokens > 0, unpricedTokens >= totalTokens { return "unknown" }
        if costUsd > 0, costUsd < 0.01 { return "<$0.01" }
        return String(format: "$%.2f", costUsd)
    }

    var tokensText: String { Usage.tokens(totalTokens) }
}

/// One line of a usage breakdown: a day, week or month, a model, a client or a task, with its totals.
nonisolated struct UsageGroup: Decodable, Hashable, Identifiable, Sendable {
    var period: String?
    var day: String?
    var model: String?
    var provider: String?
    var clientId: Int?
    var clientName: String?
    var clientSlug: String?
    var taskId: Int?
    var title: String?
    var projectName: String?
    var totals: UsageTotals

    private enum Keys: String, CodingKey { case period, day, model, provider, clientId, clientName, clientSlug, taskId, title, projectName }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: Keys.self)
        period = try container.decodeIfPresent(String.self, forKey: .period)
        day = try container.decodeIfPresent(String.self, forKey: .day)
        model = try container.decodeIfPresent(String.self, forKey: .model)
        provider = try container.decodeIfPresent(String.self, forKey: .provider)
        clientId = try container.decodeIfPresent(Int.self, forKey: .clientId)
        clientName = try container.decodeIfPresent(String.self, forKey: .clientName)
        clientSlug = try container.decodeIfPresent(String.self, forKey: .clientSlug)
        taskId = try container.decodeIfPresent(Int.self, forKey: .taskId)
        title = try container.decodeIfPresent(String.self, forKey: .title)
        projectName = try container.decodeIfPresent(String.self, forKey: .projectName)
        totals = try UsageTotals(from: decoder)
    }

    var id: String { [period, day, model, clientSlug, taskId.map(String.init), title].compactMap { $0 }.joined(separator: "|") }
}

/// A window of Claude's limits: how much is used and when it resets; no percent once it has reset since the reading.
nonisolated struct LimitWindow: Decodable, Hashable, Sendable {
    var percent: Int?
    var resetsAt: String?
    var resetSince: Bool?
    /// How far through the window it is (as of the reading), and where it ends if the pace holds (nil early in a window).
    var elapsedPercent: Int?
    var projectedPercent: Int?
    /// `ahead`, `on_track` or `behind`; nil once the window has reset.
    var pace: String?
    var over: Bool?
    var paceLabel: String? { over == true ? "At the limit" : ["ahead": "Ahead of pace", "on_track": "On track", "behind": "Behind pace"][pace ?? ""] }
    /// "40% of the window is gone; at this pace it reaches 300%, so it would run out before it resets."
    var paceText: String? {
        guard let elapsedPercent else { return nil }
        guard let projected = projectedPercent else { return "\(elapsedPercent)% of the window is gone." }
        return "\(elapsedPercent)% of the window is gone; at this pace it " + (projected > 100 ? "reaches \(projected)%, so it would run out before it resets." : "ends at \(projected)%.")
    }
}

nonisolated struct ProviderLimits: Decodable, Hashable, Sendable {
    var available: Bool
    var reason: String?
    var asOf: String?
    var ageMinutes: Int?
    var fiveHour: LimitWindow?
    var sevenDay: LimitWindow?
    var source: String?
}

nonisolated struct UsageLimits: Decodable, Hashable, Sendable {
    var claude: ProviderLimits

    /// The highest percentage among Claude's windows, for a warning when one is nearly used up.
    var claudeHighest: Int? { [claude.fiveHour?.percent, claude.sevenDay?.percent].compactMap { $0 }.max() }
}

/// How the last read of the logs on the Mac went, with a warning for anything that makes the numbers too low or too old.
nonisolated struct UsageReading: Decodable, Hashable, Sendable {
    var available: Bool
    var ageMinutes: Int?
    var files: Int?
    var messages: Int?
    var warnings: [String]
}

/// `GET /usage`: the account's usage for the last days, with the limits.
nonisolated struct UsageSummary: Decodable, Sendable {
    var from: String
    var to: String
    var by: String
    var totals: UsageTotals
    var series: [UsageGroup]
    var byModel: [UsageGroup]
    var byClient: [UsageGroup]
    var topTasks: [UsageGroup]
    var notTiedToATask: UsageTotals
    var limits: UsageLimits?
    var reading: UsageReading?
}

/// `GET /tasks/:id/usage` and `GET /clients/:ref/usage`.
nonisolated struct ItemUsage: Decodable, Sendable {
    var branch: String?
    var totals: UsageTotals
    var byDay: [UsageGroup]
    var byModel: [UsageGroup]
    var topTasks: [UsageGroup]?
}

nonisolated enum Usage {
    /// 1234 -> "1.2k", 3_400_000 -> "3.4M".
    static func tokens(_ count: Int) -> String {
        let value = Double(max(count, 0))
        if value >= 1e9 { return String(format: "%.1fB", value / 1e9) }
        if value >= 1e6 { return String(format: "%.1fM", value / 1e6) }
        if value >= 1e3 { return String(format: "%.0fk", value / 1e3) }
        return String(Int(value))
    }

    /// "5-hour window: 32%" and when it resets, or that it reset since the reading.
    static func windowText(_ name: String, _ window: LimitWindow?) -> String? {
        guard let window else { return nil }
        guard let percent = window.percent else { return "\(name): reset since the last reading" }
        return "\(name): \(percent)%"
    }
}
