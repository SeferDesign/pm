#if !os(macOS)
import SwiftUI

/// The iPhone layout: a tab bar for what you open most (Today, Plan, Tasks, Projects), a Launcher tab for search and the day's
/// agenda, and More for the rest. A task opens as a sheet. The iPad, which has room, uses the Mac's sidebar and inspector instead.
struct PhoneRoot: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @State private var tab: PhoneTab = .home
    @State private var moreRoute: Route?
    @State private var showSettings = false
    @State private var launcher = LauncherModel()

    enum PhoneTab: Hashable { case home, plan, tasks, more, search }

    private static let moreRoutes: [Route] = [.inProgress, .notes, .projects, .upcoming, .clients, .changes, .onboarding, .sources, .linear, .accounts]

    var body: some View {
        TabView(selection: $tab) {
            Tab("Today", systemImage: Route.today.systemImage, value: PhoneTab.home) { TodayScreen().background(Theme.canvas) }
            Tab("Plan", systemImage: Route.plan.systemImage, value: PhoneTab.plan) { PlanScreen().background(Theme.canvas) }
            Tab("Tasks", systemImage: Route.tasks.systemImage, value: PhoneTab.tasks) { TasksScreen().background(Theme.canvas) }
            Tab("More", systemImage: "ellipsis", value: PhoneTab.more) { more }
            Tab("Launcher", systemImage: "magnifyingglass", value: PhoneTab.search, role: .search) {
                LauncherView(model: launcher, close: { tab = .home })
                    .task { launcher.reset(); await launcher.refresh() }
            }
        }
        .tint(Theme.accent)
        .overlay(alignment: .bottom) { BannerView().padding(.bottom, 64) }
        .repoChooser()
        .dueDateChooser()
        .sheet(isPresented: Binding(get: { router.selectedTaskID != nil }, set: { if !$0 { router.selectedTaskID = nil } })) {
            if let id = router.selectedTaskID {
                NavigationStack {
                    TaskDetailView(id: id)
                        .background(Theme.canvas)
                        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { router.selectedTaskID = nil } } }
                        .navigationBarTitleDisplayMode(.inline)
                }
                .environment(session).environment(router)
            }
        }
        .sheet(isPresented: $showSettings) {
            NavigationStack {
                SettingsView().environment(session)
                    .navigationTitle("Settings").navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { showSettings = false } } }
            }
        }
        // A seferpm:// link, or something the launcher did, moves the router; follow it.
        .onChange(of: router.route) { _, route in follow(route) }
        .onChange(of: tab) { _, tab in report(tab) }
        .onAppear { follow(router.route) }
    }

    // MARK: More

    @ViewBuilder private var more: some View {
        if let route = moreRoute {
            VStack(spacing: 0) {
                HStack {
                    Button { moreRoute = nil; router.show(.today) } label: { Label("More", systemImage: "chevron.left") }.buttonStyle(.plain).foregroundStyle(Theme.accent)
                    Spacer()
                }
                .font(Theme.body).padding(.horizontal, 16).padding(.vertical, 10)
                screen(route)
            }
            .background(Theme.canvas)
        } else {
            VStack(alignment: .leading, spacing: 0) {
                PageTitle("More")
                Divider().overlay(Theme.divider)
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(Self.moreRoutes) { route in
                            row(route.title, route.systemImage, badge: route == .changes ? session.unseenChanges : 0) { moreRoute = route; router.show(route) }
                        }
                        row("Settings", "gearshape", badge: 0) { showSettings = true }
                        HStack(spacing: 6) {
                            Circle().fill(session.overviewError != nil ? Theme.danger : session.agentOnline ? Theme.success : Theme.inProgress).frame(width: 7, height: 7)
                            Text(session.overviewError != nil ? "API not reachable" : session.agentOnline ? "pm agent online" : "pm agent offline").font(Theme.small).foregroundStyle(Theme.secondary)
                            Spacer()
                        }
                        .padding(16)
                    }
                }
            }
            .background(Theme.canvas)
        }
    }

    private func row(_ title: String, _ image: String, badge: Int, action: @escaping () -> Void) -> some View {
        VStack(spacing: 0) {
            Button(action: action) {
                HStack(spacing: 12) {
                    Image(systemName: image).font(.system(size: 15)).foregroundStyle(Theme.secondary).frame(width: 22)
                    Text(title).font(.system(size: 16)).foregroundStyle(Theme.primary)
                    Spacer()
                    if badge > 0 { Text("\(badge)").font(Theme.small.weight(.semibold)).foregroundStyle(Theme.accent) }
                    Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.tertiary)
                }
                .padding(.horizontal, 16).frame(height: 48).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Divider().overlay(Theme.divider).padding(.leading, 50)
        }
    }

    @ViewBuilder private func screen(_ route: Route) -> some View {
        switch route {
        case .inProgress: InProgressScreen()
        case .notes: NotesScreen()
        case .projects: ProjectsScreen()
        case .upcoming: UpcomingScreen()
        case .clients: ClientsScreen()
        case .changes: ChangesScreen()
        case .onboarding: OnboardingScreen()
        case .sources: SourcesScreen()
        case .linear: LinearScreen()
        case .accounts: AccountsScreen()
        default: EmptyView()
        }
    }

    // MARK: Keeping the router and the tabs together

    private func follow(_ route: Route) {
        switch route {
        case .today: tab = .home
        case .plan: tab = .plan
        case .tasks: tab = .tasks
        default:
            moreRoute = route
            tab = .more
        }
    }

    private func report(_ tab: PhoneTab) {
        switch tab {
        case .home: router.show(.today)
        case .plan: router.show(.plan)
        case .tasks: router.show(.tasks)
        case .more: break
        case .search: break
        }
    }
}
#endif
