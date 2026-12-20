import SwiftUI

/// The tasks AI proposed: tick the ones you want, edit them, choose the project, and they are made where it follows its tasks.
struct NoteTasksView: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss

    struct Draft: Identifiable {
        let id = UUID()
        var include = true
        var title: String
        var body: String
        var hasDue = false
        var due = Date()
        var preview = false
        /// Made somewhere other than the project and place chosen for the rest.
        var custom = false
        var project = 0
        var destination = ""
        /// The title it started with, which is how a checklist item is found again once its task is made (the title can be edited).
        var originalTitle = ""
    }

    /// Where a task goes: its own project and place when it has them, else the ones chosen at the top.
    private struct Place {
        var project: Int
        /// Nil until they are loaded.
        var list: [TaskDestination]?
        var chosen: TaskDestination?
        var ready: Bool { project != 0 && (list == nil ? false : chosen != nil) }
        /// GitHub issues have no due date.
        var dueDateAllowed: Bool { chosen?.supportsDueDate ?? true }
    }

    @State private var drafts: [Draft]
    /// MarkdownTextEditor reports what is highlighted; nothing here uses it.
    @State private var ignoredSelection = ""
    @State private var project: Int
    @State private var projects: [Project] = []
    @State private var destinations: [TaskDestination]?
    @State private var destination = ""
    /// The places of the projects tasks were sent elsewhere to, by project id.
    @State private var otherPlaces: [Int: [TaskDestination]] = [:]
    @State private var saving = false
    @State private var error: String?

    /// Set when the tasks come from text rather than a note (New task's "Detect Tasks"): called with what to tell the person once they are made, so the form behind confirms them and closes.
    var onCreated: ((String) -> Void)?
    /// Set when the tasks are the checklist items the person picked (no AI): told which task each became (by its title), as they are made, so the note can link to them.
    var onMade: (([(title: String, id: Int)]) -> Void)?
    private var fromNote: Bool { onCreated == nil }
    private var fromItems: Bool { onMade != nil }

    init(tasks: [NoteSuggestion.Suggested], projectId: Int?, onCreated: ((String) -> Void)? = nil, onMade: (([(title: String, id: Int)]) -> Void)? = nil) {
        self.onCreated = onCreated
        self.onMade = onMade
        _drafts = State(initialValue: tasks.map { Draft(title: $0.title, body: $0.body ?? "", originalTitle: $0.title) })
        _project = State(initialValue: projectId ?? 0)
    }

    private var usable: [Project] { projects.filter(\.canCreateTasks) }
    private var chosen: TaskDestination? { destinations?.first { $0.key == destination } }
    private func place(_ draft: Draft) -> Place {
        guard draft.custom else { return Place(project: project, list: destinations, chosen: chosen) }
        let list = otherPlaces[draft.project]
        return Place(project: draft.project, list: list, chosen: list?.first { $0.key == draft.destination } ?? list?.first)
    }
    /// The projects whose places the tasks sent elsewhere need.
    private var otherProjects: [Int] { Set(drafts.filter { $0.include && $0.custom && $0.project != 0 }.map(\.project)).sorted() }
    private var ticked: [Draft] { drafts.filter { $0.include && !$0.title.trimmingCharacters(in: .whitespaces).isEmpty } }
    private var canCreate: Bool {
        !saving && !ticked.isEmpty && ticked.allSatisfy { draft in
            draft.custom ? place(draft).ready : project != 0 && (destinations == nil || !destination.isEmpty)
        }
    }
    private var createLabel: String { saving ? "Creating…" : ticked.count == 1 ? "Create 1 task" : "Create \(ticked.count) tasks" }

    var body: some View {
        #if os(macOS)
        VStack(spacing: 0) {
            content
            Hairline()
            HStack(spacing: 8) {
                if let error { Label(error, icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.danger).lineLimit(2) }
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.cancel)
                Button { Task { await create() } } label: { Label(createLabel, icon: "plus") }
                    .keyboardShortcut(.defaultAction).buttonStyle(.prominent).disabled(!canCreate)
                    // ⌘↩ too, as in New task: the description's own ↩ is a new line.
                    .background { Button("") { Task { await create() } }.keyboardShortcut(.return, modifiers: .command).disabled(!canCreate).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true) }
            }
            .padding(.horizontal, 12).frame(height: 44)
        }
        .frame(width: 560, height: 560)
        #else
        NavigationStack {
            content
                .navigationTitle(fromItems ? "Tasks from the list" : fromNote ? "Tasks from the note" : "Tasks from text").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) { Button(saving ? "Creating…" : "Create") { Task { await create() } }.disabled(!canCreate) }
                }
        }
        #endif
    }

    /// Where they go along the top, then one small card per task: tick, title, description, and chips for the due date and a different place.
    private var content: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 6) {
                FlowLayout(spacing: 6) {
                    RichMenuPicker(selection: $project, options: usable.map { .init($0.id, $0.name, detail: $0.clientName, mark: .color(Color(hex: $0.clientColor))) }, placeholder: "Project")
                    if let destinations, !destinations.isEmpty {
                        RichMenuPicker(selection: $destination, options: destinations.map { .init($0.key, $0.place, detail: $0.kindLabel, mark: .source($0.source)) }, quiet: Self.quietPlace)
                            .help("Where the tasks are made")
                    }
                }
                Text(fromItems ? "One task for each checklist item you picked. Change a title, give one a due date, or send one somewhere else; they're assigned to you, and the note links to each once it is made."
                     : "AI suggested these from \(fromNote ? "the text you highlighted, or the whole note" : "the text you selected"). Untick any you don't want, give one a due date, or send one somewhere else; they're assigned to you.")
                    .font(Theme.small).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12).padding(.vertical, 10)
            Hairline()
            ScrollView {
                LazyVStack(spacing: 8) {
                    ForEach($drafts) { $draft in card($draft) }
                    #if !os(macOS)
                    if let error { Label(error, icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.danger).frame(maxWidth: .infinity, alignment: .leading) }
                    #endif
                }
                .padding(12)
            }
        }
        .background(Theme.canvas)
        .task {
            do {
                projects = try await session.get("/projects") as [Project]
                if !usable.contains(where: { $0.id == project }) { project = usable.count == 1 ? usable[0].id : 0 }
                if usable.isEmpty { error = "Connect a project to GitHub, ClickUp or Linear first." }
            } catch {
                self.error = error.localizedDescription
            }
        }
        .task(id: project) { await loadDestinations() }
        .task(id: otherProjects) { await loadOtherPlaces() }
    }

    #if os(macOS)
    private static let quietPlace = true
    /// The editor insets its text 16 and 14 pt; pulled back to line up with the title above it.
    private static let editorShift = CGSize(width: -12, height: -10)
    #else
    private static let quietPlace = false
    private static let editorShift = CGSize(width: -10, height: -9)
    #endif

    private func card(_ draft: Binding<Draft>) -> some View {
        let there = place(draft.wrappedValue)
        let on = draft.wrappedValue.include
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Button { draft.wrappedValue.include.toggle() } label: { Lucide(on ? "circle-check" : "circle", size: 16).foregroundStyle(on ? Theme.accent : Theme.tertiary) }
                    .buttonStyle(.plain).accessibilityLabel("Create this task").accessibilityValue(on ? "On" : "Off").accessibilityAddTraits(.isToggle)
                TextField("Title", text: draft.title)
                    .textFieldStyle(.plain).font(.system(size: 14, weight: .medium)).disabled(!on)
                if on { PreviewEye(on: draft.preview) }
            }
            if on {
                Group {
                    if draft.wrappedValue.preview {
                        MarkdownPreview(source: draft.wrappedValue.body)
                    } else {
                        MarkdownTextEditor(text: draft.body, selection: $ignoredSelection, selectionAction: nil)
                            .overlay(alignment: .topLeading) {
                                if draft.wrappedValue.body.isEmpty { Text("Add a description…").font(Theme.body).foregroundStyle(Theme.tertiary).padding(.leading, 21).padding(.top, 14).allowsHitTesting(false) }
                            }
                            .padding(.leading, Self.editorShift.width).padding(.top, Self.editorShift.height)
                    }
                }
                .frame(minHeight: 48, maxHeight: 140)
                FlowLayout(spacing: 6) {
                    DueDateChip(hasDue: draft.hasDue, due: draft.due, allowed: there.dueDateAllowed)
                    OptionChip(title: "Somewhere else", icon: "folder-input", on: draft.wrappedValue.custom) {
                        draft.wrappedValue.custom.toggle()
                        if draft.wrappedValue.custom && draft.wrappedValue.project == 0 { draft.wrappedValue.project = project; draft.wrappedValue.destination = destination }
                    }
                    .help("Make this one in another project, or another place, than the rest")
                    if draft.wrappedValue.custom {
                        RichMenuPicker(selection: Binding(get: { draft.wrappedValue.project }, set: { draft.wrappedValue.project = $0; draft.wrappedValue.destination = "" }),
                                       options: usable.map { .init($0.id, $0.name, detail: $0.clientName, mark: .color(Color(hex: $0.clientColor))) }, placeholder: "Project")
                        if let list = there.list, !list.isEmpty {
                            RichMenuPicker(selection: Binding(get: { there.chosen?.key ?? "" }, set: { draft.wrappedValue.destination = $0 }),
                                           options: list.map { .init($0.key, $0.place, detail: $0.kindLabel, mark: .source($0.source)) }, quiet: Self.quietPlace)
                        }
                    }
                }
            }
        }
        .padding(10)
        .background(Theme.hover.opacity(on ? 1 : 0.5), in: RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.divider, lineWidth: 1))
        .opacity(on ? 1 : 0.7)
    }

    private func loadOtherPlaces() async {
        for id in otherProjects where otherPlaces[id] == nil {
            do {
                let found: TaskDestinations = try await session.get("/projects/\(id)/destinations")
                otherPlaces[id] = found.destinations
                if found.destinations.isEmpty, let problem = found.problems?.first { error = problem }
            } catch {
                otherPlaces[id] = []
                self.error = error.localizedDescription
            }
        }
    }

    private func loadDestinations() async {
        destinations = nil
        destination = ""
        guard project != 0 else { return }
        do {
            let found: TaskDestinations = try await session.get("/projects/\(project)/destinations")
            destinations = found.destinations
            destination = found.destinations.first?.key ?? ""
            if found.destinations.isEmpty, let problem = found.problems?.first { error = problem }
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// Makes the ticked tasks one by one. Ones already made leave the list, so trying again after a failure doesn't repeat them.
    private func create() async {
        saving = true
        error = nil
        defer { saving = false }
        var made = 0
        var madeTasks: [(title: String, id: Int)] = []
        // The note links to the tasks that were made, also when a later one failed.
        defer { if !madeTasks.isEmpty { onMade?(madeTasks) } }
        for draft in ticked {
            let text = draft.body.trimmingCharacters(in: .whitespacesAndNewlines)
            let there = place(draft)
            do {
                let created: CreatedTask = try await session.client().send("POST", "/tasks", body: NewTaskBody(
                    project: there.project, title: draft.title.trimmingCharacters(in: .whitespaces), body: text.isEmpty ? nil : text, dueDate: draft.hasDue && there.dueDateAllowed ? Day.string(draft.due) : nil,
                    destination: there.chosen.map { .init(source: $0.source, kind: $0.kind, id: $0.id) }, assignToMe: true))
                madeTasks.append((draft.originalTitle, created.id))
                drafts.removeAll { $0.id == draft.id }
                made += 1
            } catch {
                self.error = error.localizedDescription
                if made > 0 { session.didChangeData() }
                return
            }
        }
        session.didChangeData()
        let said = made == 1 ? "Created 1 task" : "Created \(made) tasks"
        if let onCreated { onCreated(said) } else { session.show(.success, said) }
        dismiss()
    }
}

extension String {
    var isBlank: Bool { trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
}
