import SwiftUI

/// The main window: a Linear-style sidebar, the page, and the open task beside it.
struct RootView: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @Environment(\.scenePhase) private var scenePhase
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
        .task {
            // Keep the sidebar's counts and the agent light fresh.
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(60))
                await session.loadOverview()
            }
        }
        // On screen, ask the server often whether anything changed (and coming back to the app asks straight away).
        .task(id: scenePhase) { await session.watchChanges(active: scenePhase == .active) }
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
        .overlay { LightboxOverlay() }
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
        .sheet(isPresented: $router.showNewTask, onDismiss: { router.newTaskText = ""; router.newTaskTitle = ""; router.newTaskClient = nil; router.newTaskProjectRef = nil; router.newTaskProjectId = nil }) {
            NewTaskView(clientSlug: router.newTaskClient, projectId: router.newTaskProjectId, projectRef: router.newTaskProjectRef, prefill: router.newTaskText, prefillTitle: router.newTaskTitle).environment(session)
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
        .updateSwitchAlert()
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
            default: PageStack { page.taskPane().newTaskToolbar(centered: [.today, .plan, .upcoming].contains(router.route)) }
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
        case .sources: SourcesScreen()
        case .accounts: AccountsScreen()
        case .linear: LinearScreen()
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

    private let work = Route.work
    private let routine = Route.routine
    private let library = Route.library
    private let system = Route.system
    /// The sections folded away, saved with the person (at the server, so the web app and every device of theirs agree).
    @State private var folded: Set<String> = []

    private nonisolated struct Preferences: Decodable, Sendable { var collapsedSections: [String] }

    var body: some View {
        @Bindable var router = router
        VStack(alignment: .leading, spacing: 0) {
            // On the Mac Search (the launcher) is in the window's toolbar.
            #if !os(macOS)
            SidebarSearchField()
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 2) {
                    section("work", "Focus", work, first: true)
                    section("routine", "Plan and Review", routine)
                    section("library", "Browse", library)
                    section("system", "Connect", system)
                }
                .padding(.horizontal, 8)
            }

            #if os(macOS)
            CallRecordingPanel()
            #endif
            SyncStatusButton().padding(.horizontal, 8)
            UpdateAvailableButton().padding(.horizontal, 8)
            ReadOnlyLine().padding(.horizontal, 8)

            // Only said when something is wrong: nothing shows while the API is reachable and pm agent is online (or before the first read).
            if session.overviewError != nil || (session.overview != nil && !session.agentOnline) {
                HStack(spacing: 6) {
                    Circle().fill(session.overviewError != nil ? Theme.danger : Theme.inProgress).frame(width: 7, height: 7)
                    Text(session.overviewError != nil ? "API not reachable" : "pm agent offline").font(Theme.tiny).foregroundStyle(Theme.secondary)
                    Spacer()
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
                .help(session.overviewError ?? "")
            } else {
                Color.clear.frame(height: 8)
            }
        }
        .background(Theme.sidebar)
        .task(id: session.revision) {
            if let saved: Preferences = try? await session.get("/preferences") { folded = Set(saved.collapsedSections) }
        }
        #if os(macOS)
        // The window opens with nothing in the sidebar focused (no ring on Today, Search or Sync): rows are clicked, not tabbed to.
        .focusable(false)
        .focusEffectDisabled()
        #endif
    }

    /// A section's name, which folds it away (and brings it back), and its pages.
    @ViewBuilder private func section(_ id: String, _ title: String, _ routes: [Route], first: Bool = false) -> some View {
        let isFolded = folded.contains(id)
        Button { fold(id) } label: {
            HStack(spacing: 4) {
                Text(title).font(Theme.small.weight(.medium)).foregroundStyle(Theme.tertiary)
                Lucide(isFolded ? "chevron-right" : "chevron-down", size: 10 * Theme.scale).foregroundStyle(Theme.tertiary)
                Spacer()
            }
            .padding(.horizontal, 18).padding(.top, first ? 8 : 18).padding(.bottom, 5)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(title), \(isFolded ? "hidden" : "shown")")
        .accessibilityHint(isFolded ? "Shows the pages" : "Hides the pages")
        if !isFolded { ForEach(routes) { item(for: $0) } }
    }

    private func fold(_ id: String) {
        let before = folded
        if folded.contains(id) { folded.remove(id) } else { folded.insert(id) }
        let sections = folded.sorted()
        Task {
            do {
                let _: Preferences = try await session.client().send("PATCH", "/preferences", body: ["collapsed_sections": sections])
            } catch {
                folded = before
            }
        }
    }

    private func item(for route: Route) -> some View {
        let selected = router.route.sidebarItem == route
        // Needs Me is always listed; it is greyed (and still opens) while nothing needs you.
        let quiet = route == .attention && !session.needsAttention
        return Button { router.show(route) } label: {
            HStack(spacing: 10) {
                Lucide(route.icon, size: 16 * Theme.scale).frame(width: 20).foregroundStyle(selected ? Theme.primary : quiet ? Theme.tertiary.opacity(0.6) : Theme.tertiary)
                Text(route.title).font(.system(size: 13.5 * Theme.scale, weight: selected ? .medium : .regular)).foregroundStyle(selected ? Theme.primary : quiet ? Theme.tertiary : Theme.secondary)
                    .lineLimit(1).minimumScaleFactor(0.8)
                Spacer(minLength: 4)
                if route == .attention, session.attention.count > 0 {
                    Text("\(session.attention.count)").font(.system(size: 11 * Theme.scale, weight: .medium)).monospacedDigit().foregroundStyle(.white)
                        .padding(.horizontal, 5).padding(.vertical, 1).background(Theme.danger, in: Capsule())
                        .accessibilityLabel("\(session.attention.count) \(session.attention.count == 1 ? "needs" : "need") you")
                }
            }
            .padding(.horizontal, 10).frame(height: Theme.touchHeight)
            .contentShape(Rectangle())
        }
        // Selected is the darker fill with a darker icon; the others light up under the pointer.
        .buttonStyle(SidebarItemStyle(selected: selected))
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
            .background(Theme.canvas, in: RoundedRectangle(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).fill(hovering ? Theme.hover : .clear))
            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.divider, lineWidth: 1))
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

