import Foundation
import SDCUpdate

/// The newest numbered release of pm on GitHub, as the server reads it (api/src/release.js).
nonisolated struct LatestRelease: Decodable, Hashable, Sendable {
    var version: String
    /// The release's page on GitHub.
    var url: String
    var publishedAt: String?

    var release: Release { Release(version: version, url: url) }
}

/// What `POST /release/check` answers: the newest release the server read just now (or knew), and whether GitHub could be read.
nonisolated struct ReleaseCheck: Decodable, Sendable {
    var latestRelease: LatestRelease?
    var ok: Bool?
}

/// This build's own number and branch; where it stands against the newest release is `BuildStatus` (SDCUpdate).
extension BuildStatus {
    /// The build's own number, as `PMVersion` in Info.plist says it.
    static var running: String { Bundle.main.object(forInfoDictionaryKey: "PMVersion") as? String ?? "dev" }

    /// The git branch a development build was made from (`PMBranch` in Info.plist, set by apple/scripts/version.sh), so a build from a
    /// worktree says which one it is. Nil for a release, or when the checkout had no branch.
    static var branch: String? {
        (Bundle.main.object(forInfoDictionaryKey: "PMBranch") as? String).flatMap { $0.isEmpty ? nil : $0 }
    }

    /// This build's own label, with its branch.
    static var runningLabel: String { label(running, branch: branch) }

    var isDevelopment: Bool {
        if case .development = self { true } else { false }
    }
}
