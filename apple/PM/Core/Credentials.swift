import Foundation

/// What authenticates requests: an API key from an older sign-in, or OAuth tokens that expire and are refreshed here, in one
/// place, so two requests that find the access token expired do not both spend the same refresh token.
actor Credentials {
    enum Stored: Sendable {
        case apiKey(String)
        case oauth(OAuthTokens)
    }

    private var stored: Stored
    private var refreshing: Task<OAuthTokens, Error>?
    private let transport: OAuth.Transport
    private let save: @Sendable (OAuthTokens) -> Void
    private let now: @Sendable () -> Date
    /// A token this close to expiring is refreshed before it is used, so a request does not fail halfway to the server.
    private let leeway: TimeInterval = 60

    init(_ stored: Stored,
         transport: @escaping OAuth.Transport = OAuth.urlSessionTransport,
         save: @escaping @Sendable (OAuthTokens) -> Void = { _ = Keychain.saveTokens($0) },
         now: @escaping @Sendable () -> Date = { Date() }) {
        self.stored = stored
        self.transport = transport
        self.save = save
        self.now = now
    }

    /// The token to send now, refreshed first if it is about to expire.
    func bearer() async throws -> String {
        switch stored {
        case .apiKey(let key):
            return key
        case .oauth(let tokens):
            if tokens.expiresAt > now().addingTimeInterval(leeway) { return tokens.accessToken }
            return try await refreshed().accessToken
        }
    }

    /// For a request the server turned away with 401: a token to retry with, or nil when there is nothing to try (an API key).
    /// If another request already refreshed past the rejected token, that one is used rather than spending the refresh token again.
    func refresh(rejecting rejected: String) async throws -> String? {
        guard case .oauth(let tokens) = stored else { return nil }
        if tokens.accessToken != rejected { return tokens.accessToken }
        return try await refreshed().accessToken
    }

    private func refreshed() async throws -> OAuthTokens {
        if let refreshing { return try await refreshing.value }
        guard case .oauth(let current) = stored else { throw APIError.unauthorized }
        let transport = transport
        let moment = now()
        let task = Task { try await OAuth.refresh(current, transport: transport, now: moment) }
        refreshing = task
        defer { refreshing = nil }
        let fresh = try await task.value
        stored = .oauth(fresh)
        save(fresh)
        return fresh
    }
}
