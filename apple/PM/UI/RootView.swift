import SDCPower
import SDCUpdate
import SwiftUI
import SeferUI
import SeferBrand

/// The main window: a sidebar, the page, and the open task beside it.
struct RootView: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @Environment(\.scenePhase) private var scenePhase
    /// The Mac's window can be seen (`onWindowVisibilityChange`); on an iPhone or iPad the scene's phase says it all.
    @State private var onScreen = true
    #if !os(macOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var launcher = LauncherModel()
    #endif
    /// The split view's columns. On an iPhone that has room for them (a Duo opened out) hiding the sidebar swaps to the iPhone's tabs.
    @State private var columns = NavigationSplitViewVisibility.automatic
    #if os(macOS)
    @AppStorage(MacSidebar.hiddenKey) private var sidebarHidden = false
    #endif

    var body: some View {
        @Bindable var router = router
        Group {
            if session.needsSignIn { SignInView() } else { content(router: router) }
        }
        // Runs when the window opens and again each time something changed.
        .task(id: session.revision) { await session.loadOverviewIfChanged() }
        #if os(macOS)
        .onWindowVisibilityChange { onScreen = $0 }
        #else
        // Keep the sidebar's counts and the agent light fresh (on the Mac, `PMAppDelegate` does, window or not). Not in the background.
        .task { await Power.shared.every(Pace(onScreen: .seconds(60), lowPower: .seconds(120))) { await session.keepUp() } }
        #endif
        // On screen, ask the server often whether anything changed (and coming back to the app asks straight away).
        .task(id: scenePhase == .active && onScreen) { await session.watchChanges(active: scenePhase == .active && onScreen) }
        #if !os(macOS)
        // A build sent from your Mac over Tailscale (`make send-iphone`): ask it when the app comes to the front, so Settings and the launcher know.
        .task(id: scenePhase) {
            guard scenePhase == .active, !session.needsSignIn else { return }
            BuildUpdates.shared.noteLaunch()
            await BuildUpdates.shared.learn(from: session)
            await BuildUpdates.shared.check()
        }
        #endif
        .onOpenURL { router.handle($0) }
        // A link to a page of the web app, clicked anywhere in the app, opens that page here (seferpm://client/acme for /clients/acme).
        .environment(\.openURL, OpenURLAction { url in router.openWebLink(url) ? .handled : .systemAction })
        // The web app's address, so the first such click has it.
        .task(id: session.needsSignIn) { if !session.needsSignIn { _ = await session.webURLs() } }
        // A notification that launched the app waits for this moment to open what it points at.
        .onAppear { NotificationOpener.windowReady() }
        // An iPhone or iPad signed in as someone who chose push keeps its token fresh at the server (nothing on the Mac).
        .task(id: session.needsSignIn) { if !session.needsSignIn { await PushRegistration.shared.refresh(session: session) } }
        #if os(macOS)
        .overlay { if !session.decidingInPanel { LightboxOverlay() } }
        .sheet(item: Binding(get: { CallTranscription.shared.recordRequest }, set: { CallTranscription.shared.recordRequest = $0 })) { request in
            RecordMeetingView(request: request).environment(session)
        }
        // Meetings a quit interrupted carry on transcribing.
        .task(id: session.needsSignIn) { if !session.needsSignIn { CallTranscription.shared.resumePending() } }
        #endif
        #if !os(macOS)
        .sheet(isPresented: $router.showLauncher) {
            LauncherView(model: launcher, close: { router.showLauncher = false })
                .background(Theme.canvas)
                .task { launcher.reset(); await launcher.refresh() }
                .presentationDetents([.large])
                .environment(session).environment(router)
        }
        .sheet(isPresented: $router.showSettings) {
            NavigationStack {
                SettingsView().environment(session)
                    .navigationTitle("Settings").navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { router.showSettings = false } } }
            }
        }
        .onChange(of: sizeClass, initial: true) { _, size in router.compact = size == .compact }
        // "Show sidebar" on the iPhone's tabs brings the split view back with its sidebar open.
        .onChange(of: router.sidebarHidden) { _, hidden in if !hidden { columns = .all } }
        .sheet(isPresented: $router.showNewTask, onDismiss: { router.newTaskText = ""; router.newTaskTitle = ""; router.newTaskClient = nil; router.newTaskProjectRef = nil; router.newTaskProjectId = nil; router.newTaskDue = nil }) {
            NewTaskView(clientSlug: router.newTaskClient, projectId: router.newTaskProjectId, projectRef: router.newTaskProjectRef, prefill: router.newTaskText, prefillTitle: router.newTaskTitle, startDue: router.newTaskDue).environment(session)
        }
        #endif
    }

    /// The Mac and the iPad have room for a sidebar, a page and an open task side by side; the iPhone gets tabs.
    @ViewBuilder private func content(router: AppRouter) -> some View {
        #if os(macOS)
        window(router: router)
        #else
        if sizeClass == .regular && !(router.sidebarHidden && !Platform.hasTaskPane) { window(router: router) } else { PhoneRoot() }
        #endif
    }

    private var columnVisibility: Binding<NavigationSplitViewVisibility> {
        Binding(
            get: { columns },
            set: {
                columns = $0
                #if !os(macOS)
                if !Platform.hasTaskPane { router.sidebarHidden = $0 == .detailOnly }
                #endif
            }
        )
    }

    /// The sidebar and the page. The Mac lays them out itself, with no line between them: the sidebar lies on the window's chrome and the
    /// page is the sheet inset in it. There is no system toolbar, and the window's buttons stay put as the sidebar folds (see `SidebarSplit`).
    @ViewBuilder private var columnsView: some View {
        #if os(macOS)
        SidebarSplit(isSidebarHidden: sidebarHidden) {
            Sidebar()
        } page: {
            Detail().sidebarStrip(hidden: sidebarHidden)
        }
        .onChange(of: sidebarHidden, initial: true) { SwipeBackController.shared.sidebarWidth = sidebarHidden ? MacSidebar.stripWidth : BrandLayout.navWidth }
        #else
        NavigationSplitView(columnVisibility: columnVisibility) {
            Sidebar()
                .navigationSplitViewColumnWidth(min: 200, ideal: BrandLayout.navWidth, max: 300)
        } detail: {
            Detail()
        }
        #endif
    }

    private func window(router: AppRouter) -> some View {
        columnsView
        .background(Theme.chrome.ignoresSafeArea())
        .calmLook()
        #if os(macOS)
        .background(ClearsInitialFocus())
        #endif
        .overlay(alignment: .bottom) { VStack(spacing: 8) { BulkBar(); BannerView() }.padding(.bottom, 14) }
        .repoChooser()
        .appUpdates(Shared.session.updater)
        .threadReplyViewer()
        .dueDateChooser()
        .waitingChooser()
        .snoozeChooser()
        .decisionSheet()
        .subtaskChoosers()
        .taskDeleteConfirmation()
    }
}

