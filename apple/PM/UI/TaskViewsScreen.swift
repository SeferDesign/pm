import SwiftUI
import SeferUI
import SeferBrand

/// What can be done with a saved view, the same on its own page and in the list of views: hide it from the sidebar while empty, rename it
/// (the caller asks for the name) or delete it.
struct TaskViewMenuItems: View {
    var view: SavedTaskView
    var rename: () -> Void
    @Environment(AppSession.self) private var session

    var body: some View {
        Section {
            Button(view.hideWhenEmpty == true ? "Show when empty" : "Hide when empty", icon: view.hideWhenEmpty == true ? "eye" : "eye-off") {
                Task { await session.setHiddenWhenEmpty(view.id, view.hideWhenEmpty != true) }
            }
        }
        Section {
            Button("Rename…", icon: "pencil", action: rename)
        }
        Section {
            Button("Delete view", icon: "trash-2", role: .destructive) { Task { await session.deleteView(view) } }
        }
    }
}

/// Views: every saved view of Tasks, the ones hidden from the sidebar too, each with how many tasks it lists.
struct TaskViewsScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @State private var renaming: SavedTaskView?
    @State private var name = ""

    var body: some View {
        VStack(spacing: 0) {
            PageTitle("Views")
            HeaderRule()
            if session.savedViews.isEmpty {
                EmptyNote(text: "No views yet. Filter Tasks, then Save view.")
                Spacer(minLength: 0)
            } else {
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(session.savedViews) { view in
                            if view.id != session.savedViews.first?.id { Hairline() }
                            row(view)
                        }
                    }
                    .listCard()
                }
                    .scrollColumn(inset: 24)
                .refreshable { await session.loadOverview() }
            }
        }
        .task(id: session.revision) { await session.loadViewCounts() }
        .alert("Rename view", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } }), presenting: renaming) { view in
            TextField("Name", text: $name)
            Button("Save") {
                let kept = name.split(whereSeparator: \.isWhitespace).joined(separator: " ")
                if !kept.isEmpty { Task { _ = await session.renameView(view.id, to: kept) } }
            }
            Button("Cancel", role: .cancel) {}
        }
    }

    private func row(_ view: SavedTaskView) -> some View {
        HStack(spacing: 10) {
            Button { router.showView(view.id) } label: {
                HStack(spacing: 10) {
                    Text(view.name).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(1)
                    if view.hideWhenEmpty == true {
                        Lucide("eye-off", size: 14).foregroundStyle(Theme.tertiary).help("Hidden when empty").accessibilityLabel("Hidden when empty")
                    }
                    Spacer()
                    if let count = session.viewCounts[view.id] {
                        Text(count == 0 ? "Empty" : String(count)).font(Theme.small).monospacedDigit().foregroundStyle(Theme.secondary)
                    }
                }
                .frame(maxHeight: .infinity).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Menu {
                TaskViewMenuItems(view: view) { name = view.name; renaming = view }
            } label: {
                Lucide("ellipsis", size: 16)
                    #if !os(macOS)
                    .frame(width: Theme.touchHeight, height: Theme.touchHeight).contentShape(Rectangle())
                    #endif
            }
            .menuIcons()
            #if os(macOS)
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
            #endif
            .accessibilityLabel("\(view.name) actions")
        }
        .padding(.horizontal, 14).frame(height: 46)
    }
}
