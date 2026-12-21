import SwiftUI
import SeferBrand

/// The radius of a list that floats over the page (the Mac's dropdown, the iPhone's sheet): a row's, plus the gap around the rows, so the
/// panel's corners and the highlight inside it are concentric.
enum DropdownShape {
    static let rowRadius: CGFloat = 6
    static let gap: CGFloat = 4
    static var panelRadius: CGFloat { rowRadius + gap }
}

/// A field to pick one of several things, where each row can carry a mark (a source's logo, a client's color, an icon) and a
/// second piece of text, and the closed field shows the choice's mark in full color. It opens a list in a popover, as the web's
/// `RichSelect` does, and a long list (clients, projects, tasks) gets a search field: type to narrow it, arrows to move, Return to
/// choose. Use it where a plain `Picker` would lose the marks.
struct RichMenuPicker<Value: Hashable>: View {
    enum Mark {
        case none
        /// "pm", "github", "clickup", "linear", "jira" or "bitbucket".
        case source(String)
        case color(Color?)
        case symbol(String, Color? = nil)
        /// An app's own logo from the asset catalog ("AppRex", "AppZed"...).
        case app(String)
        /// An account's picture (its source's logo while it loads, or when it has none).
        case avatar(String?, fallback: String)
    }

    struct Option {
        var value: Value
        var title: String
        var detail: String?
        var mark: Mark = .none
        /// What the closed field says when this is the choice, if not its title ("Me" for "Me (rob)": the list has the full name).
        var closedTitle: String?

        init(_ value: Value, _ title: String, detail: String? = nil, mark: Mark = .none, closedTitle: String? = nil) {
            self.value = value
            self.title = title
            self.detail = detail
            self.mark = mark
            self.closedTitle = closedTitle
        }
    }

    @Binding var selection: Value
    /// The value that means "no filter" in a row of filters: while it is chosen the field shrinks to the mark of that choice alone (no title, no
    /// arrow), and opens into the full field once something else is. `label` names the field for VoiceOver and the tooltip ("Client").
    var collapsedAt: Value?
    var label: String?
    var options: [Option]
    var placeholder = "Choose…"
    /// A list this long (or longer) gets a search field; four choices or fewer are just the rows.
    var searchFrom = 5
    /// A field that is rarely changed: small grey text with no box until the pointer is over it (New task's "Create in").
    var quiet = false
    /// A digit that opens the list with ⌘ held (New task's ⌘1, ⌘2 and ⌘3). Mac only, and not while the field is disabled.
    var shortcut: KeyEquivalent?

    @Environment(\.isEnabled) private var enabled
    @State private var open = false

    private var chosen: Option? { options.first { $0.value == selection } }
    private var collapsed: Bool { collapsedAt != nil && collapsedAt == selection && chosen != nil }

    /// The tooltip of a field with a shortcut: "Client ⌘1" (the placeholder names the field when there is no label).
    private var shortcutHint: String {
        #if os(macOS)
        if let shortcut { return "\(label ?? placeholder) ⌘\(shortcut.character)" }
        #endif
        return ""
    }

    @ViewBuilder fileprivate static func markView(_ mark: Mark) -> some View {
        switch mark {
        case .none: EmptyView()
        case .source(let source): SourceLogo(source: source)
        case .color(let color): Circle().fill(color ?? Theme.tertiary).frame(width: 9, height: 9)
        case .symbol(let name, let tint): Lucide(name, size: 14).foregroundStyle(tint ?? Theme.secondary)
        case .app(let asset): Image(asset).resizable().scaledToFit().frame(width: 14, height: 14)
        case .avatar(let url, let fallback):
            AsyncImage(url: url.flatMap(URL.init(string:))) { phase in
                if let image = phase.image { image.resizable().scaledToFill() } else { SourceLogo(source: fallback) }
            }
            .frame(width: 14, height: 14).clipShape(Circle())
        }
    }

