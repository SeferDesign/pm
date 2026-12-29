import SwiftUI
import SeferUI
import SeferBrand
import UniformTypeIdentifiers

/// "12m ago" for the last week, then the date.
nonisolated enum TaskActivityTime {
    static func text(_ moment: Date, now: Date = Date()) -> String {
        let seconds = now.timeIntervalSince(moment)
        if seconds < 60 { return "Just now" }
        if seconds < 3600 { return "\(Int(seconds / 60))m ago" }
        if seconds < 86_400 { return "\(Int(seconds / 3600))h ago" }
        if seconds < 7 * 86_400 { return "\(Int(seconds / 86_400))d ago" }
        return Day.short(Day.string(moment))
    }
}

/// What is being written in the task page's composer, and where it goes. The page holds it, so "Ask for a change" can point it at the agent.
@MainActor @Observable
final class TaskComposer {
    nonisolated static let comment = "comment"
    nonisolated static let agent = "agent"

    var text = ""
    var mode = TaskComposer.comment
    var sending = false
    /// Counted up to ask for the cursor.
    var focusRequests = 0

    func askAgent() {
        mode = Self.agent
        focusRequests += 1
    }

    /// The thread a message goes to: the newest that still takes one.
    nonisolated static func messageable(_ threads: [TaskThread]) -> TaskThread? {
        threads.filter { $0.threadId != nil && $0.status != "settled" }.max { $0.id < $1.id }
    }

    /// The ways to write on this task: a comment where its source takes them, a message to the agent where there is one.
    nonisolated static func modes(canComment: Bool, hasAgent: Bool) -> [ComposerMode] {
        [canComment ? ComposerMode(comment, "Comment", icon: "message-square") : nil, hasAgent ? ComposerMode(agent, "AI", icon: "bot") : nil].compactMap { $0 }
    }

    /// The mode in effect: the one chosen, else the only one there is.
    nonisolated static func mode(_ chosen: String, in modes: [ComposerMode]) -> String {
        modes.contains { $0.id == chosen } ? chosen : modes.first?.id ?? comment
    }
}

/// The task page's Activity: the composer, then what happened and what was said in one list, newest first, the older ones behind "N earlier".
struct TaskActivitySection: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var task: PMTask
    var activity: [TaskActivity]
    var threads: [TaskThread]
    var composer: TaskComposer
    @State private var comments: [TaskComment]?
    @State private var problem: String?
    @State private var showsEarlier = false
    @State private var subtaskFrom: TaskComment?

    var body: some View {
        let split = TaskTimeline.split(TaskTimeline.entries(activity: activity, comments: comments ?? []))
        let modes = TaskComposer.modes(canComment: task.canComment, hasAgent: TaskComposer.messageable(threads) != nil)
        if !modes.isEmpty || !split.latest.isEmpty {
            VStack(alignment: .leading, spacing: 14) {
                TaskPageHeading("Activity")
                if !modes.isEmpty { TaskComposerBox(task: task, threads: threads, composer: composer, modes: modes) { comments = (comments ?? []) + [$0] } }
                if let problem {
                    HStack(spacing: 8) {
                        Text("Could not load the comments: \(problem)").font(Theme.small).foregroundStyle(Theme.secondary)
                        Button("Try again") { Task { await load() } }.buttonStyle(.quiet)
                    }
                }
                ActivityList {
                    ForEach(split.latest) { row($0) }
                    if showsEarlier { ForEach(split.earlier) { row($0) } }
                }
                if !split.earlier.isEmpty {
                    Button(showsEarlier ? "Show less" : "\(split.earlier.count) earlier") { withAnimation(BrandMotion.fold) { showsEarlier.toggle() } }
                        .buttonStyle(.plain).font(BrandFont.sized(12)).foregroundStyle(Theme.secondary).padding(.leading, 26)
                }
            }
            .task(id: "\(task.id) \(task.commentCount ?? 0) \(task.lastCommentAt ?? "")") { await load() }
            .sheet(item: $subtaskFrom) { comment in
                let draft = CommentDraft.make(from: comment.body)
                NewTaskView(prefill: draft.details, prefillTitle: draft.title, parent: task).environment(session)
            }
        }
    }

    @ViewBuilder private func row(_ entry: TaskTimeline.Entry) -> some View {
        switch entry {
        case .event(let event):
            let line = ActivityRow(icon: event.icon, event.text, time: ISO8601DateFormatter.moment(event.at).map { TaskActivityTime.text($0) } ?? "")
            if let url = event.url.flatMap(URL.init(string:)) {
                Link(destination: url) { line.contentShape(Rectangle()) }.buttonStyle(.plain).help("Open")
            } else {
                line
            }
        case .comment(let comment):
            TaskCommentRow(task: task, comment: comment, onTask: { newTask(from: comment) }, onSubtask: { subtaskFrom = comment },
                           onChanged: { changed in comments = comments?.map { $0.id == changed.id ? changed : $0 } },
                           onDeleted: { comments = comments?.filter { $0.id != comment.id } }, line: true)
        }
    }

    private func newTask(from comment: TaskComment) {
        let draft = CommentDraft.make(from: comment.body)
        router.startNewTask(text: draft.details, title: draft.title, client: task.clientSlug, projectId: task.projectId)
    }

    private func load() async {
        guard task.canComment else { return }
        problem = nil
        do {
            comments = try await session.get("/tasks/\(task.id)/comments") as [TaskComment]
        } catch is CancellationError {
        } catch {
            problem = error.localizedDescription
        }
    }
}

