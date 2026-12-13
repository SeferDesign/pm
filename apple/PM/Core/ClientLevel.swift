import Foundation

/// Whether this build is in step with the server it talks to (see api/src/client-level.js, which says when each number changes).
nonisolated enum UpdateStatus: Sendable, Equatable {
    case current
    /// The server has moved on: this build still works, but a newer one is better.
    case available
    /// The server turns this build away (its answers 426): install a newer one.
    case required

    /// How far this build is in step with the API; it goes up with `api_level` in the same pull request (contracts/client-level.json
    /// and a test in `ContractTests` hold them together).
    static let clientLevel = 1

    static func of(apiLevel: Int?, minClientLevel: Int?, clientLevel: Int = UpdateStatus.clientLevel) -> UpdateStatus {
        if let minClientLevel, clientLevel < minClientLevel { return .required }
        if let apiLevel, clientLevel < apiLevel { return .available }
        return .current
    }

    var message: String? {
        switch self {
        case .current: nil
        case .available: "A newer version of pm is available for this server. Install the latest build."
        case .required: "This version of pm is too old for this server. Install the latest build."
        }
    }
}
