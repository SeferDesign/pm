import Foundation
import Testing
@testable import PM

/// Counts and answers the requests the OAuth code makes, in place of the network.
private nonisolated final class FakeServer: @unchecked Sendable {
    private let lock = NSLock()
    private var recorded: [URLRequest] = []
    private var responses: [(status: Int, body: [String: Any])]
    var delay: Duration = .zero

    init(_ responses: [(status: Int, body: [String: Any])]) { self.responses = responses }

    var requests: [URLRequest] { lock.withLock { recorded } }

    var transport: OAuth.Transport {
        { [self] request in
            let answer = lock.withLock { () -> (status: Int, body: [String: Any]) in
                recorded.append(request)
                return responses.isEmpty ? (500, [:]) : responses.removeFirst()
            }
            if delay > .zero { try await Task.sleep(for: delay) }
            let response = HTTPURLResponse(url: request.url!, statusCode: answer.status, httpVersion: nil, headerFields: nil)!
            return (try JSONSerialization.data(withJSONObject: answer.body), response)
        }
    }

    func bodyText(_ index: Int) -> String { String(decoding: requests[index].httpBody ?? Data(), as: UTF8.self) }
}

private nonisolated func tokens(access: String = "pmo_old", refresh: String = "pmr_old", expiresIn: TimeInterval = 3600, now: Date = Date()) -> OAuthTokens {
    OAuthTokens(accessToken: access, refreshToken: refresh, expiresAt: now.addingTimeInterval(expiresIn), clientId: "pmc_app",
                tokenEndpoint: URL(string: "https://api.example.test/v1/oauth/token")!, revocationEndpoint: URL(string: "https://api.example.test/v1/oauth/revoke"), scope: "read write")
}

private let refreshedResponse: (status: Int, body: [String: Any]) = (200, ["access_token": "pmo_new", "refresh_token": "pmr_new", "expires_in": 3600, "scope": "read write", "token_type": "Bearer"])

private nonisolated final class Saved: @unchecked Sendable {
    private let lock = NSLock()
    private var all: [OAuthTokens] = []
    func add(_ tokens: OAuthTokens) { lock.withLock { all.append(tokens) } }
    var values: [OAuthTokens] { lock.withLock { all } }
}

struct OAuthTests {
    private let endpoints = OAuth.Endpoints(
        authorization: URL(string: "https://pm.example.test/oauth/authorize")!,
        token: URL(string: "https://api.example.test/v1/oauth/token")!,
        registration: URL(string: "https://api.example.test/v1/oauth/register")!,
        revocation: URL(string: "https://api.example.test/v1/oauth/revoke")!,
        userinfo: URL(string: "https://api.example.test/v1/oauth/userinfo")!)

    // MARK: PKCE and the sign-in address

    @Test func theChallengeIsTheBase64URLSHA256OfTheVerifier() {
        // The example in RFC 7636, appendix B.
        #expect(OAuth.challenge(for: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk") == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
    }

    @Test func verifiersAndStatesAreLongUniqueAndURLSafe() {
        let verifier = OAuth.makeVerifier()
        #expect(verifier.count == 43)
        #expect(verifier.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" })
        #expect(OAuth.makeVerifier() != verifier)
        #expect(OAuth.makeState() != OAuth.makeState())
    }

    @Test func theAuthorizationAddressCarriesEverythingTheServerChecks() throws {
        let url = try #require(OAuth.authorizationURL(endpoints: endpoints, clientId: "pmc_app", challenge: "abc", state: "xyz"))
        let queryItems = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
        let items = Dictionary(uniqueKeysWithValues: queryItems.map { ($0.name, $0.value ?? "") })
        #expect(url.host() == "pm.example.test")
        #expect(url.path() == "/oauth/authorize")
        #expect(items["response_type"] == "code")
        #expect(items["client_id"] == "pmc_app")
        #expect(items["redirect_uri"] == "seferpm://oauth/callback")
        #expect(items["code_challenge"] == "abc")
        #expect(items["code_challenge_method"] == "S256")
        #expect(items["scope"] == "read write email run")
        #expect(items["state"] == "xyz")
    }

