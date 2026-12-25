import Foundation
import SeferBrand
import Observation

/// The app's own address scheme: for links into it, and the sign-in page's way back (`seferpm://oauth/callback`).
nonisolated enum AppLink {
    static let scheme = "seferpm"
}

enum Route: String, CaseIterable, Hashable, Identifiable {
    case today, attention, inProgress, week, clientPause, plan, upcoming, agentRuns, usage, tasks, notes, projects, clients, onboarding, meeting, prWrapUp, scope, waitingSweep, sources, accounts

    var id: String { rawValue }

    /// The sidebar's sections, in the order shown. The Go menu's ⌘1–⌘8 follow the same order. Needs Me always follows Today (greyed
    /// while nothing needs you), so the numbers never shift.
    static let work: [Route] = [.today, .attention, .plan, .upcoming]
    static let library: [Route] = [.tasks, .projects, .clients, .notes]
    static let sidebarOrder: [Route] = work + library
    /// Pages the sidebar does not list: In Progress is a choice of the Tasks filters, and Week (the old Start of Week and Weekly Review,
    /// SDC-281) is reached from Plan. The Go menu and the launcher still open them.
    static let unlisted: [Route] = [.inProgress, .week]
    /// The pages under Settings (the toolbar's Settings on the Mac and iPad, More on the iPhone).
    static let settingsPages: [Route] = [.sources, .accounts, .agentRuns, .usage]
    static let pages: [Route] = sidebarOrder + unlisted + settingsPages

    var title: String {
        switch self {
        case .today: "Today"
        case .attention: "Needs Me"
        case .inProgress: "In Progress"
        case .week: "Week"
        case .plan: "Plan"
        case .upcoming: "Upcoming"
        case .agentRuns: "Agent Runs"
        case .usage: "Usage"
        case .tasks: "Tasks"
        case .notes: "Notes"
        case .projects: "Projects"
        case .clients: "Clients"
        case .onboarding: "Onboard Client"
        case .clientPause: "Hand Off or Pause a Client"
        case .meeting: "New Meeting"
        case .prWrapUp: "Wrap Up"
        case .scope: "Scope a Project"
        case .waitingSweep: "Sweep Follow-ups"
        case .sources: "Sources"
        case .accounts: "Accounts"
        }
    }

    var icon: String {
        switch self {
        case .today: "calendar-check"
        case .attention: "bell"
        case .inProgress: "circle-dot"
        case .week: "calendar-range"
        case .plan: "calendar-clock"
        case .upcoming: "calendar-days"
        case .agentRuns: "bot"
        case .usage: "gauge"
        case .tasks: "list-todo"
        case .notes: "notebook-pen"
        case .projects: "folder-kanban"
        case .clients: "users"
        case .onboarding: "rocket"
        case .clientPause: "circle-pause"
        case .meeting: "handshake"
        case .prWrapUp: "package-check"
        case .scope: "ruler"
        case .waitingSweep: "hourglass"
        case .sources: "plug"
        case .accounts: "key-round"
        }
    }

