import SwiftUI
import SeferUI
import SeferBrand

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

/// A search that takes no room until it is wanted: a magnifier among a row of filters, which opens into a field when tapped (and takes the
/// cursor) and shrinks back when it loses it empty. With text in it, it stays open, with a button that clears it.
struct SearchChip: View {
    var prompt: String
    @Binding var text: String
    @State private var open = false
    @FocusState private var focused: Bool

    var body: some View {
        if open || !text.isEmpty {
            HStack(spacing: 6) {
                Lucide("search", size: 13).foregroundStyle(Theme.secondary)
                TextField(prompt, text: $text).textFieldStyle(.plain).font(Theme.body).focused($focused).frame(width: 150)
                    .accessibilityLabel(prompt)
                if !text.isEmpty {
                    Button { text = ""; focused = true } label: { Lucide("x", size: 12).foregroundStyle(Theme.secondary) }
                        .buttonStyle(.plain).accessibilityLabel("Clear the search")
                }
            }
            .padding(.horizontal, 8).frame(minHeight: 24)
            .background(Theme.hover, in: RoundedRectangle(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.divider, lineWidth: 1))
            .onAppear { if open { focused = true } }
            .onChange(of: focused) { if !focused && text.isEmpty { open = false } }
        } else {
            OptionChip(title: nil, icon: "search", on: false, label: prompt) { open = true }
                .help(prompt)
        }
    }
}
