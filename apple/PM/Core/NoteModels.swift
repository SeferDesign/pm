import Foundation

/// A note (GET /notes/pm), tied to a task, a project, a client or nothing (`tie`); a task's note carries its project and
/// client too. `pm agent` keeps a copy in `~/.pm/notes/` on the Mac. Lists leave out `content`; GET /notes/pm/:id has it.
/// Every save names the `version` it started from.
nonisolated struct PMNote: Decodable, Hashable, Identifiable, Sendable {
    nonisolated struct Owner: Decodable, Hashable, Sendable {
        var id: Int
        var slug: String?
        var name: String
        /// A client's short name.
        var abbreviation: String?
        var color: String?
    }

    /// The task a note is tied to.
    nonisolated struct TaskRef: Decodable, Hashable, Sendable {
        var id: Int
        var title: String
        var externalId: String?
        var source: String?
    }

    let id: Int
    var path: String
    var title: String
    var content: String?
    var version: Int
    var tie: String?
    var client: Owner?
    var project: Owner?
    var task: TaskRef?
    var updatedAt: String?
    /// A line of what the note says, or of the words around what was searched for (lists only).
    var snippet: String?
    /// When it was deleted: only in the list of recently deleted notes.
    var deletedAt: String?
    /// Whether the file in `~/.pm/notes` on the Mac has this version: "synced" or "waiting" (nil: no pm agent has reported).
    var macSync: String?
    /// A copy `pm agent` kept when the note changed on both the Mac and in pm: "Name (conflict 2026-12-09).md".
    var conflictCopy: Bool?
    /// A meeting note's follow-through: "pending" until its action items have been gone through ("done") or skipped. Nil for other notes.
    var followUp: String?
    /// How many of the note's checklist boxes are ticked, out of all of them; nil for a note without any.
    var checks: Checks?
    /// A conflict copy's note it was made from, with its text (only when the note is read on its own); nil when that note is gone.
    var conflictOf: ConflictOriginal?

    nonisolated struct Checks: Decodable, Hashable, Sendable {
        var done: Int
        var total: Int
        var text: String { NoteChecklist.progress(done: done, total: total) }
    }

    /// The note a conflict copy was made from: pm's version of it.
    nonisolated struct ConflictOriginal: Decodable, Hashable, Sendable {
        var id: Int
        var path: String
        var title: String
        var content: String?
        var version: Int
    }

    /// What to show about the note's sync with the Mac copy, if anything is known.
    var syncMark: NoteSyncMark? {
        if conflictCopy == true {
            return NoteSyncMark(tone: .warn, text: "Conflict copy", detail: "Your Mac and pm both changed this note. pm kept its version and put yours here. Merge what you need into the original, then delete this one.")
        }
        switch macSync {
        case "waiting": return NoteSyncMark(tone: .warn, text: "Waiting for Mac", detail: "This version is not in ~/.pm/notes on your Mac yet: the Mac helper syncs within a few seconds.")
        case "synced": return NoteSyncMark(tone: .ok, text: "On your Mac", detail: "The file in ~/.pm/notes on your Mac has this version.")
        default: return nil
        }
    }

    /// What the note is tied to, in a word or two: "SDC-19 Kickoff", "Site rebuild", "Acme Co", "Standalone".
    var tieText: String {
        if let task { return [task.externalId, task.title].compactMap { $0 }.joined(separator: " ") }
        if let project { return client.map { "\($0.name), \(project.name)" } ?? project.name }
        return client?.name ?? "Standalone"
    }

    /// The tie as a picker value: "none", "c:<slug>", "p:<id>" or "t:<id>".
    var tieValue: String {
        if let task { return "t:\(task.id)" }
        if let project { return "p:\(project.id)" }
        if let slug = client?.slug { return "c:\(slug)" }
        return "none"
    }

    /// "edited 5m ago".
    var editedText: String? {
        guard let updatedAt, let date = NoteTime.parse(updatedAt) else { return nil }
        return "edited \(NoteTime.relative.localizedString(for: date, relativeTo: .now))"
    }

    /// "deleted 5m ago".
    var deletedText: String? {
        guard let deletedAt, let date = NoteTime.parse(deletedAt) else { return nil }
        return "deleted \(NoteTime.relative.localizedString(for: date, relativeTo: .now))"
    }
}

nonisolated enum NoteSyncTone: Sendable { case ok, warn, bad, idle }

/// A note's own sync mark ("Waiting for Mac").
nonisolated struct NoteSyncMark: Hashable, Sendable {
    var tone: NoteSyncTone
    var text: String
    var detail: String
}

/// GET /notes/sync: pm agent's word on keeping `~/.pm/notes` on the Mac in step with the notes in pm.
nonisolated struct NotesSyncStatus: Decodable, Sendable {
    nonisolated struct Last: Decodable, Hashable, Sendable {
        var at: String?
        var host: String?
        var ok: Bool
        var error: String?
        var summary: String?
        var sent: Int?
        var received: Int?
        var conflicts: [String]?
        /// Files pm agent left out of the sync (a name pm will not take, a file it cannot read), each with why. The rest still synced.
        var skipped: [Skipped]?
    }

    nonisolated struct Skipped: Decodable, Hashable, Sendable {
        var path: String
        var reason: String
    }

    var agent: AgentStatus
    var last: Last?
    var notes: Int
    /// Notes whose file on the Mac is behind; nil when no agent has reported.
    var waiting: Int?
    var conflictCopies: Int

    /// One line on how it is going, and whether that is good news.
    func line(now: Date = .now) -> (tone: NoteSyncTone, text: String) {
        let ago = last?.at.flatMap(NoteTime.parse).map { NoteTime.relative.localizedString(for: $0, relativeTo: now) } ?? "a while ago"
        guard agent.online else {
            return last == nil ? (.idle, "The Mac helper isn't running on your Mac, so the notes are not kept there.") : (.warn, "The Mac helper isn't running on your Mac. Last synced \(ago).")
        }
        guard let last else { return (.idle, "The Mac helper is running and has not synced the notes yet.") }
        if !last.ok { return (.bad, "The last sync failed \(ago): \(last.error ?? "unknown error")") }
        if let skipped = last.skipped, let first = skipped.first {
            return (.warn, "\(skipped.count) \(skipped.count == 1 ? "file is" : "files are") not syncing: \(first.path)\(skipped.count > 1 ? " and \(skipped.count - 1) more" : ""). The other notes are in step.")
        }
        if let waiting, waiting > 0 { return (.warn, "\(waiting) \(waiting == 1 ? "note is" : "notes are") waiting for your Mac. Last synced \(ago).") }
        return (.ok, "In step with your Mac, \(ago).")
    }
}

