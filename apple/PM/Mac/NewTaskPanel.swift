#if os(macOS)
import AppKit
import SeferUI
import SeferBrand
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
        stayOutOfHiding()
        isMovableByWindowBackground = true
        isReleasedWhenClosed = false
    }

    override var canBecomeKey: Bool { true }

    override func cancelOperation(_ sender: Any?) { close() }

    /// Closes the form and, when it was opened over another app, leaves that app in front instead of pm (unless pm is where the person went meanwhile).
    override func close() {
        let wasVisible = isVisible
        super.close()
        guard wasVisible, let app = returnTo else { return }
        returnTo = nil
        guard !app.isTerminated else { return }
        // pm only takes the screen if the form made it the active app; a person who clicked into pm's own window has chosen to be there.
        let pmWindowIsKey = NSApp.keyWindow.map { !($0 is NSPanel) } ?? false
        guard NSApp.isActive, !pmWindowIsKey else { return }
        NSApp.yieldActivation(to: app)
        app.activate()
    }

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
            show(details: draft.details, title: draft.title, writeTitle: draft.needsTitle)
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
                               action: BannerAction(label: "Open settings") { NSWorkspace.shared.open(SelectedText.settingsURL) })
    }

    private var reading = false

    /// pm was the app in front when the form opened (from its own menu or launcher), not another app the shortcut was pressed over.
    /// It decides how the new task is confirmed (a banner in pm's window, or a toast over the other app), and is read before the
    /// window appears so the window itself cannot change the answer.
    private(set) var openedOverPM = false
    /// The app that was in front when the form opened over another app. Closing the form gives the screen back to it: without that, macOS
    /// brings pm's main window forward when the form's window goes, and a task made from another app would take you to pm (SDC-264).
    private var returnTo: NSRunningApplication?

    func show(details: String = "", title: String = "", writeTitle: Bool = false, clientSlug: String? = nil, projectId: Int? = nil, projectRef: String? = nil, due: String? = nil) {
        if !isVisible {
            let front = NSWorkspace.shared.frontmostApplication
            openedOverPM = front?.processIdentifier == ProcessInfo.processInfo.processIdentifier
            returnTo = openedOverPM ? nil : front
        }
        // A fresh form each time, not what was left in it.
        contentView = NSHostingView(rootView: NewTaskView(clientSlug: clientSlug, projectId: projectId, projectRef: projectRef, prefill: details, prefillTitle: title, writeTitle: writeTitle, startDue: due, onClose: { [weak self] in self?.close() })
            .environment(Shared.session).environment(Shared.router).brandTheme(.pm).softFocus())
        setContentSize(NSSize(width: 620, height: 340))
        let screen = NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main
        if let frame = screen?.visibleFrame {
            setFrameOrigin(NSPoint(x: frame.midX - self.frame.width / 2, y: frame.maxY - frame.height * 0.2 - self.frame.height))
        }
        makeKeyAndOrderFront(nil)
    }
}
#endif