/// What build this is, at the bottom of the sidebar (More on the iPhone): "Update available: 2026.12.092" when it is a release older than
/// the newest one, "Dev build dev-1a2b3c4" for a build made from a checkout, else "Release 2026.12.092". With pm's repository set in
/// Settings, installing has pm agent update from it (check out main, pull, install: `make install-mac`, or `make install-iphone` from an
/// iPhone or iPad); without one it opens the release on GitHub. A development build asks first, since it is never the release.
struct UpdateAvailableButton: View {
    @Environment(AppSession.self) private var session

    var body: some View {
        switch session.buildStatus {
        case .behind(let release):
            UpdateAvailableLine(release: release, fromRepo: session.updatesFromRepo, updating: session.updating) { Task { await session.installUpdate() } }
        case .development(let release):
            DevelopmentBuildLine(release: release, fromRepo: session.updatesFromRepo, updating: session.updating) { Task { await session.installUpdate() } }
        case .current, .unknown:
            BuildLabelLine()
        }
    }
}

/// "Release 2026.12.092" or "Dev build dev-1a2b3c4": which kind of build this is, when there is nothing to install. A click asks the
/// server to look for a newer release now (SDC-260), instead of waiting for its next read; the test build has nothing to update.
struct BuildLabelLine: View {
    @Environment(AppSession.self) private var session

