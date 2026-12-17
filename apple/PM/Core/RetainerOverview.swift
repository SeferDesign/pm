import Foundation

/// One client's line in the retainer overview (`GET /retainers`): its retainer as `Retainer` reads it, with which client it is and the warning
/// worth telling, `overrun` or `under` (the server has already ordered the lines: behind pace first, the ones Biz could not read last).
nonisolated struct RetainerItem: Decodable, Sendable, Identifiable {
    var client: String
    var clientId: Int
    var clientName: String
    var clientColor: String?
    var warning: String?
    var retainer: Retainer

    var id: String { client }

    private enum CodingKeys: String, CodingKey { case client, clientId, clientName, clientColor, warning }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        client = try values.decode(String.self, forKey: .client)
        clientId = try values.decode(Int.self, forKey: .clientId)
        clientName = try values.decode(String.self, forKey: .clientName)
        clientColor = try values.decodeIfPresent(String.self, forKey: .clientColor)
        warning = try values.decodeIfPresent(String.self, forKey: .warning)
        retainer = try Retainer(from: decoder)
    }

    /// Behind pace and not over: what the overview counts as behind.
    var isBehind: Bool { retainer.available && retainer.pace == "behind" && retainer.over != true }
}

nonisolated struct RetainerOverview: Decodable, Sendable {
    var items: [RetainerItem]

    /// "1 behind pace, 2 heading for an overrun", or nil when none is: the launcher's line, which says nothing when all is well.
    static func attention(_ items: [RetainerItem]) -> String? {
        let parts = parts(items)
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }

    private static func parts(_ items: [RetainerItem]) -> [String] {
        let behind = items.filter(\.isBehind).count
        let overrun = items.filter { $0.warning == "overrun" }.count
        return [behind > 0 ? "\(behind) behind pace" : nil, overrun > 0 ? "\(overrun) heading for an overrun" : nil].compactMap { $0 }
    }
}

extension AppSession {
    /// Reads every client's retainer from Biz (two reads each at the server, so asked for when a page wants it, not with every refresh) and keeps it.
    @discardableResult
    func loadRetainers() async throws -> [RetainerItem] {
        let found = (try await get("/retainers") as RetainerOverview).items
        retainers = found
        retainersLoadedAt = .now
        return found
    }

    /// Reads them again in the background when they are older than five minutes: no spinner, and a failure leaves what was there.
    func refreshRetainersIfStale() async {
        if let retainersLoadedAt, Date().timeIntervalSince(retainersLoadedAt) < 300 { return }
        _ = try? await loadRetainers()
    }
}
