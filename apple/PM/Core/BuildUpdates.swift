import Foundation
import Observation

// A build waiting on your Mac (`make send-iphone`, docs/apple.md): the Mac serves an install page, a manifest and `latest.json` on
// your tailnet. A push (docs/notifications.md) opens iOS's install prompt for it, and Settings can ask the Mac whether there is a
// newer build than the one running. Only the iPhone and iPad use it; the Mac app has no use for a build sent to a phone.

/// What the Mac says about the build it is serving (`latest.json`).
nonisolated struct MacBuild: Decodable, Equatable, Sendable {
    var version: String
    var build: String
}

/// Addresses of a build served on the tailnet. Only https on a Tailscale name is ever opened or fetched.
nonisolated enum MacBuildAddress {
    /// `https://my-mac.my-tailnet.ts.net:38443` from what was typed (the scheme and any path may be left out), or nil for anything
    /// that is not a Tailscale name.
    static func origin(_ text: String) -> URL? {
        var typed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if !typed.contains("://") { typed = "https://" + typed }
        guard let parts = URLComponents(string: typed), parts.scheme?.lowercased() == "https", parts.user == nil, parts.password == nil,
              let host = parts.host?.lowercased(), host.hasSuffix(".ts.net"), host.count > ".ts.net".count else { return nil }
        var origin = URLComponents()
        origin.scheme = "https"
        origin.host = host
        origin.port = parts.port
        return origin.url
    }

    /// The link that makes iOS offer to install the build whose manifest is at `origin`.
    static func installLink(_ origin: URL) -> URL? {
        URL(string: "itms-services://?action=download-manifest&url=\(origin.absoluteString)/manifest.plist")
    }

    /// The tailnet address inside an install link (what a push carries), or nil when the link is anything else.
    static func origin(fromInstall link: String) -> URL? {
        guard link.lowercased().hasPrefix("itms-services://"), let parts = URLComponents(string: link),
              parts.queryItems?.first(where: { $0.name == "action" })?.value == "download-manifest",
              let manifest = parts.queryItems?.first(where: { $0.name == "url" })?.value, manifest.hasSuffix("/manifest.plist") else { return nil }
        return origin(String(manifest.dropLast("/manifest.plist".count)))
    }

    /// Build numbers are UTC timestamps (`2612141253`), so a bigger one is a newer build. A running build that is not a number (an
    /// Xcode build is 1) is older than any the Mac sends.
    static func isNewer(_ latest: String, than running: String) -> Bool {
        guard let latest = Int(latest) else { return false }
        return latest > (Int(running) ?? 0)
    }

    /// The running app's build number.
    static var running: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0" }
}

@MainActor
@Observable
final class BuildUpdates {
    static let shared = BuildUpdates()
    private static let key = "macBuildAddress"

    /// Where the Mac serves builds, as typed (or learned from a push). Empty until there is one.
    var address = UserDefaults.standard.string(forKey: BuildUpdates.key) ?? "" {
        didSet { UserDefaults.standard.set(address, forKey: Self.key) }
    }
    /// A build newer than the one running, when the Mac has one.
    private(set) var available: MacBuild?
    private(set) var checking = false
    /// Why the Mac could not be asked, in words.
    private(set) var problem: String?
    /// Whether the Mac has been asked and had nothing newer.
    private(set) var upToDate = false

    var origin: URL? { MacBuildAddress.origin(address) }

    /// Asks the Mac (quickly: it may be asleep, or the phone off the tailnet). Does nothing until there is an address.
    func check(fetch: (URL) async throws -> Data = BuildUpdates.fetch) async {
        guard let origin else {
            available = nil; upToDate = false
            problem = address.trimmingCharacters(in: .whitespaces).isEmpty ? nil : "That is not a Tailscale address (https://name.your-tailnet.ts.net)."
            return
        }
        checking = true
        defer { checking = false }
        do {
            let latest = try JSONDecoder().decode(MacBuild.self, from: try await fetch(origin.appendingPathComponent("latest.json")))
            problem = nil
            available = MacBuildAddress.isNewer(latest.build, than: MacBuildAddress.running) ? latest : nil
            upToDate = available == nil
        } catch {
            available = nil; upToDate = false
            problem = "Could not reach your Mac. Is Tailscale on, and is the Mac awake?"
        }
    }

    private nonisolated static func fetch(_ url: URL) async throws -> Data {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 5)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return data
    }

    /// A push for a build said where it is: keep the address, so Settings can ask there next time.
    func remember(_ origin: URL) {
        if self.origin != origin { address = origin.absoluteString }
    }

    /// Shows iOS's install prompt for the build on the Mac.
    func install() {
        guard let origin, let link = MacBuildAddress.installLink(origin) else { return }
        Platform.open(link)
    }
}
