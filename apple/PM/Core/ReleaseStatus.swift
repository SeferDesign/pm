import Foundation

/// The newest numbered release of pm on GitHub, as the server reads it (api/src/release.js).
nonisolated struct LatestRelease: Decodable, Hashable, Sendable {
    var version: String
    /// The release's page on GitHub.
    var url: String
    var publishedAt: String?

    var link: URL? { URL(string: url).flatMap { $0.scheme == "https" ? $0 : nil } }
}

/// What `POST /release/check` answers: the newest release the server read just now (or knew), and whether GitHub could be read.
nonisolated struct ReleaseCheck: Decodable, Sendable {
    var latestRelease: LatestRelease?
    var ok: Bool?
}

/// Where this build stands against the newest release. Releases are numbered `YYYY.MM.NNN`; a development build (`dev`,
/// `dev-<commit>`) is not one, so it is never "behind": it is its own kind, and the newest release (when the server says) is what it can
/// be replaced with.
nonisolated enum BuildStatus: Sendable, Equatable {
    case current
    case behind(LatestRelease)
    /// A build made from a checkout, with the newest release when the server knows it.
    case development(LatestRelease?)
    case unknown

    /// The build's own number, as `PMVersion` in Info.plist says it.
    static var running: String { Bundle.main.object(forInfoDictionaryKey: "PMVersion") as? String ?? "dev" }

    static func of(running: String, latest: LatestRelease?) -> BuildStatus {
        if isDevelopment(running) { return .development(latest.flatMap { numbers($0.version) == nil ? nil : $0 }) }
        guard let latest, let ours = numbers(running), let newest = numbers(latest.version) else { return .unknown }
        return ours.lexicographicallyPrecedes(newest) ? .behind(latest) : .current
    }

    /// The git branch a development build was made from (`PMBranch` in Info.plist, set by apple/scripts/version.sh), so a build from a
    /// worktree says which one it is. Nil for a release, or when the checkout had no branch.
    static var branch: String? {
        (Bundle.main.object(forInfoDictionaryKey: "PMBranch") as? String).flatMap { $0.isEmpty ? nil : $0 }
    }

    /// "Release 2026.12.092" or "Dev build dev-1a2b3c4 · sdc-254-test-environment" (the branch, for a development build that has one), for the sidebar.
    static func label(_ version: String, branch: String? = nil) -> String {
        guard isDevelopment(version) else { return "Release \(version)" }
        let name = version == "dev" ? "Dev build" : "Dev build \(version.dropFirst(4))"
        return branch.map { "\(name) · \($0)" } ?? name
    }

    /// What a click on the build's own number says once the server has looked for a newer release (SDC-260).
    static func checkResult(running: String, latest: LatestRelease?, ok: Bool) -> (kind: Banner.Kind, text: String) {
        switch of(running: running, latest: latest) {
        case .behind(let release): return (.success, "Update available: \(release.version). You have \(running).")
        case .development(let release?): return (.success, "The newest release is \(release.version). You have a development build, \(running).")
        case .current: return (.success, "You have the newest release, \(latest?.version ?? running).")
        case .development(nil), .unknown:
            return (.failure, ok ? "The server does not say which release is newest." : "Could not read the newest release from GitHub. Try again in a moment.")
        }
    }

    /// This build's own label, with its branch.
    static var runningLabel: String { label(running, branch: branch) }

    /// `dev` or `dev-<commit>`: a build made from a checkout, not a numbered release (apple/scripts/version.sh).
    static func isDevelopment(_ version: String) -> Bool { version == "dev" || version.hasPrefix("dev-") }

    /// `2026.12.092` as numbers to compare; anything else is not a release.
    static func numbers(_ version: String) -> [Int]? {
        let parts = version.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3, parts.allSatisfy({ !$0.isEmpty && $0.allSatisfy(\.isASCII) && $0.allSatisfy(\.isNumber) }) else { return nil }
        return parts.compactMap { Int($0) }
    }

    /// The newest release, when this build is a release that is older than it ("Update available").
    var latest: LatestRelease? {
        if case .behind(let release) = self { release } else { nil }
    }

    /// The release a tap can install: the newest one, for a build that is behind it or a development build (which is never the release).
    var installable: LatestRelease? {
        switch self {
        case .behind(let release): release
        case .development(let release): release
        case .current, .unknown: nil
        }
    }

    var isDevelopment: Bool {
        if case .development = self { true } else { false }
    }
}
