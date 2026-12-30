import SwiftUI
import SeferUI
import SeferBrand

/// A task's comments, read live from its source (pm itself, GitHub, ClickUp or Linear) and shown as Markdown, with a box to add one. The box is the
/// same Markdown text the description uses, so a picture can be pasted into it. They load when the task opens, not with the page, because
/// the source answers in its own time and may be out of reach.
struct TaskCommentsSection: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var task: PMTask
    @State private var comments: [TaskComment]?
    /// A comment a subtask is being made from (the New task form under this task, started with its text).
    @State private var subtaskFrom: TaskComment?
    @State private var problem: String?
    /// What is being written, read only by the box: held here as plain state, every key typed would draw every comment again.
    @State private var draft = NewCommentDraft()
    /// Folded away until it has a comment, or until you open it (then it stays as you left it for this task).
    @State private var opened: Bool?
    /// Opened from "Add comment", so the cursor goes in the box.
    @State private var writing = false

    private var expanded: Bool { opened ?? ((comments?.count ?? 0) > 0) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if comments?.isEmpty == true && !expanded && problem == nil {
                Button { opened = true; writing = true } label: { Text("Add comment").font(Theme.body).foregroundStyle(Theme.tertiary).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle()) }
                    .buttonStyle(.plain)
            } else {
            Button { opened = !expanded } label: {
                HStack(spacing: 6) {
                    Lucide("chevron-down", size: 12).foregroundStyle(Theme.tertiary).rotationEffect(.degrees(expanded ? 0 : -90))
                    Text("Comments").font(Theme.heading).foregroundStyle(Theme.primary)
                    if let count = comments?.count, count > 0 { Text("\(count)").font(Theme.small).foregroundStyle(Theme.secondary) }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Comments")
            .accessibilityValue(expanded ? "Expanded" : "Collapsed")
            .accessibilityHint("Shows or hides the comments and the box to add one")
            if expanded { thread }
            }
        }
        .task(id: task.id) {
            comments = nil
            draft = NewCommentDraft()
            opened = nil
            writing = false
            await load()
        }
        .sheet(item: $subtaskFrom) { comment in
            let draft = CommentDraft.make(from: comment.body)
            NewTaskView(prefill: draft.details, prefillTitle: draft.title, parent: task).environment(session)
        }
    }

    /// The New task form (a window of its own on the Mac, a sheet on iPhone and iPad) on this task's client and project, started with the comment's text.
    private func newTask(from comment: TaskComment) {
        let draft = CommentDraft.make(from: comment.body)
        router.startNewTask(text: draft.details, title: draft.title, client: task.clientSlug, projectId: task.projectId)
    }

    @ViewBuilder private var thread: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let problem {
                HStack(spacing: 8) {
                    Text("Could not load the comments: \(problem)").font(Theme.small).foregroundStyle(Theme.secondary)
                    Button("Try again") { Task { await load() } }.buttonStyle(.quiet)
                }
            } else if let comments {
                if !comments.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(comments) { comment in
                            TaskCommentRow(task: task, comment: comment, onTask: { newTask(from: comment) }, onSubtask: { subtaskFrom = comment },
                                           onChanged: { changed in self.comments = self.comments?.map { $0.id == changed.id ? changed : $0 } },
                                           onDeleted: { self.comments = self.comments?.filter { $0.id != comment.id } })
                        }
                    }
                }
            } else {
                ProgressView().controlSize(.small)
            }
            NewCommentBox(task: task, draft: draft, focus: writing) { made in comments = (comments ?? []) + [made] }
        }
    }

    private func load() async {
        problem = nil
        do {
            comments = try await session.get("/tasks/\(task.id)/comments") as [TaskComment]
        } catch {
            problem = error.localizedDescription
        }
    }
}

/// The new comment as it is being written. The section keeps it (so folding the section keeps it) but only the box reads it.
@MainActor @Observable
private final class NewCommentDraft {
    var text = ""
    var selection = ""
    var previewing = false
    var sending = false

    var isEmpty: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
}

