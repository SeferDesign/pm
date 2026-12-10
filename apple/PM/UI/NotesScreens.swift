import SwiftUI

// Notes written in pm: the Notes page, the notes on a client's or project's page, the editor (Markdown source with a
// preview), and turning highlighted text into tasks with AI. `pm agent` keeps them in step with `<notes folder>/pm notes/`.

// MARK: List

struct NoteRow: View {
    var note: PMNote
    var showOwner = true
    @State private var hovering = false

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: "doc.text").font(.system(size: 12)).foregroundStyle(Theme.secondary)
            VStack(alignment: .leading, spacing: 4) {
                Text(note.title).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(2)
                FlowLayout(spacing: 6) {
                    if showOwner, let client = note.client { ClientChip(name: client.name, color: Color(hex: client.color)) }
                    if showOwner, let project = note.project { ProjectChip(name: project.name) }
                    if let edited = note.editedText { Text(edited).font(Theme.small).foregroundStyle(Theme.secondary) }
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
        .background(hovering ? Theme.hover : .clear)
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
    }
}

/// Every note, newest first.
struct NotesScreen: View {
    @Environment(AppRouter.self) private var router
    @State private var creating = false

    var body: some View {
        @Bindable var router = router
        NavigationStack(path: $router.path) {
            VStack(spacing: 0) {
                PageTitle(title: "Notes", subtitle: "Kept in step with the pm notes folder on your Mac by pm agent.") {
                    Button { creating = true } label: { Label("New note", systemImage: "plus") }.buttonStyle(.quiet)
                }
                Divider().overlay(Theme.divider)
                Loaded(load: { session in try await session.get("/notes/pm") as [PMNote] }) { notes, _ in
                    ScrollView {
                        LazyVStack(spacing: 0) {
                            if notes.isEmpty { EmptyNote(text: "No notes yet. Make one here, or add a markdown file to the pm notes folder on your Mac.") }
                            ForEach(notes) { note in
                                NavigationLink(value: AppRouter.Destination.note(note.id)) { NoteRow(note: note) }.buttonStyle(.plain)
                                Divider().overlay(Theme.divider)
                            }
                        }
                    }
                }
            }
            .navigationDestination(for: AppRouter.Destination.self) { destination in
                switch destination {
                case .note(let id): NoteEditorScreen(id: id)
                case .project(let ref): ProjectDetailScreen(ref: ref)
                case .client(let slug): ClientDetailScreen(slug: slug)
                }
            }
        }
        .sheet(isPresented: $creating) {
            NewNoteView(projectId: nil, clientSlug: nil) { note in router.path.append(.note(note.id)) }.environment(Shared.session)
        }
    }
}

/// The notes on a client's or project's page, with a button for a new one there.
struct NotesSection: View {
    var projectId: Int?
    var clientSlug: String?
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @State private var creating = false

    var body: some View {
        Loaded(load: { [projectId, clientSlug] session in
            try await session.get("/notes/pm", query: projectId.map { ["project": String($0)] } ?? ["client": clientSlug ?? ""]) as [PMNote]
        }) { notes, _ in
            VStack(spacing: 0) {
                ZStack(alignment: .trailing) {
                    GroupHeader(title: "Notes", count: notes.count, systemImage: "doc.text")
                    Button { creating = true } label: { Label("New note", systemImage: "plus") }.buttonStyle(.quiet).padding(.trailing, 10)
                }
                ForEach(notes) { note in
                    NavigationLink(value: AppRouter.Destination.note(note.id)) { NoteRow(note: note, showOwner: projectId == nil && note.project != nil) }.buttonStyle(.plain)
                    Divider().overlay(Theme.divider)
                }
            }
        }
        .sheet(isPresented: $creating) {
            NewNoteView(projectId: projectId, clientSlug: projectId == nil ? clientSlug : nil) { note in router.path.append(.note(note.id)) }.environment(session)
        }
    }
}

/// A title, and where the note goes (fixed from a client's or project's page; a choice on the Notes page).
struct NewNoteView: View {
    var projectId: Int?
    var clientSlug: String?
    var created: (PMNote) -> Void
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var projects: [Project] = []
    @State private var place = ""
    @State private var saving = false
    @State private var error: String?

