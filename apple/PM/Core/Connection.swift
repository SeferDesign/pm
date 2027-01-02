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

    /// The test build never reads `~/.pm/config.json`: that is where `pm login` keeps the live server, and the whole point of the test
    /// build is to stay off it. It starts on the local stack and keeps what you change in its own settings.
    static func load(defaults: UserDefaults = .standard, home: URL = Connection.homeDirectory, test: Bool = AppEnvironment.isTest) -> Connection {
        let saved = Connection(url: defaults.string(forKey: "apiURL") ?? "", token: defaults.string(forKey: "apiToken") ?? "")
        if test {
            return Connection(url: saved.url.isEmpty ? defaultURL : saved.url, token: saved.token.isEmpty ? defaultToken : saved.token)
        }
        let file = Self.readCLIConfig(home: home)
        // The CLI's default address (https://api.pm.localhost) needs the local certificate; the direct port does not.
        let fileURL = file.url.flatMap { $0.contains("pm.loc") ? nil : $0 }
        var connection = Connection(
            url: saved.url.isEmpty ? (fileURL ?? defaultServer) : saved.url,
            token: saved.token.isEmpty ? (file.token ?? defaultToken) : saved.token
        )
        // A saved sign-in only counts for the server it was made on.
        if let tokens = Keychain.readTokens(), tokens.tokenEndpoint.host() == connection.apiURL?.host() { connection.oauth = tokens }
        return connection
    }

    /// What the app starts on. While it hosts unit tests that is the local stack, whatever is saved here or by `pm login`.
    static func initial() -> Connection {
        AppEnvironment.isUnitTest ? Connection(url: defaultURL, token: defaultToken) : load()
    }

    func save(defaults: UserDefaults = .standard) {
        // Never over the installed app's saved server.
        if AppEnvironment.isUnitTest && defaults === UserDefaults.standard { return }
        defaults.set(url, forKey: "apiURL")
        defaults.set(token, forKey: "apiToken")
    }

    static func readCLIConfig(home: URL) -> (url: String?, token: String?) {
        let file = home.appending(path: ".pm/config.json")
        guard let data = try? Data(contentsOf: file),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return (nil, nil) }
        return (json["url"] as? String, json["token"] as? String)
    }
}
