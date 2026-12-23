#if os(macOS)
import AppKit
import SwiftUI
import SeferBrand

/// A strip along the top edge of a floating window (the launcher, the New task form) that moves the window when it is dragged. The
/// windows have no title bar, so this is their "top chunk": a small grip shows under the pointer, and the strip is out of the way of
/// the fields below it.
struct WindowDragHandle: View {
    static let height: CGFloat = 12
    @State private var hovering = false

    var body: some View {
        ZStack {
            Capsule().fill(Theme.tertiary.opacity(0.5)).frame(width: 32, height: 4).opacity(hovering ? 1 : 0)
            DragArea()
        }
        .frame(height: Self.height)
        .onHover { hovering = $0 }
        .animation(BrandMotion.quickFade, value: hovering)
        .help("Drag to move")
        .accessibilityHidden(true)
    }

    private struct DragArea: NSViewRepresentable {
        func makeNSView(context: Context) -> NSView { Grip() }
        func updateNSView(_ view: NSView, context: Context) {}
    }

    /// Hands the mouse-down to the window, which moves with the pointer until it is let go (also while pm is not the active app, as with
    /// these non-activating panels).
    private final class Grip: NSView {
        override var mouseDownCanMoveWindow: Bool { true }
        override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
        override func mouseDown(with event: NSEvent) { window?.performDrag(with: event) }
        override func resetCursorRects() { addCursorRect(bounds, cursor: .openHand) }
    }
}

extension View {
    /// The look of the floating windows (the launcher and New task): the main window's own canvas, opaque, in one continuous rounded
    /// rectangle with a hairline edge. Everything inside (the footer bar, the selected row) is clipped to it, so no corner pokes out.
    func floatingCard(radius: CGFloat = 16) -> some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        return background(Theme.canvas)
            .clipShape(shape)
            .overlay(shape.strokeBorder(Theme.windowEdge, lineWidth: 1))
            .movableByTopEdge()
    }

    /// Lets a floating window be moved by its top edge.
    func movableByTopEdge() -> some View {
        overlay(alignment: .top) { WindowDragHandle() }
    }
}
#endif
