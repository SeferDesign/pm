import SDCPower
import SwiftUI
import SeferUI
import SeferBrand

/// One note: its Markdown source (saved a second after you stop typing) or a preview. Highlight text and "Make tasks with
/// AI" turns it into tasks you review before they are made.
struct NoteEditorScreen: View {
    var id: Int
    /// Put the cursor in the text once it has loaded.
    var focusOnOpen = true
    /// Beside the Notes list there is no page to go back from: this closes the note.
    var onClose: (() -> Void)?
    @Environment(\.pagePushed) private var pushed
    @Environment(\.brandCalm) private var calm
    /// The Mac's calm note: a centred column under a few header icons.
    private var designed: Bool {
        #if os(macOS)
        calm
        #else
        false
        #endif
    }
    private func close() { if let onClose { onClose() } else { dismiss() } }
    #if os(macOS)
    /// Whether the note's right-hand sidebar of related tasks is shown (the same setting the sidebar reads).
    @AppStorage("noteTasksSidebar") private var relatedShown = false
    #endif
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
    /// How the page edits the text view (the Insert menu, a task link after an item) as edits that can be undone, and where its cursor is.
    @State private var editorHandle = MarkdownEditorHandle()
    @State private var selectedRange = NSRange(location: 0, length: 0)
    @State private var insertingBlock = false
    @State private var linkingTo = false
    /// The `/` or `@` that opened a picker: put back in the note when the picker is left without choosing, since it is a character like any other.
    @State private var typedTrigger: String?
    @State private var itemTasks: ItemTasks?
    /// Ticked and total checklist items of the text as it is now.
    @State private var checks: (done: Int, total: Int)?
    /// The note a conflict copy came from, as it is in pm (nil when it is gone, or this is no copy).
    @State private var conflictOriginal: PMNote.ConflictOriginal?
    /// The lines that differ between pm's version and this one, worked out a moment after typing pauses.
    @State private var diff: [LineDiff.Line] = []
    @State private var resolving = false
    #if os(macOS)
    @State private var renaming = false
    /// The other note of a recorded meeting's pair (the transcript beside Notes.md, or Notes.md for the transcript).
    @State private var companion: PMNote?
    #endif
    /// What is highlighted in the transcript beside the notes (Mac only; always empty elsewhere).
    @State private var paneSelection = ""
    /// Which of the two highlights (the note's own, or the transcript's) was made last, so Make tasks with AI uses that one.
    @State private var selectedInPane = false

    private var statusText: String {
        if theirs != nil { return "Not saved: changed elsewhere" }
        switch state {
        case .saving: return "Saving…"
        case .failed(let message): return "Not saved: \(message)"
        case .saved:
            guard text == savedText else { return "Editing…" }
            // Saved to pm, and whether the file on the Mac has it yet.
            guard let mark = note?.syncMark, note?.conflictCopy != true else { return "Saved" }
            return "Saved, \(mark.text.lowercased())"
        }
    }

