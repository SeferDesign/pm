#if os(macOS)
import AppKit
import SwiftUI

extension View {
    /// Says whether any of the window this view is in can be seen: not when it is closed, minimized, hidden with the app, wholly covered
    /// by other windows or on another space, or while the display sleeps or the screen is locked (SwiftUI's `scenePhase` says none of
    /// that on the Mac). Work that only matters to someone looking stops then.
    func onWindowVisibilityChange(_ action: @escaping (Bool) -> Void) -> some View {
        background(WindowVisibilityReader(changed: action).accessibilityHidden(true))
    }
}

private struct WindowVisibilityReader: NSViewRepresentable {
    var changed: (Bool) -> Void

    func makeNSView(context: Context) -> WindowVisibilityView {
        let view = WindowVisibilityView()
        view.changed = changed
        return view
    }

    func updateNSView(_ view: WindowVisibilityView, context: Context) { view.changed = changed }
}

final class WindowVisibilityView: NSView {
    var changed: (Bool) -> Void = { _ in }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        NotificationCenter.default.removeObserver(self, name: NSWindow.didChangeOcclusionStateNotification, object: nil)
        if let window {
            NotificationCenter.default.addObserver(self, selector: #selector(report), name: NSWindow.didChangeOcclusionStateNotification, object: window)
        }
        // After this turn: SwiftUI state cannot be set while the view is being put in its window.
        Task { @MainActor [weak self] in self?.report() }
    }

    @objc private func report() {
        changed(window?.occlusionState.contains(.visible) ?? false)
    }
}
#endif