    @Test func theCodeComesFromTheCallbackOnlyWhenTheStateMatches() throws {
        #expect(try OAuth.callbackCode(from: URL(string: "seferpm://oauth/callback?code=abc&state=xyz&iss=https%3A%2F%2Fapi")!, expectedState: "xyz") == "abc")
        #expect(throws: APIError.self) { try OAuth.callbackCode(from: URL(string: "seferpm://oauth/callback?code=abc&state=other")!, expectedState: "xyz") }
        #expect(throws: APIError.self) { try OAuth.callbackCode(from: URL(string: "seferpm://oauth/callback?code=abc")!, expectedState: "xyz") }
        #expect(throws: APIError.self) { try OAuth.callbackCode(from: URL(string: "seferpm://oauth/callback?state=xyz")!, expectedState: "xyz") }
    }

    @Test func denyingOnTheConsentPageSaysSo() {
        do {
            _ = try OAuth.callbackCode(from: URL(string: "seferpm://oauth/callback?error=access_denied&state=xyz")!, expectedState: "xyz")
            Issue.record("a denied request must not give a code")
        } catch let APIError.server(_, message) {
            #expect(message == "Sign-in was cancelled.")
        } catch {
            Issue.record("unexpected error \(error)")
        }
    }

    @Test func formsAreEncodedTheWayTheTokenEndpointReadsThem() {
        #expect(String(decoding: OAuth.form(["b": "a b&c=d", "a": "é~-._"]), as: UTF8.self) == "a=%C3%A9~-._&b=a%20b%26c%3Dd")
    }

    // MARK: Talking to the server

    @Test func theDiscoveryDocumentGivesTheEndpoints() async throws {
        let server = FakeServer([(200, [
            "authorization_endpoint": "https://pm.example.test/oauth/authorize", "token_endpoint": "https://api.example.test/v1/oauth/token",
            "registration_endpoint": "https://api.example.test/v1/oauth/register", "revocation_endpoint": "https://api.example.test/v1/oauth/revoke",
            "userinfo_endpoint": "https://api.example.test/v1/oauth/userinfo"
        ])])
        let found = try await OAuth.discover(api: URL(string: "https://api.example.test")!, transport: server.transport)
        #expect(found == endpoints)
        #expect(server.requests[0].url?.path() == "/.well-known/oauth-authorization-server")

        let missing = FakeServer([(404, ["error": "OAuth is not configured"])])
        await #expect(throws: APIError.self) { try await OAuth.discover(api: URL(string: "https://api.example.test")!, transport: missing.transport) }
    }

    @Test func registeringSendsAPublicClientWithTheAppRedirect() async throws {
        let server = FakeServer([(201, ["client_id": "pmc_app"])])
        #expect(try await OAuth.register(endpoints: endpoints, name: "pm on a Mac", transport: server.transport) == "pmc_app")
        let body = try #require(server.requests[0].httpBody)
        let sent = try #require(JSONSerialization.jsonObject(with: body) as? [String: Any])
        #expect(sent["client_name"] as? String == "pm on a Mac")
        #expect(sent["redirect_uris"] as? [String] == ["seferpm://oauth/callback"])
        #expect(sent["token_endpoint_auth_method"] as? String == "none")
    }

    @Test func exchangingTheCodeSendsTheVerifierAndKeepsWhatRefreshingNeeds() async throws {
        let now = Date(timeIntervalSince1970: 1_000_000)
        let server = FakeServer([(200, ["access_token": "pmo_a", "refresh_token": "pmr_a", "expires_in": 3600, "scope": "read"])])
        let result = try await OAuth.exchange(code: "the-code", verifier: "the-verifier", clientId: "pmc_app", endpoints: endpoints, transport: server.transport, now: now)
        #expect(server.bodyText(0) == "client_id=pmc_app&code=the-code&code_verifier=the-verifier&grant_type=authorization_code&redirect_uri=seferpm%3A%2F%2Foauth%2Fcallback")
        #expect(result.accessToken == "pmo_a")
        #expect(result.refreshToken == "pmr_a")
        #expect(result.expiresAt == now.addingTimeInterval(3600))
        #expect(result.scope == "read")
        #expect(result.tokenEndpoint == endpoints.token)
        #expect(result.revocationEndpoint == endpoints.revocation)
    }