    /// The line under the title: nothing while saving goes well.
    private var saveProblem: String? {
        if theirs != nil { return statusText }
        if case .failed = state { return statusText }
        return nil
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
        // Only a note with a client has tasks to show beside it.
        .noteTasksSidebar(noteId: id, tie: note?.tieValue ?? "none", currentTask: note?.task?.id, offered: note?.client != nil)
        .onChange(of: note?.client != nil, initial: true) { router.noteHasTasks = note?.client != nil }
        .focusedSceneValue(\.noteFormat, note == nil ? nil : NoteFormatActions(preview: preview) { format($0) })
        #endif
        .task { await load() }
        // A saved version reaches the file on the Mac at pm agent's next sync (a few seconds): watch for it.
        .task(id: note?.macSync) {
            guard note?.macSync == "waiting" else { return }
            await Power.shared.every(Pace(onScreen: .seconds(5))) {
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
            guard !Task.isCancelled else { return }
            words = text.split(whereSeparator: \.isWhitespace).count
            checks = NoteChecklist.counts(in: text)
            if let conflictOriginal { diff = LineDiff.changes(from: conflictOriginal.content ?? "", to: text) }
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
        .sheet(item: $itemTasks) { found in
            NoteTasksView(tasks: found.lines.map { .init(title: $0.title) }, projectId: note?.project?.id,
                          onMade: { made in Task { await linkMade(made, from: found.lines) } })
                .environment(session)
        }
        .sheet(isPresented: $insertingBlock, onDismiss: pickerClosed) {
            NoteBlockPicker(typed: typedTrigger, keep: { typedTrigger = $0 }) { block in typedTrigger = nil; insert(block) }
        }
        .sheet(isPresented: $linkingTo, onDismiss: pickerClosed) {
            NoteLinkPicker(clients: clients, except: id, typed: typedTrigger, keep: { typedTrigger = $0 }) { target in typedTrigger = nil; Task { await insertLink(target) } }.environment(session)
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
        var text = "Its Mac files go too. Restore from Recently deleted within 30 days."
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
            if let open = plan.open, !deleted.contains(open) { router.open(.note(open)) } else { close() }
        } else if failure == nil {
            session.show(.success, "Deleted the \(choice == .transcript ? "transcript" : "notes")")
        }
    }
    #endif

    private func headerActions(_ note: PMNote) -> some View {
        HStack(spacing: 8) {
            PreviewEye(on: $preview, what: "the note")
            NoteInsertMenu(insert: { insert($0) }, link: { linkingTo = true }).disabled(preview)
            Button { router.path.append(.followUp(id)) } label: { Label("Follow up", icon: "list-checks") }
                .buttonStyle(note.followUp == "pending" ? .prominent : .quiet)
                .help("Go through this meeting's action items and draft a recap")
            MoreMenu { noteActions }
            #if os(macOS)
            if router.noteHasTasks {
                Button { relatedShown.toggle() } label: { HeaderIcon("panel-right") }
                    .buttonStyle(.hoverIcon).help(relatedShown ? "Hide the related tasks" : "Show the related tasks").accessibilityLabel("Related tasks")
            }
            #endif
        }
    }

    @ViewBuilder private var noteActions: some View {
        Section {
            if !preview, !taskLines.isEmpty {
                Button(taskLines.count == 1 ? "Make a task" : "Make \(taskLines.count) tasks", icon: "list-plus") { itemTasks = ItemTasks(lines: taskLines) }
            }
            Button(asking ? "Asking AI…" : "Make tasks with AI", icon: "wand") { Task { await askAI() } }
                .disabled(asking || preview || (selection.isBlank && paneSelection.isBlank && text.isBlank))
            Button("Scope a project", icon: "ruler") { router.openScope(note: id) }
        }
        Section {
            #if os(macOS)
            if !CTTranscript.speakers(in: text, samples: 0, you: CallTranscription.shared.accountName).isEmpty {
                Button("Rename speakers", icon: "users") { renaming = true }
            }
            #endif
            Button("Rename", icon: "pencil") { renamingFile = true }
        }
        Section { Button("Delete", icon: "trash-2", role: .destructive) { deleting = true } }
    }

    private func editor(_ note: PMNote) -> some View {
        VStack(spacing: 0) {
            // A note that opens with its own heading is not titled twice: what it is tied to takes the title's place, and only trouble saving is said.
            if designed {
                #if os(macOS)
                calmHeader(note)
                if let saveProblem { Text(saveProblem).font(Theme.small).foregroundStyle(Theme.danger).padding(.horizontal, 24).padding(.bottom, 6).frame(maxWidth: .infinity, alignment: .leading) }
                #endif
            } else if text.hasPrefix("# ") {
                #if os(macOS)
                MacHeader {
                    if pushed { HeaderBackButton { if !router.path.isEmpty { router.path.removeLast() } } }
                    tieBar(note)
                } centre: {
                    EmptyView()
                } trailing: {
                    headerActions(note)
                    MacNewTaskButton()
                }
                #else
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 10) { tieBar(note).fixedSize(); Spacer(); headerActions(note) }
                    VStack(alignment: .leading, spacing: 10) {
                        tieBar(note)
                        ScrollView(.horizontal, showsIndicators: false) { headerActions(note) }
                    }
                }
                .padding(.horizontal, 20).padding(.top, 14).padding(.bottom, 8)
                #endif
                if let saveProblem { Text(saveProblem).font(Theme.small).foregroundStyle(Theme.danger).padding(.horizontal, 20).padding(.bottom, 6).frame(maxWidth: .infinity, alignment: .leading) }
            } else {
                PageTitle(title: note.title, subtitle: saveProblem) { headerActions(note) }
                tieBar(note).padding(.horizontal, 20).padding(.vertical, 6)
            }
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
            if !designed { Hairline() }
            // A note with a client has its client's (or its project's) open tasks beside it, or folded above it on a narrow screen.
            // (On the Mac they are in the right-hand sidebar instead.)
            #if !os(macOS)
            if note.client != nil && !sideBySide {
                NoteOutlineView(noteId: id, tie: note.tieValue, currentTask: note.task?.id, compact: true)
                Hairline()
            }
            #endif
            if designed && !text.hasPrefix("# ") {
                Text(note.title).font(BrandFont.sized(24, .title, weight: .semibold)).tracking(-0.4).foregroundStyle(Theme.primary)
                    .frame(maxWidth: Self.calmColumn - 42, alignment: .leading).padding(.horizontal, 21).padding(.top, 24).frame(maxWidth: .infinity)
                    .accessibilityAddTraits(.isHeader)
            }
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
        // ⌘⏎ saves what is typed and goes back, from the text or anywhere else on the page.
        .background {
            Button("Save and close") { Task { await saveAndClose() } }
                .keyboardShortcut(.return, modifiers: .command)
                .opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
        }
        #if os(macOS)
        .task(id: note.path) { await findCompanion(note) }
        #endif
    }

    /// Saves, then goes back (what Back does). Stays when the save did not work, so nothing typed is left behind.
    private func saveAndClose() async {
        if text != savedText { await save() }
        guard note != nil, theirs == nil, text == savedText else {
            session.show(.failure, "Not saved yet, so the note stays open")
            return
        }
        close()
    }


    #if os(macOS)
    private func calmHeader(_ note: PMNote) -> some View {
        MacHeader {
            if pushed { HeaderBackButton { if !router.path.isEmpty { router.path.removeLast() } } }
            tieMenu(note)
        } centre: {
        } trailing: {
            if preview {
                Button { preview = false } label: { Lucide("eye", size: 16).foregroundStyle(Theme.accent).frame(width: 26, height: 26).contentShape(Rectangle()) }
                    .buttonStyle(.hoverIcon).help("Back to writing").accessibilityLabel("Back to writing")
            }
            if note.followUp == "pending" {
                Button("Follow up") { router.path.append(.followUp(id)) }.buttonStyle(.quiet).help("Go through this meeting's action items and draft a recap")
            }
            if router.noteHasTasks {
                Button { relatedShown.toggle() } label: { Lucide("list-checks", size: 16).foregroundStyle(relatedShown ? Theme.accent : Theme.secondary).frame(width: 26, height: 26).contentShape(Rectangle()) }
                    .buttonStyle(.hoverIcon).help(relatedShown ? "Hide the related tasks" : "Show the related tasks").accessibilityLabel("Related tasks")
            }
            Button { Task { await copyLink(note) } } label: { HeaderIcon("link") }
                .buttonStyle(.hoverIcon).help("Copy link").accessibilityLabel("Copy link")
            HeaderMenu(icon: "ellipsis", label: "More") {
                Section {
                    Toggle("Preview", isOn: $preview)
                    Menu {
                        ForEach(Array(NoteBlock.groups.enumerated()), id: \.offset) { _, group in
                            Section { ForEach(group) { block in Button(block.title, icon: block.icon) { insert(block) } } }
                        }
                        Section { Button("Link to…", icon: "link-2") { linkingTo = true } }
                    } label: { Label("Insert", icon: "plus") }
                    .disabled(preview)
                    if note.followUp != "pending" { Button("Follow up", icon: "list-checks") { router.path.append(.followUp(id)) } }
                }
                noteActions
            }
        }
    }

    private func copyLink(_ note: PMNote) async {
        guard let web = await session.webURL() else {
            session.show(.failure, "pm does not know the web app's address. Set PUBLIC_APP_URL on the server")
            return
        }
        Pasteboard.copy(NoteLinkTarget(note: note).address(web: web))
        session.show(.success, "Copied the link")
    }

    /// What it is tied to, as a quiet word that opens the choices.
    private func tieMenu(_ note: PMNote) -> some View {
        Menu {
            Picker("Tied to", selection: Binding(get: { note.tieValue }, set: { value in Task { await retie(value) } })) {
                ForEach(tieOptions(note).map { (value: $0.value, title: $0.title) }, id: \.value) { Text($0.title).tag($0.value) }
            }
            .pickerStyle(.inline)
        } label: {
            HStack(spacing: 6) {
                Text(tieOptions(note).first { $0.value == note.tieValue }?.title ?? note.tieText).lineLimit(1)
                Lucide("chevron-down", size: 13)
            }
            .font(BrandFont.sized(13)).foregroundStyle(Theme.tertiary).contentShape(Rectangle())
        }
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).disabled(retying)
        .accessibilityLabel("Tied to").help("Tied to")
        .task { await loadTies() }
    }