struct Detail: View {
    @Environment(AppRouter.self) private var router

    var body: some View {
        Group {
            switch router.route {
            // These push pages onto a stack of their own, and a pane attached outside a stack never opens from a pushed page, so they
            // attach it themselves, inside the stack.
            case .projects: ProjectsScreen()
            case .clients: ClientsScreen()
            // Notes attach New task inside their own stack too.
            // (On the Mac a note has its own sidebar for the tasks it shows.)
            #if os(macOS)
            case .notes: page
            #else
            case .notes: page.taskPane()
            #endif
            // Every other page gets a stack so a task opened as a page is pushed, with the standard Back button.
            default: PageStack { page.pageSheet().taskPane().newTaskToolbar() }
            }
        }
        .background(Theme.chrome)
        #if os(macOS)
        .swipeBack()
        #endif
    }

    @ViewBuilder private var page: some View {
        switch router.route {
        case .today: TodayScreen()
        case .attention: AttentionScreen()
        case .inProgress: InProgressScreen()
        case .week: WeekScreen()
        case .plan: PlanScreen()
        case .upcoming: UpcomingScreen()
        case .agentRuns: AgentRunsScreen()
        case .usage: UsageScreen()
        case .tasks: TasksScreen()
        case .notes: NotesScreen()
        case .onboarding: OnboardingScreen()
        case .clientPause: ClientHandoffScreen()
        case .meeting: MeetingScreen()
        case .prWrapUp: PRWrapUpScreen()
        case .scope: ScopeProjectScreen()
        case .waitingSweep: WaitingSweepScreen()
        case .taskViews: TaskViewsScreen()
        case .sources: SourcesScreen()
        case .projects, .clients: EmptyView()
        }
    }
}