    /// The sidebar item that stays selected on a page the sidebar does not list: Onboard Client belongs to Clients, New Meeting to Notes,
    /// and Wrap Up and Sweep Follow-ups to Needs Me.
    var sidebarItem: Route {
        switch self {
        case .onboarding, .clientPause: .clients
        case .meeting: .notes
        case .week: .plan
        case .inProgress: .tasks
        case .prWrapUp: .attention
        case .scope: .projects
        case .waitingSweep: .attention
        default: self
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
        /// A meeting note's follow-through (its action items, a recap), pushed on Notes.
        case followUp(Int)
        /// A task opened as a page, pushed onto the page it was opened from (Settings → Open a task → As a page).
        case task(Int)
        /// A page of the iPhone's More tab, pushed so that the stack's own Back button returns to the list.
        case route(Route)
        /// One connected account, by id; a new one's form, by service; and one source ("agent" is pm agent).
        case account(Int)
        case addAccount(String)
        case source(String)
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

    /// The picture shown over the Mac's main window, with the ones it steps through (the iPhone and iPad present their own full-screen cover).
    var lightbox: LightboxRequest?

    /// Whether the window is too narrow for a pane or a page (an iPad in a compact layout shows the iPhone's), so tasks are sheets.
    var compact = false

    /// Whether the sidebar is hidden on an iPhone with room for one (an iPhone Duo opened out). There the pages are the iPhone's own
    /// (a tab bar and More) until the sidebar is shown again; the iPad and the Mac keep their split view either way.
    var sidebarHidden = false

    /// Whether the pages are laid out with the iPhone's tab bar: a narrow window, or an open Duo whose sidebar is hidden. Tasks are
    /// sheets then, and the search item is in each page's toolbar.
    var usesTabs: Bool { compact || (sidebarHidden && !Platform.hasTaskPane) }

    /// Whether a task opens as a page pushed onto the navigation stack, rather than beside the list (or in a sheet on the iPhone).
    var opensTasksAsPages: Bool { !compact && Platform.hasTaskPane && taskOpening == .page }

    var route: Route = .today {
        didSet {
            guard route != oldValue else { return }
            // A pull request belongs to the page it was opened from, as a task page does.
            selectedPullRequest = nil
            // A task page belongs to the page it was opened from, so it goes with the path; a task in the sidebar stays open as you move around.
            path = []
        }
    }
    var path: [Destination] = [] {
        didSet { if path != oldValue { selectedPullRequest = nil } }
    }
    /// The client the Hand Off or Pause a Client page starts on (a client's page, the launcher). Whatever opens the page sets it, or clears it; the page only reads it, so it survives the page being drawn again.
    var clientPauseSlug: String?
    var selectedTaskID: Int? {
        didSet { if selectedTaskID != nil { selectedEvent = nil; selectedPullRequest = nil } }
    }
    /// The pull request open in the pane beside the page (a sheet on the iPhone), in the place a task's is: it takes over the pane while it is
    /// open, and closing it brings the task back. Opening another task or event closes it, and so does going to another page.
    var selectedPullRequest: PullRequestRef?
    /// The calendar event open in the pane beside the page (a sheet on the iPhone), in the place a task's is: opening one closes the other.
    var selectedEvent: EventEntry? {
        didSet { if selectedEvent != nil { selectedTaskID = nil; selectedPullRequest = nil } }
    }
    /// A plan to show when the Plan page opens (from the launcher).
    var planRequest: PlanRequest?
    /// What Scope a Project starts on (a project's or a note's "Scope work", Onboard Client's last step); the page takes it and clears it.
    var scopeRequest: ScopeRequest?
    /// The task the Wrap Up page opens on (the launcher's and Needs Me's "Wrap up"); nil is the list of merged work. The page takes it and clears it.
    var wrapUpTaskID: Int?
    /// A state for the Tasks page to open on ("waiting", from the launcher); the page takes it and clears it.
    var tasksState: String?
    /// The saved view whose page Tasks is showing, by id; nil is Tasks itself.
    var taskViewID: String?
    /// Bumped each time a view is opened, so the iPhone brings up its page even when it was the last one open.
    var taskViewRequests = 0
    /// Bumped by ⌘T (Go → Jump to Today): the Plan page and Upcoming's calendar go back to today, whatever day or month they show.
    var todayRequests = 0
    /// The week the Week page opens on (any day of it); the page takes it and clears it.
    var weekRequest: String?
    /// The New task form, asked for from the launcher on iPhone and iPad (the Mac opens its own window).
    var showNewTask = false
    /// The Launcher, opened from the search item in the toolbar on iPhone and the search field in the iPad's sidebar.
    var showLauncher = false
    /// Settings as a sheet, from the toolbar (iPad) or the More tab (iPhone); the Mac has a Settings window.
    var showSettings = false
    /// What the New task sheet starts its description with (text shared to pm); empty for a plain New task.
    var newTaskText = ""
    /// What it starts its title with, when text was shared.
    var newTaskTitle = ""
    /// The client and project (as client/project) the New task sheet starts on, when it is asked for from a client's or a project's page.
    var newTaskClient: String?
    var newTaskProjectRef: String?
    /// The project by id, when the form is asked for from a note (which knows its project by id, not address).
    var newTaskProjectId: Int?

    struct ScopeRequest: Equatable {
        var client: String?
        var project: Int?
        var note: Int?
    }

    /// Opens Scope a Project, on a project, a note or a client when given one.
    func openScope(client: String? = nil, project: Int? = nil, note: Int? = nil) {
        scopeRequest = ScopeRequest(client: client, project: project, note: note)
        // Onboard Client hands over to it rather than sitting underneath.
        if path.last == .route(.onboarding) { path.removeLast() }
        if route == .projects || route == .clients || route == .notes { push(.scope) } else { show(.scope) }
    }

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

    /// Goes to a page. Choosing the page you are already on (Today, while a project, client, note or task page is pushed on it) goes back
    /// to its top level, as tapping an item of any navigation does.
    func show(_ route: Route) {
        // Choosing Tasks leaves a view's page.
        if route == .tasks { taskViewID = nil }
        if route == self.route { path = [] } else { self.route = route }
    }

    /// Opens a saved view's page, under Tasks.
    func showView(_ id: String) {
        show(.tasks)
        taskViewID = id
        taskViewRequests += 1
    }

    /// Pushes a page the sidebar does not list (Onboard Client, New Meeting, Linear) onto the page it was opened from, so Back returns to it.
    func push(_ route: Route) {
        path.append(.route(route))
    }

    /// What the New Meeting page starts with when opened from a calendar event (it takes it when it appears).
    var meetingPrefill: MeetingPrefill?

    /// Opens New Meeting for a calendar event: its client, title, day and guests filled in. The event's pane or sheet closes.
    func startMeeting(from prefill: MeetingPrefill) {
        selectedEvent = nil
        meetingPrefill = prefill
        push(.meeting)
    }

    func open(_ destination: Destination) {
        switch destination {
        case .project: route = .projects
        case .client: route = .clients
        case .note, .followUp: route = .notes
        case .account, .addAccount: route = .accounts
        case .source: route = .sources
        case .task(let id): openTask(id); return
        case .route(let route): show(route); return
        }
        path = [destination]
    }

    /// Opens the New task form: a window of its own on the Mac, a sheet on iPhone and iPad. `text` starts the description, and from a
    /// project's or a client's page the form starts on it.
    /// A note's sidebar names its client and project itself (`client`, `projectId`), and the new task is made without leaving the note.
    /// `title` starts the title.
    func startNewTask(text: String = "", title: String = "", client explicitClient: String? = nil, projectId: Int? = nil) {
        let (client, project): (String?, String?)
        switch (route, path.last) {
        case _ where explicitClient != nil: (client, project) = (explicitClient, nil)
        case (.projects, .project(let ref)?): (client, project) = (ref.split(separator: "/").first.map(String.init), ref)
        case (.clients, .client(let slug)?): (client, project) = (slug, nil)
        default: (client, project) = (nil, nil)
        }
        #if os(macOS)
        NewTaskPanel.shared.show(details: text, title: title, clientSlug: client, projectId: projectId, projectRef: project)
        #else
        newTaskText = text
        newTaskTitle = title
        newTaskClient = client
        newTaskProjectRef = project
        newTaskProjectId = projectId
        showNewTask = true
        #endif
    }

    func jumpToToday() { todayRequests += 1 }

    /// Opens the Wrap Up workflow on one task whose pull request merged.
    func wrapUp(_ taskID: Int) {
        wrapUpTaskID = taskID
        show(.prWrapUp)
    }

    func openWeek(_ date: String) {
        weekRequest = date
        show(.week)
    }

    func openPlan(kind: String, date: String) {
        planRequest = PlanRequest(kind: kind, date: date)
        route = .plan
    }

    /// Opens a project known by its id: its client's slug and its own are read first.
    func openProject(id: Int) {
        Task {
            if let project = try? await Shared.session.get("/projects/\(id)", query: ["brief": "true"]) as Project, let client = project.clientSlug {
                open(.project("\(client)/\(project.slug)"))
            } else {
                Shared.session.show(.failure, "That project could not be opened")
            }
        }
    }

    /// A link to a page of pm's web app (a client, a task, the Notes list…) opens in the app, as if it were seferpm://client/acme.
    /// Returns whether it did; a link anywhere else, or to a page only the web has, is left for the browser.
    @discardableResult
    func openWebLink(_ url: URL) -> Bool {
        guard let app = WebLink.appURL(for: url, webURLs: Shared.session.knownWebURLs) else { return false }
        handle(app)
        return true
    }

    /// seferpm://new-task?text=… (the Share extension's), seferpm://tasks, seferpm://plan/week, seferpm://task/12, seferpm://project/acme/site, seferpm://client/acme, seferpm://note/4, seferpm://sources, seferpm://accounts.
    func handle(_ url: URL) {
        guard url.scheme == AppLink.scheme else { return }
        if let text = NewTaskLink.text(in: url) {
            // The New task form as any other, with what was shared in it: the first line the title, the rest the description.
            let (title, body) = NewTaskLink.split(text)
            startNewTask(text: body ?? "", title: title)
            return
        }
        let parts = ([url.host()].compactMap { $0 } + url.pathComponents.filter { $0 != "/" })
        switch (parts.first, parts.dropFirst().first) {
        case ("view", let id?): showView(id)
        case ("task", let id?), ("tasks", let id?): if let id = Int(id) { openTask(id) }
        case ("plan", let kind?): openPlan(kind: kind == "week" ? "week" : "day", date: Day.today())
        case ("project", _?): open(.project(parts.dropFirst().joined(separator: "/")))
        case ("client", let slug?), ("clients", let slug?): open(.client(slug))
        // A project by its id, which is how the web app addresses it: its client and slug are read to open it.
        case ("projects", let id?): if let id = Int(id) { openProject(id: id) } else { show(.projects) }
        case ("follow-up", let id?): if let id = Int(id) { open(.followUp(id)) }
        // The retainers are on the Clients page now; an old link still lands there.
        case ("retainers", _): show(.clients)
        case ("note", let id?), ("notes", let id?): if let id = Int(id) { open(.note(id)) }
        // The pages that were folded into others (SDC-281): an old link still lands on the page that has them now.
        case ("start-of-week", _), ("startofweek", _), ("review", _), ("weekly-review", _): show(.week)
        case ("wrapup", _), ("end-of-day", _): show(.today)
        case ("connections", let tab?):
            // connections/accounts/4 and connections/sources/linear open that one's page.
            let item = parts.dropFirst(2).first
            if tab == "accounts" { if let id = item.flatMap(Int.init) { open(.account(id)) } else { show(.accounts) } }
            else if let item { open(.source(item)) } else { show(.sources) }
        case ("accounts", let id?): if let id = Int(id) { open(.account(id)) } else { show(.accounts) }
        case ("sources", let name?): open(.source(name))
        case ("connections", _): show(.sources)
        case (let name?, _): if let route = Route.allCases.first(where: { $0.rawValue.lowercased() == name.lowercased() || $0.title.lowercased() == name.lowercased() }) { show(route) }
        default: break
        }
    }
}
