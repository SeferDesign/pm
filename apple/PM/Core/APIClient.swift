import Foundation

nonisolated enum APIError: LocalizedError, Sendable {
    case offline(String)
    case unauthorized
    case server(Int, String)
    case badResponse

    var errorDescription: String? {
        switch self {
        case .offline(let url): "pm is not reachable at \(url). Is the stack running (npm start)?"
        case .unauthorized: "You are signed out. Sign in from Settings."
        case .server(_, let message): message
        case .badResponse: "The API sent something unexpected."
        }
    }
}

/// A thin client for the pm API (`/v1`). Bearer-token auth, JSON in and out, snake_case on the wire.
nonisolated struct APIClient: Sendable {
    let baseURL: URL
    /// Hands out the bearer token for each request and renews a sign-in that is about to expire.
    let credentials: Credentials

    /// Answers the server marks for checking again (`private, no-cache` with an ETag) are kept, so an unchanged one comes back as a
    /// 304 with no body. In memory only: nothing anyone was sent is left on disk.
    static let session: URLSession = {
        let configuration = URLSessionConfiguration.default
        configuration.urlCache = URLCache(memoryCapacity: 16 * 1024 * 1024, diskCapacity: 0)
        return URLSession(configuration: configuration)
    }()

    private static let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return decoder
    }()

    private static let encoder: JSONEncoder = {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        return encoder
    }()

    init?(connection: Connection) {
        guard let url = connection.apiURL else { return nil }
        baseURL = url
        credentials = Credentials(connection.oauth.map { .oauth(Keychain.newer($0)) } ?? .apiKey(connection.token))
    }

    func get<T: Decodable & Sendable>(_ path: String, query: [String: String] = [:]) async throws -> T {
        try await request("GET", path, query: query, body: Optional<Data>.none)
    }

    func send<T: Decodable & Sendable>(_ method: String, _ path: String, body: some Encodable) async throws -> T {
        try await request(method, path, query: [:], body: try Self.encoder.encode(body))
    }

    /// A call with no body, such as POST /plans/:id/lock.
    func send<T: Decodable & Sendable>(_ method: String, _ path: String) async throws -> T {
        try await request(method, path, query: [:], body: Optional<Data>.none)
    }

    func delete(_ path: String) async throws {
        let _: Empty = try await request("DELETE", path, query: [:], body: Optional<Data>.none)
    }

    struct Empty: Decodable, Sendable {
        init(from decoder: Decoder) throws {}
    }

    /// One segment of a path with everything that could be mistaken for structure escaped, so "acme/site" travels as acme%2Fsite.
    static func segment(_ value: String) -> String {
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove(charactersIn: "/")
        return value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
    }

    /// The address of a request. `path` is taken as it is, so escapes already in it (see `segment`) are kept rather than escaped again.
    static func requestURL(base: URL, path: String, query: [String: String] = [:]) -> URL? {
        guard var components = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return nil }
        components.percentEncodedPath = components.percentEncodedPath.trimmingCharacters(in: CharacterSet(charactersIn: "/")).isEmpty
            ? path : "/" + components.percentEncodedPath.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + (path.hasPrefix("/") ? path : "/" + path)
        if !query.isEmpty { components.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) } }
        return components.url
    }

    /// How long to wait before trying a call again, or nil to give up. A read (GET) is tried again, up to twice, when the connection
    /// dropped or timed out (the Mac has just woken, pm is restarting) or pm answered 429 (too many requests, with a moment to wait) or its proxy 502, 503 or 504. A call that changes
    /// something is only repeated when it cannot have reached the server (the connection was refused), so nothing is done twice.
    nonisolated static func retryDelay(method: String, error: Error? = nil, status: Int? = nil, retryAfter: String? = nil, attempt: Int) -> Double? {
        guard attempt < 2 else { return nil }
        let step = attempt == 0 ? 0.7 : 2.0
        if let code = (error as? URLError)?.code {
            switch code {
            case .cannotConnectToHost: return step
            case .networkConnectionLost: return method == "GET" ? step : nil
            case .timedOut: return method == "GET" && attempt == 0 ? step : nil
            default: return nil
            }
        }
        if let status, method == "GET", [429, 502, 503, 504].contains(status) { return min(5, retryAfter.flatMap(Double.init) ?? step) }
        return nil
    }

    private func request<T: Decodable & Sendable>(_ method: String, _ path: String, query: [String: String], body: Data?) async throws -> T {
        let (data, status) = try await raw(method, path, query: query, body: body)
        if status == 204 || data.isEmpty { return try Self.decoder.decode(T.self, from: Data("{}".utf8)) }
        do {
            return try Self.decoder.decode(T.self, from: data)
        } catch {
            throw APIError.server(status, "Could not read the API's answer (\(error.localizedDescription)).")
        }
    }

    /// A GET whose answer is bytes, not JSON (a picture): signed in, renewed and tried again like any other call.
    func bytes(_ path: String, query: [String: String] = [:]) async throws -> Data {
        try await raw("GET", path, query: query, body: nil).0
    }

    /// The answer's bytes and status once it is a success.
    private func raw(_ method: String, _ path: String, query: [String: String], body: Data?) async throws -> (Data, Int) {
        guard let url = Self.requestURL(base: baseURL, path: path, query: query) else { throw APIError.badResponse }
        var bearer = try await credentials.bearer()
        var retried = false
        var attempt = 0
        while true {
            var request = URLRequest(url: url, timeoutInterval: 30)
            request.httpMethod = method
            request.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization")
            request.setValue(String(UpdateStatus.clientLevel), forHTTPHeaderField: "X-PM-Client-Level")
            if let body {
                request.httpBody = body
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            }
            let data: Data
            let response: URLResponse
            do {
                (data, response) = try await Self.session.data(for: request)
            } catch {
                // The screen that asked has gone: that is not the server being unreachable.
                if Task.isCancelled || (error as? URLError)?.code == .cancelled { throw CancellationError() }
                if let wait = Self.retryDelay(method: method, error: error, attempt: attempt) {
                    attempt += 1
                    try await Task.sleep(for: .seconds(wait))
                    continue
                }
                throw APIError.offline(baseURL.host() ?? baseURL.absoluteString)
            }
            guard let http = response as? HTTPURLResponse else { throw APIError.badResponse }
            // A sign-in the server turned away may only have expired: renew it once and try again.
            if http.statusCode == 401, !retried, let fresh = try await credentials.refresh(rejecting: bearer) {
                bearer = fresh
                retried = true
                continue
            }
            guard (200..<300).contains(http.statusCode) else {
                if http.statusCode == 401 { throw APIError.unauthorized }
                if let wait = Self.retryDelay(method: method, status: http.statusCode, retryAfter: http.value(forHTTPHeaderField: "Retry-After"), attempt: attempt) {
                    attempt += 1
                    try await Task.sleep(for: .seconds(wait))
                    continue
                }
                let message = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
                throw APIError.server(http.statusCode, message ?? "The API returned \(http.statusCode).")
            }
            return (data, http.statusCode)
        }
    }
}
