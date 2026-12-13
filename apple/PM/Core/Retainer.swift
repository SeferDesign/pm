import Foundation

/// How a client's retainer stands this period (`GET /clients/:slug/retainer`): the time logged for it in Biz and not yet on an invoice against
/// the hours it pays for. `available` is false, with a `reason`, when Biz cannot say.
nonisolated struct Retainer: Decodable, Sendable {
    var configured: Bool
    var available: Bool
    var reason: String?
    var hours: Double?
    var period: String?
    var periodStart: String?
    var periodEnd: String?
    var usedMinutes: Int?
    var retainerMinutes: Int?
    var billableMinutes: Int?
    var percent: Int?
    var elapsedPercent: Int?
    var expectedMinutes: Int?
    var projectedMinutes: Int?
    /// `ahead`, `on_track` or `behind`.
    var pace: String?
    var over: Bool?
    var message: String?

    var periodName: String { ["weekly": "week", "quarterly": "quarter"][period ?? ""] ?? "month" }
    var paceLabel: String { over == true ? "Over the retainer" : ["ahead": "Ahead of pace", "behind": "Behind pace"][pace ?? ""] ?? "On track" }

    /// "8h", "6h 30m" or "45m".
    static func duration(_ minutes: Int) -> String {
        let total = max(minutes, 0), hours = total / 60, rest = total % 60
        if hours == 0 { return "\(rest)m" }
        return rest == 0 ? "\(hours)h" : "\(hours)h \(rest)m"
    }
}
