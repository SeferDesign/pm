import Foundation

/// The last few tasks opened on this device, newest first, for the launcher.
nonisolated enum RecentTasks {
    struct Item: Codable, Hashable, Sendable {
        var id: Int
        var title: String
    }

    static let key = "recentTasks"
    static let limit = 5

    static func clear(_ defaults: UserDefaults = .standard) { defaults.removeObject(forKey: key) }

    static func adding(_ item: Item, to list: [Item]) -> [Item] {
        Array(([item] + list.filter { $0.id != item.id }).prefix(limit))
    }

    static func read(_ defaults: UserDefaults = .standard) -> [Item] {
        defaults.data(forKey: key).flatMap { try? JSONDecoder().decode([Item].self, from: $0) } ?? []
    }

    static func add(_ item: Item, to defaults: UserDefaults = .standard) {
        defaults.set(try? JSONEncoder().encode(adding(item, to: read(defaults))), forKey: key)
    }
}
