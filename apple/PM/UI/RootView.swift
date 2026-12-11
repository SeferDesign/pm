import SwiftUI

/// The main window: a Linear-style sidebar, the page, and the open task beside it.
struct RootView: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @Environment(\.scenePhase) private var scenePhase
    #if !os(macOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    #endif

    var body: some View {
        @Bindable var router = router
        Group {
            if session.needsSignIn { SignInView() } else { content(router: router) }
        }
        .task { await session.loadOverview() }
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
        .onOpenURL { router.handle($0) }
        #if !os(macOS)
        .onChange(of: sizeClass, initial: true) { _, size in router.compact = size == .compact }
        .sheet(isPresented: $router.showNewTask, onDismiss: { router.newTaskText = ""; router.newTaskClient = nil; router.newTaskProjectRef = nil }) {
            NewTaskView(clientSlug: router.newTaskClient, projectId: nil, projectRef: router.newTaskProjectRef, prefill: router.newTaskText).environment(session)
        }
        #endif
    }

    /// The Mac and the iPad have room for a sidebar, a page and an open task side by side; the iPhone gets tabs.
    @ViewBuilder private func content(router: AppRouter) -> some View {
        #if os(macOS)
        window(router: router)
        #else
        if sizeClass == .regular { window(router: router) } else { PhoneRoot() }
        #endif
    }

    private func window(router: AppRouter) -> some View {
        NavigationSplitView {
            Sidebar()
                .navigationSplitViewColumnWidth(min: 190, ideal: 220, max: 280)
        } detail: {
            Detail()
        }
        .background(Theme.canvas)
        .overlay(alignment: .bottom) { BannerView().padding(.bottom, 14) }
        .repoChooser()
        .dueDateChooser()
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
            case .notes: page.taskPane()
            // Every other page gets a stack so a task opened as a page is pushed, with the standard Back button.
            default: PageStack { page.taskPane().newTaskToolbar() }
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
        case .inProgress: InProgressScreen()
        case .plan: PlanScreen()
        case .upcoming: UpcomingScreen()
        case .tasks: TasksScreen()
        case .notes: NotesScreen()
        case .changes: ChangesScreen()
        case .onboarding: OnboardingScreen()
        case .sources: SourcesScreen()
        case .linear: LinearScreen()
        case .accounts: AccountsScreen()
        case .projects, .clients: EmptyView()
        }
    }
}

/// The selected task, opened beside the page. Attach it inside a `NavigationStack` (to the root page and to each pushed page), not
/// around it: from a pushed page an outer inspector does not open, and neither does a page laid over the whole stack (on the Mac it is
/// drawn under a pushed project or client). On the iPhone a task is a sheet instead, so this does nothing there. When tasks open as
/// pages (Settings) they are pushed onto the stack (`Destination.task`), so this does nothing then either.
private struct TaskPane: ViewModifier {
    @Environment(AppRouter.self) private var router
    #if !os(macOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    #endif

    func body(content: Content) -> some View {
        #if !os(macOS)
        if sizeClass == .compact || router.taskOpening == .page { content } else { pane(content) }
        #else
        if router.taskOpening == .page { content } else { pane(content) }
        #endif
    }


