import Foundation

/// The services pm connects accounts to, as the web app's Accounts pages list them (web/lib/providers.js).
nonisolated struct Provider: Identifiable, Hashable, Sendable {
    var id: String
    var name: String
    var reads: String

    static let all: [Provider] = [
        .init(id: "github", name: "GitHub", reads: "Open issues and pull requests."),
        .init(id: "clickup", name: "ClickUp", reads: "Open tasks in the lists you follow."),
        .init(id: "linear", name: "Linear", reads: "Open issues in the teams and projects you follow."),
        .init(id: "jira", name: "Jira", reads: "Open issues in the Jira projects you follow."),
        .init(id: "bitbucket", name: "Bitbucket", reads: "Open pull requests and issues. Read-only."),
        .init(id: "google", name: "Google", reads: "Your calendars, for planning, and Gmail, for Needs Me."),
        .init(id: "biz", name: "Biz", reads: "Your clients. Nothing is written to Biz.")
    ]

    static func named(_ id: String) -> Provider { all.first { $0.id == id } ?? .init(id: id, name: id.capitalized, reads: "") }

    /// What a pasted token is asked for with.
    var tokenHelp: String {
        switch id {
        case "github": "For organisations that block pm’s app. At github.com → Settings → Developer settings → Personal access tokens, make a fine-grained token for the organisation with read access to Issues, Pull requests, Commit statuses and Checks (write for Issues and Pull requests to start and finish them). If that isn’t possible, use a classic token with the repo scope. It may need the organisation’s approval or SSO authorization. Kept encrypted."
        case "bitbucket": "At id.atlassian.com → Security → API tokens → Create API token with scopes, choose Bitbucket and give it read:user:bitbucket, read:repository:bitbucket, read:pullrequest:bitbucket and read:issue:bitbucket. pm only reads with it. Kept encrypted."
        case "jira": "id.atlassian.com → Security → API tokens. Kept encrypted."
        default: ""
        }
    }
}

/// How one service can be connected on this server (`GET /accounts` → `providers`).
nonisolated struct ProviderStatus: Decodable, Sendable {
    var oauth: Bool?
    /// Connected with a pasted API token only (Jira, Bitbucket).
    var tokenConnect: Bool?
    /// Can also be connected with a personal access token (GitHub).
    var tokenOption: Bool?
    var redirectUri: String?
    var environmentToken: Bool?
    var environment: String?
    var environments: [String]?
    var webUrl: String?
}

/// What starting a sign-in answers: the provider's page to open.
nonisolated struct SignInStart: Decodable, Sendable { var url: String }

nonisolated struct SignInReturn: Encodable, Sendable {
    var returnTo: String
    var origin: String
}

nonisolated struct SignInCode: Encodable, Sendable {
    var code: String
    var state: String
}

nonisolated struct SavedAccount: Decodable, Sendable {
    nonisolated struct Login: Decodable, Sendable { var login: String }
    var account: Login
}

/// A sign-in that goes out in a sheet and comes back to the app (`seferpm://connect/<provider>?code=…&state=…`).
nonisolated enum ProviderSignIn {
    /// What `return_to` says to have the web app's callback hand the code to the app (web/lib/app-sign-in.js).
    static let returnPath = "/connect/app"

    enum Answer: Equatable {
        case code(String, state: String)
        case refused(String)
    }

    /// The provider's answer in the address the sheet came back with. One that is not for the sign-in we started is refused.
    static func answer(from callback: URL, started: URL) -> Answer {
        func items(_ url: URL) -> [String: String] {
            // A query written by a browser may say a space with "+".
            let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedQueryItems ?? []
            return Dictionary(query.map { ($0.name, ($0.value ?? "").replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? "") }, uniquingKeysWith: { first, _ in first })
        }
        let back = items(callback)
        if let problem = back["error_description"] ?? back["error"] { return .refused(problem) }
        guard let code = back["code"], let state = back["state"], state == items(started)["state"] else { return .refused("Sign-in did not finish") }
        return .code(code, state: state)
    }
}

/// The token forms' bodies (`POST /accounts/<provider>/token`).
nonisolated struct TokenBody: Encodable, Sendable {
    var token: String
    var name: String?
    var email: String?
    var site: String?
    var account: Int?
}

nonisolated struct BizEnvironmentBody: Encodable, Sendable {
    var bizEnvironment: String
    var force: Bool
}

/// `GET /session`, for how links to a source open in the web app.
nonisolated struct SourceSession: Decodable, Sendable {
    var sources: [String: Bool]
    var clickupLinks: String?
    var linearLinks: String?

    func links(_ source: String) -> String? { source == "clickup" ? clickupLinks : source == "linear" ? linearLinks : nil }
}

nonisolated struct LinkSettingBody: Encodable, Sendable {
    var clickupLinks: String?
    var linearLinks: String?
}

/// What making a secret or a webhook at the source answers.
nonisolated struct WebhookMade: Decodable, Sendable {
    var secret: String?
    var made: [String]?
    var problems: [String]?
}

nonisolated struct WebhookSecretBody: Encodable, Sendable { var secret: String? }

/// True for an address the sources cannot reach from the internet: localhost, a .loc name or a private network address.
nonisolated func isLocalAddress(_ address: String) -> Bool {
    guard let host = URL(string: address)?.host() else { return false }
    return host == "localhost" || host == "::1" || host.hasSuffix(".loc") || host.hasSuffix(".localhost") || host.hasSuffix(".local")
        || host.range(of: #"^(127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)"#, options: .regularExpression) != nil
}

/// How to set up live updates at each source (the web app's is web/lib/webhooks.js).
nonisolated struct WebhookHelp: Sendable {
    var who: String
    var steps: [String]
    var note: String

    static func of(_ source: String) -> WebhookHelp? {
        switch source {
        case "github": .init(who: "Someone with admin access to the repository (or its organisation).", steps: [
            "Press “Set up live updates” here. The secret is shown once.",
            "On GitHub, open the repository (or the organisation, to cover every repository): Settings → Webhooks → Add webhook.",
            "Paste the URL as the Payload URL and set the content type to application/json.",
            "Paste the secret into Secret.",
            "Choose “Let me select individual events” and tick Issues, Pull requests, Pull request reviews, Issue comments, Check runs and Statuses. Save."
        ], note: "One webhook per repository, or one for the organisation.")
        case "linear": .init(who: "A Linear workspace admin.", steps: [
            "Press “Create in Linear” here.",
            "pm adds the webhooks itself. Accounts connected earlier need reconnecting under Sources.",
            "If Linear refuses, reconnect as an admin, or add it by hand: in Linear, Settings → API → Webhooks → New webhook, paste the webhook URL, tick Issues and Comments and save.",
            "Paste Linear’s signing secret here and press “Save secret”."
        ], note: "Safe to press again.")
        case "clickup": .init(who: "Anyone who can reach the workspace with a connected ClickUp account.", steps: [
            "Connect ClickUp under Sources.", "Press “Create in ClickUp” here.", "pm adds the webhooks itself."
        ], note: "Press it once: each press adds another webhook.")
        case "jira": .init(who: "A Jira administrator.", steps: [
            "Press “Set up live updates” here. The secret is shown once.",
            "In Jira: Settings → System → WebHooks → Create a WebHook.",
            "Paste the URL, and paste the secret into Secret.",
            "Tick the Issue events (created, updated, deleted) and Comment events, and save."
        ], note: "Jira Cloud only.")
        default: nil
        }
    }
}
