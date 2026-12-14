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
    @State private var sending = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Text("Comments").font(Theme.heading)
                if let count = comments?.count, count > 0 { Text("\(count)").font(Theme.small).foregroundStyle(Theme.secondary) }
            }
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
            MarkdownTextEditor(text: $text, selection: $selection)
                .frame(minHeight: 100)
                .clipShape(RoundedRectangle(cornerRadius: 6))
                .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.divider))
                .accessibilityLabel("New comment")
            HStack {
                Spacer()
                Button { send() } label: { Label(sending ? "Sending…" : "Comment", icon: "message-square") }
                    .buttonStyle(.prominent)
                    .disabled(sending || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .task(id: task.id) {
            comments = nil
            text = ""
            await load()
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

/// One comment: who wrote it and when, then its Markdown.
private struct TaskCommentRow: View {
    var comment: TaskComment

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                avatar
                Text(comment.authorName).font(Theme.small.weight(.medium))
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
        .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.divider))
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
