import SwiftUI

// Notes written in pm: the Notes page, the notes on a client's or project's page, the editor (Markdown source with a
// preview), and turning highlighted text into tasks with AI. `pm agent` keeps them in step with `~/.pm/notes/`.

// MARK: List

struct NoteRow: View {
    var note: PMNote
    var showOwner = true
    var showTask = true
    @State private var hovering = false

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Lucide("file-text", size: 12).foregroundStyle(Theme.secondary)
            VStack(alignment: .leading, spacing: 4) {
                Text(note.title).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(2)
                FlowLayout(spacing: 6) {
                    if showTask, let task = note.task {
                        HStack(spacing: 4) {
                            SourceLogo(source: task.source ?? "", size: 11)
                            Text([task.externalId, task.title].compactMap { $0 }.joined(separator: " ")).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1)
                        }
                    }
                    if showOwner, let client = note.client { ClientChip(name: client.name, color: Color(hex: client.color)) }
                    if showOwner, let project = note.project { ProjectChip(name: project.name) }
                    // In a list the ones in step are the norm, so only the exceptions are marked.
                    if let mark = note.syncMark, mark.tone != .ok { NoteSyncChip(mark: mark) }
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

// MARK: Sync with the Mac

extension NoteSyncTone {
    var color: Color {
        switch self {
        case .ok: Theme.success
        case .warn: Theme.inProgress
        case .bad: Theme.danger
        case .idle: Theme.tertiary
        }
    }
}

/// "Waiting for Mac", "On your Mac" or "Conflict copy".
struct NoteSyncChip: View {
    var mark: NoteSyncMark

    private var symbol: String {
        switch mark.text {
        case "Conflict copy": "triangle-alert"
        case "Waiting for Mac": "refresh-cw"
        default: "circle-check"
        }
    }

    var body: some View {
        Chip(mark.text, icon: symbol, tint: mark.tone.color).help(mark.detail).accessibilityHint(mark.detail)
    }
}

/// One status line, as a bar: how the notes are doing with the copy on your Mac (`~/.pm/notes`), and **Sync now**.
struct NotesSyncLine: View {
    var status: NotesSyncStatus
    var syncing = false
    var syncNow: () -> Void

    var body: some View {
        let line = status.line()
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Circle().fill(line.tone.color).frame(width: 7, height: 7)
                Text(line.text).font(Theme.small).foregroundStyle(Theme.primary).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 8)
                Button(action: syncNow) {
                    Label(syncing ? "Syncing…" : "Sync now", icon: "refresh-cw").fixedSize()
                }
                .buttonStyle(.quiet)
                .disabled(syncing || !status.agent.online)
                .help(status.agent.online ? "Ask pm agent to sync the notes now" : "pm agent is not running on your Mac")
            }
            if status.conflictCopies > 0 {
                Label("\(status.conflictCopies) conflict \(status.conflictCopies == 1 ? "copy" : "copies") to merge: pm kept its version and your Mac's beside it.", icon: "triangle-alert")
                    .font(Theme.small).foregroundStyle(Theme.inProgress)
            }
        }
        .padding(.horizontal, 20).padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.raised)
        .overlay(alignment: .bottom) { Divider().overlay(Theme.divider) }
    }
}

/// The Notes page's sync bar: keeps itself fresh (the agent syncs every 15 seconds) and asks the agent to sync straight away
/// and says what came of it.
struct NotesSyncBar: View {
    @Environment(AppSession.self) private var session
    @State private var status: NotesSyncStatus?
    @State private var syncing = false

    var body: some View {
        Group {
            if let status { NotesSyncLine(status: status, syncing: syncing) { Task { await syncNow() } } }
        }
        .task(id: session.revision) {
            while !Task.isCancelled {
                await refresh()
                try? await Task.sleep(for: .seconds(10))
            }
        }
    }

    private func refresh() async {
        // A server older than this has no sync status: the bar just isn't shown.
        if let fresh = try? await session.get("/notes/sync") as NotesSyncStatus { status = fresh }
    }