    @Test func aRefusedRefreshTokenMeansTheAppWasDisconnected() async {
        let server = FakeServer([(400, ["error": "invalid_grant"])])
        await #expect(throws: APIError.self) { try await OAuth.refresh(tokens(), transport: server.transport) }
        do {
            _ = try await OAuth.refresh(tokens(), transport: FakeServer([(400, ["error": "invalid_grant"])]).transport)
        } catch APIError.unauthorized {
            // Signing in again is the only way forward, which `unauthorized` triggers.
        } catch {
            Issue.record("expected unauthorized, got \(error)")
        }
    }

    @Test func tokensSurviveTheKeychainEncoding() throws {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let original = tokens(now: Date(timeIntervalSince1970: 1_800_000_000))
        #expect(try decoder.decode(OAuthTokens.self, from: encoder.encode(original)) == original)
    }

    // MARK: Credentials

    @Test func aFreshTokenIsUsedWithoutTouchingTheNetwork() async throws {
        let server = FakeServer([])
        let credentials = Credentials(.oauth(tokens()), transport: server.transport, save: { _ in })
        #expect(try await credentials.bearer() == "pmo_old")
        #expect(server.requests.isEmpty)
    }

    @Test func anAPIKeyIsSentAsIsAndNeverRefreshed() async throws {
        let credentials = Credentials(.apiKey("pm_key"), transport: FakeServer([]).transport, save: { _ in })
        #expect(try await credentials.bearer() == "pm_key")
        #expect(try await credentials.refresh(rejecting: "pm_key") == nil)
    }

    @Test func anExpiringTokenIsRefreshedBeforeUseAndTheNewPairIsSaved() async throws {
        let server = FakeServer([refreshedResponse])
        let saved = Saved()
        let credentials = Credentials(.oauth(tokens(expiresIn: 30)), transport: server.transport, save: saved.add)
        #expect(try await credentials.bearer() == "pmo_new")
        #expect(server.bodyText(0) == "client_id=pmc_app&grant_type=refresh_token&refresh_token=pmr_old")
        #expect(saved.values.map(\.refreshToken) == ["pmr_new"])
        // The new token is good for an hour, so asking again does not refresh again.
        #expect(try await credentials.bearer() == "pmo_new")
        #expect(server.requests.count == 1)
    }

    @Test func requestsThatFindTheTokenExpiredTogetherShareOneRefresh() async throws {
        let server = FakeServer([refreshedResponse])
        server.delay = .milliseconds(100)
        let credentials = Credentials(.oauth(tokens(expiresIn: -10)), transport: server.transport, save: { _ in })
        async let first = credentials.bearer()
        async let second = credentials.bearer()
        async let third = credentials.bearer()
        #expect(try await [first, second, third] == ["pmo_new", "pmo_new", "pmo_new"])
        #expect(server.requests.count == 1, "the refresh token works once, so it must be spent once")
    }

    @Test func aRejectedTokenIsRefreshedOnceAndAStaleRejectionReusesTheNewToken() async throws {
        let server = FakeServer([refreshedResponse])
        let credentials = Credentials(.oauth(tokens()), transport: server.transport, save: { _ in })
        #expect(try await credentials.refresh(rejecting: "pmo_old") == "pmo_new")
        // A second request that was also turned away with the old token is told about the new one, not given another refresh.
        #expect(try await credentials.refresh(rejecting: "pmo_old") == "pmo_new")
        #expect(server.requests.count == 1)
    }

    @Test func aFailedRefreshReportsWhetherToSignInAgain() async {
        let refused = Credentials(.oauth(tokens(expiresIn: -10)), transport: FakeServer([(400, ["error": "invalid_grant"])]).transport, save: { _ in })
        do {
            _ = try await refused.bearer()
            Issue.record("a refused refresh token must not give a token")
        } catch APIError.unauthorized {
        } catch {
            Issue.record("expected unauthorized, got \(error)")
        }

        let offline = Credentials(.oauth(tokens(expiresIn: -10)), transport: { _ in throw APIError.offline("You are offline.") }, save: { _ in })
        do {
            _ = try await offline.bearer()
            Issue.record("offline must not give a token")
        } catch APIError.offline {
            // Being offline is not a reason to sign the person out.
        } catch {
            Issue.record("expected a transport error, got \(error)")
        }
    }
}
