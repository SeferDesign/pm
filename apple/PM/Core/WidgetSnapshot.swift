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

    var updatedAt: Date
    var overdueCount: Int
    var items: [Item]
    /// Today's plan, and the open pull requests; nil in a snapshot an older app wrote.
    var plan: [PlanItem]? = nil
    var pullRequests: PullRequests? = nil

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
    ]))
}

/// A project a task can be made in, as the Share extension lists it.
nonisolated struct ProjectChoice: Codable, Equatable, Identifiable, Sendable {
    var id: Int
    var name: String
    var client: String?
}

/// The projects the Share extension offers: written by the app (it has the sign-in), read by the extension (it has none).
nonisolated enum ProjectChoices {
    static let fileName = "share-projects.json"

    static func read() -> [ProjectChoice] { SharedContainer.read(fileName) ?? [] }

    @discardableResult
    static func write(_ projects: [ProjectChoice]) -> Bool { SharedContainer.write(projects, to: fileName) }

    /// The project last chosen in the extension, listed first the next time.
    static var lastChosen: Int? {
        get { SharedContainer.defaults?.object(forKey: "shareLastProject") as? Int }
        set { SharedContainer.defaults?.set(newValue, forKey: "shareLastProject") }
    }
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