    /// The menu bar's Format menu.
    private func format(_ action: NoteFormatActions.Action) {
        if action == .preview { preview.toggle(); return }
        guard !preview else { return }
        switch action {
        case .bold: editorHandle.apply(MarkdownFormatting.toggle("**", in: text, selection: editorHandle.selectedRange))
        case .italic: editorHandle.apply(MarkdownFormatting.toggle("_", in: text, selection: editorHandle.selectedRange))
        case .link: editorHandle.apply(MarkdownFormatting.link(in: text, selection: editorHandle.selectedRange))
        case .checklist: insert(.checklist)
        case .preview: break
        }
        editorHandle.focus()
    }
    #endif

    // MARK: Insert

    /// The unticked checklist items the cursor is on, or the highlighted lines hold, that are not tasks yet.
    private var taskLines: [NoteChecklist.TaskLine] { NoteChecklist.taskLines(in: text, selection: selectedRange) }

    /// A picker that was left without choosing: what was typed to open it goes into the note after all.
    private func pickerClosed() {
        if let typed = typedTrigger {
            let range = editorHandle.selectedRange
            editorHandle.applyLiterally(.init(range: range, insert: typed, selection: NSRange(location: range.location + (typed as NSString).length, length: 0)))
            typedTrigger = nil
        }
        editorHandle.focus()
    }

