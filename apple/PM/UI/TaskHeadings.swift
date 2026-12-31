import SwiftUI
import SeferUI
import SeferBrand

/// The client page's heading: a name over a line, which opens what it names where there is something to open.
struct RuledHeading<Trailing: View>: View {
    var title: String
    var open: (() -> Void)?
    @ViewBuilder var trailing: Trailing
    @State private var hovering = false
    @Environment(\.brandCalm) private var calm
    /// The button shows only under the pointer (always on a touch screen).
    private var shows: Bool {
        #if os(macOS)
        hovering
        #else
        true
        #endif
    }

    init(title: String, open: (() -> Void)? = nil, @ViewBuilder trailing: () -> Trailing) {
        self.title = title
        self.open = open
        self.trailing = trailing()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Group {
                    if let open {
                        Button(action: open) { name }.buttonStyle(.plain).help("Open \(title)")
                    } else {
                        name
                    }
                }
                .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 8)
                trailing.opacity(shows ? 1 : 0)
            }
            .frame(minHeight: 30)
            if !calm { Theme.divider.frame(height: 1) }
        }
        // In line with a row's status circle.
        .padding(.horizontal, 10).padding(.top, 14).padding(.bottom, 2)
        .background(Theme.canvas)
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
    }

    private var name: some View { Text(title).font(BrandFont.sized(12.5, weight: .semibold)).foregroundStyle(calm ? Theme.secondary : Theme.primary) }
}

extension RuledHeading where Trailing == EmptyView {
    init(title: String, open: (() -> Void)? = nil) { self.init(title: title, open: open) { EmptyView() } }
}

/// Opens the task a subtask is part of, in the pane or page the app is set to open tasks in. Plain text when pm does not hold the parent.
struct ParentButton: View {
    @Environment(AppRouter.self) private var router
    var task: PMTask
    var title: String

    var body: some View {
        if let id = task.parentId {
            Button { router.openTask(id) } label: { Text(title).lineLimit(2).multilineTextAlignment(.leading) }
                .buttonStyle(.hover).help("Open \(title)").accessibilityHint("Opens the parent task")
        } else {
            Text(title).lineLimit(2)
        }
    }
}

/// "Subtask of …" above a subtask's title, linking to the task it is part of.
struct ParentLink: View {
    var task: PMTask

    var body: some View {
        if let title = task.parentTitle {
            HStack(spacing: 6) {
                Lucide("corner-down-right", size: 12)
                Text("Subtask of")
                ParentButton(task: task, title: title).foregroundStyle(Theme.primary)
            }
            .font(Theme.small).foregroundStyle(Theme.secondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .contain)
        }
    }
}
