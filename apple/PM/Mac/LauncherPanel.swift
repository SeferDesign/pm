#if os(macOS)
import AppKit
import SeferUI
import SeferBrand
import SwiftUI

/// The launcher's window: a borderless panel that floats above other apps, takes the keyboard, and goes away when you click
/// elsewhere or press Escape.
final class LauncherPanel: NSPanel {
    static let shared = LauncherPanel()

    private let model = LauncherModel()
    private var flagsMonitor: Any?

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
        stayOutOfHiding()
        isMovableByWindowBackground = false
        contentView = NSHostingView(rootView: LauncherView(model: model, close: { [weak self] in self?.close() })
            .environment(Shared.session).environment(Shared.router).brandTheme(.pm).softFocus())
        model.onChatting = { [weak self] in self?.fit(chatting: $0) }
    }

    /// Grows for a chat and shrinks again, with the top where it was.
    private func fit(chatting: Bool) {
        // Into a chat the cursor goes to its box, and back to the search field after: SwiftUI's focus alone does not always land here.
        defer { ensureFieldFocus() }
        let height = chatting ? LauncherView.chatHeight : LauncherView.height
        guard frame.height != height else { return }
        let next = NSRect(x: frame.minX, y: frame.maxY - height, width: frame.width, height: height)
        setFrame(next, display: true, animate: isVisible && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
    }

    /// Set while a chat's file picker is up, which takes the keyboard without the launcher being left.
    static var holdsOpen = false

    override var canBecomeKey: Bool { true }

    override func resignKey() {
        super.resignKey()
        if !Self.holdsOpen { close() }
    }

    override func cancelOperation(_ sender: Any?) { close() }

    override func close() {
        if let flagsMonitor { NSEvent.removeMonitor(flagsMonitor) }
        flagsMonitor = nil
        model.commandHeld = false
        super.close()
    }

    /// ⇥ and ⇧⇥ step through the lines instead of leaving the field for the next control. Taken here, before the field sees it.
    override func sendEvent(_ event: NSEvent) {
        if !model.chatting, event.type == .keyDown, event.keyCode == 48, event.modifierFlags.intersection([.command, .control, .option]).isEmpty {
            model.tab(back: event.modifierFlags.contains(.shift))
            return
        }
        super.sendEvent(event)
    }

    /// ⌘1–⌘9 run the numbered lines. Taken here so they win over the menu's ⌘1… (the pages), which pm's own window has.
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        let held = event.modifierFlags.intersection(.deviceIndependentFlagsMask).subtracting(.numericPad)
        // A chat has no numbered lines or task actions.
        if model.chatting { return super.performKeyEquivalent(with: event) }
        if held == .command, let number = Int(event.charactersIgnoringModifiers ?? ""), let item = model.item(numbered: number) {
            Task { await model.run(item, close: { [weak self] in self?.close() }) }
            return true
        }
        // ⌘K on a task line lists its actions, rather than closing the launcher as the menu's ⌘K would.
        if held == .command, event.charactersIgnoringModifiers == "k", model.showActions() { return true }
        return super.performKeyEquivalent(with: event)
    }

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
        ensureFieldFocus()
        // ⌘ held shows each line's number.
        if flagsMonitor == nil {
            flagsMonitor = NSEvent.addLocalMonitorForEvents(matching: .flagsChanged) { [weak self] event in
                self?.model.commandHeld = event.modifierFlags.contains(.command)
                return event
            }
        }
        Task { await model.refresh() }
    }

    /// The field takes the cursor through SwiftUI's focus, but that does not always land (the window is key before its first layout,
    /// or the app behind it is the active one), so check a moment later and, if the cursor is not in a field, put it there.
    private func ensureFieldFocus() {
        for delay in [0.03, 0.12, 0.35] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                guard let self, isVisible, isKeyWindow else { return }
                if (firstResponder as? NSTextView)?.isFieldEditor == true { return }
                if let field = contentView?.firstEditableField() { makeFirstResponder(field) }
            }
        }
    }
}

extension NSView {
    /// The first text field in this view's tree that can be typed in.
    func firstEditableField() -> NSTextField? {
        if let field = self as? NSTextField, field.isEditable, !field.isHidden { return field }
        for view in subviews { if let found = view.firstEditableField() { return found } }
        return nil
    }
}

extension NSPanel {
    /// For a panel that comes up over other apps. Ordering in a window that hides with its app unhides the whole app, so with pm
    /// hidden (⌘H) the New task shortcut would bring every window of pm's up along with the form (SDC-316).
    func stayOutOfHiding() { canHide = false }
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