/// The box a new comment is written in, with its preview and Comment button. ⌘↩ in it sends, as the button does.
private struct NewCommentBox: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    @Bindable var draft: NewCommentDraft
    var focus = false
    var onAdded: (TaskComment) -> Void
    @State private var handle = MarkdownEditorHandle()
    /// Only for a comment pm keeps: a source would get a link others cannot open. `@ai` here asks AI, so it lists nothing.
    @State private var completions = Autocomplete.pmLinks(ignoring: ["ai"])

    var body: some View {
        Group {
            if draft.previewing {
                MarkdownPreview(source: draft.text).padding(12)
            } else {
                MarkdownTextEditor(text: $draft.text, selection: $draft.selection, handle: handle, autocomplete: task.source == "pm" ? completions : nil, onSubmit: send)
                    .onAppear { if focus { Task { handle.focus() } } }
            }
        }
        .frame(minHeight: 100)
        .clipShape(RoundedRectangle(cornerRadius: Theme.radiusSmall))
        .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(Theme.divider))
        .accessibilityLabel("New comment")
        HStack {
            PreviewEye(on: $draft.previewing, what: "the comment")
            Spacer()
            Button { send() } label: { Label(draft.sending ? "Sending…" : "Comment", icon: "message-square") }
                .buttonStyle(.prominent)
                .help("Start a comment with \(task.source == "pm" ? "@ai" : "/ai") to ask AI about this task")
                .disabled(draft.sending || draft.isEmpty)
        }
    }

    private func send() {
        guard !draft.sending, !draft.isEmpty else { return }
        draft.sending = true
        let body = draft.text
        Task {
            defer { draft.sending = false }
            do {
                let made: TaskComment = try await session.client().send("POST", "/tasks/\(task.id)/comments", body: NewTaskComment(body: body))
                onAdded(made)
                draft.text = ""
                session.show(.success, made.message ?? "Added the comment")
            } catch {
                session.show(.failure, "Could not add the comment: \(error.localizedDescription)")
            }
        }
    }
}

