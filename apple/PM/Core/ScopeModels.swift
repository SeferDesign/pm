import Foundation

// Scope a Project: AI proposes a project from a brief, an email or a call transcript (POST /workflows/scope, read with GET
// /workflows/scope/:id); nothing is made until POST /workflows/scope/project and then POST /tasks, once you confirm.

/// What POST /workflows/scope takes: the text, or a pm note, with the client and (to add to one) the project.
nonisolated struct ScopeAskBody: Encodable, Sendable {
    var text: String?
    var noteId: Int?
    var client: String?
    var project: Int?
}

/// The question POST /workflows/scope queued for pm agent.
nonisolated struct ScopeQuestion: Decodable, Sendable {
    var id: Int
}

/// GET /workflows/scope/:id: queued or running until pm agent answers; then done (with the proposal), failed or expired.
nonisolated struct ScopeAnswer: Decodable, Sendable {
    nonisolated struct Proposal: Decodable, Sendable {
        nonisolated struct Project: Decodable, Sendable {
            var name: String
            var description: String
            var targetDate: String?
        }
        nonisolated struct Milestone: Decodable, Hashable, Sendable {
            var name: String
            var date: String
        }
        nonisolated struct TaskItem: Decodable, Hashable, Sendable {
            var title: String
            var body: String
            /// A size's minutes (XS 15 to XL 240); nil when AI gave none.
            var estimateMinutes: Int?
            var dueDate: String?
            /// The name of one of the proposal's milestones.
            var milestone: String?
        }
        var project: Project
        var milestones: [Milestone]
        var tasks: [TaskItem]
    }

    var id: Int
    var status: String
    var proposal: Proposal?
    var message: String?

    var isFinished: Bool { ["done", "failed", "expired"].contains(status) }
}

/// What POST /workflows/scope/project takes, once you confirm: an existing project to add to (`project`), or a new one (`new`) for `client`,
/// with where its tasks live, and the milestones to add.
nonisolated struct ScopeProjectBody: Encodable, Sendable {
    nonisolated struct Milestone: Encodable, Hashable, Sendable {
        var name: String
        var date: String
    }
    /// `kind` "linear" (with `team` and `account`), "github" (with `repo`) or "same_as" (with `project`: another project of the client's).
    nonisolated struct Place: Encodable, Sendable {
        var kind: String
        var team: String?
        var account: Int?
        var repo: NewGithubRepo?
        var project: Int?
    }
    nonisolated struct New: Encodable, Sendable {
        var name: String
        var description: String?
        var targetDate: String?
        var place: Place
    }
    var client: String?
    var project: Int?
    var new: New?
    var milestones: [Milestone]
}

/// What POST /workflows/scope/project answers: the project (made, or found), where its tasks can go, and the milestones added.
nonisolated struct ScopedProject: Decodable, Sendable {
    var project: Project
    var destinations: [TaskDestination]
    var problems: [String]?
    var reused: Bool
    var message: String?
}
