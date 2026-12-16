#if os(macOS)
import AppKit
import SwiftUI

/// The launcher's window: a borderless panel that floats above other apps, takes the keyboard, and goes away when you click
/// elsewhere or press Escape.
final class LauncherPanel: NSPanel {
    static let shared = LauncherPanel()

    private let model = LauncherModel()

    private init() {
        super.init(contentRect: NSRect(x: 0, y: 0, width: 680, height: 460),
                   styleMask: [.borderless, .nonactivatingPanel, .fullSizeContentView],
                   backing: .buffered, defer: true)
        isFloatingPanel = true
        level = .floating
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        hidesOnDeactivate = false
        isMovableByWindowBackground = false
        contentView = NSHostingView(rootView: LauncherView(model: model, close: { [weak self] in self?.close() })
            .environment(Shared.session).environment(Shared.router).softFocus())
    }

    override var canBecomeKey: Bool { true }

    override func resignKey() {
        super.resignKey()
        close()
    }

    override func cancelOperation(_ sender: Any?) { close() }

    func toggle() {
        isVisible ? close() : show()
    }

    func show() {
        let screen = NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main
        if let frame = screen?.visibleFrame {
            setFrameOrigin(NSPoint(x: frame.midX - self.frame.width / 2, y: frame.maxY - frame.height * 0.28 - self.frame.height))
        }
        model.reset()
        makeKeyAndOrderFront(nil)
        model.requestFocus()
        Task { await model.refresh() }
    }
}

/// Brings the main window forward (opening one if you closed it).
@MainActor
enum MainWindow {
    static func show() {
        NSApp.activate()
        if let window = NSApp.windows.first(where: { !($0 is NSPanel) && $0.canBecomeMain && $0.isVisible }) ?? NSApp.windows.first(where: { !($0 is NSPanel) && $0.canBecomeMain }) {
            window.makeKeyAndOrderFront(nil)
        } else if let url = URL(string: "\(AppLink.scheme)://show") {
            NSWorkspace.shared.open(url)
        }
    }
}
#endif