/// One comment: who wrote it and when, then its Markdown. One the AI wrote is set apart so it is not taken for you: an accent border, a
/// robot in place of your picture, "AI" with an Agent badge in place of your name, and a note that it was sent from your account.
struct TaskCommentRow: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    var comment: TaskComment
    var onTask: () -> Void
    var onSubtask: () -> Void
    var onChanged: (TaskComment) -> Void
    var onDeleted: () -> Void
    /// A line of the task page's Activity list rather than a box of its own.
    var line = false
    @State private var editing = false
    @State private var draft = ""
    @State private var selection = ""
    @State private var saving = false
    @State private var deleting = false
    @State private var completions = Autocomplete.pmLinks(ignoring: ["ai"])

    private var hasText: Bool { !comment.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        Group { if line { activityLine } else { card } }
            .accessibilityElement(children: .contain)
            .confirmationDialog("Delete this comment?", isPresented: $deleting, titleVisibility: .visible) {
                Button("Delete comment", role: .destructive) { remove() }
            } message: { Text("It is removed from \(task.externalId ?? "the task") and cannot be brought back.") }
    }

    /// "Jamie: …" on one line where the comment is one plain line; else who wrote it, with the Markdown under.
    private var activityLine: some View {
        let who = comment.isAi ? "AI" : comment.authorName
        let text = comment.shownBody.trimmingCharacters(in: .whitespacesAndNewlines)
        let plain = !editing && !text.isEmpty && !text.contains("\n") && text == TaskExcerpt.firstPlainLine(text)
        return HStack(alignment: .top, spacing: 4) {
            ActivityRow(icon: comment.isAi ? "bot" : "message-square", plain ? "\(who): \(text)" : who,
                        time: comment.createdDate.map { TaskActivityTime.text($0) } ?? "") {
                if !plain { content }
                if comment.edited == true { Text("Edited").foregroundStyle(Theme.tertiary) }
            }
            .fixedSize(horizontal: false, vertical: true)
            .help(comment.isAi ? comment.author.map { "Posted from \($0)'s account" } ?? "" : "")
            if hasText { actions }
        }
        .padding(comment.isAi ? 10 : 0)
        .background(comment.isAi ? Theme.accent.opacity(0.06) : .clear, in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
        .overlay { if comment.isAi { RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(Theme.accent.opacity(0.5)) } }
        .padding(.horizontal, comment.isAi ? -10 : 0)
    }

    @ViewBuilder private var content: some View {
        if editing {
            MarkdownTextEditor(text: $draft, selection: $selection, autocomplete: completions, onSubmit: save)
                .frame(minHeight: 80)
                .clipShape(RoundedRectangle(cornerRadius: Theme.radiusSmall))
                .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(Theme.divider))
                .accessibilityLabel("Edit the comment")
            HStack {
                Spacer()
                Button("Cancel") { editing = false }.buttonStyle(.quiet)
                Button(saving ? "Saving…" : "Save") { save() }
                    .buttonStyle(.prominent)
                    .disabled(saving || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        } else if !hasText {
            Text("No text.").font(Theme.small).foregroundStyle(Theme.secondary)
        } else {
            MarkdownView(source: comment.shownBody)
        }
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                if comment.isAi {
                    Lucide("bot", size: 12).foregroundStyle(Theme.accent)
                        .frame(width: 20, height: 20)
                        .background(Theme.accent.opacity(0.12), in: Circle())
                        .accessibilityHidden(true)
                    Text("AI").font(Theme.small.weight(.medium))
                    Chip("Agent", icon: "bot", tint: Theme.accent)
                    if let author = comment.author { Text("via \(author)").foregroundStyle(Theme.tertiary).help("Posted from \(author)'s account") }
                } else {
                    avatar
                    Text(comment.authorName).font(Theme.small.weight(.medium))
                }
                if let date = comment.createdDate {
                    if let link = comment.link {
                        Link(destination: link) { Text(date, format: .relative(presentation: .named)) }.foregroundStyle(Theme.tertiary)
                    } else {
                        Text(date, format: .relative(presentation: .named)).foregroundStyle(Theme.tertiary)
                    }
                }
                if comment.edited == true { Text("(edited)").foregroundStyle(Theme.tertiary) }
                Spacer(minLength: 0)
                if hasText { actions }
            }
            .font(Theme.small)
            content
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(comment.isAi ? Theme.accent.opacity(0.06) : .clear, in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
        .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(comment.isAi ? Theme.accent.opacity(0.5) : Theme.divider))
    }

    /// A comment made in pm is the only kind pm can change or delete: the others belong to their source.
    private var changeable: Bool { task.source == "pm" && !comment.isAi }

    private func save() {
        guard !saving, !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        saving = true
        let text = draft
        Task {
            defer { saving = false }
            do {
                let changed: TaskComment = try await session.client().send("PATCH", "/tasks/\(task.id)/comments/\(comment.id)", body: ChangedTaskComment(body: text))
                editing = false
                onChanged(changed)
            } catch {
                session.show(.failure, "Could not change the comment: \(error.localizedDescription)")
            }
        }
    }

    private func remove() {
        Task {
            do {
                let _: APIClient.Empty = try await session.client().send("DELETE", "/tasks/\(task.id)/comments/\(comment.id)")
                onDeleted()
            } catch {
                session.show(.failure, "Could not delete the comment: \(error.localizedDescription)")
            }
        }
    }

    /// What can be made of a comment (SDC-219), most useful on the AI's answer to a research: an agent started on it (a new thread of this
    /// task, so it shows in the task's Agents section) and a task or subtask made from it, started with its text.
    private var actions: some View {
        Menu {
            if !task.isDone {
                Section {
                    Button("Start an agent from this comment", icon: "rocket") {
                        Task { await session.launch(task: task, newThread: true, comment: LaunchComment(body: comment.body, author: comment.author)) }
                    }
                    .disabled((task.projectRepos ?? []).isEmpty)
                }
            }
            if changeable {
                Section {
                    Button("Edit comment…", icon: "pencil") { draft = comment.body; editing = true }
                    Button("Delete comment…", icon: "trash-2", role: .destructive) { deleting = true }
                }
            }
            Section {
                Button("New task from this comment…", icon: "plus", action: onTask)
                if task.canHaveSubtasks { Button("New subtask from this comment…", icon: "list-plus", action: onSubtask) }
            }
        } label: { Lucide("ellipsis", size: 14).frame(width: 26, height: 22).contentShape(Rectangle()) }
            .menuIcons()
            // Not `.borderlessButton`: on the Mac it draws the label as a picture, black in dark mode.
            .menuStyle(.button)
            .buttonStyle(.hoverIcon)
            .foregroundStyle(Theme.secondary)
            .menuIndicator(.hidden)
            .fixedSize()
            .help("Start an agent or make a task from this comment")
            .accessibilityLabel("Actions for this comment")
    }

    /// Their picture where the source gave one, else their first letter.
    @ViewBuilder private var avatar: some View {
        let initial = Text(String(comment.authorName.prefix(1)).uppercased()).font(BrandFont.sized(10, .caption2, weight: .medium)).foregroundStyle(Theme.secondary)
        Group {
            if let address = comment.avatarUrl, let url = URL(string: address) {
                AsyncImage(url: url) { phase in
                    if let image = phase.image { image.resizable().scaledToFill() } else { initial }
                }
            } else {
                initial
            }
        }
        .frame(width: 20, height: 20)
        .background(Theme.hover, in: Circle())
        .clipShape(Circle())
        .accessibilityHidden(true)
    }
}
