import SwiftUI
import SeferUI
import SeferBrand

extension View {
    /// New task as a toolbar item on the iPad, where the page has no tab bar (a round Liquid Glass button at the top trailing corner,
    /// floating over the page), with Settings and Sync at the leading end. On the iPhone New task is the separate button after the tab bar
    /// instead (PhoneRoot), and on the Mac it comes with the page's `PageTitle` header, so this does nothing there. Attach it inside the
    /// `NavigationStack` (or split view).
    @ViewBuilder func newTaskToolbar() -> some View {
        #if os(macOS)
        self
        #else
        modifier(NewTaskToolbar())
        #endif
    }

    /// The Launcher (search, the day's agenda, quick actions) as a toolbar item on the iPhone, which has no tab for it. On the iPad and
    /// the Mac the Launcher is a window or a sidebar page, so this does nothing there.
    @ViewBuilder func launcherToolbar() -> some View {
        #if os(macOS)
        self
        #else
        modifier(LauncherToolbar())
        #endif
    }
}

extension View {
    /// "Show sidebar" at the leading end of the iPhone's tab pages, when the window has room for the sidebar (an iPhone Duo opened out
    /// and then hidden it). Nothing on a narrow window, on the iPad or on the Mac.
    @ViewBuilder func sidebarToolbar() -> some View {
        #if os(macOS)
        self
        #else
        modifier(SidebarToolbar())
        #endif
    }
}

extension View {
    /// Sync as a toolbar item on the iPhone, for Today and In Progress. The Mac and the iPad have it in every page's toolbar already
    /// (`newTaskToolbar`), beside Settings.
    @ViewBuilder func syncToolbar() -> some View {
        #if os(macOS)
        self
        #else
        modifier(SyncToolbar())
        #endif
    }
}

extension View {
    /// The button that closes a pane (a task, an event, a pull request), in a header of the pane's own on the Mac: the sidebar icon (the
    /// panel on the right). Esc does the same. Nothing on the iPad, whose pane has its own bar.
    @ViewBuilder func paneToolbar(help: String, shown: Bool = true, escCloses: Bool = true, close: @escaping () -> Void) -> some View {
        #if os(macOS)
        safeAreaInset(edge: .top, spacing: 0) {
            if shown {
                HStack {
                    Spacer()
                    Button(action: close) { HeaderIcon("panel-right") }
                        .buttonStyle(.hoverIcon).keyboardShortcut(escCloses ? .cancelAction : nil).help(help).accessibilityLabel("Close")
                }
                // In line with the page's header beside it.
                .padding(.horizontal, 12).frame(height: PageHeaderMetrics.height).offset(y: -BrandLayout.sheetInset)
            }
        }
        #else
        self
        #endif
    }
}

/// The Settings menu (the Mac's sidebar, the iPad's toolbar): the pages about pm's setup rather than its work, then the app's own settings.
struct SettingsMenu<Label: View>: View {
    var openSettings: () -> Void
    @ViewBuilder var label: Label
    @Environment(AppRouter.self) private var router

    var body: some View {
        Menu {
            Group {
                Section {
                    ForEach(Route.settingsPages) { route in Button(route.title, icon: route.icon) { router.show(route) } }
                }
                Section {
                    Button("App Settings…", icon: "settings", action: openSettings)
                }
            }.menuIcons()
        } label: { label }
        .menuIndicator(.hidden)
        .accessibilityLabel("Settings")
    }
}

/// The sync icon: the same one the whole time, spinning while a sync runs instead of being swapped for a spinner.
struct SyncIcon: View {
    var spinning: Bool
    var size: CGFloat = 20

    var body: some View {
        TimelineView(.animation(paused: !spinning)) { context in
            let turn = context.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1)
            Lucide("refresh-cw-medium", size: size).foregroundStyle(Theme.primary).rotationEffect(.degrees(spinning ? turn * 360 : 0))
        }
    }
}

#if !os(macOS)
private struct SidebarToolbar: ViewModifier {
    @Environment(AppRouter.self) private var router
    @Environment(\.horizontalSizeClass) private var sizeClass

    func body(content: Content) -> some View {
        if sizeClass == .regular && router.usesTabs {
            content.toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { router.sidebarHidden = false } label: { Lucide("panel-left", size: 20).foregroundStyle(Theme.primary) }
                        .accessibilityLabel("Show sidebar")
                }
            }
        } else {
            content
        }
    }
}

private struct SyncToolbar: ViewModifier {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    func body(content: Content) -> some View {
        // On the iPad (regular width) Sync is in every page's toolbar already (`newTaskToolbar`), beside Settings. An open Duo with its
        // sidebar hidden has the iPhone's tabs, so it gets Sync here.
        if router.usesTabs {
            content.toolbar {
                // Search and sync are two buttons, not one pill: a fixed gap keeps the toolbar from drawing them as a group.
                ToolbarSpacer(.fixed, placement: .topBarTrailing)
                ToolbarItem(placement: .topBarTrailing) {
                    // The same icon the whole time: it spins while the sync runs, instead of being swapped for a spinner.
                    Button { Task { await session.sync() } } label: { SyncIcon(spinning: session.isSyncing) }
                    .allowsHitTesting(!session.isSyncing)
                    .accessibilityLabel("Sync")
                }
            }
        } else {
            content
        }
    }
}

private struct NewTaskToolbar: ViewModifier {
    @Environment(AppRouter.self) private var router
    @Environment(AppSession.self) private var session
    @Environment(\.horizontalSizeClass) private var sizeClass

    func body(content: Content) -> some View {
        // The same test RootView uses to choose the iPad layout over the iPhone's.
        if sizeClass == .regular {
            content
                .toolbar {
                    // As on the Mac: Settings and Sync side by side at the leading end, New task at the trailing end.
                    ToolbarItemGroup(placement: .topBarLeading) {
                        SettingsMenu(openSettings: { router.showSettings = true }) { Lucide("settings", size: 20).foregroundStyle(Theme.primary) }
                        Button { Task { await session.sync() } } label: { SyncIcon(spinning: session.isSyncing) }
                            .allowsHitTesting(!session.isSyncing)
                            .accessibilityLabel(session.isSyncing ? "Syncing" : "Sync")
                    }
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { router.startNewTask() } label: { Lucide("plus-bold", size: 20).foregroundStyle(Theme.primary) }
                            .accessibilityLabel("New task")
                    }
                }
                .navigationBarTitleDisplayMode(.inline)
                .toolbarBackgroundVisibility(.hidden, for: .navigationBar)
        } else {
            content
        }
    }
}

private struct LauncherToolbar: ViewModifier {
    @Environment(AppRouter.self) private var router

    func body(content: Content) -> some View {
        if !router.usesTabs {
            content
        } else {
            content
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { router.showLauncher = true } label: { Lucide("search-medium", size: 20).foregroundStyle(Theme.primary) }
                            .accessibilityLabel("Search")
                    }
                }
                .navigationBarTitleDisplayMode(.inline)
                .toolbarBackgroundVisibility(.hidden, for: .navigationBar)
        }
    }
}
#endif
