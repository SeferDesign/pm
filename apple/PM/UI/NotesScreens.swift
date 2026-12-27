import SDCPower
import SwiftUI
import SeferUI
import SeferBrand

// Notes written in pm: the Notes page and the notes on a client's or project's page, and the new-note form. The editor is in
// NoteEditorScreen.swift and turning highlighted text into tasks with AI in NoteTasksView.swift. `pm agent` keeps them in step with `~/.pm/notes/`.

// MARK: List

struct NoteRow: View {
    var note: PMNote
    var showOwner = true
    var showTask = true
    /// In the list of deleted notes: when it was deleted rather than edited, and no mark of its file on the Mac.
    var deleted = false
    /// With this, the Follow up chip and the checklist progress open the meeting's follow-up.
    var openFollowUp: (() -> Void)?
    @State private var hovering = false

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            VStack(alignment: .leading, spacing: 4) {
                Text(note.title).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(2)
                if let snippet = note.snippet, !snippet.isEmpty { Text(snippet).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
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
                    if !deleted, let checks = note.checks {
                        opening(HStack(spacing: 4) {
                            Lucide("list-checks", size: 11)
                            Text(checks.text).font(Theme.small)
                        }
                        .foregroundStyle(checks.done == checks.total ? Theme.success : Theme.secondary))
                        .help("Checklist items ticked in this note")
                    }
                    if note.followUp == "pending" { opening(Chip("Follow up", icon: "list-checks", tint: Theme.inProgress)).help("Go through this meeting's action items") }
                    if !deleted, let mark = note.syncMark, mark.tone != .ok { NoteSyncChip(mark: mark) }
                    if deleted, let when = note.deletedText { Text(when).font(Theme.small).foregroundStyle(Theme.secondary) }
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
        .background(hovering ? Theme.hover : .clear)
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
    }

    @ViewBuilder private func opening(_ mark: some View) -> some View {
        if let openFollowUp { Button(action: openFollowUp) { mark }.buttonStyle(.plain) } else { mark }
    }
}

/// The Mac's calm row: the title, then its day and where it belongs, with only what needs doing beside them.
struct CalmNoteRow: View {
    var note: PMNote
    var selected = false
    var deleted = false
    @State private var hovering = false

    private var day: String? {
        guard let date = note.updatedAt.flatMap(NoteTime.parse) else { return nil }
        return Calendar.current.isDateInToday(date) ? "Today" : date.formatted(.dateTime.month(.abbreviated).day())
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(note.title).font(BrandFont.sized(14)).foregroundStyle(Theme.primary).lineLimit(2)
            HStack(spacing: 8) {
                Text([deleted ? note.deletedText : day, note.project?.name ?? note.client?.name].compactMap { $0 }.joined(separator: ", ")).lineLimit(1)
                if !deleted {
                    if let checks = note.checks { MetaText(checks.text, icon: "list-checks") }
                    if note.followUp == "pending" { Text("Follow up").foregroundStyle(Theme.inProgress) }
                    if let mark = note.syncMark, mark.tone != .ok { Text(mark.text).foregroundStyle(mark.tone.color).lineLimit(1).help(mark.detail) }
                }
            }
            .font(BrandFont.sized(12)).foregroundStyle(Theme.secondary)
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(selected ? Theme.selected : hovering ? Theme.hover : .clear, in: RoundedRectangle(cornerRadius: BrandLayout.radiusMedium))
        .padding(.horizontal, 12)
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selected ? .isSelected : [])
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
                .help(status.agent.online ? "Ask the Mac helper to sync the notes now" : "The Mac helper is not running on your Mac")
            }
            if status.agent.online, let skipped = status.last?.skipped {
                ForEach(skipped, id: \.self) { item in
                    Text("\(item.path): \(item.reason)").font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(2)
                }
            }
            if status.conflictCopies > 0 {
                Label("\(status.conflictCopies) conflict \(status.conflictCopies == 1 ? "copy" : "copies") to merge: pm kept its version and your Mac's beside it.", icon: "triangle-alert")
                    .font(Theme.small).foregroundStyle(Theme.inProgress)
            }
        }
        .padding(.horizontal, Theme.rowInset).padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.raised)
        .overlay(alignment: .bottom) { Hairline() }
    }
}

/// The Notes page's sync bar: keeps itself fresh (the agent syncs every 15 seconds) and asks the agent to sync straight away
/// and says what came of it.
struct NotesSyncBar: View {
    /// Nothing while all is well.
    var quiet = false
    @Environment(AppSession.self) private var session
    @State private var status: NotesSyncStatus?
    @State private var syncing = false

