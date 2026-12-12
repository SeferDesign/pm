import Foundation

/// What you typed in a note that pm has not saved yet, kept on this device as you type. A note is saved to pm a second after you stop
/// typing; if that save fails (pm is unreachable) or the app ends first (a crash, a quit), the text is still here and comes back the
/// next time the note opens.
nonisolated struct NoteDraft: Codable, Equatable, Sendable {
    var text: String
    /// The version of the note the text was typed on top of, so a note that changed elsewhere meanwhile is caught as a conflict.
    var baseVersion: Int
    var saved: Date
}

nonisolated enum NoteDrafts {
    static var folder: URL { URL.applicationSupportDirectory.appending(path: "PM/NoteDrafts", directoryHint: .isDirectory) }

    static func file(_ id: Int, in folder: URL = folder) -> URL { folder.appending(path: "note-\(id).json") }

    static func store(id: Int, text: String, baseVersion: Int, in folder: URL = folder) {
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let draft = NoteDraft(text: text, baseVersion: baseVersion, saved: Date())
        try? JSONEncoder().encode(draft).write(to: file(id, in: folder), options: .atomic)
    }

    static func load(_ id: Int, in folder: URL = folder) -> NoteDraft? {
        guard let data = try? Data(contentsOf: file(id, in: folder)) else { return nil }
        return try? JSONDecoder().decode(NoteDraft.self, from: data)
    }

    static func clear(_ id: Int, in folder: URL = folder) {
        try? FileManager.default.removeItem(at: file(id, in: folder))
    }

    /// How long to wait before the `attempt`th try at saving again after a failure: 5, 10, 20, 40, then a minute.
    static func retryDelay(_ attempt: Int) -> Double { min(60, 5 * pow(2, Double(max(0, attempt)))) }
}
