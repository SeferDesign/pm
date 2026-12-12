import SwiftUI

/// A search box for the top of a list: a magnifier and a plain text field on a soft background.
struct SearchField: View {
    var prompt: String
    @Binding var text: String

    var body: some View {
        HStack(spacing: 8) {
            Lucide("search").foregroundStyle(Theme.secondary)
            TextField(prompt, text: $text).textFieldStyle(.plain).font(Theme.body)
        }
        .padding(.horizontal, 10).frame(height: 30)
        .background(Theme.hover, in: RoundedRectangle(cornerRadius: 7))
    }
}
