import CryptoKit
import Foundation

/// What the app keeps after signing in with OAuth. Refreshing needs the client id and the token endpoint, so they travel with the tokens.
nonisolated struct OAuthTokens: Codable, Equatable, Sendable {
    var accessToken: String
    var refreshToken: String
    var expiresAt: Date
    var clientId: String
    var tokenEndpoint: URL
    var revocationEndpoint: URL?
    var scope: String
}

/// Signing in with OAuth (authorization code with PKCE) against the pm API, which is its own authorization server. The browser
/// part, the sign-in sheet, is in `SignInView`; everything here is plain requests and parsing so it can be tested.
nonisolated enum OAuth {
    typealias Transport = @Sendable (URLRequest) async throws -> (Data, HTTPURLResponse)

    static let redirectURI = "\(AppLink.scheme)://oauth/callback"
    /// The app reads everything, changes tasks and plans, shows email and starts agents, so it asks for all four (less what an older
    /// server does not know); the person can untick any but read on the consent page.
    static let scope = "read write email run"

    struct Endpoints: Equatable, Sendable {
        let authorization: URL
        let token: URL
        let registration: URL
        let revocation: URL?
        let userinfo: URL?
        var scopes: [String]? = nil

        /// The app's scopes, less any this server does not offer (it refuses a request that names one).
        var scope: String {
            guard let scopes else { return OAuth.scope }
            return OAuth.scope.split(separator: " ").filter { scopes.contains(String($0)) }.joined(separator: " ")
        }
    }

    /// Plain URLSession, mapping failures the way `APIClient` does.
    static let urlSessionTransport: Transport = { request in
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse else { throw APIError.offline("No response from the server.") }
            return (data, http)
        } catch let error as APIError {
            throw error
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw APIError.offline((error as? URLError)?.localizedDescription ?? error.localizedDescription)
        }
    }

    // MARK: PKCE and the authorization request

    static func makeVerifier() -> String { randomURLSafe(byteCount: 32) }

    static func makeState() -> String { randomURLSafe(byteCount: 16) }

    /// RFC 7636: the base64url of the SHA-256 of the verifier.
    static func challenge(for verifier: String) -> String {
        base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
    }

    static func authorizationURL(endpoints: Endpoints, clientId: String, challenge: String, state: String) -> URL? {
        var components = URLComponents(url: endpoints.authorization, resolvingAgainstBaseURL: false)
        var items = components?.queryItems ?? []
        items += [
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "redirect_uri", value: redirectURI),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "scope", value: endpoints.scope),
            URLQueryItem(name: "state", value: state)
        ]
        components?.queryItems = items
        return components?.url
    }

    /// The code from the address the browser was sent back to, after checking it answers this request.
    static func callbackCode(from url: URL, expectedState: String) throws -> String {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
        if let error = value("error") {
            throw APIError.server(400, error == "access_denied" ? "Sign-in was cancelled." : "Sign-in failed (\(error)).")
        }
        guard value("state") == expectedState else { throw APIError.server(400, "Sign-in did not match this request. Try again.") }
        guard let code = value("code"), !code.isEmpty else { throw APIError.badResponse }
        return code
    }

    // MARK: Talking to the server

    /// Finds the endpoints from the API's discovery document.
    static func discover(api: URL, transport: Transport = urlSessionTransport) async throws -> Endpoints {
        var request = URLRequest(url: api.appending(path: ".well-known/oauth-authorization-server"), timeoutInterval: 30)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, http) = try await transport(request)
        guard http.statusCode == 200 else { throw APIError.server(http.statusCode, "This server does not support signing in with the browser (\(http.statusCode)).") }
        return try endpoints(from: data)
    }

    static func endpoints(from data: Data) throws -> Endpoints {
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw APIError.badResponse }
        func url(_ key: String) -> URL? { (object[key] as? String).flatMap(URL.init(string:)) }
        guard let authorization = url("authorization_endpoint") else { throw APIError.badResponse }
        guard let token = url("token_endpoint") else { throw APIError.badResponse }
        guard let registration = url("registration_endpoint") else { throw APIError.badResponse }
        return Endpoints(authorization: authorization, token: token, registration: registration, revocation: url("revocation_endpoint"), userinfo: url("userinfo_endpoint"), scopes: object["scopes_supported"] as? [String])
    }

    /// Registers this install as a client, so Connected apps on the web can list and disconnect each device separately.
    static func register(endpoints: Endpoints, name: String, transport: Transport = urlSessionTransport) async throws -> String {
        var request = URLRequest(url: endpoints.registration, timeoutInterval: 30)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "client_name": name,
            "redirect_uris": [redirectURI],
            "token_endpoint_auth_method": "none"
        ] as [String: Any])
        let (data, http) = try await transport(request)
        guard http.statusCode == 201, let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let id = object["client_id"] as? String else {
            throw APIError.server(http.statusCode, errorMessage(in: data) ?? "The server would not register this app (\(http.statusCode)).")
        }
        return id
    }

    static func exchange(code: String, verifier: String, clientId: String, endpoints: Endpoints, transport: Transport = urlSessionTransport, now: Date = Date()) async throws -> OAuthTokens {
        let data = try await tokenRequest(endpoints.token, [
            "grant_type": "authorization_code", "client_id": clientId, "code": code, "redirect_uri": redirectURI, "code_verifier": verifier
        ], transport: transport)
        return try tokens(from: data, clientId: clientId, tokenEndpoint: endpoints.token, revocationEndpoint: endpoints.revocation, now: now)
    }

    /// Trades the refresh token for a fresh pair. A refused refresh token means the app was disconnected, so it is `unauthorized`.
    static func refresh(_ current: OAuthTokens, transport: Transport = urlSessionTransport, now: Date = Date()) async throws -> OAuthTokens {
        let data = try await tokenRequest(current.tokenEndpoint, [
            "grant_type": "refresh_token", "client_id": current.clientId, "refresh_token": current.refreshToken
        ], transport: transport)
        return try tokens(from: data, clientId: current.clientId, tokenEndpoint: current.tokenEndpoint, revocationEndpoint: current.revocationEndpoint, now: now)
    }

    /// Tells the server to end this connection. Best effort: signing out must work offline.
    static func revoke(_ tokens: OAuthTokens, transport: Transport = urlSessionTransport) async {
        guard let endpoint = tokens.revocationEndpoint else { return }
        var request = URLRequest(url: endpoint, timeoutInterval: 10)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = form(["token": tokens.refreshToken, "client_id": tokens.clientId])
        _ = try? await transport(request)
    }

    /// The email of the person the token belongs to, for "Signed in as". Nil if the server cannot say.
    static func email(endpoints: Endpoints, accessToken: String, transport: Transport = urlSessionTransport) async -> String? {
        guard let endpoint = endpoints.userinfo else { return nil }
        var request = URLRequest(url: endpoint, timeoutInterval: 15)
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        guard let (data, http) = try? await transport(request), http.statusCode == 200 else { return nil }
        return (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["email"] as? String
    }

    static func tokens(from data: Data, clientId: String, tokenEndpoint: URL, revocationEndpoint: URL?, now: Date) throws -> OAuthTokens {
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let access = object["access_token"] as? String, let refresh = object["refresh_token"] as? String else {
            throw APIError.badResponse
        }
        let lifetime = (object["expires_in"] as? Double) ?? 3600
        return OAuthTokens(accessToken: access, refreshToken: refresh, expiresAt: now.addingTimeInterval(lifetime), clientId: clientId,
                           tokenEndpoint: tokenEndpoint, revocationEndpoint: revocationEndpoint, scope: object["scope"] as? String ?? "")
    }

    // MARK: Helpers

    private static func tokenRequest(_ endpoint: URL, _ fields: [String: String], transport: Transport) async throws -> Data {
        var request = URLRequest(url: endpoint, timeoutInterval: 30)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = form(fields)
        let (data, http) = try await transport(request)
        switch http.statusCode {
        case 200: return data
        case 400 where fields["grant_type"] == "refresh_token", 401: throw APIError.unauthorized
        default: throw APIError.server(http.statusCode, errorMessage(in: data) ?? "The server answered \(http.statusCode).")
        }
    }

    static func form(_ fields: [String: String]) -> Data {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-._~")
        let text = fields.sorted { $0.key < $1.key }.map { name, value in
            "\(name)=\(value.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")"
        }.joined(separator: "&")
        return Data(text.utf8)
    }

    private static func errorMessage(in data: Data) -> String? {
        let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        return (object?["error_description"] as? String) ?? (object?["error"] as? String)
    }

    private static func randomURLSafe(byteCount: Int) -> String {
        var generator = SystemRandomNumberGenerator()
        return base64URL(Data((0..<byteCount).map { _ in UInt8.random(in: .min ... .max, using: &generator) }))
    }

    private static func base64URL(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}
