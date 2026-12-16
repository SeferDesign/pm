#if os(macOS)
import AppKit
import SwiftUI

/// The New task form in a window of its own that floats above other apps, with no title bar or buttons, like the launcher: opened by its global shortcut (or from the launcher) so a
/// task can be made without switching to pm. It starts empty each time, on the last client and project you used, except that
/// the shortcut starts it from the text you had selected in the other app: a short selection is the title, a longer one the
/// description (with a title written for it).
final class NewTaskPanel: NSPanel {
    static let shared = NewTaskPanel()

    private init() {
        super.init(contentRect: NSRect(x: 0, y: 0, width: 620, height: 340),
                   styleMask: [.borderless, .nonactivatingPanel, .fullSizeContentView],
                   backing: .buffered, defer: true)
        title = "New task"
        isFloatingPanel = true
        level = .floating
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        hidesOnDeactivate = false
        isMovableByWindowBackground = true
        isReleasedWhenClosed = false
    }

    override var canBecomeKey: Bool { true }

    override func cancelOperation(_ sender: Any?) { close() }

    func toggle() {
        isVisible ? close() : show()
    }

    /// The global shortcut: closes the window if it is open, otherwise opens it with the text selected in the app in front.
    func summon() {
        if isVisible { close(); return }
        guard !reading else { return }
        reading = true
        Task {
            let selected = await SelectedText.read()
            reading = false
            let draft = SelectionDraft.make(from: selected ?? "")
            show(details: draft.details, title: draft.title, writeTitle: draft.needsTitle, sourceText: selected ?? "")
            warnAboutAccess()
        }
    }

    private static var warnedAboutAccess = false

    /// Without Accessibility the form opens empty and nothing says why (macOS asks only once, and a rebuilt pm has to be allowed
    /// again), so say it, once a launch, with the way to the switch.
    private func warnAboutAccess() {
        guard !SelectedText.hasAccess, !Self.warnedAboutAccess else { return }
        Self.warnedAboutAccess = true
        ToastPanel.shared.show(.failure, "pm can’t read your selection until it is allowed in Accessibility. Turn pm on there (use + to add it from Applications if it is not listed).",
                               action: BannerAction(label: "Open Settings") { NSWorkspace.shared.open(SelectedText.settingsURL) })
    }

    private var reading = false

    /// pm was the app in front when the form opened (from its own menu or launcher), not another app the shortcut was pressed over.
    /// It decides how the new task is confirmed (a banner in pm's window, or a toast over the other app), and is read before the
    /// window appears so the window itself cannot change the answer.
    private(set) var openedOverPM = false

    func show(details: String = "", title: String = "", writeTitle: Bool = false, clientSlug: String? = nil, projectId: Int? = nil, projectRef: String? = nil, sourceText: String = "") {
        if !isVisible { openedOverPM = NSWorkspace.shared.frontmostApplication?.processIdentifier == ProcessInfo.processInfo.processIdentifier }
        // A fresh form each time, not what was left in it.
        contentView = NSHostingView(rootView: NewTaskView(clientSlug: clientSlug, projectId: projectId, projectRef: projectRef, prefill: details, prefillTitle: title, writeTitle: writeTitle, sourceText: sourceText, onClose: { [weak self] in self?.close() })
            .environment(Shared.session).environment(Shared.router).softFocus())
        setContentSize(NSSize(width: 620, height: 340))
        let screen = NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main
        if let frame = screen?.visibleFrame {
            setFrameOrigin(NSPoint(x: frame.midX - self.frame.width / 2, y: frame.maxY - frame.height * 0.2 - self.frame.height))
        }
        makeKeyAndOrderFront(nil)
    }
}
#endif
