import Foundation
import SDCPower

// Notifications (docs/notifications.md): the server decides what is notable and records it; the app shows the list, holds this
// person's choices, and (on an iPhone or iPad) is where a push arrives. A Mac is told through `pm agent` instead.

/// One kind of thing pm can tell you about, as the server describes it (its label and what it is for).
nonisolated struct NotificationEventType: Decodable, Hashable, Identifiable, Sendable {
    var key: String
    var label: String
    var description: String
    var id: String { key }
}

/// An iPhone or iPad that can be sent a push.
nonisolated struct PushDevice: Decodable, Hashable, Identifiable, Sendable {
    var id: Int
    var platform: String
    var environment: String
    var label: String?
    var lastSeenAt: String?
}

/// This person's choices (`GET`/`PATCH /notifications/settings`) with what a screen needs to show them.
nonisolated struct NotificationSettings: Decodable, Equatable, Sendable {
    /// `push`, `email`, `both` or `neither`.
    var channel: String
    /// Which event types are on, by key. (The decoder's snake_case conversion also renames dictionary keys, so ask with `isOn`.)
    var events: [String: Bool]
    /// The event types skipped for a project, by project id ("12": ["mention"]). Absent from an older server.
    var projectSkips: [String: [String]]?
    /// The event types that can be skipped for a project. Absent from an older server.
    var projectEventTypes: [NotificationEventType]?
    var digest: Bool
    /// "08:00".
    var digestTime: String
    var quietHours: Bool
    var quietStart: String
    var quietEnd: String
    var channels: [String]
    var eventTypes: [NotificationEventType]
    var email: String?
    var timezone: String?
    var devices: [PushDevice]
    var emailAvailable: Bool
    var pushAvailable: Bool
    var agentOnline: Bool
    var deliveryError: String?
    var lastDigestOn: String?

    func isOn(_ key: String) -> Bool {
        events[key] ?? events[Self.camel(key)] ?? false
    }

    /// "review_requested" as the decoder's snake_case conversion writes it: "reviewRequested".
    nonisolated static func camel(_ key: String) -> String {
        let parts = key.split(separator: "_").map(String.init)
        return (parts.first ?? "") + parts.dropFirst().map(\.capitalized).joined()
    }

    /// The event types skipped for a project (by the server's names).
    func skipped(for projectId: Int) -> [String] { projectSkips?[String(projectId)] ?? [] }

    /// The projects with something skipped, by id.
    var skippedProjectIds: [Int] { (projectSkips ?? [:]).filter { !$0.value.isEmpty }.keys.compactMap(Int.init).sorted() }

    var wantsPush: Bool { channel == "push" || channel == "both" }
    var wantsEmail: Bool { channel == "email" || channel == "both" }

    /// "Quiet 9 PM to 7 AM", or "Quiet hours are off".
    func quietSummary(locale: Locale = .autoupdatingCurrent) -> String {
        quietHours ? "Quiet \(Clock.label(quietStart, locale: locale)) to \(Clock.label(quietEnd, locale: locale))" : "Quiet hours are off"
    }

    /// "Digest at 8 AM", or "No digest".
    func digestSummary(locale: Locale = .autoupdatingCurrent) -> String {
        digest ? "Digest at \(Clock.label(digestTime, locale: locale))" : "No digest"
    }

    nonisolated static let channelTitles = ["push": "Push", "email": "Email", "both": "Push and email", "neither": "Neither"]
}

/// What a change to the choices sends: only what is being changed.
nonisolated struct NotificationSettingsChange: Encodable, Sendable {
    var channel: String?
    var events: [String: Bool]?
    /// A project's skipped event types, replacing its list (an empty list takes the project off).
    var projectSkips: [String: [String]]?
    var digest: Bool?
    var digestTime: String?
    var quietHours: Bool?
    var quietStart: String?
    var quietEnd: String?
}

/// One notification in the inbox.
nonisolated struct NotificationItem: Decodable, Hashable, Identifiable, Sendable {
    var id: Int
    var kind: String
    var title: String
    var body: String?
    var url: String?
    var taskId: Int?
    var createdAt: String
    var unseen: Bool
}

