import SwiftUI

extension View {
    /// New task as a toolbar item: iOS 26 draws it as a round glass button at the top trailing corner, floating over the page, the
    /// same on the iPhone, the iPad and the Duo. Attach it inside the `NavigationStack` (or split view) the page sits in. The Mac
    /// has its own New task button and shortcut, so there it does nothing.
    /// From a client's or a project's page, `clientSlug` and `projectRef` (client/project) are what the form starts on.
    @ViewBuilder func newTaskToolbar(clientSlug: String? = nil, projectRef: String? = nil) -> some View {
        #if os(macOS)
        self
        #else
        modifier(NewTaskToolbar(clientSlug: clientSlug, projectRef: projectRef))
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
            Lucide("refresh-cw", size: 18).rotationEffect(.degrees(spinning ? turn * 360 : 0))
        }
    }
}

private struct NewTaskToolbar: ViewModifier {
    @Environment(AppRouter.self) private var router
    var clientSlug: String?
    var projectRef: String?

    func body(content: Content) -> some View {
        content
            .toolbar {
                // On the Duo, New task is the separate button after the tab bar (PhoneRoot). That one cannot know which project or
                // client page is open, so those two pages keep the toolbar item there too.
                if !Platform.isDuo || clientSlug != nil {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { router.startNewTask(clientSlug: clientSlug, projectRef: projectRef) } label: { Lucide("plus-bold", size: 18) }
                            .accessibilityLabel("New task")
                    }
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackgroundVisibility(.hidden, for: .navigationBar)
    }
}
#endif