    private var fixed: Bool { projectId != nil || clientSlug != nil }
    /// "" (no client), "c:acme" (a client) or "p:12" (a project).
    private var places: [RichMenuPicker<String>.Option] {
        var options: [RichMenuPicker<String>.Option] = [.init("", "No client", mark: .symbol("tray"))]
        var seen = Set<String>()
        for project in projects.sorted(by: { ($0.clientName ?? "", $0.name) < ($1.clientName ?? "", $1.name) }) {
            if let slug = project.clientSlug, seen.insert(slug).inserted {
                options.append(.init("c:\(slug)", project.clientName ?? slug, mark: .color(Color(hex: project.clientColor))))
            }
            options.append(.init("p:\(project.id)", project.name, detail: project.clientName, mark: .color(Color(hex: project.clientColor))))
        }
        return options
    }

    var body: some View {
        #if os(macOS)
        VStack(spacing: 0) {
            form
            Divider().overlay(Theme.divider)
            HStack {
                if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).lineLimit(2) }
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.quiet)
                Button(saving ? "Creating…" : "Create note") { Task { await create() } }.keyboardShortcut(.defaultAction).buttonStyle(.prominent).disabled(saving)
            }
            .padding(12)
        }
        .frame(width: 420)
        #else
        NavigationStack {
            form
                .navigationTitle("New note").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) { Button(saving ? "Creating…" : "Create") { Task { await create() } }.disabled(saving) }
                }
        }
        #endif
    }

    private var form: some View {
        Form {
            TextField("Title", text: $title)
            if !fixed {
                LabeledContent("For") { RichMenuPicker(selection: $place, options: places) }
            }
            #if !os(macOS)
            if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger) }
            #endif
        }
        .formStyle(.grouped)
        .task { if !fixed { projects = (try? await session.get("/projects") as [Project]) ?? [] } }
    }

    private func create() async {
        saving = true
        error = nil
        defer { saving = false }
        var body = NewNoteBody(title: title.trimmingCharacters(in: .whitespaces), project: projectId, client: clientSlug)
        if place.hasPrefix("p:") { body.project = Int(place.dropFirst(2)) }
        if place.hasPrefix("c:") { body.client = String(place.dropFirst(2)) }
        if body.title.isEmpty { body.title = "Untitled" }
        do {
            let note: PMNote = try await session.client().send("POST", "/notes/pm", body: body)
            session.didChangeData()
            dismiss()
            created(note)
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: Editor

/// One note: its Markdown source (saved a second after you stop typing) or a preview. Highlight text and "Make tasks with
/// AI" turns it into tasks you review before they are made.
struct NoteEditorScreen: View {
    var id: Int
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss

    private enum SaveState: Equatable { case saved, saving, failed(String) }

    @State private var note: PMNote?
    @State private var loadError: String?
    @State private var text = ""
    @State private var savedText = ""
    @State private var version = 0
    @State private var selection = ""
    @State private var preview = false
    @State private var state = SaveState.saved
    /// The note as it is elsewhere, when a save was refused because it changed there.
    @State private var theirs: PMNote?
    @State private var deleting = false
    @State private var asking = false
    @State private var aiError: String?
    @State private var suggestion: SuggestedTasks?

    struct SuggestedTasks: Identifiable {
        let id = UUID()
        var tasks: [NoteSuggestion.Suggested]
        var projectId: Int?
    }

    private var statusText: String {
        if theirs != nil { return "Not saved: changed elsewhere" }
        switch state {
        case .saving: return "Saving…"
        case .failed(let message): return "Not saved: \(message)"
        case .saved: return text == savedText ? "Saved" : "Editing…"
        }
    }

    var body: some View {
        Group {
            if let note {
                editor(note)
            } else if let loadError {
                VStack(alignment: .leading, spacing: 8) {
                    Label("Could not open this note", systemImage: "exclamationmark.triangle").font(Theme.heading).foregroundStyle(Theme.danger)
                    Text(loadError).font(Theme.body).foregroundStyle(Theme.secondary)
                }
                .padding(20).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            } else {
                ProgressView().controlSize(.small).frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(Theme.canvas)
        .task { await load() }
        // Saves a second after the last change.
        .task(id: text) {
            guard note != nil, text != savedText, theirs == nil else { return }
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled else { return }
            await save()
        }
        .onDisappear {
            if note != nil, text != savedText, theirs == nil { Task { await save() } }
        }
        .sheet(item: $suggestion) { found in
            NoteTasksView(tasks: found.tasks, projectId: found.projectId).environment(session)
        }
        .confirmationDialog("Delete \(note?.title ?? "this note")?", isPresented: $deleting, titleVisibility: .visible) {
            Button("Delete note", role: .destructive) { Task { await remove() } }
        } message: {
            Text("pm agent removes its file from the pm notes folder on your Mac too.")
        }
    }

    private func editor(_ note: PMNote) -> some View {
        VStack(spacing: 0) {
            PageTitle(title: note.title, subtitle: "\(note.path) · \(statusText)") {
                HStack(spacing: 8) {
                    Picker("Mode", selection: $preview) {
                        Text("Edit").tag(false)
                        Text("Preview").tag(true)
                    }
                    .pickerStyle(.segmented).labelsHidden().fixedSize()
                    Button { Task { await askAI() } } label: {
                        if asking { Label("Asking AI…", systemImage: "hourglass") } else { Label("Make tasks with AI", systemImage: "sparkles") }
                    }
                    .buttonStyle(.quiet)
                    .disabled(asking || preview || selection.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .help("Highlight text in the note, then ask AI to turn it into tasks")
                    Button(role: .destructive) { deleting = true } label: { Label("Delete", systemImage: "trash") }.buttonStyle(.quiet)
                }
            }
            if let theirs { conflictBar(theirs) }
            if let aiError {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Theme.danger)
                    Text(aiError).font(Theme.small).foregroundStyle(Theme.primary)
                    Spacer()
                    Button { self.aiError = nil } label: { Image(systemName: "xmark") }.buttonStyle(.plain).foregroundStyle(Theme.secondary).accessibilityLabel("Dismiss")
                }
                .padding(.horizontal, 20).padding(.vertical, 8).background(Theme.raised)
            }
            if asking {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text("AI is reading the highlighted text…").font(Theme.small).foregroundStyle(Theme.secondary)
                    Spacer()
                }
                .padding(.horizontal, 20).padding(.vertical, 8).background(Theme.raised)
            }
            Divider().overlay(Theme.divider)
            if preview {
                ScrollView { MarkdownView(source: text).padding(20) }
            } else {
                MarkdownTextEditor(text: $text, selection: $selection, selectionAction: (title: "Make tasks with AI", run: { Task { await askAI() } }))
            }
        }
    }

    private func conflictBar(_ theirs: PMNote) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("This note changed somewhere else since you opened it.", systemImage: "exclamationmark.triangle.fill")
                .font(Theme.small.weight(.medium)).foregroundStyle(Theme.danger)
            HStack(spacing: 8) {
                Button("Use theirs") { adopt(theirs) }.buttonStyle(.quiet)
                Button("Keep mine") {
                    version = theirs.version
                    self.theirs = nil
                    Task { await save() }
                }
                .buttonStyle(.prominent)
            }
        }
        .padding(.horizontal, 20).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.raised)
    }

    private func adopt(_ fresh: PMNote) {
        note = fresh
        text = fresh.content ?? ""
        savedText = text
        version = fresh.version
        theirs = nil
        state = .saved
    }

    private func load() async {
        guard note == nil else { return }
        do {
            adopt(try await session.get("/notes/pm/\(id)") as PMNote)
        } catch {
            loadError = error.localizedDescription
        }
    }

    private func save() async {
        guard note != nil, theirs == nil, state != .saving else { return }
        let sending = text
        state = .saving
        do {
            let saved: PMNote = try await session.client().send("PUT", "/notes/pm/\(id)", body: NoteSaveBody(content: sending, baseVersion: version))
            note = saved
            version = saved.version
            savedText = sending
            state = .saved
            session.didChangeData()
        } catch APIError.server(409, _) {
            state = .saved
            theirs = try? await session.get("/notes/pm/\(id)") as PMNote
            if theirs == nil { state = .failed("the note was deleted somewhere else") }
        } catch {
            state = .failed(error.localizedDescription)
        }
        // Typing went on while that was saving: save again.
        if case .saved = state, theirs == nil, text != savedText { await save() }
    }

    private func remove() async {
        do {
            try await session.client().delete("/notes/pm/\(id)")
            note = nil
            session.didChangeData()
            session.show(.success, "Deleted the note")
            dismiss()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }

    /// Hands the highlighted text to AI (through pm agent), waits for its answer (up to four minutes), then shows the tasks.
    private func askAI() async {
        let passage = selection.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !passage.isEmpty, !asking else { return }
        asking = true
        aiError = nil
        defer { asking = false }
        do {
            let question: NoteQuestion = try await session.client().send("POST", "/notes/pm/\(id)/tasks", body: NoteSelectionBody(selection: passage))
            for _ in 0..<120 {
                try await Task.sleep(for: .seconds(2))
                let answer: NoteSuggestion = try await session.get("/notes/pm/suggestions/\(question.id)")
                guard answer.isFinished else { continue }
                if answer.status != "done" {
                    aiError = answer.message ?? "AI could not answer."
                } else if answer.tasks.isEmpty {
                    aiError = "AI found no tasks in that text."
                } else {
                    suggestion = SuggestedTasks(tasks: answer.tasks, projectId: answer.project?.id ?? note?.project?.id)
                }
                return
            }
            aiError = "AI did not answer within four minutes. Is pm agent running?"
        } catch is CancellationError {
        } catch {
            aiError = error.localizedDescription
        }
    }
}

