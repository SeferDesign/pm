import SwiftUI
import SeferUI
import SeferBrand

/// Wrap Up, the same workflow as the web app's: after a task's pull request merges, close the loop on it. The page lists the merged work
/// that is not wrapped up yet; opening one marks the task done, records what shipped (the AI drafts it, you edit it), writes a line for the
/// client (and adds it to the client's notes) and says what finishing it frees.
struct PRWrapUpScreen: View {
    @Environment(AppRouter.self) private var router
    /// The task being wrapped up; nil shows the list.
    @State private var taskID: Int?

    var body: some View {
        Group {
            if let taskID {
                WrapUpFlow(taskID: taskID, back: { self.taskID = nil }, next: { self.taskID = $0 }).id(taskID)
            } else {
                WrapUpQueueView { taskID = $0 }
            }
        }
        // Wrap up… in a task's menu, Needs Me or the launcher names the task to open on.
        .onAppear(perform: take)
        .onChange(of: router.wrapUpTaskID) { take() }
    }

    private func take() {
        guard let id = router.wrapUpTaskID else { return }
        taskID = id
        router.wrapUpTaskID = nil
    }
}

/// A task whose pull request merged: its title, where it belongs, when it merged, and what to do with it: wrap it up or skip it where it stands, or
/// open the Wrap Up screen for it (a tap on the task does too) to write what shipped and a line for the client. Needs Me's section and the page's
/// list both draw it.
struct WrapUpRow: View {
    var item: WrapUpItem
    var open: () -> Void
    var wrap: () async -> Void = {}
    var skip: () async -> Void = {}
    @State private var working = false

    private var summary: some View {
        Button(action: open) {
            HStack(alignment: .top, spacing: 10) {
                Lucide("git-merge", size: 14).foregroundStyle(Theme.accent).padding(.top, 2)
                VStack(alignment: .leading, spacing: 4) {
                    Text(item.task.title).font(Theme.body).foregroundStyle(Theme.primary).multilineTextAlignment(.leading)
                    HStack(spacing: 6) {
                        Chip(item.mergedText, icon: "git-merge", tint: Theme.accent).fixedSize()
                        if item.task.isDone { Chip("Done", icon: "circle-check", tint: Theme.success).fixedSize() }
                    }
                    let place = [item.task.clientName, item.task.projectName].compactMap { $0 }.joined(separator: ", ")
                    if !place.isEmpty { Text(place).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
                }
                Spacer(minLength: 8)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Details of wrapping up \(item.task.title), \(item.mergedText.lowercased())")
    }

    private var actions: some View {
        HStack(spacing: 6) {
            Button { run(wrap) } label: { Label("Wrap up", icon: "package-check") }
                .buttonStyle(.prominent).help((item.canFinish ?? false) && !item.task.isDone ? "Mark it done and wrap it up, with nothing said" : "Wrap it up, with nothing said")
                .accessibilityLabel("Wrap up \(item.task.title)")
            Button { run(skip) } label: { Label("Skip", icon: "skip-forward") }
                .buttonStyle(.quiet).help("Take it off this list, with nothing said")
                .accessibilityLabel("Skip \(item.task.title)")
            Button(action: open) { Label("Details", icon: "chevron-right") }
                .buttonStyle(.quiet).help("Add what shipped and a line for the client")
                .accessibilityLabel("Details of wrapping up \(item.task.title)")
        }
        .disabled(working)
    }

    /// The row's buttons are off while the request is out, so it is not sent twice.
    private func run(_ action: @escaping () async -> Void) {
        Task {
            working = true
            await action()
            working = false
        }
    }

    var body: some View {
        // Beside the task when there is room, under it (on the iPhone) when there is not.
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .center, spacing: 10) { summary; actions }
            VStack(alignment: .leading, spacing: 8) { summary; actions.padding(.leading, 24) }
        }
        .padding(.horizontal, Theme.rowInset).padding(.vertical, 10)
    }
}

/// The rows of merged work to wrap up, with the bar that wraps up or skips several at once (SDC-278): each row has a box, and the bar acts on the ticked
/// rows, or on every row while none is ticked. Needs Me's section and the page's list both draw it.
struct WrapUpRows: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var items: [WrapUpItem]
    var open: (Int) -> Void
    /// The queue page's, which the keyboard drives; Needs Me keeps its own.
    var ticked: Binding<Set<Int>>?
    var cursor: Int?
    /// Draws a row in place of the usual one (Needs Me's narrow list beside the item); the boxes and the bar stay.
    var compactRow: ((WrapUpItem) -> AnyView)?
    @State private var own: Set<Int> = []
    private var picked: Set<Int> {
        get { ticked?.wrappedValue ?? own }
        nonmutating set { if let ticked { ticked.wrappedValue = newValue } else { own = newValue } }
    }
    @State private var working = false
    @State private var progress: (done: Int, total: Int, skip: Bool)?
    @State private var confirming = false