    private var label: some View {
        HStack(spacing: 6) {
            // The test build says so, in the warning color, so it is never taken for the live app.
            Group {
                if session.checkingForUpdate { ProgressView().controlSize(.mini).scaleEffect(0.8) }
                else { Lucide(AppEnvironment.isTest ? "flask-conical" : BuildStatus.isDevelopment(BuildStatus.running) ? "code-xml" : "package", size: 10 * Theme.scale) }
            }
            .frame(width: 7 * Theme.scale)
            Text(AppEnvironment.isTest ? "Test" + (BuildStatus.branch.map { " · \($0)" } ?? " environment") : session.checkingForUpdate ? "Checking for updates…" : BuildStatus.runningLabel)
                .font(Theme.tiny).lineLimit(1).truncationMode(.middle)
            Spacer()
        }
        .foregroundStyle(AppEnvironment.isTest ? Theme.inProgress : Theme.tertiary)
        .padding(.horizontal, 6).padding(.vertical, 4)
    }

    var body: some View {
        if AppEnvironment.isTest {
            label
                .help("This is the test build, on the local stack, not your live pm. \(BuildStatus.runningLabel)")
                .accessibilityElement(children: .combine)
        } else {
            Button { Task { await session.checkForUpdate() } } label: { label.contentShape(Rectangle()) }
                .buttonStyle(.hover)
                .disabled(session.checkingForUpdate)
                .help("\(BuildStatus.runningLabel). Click to check for a newer release")
                .accessibilityLabel("\(BuildStatus.runningLabel). Checks for a newer release")
        }
    }
}

/// Said when the server holds demo data (the local stack's default: made-up work, no accounts), or only reads from the sources: a change
/// here stays in pm and is never sent to GitHub, ClickUp, Linear or Google, so nothing there is touched.
struct ReadOnlyLine: View {
    @Environment(AppSession.self) private var session

    var body: some View {
        if session.sourcesReadOnly {
            HStack(spacing: 6) {
                Lucide(session.demoData ? "flask-conical" : "lock", size: 10 * Theme.scale).frame(width: 7 * Theme.scale)
                Text(session.demoData ? "Demo data" : "Read-only sources").font(Theme.tiny)
                Spacer()
            }
            .foregroundStyle(Theme.tertiary)
            .padding(.horizontal, 6).padding(.vertical, 4)
            .help(session.demoData ? "This server holds made-up demo data and is not connected to GitHub, ClickUp, Linear or Google." : "This server reads from GitHub, ClickUp, Linear and Google but changes nothing there.")
            .accessibilityElement(children: .combine)
        }
    }
}

/// "Dev build dev-1a2b3c4". It is never the newest release, so with one known a tap offers to install it (the same update as "Update
/// available"); with none known it is only a label.
struct DevelopmentBuildLine: View {
    var release: LatestRelease?
    var fromRepo = false
    var updating = false
    var install: () -> Void
    @State private var asking = false

    var body: some View {
        if let release {
            Button { asking = true } label: {
                HStack(spacing: 6) {
                    Group {
                        if updating { ProgressView().controlSize(.mini).scaleEffect(0.8) } else { Lucide("code-xml", size: 10 * Theme.scale) }
                    }
                    .frame(width: 7 * Theme.scale)
                    Text(updating ? "Updating…" : BuildStatus.runningLabel).font(Theme.tiny).lineLimit(1).truncationMode(.middle)
                    Spacer()
                    if !updating { Lucide("download", size: 10 * Theme.scale).foregroundStyle(Theme.tertiary) }
                }
                .foregroundStyle(Theme.secondary)
                .padding(.horizontal, 6).padding(.vertical, 4)
                .contentShape(Rectangle())
            }
            .buttonStyle(.hover)
            .disabled(updating)
            .help("This is a development build. Install the newest release, \(release.version)")
            .accessibilityLabel(updating ? "Updating" : "\(BuildStatus.runningLabel). Offers to install the newest release, \(release.version)")
            .confirmationDialog("Install release \(release.version)?", isPresented: $asking, titleVisibility: .visible) {
                Button(fromRepo ? "Install \(release.version)" : "Open \(release.version) on GitHub") { install() }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text(fromRepo
                     ? "You have a development build (\(BuildStatus.running)). pm agent will check out main in your pm repository, pull, and install the release over it."
                     : "You have a development build (\(BuildStatus.running)). The release page opens in your browser. Set your pm repository in Settings to install it from here.")
            }
        } else {
            BuildLabelLine()
        }
    }
}