nonisolated struct NotificationInbox: Decodable, Sendable {
    var notifications: [NotificationItem]
    var unseen: Int
    var seenId: Int
    var latestId: Int
}

/// What a test did on each channel ("sent", "off", or why not).
nonisolated struct NotificationTestResult: Decodable, Sendable {
    var email: String
    var push: String
}

/// The morning digest as the server would write it now.
nonisolated struct DigestPreview: Decodable, Sendable {
    var empty: Bool
    var title: String
    var summary: String?
    var body: String
}

nonisolated struct DeviceRegistration: Encodable, Sendable {
    var token: String
    var environment: String
    var label: String
    /// Whether the server should push the Needs Me count to this device's icon.
    var badge: Bool
}

/// The device token APNs gives the app, as the server wants it, and which APNs it belongs to.
nonisolated enum PushToken {
    /// "ab12…" for the token's bytes.
    static func hex(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }

    /// A development build (run from Xcode) uses Apple's sandbox; TestFlight and the App Store use production.
    static var environment: String {
        #if DEBUG
        "sandbox"
        #else
        "production"
        #endif
    }
}

/// Where a notification's `url` leads: a pm page (the server writes them as web paths such as /tasks/12) or another address.
nonisolated enum NotificationLink: Equatable {
    case task(Int)
    case route(Route)
    case account(Int)
    case source(String)
    case settings
    case external(URL)
    /// A build waiting on your Mac, as the tailnet address that serves it: opens iOS's install prompt (`BuildUpdates`).
    case install(URL)

    /// Reads a web path (`/tasks/12`, `/upcoming`, `/`) as a place in the app, or an absolute address as an external one.
    static func target(_ url: String?) -> NotificationLink? {
        guard let url = url?.trimmingCharacters(in: .whitespaces), !url.isEmpty else { return nil }
        if url.lowercased().hasPrefix("itms-services://") { return MacBuildAddress.origin(fromInstall: url).map(install) }
        if url.lowercased().hasPrefix("http://") || url.lowercased().hasPrefix("https://") { return URL(string: url).map(external) }
        let parts = url.split(separator: "?").first.map(String.init)?.split(separator: "/").map(String.init) ?? []
        switch parts.first {
        case nil: return .route(.today)
        case "tasks": return parts.dropFirst().first.flatMap(Int.init).map(task) ?? .route(.tasks)
        case "settings": return .settings
        case "accounts": return .route(.sources)
        // Accounts are listed on the Sources page; the web keeps both under /connections.
        case "connections":
            let accounts = parts.dropFirst().first == "accounts"
            // One account's or source's page.
            if let item = parts.dropFirst(2).first {
                if !accounts { return .source(item) }
                if let id = Int(item) { return .account(id) }
            }
            return .route(.sources)
        // The pages that were folded into others: Start of Week and Weekly Review are Week, End of Day is a section of Today.
        case "review": return .route(.week)
        case "wrapup": return .route(.today)
        case "workflows" where parts.dropFirst().first == "start-of-week": return .route(.week)
        case let name?: return Route.allCases.first { $0.rawValue.lowercased() == name.lowercased() }.map(route)
        }
    }
}

/// One notification `POST /notifications/local/claim` hands the Mac app to show (each is handed out once).
nonisolated struct LocalNotification: Decodable, Hashable, Sendable {
    var id: Int?
    var kind: String
    var title: String
    var body: String?
    var url: String?

    /// What a tap on it gets back: the same `url` and `notification_id` a push carries.
    var userInfo: [String: String] {
        ["url": url ?? "", "notification_id": id.map(String.init) ?? ""]
    }
}

nonisolated struct LocalClaim: Decodable, Sendable {
    var notifications: [LocalNotification]
}

/// How the Mac app collects its notifications while it runs.
nonisolated enum LocalPolling {
    /// How often to ask: sooner while a window is on screen, gently while pm only sits in the menu bar or is covered, and half as
    /// often in Low Power Mode. A change the pulse reports is collected then as well (`AppSession.checkPulse`).
    static let pace = Pace(onScreen: .seconds(30), hidden: .seconds(60))
}
