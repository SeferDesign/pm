import SwiftUI
import SeferUI
import SeferBrand

/// What the note editor's "Insert" menu and its typed `/` list are made of: the blocks to put in, and the places to link to.

/// The Insert menu: each block with its icon, in groups, then "Link to…".
struct NoteInsertMenu: View {
    var insert: (NoteBlock) -> Void
    var link: () -> Void

    var body: some View {
        Menu {
            ForEach(Array(NoteBlock.groups.enumerated()), id: \.offset) { _, group in
                Section {
                    ForEach(group) { block in Button(block.title, icon: block.icon) { insert(block) } }
                }
            }
            Section { Button("Link to…", icon: "link-2") { link() } }
        } label: { Label("Insert", icon: "plus") }
        .menuIcons()
        .menuStyle(.button).buttonStyle(.quiet).fixedSize()
        .help("Put a heading, list, table or link in the note")
    }
}

/// The `/` list: the blocks, narrowed by what is typed next.
@MainActor
final class NoteBlockSource: AutocompleteSource {
    let triggers = [AutocompleteTrigger(character: "/", place: .emptyLine)]
    private let insert: (NoteBlock) -> Void

    init(insert: @escaping (NoteBlock) -> Void) { self.insert = insert }

    func items(for token: AutocompleteToken) -> [AutocompleteItem] {
        NoteBlock.matching(token.query).map { block in
            AutocompleteItem(id: block.id, title: block.title, icon: block.icon, run: { [insert] in insert(block) })
        }
    }
}

/// A sheet with a search box over a list: the shell of the link picker. ↑ and ↓ (or Tab and Shift-Tab) move the highlighted row, ↩ takes
/// it, Esc leaves.
private struct PickerSheet<Content: View>: View {
    var title: String
    var prompt: String
    @Binding var query: String
    @Binding var selected: Int
    var count: Int
    var submit: () -> Void
    @ViewBuilder var content: Content
    @Environment(\.dismiss) private var dismiss
    @FocusState private var focused: Bool

    private func move(_ by: Int) {
        guard count > 0 else { return }
        selected = (selected + by + count) % count
    }

    var body: some View {
        #if os(macOS)
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 8) {
                Text(title).font(Theme.heading).foregroundStyle(Theme.primary)
                field
            }
            .padding(12)
            Hairline()
            list
            Hairline()
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.cancel)
            }
            .padding(.horizontal, 12).frame(height: 44)
        }
        .frame(width: 440, height: 420)
        .background(Theme.canvas)
        .onAppear { focused = true }
        #else
        NavigationStack {
            VStack(spacing: 0) {
                field.padding(12)
                Hairline()
                list
            }
            .background(Theme.canvas)
            .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
        .onAppear { focused = true }
        #endif
    }

    private var list: some View {
        ScrollViewReader { proxy in
            ScrollView { VStack(spacing: 0) { content }.padding(.vertical, 4) }
                .onChange(of: selected) { _, now in withAnimation(.none) { proxy.scrollTo(now) } }
        }
    }

    private var field: some View {
        HStack(spacing: 8) {
            Lucide("search").foregroundStyle(Theme.secondary)
            TextField(prompt, text: $query).textFieldStyle(.plain).font(Theme.input).focused($focused).onSubmit(submit)
                .autocorrectionDisabled()
                .onKeyPress(.downArrow) { move(1); return .handled }
                .onKeyPress(.upArrow) { move(-1); return .handled }
                .onKeyPress(KeyEquivalent.tab, phases: .down) { press in
                    move(press.modifiers.contains(.shift) ? -1 : 1)
                    return .handled
                }
        }
        .padding(.horizontal, 10).frame(height: 32)
        .background(Theme.hover, in: RoundedRectangle(cornerRadius: 7))
        .onChange(of: query) { selected = 0 }
    }
}

