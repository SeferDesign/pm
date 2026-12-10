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
