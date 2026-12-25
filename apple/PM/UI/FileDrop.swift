import SwiftUI

extension View {
    /// Takes files dropped on a text box, ahead of the box's own handling (which would type their paths).
    func dropsFiles(_ take: @escaping ([URL]) -> Void) -> some View {
        #if os(macOS)
        overlay { FileDropArea(take: take) }
        #else
        dropDestination(for: URL.self) { urls, _ in take(urls); return true }
        #endif
    }
}

#if os(macOS)
import AppKit

/// Over the text view for drags only: clicks and typing go through it.
private struct FileDropArea: NSViewRepresentable {
    var take: ([URL]) -> Void

    final class Area: NSView {
        var take: ([URL]) -> Void = { _ in }
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
        private func files(_ info: NSDraggingInfo) -> [URL] {
            (info.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL]) ?? []
        }
        override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation { files(sender).isEmpty ? [] : .copy }
        override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
            let found = files(sender)
            take(found)
            return !found.isEmpty
        }
    }

    func makeNSView(context: Context) -> Area {
        let view = Area()
        view.registerForDraggedTypes([.fileURL])
        return view
    }

    func updateNSView(_ view: Area, context: Context) { view.take = take }
}
#endif
