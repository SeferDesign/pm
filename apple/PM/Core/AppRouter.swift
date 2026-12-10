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

    var systemImage: String {
        switch self {
        case .today: "sun.max"
        case .inProgress: "circle.lefthalf.filled"
        case .plan: "calendar.badge.clock"
        case .upcoming: "calendar"
        case .tasks: "checklist"
        case .notes: "doc.text"
        case .projects: "square.stack.3d.up"
        case .clients: "person.2"
        case .changes: "bell"
        case .onboarding: "person.badge.plus"
        case .sources: "arrow.triangle.2.circlepath"
        case .linear: "link"
        case .accounts: "key"
        }
    }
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

    var route: Route = .today {
        didSet { if route != oldValue { path = [] } }
    }
    var path: [Destination] = []
    var selectedTaskID: Int?
    /// A plan to show when the Plan page opens (from the launcher).
    var planRequest: PlanRequest?
    /// The New task form, asked for from the launcher on iPhone and iPad (the Mac opens its own window).
    var showNewTask = false
    /// What the New task sheet starts its description with (text shared to pm); empty for a plain New task.
    var newTaskText = ""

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
