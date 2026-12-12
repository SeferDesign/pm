import Foundation

/// Where the pm API is and the token it wants. Saved in UserDefaults; with nothing saved, the local stack's own address
/// and development token are used, or the ones `pm login` saved in ~/.pm/config.json.
nonisolated struct Connection: Equatable, Sendable {
    static let defaultURL = "http://127.0.0.1:9101"
    static let defaultToken = "local-development-api-token"

    var url: String
    var token: String
    /// A browser sign-in (kept in the Keychain). Used before `token`.
    var oauth: OAuthTokens?

    init(url: String, token: String, oauth: OAuthTokens? = nil) {
        self.url = url
        self.token = token
        self.oauth = oauth
    }

    /// Where the web app probably is when the server does not say: the API's host without its leading `api.` (the way pm is deployed),
    /// and the API's own host (when one address serves both). Empty for an address that is just a machine (127.0.0.1).
    var guessedWebURLs: [String] {
        guard let url = apiURL, let host = url.host(), let scheme = url.scheme, host.contains(".") || host == "localhost", Int(host.replacingOccurrences(of: ".", with: "")) == nil else { return [] }
        let port = url.port.map { ":\($0)" } ?? ""
        return (host.hasPrefix("api.") ? ["\(scheme)://\(host.dropFirst(4))\(port)"] : []) + ["\(scheme)://\(host)\(port)"]
    }

    /// The API root: the address with `/v1` on the end.
    var apiURL: URL? {
        var text = url.trimmingCharacters(in: .whitespacesAndNewlines)
        while text.hasSuffix("/") { text.removeLast() }
        if text.hasSuffix("/v1") { text.removeLast(3) }
        guard !text.isEmpty, let base = URL(string: text), base.scheme != nil else { return nil }
        return base.appending(path: "v1")
    }

    #if os(macOS)
    static var homeDirectory: URL { FileManager.default.homeDirectoryForCurrentUser }
    #else
    static var homeDirectory: URL { FileManager.default.temporaryDirectory }
    #endif

    /// The server the app offers first. A build can name one (`PM_DEFAULT_SERVER` in a git-ignored xcconfig, so it is never in the
    /// repository); otherwise it is the local stack, which only a Mac or a simulator can reach.
    static var defaultServer: String {
        (Bundle.main.object(forInfoDictionaryKey: "PMDefaultServer") as? String).flatMap { $0.isEmpty ? nil : $0 } ?? defaultURL
    }

    static func load(defaults: UserDefaults = .standard, home: URL = Connection.homeDirectory) -> Connection {
        let saved = Connection(url: defaults.string(forKey: "apiURL") ?? "", token: defaults.string(forKey: "apiToken") ?? "")
        let file = Self.readCLIConfig(home: home)
        // The CLI's default address (https://api.pm.loc:9543) needs the local certificate; the direct port does not.
        let fileURL = file.url.flatMap { $0.contains("pm.loc") ? nil : $0 }
        var connection = Connection(
            url: saved.url.isEmpty ? (fileURL ?? defaultServer) : saved.url,
            token: saved.token.isEmpty ? (file.token ?? defaultToken) : saved.token
        )
        // A saved sign-in only counts for the server it was made on.
        if let tokens = Keychain.readTokens(), tokens.tokenEndpoint.host() == connection.apiURL?.host() { connection.oauth = tokens }
        return connection
    }

    func save(defaults: UserDefaults = .standard) {
        defaults.set(url, forKey: "apiURL")
        defaults.set(token, forKey: "apiToken")
    }

    static func readCLIConfig(home: URL) -> (url: String?, token: String?) {
        let file = home.appending(path: ".pm/config.json")
        guard let data = try? Data(contentsOf: file),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return (nil, nil) }
        return (json["url"] as? String, json["token"] as? String)
    }

    /// The notes folder on this Mac, as `pm config --notes` saves it (`pm agent` sends it to a pm that cannot read it).
    static func readNotesFolder(home: URL) -> String? {
        guard let json = readConfigObject(home: home) else { return nil }
        return (json["notes"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    }

    /// Saves (or, with nil, clears) the notes folder, leaving the rest of ~/.pm/config.json as it was. False when it cannot be written.
    @discardableResult
    static func writeNotesFolder(_ folder: String?, home: URL) -> Bool {
        var json = readConfigObject(home: home) ?? [:]
        if let folder, !folder.isEmpty { json["notes"] = folder } else { json.removeValue(forKey: "notes") }
        let directory = home.appending(path: ".pm")
        let file = directory.appending(path: "config.json")
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let data = try JSONSerialization.data(withJSONObject: json, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
            try (data + Data("\n".utf8)).write(to: file, options: .atomic)
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
            return true
        } catch {
            return false
        }
    }

    private static func readConfigObject(home: URL) -> [String: Any]? {
        guard let data = try? Data(contentsOf: home.appending(path: ".pm/config.json")) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }
}
