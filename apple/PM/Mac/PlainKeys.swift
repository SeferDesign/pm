import SwiftUI

#if os(macOS)

/// Keys with no modifier (↩, 2, R) for the window a view is in. Never while something is being typed, under a sheet or with `enabled` off.
/// Return arrives as "\r". `handle` says whether it used the key.
struct PlainKeys: NSViewRepresentable {
    var enabled: Bool
    var handle: (String) -> Bool

    func makeNSView(context: Context) -> Monitor { Monitor() }

    func updateNSView(_ view: Monitor, context: Context) {
        view.enabled = enabled
        view.handle = handle
    }

    static func dismantleNSView(_ view: Monitor, coordinator: ()) { view.stop() }

    final class Monitor: NSView {
        var enabled = false
        var handle: (String) -> Bool = { _ in false }
        private var monitor: Any?

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            stop()
            guard window != nil else { return }
            monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
                guard let self, self.enabled, !event.isARepeat, let window = self.window, event.window === window, window.attachedSheet == nil,
                      !(window.firstResponder is NSText), event.modifierFlags.isDisjoint(with: [.command, .option, .control]),
                      let key = event.charactersIgnoringModifiers?.lowercased(), self.handle(key) else { return event }
                return nil
            }
        }

        func stop() {
            if let monitor { NSEvent.removeMonitor(monitor) }
            monitor = nil
        }
    }
}
#endif

extension View {
    /// `PlainKeys` behind a view, on the Mac; nothing elsewhere.
    @ViewBuilder func plainKeys(_ enabled: Bool, handle: @escaping (String) -> Bool) -> some View {
        #if os(macOS)
        background(PlainKeys(enabled: enabled, handle: handle))
        #else
        self
        #endif
    }
}