    private func insert(_ block: NoteBlock) {
        editorHandle.apply(block.edit(in: text, selection: editorHandle.selectedRange, today: Day.today()))
    }

    /// A link as Markdown, at the cursor (over the highlighted words, which become its label).
    private func insertLink(_ target: NoteLinkTarget) async {
        guard let web = await session.webURL() else {
            session.show(.failure, "pm does not know the web app's address. Set PUBLIC_APP_URL on the server")
            return
        }
        let range = editorHandle.selectedRange
        let all = text as NSString
        let picked = range.length > 0 && NSMaxRange(range) <= all.length ? all.substring(with: range).trimmingCharacters(in: .whitespacesAndNewlines) : ""
        let link = target.markdown(web: web, words: picked.isEmpty ? nil : picked)
        editorHandle.apply(.init(range: range, insert: link, selection: NSRange(location: range.location + (link as NSString).length, length: 0)))
    }

    /// Puts a link to each new task after the item it came from.
    private func linkMade(_ made: [(title: String, id: Int)], from lines: [NoteChecklist.TaskLine]) async {
        guard let web = await session.webURL() else {
            session.show(.failure, "pm does not know the web app's address, so the tasks are not linked from the note. Set PUBLIC_APP_URL on the server")
            return
        }
        var pool = lines
        let pairs = made.compactMap { item -> (line: String, id: Int)? in
            guard let at = pool.firstIndex(where: { $0.title == item.title }) else { return nil }
            return (pool.remove(at: at).line, item.id)
        }
        editorHandle.apply(NoteChecklist.linking(text, made: pairs, web: web), keepingSelection: true)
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
        // The text view stays under the preview (hidden, not editable) so what was typed can still be undone after looking at the preview.
        ZStack {
            MarkdownTextEditor(text: $text, selection: $selection, selectionAction: (title: "Make tasks with AI", run: { Task { await askAI() } }),
                               handle: editorHandle, range: $selectedRange, paused: preview,
                               onTrigger: { trigger in
                                   switch trigger {
                                   case .blocks: typedTrigger = "/"; insertingBlock = true
                                   case .link: typedTrigger = "@"; linkingTo = true
                                   }
                               }, roomy: designed)
                .opacity(preview ? 0 : 1).allowsHitTesting(!preview).accessibilityHidden(preview)
                // A comfortable column: long paragraphs do not run the width of a wide window.
                .frame(maxWidth: designed ? Self.calmColumn : Self.column).frame(maxWidth: .infinity, alignment: designed ? .center : .leading)
                .padding(.top, designed && text.hasPrefix("# ") ? 10 : 0)
            if preview {
                // A box ticked here edits the text, which saves a second later like any other edit.
                MarkdownPreview(source: text, onToggle: { line in text = MarkdownChecklist.toggled(text, line: line) }).padding(20)
                    .frame(maxWidth: designed ? Self.calmColumn : Self.column, maxHeight: .infinity, alignment: .topLeading)
                    .frame(maxWidth: .infinity, alignment: designed ? .center : .leading).background(Theme.canvas)
            }
        }
        // Open a note and type: the cursor is at its end. A phone opens its keyboard only for a note with nothing in it yet.
        .task(id: note.id) {
            #if !os(macOS)
            guard sideBySide || NoteChecklist.isUnwritten(text) else { return }
            #endif
            try? await Task.sleep(for: .milliseconds(150))
            guard !Task.isCancelled, focusOnOpen, !preview, note.conflictCopy != true else { return }
            editorHandle.focusAtEnd()
        }
    }