struct UpdateAvailableLine: View {
    var release: LatestRelease
    /// Whether a tap installs from pm's repository (else it opens the release).
    var fromRepo = false
    var updating = false
    /// What a tap does; the release opens when there is nothing else.
    var perform: (() -> Void)?

    var body: some View {
        if let link = release.link {
            Button { if let perform { perform() } else { Platform.open(link) } } label: {
                HStack(spacing: 6) {
                    Group {
                        if updating { ProgressView().controlSize(.mini).scaleEffect(0.8) } else { Lucide("download", size: 10 * Theme.scale) }
                    }
                    .frame(width: 7 * Theme.scale)
                    Text(updating ? "Updating…" : "Update available: \(release.version)").font(Theme.tiny)
                    Spacer()
                }
                .foregroundStyle(Theme.inProgress)
                .padding(.horizontal, 6).padding(.vertical, 4)
                .contentShape(Rectangle())
            }
            .buttonStyle(.hover)
            .disabled(updating)
            .help(fromRepo ? "You have \(BuildStatus.running). Update to \(release.version) from your pm repository" : "You have \(BuildStatus.running). Open \(release.version) on GitHub")
            .accessibilityLabel(updating ? "Updating" : "Update available, \(release.version). You have \(BuildStatus.running). \(fromRepo ? "Updates from your pm repository" : "Opens the release on GitHub")")
        }
    }
}

/// "Last synced 5 minutes ago" (or "Syncing…"): the status of the last sync, which a click also starts. The Sync button itself is in
/// the window's toolbar.
struct SyncStatusButton: View {
    @Environment(AppSession.self) private var session

    var body: some View {
        Button { Task { await session.sync() } } label: {
            TimelineView(.everyMinute) { context in
                HStack(spacing: 6) {
                    Group {
                        if session.isSyncing { ProgressView().controlSize(.mini).scaleEffect(0.8) } else { Lucide("refresh-cw", size: 10 * Theme.scale) }
                    }
                    .frame(width: 7 * Theme.scale)
                    Text(session.isSyncing ? "Syncing…" : SyncStatus.text(session.lastSynced, now: context.date)).font(Theme.tiny)
                    Spacer()
                }
                .foregroundStyle(Theme.secondary)
                .padding(.horizontal, 6).padding(.vertical, 4)
                .contentShape(Rectangle())
            }
        }
        .buttonStyle(.hover).disabled(session.isSyncing)
        .help("Refresh every source now")
        .accessibilityLabel(session.isSyncing ? "Syncing" : "\(SyncStatus.text(session.lastSynced)). Sync all sources now")
    }
}

/// A sidebar row: filled when it is the page open, and lit under the pointer when it is not.
private struct SidebarItemStyle: ButtonStyle {
    var selected: Bool

    func makeBody(configuration: Configuration) -> some View {
        Lit(configuration: configuration, selected: selected)
    }

    private struct Lit: View {
        var configuration: ButtonStyleConfiguration
        var selected: Bool
        @State private var hovering = false

        var body: some View {
            configuration.label
                .background(selected || configuration.isPressed ? Theme.selected : hovering ? Theme.hover : .clear, in: RoundedRectangle(cornerRadius: 6))
                .onHover { hovering = $0 }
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

    var body: some View {
        HStack(spacing: 8) {
            Lucide(kind == .failure ? "triangle-alert" : kind == .success ? "circle-check" : "hourglass")
                .foregroundStyle(kind == .failure ? Theme.danger : kind == .success ? Theme.success : Theme.inProgress)
            Text(text).font(Theme.body).lineLimit(3).fixedSize(horizontal: false, vertical: true)
            if let action {
                Button(action.label) { dismiss(); action.perform() }.buttonStyle(.quiet)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.divider))
        .shadow(color: .black.opacity(0.2), radius: 12, y: 4)
        .frame(maxWidth: 520)
        .onTapGesture { dismiss() }
        .accessibilityElement(children: .combine)
    }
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
        case .linear: LinearScreen()
        default: EmptyView()
        }
    }
}
