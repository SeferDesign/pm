import Foundation

/// A link to a page of pm's web app (`https://pm.example.com/clients/acme`) is opened in the app, as if it were the app's own
/// `seferpm://client/acme`: the same page, here, not in a browser. This is what tells the two apart and says where each goes.
nonisolated enum WebLink {
    /// The pages with a name of their own, by the web path that shows them, as the app's link names them (`seferpm://<name>`).
    private static let pages: [String: String] = [
        "attention": "attention", "tasks/views": "taskViews", "in-progress": "inprogress", "upcoming": "upcoming", "plan": "plan", "week": "week", "tasks": "tasks",
        "projects": "projects", "clients": "clients", "notes": "notes", "agents": "agentruns", "usage": "usage",
        "workflows/meeting": "meeting", "workflows/onboarding": "onboarding", "workflows/scope": "scope", "workflows/client-pause": "clientpause",
        "workflows/wrap-up": "prwrapup", "workflows/waiting-sweep": "waitingsweep",
        "connections/sources": "sources", "connections/accounts": "accounts", "connections": "sources"
    ]

    /// Whether `url` is on one of the addresses the web app is known by.
    static func isOnWeb(_ url: URL, webURLs: [String]) -> Bool {
        webURLs.contains { known in URL(string: known).map { url.scheme == $0.scheme && url.host() == $0.host() && url.port == $0.port } ?? false }
    }

    /// The app's own address for a page of the web app, or nil for a link to anywhere else, or a page the app does not have (sign-in,
    /// a form that only the web has), which then opens in the browser as before. The query and the `#` part are not used.
    static func appURL(for url: URL, webURLs: [String]) -> URL? {
        guard isOnWeb(url, webURLs: webURLs) else { return nil }
        let parts = url.pathComponents.filter { $0 != "/" }
        func link(_ path: String) -> URL? { URL(string: "\(AppLink.scheme)://\(path)") }
        if parts.isEmpty { return link("today") }
        if let name = pages[parts.joined(separator: "/")] { return link(name) }
        switch (parts[0], parts.count) {
        case ("connections", 3) where parts[1] == "accounts": return Int(parts[2]).flatMap { link("accounts/\($0)") }
        case ("connections", 3) where parts[1] == "sources": return link("sources/\(parts[2])")
        case ("tasks", 3) where parts[1] == "views": return link("view/\(parts[2])")
        case ("tasks", 2): return Int(parts[1]).flatMap { link("task/\($0)") }
        case ("notes", 2): return Int(parts[1]).flatMap { link("note/\($0)") }
        case ("projects", 2): return Int(parts[1]).flatMap { link("projects/\($0)") }
        case ("clients", 2): return parts[1] == "new" ? nil : link("client/\(parts[1])")
        case ("workflows", 4): return parts[1] == "meeting" && parts[3] == "follow-up" ? Int(parts[2]).flatMap { link("follow-up/\($0)") } : nil
        default: return nil
        }
    }
}
