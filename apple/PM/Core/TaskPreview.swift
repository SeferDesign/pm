import Foundation

/// What a task's row shows (Settings → Appearance → Tasks → Preview). Saved with the person at the server (`task_preview` in
/// `/preferences`), so the web app and every device of theirs agree. Everything is on until it is turned off.
nonisolated struct TaskPreview: Equatable, Sendable {
    enum Item: String, CaseIterable, Identifiable, Sendable {
        // Raw values are what the decoder makes of the server's keys (`pull_request` arrives as `pullRequest`).
        case agent, pullRequest, client, project, source, sourceLogo, assigned, dates
        var id: String { rawValue }

        /// The key the server uses.
        var key: String {
            switch self {
            case .pullRequest: "pull_request"
            case .sourceLogo: "source_logo"
            default: rawValue
            }
        }

        var title: String {
            switch self {
            case .agent: "Agent status"
            case .pullRequest: "Pull request"
            case .client: "Client"
            case .project: "Project"
            case .source: "Source"
            case .sourceLogo: "Source logos"
            case .assigned: "Assigned to you"
            case .dates: "Dates"
            }
        }

        var detail: String {
            switch self {
            case .agent: "An icon when an AI agent is working on the task, or is waiting for you."
            case .pullRequest: "An icon when the task has a pull request, red when its checks or review need attention."
            case .client: "The client the task is for."
            case .project: "The project the task belongs to."
            case .source: "Where the task comes from: pm, GitHub, ClickUp, Linear or Jira."
            case .sourceLogo: "Show each source's own logo. Off, a plain icon."
            case .assigned: "Who put the task on your list, in Needs Me."
            case .dates: "The day it is planned for, when it is due, and how long it has sat idle."
            }
        }

        init?(serverKey: String) {
            guard let found = Self.allCases.first(where: { $0.rawValue == serverKey || $0.key == serverKey }) else { return nil }
            self = found
        }
    }

    /// Off unless turned on: a row is its status and title, and what tells it apart.
    static let offByDefault: Set<Item> = [.client, .source]

    /// What is turned off.
    var hidden: Set<Item> = TaskPreview.offByDefault

    func shows(_ item: Item) -> Bool { !hidden.contains(item) }

    /// From the server's `task_preview` (item → shown); anything missing or unknown keeps its default.
    init(_ saved: [String: Bool]? = nil) {
        for (key, shown) in saved ?? [:] {
            guard let item = Item(serverKey: key) else { continue }
            if shown { hidden.remove(item) } else { hidden.insert(item) }
        }
    }

    /// The same with one item turned on or off.
    func setting(_ item: Item, shown: Bool) -> TaskPreview {
        var next = self
        if shown { next.hidden.remove(item) } else { next.hidden.insert(item) }
        return next
    }
}

/// `GET` and `PATCH /preferences`, as far as the task preview and the saved Tasks views go.
nonisolated struct TaskPreviewPreferences: Decodable, Sendable {
    var taskPreview: [String: Bool]?
    /// The Tasks page's saved views (a server that does not know them leaves this out).
    var savedViews: [SavedTaskView]?
    /// Whether Needs Me includes your Gmail inbox: any account's email on (a server that does not know email leaves this out).
    var includeEmail: Bool?
    /// What each connected Google account is used for, by you (a server that does not know it leaves this out).
    var googleAccounts: [GoogleAccountUse]?
    /// The projects pinned to the sidebar, by id, in the order pinned.
    var pinnedProjects: [Int]?
    var preview: TaskPreview { TaskPreview(taskPreview) }
}
