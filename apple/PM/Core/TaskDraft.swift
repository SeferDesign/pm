import Foundation

/// A New task form closed without making the task (SDC-251): what was typed is kept, and the next plain New task opens with it. A form
/// started from a selection, shared text or a comment, and a subtask's, start from scratch and leave the draft alone.
nonisolated struct TaskDraft: Codable, Equatable {
    var title = ""
    var details = ""
    var client = ""
    var project = 0
    var destination = ""
    var assignToMe = true
    /// The due day, or nil for none.
    var due: Date?
    var estimate: Int?
    /// urgent, high, medium or low, or nil for none.
    var priority: String?
    var openPr = false
    var autoMerge = false
    /// Optional, so a draft kept by an older build still reads.
    var aiReview: Bool?

    static let key = "newTask.draft"

    /// Only a title or description is worth keeping: a form with just options chosen is not.
    var hasText: Bool {
        !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !details.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// The kept draft, or nil (none, unreadable, or with no text).
    static func read(from defaults: UserDefaults = .standard) -> TaskDraft? {
        guard let data = defaults.data(forKey: key), let draft = try? JSONDecoder().decode(TaskDraft.self, from: data), draft.hasText else { return nil }
        return draft
    }

    /// Keeps `draft` for the next time, or forgets the old one when it has no text.
    static func save(_ draft: TaskDraft, to defaults: UserDefaults = .standard) {
        guard draft.hasText, let data = try? JSONEncoder().encode(draft) else { return clear(in: defaults) }
        defaults.set(data, forKey: key)
    }

    static func clear(in defaults: UserDefaults = .standard) {
        defaults.removeObject(forKey: key)
    }
}
