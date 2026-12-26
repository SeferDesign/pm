import SwiftUI
import SeferBrand

extension View {
    /// New task as a toolbar item on the iPad, where the page has no tab bar (a round Liquid Glass button at the top trailing corner,
    /// floating over the page), with Settings and Sync at the leading end. On the iPhone New task is the separate button after the tab bar instead (PhoneRoot), so this does
    /// nothing there. On the Mac it is a button at the trailing end of the window's toolbar, opposite the Back button, so New task is
    /// always one click away (and ⌘N), with Settings and Sync at the leading end. Attach it inside the `NavigationStack` (or split view).
    @ViewBuilder func newTaskToolbar(centered: Bool = false) -> some View {
        #if os(macOS)
        modifier(MacNewTaskToolbar(leadingOnly: centered))
        #else
        modifier(NewTaskToolbar())
        #endif
    }

    /// New task in the Mac's toolbar, for the pages pushed onto a stack that have none of their own. `relatedTasksToggle` adds the button
    /// that shows and hides a note's right-hand sidebar, after New task and apart from it.
    @ViewBuilder func macNewTaskToolbar(relatedTasksToggle: Bool = false) -> some View {
        #if os(macOS)
        modifier(MacNewTaskToolbar(relatedTasksToggle: relatedTasksToggle))
        #else
        self
        #endif
    }

    /// On the Mac, the pages that centre their own controls in the window's toolbar (Today, Plan, Upcoming: `.principal`) take Search and
    /// New task from here instead of `newTaskToolbar`, which then draws only Settings and Sync. The toolbar lays items out in the order they
    /// are declared, the page's last, so Search and New task would otherwise end up to the left of those controls; declared here, inside the
    /// page and before its own `.toolbar`, they come after them, at the trailing end. Attach it to the page's content, before `.toolbar`.
    /// `actions` are the page's own that belong at that end too, before Search.
    @ViewBuilder func macTrailingToolbar(actions: AnyView? = nil) -> some View {
        #if os(macOS)
        modifier(MacTrailingToolbar(actions: actions))
        #else
        self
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
    /// The button that closes a pane (a task, an event, a pull request) in the Mac's window toolbar: the sidebar icon (the panel on the
    /// right) and nothing else, last in the toolbar and a gap after Search and New task so it is not drawn as one of their group.
    /// Esc does the same. Nothing on the iPad, whose pane has its own bar.
    @ViewBuilder func paneToolbar(help: String, shown: Bool = true, escCloses: Bool = true, close: @escaping () -> Void) -> some View {
        #if os(macOS)
        toolbar {
            if shown {
                ToolbarSpacer(.fixed, placement: .primaryAction)
                ToolbarItem(placement: .primaryAction) {
                    Button(action: close) { Lucide("panel-right", size: 16) }
                        .keyboardShortcut(escCloses ? .cancelAction : nil).help(help).accessibilityLabel("Close")
                }
            }
        }
        #else
        self
        #endif
    }
}

#if os(macOS)
/// The window toolbar on the Mac, on every page: Settings and Sync at the leading end (beside the Back button, when there is one) and
/// Search (the launcher) and New task at the trailing end. A page with controls of its own in the middle (`macTrailingToolbar`) draws
/// the trailing buttons itself, and `leadingOnly` leaves them out here.
private struct MacNewTaskToolbar: ViewModifier {
    var relatedTasksToggle = false
    var leadingOnly = false
    @Environment(AppRouter.self) private var router
    @Environment(AppSession.self) private var session
    @Environment(\.openSettings) private var openSettings
    /// Whether a note's right-hand sidebar is shown (the same setting the sidebar reads).
    @AppStorage("noteTasksSidebar") private var sidebarShown = true

    func body(content: Content) -> some View {
        content.toolbar {
            // On a pushed page the system's Back button comes first: a gap keeps it a button of its own, apart from Settings and Sync.
            if !router.path.isEmpty { ToolbarSpacer(.fixed, placement: .navigation) }
            ToolbarItemGroup(placement: .navigation) {
                SettingsMenu(openSettings: { openSettings() }) { Lucide("settings", size: 16) }
                    .help("Settings")
                Button { Task { await session.sync() } } label: { SyncIcon(spinning: session.isSyncing, size: 16) }
                    .allowsHitTesting(!session.isSyncing)
                    .help("Refresh every source now (\(ShortcutSettings.shared.shortcut(.syncInApp)?.display ?? "no shortcut"))")
                    .accessibilityLabel(session.isSyncing ? "Syncing" : "Sync")
            }
            if !leadingOnly { trailingItems }
            // The sidebar toggle is its own button, a gap after New task.
            if relatedTasksToggle && router.noteHasTasks {
                ToolbarSpacer(.fixed, placement: .automatic)
                ToolbarItem(placement: .automatic) {
                    Button { sidebarShown.toggle() } label: { Lucide("panel-right", size: 16) }
                        .help(sidebarShown ? "Hide the related tasks" : "Show the related tasks")
                        .accessibilityLabel("Related tasks")
                }
            }
        }
    }

    @ToolbarContentBuilder private var trailingItems: some ToolbarContent {
        MacTrailingItems.content(router: router)
    }
}

/// Search and New task at the trailing end of the window's toolbar (see `macTrailingToolbar`).
private struct MacTrailingToolbar: ViewModifier {
    var actions: AnyView?
    @Environment(AppRouter.self) private var router

    func body(content: Content) -> some View {
        content.toolbar { MacTrailingItems.content(router: router, actions: actions) }
    }
}

private enum MacTrailingItems {
    @ToolbarContentBuilder static func content(router: AppRouter, actions: AnyView? = nil) -> some ToolbarContent {
        // The spacer pushes the page's own actions, Search and New task to the trailing end.
        ToolbarSpacer(.flexible, placement: .automatic)
        if let actions {
            ToolbarItem(placement: .automatic) { actions }
            ToolbarSpacer(.fixed, placement: .automatic)
        }
        ToolbarItem(placement: .automatic) {
            Button { LauncherPanel.shared.toggle() } label: { Lucide("search", size: 16) }
                .help("Search, plan and run commands (\(ShortcutSettings.shared.shortcut(.launcherInApp)?.display ?? "no shortcut"))")
                .accessibilityLabel("Search")
        }
        ToolbarSpacer(.fixed, placement: .automatic)
        ToolbarItem(placement: .automatic) {
            Button { router.startNewTask() } label: { Lucide("plus-bold", size: 16) }
                .help("New task (\(ShortcutSettings.shared.shortcut(.newTaskInApp)?.display ?? "no shortcut"))")
                .accessibilityLabel("New task")
        }
    }
}
#endif

/// The toolbar's Settings (Mac and iPad): the pages about pm's setup rather than its work, then the app's own settings.
private struct SettingsMenu<Label: View>: View {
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
private struct SyncIcon: View {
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
