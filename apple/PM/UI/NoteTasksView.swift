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

    /// Set when the tasks come from text rather than a note (New task's "Make tasks from text"): called with what to tell the person once they are made, so the form behind confirms them and closes.
    var onCreated: ((String) -> Void)?
    private var fromNote: Bool { onCreated == nil }

    init(tasks: [NoteSuggestion.Suggested], projectId: Int?, onCreated: ((String) -> Void)? = nil) {
        self.onCreated = onCreated
        _drafts = State(initialValue: tasks.map { Draft(title: $0.title, body: $0.body ?? "") })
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
            form
            Divider().overlay(Theme.divider)
            HStack {
                if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).lineLimit(2) }
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.quiet)
                Button(createLabel) { Task { await create() } }.keyboardShortcut(.defaultAction).buttonStyle(.prominent).disabled(!canCreate)
            }
            .padding(12)
        }
        .frame(width: 540, height: 600)
        #else
        NavigationStack {
            form
                .navigationTitle(fromNote ? "Tasks from the note" : "Tasks from text").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) { Button(saving ? "Creating…" : "Create") { Task { await create() } }.disabled(!canCreate) }
                }
        }
        #endif
    }

    private var form: some View {
        Form {
            Section {
                LabeledContent("Project") {
                    RichMenuPicker(selection: $project, options: usable.map { .init($0.id, $0.name, detail: $0.clientName, mark: .color(Color(hex: $0.clientColor))) })
                }
                if let destinations, !destinations.isEmpty {
                    LabeledContent("Create in") {
                        RichMenuPicker(selection: $destination, options: destinations.map { .init($0.key, $0.place, detail: $0.kindLabel, mark: .source($0.source)) })
                    }
                }
            } footer: {
                Text("AI suggested these from \(fromNote ? "the text you highlighted, or the whole note" : "the text you selected"). Untick any you don't want, give one a due date, or send one somewhere else; they're assigned to you.").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            ForEach($drafts) { $draft in
                Section {
                    Toggle(isOn: $draft.include) {
                        TextField("Title", text: $draft.title)
                    }
                    if draft.include {
                        let there = place(draft)
                        if there.dueDateAllowed {
                            HStack(spacing: 10) {
                                Toggle("Due date", isOn: $draft.hasDue)
                                Button("Today") { draft.hasDue = true; draft.due = Day.date(Day.today()) ?? Date() }
                                    .buttonStyle(.quiet)
                                    .help("Make it due today")
                            }
                            if draft.hasDue { DatePicker("Due", selection: $draft.due, displayedComponents: .date) }
                        } else {
                            Text("GitHub issues have no due date.").font(Theme.small).foregroundStyle(Theme.secondary)
                        }
                        Toggle("Somewhere else", isOn: Binding(get: { draft.custom }, set: { on in
                            draft.custom = on
                            if on && draft.project == 0 { draft.project = project; draft.destination = destination }
                        }))
                        .help("Make this one in another project, or another place, than the rest")
                        if draft.custom {
                            LabeledContent("Project") {
                                RichMenuPicker(selection: Binding(get: { draft.project }, set: { draft.project = $0; draft.destination = "" }),
                                               options: usable.map { .init($0.id, $0.name, detail: $0.clientName, mark: .color(Color(hex: $0.clientColor))) })
                            }
                            if let list = there.list, !list.isEmpty {
                                LabeledContent("Create in") {
                                    RichMenuPicker(selection: Binding(get: { there.chosen?.key ?? "" }, set: { draft.destination = $0 }),
                                                   options: list.map { .init($0.key, $0.place, detail: $0.kindLabel, mark: .source($0.source)) })
                                }
                            }
                        }
                    }
                }
                if draft.include {
                    // Written and previewed as Markdown, full width, as New task's description is.
                    Section {
                        Group {
                            if draft.preview {
                                ScrollView {
                                    if draft.body.isBlank {
                                        Text("Nothing written yet.").font(Theme.small).foregroundStyle(Theme.secondary).frame(maxWidth: .infinity, alignment: .leading)
                                    } else {
                                        MarkdownView(source: draft.body)
                                    }
                                }
                            } else {
                                MarkdownTextEditor(text: $draft.body, selection: $ignoredSelection, selectionAction: nil)
                            }
                        }
                        .frame(minHeight: 140)
                    } header: {
                        HStack {
                            Text("Description")
                            Spacer()
                            Picker("Mode", selection: $draft.preview) {
                                Text("Write").tag(false)
                                Text("Preview").tag(true)
                            }
                            .pickerStyle(.segmented).labelsHidden().fixedSize()
                        }
                    }
                }
            }
            #if !os(macOS)
            if let error { Section { Text(error).font(Theme.small).foregroundStyle(Theme.danger) } }
            #endif
        }
        .formStyle(.grouped)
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
        for draft in ticked {
            let text = draft.body.trimmingCharacters(in: .whitespacesAndNewlines)
            let there = place(draft)
            do {
                let _: CreatedTask = try await session.client().send("POST", "/tasks", body: NewTaskBody(
                    project: there.project, title: draft.title.trimmingCharacters(in: .whitespaces), body: text.isEmpty ? nil : text, dueDate: draft.hasDue && there.dueDateAllowed ? Day.string(draft.due) : nil,
                    destination: there.chosen.map { .init(source: $0.source, kind: $0.kind, id: $0.id) }, assignToMe: true))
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
