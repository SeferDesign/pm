import SwiftUI

/// A Lucide icon: the same set the web app draws, from the asset catalog (`Assets.xcassets/Lucide`, made by
/// `scripts/lucide.py`). It takes the current foreground style, like a symbol. `name` is the icon's Lucide name ("calendar-check");
/// "-filled" after a name draws that icon filled in.
struct Lucide: View {
    var name: String
    var size: CGFloat

    init(_ name: String, size: CGFloat = 14) {
        self.name = name
        self.size = size
    }

    var body: some View {
        Image(Self.asset(name)).renderingMode(.template).resizable().scaledToFit().frame(width: size, height: size)
    }

    /// The asset's name, for the places that take an image name instead of a view.
    static func asset(_ name: String) -> String { "lucide-\(name)" }
}

extension Label where Title == Text, Icon == Lucide {
    /// A title with a Lucide icon beside it, in the place of `Label(_:systemImage:)`.
    init(_ title: String, icon name: String) {
        self.init { Text(title) } icon: { Lucide(name) }
    }
}

/// A menu item takes its icon as a plain image: macOS draws only an `Image` beside a menu item's title, never a view that wraps one
/// (as `Lucide` does), so the icon would go missing.
extension Label where Title == Text, Icon == Image {
    init(_ title: String, menuIcon name: String) {
        #if os(macOS)
        self.init { Text(title) } icon: { Image(nsImage: NSImage.menuIcon(name)) }
        #else
        self.init(title, image: Lucide.asset(name))
        #endif
    }
}

extension View {
    /// Draws the icons of a menu's items. A menu shows only titles unless it is told to show the icons too.
    func menuIcons() -> some View { labelStyle(.titleAndIcon) }
}

extension Button where Label == SwiftUI.Label<Text, Image> {
    /// A button with a Lucide icon beside its title: what every item of a menu is.
    init(_ title: String, icon: String, role: ButtonRole? = nil, action: @escaping () -> Void) {
        self.init(role: role, action: action) { SwiftUI.Label(title, menuIcon: icon) }
    }
}

#if !os(macOS)
extension Lucide {
    /// The icon drawn at a tab bar's size. A tab takes its image at the image's own size, and the catalog's icons are 16 pt, which
    /// leaves the Liquid Glass tab bar's icons small.
    static func tabImage(_ name: String, size: CGFloat = 25) -> UIImage {
        let source = UIImage(named: asset(name)) ?? UIImage()
        let image = UIGraphicsImageRenderer(size: CGSize(width: size, height: size)).image { _ in
            source.draw(in: CGRect(x: 0, y: 0, width: size, height: size))
        }
        return image.withRenderingMode(.alwaysTemplate)
    }
}
#endif