// MARK: Tasks from a note

/// The tasks AI proposed: tick the ones you want, edit them, choose the project, and they are made where it follows its tasks.
struct NoteTasksView: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss

    struct Draft: Identifiable {
        let id = UUID()
        var include = true
        var title: String
        var body: String
    }

    @State private var drafts: [Draft]
    @State private var project: Int
    @State private var projects: [Project] = []
    @State private var destinations: [TaskDestination]?
    @State private var destination = ""
    @State private var saving = false
    @State private var error: String?

    init(tasks: [NoteSuggestion.Suggested], projectId: Int?) {
        _drafts = State(initialValue: tasks.map { Draft(title: $0.title, body: $0.body ?? "") })
        _project = State(initialValue: projectId ?? 0)
    }

    private var usable: [Project] { projects.filter(\.canCreateTasks) }
    private var chosen: TaskDestination? { destinations?.first { $0.key == destination } }
    private var ticked: [Draft] { drafts.filter { $0.include && !$0.title.trimmingCharacters(in: .whitespaces).isEmpty } }
    private var canCreate: Bool { !saving && project != 0 && !ticked.isEmpty && (destinations == nil || !destination.isEmpty) }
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
                .navigationTitle("Tasks from the note").navigationBarTitleDisplayMode(.inline)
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
                Text("AI suggested these from the text you highlighted. Untick any you don't want; they're assigned to you.").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            ForEach($drafts) { $draft in
                Section {
                    Toggle(isOn: $draft.include) {
                        TextField("Title", text: $draft.title)
                    }
                    if draft.include {
                        TextField("Description (Markdown, optional)", text: $draft.body, axis: .vertical).lineLimit(2...8)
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
            do {
                let _: CreatedTask = try await session.client().send("POST", "/tasks", body: NewTaskBody(
                    project: project, title: draft.title.trimmingCharacters(in: .whitespaces), body: text.isEmpty ? nil : text, dueDate: nil,
                    destination: chosen.map { .init(source: $0.source, kind: $0.kind, id: $0.id) }, assignToMe: true))
                drafts.removeAll { $0.id == draft.id }
                made += 1
            } catch {
                self.error = error.localizedDescription
                if made > 0 { session.didChangeData() }
                return
            }
        }
        session.didChangeData()
        session.show(.success, made == 1 ? "Created 1 task" : "Created \(made) tasks")
        dismiss()
    }
}
