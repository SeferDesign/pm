#if !os(macOS)
import SDCUpdate
import SwiftUI
import SeferUI
import SeferBrand

/// The iPhone layout: a tab bar for what you open most (Today, Needs Me, Tasks) and More for the rest, with New task as a separate round
/// button after it (a tab that opens a sheet) and the Launcher (search and the day's agenda) behind the search item in each page's
/// toolbar. A task opens as a sheet. The iPad, which has room, uses the Mac's sidebar and inspector instead, and so does an iPhone Duo
/// opened out, until its sidebar is hidden: it then gets these tabs too, with *Show sidebar* at the top leading corner of each.
struct PhoneRoot: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @Environment(\.horizontalSizeClass) private var sizeClass
    /// An iPhone Duo opened out: a task stands beside the list, from the fold, instead of in a sheet over it.
    private var wide: Bool { sizeClass == .regular }
    @State private var tab: PhoneTab = .home
    @State private var moreRoute: Route?

    /// The tab to go back to when New task, which opens a sheet rather than a page, is tapped.
    @State private var lastTab: PhoneTab = .home

    /// The tab bar always holds the same items, so none comes or goes as the first read of the server lands.
    enum PhoneTab: Hashable { case home, attention, tasks, more, newTask }

    /// More lists the sidebar's sections, under the sidebar's own names, leaving out the pages that are tabs (Today, Needs Me and Tasks; a saved view of Tasks is listed there), then the pages under Settings.
    private var moreSections: [(title: String, routes: [Route])] {
        [("Focus", Route.focus), ("Browse", Route.work), ("Settings", Route.settingsPages)]
            .map { ($0.0, $0.1.filter { ![.today, .attention, .tasks].contains($0) }) }
    }

    var body: some View {
        TabView(selection: tabSelection) {
            tabItem("Today", Route.today.icon, .home) { page { TodayScreen() } }
            Tab(value: PhoneTab.attention) {
                page { AttentionScreen() }
            } label: {
                Label { Text("Needs Me") } icon: { Image(uiImage: Lucide.tabImage(Route.attention.icon)) }
            }
            .badge(session.attention.count)
            tabItem("Tasks", Route.tasks.icon, .tasks) { page { TasksScreen() } }
            tabItem("More", "ellipsis", .more) { more }
            // A tab with the prominent role is drawn apart from the others, after the tab bar. More than four tabs besides it would
            // push the tab bar into iOS's own More tab, which is why the Launcher is a toolbar item rather than a tab.
            Tab("New task", image: Lucide.asset("plus-bold"), value: PhoneTab.newTask, role: .prominent) { Color.clear }
        }
        .repoChooser()
        .appUpdates(Shared.session.updater)
        .threadReplyViewer()
        .dueDateChooser()
        .waitingChooser()
        .snoozeChooser()
        .decisionSheet()
        .subtaskChoosers()
        .taskDeleteConfirmation()
        .sheet(isPresented: Binding(get: { !wide && router.selectedTaskID != nil }, set: { if !$0 && !wide { router.selectedTaskID = nil } })) {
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
        .sheet(isPresented: Binding(get: { router.selectedPullRequest != nil && (wide || router.selectedTaskID == nil) }, set: { if !$0 { router.selectedPullRequest = nil } })) { pullRequestSheet }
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
        .onChange(of: router.taskViewRequests) { follow(.tasks) }
        .onChange(of: tab) { _, tab in report(tab) }
        .onAppear { follow(router.route) }
        // Last, so the sheets above are calm too.
        .calmLook()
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
        // With the task beside it, the list is not against the edge the system's tabs are on (the stack carries that inset in).
        beside(NavigationStack {
            content().ignoresSafeArea(.container, edges: wide && router.selectedTaskID != nil ? .trailing : [])
                .background(Theme.canvas).launcherToolbar().sidebarToolbar()
        }).banner()
    }

    /// The tab's pages and, on an open Duo, the chosen task next to them. The list takes the half up to the fold.
    private func beside(_ content: some View) -> some View {
        let id = wide ? router.selectedTaskID : nil
        return HStack(spacing: 0) {
            content.ignoresSafeArea(.container, edges: id == nil ? [] : .trailing).frame(maxWidth: id == nil ? .infinity : Self.listWidth)
            if let id {
                Theme.divider.frame(width: 1).ignoresSafeArea()
                TaskDetailView(id: id).frame(maxWidth: .infinity)
            }
        }
        .background(Theme.canvas)
    }

    /// Where an open Duo folds.
    private static let listWidth: CGFloat = 475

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
        beside(NavigationStack(path: morePath) {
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
        })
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
                        // Settings keeps its name; the two groups above it are apart by a gap alone.
                        if section.title == "Settings" { sectionHeader(section.title) } else { Color.clear.frame(height: 14) }
                        ForEach(section.routes) { route in
                            row(route.title, route.icon) { moreRoute = route; router.show(route) }
                        }
                    }
                    let views = session.listedViews(open: nil)
                    if !views.isEmpty {
                        sectionHeader("Views")
                        ForEach(views) { view in row(view.name, "bookmark") { router.showView(view.id) } }
                    }
                    row("App Settings", "settings") { router.showSettings = true }
                    SyncStatusButton().padding(.horizontal, 6).padding(.top, 8)
                    UpdateAvailableButton().padding(.horizontal, 6)
                    ReadOnlyLine().padding(.horizontal, 6)
                    if session.overviewError != nil || (session.overview != nil && !session.agentOnline) {
                        HStack(spacing: 6) {
                            Circle().fill(session.overviewError != nil ? Theme.danger : Theme.inProgress).frame(width: 7, height: 7)
                            Text(session.overviewError != nil ? "API not reachable" : session.agentOfflineLine).font(Theme.small).foregroundStyle(Theme.secondary)
                            Spacer()
                        }
                        .padding(16)
                    }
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

    /// Without an `image` (a saved view under Tasks) the name still starts where the others' do, a little quieter.
    private func row(_ title: String, _ image: String?, action: @escaping () -> Void) -> some View {
        VStack(spacing: 0) {
            Button(action: action) {
                HStack(spacing: 12) {
                    Group { if let image { Lucide(image, size: 16).foregroundStyle(Theme.secondary) } else { Color.clear.frame(height: 1) } }.frame(width: 22)
                    Text(title).font(BrandFont.sized(image == nil ? 15 : 16, .callout)).foregroundStyle(image == nil ? Theme.secondary : Theme.primary)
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
        case .week: WeekScreen()
        case .attention: AttentionScreen()
        case .plan: PlanScreen()
        case .inProgress: InProgressScreen()
        case .notes: NotesScreen(stacked: false)
        case .projects: ProjectsScreen(stacked: false)
        case .upcoming: UpcomingScreen()
        case .agentRuns: AgentRunsScreen()
        case .usage: UsageScreen()
        case .clients: ClientsScreen(stacked: false)
        case .onboarding: OnboardingScreen()
        case .clientPause: ClientHandoffScreen()
        case .meeting: MeetingScreen()
        case .prWrapUp: PRWrapUpScreen()
        case .scope: ScopeProjectScreen()
        case .waitingSweep: WaitingSweepScreen()
        case .taskViews: TaskViewsScreen()
        case .sources: SourcesScreen()
        // Chats are with Claude Code on your Mac, so only the Mac has them.
        case .chats: EmptyView()
        default: EmptyView()
        }
    }

    // MARK: Keeping the router and the tabs together

    private func follow(_ route: Route) {
        switch route {
        case .today: tab = .home
        case .attention: tab = .attention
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
        case .attention: router.show(.attention)
        case .tasks: router.show(.tasks)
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
