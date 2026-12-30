import SwiftUI
import SeferUI
import SeferBrand

/// The list an `Autocomplete` shows: a row for each item, the highlighted one followed as the arrows move.
struct AutocompleteList: View {
    var autocomplete: Autocomplete
    var maxHeight: CGFloat = AutocompleteList.height
    var choose: (Int) -> Void

    static let height: CGFloat = 256
    static let rowHeight: CGFloat = 38

    static func height(of count: Int, limit: CGFloat = height) -> CGFloat { min(CGFloat(count) * rowHeight + 12, limit) }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        let items = autocomplete.items
        let selected = autocomplete.selected
        ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: 0) {
                    ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                        Button { choose(index) } label: {
                            PaletteRow(item.title, subtitle: item.subtitle, trailing: item.detail, selected: index == selected) {
                                Lucide(item.icon, size: 15).foregroundStyle(Theme.secondary)
                            }
                            .frame(height: Self.rowHeight)
                        }
                        .buttonStyle(.plain)
                        .onHover { if $0 { autocomplete.highlighted = index } }
                        .help(item.subtitle)
                        .id(item.id)
                    }
                }
                .padding(.vertical, 6)
            }
            .onChange(of: selected) { if items.indices.contains(selected) { proxy.scrollTo(items[selected].id) } }
        }
        .frame(height: Self.height(of: items.count, limit: maxHeight))
        .background(Theme.raised, in: shape)
        .clipShape(shape)
        .overlay(shape.strokeBorder(Theme.divider))
    }
}