/// The composer on its own, so typing does not draw the list again. A picture dropped or pasted into it is uploaded and written in as Markdown.
private struct TaskComposerBox: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    var threads: [TaskThread]
    @Bindable var composer: TaskComposer
    var modes: [ComposerMode]
    var added: (TaskComment) -> Void
    @FocusState private var focused: Bool
    #if os(macOS)
    @State private var pasteMonitor: Any?
    #endif

    var body: some View {
        let mode = TaskComposer.mode(composer.mode, in: modes)
        VStack(alignment: .leading, spacing: 6) {
            Composer(text: $composer.text, placeholder: mode == TaskComposer.agent ? "Message the agent…" : "Write a comment…",
                     submitLabel: mode == TaskComposer.agent ? "Send to the agent" : "Comment", modes: modes,
                     mode: Binding(get: { mode }, set: { composer.mode = $0 }), busy: composer.sending) { send(mode) }
                .focused($focused)
                .dropsFiles { urls in add(urls.compactMap { try? Data(contentsOf: $0) }) }
            #if os(iOS)
            if focused, UIPasteboard.general.hasImages {
                Button("Paste picture") { if let data = UIPasteboard.general.image?.pngData() { add([data]) } }.buttonStyle(.quiet)
            }
            #endif
        }
        .onChange(of: composer.focusRequests) { focused = true }
        #if os(macOS)
        // A text field takes only text: ⌘V with a picture on the pasteboard is the composer's.
        .onChange(of: focused) { _, focused in
            if let pasteMonitor { NSEvent.removeMonitor(pasteMonitor) }
            pasteMonitor = focused ? NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
                guard event.modifierFlags.intersection(.deviceIndependentFlagsMask) == .command, event.charactersIgnoringModifiers == "v",
                      PasteTextView.hasImage(.general), let data = PasteTextView.pastedImage(from: .general) else { return event }
                add([data])
                return nil
            } : nil
        }
        .onDisappear { if let pasteMonitor { NSEvent.removeMonitor(pasteMonitor) }; pasteMonitor = nil }
        #endif
    }

    private func add(_ pictures: [Data]) {
        let shrunk = pictures.compactMap(ImageUpload.shrink)
        guard !shrunk.isEmpty else { return }
        composer.sending = true
        Task {
            defer { composer.sending = false }
            for data in shrunk {
                do {
                    let url = try await session.uploadImage(data)
                    composer.text += (composer.text.isEmpty || composer.text.hasSuffix("\n") ? "" : "\n") + ImageUpload.markdown(url)
                } catch {
                    session.show(.failure, "Could not add the picture: \(error.localizedDescription)")
                }
            }
        }
    }

    private func send(_ mode: String) {
        let body = composer.text
        guard !composer.sending, !body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        composer.sending = true
        composer.text = ""
        Task {
            defer { composer.sending = false }
            if mode == TaskComposer.agent {
                guard let thread = TaskComposer.messageable(threads), let threadId = thread.threadId,
                      await session.sendThreadMessage(taskId: task.id, threadId: threadId, text: body) != .failed else { composer.text = body; return }
            } else {
                do {
                    let made: TaskComment = try await session.client().send("POST", "/tasks/\(task.id)/comments", body: NewTaskComment(body: body))
                    added(made)
                    session.show(.success, made.message ?? "Added the comment")
                } catch {
                    composer.text = body
                    session.show(.failure, "Could not add the comment: \(error.localizedDescription)")
                }
            }
        }
    }
}