/// The selected task or calendar event, opened beside the page. Attach it inside a `NavigationStack` (to the root page and to each pushed page), not
/// around it: from a pushed page an outer inspector does not open, and neither does a page laid over the whole stack (on the Mac it is
/// drawn under a pushed project or client). On the iPhone a task or an event is a sheet instead, so this does nothing there. When tasks open as
/// pages (Settings) they are pushed onto the stack (`Destination.task`), so the pane then holds only events: an event has no page.
private struct TaskPane: ViewModifier {
    @Environment(AppRouter.self) private var router
    #if !os(macOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    #endif

    func body(content: Content) -> some View {
        #if !os(macOS)
        if router.usesTabs { content } else { pane(content) }
        #else
        pane(content)
        #endif
    }

    #if os(macOS)
    @AppStorage(MacSidebar.paneWidthKey) private var paneWidth = 400.0
    @State private var dragFrom: Double?

    private func pane(_ content: Content) -> some View {
        let tasks = router.taskOpening != .page
        let open = (tasks && router.selectedTaskID != nil) || router.selectedEvent != nil || router.selectedPullRequest != nil
        let shape = RoundedRectangle(cornerRadius: BrandLayout.radiusSheet)
        return HStack(spacing: 0) {
            content.frame(maxWidth: .infinity, maxHeight: .infinity)
            if open {
                paneContent(tasks: tasks)
                    .frame(width: paneWidth)
                    .frame(maxHeight: .infinity)
                    .background(Theme.canvas)
                    .clipShape(shape)
                    .overlay(shape.strokeBorder(Theme.divider).allowsHitTesting(false))
                    // Its leading edge drags it wider or narrower.
                    .overlay(alignment: .leading) {
                        Color.clear.frame(width: 8).contentShape(Rectangle())
                            .pointerStyle(.columnResize)
                            .gesture(DragGesture(minimumDistance: 1, coordinateSpace: .global)
                                .onChanged { drag in
                                    let from = dragFrom ?? paneWidth
                                    dragFrom = from
                                    paneWidth = min(max(from - drag.translation.width, 320), 560)
                                }
                                .onEnded { _ in dragFrom = nil })
                            .accessibilityHidden(true)
                    }
                    .padding([.top, .bottom, .trailing], BrandLayout.sheetInset)
                    .ignoresSafeArea(edges: .top)
            }
        }
        .background(Theme.chrome)
    }
    #else
    private func pane(_ content: Content) -> some View {
        let tasks = router.taskOpening != .page
        return content.inspector(isPresented: Binding(
            get: { (tasks && router.selectedTaskID != nil) || router.selectedEvent != nil || router.selectedPullRequest != nil },
            // A pull request closes alone, leaving the task it was opened from.
            set: { if !$0 { if router.selectedPullRequest != nil { router.selectedPullRequest = nil } else { router.selectedTaskID = nil; router.selectedEvent = nil } } }
        )) {
            paneContent(tasks: tasks).inspectorColumnWidth(min: 320, ideal: 400, max: 560)
        }
    }
    #endif

    @ViewBuilder private func paneContent(tasks: Bool) -> some View {
        if let ref = router.selectedPullRequest {
            PullRequestView(ref: ref).id(ref.id)
        } else if let entry = router.selectedEvent {
            EventDetailView(entry: entry).id(entry.id)
        } else if tasks, let id = router.selectedTaskID {
            TaskDetailView(id: id)
        }
    }
}

extension View {
    func taskPane() -> some View { modifier(TaskPane()) }

    /// The page as the brand's inset sheet. Before `taskPane`, so the pane stands beside the sheet.
    func pageSheet() -> some View { ContentSheet { self } }

    /// On the Mac, a page with no `PageTitle` (a task) has no title in the toolbar, rather than the window's name.
    @ViewBuilder func macNoTitle() -> some View {
        #if os(macOS)
        navigationTitle("")
        #else
        self
        #endif
    }
}

