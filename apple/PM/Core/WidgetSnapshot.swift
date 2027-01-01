import Foundation

/// What the widgets show: the app writes it (after it reads Today and the pull requests) into the container the app and the widgets
/// share, and the widgets read it. A widget has no sign-in of its own, so it is only as fresh as the last time the app ran.
nonisolated struct WidgetSnapshot: Codable, Equatable, Sendable {
    nonisolated struct Item: Codable, Equatable, Identifiable, Sendable {
        var id: Int
        var title: String
        /// The task's id at its source ("SDC-12"), when it has one.
        var key: String?
        var project: String?
        /// "YYYY-MM-DD", when it is due.
        var due: String?
        var overdue: Bool
        /// An agent working on it is waiting for the person.
        var agentWaiting: Bool
    }

    /// A block of today's plan, in the planning time zone as local text ("2026-12-12T09:30").
    nonisolated struct PlanItem: Codable, Equatable, Identifiable, Sendable {
        var id: String { start + title }
        var title: String
        var start: String
        var end: String
    }

    /// An open pull request.
    nonisolated struct PullRequestItem: Codable, Equatable, Identifiable, Sendable {
        var id: Int
        var title: String
        var project: String?
        /// What is wrong with it ("CI failing, 2 open comments"); nil when nothing is.
        var problem: String?
    }

    nonisolated struct PullRequests: Codable, Equatable, Sendable {
        /// Open pull requests, and how many of them need something done.
        var waiting: Int
        var needAttention: Int
        /// The first few, those that need attention first.
        var items: [PullRequestItem]
    }

    /// One thing on Needs Me: a task, or a review request, mention or email.
    nonisolated struct NeedsMeItem: Codable, Equatable, Identifiable, Sendable {
        /// The key `GET /attention` gives it ("task:12").
        var id: String
        /// The section it is in ("agents", "overdue"…).
        var reason: String
        var title: String
        /// Its project, repository or sender.
        var context: String?
        /// The task to open; nil opens Needs Me.
        var taskID: Int?
    }

    nonisolated struct NeedsMeReason: Codable, Equatable, Identifiable, Sendable {
        var id: String { key }
        var key: String
        var title: String
        var count: Int
    }

    nonisolated struct NeedsMe: Codable, Equatable, Sendable {
        var count: Int
        /// The sections with something in them, most pressing first.
        var reasons: [NeedsMeReason]
        /// The first few items, in the same order.
        var items: [NeedsMeItem]
    }

    var updatedAt: Date
    var overdueCount: Int
    var items: [Item]
    /// Today's plan, and the open pull requests; nil in a snapshot an older app wrote.
    var plan: [PlanItem]? = nil
    var pullRequests: PullRequests? = nil
    /// Nil until Needs Me has been read (and in a snapshot an older app wrote), which is not the same as nothing waiting.
    var needsMe: NeedsMe? = nil

    /// The icon of a Needs Me section, on the page and in the widget.
    static func icon(forReason key: String) -> String {
        switch key {
        case "overnight": "moon-star"
        case "agents", "responses": "bot"
        case "work_left": "triangle-alert"
        case "pull_requests": "git-pull-request"
        case "reviews", "in_review": "eye"
        case "ai_review": "scan-search"
        case "mentions", "replies": "message-square"
        case "email": "mail"
        case "assigned": "user-round-plus"
        case "wrap_up": "git-merge"
        case "woke": "moon"
        case "follow_up": "hourglass"
        case "overdue": "circle-alert"
        default: "circle"
        }
    }

    /// A Needs Me section's name where its title does not fit.
    static func shortName(_ reason: NeedsMeReason) -> String {
        switch reason.key {
        case "agents": "Agents"
        case "responses": "Responses"
        case "work_left": "Unsaved work"
        case "pull_requests": "Pull requests"
        case "reviews": "Reviews"
        case "mentions": "Mentions"
        case "replies": "Replies"
        case "assigned": "Assigned"
        case "wrap_up": "To wrap up"
        default: reason.title
        }
    }

    /// The local time in the planning zone's text form, which is how plan blocks are written.
    static func localText(_ date: Date) -> String { localFormatter().string(from: date) }

    /// "9:30 AM" from "2026-12-12T09:30".
    static func clock(_ local: String) -> String {
        localFormatter().date(from: local)?.formatted(date: .omitted, time: .shortened) ?? ""
    }

    private static func localFormatter() -> DateFormatter {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd'T'HH:mm"
        return formatter
    }

    /// The plan blocks that have not finished yet at `now` (local text, "yyyy-MM-dd'T'HH:mm"), earliest first.
    func upcomingPlan(now: String) -> [PlanItem] {
        (plan ?? []).filter { $0.end > now }.sorted { $0.start < $1.start }
    }

    static let fileName = "today-widget.json"

    static func read() -> WidgetSnapshot? { SharedContainer.read(fileName) }

    /// False when there is no shared container (a build with no signature for the group) or it cannot be written.
    @discardableResult
    func write() -> Bool { SharedContainer.write(self, to: Self.fileName) }

    static let sample = WidgetSnapshot(updatedAt: .now, overdueCount: 1, items: [
        Item(id: 1, title: "Move the DNS to the new host", key: "SDC-12", project: "Site", due: nil, overdue: true, agentWaiting: false),
        Item(id: 2, title: "Send the quote", key: "SDC-14", project: "Website", due: nil, overdue: false, agentWaiting: true),
        Item(id: 3, title: "Update the logo", key: nil, project: "Brand", due: nil, overdue: false, agentWaiting: false)
    ], plan: [
        PlanItem(title: "Site: DNS and redirects", start: "2099-01-01T09:30", end: "2099-01-01T11:00"),
        PlanItem(title: "Website: quote", start: "2099-01-01T13:00", end: "2099-01-01T14:00")
    ], pullRequests: PullRequests(waiting: 3, needAttention: 1, items: [
        PullRequestItem(id: 7, title: "Move the DNS", project: "Site", problem: "CI failing"),
        PullRequestItem(id: 8, title: "New quote page", project: "Website", problem: nil)
    ]), needsMe: NeedsMe(count: 7, reasons: [
        NeedsMeReason(key: "agents", title: "Agents waiting on you", count: 2),
        NeedsMeReason(key: "pull_requests", title: "Pull requests to fix", count: 1),
        NeedsMeReason(key: "reviews", title: "Review requested", count: 1),
        NeedsMeReason(key: "overdue", title: "Overdue", count: 3)
    ], items: [
        NeedsMeItem(id: "task:2", reason: "agents", title: "Send the quote", context: "Website", taskID: 2),
        NeedsMeItem(id: "task:4", reason: "agents", title: "Add the contact form", context: "Website", taskID: 4),
        NeedsMeItem(id: "task:7", reason: "pull_requests", title: "Move the DNS", context: "Site", taskID: 7),
        NeedsMeItem(id: "review:acme/shop#8", reason: "reviews", title: "Faster checkout", context: "acme/shop", taskID: nil),
        NeedsMeItem(id: "task:1", reason: "overdue", title: "Move the DNS to the new host", context: "Site", taskID: 1),
        NeedsMeItem(id: "task:5", reason: "overdue", title: "Renew the certificate", context: "Site", taskID: 5),
        NeedsMeItem(id: "task:6", reason: "overdue", title: "Invoice for November", context: "Brand", taskID: 6)
    ]))
}

/// The container the app, the widgets and the Share extension share. Not a secret; a bundle-style identifier like the app's own.
nonisolated enum SharedContainer {
    static let group = "group.com.seferdesign.pm"

    static var defaults: UserDefaults? { UserDefaults(suiteName: group) }

    static func url(_ fileName: String) -> URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?.appending(path: fileName)
    }

    static func read<T: Decodable>(_ fileName: String) -> T? {
        guard let url = url(fileName), let data = try? Data(contentsOf: url) else { return nil }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try? decoder.decode(T.self, from: data)
    }

    static func write<T: Encodable>(_ value: T, to fileName: String) -> Bool {
        guard let url = url(fileName) else { return false }
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        guard let data = try? encoder.encode(value) else { return false }
        return (try? data.write(to: url, options: .atomic)) != nil
    }
}
