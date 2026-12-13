import Foundation

/// The newest numbered release of pm on GitHub, as the server reads it (api/src/release.js).
nonisolated struct LatestRelease: Decodable, Hashable, Sendable {
    var version: String
    /// The release's page on GitHub.
    var url: String
    var publishedAt: String?

    var link: URL? { URL(string: url).flatMap { $0.scheme == "https" ? $0 : nil } }
}

/// Where this build stands against the newest release. Releases are numbered `YYYY.MM.NNN`; a development build (`dev`,
/// `dev-<commit>`) is not one, so there is nothing to compare it with.
nonisolated enum BuildStatus: Sendable, Equatable {
    case current
    case behind(LatestRelease)
    case unknown

    /// The build's own number, as `PMVersion` in Info.plist says it.
    static var running: String { Bundle.main.object(forInfoDictionaryKey: "PMVersion") as? String ?? "dev" }

    static func of(running: String, latest: LatestRelease?) -> BuildStatus {
        guard let latest, let ours = numbers(running), let newest = numbers(latest.version) else { return .unknown }
        return ours.lexicographicallyPrecedes(newest) ? .behind(latest) : .current
    }

    /// `2026.12.092` as numbers to compare; anything else is not a release.
    static func numbers(_ version: String) -> [Int]? {
        let parts = version.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3, parts.allSatisfy({ !$0.isEmpty && $0.allSatisfy(\.isASCII) && $0.allSatisfy(\.isNumber) }) else { return nil }
        return parts.compactMap { Int($0) }
    }

    var latest: LatestRelease? {
        if case .behind(let release) = self { release } else { nil }
    }
}
