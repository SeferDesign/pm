import Foundation
import Observation

/// The app's own address scheme: for links into it, and the sign-in page's way back (`seferpm://oauth/callback`).
nonisolated enum AppLink {
    static let scheme = "seferpm"
}

enum Route: String, CaseIterable, Hashable, Identifiable {
    case today, inProgress, plan, upcoming, tasks, notes, projects, clients, changes, onboarding, sources, linear, accounts

    var id: String { rawValue }

    var title: String {
        switch self {
        case .today: "Today"
        case .inProgress: "In Progress"
        case .plan: "Plan"
        case .upcoming: "Upcoming"
        case .tasks: "Tasks"
        case .notes: "Notes"
        case .projects: "Projects"
        case .clients: "Clients"
        case .changes: "Changes"
        case .onboarding: "Onboarding"
        case .sources: "Sources"
        case .linear: "Linear"
        case .accounts: "Accounts"
        }
    }

    var icon: String {
        switch self {
        case .today: "calendar-check"
        case .inProgress: "house"
        case .plan: "calendar-clock"
        case .upcoming: "calendar-days"
        case .tasks: "list-todo"
        case .notes: "notebook-pen"
        case .projects: "folder-kanban"
        case .clients: "users"
        case .changes: "bell"
        case .onboarding: "rocket"
        case .sources: "refresh-cw"
        case .linear: "link-2"
        case .accounts: "key-round"
        }
    }

    /// The icon's name in the asset catalog, for the places that take an image name (the iPhone's tabs).
    var imageName: String { Lucide.asset(icon) }
}

/// Where the main window is, and which task is open beside the list. The launcher and `seferpm://` links set it too.
@Observable
final class AppRouter {
    enum Destination: Hashable {
        case project(String)
        case client(String)
        /// A note written in pm, by id.
        case note(Int)
    }

    /// Where an open task shows: in a pane beside the page, or as a page of its own (a Settings choice on the Mac and iPad).
    enum TaskOpening: String, CaseIterable, Identifiable {
        case sidebar, page

        var id: String { rawValue }
        var title: String { self == .sidebar ? "In a sidebar" : "As a page" }
        var icon: String { self == .sidebar ? "panel-right" : "file-text" }

        static let defaultsKey = "taskOpening"
        static var stored: TaskOpening { UserDefaults.standard.string(forKey: defaultsKey).flatMap(TaskOpening.init) ?? .sidebar }
    }

    var taskOpening = TaskOpening.stored {
        didSet {
            UserDefaults.standard.set(taskOpening.rawValue, forKey: TaskOpening.defaultsKey)
            if taskOpening == .page, oldValue != .page { selectedTaskID = nil }
        }
    }

    var route: Route = .today {
        didSet {
            guard route != oldValue else { return }
            path = []
            // A task page belongs to the page it was opened from; a task in the sidebar stays open as you move around.
            if taskOpening == .page { selectedTaskID = nil }
        }
    }
    var path: [Destination] = []
    var selectedTaskID: Int?
    /// A plan to show when the Plan page opens (from the launcher).
    var planRequest: PlanRequest?
    /// The New task form, asked for from the launcher on iPhone and iPad (the Mac opens its own window).
    var showNewTask = false
    /// The Launcher, opened from the search item in the toolbar on iPhone.
    var showLauncher = false
    /// What the New task sheet starts its description with (text shared to pm); empty for a plain New task.
    var newTaskText = ""
    /// The client and project (as client/project) the New task sheet starts on, when it is asked for from a client's or a project's page.
    var newTaskClient: String?
    var newTaskProjectRef: String?

    struct PlanRequest: Equatable {
        var kind: String
        var date: String
    }

    func select(_ task: PMTask) { selectedTaskID = task.id }

    func show(_ route: Route) {
        self.route = route
    }

    func open(_ destination: Destination) {
        switch destination {
        case .project: route = .projects
        case .client: route = .clients
        case .note: route = .notes
        }
        path = [destination]
    }

    /// Opens the New task form: a window of its own on the Mac, a sheet on iPhone and iPad. `text` starts the description.
    func startNewTask(text: String = "") {
        #if os(macOS)
        NewTaskPanel.shared.show(details: text)
        #else
        newTaskText = text
        // From a project's or a client's page, the form starts on it.
        switch (route, path.last) {
        case (.projects, .project(let ref)?): newTaskClient = ref.split(separator: "/").first.map(String.init); newTaskProjectRef = ref
        case (.clients, .client(let slug)?): newTaskClient = slug; newTaskProjectRef = nil
        default: newTaskClient = nil; newTaskProjectRef = nil
        }
        showNewTask = true
        #endif
    }

    func openPlan(kind: String, date: String) {
        planRequest = PlanRequest(kind: kind, date: date)
        route = .plan
    }

    /// seferpm://new-task?text=… (the Share extension's), seferpm://tasks, seferpm://plan/week, seferpm://task/12, seferpm://project/acme/site, seferpm://client/acme, seferpm://note/4.
    func handle(_ url: URL) {
        guard url.scheme == AppLink.scheme else { return }
        if let text = NewTaskLink.text(in: url) {
            startNewTask(text: text)
            return
        }
        let parts = ([url.host()].compactMap { $0 } + url.pathComponents.filter { $0 != "/" })
        switch (parts.first, parts.dropFirst().first) {
        case ("task", let id?): selectedTaskID = Int(id)
        case ("plan", let kind?): openPlan(kind: kind == "week" ? "week" : "day", date: Day.today())
        case ("project", _?): open(.project(parts.dropFirst().joined(separator: "/")))
        case ("client", let slug?): open(.client(slug))
        case ("note", let id?): if let id = Int(id) { open(.note(id)) }
        case (let name?, _): if let route = Route.allCases.first(where: { $0.rawValue.lowercased() == name.lowercased() || $0.title.lowercased() == name.lowercased() }) { show(route) }
        default: break
        }
    }
}
