#if !os(macOS)
import SwiftUI

/// The iPhone layout: a tab bar for what you open most (Today, Plan, Tasks) and More for the rest, with New task as a separate round
/// button after it (a tab that opens a sheet) and the Launcher (search and the day's agenda) behind the search item in each page's
/// toolbar. A task opens as a sheet. The iPad, which has room, uses the Mac's sidebar and inspector instead.
struct PhoneRoot: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @State private var tab: PhoneTab = .home
    @State private var moreRoute: Route?
    @State private var showSettings = false
    @State private var launcher = LauncherModel()

    /// The tab to go back to when New task, which opens a sheet rather than a page, is tapped.
    @State private var lastTab: PhoneTab = .home

    enum PhoneTab: Hashable { case home, plan, tasks, more, newTask }

    private static let moreRoutes: [Route] = [.inProgress, .notes, .projects, .upcoming, .clients, .changes, .onboarding, .sources, .linear, .accounts]

    var body: some View {
        TabView(selection: $tab) {
            tabItem("Today", Route.today.icon, .home) { page { TodayScreen() } }
            tabItem("Plan", Route.plan.icon, .plan) { page { PlanScreen() } }
            tabItem("Tasks", Route.tasks.icon, .tasks) { page { TasksScreen() } }
            tabItem("More", "ellipsis", .more) { more }
            // A tab with the prominent role is drawn apart from the others, after the tab bar. More than four tabs besides it would
            // push the tab bar into iOS's own More tab, which is why the Launcher is a toolbar item rather than a tab.
            Tab("New task", image: Lucide.asset("plus-bold"), value: PhoneTab.newTask, role: .prominent) { Color.clear }
        }
        .tint(Theme.accent)
        .overlay(alignment: .bottom) { BannerView().padding(.bottom, 64) }
        .repoChooser()
        .dueDateChooser()
        .sheet(isPresented: Binding(get: { router.showLauncher }, set: { router.showLauncher = $0 })) {
            LauncherView(model: launcher, close: { router.showLauncher = false })
                .background(Theme.canvas)
                .task { launcher.reset(); await launcher.refresh() }
                .presentationDetents([.large])
        }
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

    /// A page in a navigation stack of its own, for the Launcher toolbar item. The page keeps its own title.
    private func page<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        NavigationStack { content().background(Theme.canvas).launcherToolbar() }
    }

    // MARK: More

    /// Projects, Clients and Notes keep a navigation stack of their own (to push a project, client or note), and attach the Launcher item inside it.
    private static let ownStack: Set<Route> = [.projects, .clients, .notes]

    @ViewBuilder private var more: some View {
        if let route = moreRoute, Self.ownStack.contains(route) { moreContent } else { page { moreContent } }
    }

    @ViewBuilder private var moreContent: some View {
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
        if tab == .newTask {
            self.tab = lastTab
            router.startNewTask()
            return
        }
        lastTab = tab
        switch tab {
        case .home: router.show(.today)
        case .plan: router.show(.plan)
        case .tasks: router.show(.tasks)
        case .more, .newTask: break
        }
    }
}
#endif
