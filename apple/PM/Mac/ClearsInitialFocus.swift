#if os(macOS)
import AppKit
import SwiftUI

/// The main window opens with nothing focused. Without this, once the sidebar's rows are left out of keyboard focus (`Sidebar`), the system hands it
/// to the first control left, the sidebar toggle in the toolbar, and outlines it. Rows and buttons are clicked here, not tabbed to; the keyboard
/// still reaches them (Tab, or Full Keyboard Access) as soon as it is used.
struct ClearsInitialFocus: NSViewRepresentable {
    func makeNSView(context: Context) -> NSView { Anchor() }
    func updateNSView(_ view: NSView, context: Context) {}

    private final class Anchor: NSView {
        private var cleared = false

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            guard let window, !cleared else { return }
            cleared = true
            // The window hands focus out a moment after it appears, so look again a few times as it settles.
            for delay in [0.0, 0.1, 0.3, 0.6] {
                DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak window] in
                    guard let window, window.isVisible else { return }
                    // A field being typed in keeps its focus.
                    if window.firstResponder is NSText { return }
                    window.makeFirstResponder(nil)
                }
            }
        }
    }
}
#endif
