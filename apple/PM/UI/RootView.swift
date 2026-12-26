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

    var body: some View {
        @Bindable var router = router
        Group {
            if session.needsSignIn { SignInView() } else { content(router: router) }
        }
        // Runs when the window opens and again each time something changed.
        .task(id: session.revision) { await session.loadOverview() }
        #if os(macOS)
        .onWindowVisibilityChange { onScreen = $0 }
        #else
        .task {
            // Keep the sidebar's counts and the agent light fresh (on the Mac, `PMAppDelegate` does, window or not).
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(60))
                await session.loadOverview()
            }
        }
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

    private func window(router: AppRouter) -> some View {
        NavigationSplitView(columnVisibility: columnVisibility) {
            Sidebar()
                .navigationSplitViewColumnWidth(min: 200, ideal: 244, max: 300)
        } detail: {
            Detail()
        }
        .background(Theme.canvas)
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

private struct Detail: View {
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
            default: PageStack { page.taskPane().newTaskToolbar(centered: [.today, .plan, .upcoming, .tasks].contains(router.route)) }
            }
        }
        .background(Theme.canvas)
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

    private func pane(_ content: Content) -> some View {
        let tasks = router.taskOpening != .page
        return content.inspector(isPresented: Binding(
            get: { (tasks && router.selectedTaskID != nil) || router.selectedEvent != nil || router.selectedPullRequest != nil },
            // A pull request closes alone, leaving the task it was opened from.
            set: { if !$0 { if router.selectedPullRequest != nil { router.selectedPullRequest = nil } else { router.selectedTaskID = nil; router.selectedEvent = nil } } }
        )) {
            if let ref = router.selectedPullRequest {
                PullRequestView(ref: ref).id(ref.id).inspectorColumnWidth(min: 320, ideal: 400, max: 560)
            } else if let entry = router.selectedEvent {
                EventDetailView(entry: entry).id(entry.id).inspectorColumnWidth(min: 320, ideal: 400, max: 560)
            } else if tasks, let id = router.selectedTaskID {
                TaskDetailView(id: id).inspectorColumnWidth(min: 320, ideal: 400, max: 560)
            }
        }
    }
}

extension View {
    func taskPane() -> some View { modifier(TaskPane()) }
}

