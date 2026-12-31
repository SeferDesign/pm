#if os(macOS)
import AppKit
import SeferUI
import SeferBrand
import SwiftUI

/// The Decide shortcut and the launcher's command: with pm in front, Decision mode opens over Needs Me in pm's window (the
/// shortcut closes it again); over any other app it is just the Decide card, in a window of its own.
@MainActor
enum DecideShortcut {
    static func toggle() {
        let session = Shared.session
        if DecidePanel.shared.isVisible { DecidePanel.shared.close(); return }
        if session.deciding, pmIsInFront, let key = NSApp.keyWindow, !(key is NSPanel) {
            session.deciding = false
            return
        }
        open()
    }

    static func open() {
        let session = Shared.session
        // Signed out there is only the sign-in page; Decide must not be left waiting to pop up after it.
        if session.needsSignIn { MainWindow.show(); return }
        guard pmIsInFront else {
            if !DecidePanel.shared.isVisible { DecidePanel.shared.show() }
            return
        }
        Shared.router.show(.attention)
        session.deciding = true
        MainWindow.show()
    }

    private static var pmIsInFront: Bool {
        NSWorkspace.shared.frontmostApplication?.processIdentifier == ProcessInfo.processInfo.processIdentifier
    }
}

/// Decision mode floating above other apps, like the New task form: no title bar, and pm's own window stays where it is.
final class DecidePanel: NSPanel {
    static let shared = DecidePanel()

    /// The app that was in front, to give the screen back to if something in the card made pm the active one.
    private var returnTo: NSRunningApplication?

    private init() {
        super.init(contentRect: NSRect(x: 0, y: 0, width: 760, height: 640),
                   styleMask: [.borderless, .nonactivatingPanel, .fullSizeContentView, .resizable],
                   backing: .buffered, defer: true)
        title = "Decide"
        isFloatingPanel = true
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        hidesOnDeactivate = false
        stayOutOfHiding()
        isMovableByWindowBackground = true
        isReleasedWhenClosed = false
        minSize = NSSize(width: 420, height: 400)
    }

    override var canBecomeKey: Bool { true }

    override func cancelOperation(_ sender: Any?) { close() }

    func show() {
        let session = Shared.session
        returnTo = NSWorkspace.shared.frontmostApplication
        // One Decide at a time: a card left open in pm's window moves here.
        session.deciding = false
        session.decidingInPanel = true
        // Built afresh each time, so the loop starts from what needs you now.
        let hosting = NSHostingView(rootView: DecidePanelView())
        hosting.sizingOptions = []
        contentView = hosting
        level = .floating
        setContentSize(NSSize(width: 760, height: 640))
        let screen = NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main
        if let visible = screen?.visibleFrame {
            setFrameOrigin(NSPoint(x: visible.midX - frame.width / 2, y: max(visible.minY, visible.midY - frame.height / 2)))
        }
        makeKeyAndOrderFront(nil)
    }

    override func close() {
        let wasVisible = isVisible
        super.close()
        guard wasVisible else { return }
        contentView = nil
        Shared.session.decidingInPanel = false
        guard let app = returnTo else { return }
        returnTo = nil
        let pmWindowIsKey = NSApp.keyWindow.map { !($0 is NSPanel) } ?? false
        guard !app.isTerminated, NSApp.isActive, !pmWindowIsKey else { return }
        NSApp.yieldActivation(to: app)
        app.activate()
    }

    /// Closes the card to go on in pm's window (a task's own page).
    func closeForMainWindow() {
        returnTo = nil
        close()
        MainWindow.show()
    }

    /// Something opened in another app (an agent's thread, a pull request): stop floating, so it is not left underneath the card.
    func stepAside() { level = .normal }
}

private struct DecidePanelView: View {
    private let session = Shared.session
    private let router = Shared.router

    var body: some View {
        DecisionView(attention: session.attention)
            // The panel keeps the card with its own header and progress: the calm sheet is a fixed width, narrower than the panel can be made.
            .environment(\.brandCalm, false)
            .environment(\.decideHost, DecideHost(close: { DecidePanel.shared.close() },
                                                  openInPM: { DecidePanel.shared.closeForMainWindow() },
                                                  leftForAnotherApp: { DecidePanel.shared.stepAside() }))
            .environment(\.openURL, OpenURLAction { url in
                if router.openWebLink(url) { DecidePanel.shared.closeForMainWindow(); return .handled }
                DecidePanel.shared.stepAside()
                return .systemAction
            })
            .overlay { LightboxOverlay() }
            .repoChooser(inDecidePanel: true)
            .environment(session).environment(router)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.divider))
            .brandTheme(.pm).softFocus()
    }
}
#endif
