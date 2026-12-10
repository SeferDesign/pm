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
            tabItem("Today", Route.today.icon, .home) { TodayScreen().background(Theme.canvas) }
            tabItem("Plan", Route.plan.icon, .plan) { PlanScreen().background(Theme.canvas) }
            tabItem("Tasks", Route.tasks.icon, .tasks) { TasksScreen().background(Theme.canvas) }
            tabItem("More", "ellipsis", .more) { more }
            Tab("Launcher", image: Lucide.asset("search"), value: PhoneTab.search, role: .search) {
                LauncherView(model: launcher, close: { tab = .home })
                    .task { launcher.reset(); await launcher.refresh() }
            }
        }
        .tint(Theme.accent)
        .overlay(alignment: .bottom) { BannerView().padding(.bottom, 64) }
        // New task sits apart from the tabs, as a second glass control beside the tab bar. A sixth tab would make iOS fold the
        // extras into its own More tab.
        .overlay(alignment: .bottomTrailing) {
            if tab != .search { NewTaskFloatingButton(bottomInset: 68) }
        }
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

    private func tabItem<Content: View>(_ title: String, _ icon: String, _ value: PhoneTab, @ViewBuilder content: () -> Content) -> some TabContent<PhoneTab> {
        Tab(value: value) { content() } label: {
            Label { Text(title) } icon: { Image(uiImage: Lucide.tabImage(icon)) }
        }
    }

    // MARK: More

    @ViewBuilder private var more: some View {
        if let route = moreRoute {
            VStack(spacing: 0) {
                HStack {
                    Button { moreRoute = nil; router.show(.today) } label: { Label("More", icon: "chevron-left") }.buttonStyle(.plain).foregroundStyle(Theme.accent)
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
                            row(route.title, route.icon, badge: route == .changes ? session.unseenChanges : 0) { moreRoute = route; router.show(route) }
                        }
                        row("Settings", "settings", badge: 0) { showSettings = true }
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
                    Lucide(image, size: 16).foregroundStyle(Theme.secondary).frame(width: 22)
                    Text(title).font(.system(size: 16)).foregroundStyle(Theme.primary)
                    Spacer()
                    if badge > 0 { Text("\(badge)").font(Theme.small.weight(.semibold)).foregroundStyle(Theme.accent) }
                    Lucide("chevron-right", size: 12).foregroundStyle(Theme.tertiary)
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

/// The round glass + that opens New task, on the iPhone (above the tab bar) and the iPad (above the page's corner).
struct NewTaskFloatingButton: View {
    @Environment(AppRouter.self) private var router
    var bottomInset: CGFloat

    var body: some View {
        Button { router.startNewTask() } label: {
            Lucide("plus", size: 24).foregroundStyle(Theme.accent).frame(width: 56, height: 56)
        }
        .buttonStyle(.plain)
        .glassEffect(.regular.interactive(), in: .circle)
        .accessibilityLabel("New task")
        .padding(.trailing, 16).padding(.bottom, bottomInset)
    }
}
#endif
