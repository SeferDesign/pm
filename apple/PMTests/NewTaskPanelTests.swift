#if os(macOS)
import AppKit
import Testing
@testable import PM

struct NewTaskPanelTests {
    /// Like the launcher, the New task window has no title bar and takes the keyboard without making pm the app in front, so the shortcut
    /// leaves the other app where it is and pm's main window stays behind.
    @Test @MainActor func isABorderlessPanelThatDoesNotActivatePM() {
        let panel = NewTaskPanel.shared
        #expect(panel.styleMask.contains(.nonactivatingPanel))
        #expect(panel.styleMask.contains(.borderless))
        #expect(!panel.styleMask.contains(.titled))
        #expect(panel.canBecomeKey)
        #expect(panel.isFloatingPanel)
    }
}
#endif
