#if !os(macOS)
import SwiftUI

/// The iPhone layout: a tab bar for what you open most (Today, Needs Me while anything needs you, Tasks while nothing does) and More for the rest, with New task as a separate round
/// button after it (a tab that opens a sheet) and the Launcher (search and the day's agenda) behind the search item in each page's
/// toolbar. A task opens as a sheet. The iPad, which has room, uses the Mac's sidebar and inspector instead, and so does an iPhone Duo
/// opened out, until its sidebar is hidden: it then gets these tabs too, with *Show sidebar* at the top leading corner of each.
struct PhoneRoot: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @State private var tab: PhoneTab = .home
    @State private var moreRoute: Route?

    /// The tab to go back to when New task, which opens a sheet rather than a page, is tapped.
    @State private var lastTab: PhoneTab = .home

    /// `second` is one tab whose page, title, icon and badge follow `showsAttentionTab` (Needs Me, or Tasks while nothing needs you). The tab bar
    /// always holds the same items: adding and removing one as the first read of the server lands left two items drawn on top of each other.
    enum PhoneTab: Hashable { case home, second, plan, more, newTask }

    /// More lists the sidebar's sections, under the sidebar's own names, leaving out the pages that are tabs (Today, Plan, and Tasks while Needs Me is not a tab).
    private var moreSections: [(title: String, routes: [Route])] {
        [("Work", Route.work(needsAttention: session.needsAttention, selected: moreRoute ?? .today)), ("Routine", Route.routine), ("Library", Route.library), ("System", Route.system)]
            .map { ($0.0, $0.1.filter { ![.today, .plan].contains($0) && !($0 == .tasks && showsTasksTab) && !($0 == .attention && showsAttentionTab) }) }
    }

    /// Needs Me is the second tab while anything needs you (with the count as its badge) and goes away when nothing does.
    private var showsAttentionTab: Bool { session.needsAttention }

    /// The tab bar holds four tabs and the round New task button. While Needs Me takes a tab, Tasks moves to More.
    private var showsTasksTab: Bool { !showsAttentionTab }

    var body: some View {
        TabView(selection: tabSelection) {
            tabItem("Today", Route.today.icon, .home) { page { TodayScreen() } }
            Tab(value: PhoneTab.second) {
                page { if showsAttentionTab { AttentionScreen() } else { TasksScreen() } }
            } label: {
                let route: Route = showsAttentionTab ? .attention : .tasks
                Label { Text(showsAttentionTab ? "Needs Me" : "Tasks") } icon: { Image(uiImage: Lucide.tabImage(route.icon)) }
            }
            .badge(showsAttentionTab ? session.attention.count : 0)
            tabItem("Plan", Route.plan.icon, .plan) { page { PlanScreen() } }
            tabItem("More", "ellipsis", .more) { more }
            // A tab with the prominent role is drawn apart from the others, after the tab bar. More than four tabs besides it would
            // push the tab bar into iOS's own More tab, which is why the Launcher is a toolbar item rather than a tab.
            Tab("New task", image: Lucide.asset("plus-bold"), value: PhoneTab.newTask, role: .prominent) { Color.clear }
        }
        .tint(Theme.accent)
        // Needs Me takes Tasks' place in the bar when the first read of the server finishes. The item stays and only its label changes,
        // without animation, so the bar never has two items settle into one place.
        .transaction(value: showsAttentionTab) { $0.animation = nil }
        .repoChooser()
        .updateSwitchAlert()
        .threadReplyViewer()
        .dueDateChooser()
        .waitingChooser()
        .snoozeChooser()
        .decisionSheet()
        .subtaskChoosers()
        .taskDeleteConfirmation()
        .sheet(isPresented: Binding(get: { router.selectedTaskID != nil }, set: { if !$0 { router.selectedTaskID = nil } })) {
            if let id = router.selectedTaskID {
                NavigationStack {
                    TaskDetailView(id: id)
                        .background(Theme.canvas)
                        .toolbar { ToolbarItem(placement: .cancellationAction) { Button(role: .close) { router.selectedTaskID = nil } } }
                        .navigationBarTitleDisplayMode(.inline)
                }
                // The banner lives on the page underneath, which a sheet covers: a change made here says what it did here too.
                .overlay(alignment: .bottom) { BannerView().padding(.bottom, 14) }
                // A pull request opened from the task is a sheet over it (the page under cannot present a second one while this is open).
                .sheet(isPresented: pullRequestOpen) { pullRequestSheet }
                .environment(session).environment(router)
            }
        }
        // A pull request opened from a list, with no task sheet over it.
        .sheet(isPresented: Binding(get: { router.selectedPullRequest != nil && router.selectedTaskID == nil }, set: { if !$0 { router.selectedPullRequest = nil } })) { pullRequestSheet }
        // A calendar event is a sheet too, with what the invitation says.
        .sheet(isPresented: Binding(get: { router.selectedEvent != nil }, set: { if !$0 { router.selectedEvent = nil } })) {
            if let entry = router.selectedEvent {
                NavigationStack {
                    EventDetailView(entry: entry)
                        .toolbar { ToolbarItem(placement: .cancellationAction) { Button(role: .close) { router.selectedEvent = nil } } }
                        .navigationBarTitleDisplayMode(.inline)
                }
                .presentationDetents([.medium, .large])
                .environment(session).environment(router)
            }
        }
        // A seferpm:// link, or something the launcher did, moves the router; follow it.
        .onChange(of: router.route) { _, route in follow(route) }
        .onChange(of: tab) { _, tab in report(tab) }
        // The tab leaves when nothing needs you any more: go back to Today rather than stay on a page with no tab.
        .onChange(of: showsAttentionTab) { _, shows in
            guard tab == .second else { return }
            if shows { moreRoute = .tasks; tab = .more } else { tab = .home }
        }
        .onAppear { follow(router.route) }
    }

    /// Tapping the tab you are on again goes back to its top level: the More list, from a page of it and what that pushed.
    private var pullRequestOpen: Binding<Bool> {
        Binding(get: { router.selectedPullRequest != nil }, set: { if !$0 { router.selectedPullRequest = nil } })
    }

    @ViewBuilder private var pullRequestSheet: some View {
        if let ref = router.selectedPullRequest {
            NavigationStack {
                PullRequestView(ref: ref)
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button(role: .close) { router.selectedPullRequest = nil } } }
                    .navigationBarTitleDisplayMode(.inline)
            }
            .presentationDetents([.medium, .large])
            .environment(session).environment(router)
        }
    }

    private var tabSelection: Binding<PhoneTab> {
        Binding(
            get: { tab },
            set: { value in
                if value == tab, value == .more { moreRoute = nil; router.path = [] }
                tab = value
            }
        )
    }

    private func tabItem<Content: View>(_ title: String, _ icon: String, _ value: PhoneTab, @ViewBuilder content: () -> Content) -> some TabContent<PhoneTab> {
        Tab(value: value) { content() } label: {
            Label { Text(title) } icon: { Image(uiImage: Lucide.tabImage(icon)) }
        }
    }

    /// A page in a navigation stack of its own, for the Launcher toolbar item. The page keeps its own title.
    private func page<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        NavigationStack { content().background(Theme.canvas).launcherToolbar().sidebarToolbar() }.banner()
    }

    // MARK: More

    /// The More tab is one navigation stack: the list, then the page chosen from it, then what that page pushes (a project, a client, a
    /// note), so the system's Back button (the chevron, and the swipe from the edge) returns each step. The page chosen is `moreRoute`,
    /// kept in step with the router, whose own path holds what the page pushes.
    private var morePath: Binding<[AppRouter.Destination]> {
        Binding(
            get: { (moreRoute.map { [AppRouter.Destination.route($0)] } ?? []) + router.path },
            set: { path in
                if case .route? = path.first {
                    router.path = Array(path.dropFirst())
                } else {
                    moreRoute = nil
                    router.path = []
                }
            }
        )
    }

    private var more: some View {
        NavigationStack(path: morePath) {
            moreList
                .background(Theme.canvas)
                .launcherToolbar()
                .sidebarToolbar()
                .navigationDestination(for: AppRouter.Destination.self) { destination in
                    if case .route(let route) = destination {
                        pushed(route)
                    } else {
                        DestinationView(destination: destination)
                    }
                }
        }
        .banner()
    }

    /// Projects, Clients and Notes attach the Launcher item themselves; the other pages get it here.
    @ViewBuilder private func pushed(_ route: Route) -> some View {
        if [.projects, .clients, .notes].contains(route) { screen(route).background(Theme.canvas) } else { screen(route).background(Theme.canvas).launcherToolbar() }
    }

    private var moreList: some View {
        VStack(alignment: .leading, spacing: 0) {
            PageTitle("More")
            Hairline()
            ScrollView {
                VStack(spacing: 0) {
                    ForEach(moreSections, id: \.title) { section in
                        sectionHeader(section.title)
                        ForEach(section.routes) { route in
                            row(route.title, route.icon) { moreRoute = route; router.show(route) }
                        }
                    }
                    row("Settings", "settings") { router.showSettings = true }.padding(.top, 8)
                    SyncStatusButton().padding(.horizontal, 10).padding(.top, 8)
                    UpdateAvailableButton().padding(.horizontal, 10)
                    HStack(spacing: 6) {
                        Circle().fill(session.overviewError != nil ? Theme.danger : session.agentOnline ? Theme.success : Theme.inProgress).frame(width: 7, height: 7)
                        Text(session.overviewError != nil ? "API not reachable" : session.agentOnline ? "pm agent online" : "pm agent offline").font(Theme.small).foregroundStyle(Theme.secondary)
                        Spacer()
                    }
                    .padding(16)
                }
            }
            .refreshable { await session.loadOverview() }
        }
    }

    private func sectionHeader(_ title: String) -> some View {
        Text(title).font(Theme.small.weight(.medium)).foregroundStyle(Theme.tertiary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 16).padding(.top, 16).padding(.bottom, 6)
            .accessibilityAddTraits(.isHeader)
    }

    private func row(_ title: String, _ image: String, action: @escaping () -> Void) -> some View {
        VStack(spacing: 0) {
            Button(action: action) {
                HStack(spacing: 12) {
                    Lucide(image, size: 16).foregroundStyle(Theme.secondary).frame(width: 22)
                    Text(title).font(.system(size: 16)).foregroundStyle(Theme.primary)
                    Spacer()
                    Lucide("chevron-right", size: 12).foregroundStyle(Theme.tertiary)
                }
                .padding(.horizontal, 16).frame(height: 48).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Hairline().padding(.leading, 50)
        }
    }

    @ViewBuilder private func screen(_ route: Route) -> some View {
        switch route {
        case .startOfWeek: StartOfWeekScreen()
        case .attention: AttentionScreen()
        case .tasks: TasksScreen()
        case .inProgress: InProgressScreen()
        case .notes: NotesScreen(stacked: false)
        case .projects: ProjectsScreen(stacked: false)
        case .upcoming: UpcomingScreen()
        case .review: ReviewScreen()
        case .wrapup: WrapupScreen()
        case .agentRuns: AgentRunsScreen()
        case .usage: UsageScreen()
        case .clients: ClientsScreen(stacked: false)
        case .onboarding: OnboardingScreen()
        case .clientPause: ClientHandoffScreen()
        case .meeting: MeetingScreen()
        case .prWrapUp: PRWrapUpScreen()
        case .scope: ScopeProjectScreen()
        case .waitingSweep: WaitingSweepScreen()
        case .connections: ConnectionsScreen()
        case .linear: LinearScreen()
        default: EmptyView()
        }
    }

    // MARK: Keeping the router and the tabs together

    private func follow(_ route: Route) {
        switch route {
        case .today: tab = .home
        case .attention where showsAttentionTab: tab = .second
        case .plan: tab = .plan
        case .tasks where showsTasksTab: tab = .second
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
        case .second: router.show(showsAttentionTab ? .attention : .tasks)
        case .plan: router.show(.plan)
        case .more, .newTask: break
        }
    }
}

private extension View {
    /// The banner, over a tab's content. It is placed on each tab rather than over the whole tab view so that it rests on the safe area,
    /// which holds the tab bar wherever the device draws it (the bottom of an iPhone, the top or a floating bar on a larger or folding
    /// screen), instead of on a guess at the tab bar's height.
    func banner() -> some View {
        overlay(alignment: .bottom) { VStack(spacing: 8) { BulkBar(); BannerView() }.padding(.bottom, 14) }
    }
}
#endif
