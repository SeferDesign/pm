#if os(macOS)
import AppKit
import SwiftUI

/// A message shown over every app, for what pm did while another app was in front: the New task shortcut closes its window and
/// hands the screen back, so without this nothing would say the task was made. It is the banner's card in a panel that floats at
/// the bottom centre of the screen, where the banner is, does not take the keyboard or bring pm forward (its button does that), and goes away by itself,
/// though not while the pointer is on it.
@MainActor
final class ToastPanel: NSPanel {
    static let shared = ToastPanel()

    /// pm is the app in front, with a window to show its own banner in.
    static var pmIsInFront: Bool {
        NSApp.isActive && NSApp.windows.contains { !($0 is NSPanel) && $0.isVisible && !$0.isMiniaturized }
    }

    private var timer: Task<Void, Never>?

    private init() {
        super.init(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
        isFloatingPanel = true
        level = .statusBar
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        isOpaque = false
        backgroundColor = .clear
        hasShadow = false
        hidesOnDeactivate = false
        isReleasedWhenClosed = false
    }

    override var canBecomeKey: Bool { false }

    func show(_ kind: Banner.Kind, _ text: String, action: BannerAction? = nil) {
        let card = BannerCard(kind: kind, text: text, action: action, dismiss: { [weak self] in self?.dismiss() })
            .padding(24) // room for the shadow
            .contentShape(Rectangle())
            .onHover { [weak self] inside in
                if inside { self?.timer?.cancel() } else { self?.arm(after: 3) }
            }
            .environment(Shared.session).environment(Shared.router)
        let hosting = ToastHostingView(rootView: card)
        contentView = hosting
        setContentSize(hosting.fittingSize)
        let screen = NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main
        if let frame = screen?.visibleFrame {
            setFrameOrigin(NSPoint(x: frame.midX - self.frame.width / 2, y: frame.minY + 8))
        }
        let fade = !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        alphaValue = fade ? 0 : 1
        orderFrontRegardless()
        if fade { NSAnimationContext.runAnimationGroup { $0.duration = 0.15; animator().alphaValue = 1 } }
        arm(after: kind == .failure || action != nil ? 8 : 4)
        // The panel never takes focus, so VoiceOver is told rather than left to find it.
        NSAccessibility.post(element: NSApp as Any, notification: .announcementRequested,
                             userInfo: [.announcement: text, .priority: NSAccessibilityPriorityLevel.high.rawValue])
    }

    func dismiss() {
        timer?.cancel()
        guard isVisible else { return }
        if NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            orderOut(nil)
        } else {
            NSAnimationContext.runAnimationGroup({ $0.duration = 0.15; animator().alphaValue = 0 }, completionHandler: { [weak self] in
                MainActor.assumeIsolated { if self?.alphaValue == 0 { self?.orderOut(nil) } }
            })
        }
    }

    private func arm(after seconds: Double) {
        timer?.cancel()
        timer = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled else { return }
            self?.dismiss()
        }
    }
}

/// Takes the first click on its button even though the panel is not the key window.
private final class ToastHostingView<Content: View>: NSHostingView<Content> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}
#endif
