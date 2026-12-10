import SwiftUI

/// The main window: a Linear-style sidebar, the page, and the open task beside it.
struct RootView: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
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
        .onOpenURL { router.handle($0) }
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
        @Bindable var router = router
        return NavigationSplitView {
            Sidebar()
                .navigationSplitViewColumnWidth(min: 190, ideal: 220, max: 280)
        } detail: {
            Detail()
                .inspector(isPresented: Binding(get: { router.selectedTaskID != nil }, set: { if !$0 { router.selectedTaskID = nil } })) {
                    if let id = router.selectedTaskID {
                        TaskDetailView(id: id).inspectorColumnWidth(min: 320, ideal: 400, max: 560)
                    }
                }
        }
        .background(Theme.canvas)
        .overlay(alignment: .bottom) { BannerView().padding(.bottom, 14) }
    }
}

private struct Detail: View {
    @Environment(AppRouter.self) private var router

    var body: some View {
        Group {
            switch router.route {
            case .inProgress: InProgressScreen()
            case .plan: PlanScreen()
            case .upcoming: UpcomingScreen()
            case .tasks: TasksScreen()
            case .projects: ProjectsScreen()
            case .clients: ClientsScreen()
            case .changes: ChangesScreen()
            case .onboarding: OnboardingScreen()
            case .sources: SourcesScreen()
            case .accounts: AccountsScreen()
            }
        }
        .background(Theme.canvas)
    }
}

private struct Sidebar: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @Environment(\.colorScheme) private var colorScheme

    #if !os(macOS)
    @State private var showSettings = false
    #endif

    private let workspace: [Route] = [.inProgress, .plan, .upcoming, .tasks, .projects, .clients, .changes]
    private let system: [Route] = [.onboarding, .sources, .accounts]

    /// The black PM square; white in dark mode so it stays visible, as in the web app.
    @ViewBuilder private var logo: some View {
        let image = Image("PMLogo").resizable().frame(width: 22, height: 22).clipShape(RoundedRectangle(cornerRadius: 5))
        if colorScheme == .dark { image.colorInvert() } else { image }
    }

    var body: some View {
        @Bindable var router = router
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                logo
                Spacer()
                #if os(macOS)
                Button { LauncherPanel.shared.toggle() } label: { Image(systemName: "magnifyingglass") }
                    .buttonStyle(.plain).foregroundStyle(Theme.secondary).help("Open the launcher (⌃⌥Space)")
                #endif
            }
            .padding(.horizontal, 14).padding(.top, 12).padding(.bottom, 10)

            ScrollView {
                VStack(alignment: .leading, spacing: 1) {
                    Text("Workspace").font(Theme.tiny.weight(.medium)).foregroundStyle(Theme.tertiary).padding(.horizontal, 14).padding(.vertical, 6)
                    ForEach(workspace) { item(for: $0) }
                    Text("Settings").font(Theme.tiny.weight(.medium)).foregroundStyle(Theme.tertiary).padding(.horizontal, 14).padding(.top, 14).padding(.bottom, 6)
                    ForEach(system) { item(for: $0) }
                }
                .padding(.horizontal, 8)
            }

            Button { Task { await session.sync() } } label: {
                HStack(spacing: 9) {
                    Group {
                        if session.isSyncing { ProgressView().controlSize(.small).scaleEffect(0.7) } else { Image(systemName: "arrow.triangle.2.circlepath").font(.system(size: 12)) }
                    }
                    .frame(width: 16)
                    Text(session.isSyncing ? "Syncing…" : "Sync").font(Theme.body)
                    Spacer()
                }
                .foregroundStyle(session.isSyncing ? Theme.primary : Theme.secondary)
                .padding(.horizontal, 8).frame(height: 28)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).disabled(session.isSyncing)
            .padding(.horizontal, 8)
            .help("Refresh every source now")
            .accessibilityLabel(session.isSyncing ? "Syncing" : "Sync all sources")

            HStack(spacing: 6) {
                Circle().fill(session.overviewError != nil ? Theme.danger : session.agentOnline ? Theme.success : Theme.inProgress).frame(width: 7, height: 7)
                Text(session.overviewError != nil ? "API not reachable" : session.agentOnline ? "pm agent online" : "pm agent offline").font(Theme.tiny).foregroundStyle(Theme.secondary)
                Spacer()
                #if !os(macOS)
                Button { showSettings = true } label: { Image(systemName: "gearshape") }.buttonStyle(.plain).foregroundStyle(Theme.secondary).accessibilityLabel("Settings")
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
            HStack(spacing: 9) {
                Image(systemName: route.systemImage).font(.system(size: 12)).frame(width: 16).foregroundStyle(router.route == route ? Theme.primary : Theme.secondary)
                Text(route.title).font(Theme.body).foregroundStyle(router.route == route ? Theme.primary : Theme.secondary)
                Spacer()
                if route == .changes, session.unseenChanges > 0 { Text("\(session.unseenChanges)").font(Theme.tiny.weight(.semibold)).foregroundStyle(Theme.accent) }
            }
            .padding(.horizontal, 8).frame(height: 28)
            .background(router.route == route ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: 6))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

struct BannerView: View {
    @Environment(AppSession.self) private var session

    var body: some View {
        if let banner = session.banner {
            HStack(spacing: 8) {
                Image(systemName: banner.kind == .failure ? "exclamationmark.triangle.fill" : banner.kind == .success ? "checkmark.circle.fill" : "hourglass")
                    .foregroundStyle(banner.kind == .failure ? Theme.danger : banner.kind == .success ? Theme.success : Theme.secondary)
                Text(banner.text).font(Theme.body).lineLimit(3)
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
