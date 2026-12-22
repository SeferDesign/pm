#if os(macOS)
import AppKit
import Testing
@testable import PM

struct FloatingPanelTests {
    /// Ordering in a window that hides with its app unhides the whole app: with pm hidden, the shortcuts must bring up only their own panel.
    @Test @MainActor func panelsDoNotUnhidePM() {
        for panel in [NewTaskPanel.shared, DecidePanel.shared, LauncherPanel.shared, ToastPanel.shared] as [NSPanel] {
            #expect(!panel.canHide)
        }
    }
}
#endif