struct Sidebar: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    var body: some View {
        @Bindable var router = router
        VStack(alignment: .leading, spacing: 0) {
            SidebarSearch(shortcut: searchShortcut) {
                #if os(macOS)
                LauncherPanel.shared.toggle()
                #else
                router.showLauncher = true
                #endif
            }
            // The window does not open with a focus ring on it.
            .focusable(false)
            .padding(.horizontal, SidebarMetrics.calmPadding).padding(.bottom, 12)
            #if os(macOS)
            // Up to just under the window's buttons.
            .padding(.top, -3)
            #endif
            .help("Search and open the launcher")

            SidebarList {
                items(Route.focus)
                SidebarSection("Library") { items(Route.work) }
                if !session.pinnedProjects.isEmpty {
                    SidebarSection("Pinned") { ForEach(session.pinnedProjects) { PinnedProjectRow(project: $0) } }
                }
            }

            #if os(macOS)
            CallRecordingPanel()
            #endif
            SyncStatusButton().padding(.horizontal, 4)
            UpdateAvailableButton().padding(.horizontal, 4)
            ReadOnlyLine().padding(.horizontal, 4)

            // Only said when something is wrong: nothing shows while the API is reachable and the Mac helper is online (or before the first read).
            if session.overviewError != nil || (session.overview != nil && !session.agentOnline) {
                HStack(spacing: 6) {
                    Circle().fill(session.overviewError != nil ? Theme.danger : Theme.inProgress).frame(width: 7, height: 7)
                    Text(session.overviewError != nil ? "API not reachable" : session.agentOfflineLine).font(Theme.tiny).foregroundStyle(Theme.secondary)
                    Spacer()
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
                .help(session.overviewError ?? "Run `pm agent install` on your Mac.")
            } else {
                Color.clear.frame(height: 8)
            }
        }
        .background(Theme.chrome)
        #if os(macOS)
        // The window opens with nothing in the sidebar focused (no ring on Today, Search or Sync): rows are clicked, not tabbed to.
        .focusable(false)
        .focusEffectDisabled()
        #endif
    }

    private var searchShortcut: String? {
        #if os(macOS)
        ShortcutSettings.shared.shortcut(.launcherInApp)?.display
        #else
        nil
        #endif
    }

    /// The saved views, under Tasks: a guide line where an icon would be, so each name starts where the pages' names do, and quieter
    /// than the pages.
    private var viewItems: some View {
        ForEach(session.listedViews(open: router.route == .tasks ? router.taskViewID : nil)) { view in
            SidebarRow(view.name, isSelected: router.route == .tasks && router.taskViewID == view.id, isQuiet: true) { router.showView(view.id) } icon: {
                SidebarGuide()
            }
        }
    }

    private func items(_ routes: [Route]) -> some View {
        ForEach(routes) { route in
            if route == .today { item(for: route).dayDrop(Day.today()) } else { item(for: route) }
            if route == .tasks { viewItems }
        }
    }

    /// Needs Me is always listed; it is greyed (and still opens) while nothing needs you.
    private func item(for route: Route) -> some View {
        let count = route == .attention ? session.attention.count : 0
        // On a saved view's page its own row is the one selected.
        let onView = route == .tasks && session.savedViews.contains { $0.id == router.taskViewID }
        return SidebarRow(route.title, icon: route.icon, isSelected: router.route.sidebarItem == route && !onView,
                          isQuiet: route == .attention && !session.needsAttention,
                          count: count, isCountQuiet: true, countLabel: "\(count) \(count == 1 ? "needs" : "need") you") { router.show(route) }
    }
}