private struct PickerRow: View {
    var icon: AnyView
    var title: String
    var detail: String = ""
    var highlighted = false
    var action: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                icon.frame(width: 18)
                Text(title).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(1)
                if !detail.isEmpty { Text(detail).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12).padding(.vertical, 7)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(hovering || highlighted ? Theme.hover : .clear)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
    }
}

/// What the menu's "Link to…" opens: clients, projects, tasks and notes to link to. Nothing typed: the clients and the latest notes.
struct NoteLinkPicker: View {
    var clients: [Client]
    /// The note being written, left out of the list of notes.
    var except: Int
    var pick: (NoteLinkTarget) -> Void
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var found: [NoteLinkTarget] = []
    @State private var searching = false
    @State private var selected = 0

    var body: some View {
        PickerSheet(title: "Link to", prompt: "Search clients, projects, tasks and notes", query: $query, selected: $selected, count: found.count,
                    submit: { if found.indices.contains(selected) { choose(found[selected]) } }) {
            ForEach(Array(found.enumerated()), id: \.offset) { index, target in
                PickerRow(icon: AnyView(mark(target.kind)), title: target.title, detail: target.detail, highlighted: index == selected) { choose(target) }.id(index)
            }
            if found.isEmpty, !searching { Text(query.trimmingCharacters(in: .whitespaces).count < 2 ? "Type two letters to search." : "Nothing matches.").font(Theme.small).foregroundStyle(Theme.secondary).padding(12) }
        }
        .task(id: query) { await search() }
    }

    @ViewBuilder private func mark(_ kind: NoteLinkTarget.Kind) -> some View {
        switch kind {
        case .client: Lucide("users", size: 14).foregroundStyle(Theme.secondary)
        case .project: Lucide("folder-kanban", size: 14).foregroundStyle(Theme.secondary)
        case .task: Lucide("circle-dot", size: 14).foregroundStyle(Theme.secondary)
        case .note: Lucide("file-text", size: 14).foregroundStyle(Theme.secondary)
        }
    }

    private func choose(_ target: NoteLinkTarget) {
        dismiss()
        pick(target)
    }

    private func search() async {
        let wanted = query.trimmingCharacters(in: .whitespaces)
        if !wanted.isEmpty { try? await Task.sleep(for: .milliseconds(200)) }
        guard !Task.isCancelled else { return }
        searching = true
        defer { searching = false }
        var results: [NoteLinkTarget] = []
        if wanted.count < 2 {
            results += clients.prefix(8).map(NoteLinkTarget.init(client:))
        } else if let hits = try? await session.get("/search", query: ["q": wanted]) as SearchResults {
            results += hits.clients.prefix(4).map(NoteLinkTarget.init(client:))
            results += hits.projects.prefix(6).map(NoteLinkTarget.init(project:))
            results += hits.tasks.prefix(8).map(NoteLinkTarget.init(task:))
        }
        guard !Task.isCancelled else { return }
        var query = ["limit": "8"]
        if wanted.count >= 2 { query["q"] = wanted }
        if wanted.isEmpty || wanted.count >= 2, let notes = try? await session.get("/notes/pm", query: query) as [PMNote] {
            results += notes.filter { $0.id != except }.prefix(6).map(NoteLinkTarget.init(note:))
        }
        guard !Task.isCancelled else { return }
        found = results
    }
}

extension NoteLinkTarget {
    init(client: Client) { self.init(kind: .client, title: client.name, detail: "client", path: "/clients/\(client.slug)") }
    init(project: Project) { self.init(kind: .project, title: project.name, detail: project.clientName ?? "project", path: "/projects/\(project.id)") }
    init(task: PMTask) {
        self.init(kind: .task, title: [task.externalId, task.title].compactMap { $0 }.joined(separator: " "), detail: [task.clientName, task.projectName].compactMap { $0 }.joined(separator: ", "), path: "/tasks/\(task.id)")
    }
    init(note: PMNote) { self.init(kind: .note, title: note.title, detail: note.client?.name ?? "note", path: "/notes/\(note.id)") }
}