    private var chosen: [WrapUpItem] { items.filter { picked.contains($0.id) } }
    private var everyone: Bool { chosen.isEmpty }
    private var targets: [WrapUpItem] { everyone ? items : chosen }
    private var allPicked: Bool { !items.isEmpty && chosen.count == items.count }

    private func run(skip: Bool) {
        let batch = targets
        Task {
            working = true
            progress = (0, batch.count, skip)
            await session.wrapUp(batch, skip: skip) { done, total in progress = (done, total, skip) }
            picked = []
            progress = nil
            working = false
        }
    }

    /// On one line where there is room. Needs Me's narrow list puts the buttons under the box, or the bar would widen the whole column.
    private var bar: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) {
                selectAll
                count.lineLimit(1)
                Spacer(minLength: 8)
                wrapAll
                skipAll
            }
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    selectAll
                    count
                }
                HStack(spacing: 8) {
                    wrapAll
                    skipAll
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .disabled(working)
        .padding(.horizontal, 14).padding(.vertical, 8)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Wrap up several at once")
        .confirmationDialog("Wrap up \(everyone ? "all " : "")\(targets.count) \(targets.count == 1 ? "task" : "tasks")?", isPresented: $confirming, titleVisibility: .visible) {
            Button("Wrap up") { run(skip: false) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Each one that is not done is marked done at its source (pm itself, GitHub, ClickUp, Linear or Jira), where others will see it. No update is written.")
        }
    }

    private var selectAll: some View {
        Button(allPicked ? "Select none" : "Select all", icon: allPicked ? "square-check" : "square") { picked = allPicked ? [] : Set(items.map(\.id)) }
            .buttonStyle(.quiet)
    }

    private var count: some View {
        Text(progress.map { "\($0.skip ? "Skipping" : "Wrapping up") \(min($0.done + 1, $0.total)) of \($0.total)…" } ?? (chosen.isEmpty ? "\(items.count) to wrap up" : "\(chosen.count) selected")).font(Theme.small).foregroundStyle(Theme.secondary)
    }

    private var wrapAll: some View {
        Button(everyone ? "Wrap up all" : "Wrap up \(chosen.count)", icon: "package-check") { confirming = true }
            .buttonStyle(.prominent).help("Mark done and wrap up, with no update")
    }

    private var skipAll: some View {
        Button(everyone ? "Skip all" : "Skip \(chosen.count)", icon: "skip-forward") { run(skip: true) }
            .buttonStyle(.quiet).help("Take them off this list, with nothing said")
    }

    var body: some View {
        if items.count > 1 {
            bar
            Hairline()
        }
        ForEach(items) { item in
            HStack(spacing: 0) {
                if items.count > 1 {
                    Button { if picked.contains(item.id) { picked.remove(item.id) } else { picked.insert(item.id) } } label: {
                        Lucide(picked.contains(item.id) ? "square-check" : "square", size: 16)
                            .foregroundStyle(picked.contains(item.id) ? Theme.accent : Theme.secondary)
                            .padding(.leading, 14).padding(.vertical, 12)
                    }
                    .buttonStyle(.plain).disabled(working)
                    .accessibilityLabel("Select \(item.task.title)")
                    .accessibilityValue(picked.contains(item.id) ? "Selected" : "Not selected")
                    .accessibilityAddTraits(.isToggle)
                }
                if let compactRow { compactRow(item) }
                else { WrapUpRow(item: item, open: { open(item.id) }, wrap: { await session.wrapUp(item) }, skip: { await session.wrapUp(item, skip: true) }) }
            }
            .listSelected(cursor == item.id)
            .id(item.id)
            .contextMenu {
                Group {
                    Section {
                        Button("Wrap up", icon: "package-check") { Task { await session.wrapUp(item) } }
                        Button("Skip", icon: "skip-forward") { Task { await session.wrapUp(item, skip: true) } }
                    }
                    Section {
                        Button("Open task", icon: "panel-right") { router.openTask(item.id) }
                        if let url = item.task.prUrl.flatMap(URL.init(string:)) { Button("Open pull request", icon: "git-pull-request") { Platform.open(url) } }
                    }
                }
                .menuIcons()
            }
            Hairline()
        }
    }
}

