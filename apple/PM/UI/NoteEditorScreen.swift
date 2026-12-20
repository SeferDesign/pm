import SwiftUI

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
    /// The note's file name is being changed (the Rename button).
    @State private var renamingFile = false
    /// How many words the note has, counted a moment after typing pauses so a long transcript is not counted on every key.
    @State private var words = 0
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
        // A saved version reaches the file on the Mac at pm agent's next sync (a few seconds): watch for it.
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
        .task(id: text) {
            try? await Task.sleep(for: .milliseconds(400))
            if !Task.isCancelled { words = text.split(whereSeparator: \.isWhitespace).count }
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
        .sheet(isPresented: $renamingFile) {
            if let note { NoteRenameView(note: note) { name in await rename(name) } }
        }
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
        var text = "pm agent removes the deleted files from ~/.pm/notes on your Mac too. You can bring it back from Notes → Recently deleted for 30 days."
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
            PageTitle(title: note.title, subtitle: "\(note.path) · \(statusText) · \(words) \(words == 1 ? "word" : "words")") {
                HStack(spacing: 8) {
                    PreviewEye(on: $preview, what: "the note")
                    Button { Task { await askAI() } } label: {
                        if asking { Label("Asking AI…", icon: "hourglass") } else { Label("Make tasks with AI", icon: "sparkles") }
                    }
                    .buttonStyle(.quiet)
                    .disabled(asking || preview || (selection.isBlank && paneSelection.isBlank && text.isBlank))
                    .help("Ask AI to turn the highlighted text into tasks, or the whole note when nothing is highlighted")
                    Button { router.openScope(note: id) } label: { Label("Scope a project", icon: "ruler") }.buttonStyle(.quiet)
                        .help("Have AI propose a project, with tasks and milestones, from this note")
                    Button { router.path.append(.followUp(id)) } label: { Label("Follow up", icon: "list-checks") }
                        .buttonStyle(note.followUp == "pending" ? .prominent : .quiet)
                        .help("Go through this meeting's action items and draft a recap")
                    #if os(macOS)
                    if !CTTranscript.speakers(in: text, samples: 0, you: CallTranscription.shared.accountName).isEmpty {
                        Button { renaming = true } label: { Label("Rename speakers", icon: "users") }.buttonStyle(.quiet)
                            .help("Replace Speaker 1, 2… with names throughout the transcript")
                    }
                    #endif
                    Button { renamingFile = true } label: { Label("Rename", icon: "pencil") }.buttonStyle(.quiet)
                        .help("Rename the note's file")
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
            Hairline()
            // A note with a client has its client's (or its project's) open tasks beside it, or folded above it on a narrow screen.
            // (On the Mac they are in the right-hand sidebar instead.)
            #if !os(macOS)
            if note.client != nil && !sideBySide {
                NoteOutlineView(noteId: id, tie: note.tieValue, currentTask: note.task?.id, compact: true)
                Hairline()
            }
            #endif
            HStack(spacing: 0) {
                noteBody(note)
                #if os(macOS)
                if let companion, companion.path.hasSuffix("/\(CTMeeting.transcriptFile)") {
                    Hairline()
                    MeetingTranscriptPane(noteID: companion.id, selection: $paneSelection, makeTasks: { Task { await askAI(fromTranscript: true) } })
                        .frame(minWidth: 260, idealWidth: 380, maxWidth: 520)
                }
                #else
                if note.client != nil && sideBySide {
                    Hairline()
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
            MarkdownPreview(source: text, onToggle: { line in text = MarkdownChecklist.toggled(text, line: line) }).padding(20)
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

    /// A new file name (the title is the text's first heading). The text you have goes with it, so nothing waits on the autosave.
    private func rename(_ name: String) async -> Bool {
        guard note != nil, theirs == nil, state != .saving else { return false }
        let sent = text
        do {
            let renamed: PMNote = try await session.client().send("PUT", "/notes/pm/\(id)", body: NoteRenameBody(name: name, content: sent, baseVersion: version))
            note = renamed
            version = renamed.version
            savedText = sent
            if text == sent { NoteDrafts.clear(id) }
            session.didChangeData()
            return true
        } catch APIError.server(409, let message) where message.contains("name") {
            session.show(.failure, message)
        } catch APIError.server(409, _) {
            theirs = try? await session.get("/notes/pm/\(id)") as PMNote
        } catch {
            session.show(.failure, error.localizedDescription)
        }
        return false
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


/// A note's file name: starts from the title (the text's first heading), so a note begun as "Untitled" and then headed "Call with Dana" is
/// renamed to match in one step. `rename` answers whether it worked.
struct NoteRenameView: View {
    var note: PMNote
    var rename: (String) async -> Bool
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var busy = false

    private var ready: Bool { !busy && !name.trimmingCharacters(in: .whitespaces).isEmpty }

    var body: some View {
        #if os(macOS)
        VStack(spacing: 0) {
            form
            Hairline()
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.cancel)
                Button(busy ? "Renaming…" : "Rename") { Task { await submit() } }.keyboardShortcut(.defaultAction).buttonStyle(.prominent).disabled(!ready)
            }
            .padding(12)
        }
        .frame(width: 420)
        #else
        NavigationStack {
            form
                .navigationTitle("Rename note").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) { Button(busy ? "Renaming…" : "Rename") { Task { await submit() } }.disabled(!ready) }
                }
        }
        #endif
    }

    private var form: some View {
        Form {
            TextField("File name", text: $name)
            Text("Changes the file name in ~/.pm/notes. The note keeps its client, project and task. Now: \(note.path)")
                .font(Theme.small).foregroundStyle(Theme.secondary)
        }
        .formStyle(.grouped)
        .onAppear { name = note.title }
    }

    private func submit() async {
        busy = true
        if await rename(name.trimmingCharacters(in: .whitespaces)) { dismiss() }
        busy = false
    }
}
