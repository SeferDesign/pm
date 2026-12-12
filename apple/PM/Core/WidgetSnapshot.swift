import Foundation

/// What the Today widget shows: the app writes it (after it reads Today) into the container the app and the widget share, and the
/// widget reads it. The widget has no sign-in of its own, so it is only as fresh as the last time the app ran.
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

    var updatedAt: Date
    var overdueCount: Int
    var items: [Item]

    /// The group the app and the widget share. Not a secret; a bundle-style identifier like the app's own.
    static let group = "group.com.seferdesign.pm"
    private static let fileName = "today-widget.json"

    static var fileURL: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?.appending(path: fileName)
    }

    static func read() -> WidgetSnapshot? {
        guard let url = fileURL, let data = try? Data(contentsOf: url) else { return nil }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try? decoder.decode(WidgetSnapshot.self, from: data)
    }

    /// False when there is no shared container (a build with no signature for the group) or it cannot be written.
    @discardableResult
    func write() -> Bool {
        guard let url = Self.fileURL else { return false }
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        guard let data = try? encoder.encode(self) else { return false }
        return (try? data.write(to: url, options: .atomic)) != nil
    }

    static let sample = WidgetSnapshot(updatedAt: .now, overdueCount: 1, items: [
        Item(id: 1, title: "Move the DNS to the new host", key: "SDC-12", project: "Site", due: nil, overdue: true, agentWaiting: false),
        Item(id: 2, title: "Send the quote", key: "SDC-14", project: "Website", due: nil, overdue: false, agentWaiting: true),
        Item(id: 3, title: "Update the logo", key: nil, project: "Brand", due: nil, overdue: false, agentWaiting: false)
    ])
}
