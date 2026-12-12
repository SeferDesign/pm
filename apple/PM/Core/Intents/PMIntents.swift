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

/// Starts the AI agent on the next task: what `pm next --start` does.
struct StartNextTaskIntent: AppIntent {
    static let title: LocalizedStringResource = "Start the next task"
    static let description = IntentDescription("Starts the AI agent on the next task: the earliest that is overdue, or planned or due today or tomorrow and has no agent on it.")

    @MainActor func perform() async throws -> some IntentResult & ProvidesDialog {
        .result(dialog: IntentDialog(stringLiteral: await Shared.session.startNextTask()))
    }
}

/// When a task is planned for. pm keeps the plan itself; nothing changes at the task's source.
enum PlanWhen: String, AppEnum {
    case today, tomorrow, nextMonday

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Day"
    static let caseDisplayRepresentations: [PlanWhen: DisplayRepresentation] = [
        .today: "Today", .tomorrow: "Tomorrow", .nextMonday: "Next Monday"
    ]

    var day: String {
        switch self {
        case .today: Day.today()
        case .tomorrow: Day.adding(1, to: Day.today())
        case .nextMonday: Day.adding(7, to: Day.monday(of: Day.today()))
        }
    }

    var words: String { self == .nextMonday ? "next Monday" : rawValue }
}

/// Plans a task for a day (today unless said): what `pm plan <id> today` does.
struct PlanTaskIntent: AppIntent {
    static let title: LocalizedStringResource = "Plan a task for today"
    static let description = IntentDescription("Plans a task for a day, today unless you say another. pm keeps the plan; nothing changes at the task's source.")

    @Parameter(title: "Task") var task: TaskEntity
    @Parameter(title: "Day", default: .today) var when: PlanWhen

    static var parameterSummary: some ParameterSummary { Summary("Plan \(\.$task) for \(\.$when)") }

    @MainActor func perform() async throws -> some IntentResult & ProvidesDialog {
        let detail: TaskDetail = try await IntentSession.get("/tasks/\(task.id)")
        let session = Shared.session
        guard await session.update(detail.task, plannedFor: .some(when.day)) != nil else {
            throw IntentError.message(session.banner?.text ?? "Could not plan \(task.title).")
        }
        return .result(dialog: IntentDialog(stringLiteral: "Planned \(task.title) for \(when.words)."))
    }
}

/// How many pull requests are open and how many need something done: what `pm prs` says.
struct PullRequestsWaitingIntent: AppIntent {
    static let title: LocalizedStringResource = "Pull requests waiting"
    static let description = IntentDescription("How many pull requests are open, and how many need something done: failing checks, changes requested, open comments or a merge conflict.")

    @MainActor func perform() async throws -> some IntentResult & ReturnsValue<Int> & ProvidesDialog {
        let found: [PMTask] = try await IntentSession.get("/tasks", query: ["kind": "pr", "limit": "200"])
        let open = PullRequestList.open(found)
        return .result(value: open.count, dialog: IntentDialog(stringLiteral: Self.sentence(open)))
    }

    static func sentence(_ open: [PMTask]) -> String {
        guard !open.isEmpty else { return "No pull requests are open." }
        let attention = open.filter(PullRequestList.needsAttention).count
        let waiting = "\(open.count) \(open.count == 1 ? "pull request is" : "pull requests are") open"
        return attention == 0 ? "\(waiting); none need anything." : "\(waiting); \(attention) \(attention == 1 ? "needs" : "need") attention."
    }
}

/// An intent that could not do what it was asked, with what to say.
enum IntentError: Error, CustomLocalizedStringResourceConvertible {
    case message(String)

    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .message(let text): "\(text)"
        }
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
        let made = try await Shared.session.addTask(projectId: project.id, title: title, due: due)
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
        AppShortcut(intent: AddTaskIntent(), phrases: ["Add a task in \(.applicationName)", "New \(.applicationName) task", "Add a task to \(\.$project) in \(.applicationName)"],
                    shortTitle: "Add a task", systemImageName: "plus.circle")
        AppShortcut(intent: StartNextTaskIntent(), phrases: ["Start the next task in \(.applicationName)", "Start my next \(.applicationName) task"],
                    shortTitle: "Start the next task", systemImageName: "forward.circle")
        AppShortcut(intent: PlanTaskIntent(), phrases: ["Plan a task for today in \(.applicationName)"],
                    shortTitle: "Plan a task", systemImageName: "calendar.badge.plus")
        AppShortcut(intent: PullRequestsWaitingIntent(), phrases: ["Pull requests waiting in \(.applicationName)"],
                    shortTitle: "Pull requests waiting", systemImageName: "arrow.triangle.pull")
        AppShortcut(intent: StartTaskIntent(), phrases: ["Start a task in \(.applicationName)"],
                    shortTitle: "Start a task", systemImageName: "play.circle")
        AppShortcut(intent: OpenTaskIntent(), phrases: ["Open a task in \(.applicationName)"],
                    shortTitle: "Open a task", systemImageName: "arrow.up.forward.app")
    }
}
