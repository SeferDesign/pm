import SDCChat

/// What in pm can be attached, beside files and pastes.
extension ChatAttachment.Kind {
    nonisolated static let task = Self(rawValue: "task")
    nonisolated static let project = Self(rawValue: "project")
    nonisolated static let client = Self(rawValue: "client")
    nonisolated static let note = Self(rawValue: "note")
}

extension ChatAttachment {
    /// The attachment's icon, with pm's own kinds.
    nonisolated var symbol: String {
        switch kind {
        case .task: "circle-check"
        case .project: "folder-kanban"
        case .client: "users"
        case .note: "notebook-pen"
        default: icon
        }
    }
}
