import SwiftUI

/// The row of filters under a page's title (SDC-281), the same on every page that has one: an optional leading control (the Select button), then
/// the filters as chips (`RichMenuPicker` with `collapsedAt`, `OptionChip`, `SearchChip`, a menu drawn with `OptionChipLabel`), each only its icon while
/// nothing is chosen, and a quiet Clear at the end while any filter is set. Give it the chips as separate views (no `HStack` around them) so they can wrap.
/// With room it is one row, the chips at the right; without, on an iPhone or a narrow window, the chips wrap onto more rows (`.wrap`) or scroll
/// sideways (`.scroll`, for a page with many of them, as Tasks has).
struct FilterBar<Leading: View, Chips: View>: View {
    enum Overflow { case wrap, scroll }

    var isActive: Bool
    var overflow: Overflow = .wrap
    var onClear: () -> Void
    @ViewBuilder var leading: Leading
    @ViewBuilder var chips: Chips

    private var clear: some View {
        Group {
            if isActive {
                Button("Clear", action: onClear).buttonStyle(.quiet).accessibilityLabel("Clear filters")
            }
        }
    }

    var body: some View {
        Group {
            switch overflow {
            case .wrap:
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) { leading; Spacer(minLength: 0); chips; clear }
                    FlowLayout(spacing: 8) { leading; chips; clear }
                }
            case .scroll:
                HStack(spacing: 8) {
                    leading
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 8) { Spacer(minLength: 0); chips; clear }
                        ScrollView(.horizontal, showsIndicators: false) { HStack(spacing: 8) { chips; clear } }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 14).padding(.vertical, 8)
    }
}