#if os(macOS)
/// The sidebar while it is away: its pages and pins as icons, each named by its tooltip.
struct SidebarRail: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    var body: some View {
        VStack(spacing: 0) {
            pages
            RailWarning().padding(.top, 8).padding(.bottom, 12)
        }
    }

    private var pages: some View {
        ScrollView {
            VStack(spacing: 4) {
                // ⌘B does the same.
                RailButton("Show sidebar", help: "Show sidebar (⌘B)") { UserDefaults.standard.set(false, forKey: MacSidebar.hiddenKey) } icon: { SidebarRowIcon("panel-left") }
                RailButton("Search") { LauncherPanel.shared.toggle() } icon: { SidebarRowIcon("search") }
                Color.clear.frame(height: 10)
                ForEach(Route.focus) { route in
                    if route == .today { page(route).dayDrop(Day.today()) } else { page(route) }
                }
                Color.clear.frame(height: 10)
                ForEach(Route.work) { page($0) }
                if !session.pinnedProjects.isEmpty {
                    Color.clear.frame(height: 10)
                    ForEach(session.pinnedProjects) { project in
                        let ref = "\(project.clientSlug ?? "")/\(project.slug)"
                        RailButton(project.name, isSelected: router.route == .projects && router.path.last == .project(ref)) { router.open(.project(ref)) } icon: {
                            Circle().fill(Color(hex: project.clientColor) ?? Theme.tertiary).frame(width: 8, height: 8)
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity)
        }
        .scrollIndicators(.never)
        // A button's name shows beside the strip, over the page: clipped above and below only.
        .scrollClipDisabled()
        .mask { Rectangle().padding(.horizontal, -400) }
    }

    private func page(_ route: Route) -> some View {
        let count = route == .attention ? session.attention.count : 0
        let selected = router.route.sidebarItem == route
        return RailButton(count > 0 ? "\(route.title), \(count) \(count == 1 ? "needs" : "need") you" : route.title, isSelected: selected) { router.show(route) } icon: {
            SidebarRowIcon(route.icon, isSelected: selected, isQuiet: route == .attention && !session.needsAttention)
                .overlay(alignment: .topTrailing) {
                    if count > 0 { Text("\(count)").font(BrandFont.sized(9)).monospacedDigit().foregroundStyle(Theme.secondary).fixedSize().offset(x: 9, y: -6) }
                }
        }
    }
}

/// The strip's one warning: a sync that failed or is over an hour old, the Mac helper offline or the server out of reach. A click
/// fixes or runs the sync; with only the helper to report, it opens Settings.
private struct RailWarning: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @Environment(\.openSettings) private var openSettings

    var body: some View {
        TimelineView(.everyMinute) { context in
            let failed = session.failedSyncs
            let stale = session.syncIsStale(at: context.date)
            var problems: [String] = []
            if !session.isSyncing {
                if !failed.isEmpty { problems.append("\(failed.map(TaskSource.name).joined(separator: ", ")) sync failed") }
                else if stale { problems.append(SyncStatus.text(session.lastSynced, now: context.date)) }
            }
            let syncProblem = !problems.isEmpty
            if session.overviewError != nil { problems.append("API not reachable") }
            else if session.overview != nil && !session.agentOnline { problems.append(session.agentOfflineLine) }
            return Group {
                if !problems.isEmpty {
                    RailButton(problems.joined(separator: ", ")) {
                        if let source = failed.first, syncProblem { Task { await SyncStatusButton.fix(source, session: session, router: router) } }
                        else if syncProblem { Task { await session.sync() } }
                        else { openSettings() }
                    } icon: {
                        Lucide("triangle-alert", size: 15 * BrandFont.scale).foregroundStyle(session.overviewError != nil ? Theme.danger : Theme.inProgress)
                    }
                }
            }
        }
    }
}

private struct RailButton<Icon: View>: View {
    var label: String
    /// What shows beside the button under the pointer, when it says more than `label`.
    var help: String?
    var isSelected: Bool
    var action: () -> Void
    @ViewBuilder var icon: Icon
    @Environment(\.brandTheme) private var theme
    @State private var hovering = false

    init(_ label: String, help: String? = nil, isSelected: Bool = false, action: @escaping () -> Void, @ViewBuilder icon: () -> Icon) {
        self.label = label
        self.help = help
        self.isSelected = isSelected
        self.action = action
        self.icon = icon()
    }

    var body: some View {
        Button(action: action) {
            icon.frame(width: 34, height: 32)
                .background(isSelected ? theme.selected : .clear, in: RoundedRectangle(cornerRadius: BrandLayout.radiusMedium))
                // The fill stays inside the button, so no two buttons' fills meet.
                .hoverFill(radius: BrandLayout.radiusMedium)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .focusable(false)
        .onHover { hovering = $0 }
        // Its name, at once: the system's tooltip waits, and an icon alone does not say where it goes.
        .overlay(alignment: .leading) {
            if hovering {
                Text(help ?? label).font(BrandFont.small).foregroundStyle(Theme.canvas).fixedSize()
                    .padding(.horizontal, 8).padding(.vertical, 5)
                    .background(Theme.primary, in: RoundedRectangle(cornerRadius: BrandLayout.radiusSmall))
                    .offset(x: 42)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
        }
        .accessibilityLabel(label)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}
#endif

/// A project pinned to the sidebar: its client's color and its name.
private struct PinnedProjectRow: View {
    var project: Project
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    private var ref: String { "\(project.clientSlug ?? "")/\(project.slug)" }

    var body: some View {
        let needs = session.attention.count(project: project.id)
        SidebarRow(project.name, isSelected: router.route == .projects && router.path.last == .project(ref), count: needs, isCountQuiet: true,
                   countLabel: "\(needs) \(needs == 1 ? "needs" : "need") you") { router.open(.project(ref)) } icon: {
            Circle().fill(Color(hex: project.clientColor) ?? Theme.tertiary).frame(width: 8, height: 8)
        }
        .contextMenu {
            Group {
                Button("New task", icon: "plus") { router.startNewTask(client: project.clientSlug, projectId: project.id) }
                Button("Unpin", icon: "pin-off") { Task { await session.togglePin(project.id) } }
            }
            .menuIcons()
        }
    }
}

/// What build this is, at the bottom of the sidebar (More on the iPhone): SDCUpdate's line, and the test build's own.
struct UpdateAvailableButton: View {
    @Environment(AppSession.self) private var session

    var body: some View {
        if AppEnvironment.isTest {
            // The test build says so, in the warning color, so it is never taken for the live app.
            SidebarStatusLine(BuildStatus.branch.map { "Test build on \($0)" } ?? "Test build", icon: "flask-conical", tone: .attention)
                .help("This is the test build, on the local stack, not your live pm. \(BuildStatus.runningLabel)")
        } else {
            UpdateStatusLine(session.updater)
        }
    }
}

/// Said when the server holds demo data (the local stack's default: made-up work, no accounts), or only reads from the sources: a change
/// here stays in pm and is never sent to GitHub, ClickUp, Linear or Google, so nothing there is touched.
struct ReadOnlyLine: View {
    @Environment(AppSession.self) private var session

    var body: some View {
        if session.sourcesReadOnly {
            SidebarStatusLine(session.demoData ? "Demo data" : "Read-only sources", icon: session.demoData ? "flask-conical" : "lock")
                .help(session.demoData ? "This server holds made-up demo data and is not connected to GitHub, ClickUp, Linear or Google." : "This server reads from GitHub, ClickUp, Linear and Google but changes nothing there.")
        }
    }
}

/// The sync's line, only while something is worth saying: it is running, a source failed, or nothing has synced for an hour. A click syncs.
/// (When it last synced is in Settings → Apps and Agents.)
struct SyncStatusButton: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    var body: some View {
        TimelineView(.everyMinute) { context in
            let failed = session.failedSyncs.map(TaskSource.name)
            let stale = session.syncIsStale(at: context.date)
            if session.isSyncing || !failed.isEmpty || stale {
                let text = session.isSyncing ? "Syncing…" : failed.isEmpty ? SyncStatus.text(session.lastSynced, now: context.date) : "\(failed.joined(separator: ", ")) sync failed"
                SidebarStatusLine(text, icon: failed.isEmpty || session.isSyncing ? "refresh-cw" : "triangle-alert",
                                  tone: failed.isEmpty || session.isSyncing ? .muted : .attention, isBusy: session.isSyncing) {
                    if let source = session.failedSyncs.first, !session.isSyncing { Task { await Self.fix(source, session: session, router: router) } } else { Task { await session.sync() } }
                }
                    .help(failed.isEmpty ? "Sync all sources" : "Fix \(failed[0])")
                    .accessibilityLabel(session.isSyncing ? "Syncing" : "\(text). \(failed.isEmpty ? "Sync all sources now" : "Fix it")")
            }
        }
    }
}

private extension AppSession {
    /// The sources whose last sync failed.
    var failedSyncs: [String] { (overview?.sync ?? []).filter { !$0.ok && $0.finishedAt != nil }.map(\.source) }

    /// Nothing has synced for an hour.
    func syncIsStale(at date: Date) -> Bool { lastSynced.map { date.timeIntervalSince($0) > 3600 } ?? false }
}

extension SyncStatusButton {
    /// A failed source: its broken account's Reconnect, or, with none, the source's page, which says why.
    fileprivate static func fix(_ source: String, session: AppSession, router: AppRouter) async {
        let accounts: Accounts? = try? await session.get("/accounts")
        if let broken = accounts?.accounts.first(where: { $0.provider == source && $0.state == .needsReconnect }) {
            router.reconnect(account: broken.id)
        } else {
            router.open(.source(source))
        }
    }
}

struct BannerView: View {
    @Environment(AppSession.self) private var session

    var body: some View {
        if let banner = session.banner {
            BannerCard(kind: banner.kind, text: banner.text, action: banner.action, dismiss: { session.banner = nil })
                .transition(.move(edge: .bottom).combined(with: .opacity))
        }
    }
}

/// The banner itself: shown over the main window by `BannerView`, and over every app by the Mac's `ToastPanel`.
struct BannerCard: View {
    var kind: Banner.Kind
    var text: String
    var action: BannerAction?
    var dismiss: () -> Void

    private var toast: Toast {
        let kind: Toast.Kind = switch kind { case .progress: .progress; case .success: .success; case .failure: .failure }
        return Toast(kind, text, action: action.map { ($0.label, $0.perform) })
    }

    var body: some View { ToastCard(toast, dismiss: dismiss) }
}

/// A navigation stack on the router's path, for a page whose own screen does not push anything: tasks opened as pages, and the pages the
/// Mac and iPad push onto it, get the system's Back button. On the iPhone's More tab the stack is PhoneRoot's, so this adds none.
struct PageStack<Content: View>: View {
    @Environment(AppRouter.self) private var router
    var stacked = true
    @ViewBuilder var content: Content

    var body: some View {
        @Bindable var router = router
        if stacked {
            NavigationStack(path: $router.path) {
                content
                    #if os(macOS)
                    .ignoresSafeArea(edges: .top)
                    #endif
                    .navigationDestination(for: AppRouter.Destination.self) { DestinationView(destination: $0) }
            }
        } else {
            content
        }
    }
}

/// What a pushed `AppRouter.Destination` shows.
struct DestinationView: View {
    var destination: AppRouter.Destination
    #if os(macOS)
    @Environment(AppRouter.self) private var router
    #endif

    var body: some View {
        page
            #if os(macOS)
            .overlayPreferenceValue(HasPageHeader.self, alignment: .top) { drawn in
                if !drawn {
                    MacHeader {
                        HeaderBackButton { if !router.path.isEmpty { router.path.removeLast() } }
                    } centre: {
                        EmptyView()
                    } trailing: {
                        EmptyView()
                    }
                }
            }
            #endif
            .environment(\.pagePushed, true)
            #if os(macOS)
            // The page's own header draws the way back, and runs up where the window's toolbar would be.
            .navigationBarBackButtonHidden()
            .ignoresSafeArea(edges: .top)
            #endif
    }

    @ViewBuilder private var page: some View {
        switch destination {
        case .project(let ref): ProjectDetailScreen(ref: ref).pageSheet().taskPane()
        case .client(let slug): ClientDetailScreen(slug: slug).pageSheet().taskPane()
        case .followUp(let id): MeetingFollowUpView(noteID: id).id(id).pageSheet()
        case .note(let id): NoteEditorScreen(id: id).id(id).pageSheet()
        // A task page holds only the pull request's pane: the task is the page.
        case .task(let id): TaskDetailView(id: id, pushed: true).pageSheet().taskPane().macNoTitle()
        // Pages the sidebar does not list, opened from a button on another page (Onboard Client, New Meeting, Linear).
        case .route(let route): RoutePage(route: route).pageSheet()
        case .account(let id): AccountScreen(id: id).id(id).pageSheet()
        case .addAccount(let provider): AddAccountScreen(provider: provider).id(provider).pageSheet()
        case .source(let source): SourceScreen(source: source).id(source).pageSheet()
        }
    }
}

/// A page of the app pushed onto a stack (`AppRouter.push`), with the stack's own Back button.
struct RoutePage: View {
    var route: Route

    @ViewBuilder var body: some View {
        switch route {
        case .onboarding: OnboardingScreen()
        case .clientPause: ClientHandoffScreen()
        case .meeting: MeetingScreen()
        case .prWrapUp: PRWrapUpScreen()
        case .scope: ScopeProjectScreen()
        case .waitingSweep: WaitingSweepScreen()
        case .taskViews: TaskViewsScreen()
        default: EmptyView()
        }
    }
}
