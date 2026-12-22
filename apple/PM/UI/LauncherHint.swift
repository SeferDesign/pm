import SwiftUI

/// A key and what it does, along the bottom of the launcher.
struct LauncherHint: View {
    var keys: String
    var text: String
    var body: some View {
        HStack(spacing: 5) {
            Text(keys).font(Theme.tiny.weight(.medium)).padding(.horizontal, 5).padding(.vertical, 1).background(Theme.hover, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
            Text(text).font(Theme.tiny)
        }
        .foregroundStyle(Theme.secondary)
    }
}