    private func pane(_ content: Content) -> some View {
        content.inspector(isPresented: Binding(get: { router.selectedTaskID != nil }, set: { if !$0 { router.selectedTaskID = nil } })) {
            if let id = router.selectedTaskID {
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

    #if os(macOS)
    @State private var searchHover = false
    #else
    @State private var showSettings = false
    #endif

    private let workspace: [Route] = [.today, .inProgress, .plan, .upcoming, .tasks, .notes, .projects, .clients, .changes]
    private let system: [Route] = [.onboarding, .sources, .linear, .accounts]

    var body: some View {
        @Bindable var router = router
        VStack(alignment: .leading, spacing: 0) {
            #if os(macOS)
            // Looks like a search field; clicking it opens the launcher, which is where search happens.
            let launcher = ShortcutSettings.shared.shortcut(.launcherInApp)?.display
            Button { LauncherPanel.shared.toggle() } label: {
                HStack(spacing: 6) {
                    Lucide("search", size: 12)
                    Text("Search").font(Theme.small)
                    Spacer()
                    if let launcher { Text(launcher).font(Theme.tiny).foregroundStyle(Theme.tertiary) }
                }
                .foregroundStyle(Theme.secondary)
                .padding(.horizontal, 8).frame(height: 28)
                .background(Theme.canvas, in: RoundedRectangle(cornerRadius: 6))
                .overlay(RoundedRectangle(cornerRadius: 6).fill(searchHover ? Theme.hover : .clear))
                .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.divider, lineWidth: 1))
                .contentShape(Rectangle())
                .onHover { searchHover = $0 }
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 12).padding(.top, 12).padding(.bottom, 4)
            .help("Search and open the launcher (\(launcher ?? "no shortcut"))")
            .accessibilityLabel("Search")
            #else
            Spacer().frame(height: 12)
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Workspace").font(Theme.small.weight(.medium)).foregroundStyle(Theme.tertiary).padding(.horizontal, 14).padding(.vertical, 6)
                    ForEach(workspace) { item(for: $0) }
                    Text("Settings").font(Theme.small.weight(.medium)).foregroundStyle(Theme.tertiary).padding(.horizontal, 14).padding(.top, 14).padding(.bottom, 6)
                    ForEach(system) { item(for: $0) }
                }
                .padding(.horizontal, 8)
            }

            #if os(macOS)
            // Sync is in the window's toolbar; here it is the status of the last one, which a click also starts.
            Button { Task { await session.sync() } } label: {
                TimelineView(.everyMinute) { context in
                    HStack(spacing: 6) {
                        Group {
                            if session.isSyncing { ProgressView().controlSize(.mini).scaleEffect(0.8) } else { Lucide("refresh-cw", size: 10) }
                        }
                        .frame(width: 7)
                        Text(session.isSyncing ? "Syncing…" : SyncStatus.text(session.lastSynced, now: context.date)).font(Theme.tiny)
                        Spacer()
                    }
                    .foregroundStyle(Theme.secondary)
                    .padding(.horizontal, 6).padding(.vertical, 4)
                    .contentShape(Rectangle())
                }
            }
            .buttonStyle(.hover).disabled(session.isSyncing)
            .padding(.horizontal, 8)
            .help("Refresh every source now")
            .accessibilityLabel(session.isSyncing ? "Syncing" : "\(SyncStatus.text(session.lastSynced)). Sync all sources now")
            #else
            Button { Task { await session.sync() } } label: {
                HStack(spacing: 10) {
                    Group {
                        if session.isSyncing { ProgressView().controlSize(.small).scaleEffect(0.7) } else { Lucide("refresh-cw", size: 13 * Theme.scale) }
                    }
                    .frame(width: 20)
                    Text(session.isSyncing ? "Syncing…" : "Sync").font(.system(size: 14 * Theme.scale))
                    Spacer()
                }
                .foregroundStyle(session.isSyncing ? Theme.primary : Theme.secondary)
                .padding(.horizontal, 10).frame(height: 32)
                .contentShape(Rectangle())
            }
            .buttonStyle(.hover).disabled(session.isSyncing)
            .padding(.horizontal, 8)
            .help("Refresh every source now")
            .accessibilityLabel(session.isSyncing ? "Syncing" : "Sync all sources")

            #endif

            HStack(spacing: 6) {
                Circle().fill(session.overviewError != nil ? Theme.danger : session.agentOnline ? Theme.success : Theme.inProgress).frame(width: 7, height: 7)
                Text(session.overviewError != nil ? "API not reachable" : session.agentOnline ? "pm agent online" : "pm agent offline").font(Theme.tiny).foregroundStyle(Theme.secondary)
                Spacer()
                #if !os(macOS)
                Button { showSettings = true } label: { Lucide("settings") }.buttonStyle(.hoverIcon).foregroundStyle(Theme.secondary).accessibilityLabel("Settings")
                #endif
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            .help(session.overviewError ?? "")
        }
        .background(Theme.sidebar)
        #if !os(macOS)
        .sheet(isPresented: $showSettings) {
            NavigationStack {
                SettingsView().environment(session)
                    .navigationTitle("Settings").navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { showSettings = false } } }
            }
        }
        #endif
    }

    private func item(for route: Route) -> some View {
        Button { router.show(route) } label: {
            HStack(spacing: 10) {
                Lucide(route.icon, size: 14 * Theme.scale).frame(width: 20).foregroundStyle(router.route == route ? Theme.primary : Theme.secondary)
                Text(route.title).font(.system(size: 14 * Theme.scale)).foregroundStyle(router.route == route ? Theme.primary : Theme.secondary)
                Spacer()
                if route == .changes, session.unseenChanges > 0 { Text("\(session.unseenChanges)").font(Theme.tiny.weight(.semibold)).foregroundStyle(Theme.accent) }
            }
            .padding(.horizontal, 10).frame(height: 32)
            .contentShape(Rectangle())
        }
        // Selected is the darker fill; the others light up under the pointer.
        .buttonStyle(SidebarItemStyle(selected: router.route == route))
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
            HStack(spacing: 8) {
                Lucide(banner.kind == .failure ? "triangle-alert" : banner.kind == .success ? "circle-check" : "hourglass")
                    .foregroundStyle(banner.kind == .failure ? Theme.danger : banner.kind == .success ? Theme.success : Theme.inProgress)
                Text(banner.text).font(Theme.body).lineLimit(3)
                if let action = banner.action {
                    Button(action.label) { session.banner = nil; action.perform() }.buttonStyle(.quiet)
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.divider))
            .shadow(color: .black.opacity(0.2), radius: 12, y: 4)
            .frame(maxWidth: 520)
            .transition(.move(edge: .bottom).combined(with: .opacity))
            .onTapGesture { session.banner = nil }
            .accessibilityElement(children: .combine)
        }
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
        case .note(let id): NoteEditorScreen(id: id).macNewTaskToolbar()
        case .task(let id): TaskDetailView(id: id, pushed: true).macNewTaskToolbar()
        // Only the iPhone's More tab pushes these, and it shows them itself.
        case .route: EmptyView()
        }
    }
}