/// The merged work waiting to be wrapped up, newest first.
private struct WrapUpQueueView: View {
    @Environment(AppSession.self) private var session
    var open: (Int) -> Void
    @State private var picked: Set<Int> = []
    @State private var cursor: Int?

    var body: some View {
        VStack(spacing: 0) {
            PageTitle("Wrap Up")
            HeaderRule()
            Loaded(load: { session in try await session.get("/wrap-ups") as WrapUpQueue }) { queue, _ in
                ScrollView {
                    if queue.items.isEmpty {
                        EmptyNote(text: "Nothing to wrap up.")
                    } else {
                        LazyVStack(spacing: 0) {
                            WrapUpRows(items: queue.items, open: open, ticked: $picked, cursor: cursor)
                        }
                        .listCard()
                    }
                }
                    .scrollColumn(inset: 24)
                // ↑↓ move, Space ticks, Return opens the details.
                .listKeys(queue.items.map(\.id), selection: $cursor, keys: [.space: { id in if picked.contains(id) { picked.remove(id) } else { picked.insert(id) } }], open: open)
            }
        }
    }
}

/// One task's wrap-up: what merged, then each step you want, then what it freed.
private struct WrapUpFlow: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var taskID: Int
    var back: () -> Void
    /// Opens another task's wrap-up.
    var next: (Int) -> Void

    @State private var queue: [Int] = []
    @State private var details: WrapUpDetails?
    @State private var loadFailure: String?
    @State private var pictures = TaskArtifactsLoader()
    @State private var outcome = ""
    @State private var update = ""
    @State private var markDone = false
    @State private var addNote = false
    @State private var drafting = false
    @State private var draftProblem: String?
    @State private var draftTask: Task<Void, Never>?
    @State private var saving = false
    @State private var error: String?
    @State private var result: WrapUpResult?

    private var hasUpdate: Bool { !update.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: "Wrap Up") {
                Button(action: back) { Label("All merged work", icon: "chevron-left") }.buttonStyle(.quiet)
            }
            HeaderRule()
            if let result, let details {
                ResultView(task: details.task, result: result, back: back, leave: leave)
            } else if let details {
                form(details)
            } else if let loadFailure {
                EmptyNote(text: loadFailure)
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task { await load() }
        .task { queue = ((try? await session.get("/wrap-ups") as WrapUpQueue)?.items ?? []).map(\.id) }
        .task { await pictures.load(taskID, session: session) }
        .onDisappear { draftTask?.cancel() }
    }

    // MARK: The form

    private func form(_ details: WrapUpDetails) -> some View {
        let task = details.task
        let canFinish = details.canFinish && !task.isDone
        return Form {
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    Button { router.openTask(task.id) } label: { Text(task.title).font(Theme.heading).foregroundStyle(Theme.primary).multilineTextAlignment(.leading) }.buttonStyle(.plain)
                    Text([task.clientName, task.projectName, task.isDone ? "Done" : nil].compactMap { $0 }.joined(separator: ", ")).font(Theme.small).foregroundStyle(Theme.secondary)
                }
                if details.pulls.isEmpty {
                    Text("No merged pull request. You can still record the outcome.").font(Theme.small).foregroundStyle(Theme.secondary)
                }
                ForEach(details.pulls) { pull in PullView(pull: pull, pictures: pictures) }
                if let note = TaskArtifactsNote.text(pictures) { Text(note).font(Theme.small).foregroundStyle(Theme.secondary) }
            } header: { Text("Merged") }

            Section {
                Toggle("Mark the task done\(task.isDone ? "" : " at \(task.sourceName)")", isOn: Binding(get: { markDone && canFinish }, set: { markDone = $0 })).disabled(!canFinish)
            } header: { Text("Finish the task") } footer: {
                Text(finishNote(details))
            }

            Section {
                TextField("What shipped, and anything to watch…", text: $outcome, axis: .vertical).lineLimit(4...14)
                    .accessibilityLabel("What shipped")
                if let draftProblem { Text(draftProblem).font(Theme.small).foregroundStyle(Theme.danger).textSelection(.enabled) }
                Button { draft() } label: { Label(drafting ? "Drafting…" : "Draft with AI", icon: "wand") }
                    .buttonStyle(.quiet).disabled(drafting || !details.agentOnline)
                    .help(details.agentOnline ? "From the task and its pull requests" : "Run `pm agent install` on your Mac.")
            } header: { Text("What shipped") } footer: {
                if !details.agentOnline { Text("Mac helper offline").help("Run `pm agent install` on your Mac.") }
            }

            Section {
                TextField("The new checkout is live", text: $update, axis: .vertical).lineLimit(1...3)
                    .accessibilityLabel("One line for \(details.client?.name ?? "the client")")
                Toggle("Add it to \(details.client.map { "\($0.name)'s notes" } ?? "the client's notes")", isOn: Binding(get: { addNote && hasUpdate && details.client != nil }, set: { addNote = $0 }))
                    .disabled(!hasUpdate || details.client == nil)
                if hasUpdate {
                    HStack(spacing: 8) {
                        Button("Copy", icon: "clipboard") { Pasteboard.copy(update); session.show(.success, "Copied") }
                        Button("Open in Mail", icon: "mail") { if let url = Mail.url(subject: task.title, body: update) { Platform.open(url) } }
                    }
                    .buttonStyle(.quiet)
                }
            } header: { Text("Tell the client") } footer: {
                Text(details.client == nil ? "This task has no client." : "One line for \(details.client?.name ?? "the client"), optional. Added to the client’s “Client updates” note.")
            }

            Section {
                if details.unblocked.isEmpty {
                    Text("Nothing was waiting on this task.").font(Theme.small).foregroundStyle(Theme.secondary)
                }
                ForEach(details.unblocked) { item in
                    Button { router.openTask(item.id) } label: { Label(item.title, icon: "circle-dot") }.buttonStyle(.plain)
                }
                if !details.stillBlocked.isEmpty {
                    Text("\(details.stillBlocked.count) more also \(details.stillBlocked.count == 1 ? "waits" : "wait") on something else: \(details.stillBlocked.map(\.title).joined(separator: ", ")).").font(Theme.small).foregroundStyle(Theme.secondary)
                }
            } header: { Text(task.isDone ? "Unblocked" : "Unblocked once it is done") }

            Section {
                if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).textSelection(.enabled) }
                HStack(spacing: 8) {
                    Button(saving ? "Saving…" : details.saved != nil ? "Save the wrap-up" : "Wrap up") { Task { await send(details) } }
                        // ⌘↩ works from inside the multi-line boxes too.
                        .buttonStyle(.prominent).disabled(saving).keyboardShortcut(.return, modifiers: .command)
                    if details.saved == nil {
                        Button("Skip it") { Task { await skip(details) } }.buttonStyle(.quiet).disabled(saving)
                    }
                }
            }
        }
        .pageForm()
    }

    private func finishNote(_ details: WrapUpDetails) -> String {
        if details.task.isDone { return "It is already done." }
        if !details.canFinish { return "pm cannot finish this kind of task at its source." }
        if details.finishOnMerge { return "Already done on merge, unless that failed." }
        return "Not done on merge (see project settings)."
    }

    // MARK: Doing it

    private func load() async {
        do {
            let found = try await session.get("/tasks/\(taskID)/wrap-up") as WrapUpDetails
            outcome = found.saved?.outcomeNote ?? ""
            update = found.saved?.clientUpdate ?? ""
            markDone = found.canFinish && !found.task.isDone
            addNote = found.client != nil && found.saved?.clientNoteId == nil
            details = found
        } catch {
            loadFailure = error.localizedDescription
        }
    }

    /// Asks the AI (through pm agent) and waits for its answer, up to four minutes.
    private func draft() {
        drafting = true
        draftProblem = nil
        draftTask = Task {
            defer { drafting = false }
            do {
                let started: WrapUpDraftStart = try await session.client().send("POST", "/tasks/\(taskID)/wrap-up/draft", body: [String: String]())
                let began = Date()
                while !Task.isCancelled {
                    try await Task.sleep(for: .seconds(2))
                    let answer = try await session.get("/tasks/\(taskID)/wrap-up/draft/\(started.id)") as WrapUpDraft
                    switch answer.status {
                    case "done":
                        if let text = answer.outcome, !text.isEmpty { outcome = text }
                        if let line = answer.clientUpdate, !line.isEmpty { update = line }
                        if (answer.outcome ?? "").isEmpty && (answer.clientUpdate ?? "").isEmpty { draftProblem = "AI had nothing to say about it. Write it by hand." }
                        return
                    case "failed", "expired":
                        draftProblem = answer.message ?? "AI could not answer"
                        return
                    default:
                        if Date().timeIntervalSince(began) > 240 { draftProblem = "No answer from AI yet. Is the Mac helper running?"; return }
                    }
                }
            } catch is CancellationError {
            } catch {
                draftProblem = error.localizedDescription
            }
        }
    }

    private func send(_ details: WrapUpDetails) async {
        let canFinish = details.canFinish && !details.task.isDone
        await post(WrapUpBody(markDone: markDone && canFinish, outcomeNote: outcome, clientUpdate: update,
                              addToClientNotes: addNote && hasUpdate && details.client != nil, today: Day.today())) { answer in
            // Wrapped up cleanly: back to where the work is. A step that failed, or a wrap-up being edited, stays to say so.
            if details.saved == nil && !answer.hasFailure {
                let was = markDone && canFinish ? details.task : nil
                session.show(.success, "Wrapped up “\(details.task.title)”", action: session.undoingWrapUp([(taskID, was)]))
                leave()
            } else {
                result = answer
            }
        }
    }

    private func skip(_ details: WrapUpDetails) async {
        await post(WrapUpBody(today: Day.today(), skip: true)) { _ in
            session.show(.success, "Skipped “\(details.task.title)”", action: session.undoingWrapUp([(taskID, nil)]))
            leave()
        }
    }

    /// The next merged task in the queue; with none left, Needs Me while anything is waiting there, otherwise Today.
    private func leave() {
        if let following = TaskOrder.next(after: taskID, in: queue) { next(following); return }
        router.show(session.attention.count > 0 ? .attention : .today)
        back()
    }

    private func post(_ body: WrapUpBody, then: (WrapUpResult) -> Void) async {
        saving = true
        error = nil
        defer { saving = false }
        do {
            let answer: WrapUpResult = try await session.client().send("POST", "/tasks/\(taskID)/wrap-up", body: body)
            session.didChangeData()
            await session.loadOverview()
            then(answer)
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// A merged pull request: its title and where it is, how big it was, its description and its screenshots.
private struct PullView: View {
    var pull: WrapUpPull
    var pictures: TaskArtifactsLoader

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Lucide("git-merge", size: 13).foregroundStyle(Theme.accent)
                Button { if let url = URL(string: pull.url) { Platform.open(url) } } label: {
                    Text(pull.details?.title ?? pull.label).font(Theme.body.weight(.medium)).foregroundStyle(Theme.primary).multilineTextAlignment(.leading)
                }.buttonStyle(.plain)
                Spacer(minLength: 4)
                Lucide("external-link", size: 11).foregroundStyle(Theme.tertiary)
            }
            if let details = pull.details {
                Text(([pull.label, pull.mergedAt.flatMap(ISO8601DateFormatter.moment).map { "merged \($0.formatted(.relative(presentation: .named, unitsStyle: .wide)))" },
                       "\(details.changedFiles) \(details.changedFiles == 1 ? "file" : "files") changed, +\(details.additions) −\(details.deletions)",
                       details.author.map { "by \($0)" }, (details.labels ?? []).isEmpty ? nil : details.labels?.joined(separator: ", ")]).compactMap { $0 }.joined(separator: ", "))
                    .font(Theme.small).foregroundStyle(Theme.secondary)
                if let body = details.body, !body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    DisclosureGroup("Description") { MarkdownView(source: body).padding(.top, 4) }.font(Theme.small)
                }
            } else {
                Text(pull.problem.map { "pm could not read it from GitHub: \($0)" } ?? "pm reads the details of GitHub pull requests only.").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            TaskPictureStrip(loader: pictures, from: "pull_request", link: pull.url)
        }
        .padding(.vertical, 4)
    }
}

