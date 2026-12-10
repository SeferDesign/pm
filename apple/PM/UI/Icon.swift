import SwiftUI

/// A Lucide icon: the same set the web app draws, from the asset catalog (`Assets.xcassets/Lucide`, made by
/// `scripts/lucide.py`). It takes the current foreground style, like a symbol. `name` is the icon's Lucide name ("calendar-check");
/// "star-filled" is the star filled in.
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
