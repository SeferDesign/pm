import AppIntents
import Foundation

/// A task as Shortcuts and Siri know it: chosen by name from what is in pm, or from today's list.
struct TaskEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Task"
    static let defaultQuery = TaskEntityQuery()

    var id: Int
    var title: String
    var detail: String

    init(_ task: PMTask) {
        id = task.id
        title = task.title
        detail = [task.externalId, task.projectName ?? task.clientName].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(title)", subtitle: detail.isEmpty ? nil : "\(detail)")
    }
}

struct TaskEntityQuery: EntityStringQuery {
    func entities(for identifiers: [Int]) async throws -> [TaskEntity] {
        var found: [TaskEntity] = []
        for id in identifiers {
            if let detail: TaskDetail = try? await IntentSession.get("/tasks/\(id)") { found.append(TaskEntity(detail.task)) }
        }
        return found
    }

    /// What is on today's list: the most likely tasks to ask for.
    func suggestedEntities() async throws -> [TaskEntity] {
        try await IntentSession.todaysTasks().map(TaskEntity.init)
    }

    func entities(matching string: String) async throws -> [TaskEntity] {
        let found: SearchResults = try await IntentSession.get("/search", query: ["q": string])
        return found.tasks.map(TaskEntity.init)
    }
}

/// A project as Shortcuts and Siri know it.
struct ProjectEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Project"
    static let defaultQuery = ProjectEntityQuery()

    var id: Int
    var name: String
    var client: String
    /// "client-slug/project-slug", the way a project page is opened.
    var reference: String

    init(_ project: Project) {
        id = project.id
        name = project.name
        client = project.clientName ?? ""
        reference = [project.clientSlug, project.slug].compactMap { $0 }.joined(separator: "/")
    }

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)", subtitle: client.isEmpty ? nil : "\(client)")
    }
}

struct ProjectEntityQuery: EntityStringQuery {
    func entities(for identifiers: [Int]) async throws -> [ProjectEntity] {
        try await IntentSession.projects().filter { identifiers.contains($0.id) }.map(ProjectEntity.init)
    }

    func suggestedEntities() async throws -> [ProjectEntity] {
        try await IntentSession.projects().map(ProjectEntity.init)
    }

    func entities(matching string: String) async throws -> [ProjectEntity] {
        let needle = string.lowercased()
        return try await IntentSession.projects()
            .filter { $0.name.lowercased().contains(needle) || ($0.clientName ?? "").lowercased().contains(needle) }
            .map(ProjectEntity.init)
    }
}

/// How an intent reaches the app's one session (the same sign-in and server the windows use).
enum IntentSession {
    static func get<T: Decodable & Sendable>(_ path: String, query: [String: String] = [:]) async throws -> T {
        try await Shared.session.get(path, query: query)
    }

    /// Overdue, planned or due today, and tomorrow: the Today page's tasks, in its order.
    static func todaysTasks() async throws -> [PMTask] {
        let tasks: [PMTask] = try await get("/tasks", query: ["scheduled": "true", "limit": "500"])
        return TodayScreen.sections(tasks).flatMap(\.tasks)
    }

    /// The projects tasks can be made in.
    static func projects() async throws -> [Project] {
        let all: [Project] = try await get("/projects")
        return all.filter { $0.status != "done" }
    }
}