    var body: some View {
        Button { open = true } label: {
            HStack(spacing: 6) {
                if let chosen {
                    Self.markView(chosen.mark)
                    if !collapsed { Text(chosen.closedTitle ?? chosen.title).lineLimit(1) }
                    if let detail = chosen.detail, !quiet, !collapsed { Text(detail).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
                } else {
                    Text(placeholder).foregroundStyle(Theme.secondary).lineLimit(1)
                }
                if !collapsed { Lucide("chevron-down", size: 12).foregroundStyle(Theme.tertiary) }
            }
            .font(quiet ? Theme.small : Theme.body)
            .foregroundStyle(quiet ? Theme.secondary : Theme.primary)
            .padding(.horizontal, 8)
            .frame(minHeight: 24)
            .contentShape(RoundedRectangle(cornerRadius: 6))
        }
        .buttonStyle(FieldStyle(quiet: quiet))
        .softFocus()
        .opacity(enabled ? 1 : 0.4)
        .accessibilityLabel(label ?? chosen?.title ?? placeholder)
        .accessibilityValue(chosen?.title ?? placeholder)
        .help(collapsed ? (label ?? chosen?.title ?? "") : shortcutHint)
        .accessibilityHint("Opens a list to choose from")
        #if os(macOS)
        .background {
            if let shortcut {
                Button("") { open = true }.keyboardShortcut(shortcut, modifiers: .command)
                    .opacity(0).frame(width: 0, height: 0).allowsHitTesting(false).accessibilityHidden(true)
            }
        }
        #endif
        .picking(isPresented: $open) {
            Chooser(options: options, selection: selection, searchable: options.count >= searchFrom) { value in
                selection = value
                open = false
            }
            .softFocus()
            #if !os(macOS)
            // On the iPhone a sheet, as in Linear: tall when there is a search field (the keyboard takes half of it), else as high as its rows.
            .presentationDetents(options.count >= searchFrom ? [.large] : [.medium, .large])
            .presentationDragIndicator(.visible)
            .presentationCornerRadius(DropdownShape.panelRadius)
            #endif
        }
    }

    /// The closed field: a hairline box that lights up under the pointer, like the quiet buttons.
    private struct FieldStyle: ButtonStyle {
        var quiet = false

        func makeBody(configuration: Configuration) -> some View {
            Lit(configuration: configuration, quiet: quiet)
        }

        private struct Lit: View {
            var configuration: ButtonStyleConfiguration
            var quiet: Bool
            @Environment(\.isFocused) private var focused
            @State private var hovering = false

            var body: some View {
                configuration.label
                    .background(configuration.isPressed || hovering || focused ? Theme.selected : quiet ? .clear : Theme.hover, in: RoundedRectangle(cornerRadius: 6))
                    .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(quiet && !hovering && !focused ? .clear : Theme.divider, lineWidth: 1))
                    .onHover { hovering = $0 }
            }
        }
    }

    /// The list in the popover: an optional search field over the rows. The first match is lit as you type, so Return chooses it.
    private struct Chooser: View {
        var options: [Option]
        var selection: Value
        var searchable: Bool
        var choose: (Value) -> Void
        @State private var query = ""
        @State private var lit = 0
        @FocusState private var searching: Bool
        /// A list with no search field takes the keyboard itself, so the arrows and Return work on its rows.
        @FocusState private var listFocused: Bool
        @Environment(\.horizontalSizeClass) private var sizeClass
        private var compact: Bool { sizeClass == .compact }

        private var shown: [Option] {
            let text = query.trimmingCharacters(in: .whitespaces)
            if text.isEmpty { return options }
            return options.filter { $0.title.localizedStandardContains(text) || ($0.detail?.localizedStandardContains(text) ?? false) }
        }

        private func move(_ step: Int, _ proxy: ScrollViewProxy) {
            guard !shown.isEmpty else { return }
            lit = min(max(lit + step, 0), shown.count - 1)
            proxy.scrollTo(lit)
        }

        private func chooseLit() {
            if shown.indices.contains(lit) { choose(shown[lit].value) }
        }

