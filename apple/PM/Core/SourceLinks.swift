import Foundation
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// Where a task's "Open in Linear / ClickUp" link goes. When that app is installed the link uses its own scheme, which loads the
/// same page as the https link (as in the web app), so it opens in the app rather than the browser; otherwise it stays the https link.
nonisolated enum SourceLinks {
    /// The URL scheme each desktop or mobile app registers. Info.plist lists them under `LSApplicationQueriesSchemes`, which iOS needs to ask.
    static let appSchemes = ["linear": "linear", "clickup": "clickup"]

    /// The link with its https scheme swapped for the app's, or nil when the source has no app or the link isn't https.
    static func appURL(_ url: URL, source: String) -> URL? {
        guard let scheme = appSchemes[source], url.scheme == "https" || url.scheme == "http",
              var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        parts.scheme = scheme
        return parts.url
    }

    /// The app's link when `installed` says the app is there, else the original.
    @MainActor
    static func destination(for url: URL, source: String, installed: @MainActor (String) -> Bool = isInstalled) -> URL {
        guard let scheme = appSchemes[source], installed(scheme), let app = appURL(url, source: source) else { return url }
        return app
    }

    /// Whether an app that handles `scheme` is on this device.
    @MainActor
    static func isInstalled(_ scheme: String) -> Bool {
        guard let probe = URL(string: "\(scheme)://") else { return false }
        #if os(macOS)
        return NSWorkspace.shared.urlForApplication(toOpen: probe) != nil
        #else
        return UIApplication.shared.canOpenURL(probe)
        #endif
    }
}

/// Where "Open" on a started agent goes. T3 Code gives a thread a web link (https://app.t3.codes/threads/<environment>/<thread>);
/// the Mac's desktop app answers to the same path under t3code://, as the web app's `appLink` does. An iPhone or iPad has no such
/// app, so it keeps the web link.
nonisolated enum AgentLinks {
    /// "t3code://threads/<environment>/<thread>" for a thread's web link; nil if the link is not a thread's.
    static func appURL(_ link: String) -> URL? {
        guard let rest = link.components(separatedBy: "/threads/").dropFirst().first else { return nil }
        let path = rest.split(whereSeparator: { $0 == "?" || $0 == "#" }).first.map(String.init) ?? ""
        let parts = path.split(separator: "/").map(String.init)
        guard parts.count == 2 else { return nil }
        return URL(string: "t3code://threads/\(parts[0])/\(parts[1])")
    }

    /// What Open should open for a thread's link on this device.
    static func destination(for link: String) -> URL? {
        #if os(macOS)
        return appURL(link) ?? URL(string: link)
        #else
        return URL(string: link)
        #endif
    }

    /// Opens the thread, in the T3 Code app on the Mac.
    @MainActor
    static func open(_ link: String) {
        guard let url = destination(for: link) else { return }
        #if os(macOS)
        NSWorkspace.shared.open(url)
        #else
        UIApplication.shared.open(url)
        #endif
    }
}
