import SDCUpdate
import Foundation
import SDCUpdate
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

/// How many times the Mac has handed out the IPA (`/status.json`): a rise means someone tapped Install on iOS's prompt.
nonisolated private struct MacStatus: Decodable, Sendable {
    var ipaDownloads: Int
}

/// Whether this device is on a tailnet. Tailscale's own VPN interface carries an address from 100.64.0.0/10, which nothing else
/// uses, so that is how it shows without asking Tailscale (an app cannot).
nonisolated enum TailnetStatus {
    /// An IPv4 address (as a number, most significant byte first) in 100.64.0.0/10.
    static func isTailnetAddress(_ address: UInt32) -> Bool {
        address & 0xFFC0_0000 == 0x6440_0000
    }

    static var isActive: Bool {
        var list: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&list) == 0, let first = list else { return false }
        defer { freeifaddrs(list) }
        for pointer in sequence(first: first, next: { $0.pointee.ifa_next }) {
            let entry = pointer.pointee
            guard entry.ifa_flags & UInt32(IFF_UP) != 0, let address = entry.ifa_addr, address.pointee.sa_family == UInt8(AF_INET) else { continue }
            let value = address.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { UInt32(bigEndian: $0.pointee.sin_addr.s_addr) }
            if isTailnetAddress(value) { return true }
        }
        return false
    }
}

/// Where the server says this person's Mac serves builds (`build_url` in `GET /preferences`).
nonisolated private struct BuildSource: Decodable, Sendable {
    var buildUrl: String?
}

@MainActor
@Observable
final class BuildUpdates {
    static let shared = BuildUpdates()
    private static let key = "macBuildAddress"
    private static let learnedKey = "macBuildLearnedAddress"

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

    /// Whether this device is on a tailnet right now (`TailnetStatus`), looked at again each time the Mac is asked.
    private(set) var tailnetActive = TailnetStatus.isActive

    var origin: URL? { MacBuildAddress.origin(address) }

    /// The server remembers where the Mac serves builds (`make send-iphone` tells it), so the address fills itself in, without a push
    /// having been tapped. It is taken when it changes, so an address typed here is kept until the Mac says otherwise.
    func learn(from session: AppSession) async {
        guard let found: BuildSource = try? await session.get("/preferences") else { return }
        learn(found.buildUrl)
    }

    func learn(_ served: String?) {
        guard let served, MacBuildAddress.origin(served) != nil, served != UserDefaults.standard.string(forKey: Self.learnedKey) else { return }
        UserDefaults.standard.set(served, forKey: Self.learnedKey)
        address = served
    }

    /// Asks the Mac (quickly: it may be asleep, or the phone off the tailnet). Does nothing until there is an address.
    func check(tailnet: Bool = TailnetStatus.isActive, fetch: (URL) async throws -> Data = BuildUpdates.fetch) async {
        tailnetActive = tailnet
        guard let origin else {
            available = nil; upToDate = false
            problem = address.trimmingCharacters(in: .whitespaces).isEmpty ? nil : "That is not a Tailscale address (https://name.your-tailnet.ts.net)."
            return
        }
        guard tailnet else {
            available = nil; upToDate = false
            problem = "Tailscale is off on this device, so your Mac cannot be reached. Turn it on."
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
            problem = "Your Mac is not serving a build right now (it stops after ten minutes), or it is asleep. Run make send-iphone on it."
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

    /// Shows iOS's install prompt for the build on the Mac, and says when the install starts (iOS shows nothing in the app itself).
    func install(announce: @escaping @MainActor (Banner) -> Void = { Shared.session.banner = $0 }) {
        guard let origin, let link = MacBuildAddress.installLink(origin) else { return }
        let build = available
        Task { await watchInstall(origin: origin, build: build, announce: announce) }
        Platform.open(link)
    }

    /// Reads how many times the Mac has served the IPA (nil when it cannot be asked).
    private func downloads(_ origin: URL, _ fetch: (URL) async throws -> Data) async -> Int? {
        guard let data = try? await fetch(origin.appendingPathComponent("status.json")) else { return nil }
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return (try? decoder.decode(MacStatus.self, from: data))?.ipaDownloads
    }

    /// Watches the Mac for the download that follows a tap on Install, and then says the install is under way. If it never comes (Cancel,
    /// or no answer from the Mac) nothing is said. Returns whether it started.
    @discardableResult
    func watchInstall(origin: URL, build: MacBuild?, fetch: (URL) async throws -> Data = BuildUpdates.fetch, pause: Duration = .seconds(1),
                      attempts: Int = 60, announce: @MainActor (Banner) -> Void) async -> Bool {
        guard let before = await downloads(origin, fetch) else { return false }
        for _ in 0..<attempts {
            try? await Task.sleep(for: pause)
            if let now = await downloads(origin, fetch), now > before {
                announce(Banner(kind: .progress, text: Self.installingText(build)))
                return true
            }
        }
        return false
    }

    nonisolated static func installingText(_ build: MacBuild?) -> String {
        "Installing\(build.map { " build \($0.build)" } ?? " the new build")… iOS shows its progress on the PM icon, and PM closes itself when it is done. Open it again after."
    }

    /// What to say the first time a new build opens: it replaced the one that was running. Nothing for an Xcode build (its number is 1).
    nonisolated static func updatedText(running: String, last: String?, version: String) -> String? {
        guard let last, last != running, (Int(running) ?? 0) >= 1_000_000_000 else { return nil }
        return "Updated to \(version) (build \(running))."
    }

    private static var launchNoted = false

    /// Once per launch: says so when this is a newer build than last time, then forgets it for the next launch.
    func noteLaunch(announce: @escaping @MainActor (Banner) -> Void = { Shared.session.banner = $0 }) {
        guard !Self.launchNoted else { return }
        Self.launchNoted = true
        let running = MacBuildAddress.running
        let last = UserDefaults.standard.string(forKey: "lastLaunchedBuild")
        UserDefaults.standard.set(running, forKey: "lastLaunchedBuild")
        guard let text = Self.updatedText(running: running, last: last, version: BuildStatus.running) else { return }
        let banner = Banner(kind: .success, text: text)
        announce(banner)
        Task {
            try? await Task.sleep(for: .seconds(10))
            if Shared.session.banner == banner { Shared.session.banner = nil }
        }
    }
}