    private func syncNow() async {
        syncing = true
        defer { syncing = false }
        do {
            let queued: QueuedNotesSync = try await session.client().send("POST", "/notes/sync")
            for _ in 0..<30 {
                try await Task.sleep(for: .seconds(1))
                let state: LaunchState = try await session.get("/launches/\(queued.id)")
                switch state.status {
                case "done":
                    session.show(.success, state.message ?? "Notes are in step.")
                case "failed", "expired":
                    session.show(.failure, state.message ?? "pm agent did not pick the sync up. Is it running?")
                default:
                    continue
                }
                await refresh()
                session.didChangeData()
                return
            }
            session.show(.failure, "The sync is still waiting for pm agent.")
        } catch is CancellationError {
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// Every note, newest first.
struct NotesScreen: View {
    @Environment(AppRouter.self) private var router
    /// False inside the iPhone's More stack, which pushes the notes itself.
    var stacked = true
    @State private var creating = false
    @State private var search = ""
    /// What the list was last asked for: `search` once typing has paused, so each key does not reload the list.
    @State private var searched = ""

    var body: some View {
        PageStack(stacked: stacked) {
            VStack(spacing: 0) {
                PageTitle(title: "Notes") {
                    // On the Mac Record meeting and New note are in the window's toolbar.
                    #if !os(macOS)
                    Button { creating = true } label: { Label("New note", icon: "plus") }.buttonStyle(.quiet)
                    #endif
                }
                Divider().overlay(Theme.divider)
                NotesSyncBar()
                SearchField(prompt: "Search titles, text, clients and projects", text: $search)
                    .padding(.horizontal, 14).padding(.vertical, 8)
                Divider().overlay(Theme.divider)
                Loaded(load: { [searched] session in try await session.get("/notes/pm", query: searched.isEmpty ? [:] : ["q": searched]) as [PMNote] }) { notes, reload in
                    ScrollView {
                        LazyVStack(spacing: 0) {
                            if notes.isEmpty { EmptyNote(text: searched.isEmpty ? "No notes yet. Make one here, or add a markdown file to ~/.pm/notes on your Mac." : "No notes match.") }
                            ForEach(notes) { note in
                                NavigationLink(value: AppRouter.Destination.note(note.id)) { NoteRow(note: note) }.buttonStyle(.plain)
                                Divider().overlay(Theme.divider)
                            }
                        }
                    }
                    .refreshable { await reload() }
                }
                .id(searched)
            }
            .task(id: search) {
                let wanted = search.trimmingCharacters(in: .whitespaces)
                if wanted == searched { return }
                try? await Task.sleep(for: .milliseconds(300))
                if !Task.isCancelled { searched = wanted }
            }
            .newTaskToolbar()
            .launcherToolbar()
            #if os(macOS)
            .toolbar {
                ToolbarItemGroup(placement: .primaryAction) {
                    RecordMeetingButton(inToolbar: true)
                    Button { creating = true } label: { Label("New note", icon: "plus").labelStyle(.titleAndIcon) }.help("New note")
                }
            }
            #endif
        }
        .sheet(isPresented: $creating) {
            NewNoteView(projectId: nil, clientSlug: nil) { note in router.path.append(.note(note.id)) }.environment(Shared.session)
        }
    }
}

/// The notes on a client's, project's or task's page (a task's notes show on its project and client too), with a button
/// for a new one there.
struct NotesSection: View {
    var projectId: Int?
    var clientSlug: String?
    var taskId: Int?
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @State private var creating = false

    private var query: [String: String] {
        if let taskId { return ["task": String(taskId)] }
        if let projectId { return ["project": String(projectId)] }
        return ["client": clientSlug ?? ""]
    }

    /// From a task (shown beside a page, or in a sheet on iPhone) a note opens on the Notes page.
    private func openFromTask(_ id: Int) {
        router.selectedTaskID = nil
        router.open(.note(id))
    }

    var body: some View {
        Loaded(load: { [query] session in
            try await session.get("/notes/pm", query: query) as [PMNote]
        }) { notes, _ in
            VStack(spacing: 0) {
                ZStack(alignment: .trailing) {
                    GroupHeader(title: "Notes", count: notes.count, icon: "file-text")
                    HStack(spacing: 4) {
                        #if os(macOS)
                        RecordMeetingButton(task: taskId, project: taskId == nil ? projectId : nil, client: taskId == nil && projectId == nil ? clientSlug : nil)
                        #endif
                        Button { creating = true } label: { Label("New note", icon: "plus") }.buttonStyle(.quiet)
                    }
                    .padding(.trailing, 10)
                }
                ForEach(notes) { note in
                    if taskId != nil {
                        Button { openFromTask(note.id) } label: { NoteRow(note: note, showOwner: false, showTask: false) }.buttonStyle(.plain)
                    } else {
                        NavigationLink(value: AppRouter.Destination.note(note.id)) { NoteRow(note: note, showOwner: projectId == nil && note.project != nil) }.buttonStyle(.plain)
                    }
                    Divider().overlay(Theme.divider)
                }
            }
        }
        .sheet(isPresented: $creating) {
            NewNoteView(projectId: taskId == nil ? projectId : nil, clientSlug: taskId == nil && projectId == nil ? clientSlug : nil, taskId: taskId) { note in
                if taskId != nil { openFromTask(note.id) } else { router.path.append(.note(note.id)) }
            }
            .environment(session)
        }
    }
}

/// Where a note goes, in two steps: the client (Standalone to begin with), then, once that client has projects, one of them (or none).
/// Used by New note and by New recording.
struct NotePlacePicker: View {
    @Binding var client: String
    @Binding var project: Int
    var clients: [Client]
    var projects: [Project]

    private var clientOptions: [RichMenuPicker<String>.Option] {
        [.init("", "Standalone", mark: .symbol("inbox"))]
            + clients.filter { $0.archived != true }.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
                .map { .init($0.slug, $0.name, mark: .color(Color(hex: $0.color))) }
    }

    private var clientProjects: [Project] {
        projects.filter { $0.clientSlug == client }.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    private var projectOptions: [RichMenuPicker<Int>.Option] {
        let color = Color(hex: clients.first { $0.slug == client }?.color)
        return [.init(0, "No project", mark: .symbol("inbox"))] + clientProjects.map { .init($0.id, $0.name, mark: .color(color)) }
    }

    var body: some View {
        Group {
            LabeledContent("Client") { RichMenuPicker(selection: $client, options: clientOptions) }
            if !client.isEmpty, !clientProjects.isEmpty {
                LabeledContent("Project") { RichMenuPicker(selection: $project, options: projectOptions) }
            }
        }
        // Another client: its projects start again from none.
        .onChange(of: client) { project = 0 }
    }
}

/// A title, and where the note goes (fixed from a client's or project's page; a choice on the Notes page).
struct NewNoteView: View {
    var projectId: Int?
    var clientSlug: String?
    var taskId: Int? = nil
    var created: (PMNote) -> Void
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var clients: [Client] = []
    @State private var projects: [Project] = []
    /// What the note is for, in two steps: the client's slug ("" for standalone), then one of its projects (0 for none).
    @State private var client = ""
    @State private var project = 0
    @State private var saving = false
    @State private var error: String?

    private var fixed: Bool { projectId != nil || clientSlug != nil || taskId != nil }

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
                NotePlacePicker(client: $client, project: $project, clients: clients, projects: projects)
            }
            #if !os(macOS)
            if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger) }
            #endif
        }
        .formStyle(.grouped)
        .task {
            guard !fixed else { return }
            async let loadedClients = try? session.get("/clients") as [Client]
            async let loadedProjects = try? session.get("/projects") as [Project]
            clients = await loadedClients ?? []
            projects = await loadedProjects ?? []
        }
    }

    private func create() async {
        saving = true
        error = nil
        defer { saving = false }
        var body = NewNoteBody(title: title.trimmingCharacters(in: .whitespaces), task: taskId, project: projectId, client: clientSlug)
        if !fixed {
            if project != 0 { body.project = project } else if !client.isEmpty { body.client = client }
        }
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
    @Environment(AppRouter.self) private var router
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase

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
    @State private var clients: [Client] = []
    @State private var projects: [Project] = []
    @State private var retying = false
    /// Failed saves in a row, which spaces out the automatic tries.
    @State private var failedSaves = 0
    #if os(macOS)
    @State private var renaming = false
    /// The other note of a recorded meeting's pair (the transcript beside Notes.md, or Notes.md for the transcript).
    @State private var companion: PMNote?
    #endif
    /// What is highlighted in the transcript beside the notes (Mac only; always empty elsewhere).
    @State private var paneSelection = ""
    /// Which of the two highlights (the note's own, or the transcript's) was made last, so Make tasks with AI uses that one.
    @State private var selectedInPane = false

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
        case .saved:
            guard text == savedText else { return "Editing…" }
            // Saved to pm, and whether the file on the Mac has it yet.
            guard let mark = note?.syncMark, note?.conflictCopy != true else { return "Saved" }
            return "Saved · \(mark.text)"
        }
    }

    var body: some View {
        Group {
            if let note {
                editor(note)
            } else if let loadError {
                VStack(alignment: .leading, spacing: 8) {
                    Label("Could not open this note", icon: "triangle-alert").font(Theme.heading).foregroundStyle(Theme.danger)
                    Text(loadError).font(Theme.body).foregroundStyle(Theme.secondary)
                }
                .padding(20).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            } else {
                ProgressView().controlSize(.small).frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(Theme.canvas)
        #if os(macOS)
        .noteTasksSidebar(noteId: id, tie: note?.tieValue ?? "none", currentTask: note?.task?.id)
        #endif
        .task { await load() }
        // A saved version reaches the file on the Mac at pm agent's next sync (every 15 seconds): watch for it.
        .task(id: note?.macSync) {
            while note?.macSync == "waiting", !Task.isCancelled {
                try? await Task.sleep(for: .seconds(5))
                if let fresh = try? await session.get("/notes/pm/\(id)") as PMNote { note?.macSync = fresh.macSync }
            }
        }
        // Keeps what you type on this device a moment after the last change, then saves it to pm a second after that.
        .task(id: text) {
            guard note != nil, text != savedText, theirs == nil else { return }
            try? await Task.sleep(for: .milliseconds(300))
            guard !Task.isCancelled else { return }
            NoteDrafts.store(id: id, text: text, baseVersion: version)
            try? await Task.sleep(for: .milliseconds(700))
            guard !Task.isCancelled else { return }
            await save()
        }
        // A save that failed (pm unreachable, signed out) is tried again, 5 s, 10 s, 20 s… apart, until it works or you change the text.
        .task(id: state) {
            guard case .failed = state, theirs == nil else { return }
            try? await Task.sleep(for: .seconds(NoteDrafts.retryDelay(failedSaves - 1)))
            guard !Task.isCancelled, case .failed = state, text != savedText, theirs == nil else { return }
            await save()
        }
        .onDisappear {
            if note != nil, text != savedText, theirs == nil {
                NoteDrafts.store(id: id, text: text, baseVersion: version)
                Task { await save() }
            }
        }
        // Leaving the app (switching away, closing the window) saves now rather than a second later.
        .onChange(of: scenePhase) {
            guard scenePhase != .active, note != nil, text != savedText, theirs == nil else { return }
            NoteDrafts.store(id: id, text: text, baseVersion: version)
            Task { await save() }
        }
        #if os(macOS)
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.willTerminateNotification)) { _ in
            if note != nil, text != savedText { NoteDrafts.store(id: id, text: text, baseVersion: version) }
        }
        #endif
        .sheet(item: $suggestion) { found in
            NoteTasksView(tasks: found.tasks, projectId: found.projectId).environment(session)
        }
        #if os(macOS)
        .sheet(isPresented: $renaming) {
            RenameSpeakersView(noteID: id, text: text, saveFirst: { if text != savedText { await save() } }, rename: { text = $0 }).environment(session)
        }
        .onChange(of: selection) { if !selection.isEmpty { selectedInPane = false } }
        .onChange(of: paneSelection) { if !paneSelection.isEmpty { selectedInPane = true } }
        // A recorded meeting filled this note in: show it, unless you have typed in the meantime.
        .onChange(of: CallTranscription.shared.noteUpdates) {
            guard CallTranscription.shared.updatedNote == id, text == savedText, theirs == nil else { return }
            Task { if let fresh = try? await session.get("/notes/pm/\(id)") as PMNote { adopt(fresh) } }
        }
        #endif
        .confirmationDialog(deleteTitle, isPresented: $deleting, titleVisibility: .visible) {
            #if os(macOS)
            if meeting != nil {
                Button("Delete notes", role: .destructive) { Task { await removeMeeting(.notes) } }
                Button("Delete transcript", role: .destructive) { Task { await removeMeeting(.transcript) } }
                Button("Delete both", role: .destructive) { Task { await removeMeeting(.both) } }
            } else {
                Button("Delete note", role: .destructive) { Task { await remove() } }
            }
            #else
            Button("Delete note", role: .destructive) { Task { await remove() } }
            #endif
        } message: {
            Text(deleteMessage)
        }
    }

    private var deleteTitle: String {
        #if os(macOS)
        if meeting != nil { return "Delete this meeting's notes, transcript or both?" }
        #endif
        return "Delete \(note?.title ?? "this note")?"
    }

    private var deleteMessage: String {
        var text = "pm agent removes the deleted files from ~/.pm/notes on your Mac too."
        #if os(macOS)
        if let meeting {
            text = "Notes.md is what you wrote; Transcript.md is what pm recorded. " + text
            if let warning = CallTranscription.shared.warning(forTranscript: meeting.transcript) { text += "\n\n" + warning }
        }
        #endif
        return text
    }

    #if os(macOS)
    /// Both notes of a recorded meeting (this one and the one beside it), when this is one of them.
    private var meeting: (notes: Int, transcript: Int)? {
        guard let note, let companion, CTMeeting.companion(of: note.path) == companion.path else { return nil }
        return note.path.hasSuffix("/\(CTMeeting.notesFile)") ? (id, companion.id) : (companion.id, id)
    }

    /// Deletes the notes, the transcript or both. Deleting the transcript also ends its recording and processing.
    private func removeMeeting(_ choice: CTMeeting.Delete) async {
        guard let meeting else { return }
        let plan = CTMeeting.deletion(choice, notes: meeting.notes, transcript: meeting.transcript, viewing: id)
        var deleted: [Int] = []
        var failure: String?
        for target in plan.ids {
            do {
                try await session.client().delete("/notes/pm/\(target)")
            } catch APIError.server(404, _) {
                // Already gone.
            } catch {
                failure = error.localizedDescription
                break
            }
            deleted.append(target)
            CallTranscription.shared.noteDeleted(target)
        }
        session.didChangeData()
        if deleted.contains(companion?.id ?? -1) { companion = nil }
        if let failure { session.show(.failure, "Could not delete everything: \(failure)") }
        if deleted.contains(id) {
            note = nil
            session.show(.success, deleted.count == 2 ? "Deleted the notes and the transcript" : "Deleted the \(choice == .transcript ? "transcript" : "notes")")
            if let open = plan.open, !deleted.contains(open) { router.open(.note(open)) } else { dismiss() }
        } else if failure == nil {
            session.show(.success, "Deleted the \(choice == .transcript ? "transcript" : "notes")")
        }
    }
    #endif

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
                        if asking { Label("Asking AI…", icon: "hourglass") } else { Label("Make tasks with AI", icon: "sparkles") }
                    }
                    .buttonStyle(.quiet)
                    .disabled(asking || preview || (selection.isBlank && paneSelection.isBlank && text.isBlank))
                    .help("Ask AI to turn the highlighted text into tasks, or the whole note when nothing is highlighted")
                    #if os(macOS)
                    if !CTTranscript.speakers(in: text, samples: 0, you: CallTranscription.shared.accountName).isEmpty {
                        Button { renaming = true } label: { Label("Rename speakers", icon: "users") }.buttonStyle(.quiet)
                            .help("Replace Speaker 1, 2… with names throughout the transcript")
                    }
                    #endif
                    Button(role: .destructive) { deleting = true } label: { Label("Delete", icon: "trash-2") }.buttonStyle(.quiet)
                }
            }
            tieBar(note)
            #if os(macOS)
            SpeakerSuggestionsBar(noteID: id, text: $text, change: { renaming = true })
            if let companion, companion.path.hasSuffix("/\(CTMeeting.notesFile)") {
                HStack(spacing: 8) {
                    Lucide("notebook-pen", size: 13).foregroundStyle(Theme.secondary)
                    Text("This meeting's own notes are beside this transcript in Notes.md.").font(Theme.small).foregroundStyle(Theme.secondary)
                    Button("Open notes") { router.open(.note(companion.id)) }.buttonStyle(.quiet)
                    Spacer()
                }
                .padding(.horizontal, 20).padding(.vertical, 6).background(Theme.raised)
            }
            #endif
            if note.conflictCopy == true { conflictCopyBar }
            if let theirs { conflictBar(theirs) }
            if let aiError {
                HStack(spacing: 8) {
                    Lucide("triangle-alert").foregroundStyle(Theme.danger)
                    Text(aiError).font(Theme.small).foregroundStyle(Theme.primary)
                    Spacer()
                    Button { self.aiError = nil } label: { Lucide("x") }.buttonStyle(.hoverIcon).foregroundStyle(Theme.secondary).accessibilityLabel("Dismiss")
                }
                .padding(.horizontal, 20).padding(.vertical, 8).background(Theme.raised)
            }
            if asking {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text(selection.isBlank && paneSelection.isBlank ? "AI is reading the note…" : "AI is reading the highlighted text…").font(Theme.small).foregroundStyle(Theme.secondary)
                    Spacer()
                }
                .padding(.horizontal, 20).padding(.vertical, 8).background(Theme.raised)
            }
            Divider().overlay(Theme.divider)
            // A note with a client has its client's (or its project's) open tasks beside it, or folded above it on a narrow screen.
            // (On the Mac they are in the right-hand sidebar instead.)
            #if !os(macOS)
            if note.client != nil && !sideBySide {
                NoteOutlineView(noteId: id, tie: note.tieValue, currentTask: note.task?.id, compact: true)
                Divider().overlay(Theme.divider)
            }
            #endif
            HStack(spacing: 0) {
                noteBody(note)
                #if os(macOS)
                if let companion, companion.path.hasSuffix("/\(CTMeeting.transcriptFile)") {
                    Divider().overlay(Theme.divider)
                    MeetingTranscriptPane(noteID: companion.id, selection: $paneSelection, makeTasks: { Task { await askAI(fromTranscript: true) } })
                        .frame(minWidth: 260, idealWidth: 380, maxWidth: 520)
                }
                #else
                if note.client != nil && sideBySide {
                    Divider().overlay(Theme.divider)
                    NoteOutlineView(noteId: id, tie: note.tieValue, currentTask: note.task?.id).frame(width: 280)
                }
                #endif
            }
        }
        #if os(macOS)
        .task(id: note.path) { await findCompanion(note) }
        #endif
    }

    #if os(macOS)
    /// A meeting's Notes.md shows its transcript beside it; its Transcript.md links back to the notes.
    private func findCompanion(_ note: PMNote) async {
        guard let path = CTMeeting.companion(of: note.path) else { companion = nil; return }
        let query = note.client?.slug.map { ["client": $0] } ?? [:]
        let notes = (try? await session.get("/notes/pm", query: query) as [PMNote]) ?? []
        companion = notes.first { $0.path == path }
    }
    #endif

    @ViewBuilder private func noteBody(_ note: PMNote) -> some View {
        if preview {
            // A box ticked here edits the text, which saves a second later like any other edit.
            ScrollView { MarkdownView(source: text, onToggle: { line in text = MarkdownChecklist.toggled(text, line: line) }).padding(20) }
        } else {
            MarkdownTextEditor(text: $text, selection: $selection, selectionAction: (title: "Make tasks with AI", run: { Task { await askAI() } }))
        }
    }

    #if os(macOS)
    private var sideBySide: Bool { true }
    #else
    @Environment(\.horizontalSizeClass) private var sizeClass
    private var sideBySide: Bool { sizeClass == .regular }
    #endif

    /// "Standalone", each client, each project, and the note's task when it has one (a note is tied to another task from
    /// that task's page).
    private func tieOptions(_ note: PMNote) -> [RichMenuPicker<String>.Option] {
        var options: [RichMenuPicker<String>.Option] = [.init("none", "Standalone", mark: .symbol("inbox"))]
        if let task = note.task {
            options.append(.init("t:\(task.id)", [task.externalId, task.title].compactMap { $0 }.joined(separator: " "), detail: "task", mark: .source(task.source ?? "")))
        }
        for client in clients.sorted(by: { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }) {
            options.append(.init("c:\(client.slug)", client.name, mark: .color(Color(hex: client.color))))
            for project in projects.filter({ $0.clientSlug == client.slug }).sorted(by: { $0.name < $1.name }) {
                options.append(.init("p:\(project.id)", "\(client.name) · \(project.name)", mark: .color(Color(hex: client.color))))
            }
        }
        // Keep the current tie listed even when it is archived or not loaded yet.
        if !options.contains(where: { $0.value == note.tieValue }) { options.append(.init(note.tieValue, note.tieText)) }
        return options
    }

    private func tieBar(_ note: PMNote) -> some View {
        HStack(spacing: 8) {
            Text("Tied to").font(Theme.small).foregroundStyle(Theme.secondary)
            RichMenuPicker(selection: Binding(get: { note.tieValue }, set: { value in Task { await retie(value) } }), options: tieOptions(note))
                .fixedSize()
                .disabled(retying)
            if retying { ProgressView().controlSize(.small) }
            Spacer()
        }
        .padding(.horizontal, 20).padding(.vertical, 6)
        .task {
            async let loadedClients = try? session.get("/clients") as [Client]
            async let loadedProjects = try? session.get("/projects") as [Project]
            clients = await loadedClients ?? []
            projects = await loadedProjects ?? []
        }
    }

    /// Ties the note to something else (its file moves on the Mac at the next sync). Unsaved text is saved first.
    private func retie(_ value: String) async {
        guard let note, value != note.tieValue, !retying else { return }
        retying = true
        defer { retying = false }
        if text != savedText { await save() }
        do {
            let moved: PMNote = try await session.client().send("PUT", "/notes/pm/\(id)", body: NoteTieBody(value: value))
            self.note = moved
            version = moved.version
            session.didChangeData()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }

    /// This note is the copy pm agent kept when the Mac's file and pm's note both changed.
    private var conflictCopyBar: some View {
        Label("This is a conflict copy. This note changed on your Mac and in pm at the same time, so pm kept its version and your Mac's text is here, as its own note. Move what you want into the original, then delete this one.", icon: "triangle-alert")
            .font(Theme.small).foregroundStyle(Theme.primary)
            .padding(.horizontal, 20).padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.raised)
    }

    private func conflictBar(_ theirs: PMNote) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("This note changed somewhere else since you opened it.", icon: "triangle-alert")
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
        failedSaves = 0
        NoteDrafts.clear(id)
    }

    private func load() async {
        guard note == nil else { return }
        let draft = NoteDrafts.load(id)
        do {
            adopt(try await session.get("/notes/pm/\(id)") as PMNote)
        } catch {
            loadError = error.localizedDescription
            return
        }
        // Text that was typed but never reached pm (it was unreachable, or the app ended first): put it back, on the version it was
        // typed on, so a note that changed elsewhere since shows as a conflict rather than being overwritten. It saves in a moment.
        if let draft, draft.text != text {
            text = draft.text
            version = draft.baseVersion
            NoteDrafts.store(id: id, text: draft.text, baseVersion: draft.baseVersion)
            session.show(.success, "Restored the changes you had not saved")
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
            failedSaves = 0
            // What is still on this device is what was typed since: keep that, and drop the rest.
            if text == sending { NoteDrafts.clear(id) } else { NoteDrafts.store(id: id, text: text, baseVersion: version) }
            session.didChangeData()
        } catch APIError.server(409, _) {
            state = .saved
            theirs = try? await session.get("/notes/pm/\(id)") as PMNote
            if theirs == nil { state = .failed("the note was deleted somewhere else") }
        } catch {
            failedSaves += 1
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

    /// Hands the highlighted text (the whole note when nothing is highlighted) to AI (through pm agent), waits for its answer
    /// (up to four minutes), then shows the tasks.
    private func askAI(fromTranscript: Bool? = nil) async {
        #if os(macOS)
        // Highlighted in the transcript beside the notes (from its menu), or whichever highlight was made last.
        let useTranscript = fromTranscript ?? (selectedInPane && !paneSelection.isBlank)
        let passage = (useTranscript ? paneSelection : selection).trimmingCharacters(in: .whitespacesAndNewlines)
        #else
        let passage = selection.trimmingCharacters(in: .whitespacesAndNewlines)
        #endif
        guard !(passage.isEmpty && text.isBlank), !asking else { return }
        asking = true
        aiError = nil
        defer { asking = false }
        // The whole note is read from pm, so what was just typed has to be there first.
        if passage.isEmpty, text != savedText { await save() }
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

    init(tasks: [NoteSuggestion.Suggested], projectId: Int?) {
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
                Text("AI suggested these from the text you highlighted, or the whole note. Untick any you don't want, give one a due date, or send one somewhere else; they're assigned to you.").font(Theme.small).foregroundStyle(Theme.secondary)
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
        session.show(.success, made == 1 ? "Created 1 task" : "Created \(made) tasks")
        dismiss()
    }
}

private extension String {
    var isBlank: Bool { trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
}
