import AppIntents
import Foundation

/// "What's next": overdue, planned and due today and tomorrow, as a sentence for Siri and a value for a shortcut to use.
struct WhatsNextIntent: AppIntent {
    static let title: LocalizedStringResource = "What's next"
    static let description = IntentDescription("The tasks that are overdue, or planned or due today and tomorrow.")

    @MainActor func perform() async throws -> some IntentResult & ReturnsValue<[TaskEntity]> & ProvidesDialog {
        let tasks = try await IntentSession.todaysTasks()
        return .result(value: tasks.map(TaskEntity.init), dialog: IntentDialog(stringLiteral: Self.sentence(for: tasks)))
    }

    /// "3 tasks: Fix DNS, Send quote and Update logo", at most five named.
    static func sentence(for tasks: [PMTask]) -> String {
        guard !tasks.isEmpty else { return "Nothing is overdue, or planned or due today or tomorrow." }
        let names = tasks.prefix(5).map(\.title)
        let list = names.count > 1 ? names.dropLast().joined(separator: ", ") + " and " + names[names.count - 1] : names[0]
        let more = tasks.count > names.count ? ", and \(tasks.count - names.count) more" : ""
        return "\(tasks.count) \(tasks.count == 1 ? "task" : "tasks"): \(list)\(more)."
    }
}

/// Starts the agent on a task, as the launcher does (through `pm agent` on the Mac).
struct StartTaskIntent: AppIntent {
    static let title: LocalizedStringResource = "Start a task"
    static let description = IntentDescription("Starts the AI agent on a task, in the project's folder on your Mac.")

    @Parameter(title: "Task") var task: TaskEntity

    static var parameterSummary: some ParameterSummary { Summary("Start \(\.$task)") }

    @MainActor func perform() async throws -> some IntentResult & ProvidesDialog {
        let detail: TaskDetail = try await IntentSession.get("/tasks/\(task.id)")
        let session = Shared.session
        session.banner = nil
        await session.launch(task: detail.task)
        let said = session.banner?.text ?? "Asked pm agent to start \(task.title)."
        return .result(dialog: IntentDialog(stringLiteral: said))
    }
}

/// Makes a task in a project, at the project's own source (the same as the New Task window).
struct AddTaskIntent: AppIntent {
    static let title: LocalizedStringResource = "Add a task"
    static let description = IntentDescription("Makes a task in a project, at the project's GitHub, ClickUp or Linear.")

    @Parameter(title: "Project") var project: ProjectEntity
    @Parameter(title: "Title") var taskTitle: String
    @Parameter(title: "Due") var due: Date?

    static var parameterSummary: some ParameterSummary { Summary("Add \(\.$taskTitle) to \(\.$project)") }

    @MainActor func perform() async throws -> some IntentResult & ProvidesDialog & ReturnsValue<Int> {
        let title = taskTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { throw $taskTitle.needsValueError("What is the task?") }
        let session = Shared.session
        let made: CreatedTask = try await session.client().send("POST", "/tasks", body: NewTaskBody(
            project: project.id, title: title, body: nil, dueDate: due.map { Day.string($0) }, destination: nil, assignToMe: true))
        session.didChangeData()
        return .result(value: made.id, dialog: IntentDialog(stringLiteral: made.message ?? "Added \(title) to \(project.name)."))
    }
}

/// Opens a task in the app.
struct OpenTaskIntent: AppIntent {
    static let title: LocalizedStringResource = "Open a task"
    static let description = IntentDescription("Opens a task in pm.")
    static let openAppWhenRun = true

    @Parameter(title: "Task") var task: TaskEntity

    static var parameterSummary: some ParameterSummary { Summary("Open \(\.$task)") }

    @MainActor func perform() async throws -> some IntentResult {
        Shared.router.openTask(task.id)
        #if os(macOS)
        MainWindow.show()
        #endif
        return .result()
    }
}

/// Opens a project in the app.
struct OpenProjectIntent: AppIntent {
    static let title: LocalizedStringResource = "Open a project"
    static let description = IntentDescription("Opens a project in pm.")
    static let openAppWhenRun = true

    @Parameter(title: "Project") var project: ProjectEntity

    static var parameterSummary: some ParameterSummary { Summary("Open \(\.$project)") }

    @MainActor func perform() async throws -> some IntentResult {
        Shared.router.open(.project(project.reference))
        #if os(macOS)
        MainWindow.show()
        #endif
        return .result()
    }
}

/// What Siri, Spotlight and the Shortcuts app offer without being set up.
struct PMShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: WhatsNextIntent(), phrases: ["What's next in \(.applicationName)", "What should I work on in \(.applicationName)"],
                    shortTitle: "What's next", systemImageName: "checklist")
        AppShortcut(intent: AddTaskIntent(), phrases: ["Add a task in \(.applicationName)", "New \(.applicationName) task"],
                    shortTitle: "Add a task", systemImageName: "plus.circle")
        AppShortcut(intent: StartTaskIntent(), phrases: ["Start a task in \(.applicationName)"],
                    shortTitle: "Start a task", systemImageName: "play.circle")
        AppShortcut(intent: OpenTaskIntent(), phrases: ["Open a task in \(.applicationName)"],
                    shortTitle: "Open a task", systemImageName: "arrow.up.forward.app")
    }
}