    private static let column: CGFloat = 760
    /// The calm Mac column: 560 pt of text and the text view's own margins.
    private static let calmColumn: CGFloat = 602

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
                options.append(.init("p:\(project.id)", "\(client.name), \(project.name)", mark: .color(Color(hex: client.color))))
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
        }
        .task { await loadTies() }
    }

    private func loadTies() async {
        async let loadedClients = try? session.get("/clients") as [Client]
        async let loadedProjects = try? session.get("/projects") as [Project]
        clients = await loadedClients ?? []
        projects = await loadedProjects ?? []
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

    /// This note is the copy pm agent kept when the Mac's file and pm's note both changed: what differs, and which version to keep.
    private var conflictCopyBar: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("This note changed on your Mac and in pm at the same time.", icon: "triangle-alert")
                .font(Theme.small.weight(.medium)).foregroundStyle(Theme.danger)
            if let conflictOriginal {
                Text("This is the Mac's version. pm's version is \"\(conflictOriginal.title)\". Below are the lines that differ: pm's only, then the Mac's only.")
                    .font(Theme.small).foregroundStyle(Theme.secondary)
                diffLines
            } else {
                Text("pm's version is gone, so the Mac's version, this one, is all there is. Keeping it makes it the note.")
                    .font(Theme.small).foregroundStyle(Theme.secondary)
            }
            HStack(spacing: 8) {
                Button { Task { await resolve(keep: "copy") } } label: { Label("Keep the Mac's version", icon: "laptop") }.buttonStyle(.prominent)
                    .help("The Mac's text replaces pm's, and this copy goes away")
                if conflictOriginal != nil {
                    Button { Task { await resolve(keep: "original") } } label: { Label("Keep pm's version", icon: "cloud") }.buttonStyle(.quiet)
                        .help("Throw away the Mac's text and keep what pm has")
                }
                if resolving { ProgressView().controlSize(.small) }
            }
            .disabled(resolving)
        }
        .padding(.horizontal, 20).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.raised)
    }

    private var diffLines: some View {
        let shown = diff.prefix(60)
        return VStack(alignment: .leading, spacing: 0) {
            if diff.isEmpty {
                Text("The text is the same; only the file's other details differ.").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            ForEach(Array(shown.enumerated()), id: \.offset) { _, line in
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(line.kind == .removed ? "pm" : "Mac").font(Theme.small).foregroundStyle(Theme.secondary).frame(width: 28, alignment: .leading)
                    Text(line.text.isEmpty ? " " : line.text).font(Theme.mono).foregroundStyle(Theme.primary).lineLimit(2)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 6).padding(.vertical, 1)
                .background((line.kind == .removed ? Theme.danger : Theme.success).opacity(0.15))
            }
            if diff.count > shown.count {
                Text("and \(diff.count - shown.count) more lines").font(Theme.small).foregroundStyle(Theme.secondary).padding(.top, 4)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: Theme.radiusSmall))
    }

    /// Keeps one of the two versions (what is typed is saved first, so "the Mac's version" is what is on screen), then shows the note that is left.
    private func resolve(keep: String) async {
        guard note != nil, !resolving else { return }
        resolving = true
        defer { resolving = false }
        if text != savedText { await save() }
        guard theirs == nil, text == savedText else {
            session.show(.failure, "Save the note first")
            return
        }
        do {
            let kept: PMNote = try await session.client().send("POST", "/notes/pm/\(id)/resolve-conflict", body: NoteResolveBody(keep: keep))
            NoteDrafts.clear(id)
            session.didChangeData()
            session.show(.success, keep == "copy" ? "Kept the Mac's version" : "Kept pm's version")
            if kept.id == id {
                adopt(try await session.get("/notes/pm/\(id)") as PMNote)
            } else {
                // This copy is gone: open the note that is left (nothing here is left to save).
                note = nil
                router.open(.note(kept.id))
            }
        } catch APIError.server(409, _) {
            conflictOriginal = nil
            diff = []
            session.show(.failure, "pm's version is gone, so only the Mac's can be kept")
        } catch {
            session.show(.failure, error.localizedDescription)
        }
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
        checks = NoteChecklist.counts(in: text)
        conflictOriginal = fresh.conflictCopy == true ? fresh.conflictOf : nil
        diff = conflictOriginal.map { LineDiff.changes(from: $0.content ?? "", to: text) } ?? []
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
            close()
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
            aiError = "No answer from AI. Is the Mac helper running?"
        } catch is CancellationError {
        } catch {
            aiError = error.localizedDescription
        }
    }
}
