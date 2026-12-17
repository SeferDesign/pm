import SwiftUI

/// A task's comments, read live from its source (GitHub, ClickUp or Linear) and shown as Markdown, with a box to add one. The box is the
/// same Markdown text the description uses, so a picture can be pasted into it. They load when the task opens, not with the page, because
/// the source answers in its own time and may be out of reach.
struct TaskCommentsSection: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    @State private var comments: [TaskComment]?
    @State private var problem: String?
    @State private var text = ""
    @State private var selection = ""
    @State private var previewing = false
    @State private var sending = false
    /// Folded away until it has a comment, or until you open it (then it stays as you left it for this task).
    @State private var opened: Bool?

    private var expanded: Bool { opened ?? ((comments?.count ?? 0) > 0) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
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
        .task(id: task.id) {
            comments = nil
            text = ""
            opened = nil
            await load()
        }
    }

    @ViewBuilder private var thread: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let problem {
                HStack(spacing: 8) {
                    Text("Could not load the comments: \(problem)").font(Theme.small).foregroundStyle(Theme.secondary)
                    Button("Try again") { Task { await load() } }.buttonStyle(.quiet)
                }
            } else if let comments {
                if comments.isEmpty {
                    Text("No comments yet.").font(Theme.small).foregroundStyle(Theme.secondary)
                } else {
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(comments) { comment in TaskCommentRow(comment: comment) }
                    }
                }
            } else {
                ProgressView().controlSize(.small)
            }
            Group {
                if previewing {
                    MarkdownPreview(source: text).padding(12)
                } else {
                    MarkdownTextEditor(text: $text, selection: $selection)
                }
            }
            .frame(minHeight: 100)
            .clipShape(RoundedRectangle(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.divider))
            .accessibilityLabel("New comment")
            HStack {
                PreviewEye(on: $previewing, what: "the comment")
                Spacer()
                Button { send() } label: { Label(sending ? "Sending…" : "Comment", icon: "message-square") }
                    .buttonStyle(.prominent)
                    .help("Start a comment with /ai to ask the AI about this task")
                    .disabled(sending || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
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

    private func send() {
        sending = true
        let body = text
        Task {
            defer { sending = false }
            do {
                let made: TaskComment = try await session.client().send("POST", "/tasks/\(task.id)/comments", body: NewTaskComment(body: body))
                comments = (comments ?? []) + [made]
                text = ""
                session.show(.success, made.message ?? "Added the comment")
            } catch {
                session.show(.failure, "Could not add the comment: \(error.localizedDescription)")
            }
        }
    }
}

/// One comment: who wrote it and when, then its Markdown. One the AI wrote is set apart so it is not taken for you: an accent border, a
/// robot in place of your picture, "AI" with an Agent badge in place of your name, and a note that it was sent from your account.
private struct TaskCommentRow: View {
    var comment: TaskComment

    var body: some View {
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
            }
            .font(Theme.small)
            if comment.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Text("No text.").font(Theme.small).foregroundStyle(Theme.secondary)
            } else {
                MarkdownView(source: comment.body)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(comment.isAi ? Theme.accent.opacity(0.06) : .clear, in: RoundedRectangle(cornerRadius: 6))
        .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(comment.isAi ? Theme.accent.opacity(0.5) : Theme.divider))
        .accessibilityElement(children: .contain)
    }

    /// Their picture where the source gave one, else their first letter.
    @ViewBuilder private var avatar: some View {
        let initial = Text(String(comment.authorName.prefix(1)).uppercased()).font(.caption2.weight(.medium)).foregroundStyle(Theme.secondary)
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
