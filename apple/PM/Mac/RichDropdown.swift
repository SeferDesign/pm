#if os(macOS)
import AppKit
import SeferBrand
import SwiftUI

/// A list that drops down from a control, drawn by the app instead of the system's popover so its corners can match the rows in it:
/// the panel's radius is the rows' (6 pt) plus the gap around them (4 pt), so every corner is concentric with the highlight inside it.
/// The system popover's corners are far rounder than a row's and cannot be changed.
///
/// It closes when it loses focus (a click elsewhere, ⌘Tab) or on Esc, and sets `isPresented` back to false.
extension View {
    func dropdown<Content: View>(isPresented: Binding<Bool>, @ViewBuilder content: @escaping () -> Content) -> some View {
        background(DropdownAnchor(isPresented: isPresented, content: AnyView(content())))
    }
}

private struct DropdownAnchor: NSViewRepresentable {
    @Binding var isPresented: Bool
    var content: AnyView

    func makeCoordinator() -> Coordinator { Coordinator() }
    func makeNSView(context: Context) -> NSView { NSView() }

    func updateNSView(_ view: NSView, context: Context) {
        let coordinator = context.coordinator
        coordinator.close = { isPresented = false }
        if isPresented {
            if coordinator.panel == nil && !coordinator.replaced { coordinator.show(from: view, content: content) }
        } else {
            coordinator.replaced = false
            coordinator.hide()
        }
    }

    static func dismantleNSView(_ view: NSView, coordinator: Coordinator) { coordinator.hide() }

    final class Coordinator: NSObject {
        var panel: DropdownPanel?
        var close: () -> Void = {}
        /// Another dropdown opened and took this one's place: it stays closed until its `isPresented` has been set back to false.
        var replaced = false
        private var observer: NSObjectProtocol?
        /// The list that is open, of which there is only ever one: opening another closes it.
        private static weak var open: Coordinator?

        func show(from anchor: NSView, content: AnyView) {
            guard let window = anchor.window else { return }
            if let other = Self.open, other !== self {
                other.replaced = true
                other.hide()
                DispatchQueue.main.async { other.close() }
            }
            Self.open = self
            let host = NSHostingView(rootView: AnyView(
                content
                    .brandTheme(.pm)
                    .background(Theme.raised)
                    .clipShape(RoundedRectangle(cornerRadius: DropdownShape.panelRadius, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: DropdownShape.panelRadius, style: .continuous).strokeBorder(Theme.divider, lineWidth: 1))
                    // The panel is a little bigger than the list so the shadow has room, and the list sits in the middle of it.
                    .padding(12)
            ))
            host.sizingOptions = [.intrinsicContentSize]
            let size = host.fittingSize
            let panel = DropdownPanel(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless], backing: .buffered, defer: false)
            panel.contentView = host
            panel.backgroundColor = .clear
            panel.isOpaque = false
            panel.hasShadow = true
            panel.hidesOnDeactivate = false
            panel.isReleasedWhenClosed = false
            panel.appearance = window.effectiveAppearance
            panel.onEscape = { [weak self] in self?.close() }

            // Under the control, level with its left edge (the 12 pt of room for the shadow is outside the list); above it when there is no room below.
            let field = anchor.convert(anchor.bounds, to: nil)
            let onScreen = window.convertToScreen(field)
            let visible = (window.screen ?? NSScreen.main)?.visibleFrame ?? .zero
            var origin = NSPoint(x: onScreen.minX - 12, y: onScreen.minY - 4 - size.height + 12)
            if origin.y < visible.minY { origin.y = onScreen.maxY + 4 - 12 }
            origin.x = min(max(origin.x, visible.minX), visible.maxX - size.width)
            panel.setFrameOrigin(origin)

            window.addChildWindow(panel, ordered: .above)
            panel.makeKeyAndOrderFront(nil)
            self.panel = panel
            focusSearchField(in: panel)
            observer = NotificationCenter.default.addObserver(forName: NSWindow.didResignKeyNotification, object: panel, queue: .main) { [weak self] _ in
                // Choosing a row closes it first; a click anywhere else ends up here.
                self?.dismissed()
            }
        }

        /// A list with a search field starts with the cursor in it, so typing narrows the list at once. SwiftUI's own focus does not always land
        /// (the panel is made key a moment before its first layout), so check a little later and, if the cursor is not in a field, put it there.
        private func focusSearchField(in panel: DropdownPanel) {
            for delay in [0.0, 0.03, 0.12, 0.3] {
                DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak panel] in
                    guard let panel, panel.isVisible else { return }
                    if (panel.firstResponder as? NSTextView)?.isFieldEditor == true { return }
                    if let field = panel.contentView?.firstEditableTextField() { panel.makeFirstResponder(field) }
                }
            }
        }

        /// The panel lost the keyboard: a click elsewhere, ⌘Tab. The list goes at once, but `isPresented` is only set back once the mouse button is
        /// up again, so that a click on the control that opened it (which is what took the keyboard) closes it, rather than being read as a
        /// second click that opens it again.
        private func dismissed() {
            replaced = true
            hide()
            func finish() {
                if NSEvent.pressedMouseButtons != 0 {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.02) { finish() }
                } else {
                    // After the click's own action has run.
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) { [weak self] in self?.close() }
                }
            }
            finish()
        }

        func hide() {
            if let observer { NotificationCenter.default.removeObserver(observer) }
            observer = nil
            guard let panel else { return }
            self.panel = nil
            if Self.open === self { Self.open = nil }
            panel.parent?.removeChildWindow(panel)
            panel.orderOut(nil)
        }
    }
}

private extension NSView {
    /// The first text field in this view's tree that can be typed in.
    func firstEditableTextField() -> NSTextField? {
        if let field = self as? NSTextField, field.isEditable, !field.isHidden { return field }
        for view in subviews { if let found = view.firstEditableTextField() { return found } }
        return nil
    }
}

/// A borderless window that can take the keyboard (for its search field) and closes on Esc.
final class DropdownPanel: NSPanel {
    var onEscape: () -> Void = {}
    override var canBecomeKey: Bool { true }
    override func cancelOperation(_ sender: Any?) { onEscape() }

    /// The panel is the key window while it is open, so a ⌘ and a digit would go to the app's menu (Go → Today) rather than to the window it
    /// dropped from. Hand them to that window first, so New task's ⌘1, ⌘2 and ⌘3 still open their lists (each replacing this one).
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        if super.performKeyEquivalent(with: event) { return true }
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        if flags == .command, let digit = event.charactersIgnoringModifiers, digit.count == 1, "123456789".contains(digit), let parent {
            return parent.performKeyEquivalent(with: event)
        }
        return false
    }
}
#endif
