import SwiftUI

#if os(macOS)
import AppKit

extension NSImage {
    /// The image drawn in one color. A menu draws a plain image as a template (in the text's color), so a color has to be in the image
    /// itself, drawn when the menu opens so a color that follows light and dark is the right one.
    func tinted(_ color: NSColor) -> NSImage {
        let source = self
        let image = NSImage(size: source.size, flipped: false) { rect in
            source.draw(in: rect)
            color.set()
            rect.fill(using: .sourceAtop)
            return true
        }
        image.isTemplate = false
        return image
    }
}

extension Button where Label == SwiftUI.Label<Text, Image> {
    /// A menu item whose icon has a color: for a status that is worth seeing at a glance (an agent waiting for you, a recording). The
    /// title says the same, so the color never carries it alone. Every other item keeps the menu's own text color.
    init(_ title: String, icon: String, tint: Color, action: @escaping () -> Void) {
        let base = NSImage(named: Lucide.asset(icon)) ?? NSImage()
        self.init(action: action) {
            SwiftUI.Label {
                Text(title)
            } icon: {
                Image(nsImage: base.tinted(NSColor(tint))).renderingMode(.original)
            }
        }
    }
}
#endif