/// What each step said once it was sent, and what is now unblocked.
private struct ResultView: View {
    @Environment(AppRouter.self) private var router
    var task: PMTask
    var result: WrapUpResult
    var back: () -> Void
    var leave: () -> Void

    private struct Row: Identifiable {
        var id: String
        var ok: Bool
        var text: String
        var note: Int?
    }

    private var rows: [Row] {
        var list: [Row] = []
        if let done = result.steps.done {
            list.append(Row(id: "done", ok: done.ok, text: done.ok ? "Marked the task done" : "Could not mark the task done: \(done.error ?? "")", note: nil))
        }
        list.append(Row(id: "saved", ok: true, text: (result.wrapUp?.outcomeNote ?? "").isEmpty ? "Saved the wrap-up (no note)" : "Saved what shipped", note: nil))
        if let note = result.steps.clientNote {
            list.append(Row(id: "client", ok: note.ok, text: note.ok ? "Added the update to the client's notes" : "Could not add the update to the client's notes: \(note.error ?? "")", note: note.ok ? note.noteId : nil))
        }
        return list
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(rows) { row in
                        HStack(alignment: .top, spacing: 8) {
                            Lucide(row.ok ? "circle-check" : "circle-alert", size: 14).foregroundStyle(row.ok ? Theme.success : Theme.danger).padding(.top, 2)
                            Text(row.text).font(Theme.body).foregroundStyle(row.ok ? Theme.primary : Theme.danger).textSelection(.enabled)
                            if let note = row.note { Button("Open the note") { router.open(.note(note)) }.buttonStyle(.quiet) }
                        }
                    }
                }
                .padding(14)
                .background(Theme.raised, in: RoundedRectangle(cornerRadius: Theme.radiusMedium))
                if !result.unblocked.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Now unblocked").font(Theme.heading).foregroundStyle(Theme.primary)
                        ForEach(result.unblocked) { item in
                            Button { router.openTask(item.id) } label: { Label(item.title, icon: "circle-dot") }.buttonStyle(.plain)
                        }
                    }
                }
                if !result.stillBlocked.isEmpty {
                    Text("\(result.stillBlocked.count) still \(result.stillBlocked.count == 1 ? "waits" : "wait") on something else: \(result.stillBlocked.map(\.title).joined(separator: ", ")).").font(Theme.small).foregroundStyle(Theme.secondary)
                }
                HStack(spacing: 8) {
                    Button { router.openTask(task.id) } label: { Label("Open the task", icon: "panel-right") }.buttonStyle(.quiet)
                    Button("Wrap up another", action: back).buttonStyle(.quiet)
                    Button("Continue", action: leave).buttonStyle(.prominent)
                }
            }
            .padding(20)
        }
            .scrollColumn(inset: 24)
    }
}
