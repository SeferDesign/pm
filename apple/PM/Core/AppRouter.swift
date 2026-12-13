import Foundation
import Observation

/// The app's own address scheme: for links into it, and the sign-in page's way back (`seferpm://oauth/callback`).
nonisolated enum AppLink {
    static let scheme = "seferpm"
}

enum Route: String, CaseIterable, Hashable, Identifiable {
    case today, inProgress, plan, upcoming, review, wrapup, agentRuns, usage, tasks, notes, projects, clients, onboarding, meeting, sources, linear, accounts

    var id: String { rawValue }

    var title: String {
        switch self {
        case .today: "Today"
        case .inProgress: "In Progress"
        case .plan: "Plan"
        case .upcoming: "Upcoming"
        case .review: "Review"
        case .wrapup: "Wrap up"
        case .agentRuns: "Agents"
        case .usage: "Usage"
        case .tasks: "Tasks"
        case .notes: "Notes"
        case .projects: "Projects"
        case .clients: "Clients"
        case .onboarding: "Onboarding"
        case .meeting: "Meeting"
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
        case .review: "clipboard-check"
        case .wrapup: "sunset"
        case .agentRuns: "bot"
        case .usage: "gauge"
        case .tasks: "list-todo"
        case .notes: "notebook-pen"
        case .projects: "folder-kanban"
        case .clients: "users"
        case .onboarding: "rocket"
        case .meeting: "handshake"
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
        /// A task opened as a page, pushed onto the page it was opened from (Settings → Open a task → As a page).
        case task(Int)
        /// A page of the iPhone's More tab, pushed so that the stack's own Back button returns to the list.
        case route(Route)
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
            if taskOpening != .page { path.removeAll { if case .task = $0 { true } else { false } } }
        }
    }

    /// Whether the window is too narrow for a pane or a page (an iPad in a compact layout shows the iPhone's), so tasks are sheets.
    var compact = false

    /// Whether a task opens as a page pushed onto the navigation stack, rather than beside the list (or in a sheet on the iPhone).
    var opensTasksAsPages: Bool { !compact && Platform.hasTaskPane && taskOpening == .page }

    var route: Route = .today {
        didSet {
            guard route != oldValue else { return }
            // A task page belongs to the page it was opened from, so it goes with the path; a task in the sidebar stays open as you move around.
            path = []
        }
    }
    var path: [Destination] = []
    var selectedTaskID: Int?
    /// A plan to show when the Plan page opens (from the launcher).
    var planRequest: PlanRequest?
    /// A state for the Tasks page to open on ("waiting", from the launcher); the page takes it and clears it.
    var tasksState: String?
    /// Bumped by ⌘T (Go → Jump to Today): the Plan page and Upcoming's calendar go back to today, whatever day or month they show.
    var todayRequests = 0
    /// The New task form, asked for from the launcher on iPhone and iPad (the Mac opens its own window).
    var showNewTask = false
    /// The Launcher, opened from the search item in the toolbar on iPhone and the search field in the iPad's sidebar.
    var showLauncher = false
    /// Settings as a sheet, from the toolbar (iPad) or the More tab (iPhone); the Mac has a Settings window.
    var showSettings = false
    /// What the New task sheet starts its description with (text shared to pm); empty for a plain New task.
    var newTaskText = ""
    /// The client and project (as client/project) the New task sheet starts on, when it is asked for from a client's or a project's page.
    var newTaskClient: String?
    var newTaskProjectRef: String?
    /// The project by id, when the form is asked for from a note (which knows its project by id, not address).
    var newTaskProjectId: Int?

    struct PlanRequest: Equatable {
        var kind: String
        var date: String
    }

    func select(_ task: PMTask) { openTask(task.id) }

    /// Opens a task where Settings says: pushed as a page (with the standard Back button), or beside the list (a sheet on the iPhone).
    func openTask(_ id: Int) {
        if opensTasksAsPages {
            if path.last != .task(id) { path.append(.task(id)) }
        } else {
            selectedTaskID = id
        }
    }

    func show(_ route: Route) {
        self.route = route
    }

    func open(_ destination: Destination) {
        switch destination {
        case .project: route = .projects
        case .client: route = .clients
        case .note: route = .notes
        case .task(let id): openTask(id); return
        case .route(let route): show(route); return
        }
        path = [destination]
    }

    /// Opens the New task form: a window of its own on the Mac, a sheet on iPhone and iPad. `text` starts the description, and from a
    /// project's or a client's page the form starts on it.
    /// A note's sidebar names its client and project itself (`client`, `projectId`), and the new task is made without leaving the note.
    func startNewTask(text: String = "", client explicitClient: String? = nil, projectId: Int? = nil) {
        let (client, project): (String?, String?)
        switch (route, path.last) {
        case _ where explicitClient != nil: (client, project) = (explicitClient, nil)
        case (.projects, .project(let ref)?): (client, project) = (ref.split(separator: "/").first.map(String.init), ref)
        case (.clients, .client(let slug)?): (client, project) = (slug, nil)
        default: (client, project) = (nil, nil)
        }
        #if os(macOS)
        NewTaskPanel.shared.show(details: text, clientSlug: client, projectId: projectId, projectRef: project)
        #else
        newTaskText = text
        newTaskClient = client
        newTaskProjectRef = project
        newTaskProjectId = projectId
        showNewTask = true
        #endif
    }

    func jumpToToday() { todayRequests += 1 }

    func openPlan(kind: String, date: String) {
        planRequest = PlanRequest(kind: kind, date: date)
        route = .plan
    }

    /// seferpm://new-task?text=… (the Share extension's; with &project=12 it makes the task there at once), seferpm://tasks, seferpm://plan/week, seferpm://task/12, seferpm://project/acme/site, seferpm://client/acme, seferpm://note/4.
    func handle(_ url: URL) {
        guard url.scheme == AppLink.scheme else { return }
        if let text = NewTaskLink.text(in: url) {
            if let project = NewTaskLink.project(in: url), !NewTaskLink.split(text).title.isEmpty {
                Task { await Shared.session.addShared(text: text, projectId: project) }
            } else {
                startNewTask(text: text)
            }
            return
        }
        let parts = ([url.host()].compactMap { $0 } + url.pathComponents.filter { $0 != "/" })
        switch (parts.first, parts.dropFirst().first) {
        case ("task", let id?): if let id = Int(id) { openTask(id) }
        case ("plan", let kind?): openPlan(kind: kind == "week" ? "week" : "day", date: Day.today())
        case ("project", _?): open(.project(parts.dropFirst().joined(separator: "/")))
        case ("client", let slug?): open(.client(slug))
        case ("note", let id?): if let id = Int(id) { open(.note(id)) }
        case (let name?, _): if let route = Route.allCases.first(where: { $0.rawValue.lowercased() == name.lowercased() || $0.title.lowercased() == name.lowercased() }) { show(route) }
        default: break
        }
    }
}
