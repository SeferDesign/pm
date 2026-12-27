import SwiftUI
import SeferUI
import SeferBrand

/// The three types of agent pm starts, and which one a button offers first: the type last started on the task, else on its project (as the API
/// says, `last_agent_type`), else coding where there is a folder to work in, and research where there is none. Design (the AI working in the
/// design tools connected in Settings) is first only once it has been used.
enum AgentType: String {
    case coding, research, design

    var title: String { self == .coding ? "Code" : self == .research ? "Research" : "Design" }
    var icon: String { self == .coding ? "rocket" : self == .research ? "search" : "palette" }

    /// The last one used, if it can be used here, else coding when it can, else research; nil when none can.
    static func suggested(last: String?, canCode: Bool, canResearch: Bool, canDesign: Bool = false) -> AgentType? {
        if last == "design" && canDesign { return .design }
        if last == "research" && canResearch { return .research }
        if last == "coding" && canCode { return .coding }
        if canCode { return .coding }
        return canResearch ? .research : nil
    }
}

/// One entry in a split button's menu.
struct SplitMenuItem: Identifiable {
    var id: String
    var title: String
    var icon: String
    var detail: String?
    var enabled = true
    var action: () -> Void
}

/// One button, as Gmail's Send: the main action with an arrow at its end that drops down the other ways (`groups`, each drawn apart from the
/// next). A group with nothing in it is left out. `prominent` fills it with the accent; otherwise it is quiet, for a page that has a main
/// button already.
struct AgentSplitButton: View {
    var title: String
    var icon: String
    var help: String
    var prominent = true
    var defaultAction = false
    /// Taller, and as wide as it is given.
    var wide = false
    var groups: [[SplitMenuItem]]
    var menuLabel = "More ways to start"
    var action: () -> Void
    @State private var open = false

    private var shown: [[SplitMenuItem]] { groups.filter { !$0.isEmpty } }

    var body: some View {
        HStack(spacing: 0) {
            if defaultAction {
                Button(action: action) { Label(title, icon: icon) }.buttonStyle(SplitButtonStyle(leading: true, prominent: prominent)).keyboardShortcut(.defaultAction).help(help)
            } else {
                Button(action: action) { Label(title, icon: icon) }.buttonStyle(SplitButtonStyle(leading: true, prominent: prominent, wide: wide)).help(help)
            }
            // One rule between the halves: the quiet button's outline is drawn once around both (below), so the seam is this line alone.
            Rectangle().fill(prominent ? Theme.onAccent.opacity(0.3) : Theme.divider).frame(width: 1, height: prominent ? 26 : 24)
            #if os(macOS)
            Button { open = true } label: { Lucide("chevron-down", size: 12) }
                .buttonStyle(SplitButtonStyle(leading: false, prominent: prominent, tall: wide))
                .accessibilityLabel(menuLabel)
                .dropdown(isPresented: $open) {
                    VStack(spacing: 0) {
                        ForEach(Array(shown.enumerated()), id: \.offset) { index, group in
                            if index > 0 { Hairline().padding(.vertical, 4) }
                            ForEach(group) { item in
                                Button { open = false; item.action() } label: {
                                    HStack(spacing: 8) {
                                        Lucide(item.icon, size: 14).foregroundStyle(Theme.secondary)
                                        Text(item.title)
                                        Spacer(minLength: 12)
                                        if let detail = item.detail { Text(detail).font(Theme.small).foregroundStyle(Theme.secondary) }
                                    }
                                    .font(Theme.body).foregroundStyle(Theme.primary)
                                    .padding(.horizontal, 8).frame(minHeight: 28).contentShape(Rectangle())
                                }
                                .buttonStyle(.hover).disabled(!item.enabled)
                            }
                        }
                    }
                    .padding(DropdownShape.gap).frame(minWidth: 220)
                }
            #else
            Menu {
                ForEach(Array(shown.enumerated()), id: \.offset) { _, group in
                    Section {
                        ForEach(group) { item in Button(item.title, icon: item.icon) { item.action() }.disabled(!item.enabled) }
                    }
                }
            } label: { Lucide("chevron-down", size: 12) }
                .menuStyle(.button).buttonStyle(SplitButtonStyle(leading: false, prominent: prominent, tall: wide))
                .accessibilityLabel(menuLabel)
            #endif
        }
        .overlay { if !prominent { RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(Theme.divider, lineWidth: 1) } }
    }
}

/// One half of a split button: the accent fill (or the quiet one), rounded only on its outer end.
struct SplitButtonStyle: ButtonStyle {
    var leading: Bool
    var prominent = true
    var wide = false
    var tall = false
    @Environment(\.isEnabled) private var enabled
    @State private var hovering = false

    func makeBody(configuration: Configuration) -> some View {
        let fill: Color = prominent ? Theme.accent : (configuration.isPressed || hovering ? Theme.selected : Theme.hover)
        configuration.label
            .labelStyle(.titleAndIcon)
            .font(Theme.small.weight(.medium)).lineLimit(1).fixedSize()
            .foregroundStyle(prominent ? Theme.onAccent : Theme.primary)
            .padding(.horizontal, leading ? 10 : 7)
            .frame(maxWidth: wide ? .infinity : nil)
            .frame(height: large ? (Theme.scale > 1 ? 48 : 34) : 26)
            .background(fill, in: shape)
            .opacity(!enabled ? 0.4 : configuration.isPressed ? 0.8 : prominent && hovering ? 0.9 : 1)
            .onHover { hovering = $0 }
    }

    private var large: Bool { wide || tall }

    private var shape: UnevenRoundedRectangle {
        // The large one under the thumb is a capsule, as the actions beside it are.
        let radius: CGFloat = large && Theme.scale > 1 ? 24 : 6
        return UnevenRoundedRectangle(topLeadingRadius: leading ? radius : 0, bottomLeadingRadius: leading ? radius : 0, bottomTrailingRadius: leading ? 0 : radius, topTrailingRadius: leading ? 0 : radius)
    }
}