        var body: some View {
            ScrollViewReader { proxy in
                VStack(spacing: 0) {
                    if searchable {
                        HStack(spacing: 6) {
                            Lucide("search", size: 13).foregroundStyle(Theme.tertiary)
                            TextField("Search", text: $query)
                                .textFieldStyle(.plain).font(Theme.body).labelsHidden()
                                .focused($searching)
                                .autocorrectionDisabled().textInputAutocapitalizationNever()
                                .onSubmit { chooseLit() }
                                .onKeyPress(.downArrow) { move(1, proxy); return .handled }
                                .onKeyPress(.upArrow) { move(-1, proxy); return .handled }
                            if !query.isEmpty {
                                Button { query = "" } label: { Lucide("x", size: 12).foregroundStyle(Theme.tertiary) }
                                    .buttonStyle(.plain).accessibilityLabel("Clear search")
                            }
                        }
                        .padding(.horizontal, 12).padding(.bottom, 9).padding(.top, compact ? 26 : 9)
                        Hairline()
                    }
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 0) {
                            if shown.isEmpty {
                                Text(options.isEmpty ? "Nothing to choose" : "No matches").font(Theme.small).foregroundStyle(Theme.secondary).padding(8)
                            }
                            ForEach(Array(shown.enumerated()), id: \.offset) { index, option in
                                row(option, index: index).id(index).onHover { if $0 { lit = index } }
                            }
                        }
                        .padding(4)
                    }
                    // The Mac's popover and the iPad's are a fixed size; the iPhone's is a sheet, so the list takes what it has.
                    .frame(maxHeight: compact ? .infinity : 300)
                }
                .frame(minWidth: 280, idealWidth: 340)
                .focusable(!searchable)
                .focused($listFocused)
                .focusEffectDisabled()
                .onKeyPress(.downArrow) { move(1, proxy); return .handled }
                .onKeyPress(.upArrow) { move(-1, proxy); return .handled }
                .onKeyPress(.return) { chooseLit(); return .handled }
                .onChange(of: query) { lit = 0 }
                .onAppear {
                    lit = options.firstIndex { $0.value == selection } ?? 0
                    searching = searchable
                    if !searchable {
                        // The panel is made key a moment before its first layout, so ask again once it has settled.
                        for delay in [0.0, 0.05, 0.15] { DispatchQueue.main.asyncAfter(deadline: .now() + delay) { listFocused = true } }
                    }
                    // Show the current choice when it is far down a long list.
                    if lit > 4 { DispatchQueue.main.async { proxy.scrollTo(lit, anchor: .center) } }
                }
            }
        }

        private func row(_ option: Option, index: Int) -> some View {
            let isSelected = option.value == selection
            return Button { choose(option.value) } label: {
                Row(isSelected: isSelected, lit: index == lit, option: option) { lit = index }
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(isSelected ? .isSelected : [])
        }
    }

    /// One row of the list. The pointer or the arrow keys light it with a soft rounded fill; so does keyboard focus, in place of the
    /// system's square ring.
    private struct Row: View {
        var isSelected: Bool
        var lit: Bool
        var option: Option
        /// Keyboard focus arrived on this row (Tab): it becomes the lit one, so only one row is ever lit.
        var focusedIn: () -> Void
        private static var height: CGFloat {
            #if os(macOS)
            28
            #else
            44
            #endif
        }
        @Environment(\.isFocused) private var focused

        var body: some View {
            HStack(spacing: 8) {
                RichMenuPicker.markView(option.mark).frame(minWidth: 14)
                Text(option.title).lineLimit(1)
                Spacer(minLength: 8)
                if let detail = option.detail { Text(detail).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
                Lucide("check", size: 12).foregroundStyle(Theme.accent).opacity(isSelected ? 1 : 0)
            }
            .font(Theme.body)
            .foregroundStyle(Theme.primary)
            .padding(.horizontal, 8)
            .frame(minHeight: Self.height)
            .background(lit ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: 6))
            .contentShape(Rectangle())
            .onChange(of: focused) { if focused { focusedIn() } }
        }
    }
}

extension View {
    /// The Mac drops the list down from the field in the app's own panel (`RichDropdown`, corners to match the rows); the iPhone and iPad
    /// use the system's sheet and popover.
    @ViewBuilder func picking<Content: View>(isPresented: Binding<Bool>, @ViewBuilder content: @escaping () -> Content) -> some View {
        #if os(macOS)
        dropdown(isPresented: isPresented, content: content)
        #else
        popover(isPresented: isPresented, arrowEdge: .bottom, content: content)
        #endif
    }
}
