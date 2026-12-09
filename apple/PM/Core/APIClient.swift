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
        credentials = Credentials(connection.oauth.map { .oauth($0) } ?? .apiKey(connection.token))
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

    private func request<T: Decodable & Sendable>(_ method: String, _ path: String, query: [String: String], body: Data?) async throws -> T {
        guard let url = Self.requestURL(base: baseURL, path: path, query: query) else { throw APIError.badResponse }
        var bearer = try await credentials.bearer()
        var retried = false
        while true {
            var request = URLRequest(url: url, timeoutInterval: 30)
            request.httpMethod = method
            request.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization")
            if let body {
                request.httpBody = body
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            }
            let data: Data
            let response: URLResponse
            do {
                (data, response) = try await URLSession.shared.data(for: request)
            } catch {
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
                let message = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
                throw APIError.server(http.statusCode, message ?? "The API returned \(http.statusCode).")
            }
            if http.statusCode == 204 || data.isEmpty { return try Self.decoder.decode(T.self, from: Data("{}".utf8)) }
            do {
                return try Self.decoder.decode(T.self, from: data)
            } catch {
                throw APIError.server(http.statusCode, "Could not read the API's answer (\(error.localizedDescription)).")
            }
        }
    }
}