nonisolated enum NoteTime {
    static func parse(_ text: String) -> Date? { ISO8601DateFormatter.moment(text) }

    nonisolated(unsafe) static let relative: RelativeDateTimeFormatter = {
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .abbreviated
        return formatter
    }()
}

/// What POST /notes/pm takes: a title, and the task, project or client it is tied to (none of them: standalone).
nonisolated struct NewNoteBody: Encodable, Sendable {
    var title: String
    /// The text to start with; left out, the server writes the title as its heading.
    var content: String?
    var task: Int?
    var project: Int?
    var client: String?
}

/// PUT /notes/pm/:id that reties a note (and moves its file). All three are sent, nulls included, so "none" unties it.
nonisolated struct NoteTieBody: Encodable, Sendable {
    var task: Int?
    var project: Int?
    var client: String?

    /// From a picker value: "none", "c:<slug>", "p:<id>" or "t:<id>".
    init(value: String) {
        let rest = String(value.dropFirst(2))
        if value.hasPrefix("t:") { task = Int(rest) }
        if value.hasPrefix("p:") { project = Int(rest) }
        if value.hasPrefix("c:") { client = rest }
    }

    private enum Keys: String, CodingKey { case task, project, client }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: Keys.self)
        try container.encode(task, forKey: .task)
        try container.encode(project, forKey: .project)
        try container.encode(client, forKey: .client)
    }
}

/// What PUT /notes/pm/:id takes. An older `baseVersion` is refused with 409.
nonisolated struct NoteSaveBody: Encodable, Sendable {
    var content: String
    var baseVersion: Int
}

/// PUT /notes/pm/:id that renames the note's file; the text goes with it so nothing waits on the autosave.
nonisolated struct NoteRenameBody: Encodable, Sendable {
    var name: String
    var content: String
    var baseVersion: Int
}

nonisolated struct NoteSelectionBody: Encodable, Sendable {
    var selection: String
}

/// POST /tasks/from-text: text from outside a note (what was selected in another app), with the project it may belong to as context.
nonisolated struct TextTasksBody: Encodable, Sendable {
    var text: String
    var project: Int?
}

/// What POST /notes/sync queued for pm agent; GET /launches/:id says how it went.
nonisolated struct QueuedNotesSync: Decodable, Sendable {
    var id: Int
}

/// The AI question POST /notes/pm/:id/tasks queued for pm agent.
nonisolated struct NoteQuestion: Decodable, Sendable {
    var id: Int
}

/// GET /notes/pm/suggestions/:id: queued or running until pm agent answers; then done (with tasks), failed or expired.
nonisolated struct NoteSuggestion: Decodable, Sendable {
    nonisolated struct Suggested: Decodable, Hashable, Sendable {
        var title: String
        var body: String?
        /// Hints a meeting's follow-through asks for (a day the notes name, and who owes it); only there when the notes say so.
        var dueDate: String?
        var waitingOn: String?
    }
    nonisolated struct Place: Decodable, Hashable, Sendable {
        var id: Int
        var name: String
    }

    var status: String
    var tasks: [Suggested]
    var project: Place?
    var message: String?

    var isFinished: Bool { ["done", "failed", "expired"].contains(status) }
}

/// GET /notes/pm/:id/outline: what sits beside a note. A note with a client shows that client's projects that are not finished,
/// each with its open tasks (`tasks` are the ones no project has); a note tied to a project shows just that project. A note
/// with no client has no outline (`client` is nil).
nonisolated struct NoteOutline: Decodable, Sendable {
    nonisolated struct OutlineTask: Decodable, Hashable, Identifiable, Sendable {
        var id: Int
        var title: String
        var externalId: String?
        var source: String?
        var dueDate: String?
    }

    nonisolated struct OutlineProject: Decodable, Hashable, Identifiable, Sendable {
        var id: Int
        var name: String
        var status: String?
        var tasks: [OutlineTask]
    }

    var client: PMNote.Owner?
    /// The project the note is limited to, when it is tied to one.
    var project: PMNote.Owner?
    var projects: [OutlineProject]
    var tasks: [OutlineTask]
}

/// What POST /workflows/meeting takes: a client (slug), optionally one of its projects, and optionally a title, the day (YYYY-MM-DD) and who was there.
nonisolated struct NewMeetingBody: Encodable, Sendable {
    var client: String
    var project: Int?
    var title: String?
    var date: String?
    /// Who was there: a name, an address, or both each.
    var attendees: [MeetingAttendee]?
}

/// POST /notes/pm/:id/resolve-conflict: which of a conflict copy's two versions to keep ("copy": the Mac's, "original": pm's).
nonisolated struct NoteResolveBody: Encodable, Sendable {
    var keep: String
}