    var body: some View {
        Group {
            if let status, !quiet || status.line().tone != .ok || status.conflictCopies > 0 { NotesSyncLine(status: status, syncing: syncing) { Task { await syncNow() } } }
        }
        .task(id: session.revision) { await refresh() }
        // Watched only while the Mac still has something to pick up.
        .task(id: (status?.waiting ?? 0) > 0) {
            guard (status?.waiting ?? 0) > 0 else { return }
            await Power.shared.every(Pace(onScreen: .seconds(10))) { await refresh() }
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
                    session.show(.failure, state.message ?? "The Mac helper did not pick the sync up. Is it running?")
                default:
                    continue
                }
                await refresh()
                session.didChangeData()
                return
            }
            session.show(.failure, "The sync is still waiting for the Mac helper.")
        } catch is CancellationError {
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// Every note, newest first; or, with Recently deleted chosen, the ones deleted in the last 30 days, each with Restore.
struct NotesScreen: View {
    @Environment(AppRouter.self) private var router
    @Environment(AppSession.self) private var session
    /// False inside the iPhone's More stack, which pushes the notes itself.
    var stacked = true
    /// The filter just picked from the Filter menu: it shows, with its list open, before it has a value.
    @State private var adding: String?
    @State private var search = ""
    /// What the list was last asked for: `search` once typing has paused, so each key does not reload the list.
    @State private var searched = ""
    @State private var showDeleted = false
    @State private var client = ""
    @State private var project = 0
    @State private var clients: [Client] = []
    /// The row the keyboard is on.
    @State private var cursor: Int?
    @State private var renaming: PMNote?
    @State private var making = false
    /// The first note listed, which Return in the search field opens.
    @State private var topNote: Int?
    @FocusState private var searching: Bool
    @Environment(\.brandCalm) private var calm
    @Environment(\.sidebarShown) private var sidebarShown
    /// The Mac's page: the list, with the chosen note beside it.
    private var designed: Bool {
        #if os(macOS)
        calm
        #else
        false
        #endif
    }
    /// The search field and the sync line, each asked for from the header.
    @State private var showsSearch = false
    @State private var showsSync = false
    /// The first note was opened for you: it does not take the keyboard, and closing it does not open it again.
    @State private var opened = false
    @State private var automatic: Int?

    /// The meeting ways to start a note, in New note's menu.
    private var newNoteMore: [SplitMenuItem] {
        var items = [SplitMenuItem(id: "meeting", title: "New meeting", icon: "handshake") { router.push(.meeting) }]
        #if os(macOS)
        let recording = CallTranscription.shared.recorder.isRecording
        items.append(SplitMenuItem(id: "record", title: recording ? "Recording…" : "Record meeting", icon: "mic", enabled: !recording) { CallTranscription.shared.recordRequest = CTRecordRequest() })
        #endif
        return items
    }

    private var filtered: Bool { !searched.isEmpty || !client.isEmpty || project != 0 }
    private var query: [String: String] {
        var asked: [String: String] = [:]
        if !searched.isEmpty { asked["q"] = searched }
        if !client.isEmpty { asked["client"] = client }
        if project != 0 { asked["project"] = String(project) }
        if showDeleted { asked["deleted"] = "only" }
        return asked
    }

    private var clientOptions: [RichMenuPicker<String>.Option] {
        [.init("", "All clients", mark: .symbol("users"))]
            + clients.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }.map { .init($0.slug, $0.name, mark: .color(Color(hex: $0.color))) }
    }

    private var projectOptions: [RichMenuPicker<Int>.Option] {
        let mine = session.projects.filter { client.isEmpty || $0.clientSlug == client }.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        return [.init(0, "All projects", mark: .symbol("folder-kanban"))] + mine.map { .init($0.id, $0.name, detail: client.isEmpty ? $0.clientName : nil, mark: .color(Color(hex: $0.clientColor))) }
    }

    var body: some View {
        PageStack(stacked: stacked) {
            Group {
                if designed {
                    #if os(macOS)
                    split
                    #endif
                } else {
                    list
                }
            }
            .pageSheet()
            .newTaskToolbar()
            .launcherToolbar()
        }
        .sheet(item: $renaming) { note in
            NoteRenameView(note: note) { name in await rename(note, to: name) }
        }
        // A link to a note opens it here, beside the list, not over it.
        .onChange(of: router.path, initial: true) {
            guard designed, router.route == .notes, router.path.count == 1, case .note(let id) = router.path[0] else { return }
            opened = true
            automatic = nil
            router.shownNoteID = id
            router.path = []
        }
    }

    #if os(macOS)
    private var split: some View {
        HStack(spacing: 0) {
            // Wider with the sidebar away: the window's buttons share its header.
            list.frame(width: sidebarShown ? 320 : 360)
            Theme.divider.frame(width: 1)
            Group {
                if let id = router.shownNoteID, !showDeleted {
                    NoteEditorScreen(id: id, focusOnOpen: id != automatic, onClose: { router.shownNoteID = nil }).id(id)
                } else {
                    VStack { Spacer(); Text("No note open").font(BrandFont.sized(14)).foregroundStyle(Theme.tertiary); Spacer() }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            // The window's buttons are over the list, not the note.
            .environment(\.sidebarShown, true)
        }
    }

    private var header: some View {
        MacHeader {
            Text("Notes").font(BrandFont.sized(17, weight: .semibold)).foregroundStyle(Theme.primary).accessibilityAddTraits(.isHeader)
        } centre: {
        } trailing: {
            HStack(spacing: 8) {
                Button { if showsSearch { search = ""; showsSearch = false } else { startSearch() } } label: { HeaderIcon("search") }
                    .buttonStyle(.hoverIcon).help("Search (⌘F)").accessibilityLabel("Search")
                HeaderMenu(icon: "list-filter", label: "Filter", on: !client.isEmpty || project != 0 || showDeleted) {
                    Menu {
                        Picker("Client", selection: $client) {
                            ForEach(clientOptions.map { (value: $0.value, title: $0.title) }, id: \.value) { Text($0.title).tag($0.value) }
                        }
                        .pickerStyle(.inline).labelsHidden()
                    } label: { Label("Client", icon: "users") }
                    Menu {
                        Picker("Project", selection: $project) {
                            ForEach(projectOptions.map { (value: $0.value, title: $0.title) }, id: \.value) { Text($0.title).tag($0.value) }
                        }
                        .pickerStyle(.inline).labelsHidden()
                    } label: { Label("Project", icon: "folder-kanban") }
                    Toggle("Recently deleted", isOn: $showDeleted)
                }
                Button { Task { await create() } } label: { HeaderIcon("square-pen") }
                    .buttonStyle(.hoverIcon).help("New note").accessibilityLabel("New note")
                HeaderMenu(icon: "ellipsis", label: "More") {
                    ForEach(newNoteMore) { item in Button(item.title, icon: item.icon) { item.action() }.disabled(!item.enabled) }
                    Toggle("Sync status", isOn: $showsSync)
                }
            }
        }
    }
    #endif

    private func startSearch() {
        showsSearch = true
        Task { searching = true }
    }

    private var searchField: some View {
        SearchField("Search", text: $search, focus: $searching)
            .onKeyPress(.escape) { search = ""; searching = false; showsSearch = false; return .handled }
            // ↓ moves into the results (Return opens the top one).
            .onKeyPress(.downArrow) {
                searching = false
                // From nil, so the list takes the keyboard even when the cursor was already there.
                cursor = nil
                Task { cursor = topNote }
                return .handled
            }
    }

    private var list: some View {
        VStack(spacing: 0) {
            if designed {
                #if os(macOS)
                header
                if !showDeleted { NotesSyncBar(quiet: !showsSync) }
                if showsSearch || !search.isEmpty { searchField.padding(.horizontal, 12).padding(.bottom, 8) }
                if !client.isEmpty || project != 0 || showDeleted {
                    FlowLayout(spacing: 6) {
                        if showDeleted { Chip("Recently deleted", icon: "trash-2") }
                        if !client.isEmpty { Chip(clientOptions.first { $0.value == client }?.title ?? client, icon: "users") }
                        if project != 0 { Chip(projectOptions.first { $0.value == project }?.title ?? "Project", icon: "folder-kanban") }
                        Button("Clear") { client = ""; project = 0; showDeleted = false }.buttonStyle(.quiet)
                    }
                    .padding(.horizontal, 24).padding(.bottom, 8)
                }
                // ⌘F searches the list, unless a note is open: then it is the note's own find.
                if router.shownNoteID == nil {
                    Button("Search") { startSearch() }.keyboardShortcut("f", modifiers: .command).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
                }
                #endif
            } else {
            PageTitle(title: "Notes") { newButton }
            Hairline()
            if !showDeleted { NotesSyncBar() }
            FilterBar(isActive: filtered || showDeleted, onClear: { search = ""; searched = ""; client = ""; project = 0; showDeleted = false }) {
                SearchField("Search", text: $search, focus: $searching).frame(maxWidth: 360)
                    .findShortcut($searching)
                    .onKeyPress(.escape) { search = ""; searching = false; return .handled }
                    // ↓ moves into the results (Return opens the top one).
                    .onKeyPress(.downArrow) {
                        searching = false
                        // From nil, so the list takes the keyboard even when the cursor was already there.
                        cursor = nil
                        Task { cursor = topNote }
                        return .handled
                    }
            } chips: {
                if showDeleted {
                    RichMenuPicker(selection: $showDeleted, label: "Show",
                                   options: [.init(false, "Notes", mark: .symbol("notebook-pen")), .init(true, "Recently deleted", mark: .symbol("trash-2"))])
                }
                if !client.isEmpty || adding == "client" {
                    RichMenuPicker(selection: $client, label: "Client", options: clientOptions).opening(adding == "client") { adding = nil }
                }
                if project != 0 || adding == "project" {
                    RichMenuPicker(selection: $project, label: "Project", options: projectOptions).opening(adding == "project") { adding = nil }
                }
                SeferUI.FilterMenu(filters: (client.isEmpty ? [.init("Client", icon: "users") { adding = "client" }] : [])
                                   + (project == 0 ? [.init("Project", icon: "folder-kanban") { adding = "project" }] : []),
                                   toggles: [.init("Recently deleted", icon: "trash-2", isOn: showDeleted) { showDeleted.toggle() }])
            }
            Hairline()
            }
            if showDeleted {
                Text("Deleted in the last 30 days.")
                    .font(Theme.small).foregroundStyle(Theme.secondary).padding(.horizontal, 14).padding(.vertical, 8)
            }
            Loaded(load: { [query] session in try await session.get("/notes/pm", query: query) as [PMNote] }) { notes, reload in
                ScrollView {
                    LazyVStack(spacing: 0) {
                        if notes.isEmpty {
                            VStack(alignment: .leading, spacing: 0) {
                                EmptyNote(text: showDeleted ? "Nothing deleted in the last 30 days." : filtered ? "No notes match." : "No notes yet.")
                                if !showDeleted && !filtered { newButton.padding(.horizontal, 20) }
                            }
                        }
                        ForEach(notes) { note in
                            row(note, reload: reload)
                            if !designed { Hairline() }
                        }
                    }
                }
                .refreshable { await reload() }
                .listKeys(notes.map(\.id), selection: $cursor, keys: showDeleted ? [:] : [
                    .delete: { id in Task { await remove(notes.first { $0.id == id }, reload: reload) } },
                    // The Mac's ⌫ sends this.
                    KeyEquivalent("\u{7F}"): { id in Task { await remove(notes.first { $0.id == id }, reload: reload) } }
                ]) { id in if !showDeleted { show(id) } }
                .onChange(of: notes.map(\.id), initial: true) {
                    topNote = notes.first?.id
                    // The page opens on a note rather than a blank half.
                    if designed, !opened, !showDeleted, let first = notes.first?.id {
                        opened = true
                        if router.shownNoteID == nil { automatic = first; router.shownNoteID = first }
                    }
                }
            }
            .id("\(searched)|\(client)|\(project)|\(showDeleted)")
        }
        .onSubmit { if searching, !showDeleted, let topNote { show(topNote) } }
        .task(id: search) {
            let wanted = search.trimmingCharacters(in: .whitespaces)
            if wanted == searched { return }
            try? await Task.sleep(for: .milliseconds(300))
            if !Task.isCancelled { searched = wanted }
        }
        .task { clients = (try? await session.get("/clients") as [Client]) ?? [] }
        // Another client: its projects start again from none.
        .onChange(of: client) { project = 0 }
    }

    private var newButton: some View {
        AgentSplitButton(title: "New note", icon: "plus", help: "New note", prominent: false, groups: [newNoteMore], menuLabel: "Meetings") { Task { await create() } }
    }

    @ViewBuilder private func row(_ note: PMNote, reload: @escaping () async -> Void) -> some View {
        if showDeleted {
            HStack(spacing: 0) {
                if designed { CalmNoteRow(note: note, deleted: true) } else { NoteRow(note: note, deleted: true) }
                Button { Task { await restore(note, reload: reload) } } label: { Label("Restore", icon: "undo-2") }
                    .buttonStyle(.quiet).padding(.trailing, 14)
            }
        } else {
            Group {
                if designed {
                    CalmNoteRow(note: note, selected: router.shownNoteID == note.id)
                } else {
                    NoteRow(note: note, openFollowUp: { router.path.append(.followUp(note.id)) })
                }
            }
                .listSelected(cursor == note.id && !designed)
                .onTapGesture { cursor = note.id; show(note.id) }
                .accessibilityAddTraits(.isButton)
                .id(note.id)
                .contextMenu {
                    Group {
                        Section {
                            Button("Follow up", icon: "list-checks") { router.path.append(.followUp(note.id)) }
                            Button("Rename", icon: "pencil") { renaming = note }
                            Button("Copy link", icon: "link") { Task { await copyLink(note) } }
                        }
                        Section { Button("Delete", icon: "trash-2", role: .destructive) { Task { await remove(note, reload: reload) } } }
                    }
                    .menuIcons()
                }
        }
    }

    private func show(_ id: Int) {
        if designed {
            automatic = nil
            router.shownNoteID = id
        } else {
            router.path.append(.note(id))
        }
    }

    /// A blank note where you are looking (the client or project filtered to), open with the cursor in its heading.
    private func create() async {
        guard !making else { return }
        making = true
        defer { making = false }
        var body = NewNoteBody(title: "Untitled", content: "# ")
        if project != 0 { body.project = project } else if !client.isEmpty { body.client = client }
        do {
            let note: PMNote = try await session.client().send("POST", "/notes/pm", body: body)
            session.didChangeData()
            show(note.id)
        } catch {
            session.show(.failure, error.localizedDescription)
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

    private func rename(_ note: PMNote, to name: String) async -> Bool {
        do {
            let full: PMNote = try await session.get("/notes/pm/\(note.id)")
            let _: PMNote = try await session.client().send("PUT", "/notes/pm/\(note.id)", body: NoteRenameBody(name: name, content: full.content ?? "", baseVersion: full.version))
            session.didChangeData()
            return true
        } catch {
            session.show(.failure, error.localizedDescription)
            return false
        }
    }

    private func remove(_ note: PMNote?, reload: @escaping () async -> Void) async {
        guard let note else { return }
        do {
            try await session.client().delete("/notes/pm/\(note.id)")
            if router.shownNoteID == note.id { router.shownNoteID = nil }
            session.didChangeData()
            session.show(.success, "Deleted “\(note.title)”", action: BannerAction(label: "Undo") { Task { await restore(note, reload: reload) } })
            await reload()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }

    private func restore(_ note: PMNote, reload: () async -> Void) async {
        do {
            let _: PMNote = try await session.client().send("POST", "/notes/pm/\(note.id)/restore")
            session.didChangeData()
            session.show(.success, "Restored “\(note.title)”")
            await reload()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// A task's notes, laid out like the task's other sections (Subtasks, Comments): a plain heading with a quiet plus at its end, and the
/// notes in a bordered box under it, not a raised bar like a list's group header. A task with no notes shows nothing: making a note
/// or recording a meeting about a task is rare, so both are in its More menu.
struct TaskNotesBlock: View {
    var taskId: Int
    var notes: [PMNote]
    var new: () -> Void
    var open: (Int) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Text("Notes").font(Theme.heading)
                Spacer(minLength: 8)
                Button(action: new) { Lucide("plus").frame(width: 26, height: 22).contentShape(Rectangle()) }
                    .buttonStyle(.hoverIcon).foregroundStyle(Theme.secondary)
                    .accessibilityLabel("New note")
                    .help("New note")
            }
            VStack(spacing: 0) {
                ForEach(notes) { note in
                    Button { open(note.id) } label: { NoteRow(note: note, showOwner: false, showTask: false) }.buttonStyle(.plain)
                    if note.id != notes.last?.id { Hairline() }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: Theme.radiusSmall))
            .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(Theme.divider))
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
            if let taskId {
                if !notes.isEmpty { TaskNotesBlock(taskId: taskId, notes: notes, new: { creating = true }, open: openFromTask) }
            } else if !notes.isEmpty {
                // Nothing to show: no section (the page's More menu starts the first note).
                VStack(spacing: 0) {
                    ZStack(alignment: .trailing) {
                        GroupHeader(title: "Notes", icon: "file-text")
                        HStack(spacing: 4) {
                            #if os(macOS)
                            RecordMeetingButton(project: projectId, client: projectId == nil ? clientSlug : nil)
                            #endif
                            Button { creating = true } label: { Label("New note", icon: "plus") }.buttonStyle(.quiet)
                        }
                        .padding(.trailing, 10)
                    }
                    ForEach(notes) { note in
                        NavigationLink(value: AppRouter.Destination.note(note.id)) { NoteRow(note: note, showOwner: projectId == nil && note.project != nil) }.buttonStyle(.plain)
                        Hairline()
                    }
                }
                .listCard()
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
            + clients.filter { ($0.status ?? "active") != "done" }.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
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
            Hairline()
            HStack {
                if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).lineLimit(2) }
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.cancel)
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
