import Foundation

/// What a Workflow asks `pm agent` for, as `GET /workflows/drafts/:id` answers: queued or running until it has answered; then done (with the
/// draft), failed or expired. Nothing is sent or saved by a draft.
nonisolated struct WorkflowDraft: Decodable, Sendable {
    nonisolated struct Text: Decodable, Hashable, Sendable {
        var subject: String
        var body: String
    }

    var id: Int
    var status: String
    var draft: Text?
    var message: String?

    var isFinished: Bool { ["done", "failed", "expired"].contains(status) }
}

/// The answer to asking for something that `pm agent` works out: only the launch to read back.
nonisolated struct WorkflowAsked: Decodable, Sendable {
    var id: Int
    var status: String?
}

/// What the Workflows say to the app without being asked (`workflows` in `GET /overview`): lines for the launcher's empty state.
nonisolated struct WorkflowNotices: Decodable, Sendable {
}