private struct Sidebar: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    var body: some View {
        @Bindable var router = router
        VStack(alignment: .leading, spacing: 0) {
            // On the Mac Search (the launcher) is in the window's toolbar.
            #if !os(macOS)
            SidebarSearchField()
            #endif

            // Two groups, apart by a gap alone.
            SidebarList {
                items(Route.work)
                Color.clear.frame(height: 14)
                items(Route.library)
                if !session.pinnedProjects.isEmpty {
                    Color.clear.frame(height: 14)
                    ForEach(session.pinnedProjects) { PinnedProjectRow(project: $0) }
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
        .background(Theme.sidebar)
        #if os(macOS)
        // The window opens with nothing in the sidebar focused (no ring on Today, Search or Sync): rows are clicked, not tabbed to.
        .focusable(false)
        .focusEffectDisabled()
        #endif
    }

    /// The saved views, under Tasks: a guide line where an icon would be, so each name starts where the pages' names do, and quieter
    /// than the pages.
    private var viewItems: some View {
        ForEach(session.listedViews(open: router.route == .tasks ? router.taskViewID : nil)) { view in
            SidebarRow(view.name, isSelected: router.route == .tasks && router.taskViewID == view.id, isQuiet: true) { router.showView(view.id) } icon: {
                // A row's height and the gap to the next, so the lines of neighboring views join.
                Theme.divider.frame(width: 1, height: BrandLayout.touchHeight + 2)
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
                          count: count, countLabel: "\(count) \(count == 1 ? "needs" : "need") you") { router.show(route) }
    }
}

/// A project pinned to the sidebar: its client's color and its name.
private struct PinnedProjectRow: View {
    var project: Project
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    private var ref: String { "\(project.clientSlug ?? "")/\(project.slug)" }

    var body: some View {
        SidebarRow(project.name, isSelected: router.route == .projects && router.path.last == .project(ref)) { router.open(.project(ref)) } icon: {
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

/// The sidebar's search field: it looks like one, but a click opens the launcher (a floating window on the Mac, a sheet on the iPad),
/// which is where search happens.
private struct SidebarSearchField: View {
    @Environment(AppRouter.self) private var router
    @State private var hovering = false

    var body: some View {
        #if os(macOS)
        let shortcut = ShortcutSettings.shared.shortcut(.launcherInApp)?.display
        #else
        let shortcut: String? = nil
        #endif
        Button {
            #if os(macOS)
            LauncherPanel.shared.toggle()
            #else
            router.showLauncher = true
            #endif
        } label: {
            HStack(spacing: 6) {
                Lucide("search", size: 12 * Theme.scale)
                Text("Search").font(Theme.small)
                Spacer()
                if let shortcut { Text(shortcut).font(Theme.tiny).foregroundStyle(Theme.tertiary) }
            }
            .foregroundStyle(Theme.secondary)
            .padding(.horizontal, 8).frame(height: Theme.touchHeight > 30 ? Theme.touchHeight : 28 * Theme.scale)
            .background(Theme.canvas, in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
            .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).fill(hovering ? Theme.hover : .clear))
            .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(Theme.divider, lineWidth: 1))
            .contentShape(Rectangle())
            .onHover { hovering = $0 }
        }
        .buttonStyle(.plain)
        // The window does not open with the cursor (or a focus ring) on it.
        .focusable(false)
        .padding(.horizontal, 12).padding(.top, 12).padding(.bottom, 4)
        .help("Search and open the launcher (\(shortcut ?? "no shortcut"))")
        .accessibilityLabel("Search")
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
    private static let staleAfter: TimeInterval = 3600

    var body: some View {
        TimelineView(.everyMinute) { context in
            let failed = (session.overview?.sync ?? []).filter { !$0.ok && $0.finishedAt != nil }.map { TaskSource.name($0.source) }
            let stale = session.lastSynced.map { context.date.timeIntervalSince($0) > Self.staleAfter } ?? false
            if session.isSyncing || !failed.isEmpty || stale {
                let text = session.isSyncing ? "Syncing…" : failed.isEmpty ? SyncStatus.text(session.lastSynced, now: context.date) : "\(failed.joined(separator: ", ")) sync failed"
                SidebarStatusLine(text, icon: failed.isEmpty || session.isSyncing ? "refresh-cw" : "triangle-alert",
                                  tone: failed.isEmpty || session.isSyncing ? .muted : .attention, isBusy: session.isSyncing) {
                    if let source = failing, !session.isSyncing { Task { await fix(source) } } else { Task { await session.sync() } }
                }
                    .help(failed.isEmpty ? "Sync all sources" : "Fix \(failed[0])")
                    .accessibilityLabel(session.isSyncing ? "Syncing" : "\(text). \(failed.isEmpty ? "Sync all sources now" : "Fix it")")
            }
        }
    }
}

extension SyncStatusButton {
    private var failing: String? { (session.overview?.sync ?? []).first { !$0.ok && $0.finishedAt != nil }?.source }

    /// A failed source: its broken account's Reconnect, or, with none, the source's page, which says why.
    fileprivate func fix(_ source: String) async {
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
                content.navigationDestination(for: AppRouter.Destination.self) { DestinationView(destination: $0) }
            }
        } else {
            content
        }
    }
}

/// What a pushed `AppRouter.Destination` shows.
struct DestinationView: View {
    var destination: AppRouter.Destination

    var body: some View {
        switch destination {
        case .project(let ref): ProjectDetailScreen(ref: ref).taskPane()
        case .client(let slug): ClientDetailScreen(slug: slug).taskPane()
        // On the Mac New task stays in the toolbar on these too (the iPad and iPhone have their own).
        case .followUp(let id): MeetingFollowUpView(noteID: id).id(id).macNewTaskToolbar()
        case .note(let id): NoteEditorScreen(id: id).id(id).macNewTaskToolbar(relatedTasksToggle: true)
        // A task page holds only the pull request's pane: the task is the page.
        case .task(let id): TaskDetailView(id: id, pushed: true).taskPane().macNewTaskToolbar()
        // Pages the sidebar does not list, opened from a button on another page (Onboard Client, New Meeting, Linear).
        case .route(let route): RoutePage(route: route)
        case .account(let id): AccountScreen(id: id).id(id).macNewTaskToolbar()
        case .addAccount(let provider): AddAccountScreen(provider: provider).id(provider).macNewTaskToolbar()
        case .source(let source): SourceScreen(source: source).id(source).macNewTaskToolbar()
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
