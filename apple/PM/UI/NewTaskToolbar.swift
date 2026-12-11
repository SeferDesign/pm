import SwiftUI

extension View {
    /// New task as a toolbar item on the iPad, where the page has no tab bar (a round Liquid Glass button at the top trailing corner,
    /// floating over the page). On the iPhone New task is the separate button after the tab bar instead (PhoneRoot), so this does
    /// nothing there; the Mac has its own New task button and shortcut. Attach it inside the `NavigationStack` (or split view).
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
    /// Sync as a toolbar item, for the pages that had a Sync button (Today, In Progress). The Mac keeps the button on the page and in
    /// the sidebar.
    @ViewBuilder func syncToolbar() -> some View {
        #if os(macOS)
        self
        #else
        modifier(SyncToolbar())
        #endif
    }
}

#if !os(macOS)
private struct SyncToolbar: ViewModifier {
    @Environment(AppSession.self) private var session

    func body(content: Content) -> some View {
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
    }
}

private struct SyncIcon: View {
    var spinning: Bool

    var body: some View {
        TimelineView(.animation(paused: !spinning)) { context in
            let turn = context.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1)
            Lucide("refresh-cw-medium", size: 20).foregroundStyle(Theme.primary).rotationEffect(.degrees(spinning ? turn * 360 : 0))
        }
    }
}

private struct NewTaskToolbar: ViewModifier {
    @Environment(AppRouter.self) private var router
    @Environment(\.horizontalSizeClass) private var sizeClass

    func body(content: Content) -> some View {
        // The same test RootView uses to choose the iPad layout over the iPhone's.
        if sizeClass == .regular {
            content
                .toolbar {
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
    @Environment(\.horizontalSizeClass) private var sizeClass

    func body(content: Content) -> some View {
        if sizeClass == .regular {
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
