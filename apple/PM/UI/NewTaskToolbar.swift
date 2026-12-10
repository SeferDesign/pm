import SwiftUI

extension View {
    /// New task as a toolbar item: iOS 26 draws it as a round glass button at the top trailing corner, floating over the page, the
    /// same on the iPhone, the iPad and the Duo. Attach it inside the `NavigationStack` (or split view) the page sits in. The Mac
    /// has its own New task button and shortcut, so there it does nothing.
    @ViewBuilder func newTaskToolbar() -> some View {
        #if os(macOS)
        self
        #else
        modifier(NewTaskToolbar())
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
                Button { Task { await session.sync() } } label: {
                    if session.isSyncing { ProgressView().controlSize(.small) } else { Lucide("refresh-cw", size: 18) }
                }
                .disabled(session.isSyncing)
                .accessibilityLabel("Sync")
            }
        }
    }
}

private struct NewTaskToolbar: ViewModifier {
    @Environment(AppRouter.self) private var router

    func body(content: Content) -> some View {
        content
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { router.startNewTask() } label: { Lucide("plus-bold", size: 18) }
                        .accessibilityLabel("New task")
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackgroundVisibility(.hidden, for: .navigationBar)
    }
}
#endif
