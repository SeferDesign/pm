import SwiftUI
import SeferUI
import SeferBrand

/// The AI's latest answer on Decide's card (SDC-312): what it was asked about (the task's description, and your question when it answers a
/// reply), then everything it said. The same as the web app's `AgentResponse.js`.
struct AgentResponseView: View {
    var response: AgentResponse
    var task: PMTask
    /// The task's description.
    var context: String
    var opened: () -> Void = {}
    @State private var showsTask = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !context.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Button { showsTask.toggle() } label: {
                        HStack(spacing: 6) { Lucide(showsTask ? "chevron-down" : "chevron-right", size: 12); Text("The task") }
                            .font(Theme.small).foregroundStyle(Theme.secondary).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).accessibilityValue(showsTask ? "Shown" : "Hidden")
                    if showsTask { MarkdownView(source: context, taskChips: false) }
                }
            }
            if let asked = response.asked {
                VStack(alignment: .leading, spacing: 4) {
                    Text("You asked").font(Theme.small).foregroundStyle(Theme.secondary)
                    Text(asked).font(Theme.body).foregroundStyle(Theme.primary).textSelection(.enabled)
                }
            }
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 6) {
                    Lucide("bot", size: 14).foregroundStyle(Theme.accent)
                    Text(response.headline).font(Theme.small.weight(.medium)).foregroundStyle(Theme.primary)
                    if let when = response.whenText { Text(when).font(Theme.small).foregroundStyle(Theme.secondary) }
                    Spacer(minLength: 8)
                    if let url = response.url.flatMap(URL.init(string:)) {
                        Button { Platform.open(url); opened() } label: {
                            HStack(spacing: 4) { Text("Open at \(task.sourceName)"); Lucide("external-link", size: 11) }.font(Theme.small).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain).foregroundStyle(Theme.secondary)
                    }
                }
                MarkdownView(source: response.text, taskChips: false)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(12)
            .overlay(RoundedRectangle(cornerRadius: Theme.radius, style: .continuous).strokeBorder(Theme.divider))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A reply to the AI from Decide: a comment on the task that starts with `@ai` (`/ai` at another source, where `@ai` would mention a
/// person), which queues its next answer. ⌘↩ sends it.
struct AgentReplyView: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    var sent: () -> Void
    @State private var text = ""
    @State private var sending = false
    @FocusState private var focused: Bool

    private var reply: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        HStack(alignment: .bottom, spacing: 8) {
            TextField("Reply to the AI…", text: $text, axis: .vertical)
                .lineLimit(2...6)
                .textFieldStyle(.roundedBorder)
                .focused($focused)
                .returnAddsLine()
                .accessibilityLabel("Reply to the AI")
            Button { send() } label: { Label("Send", icon: "send") }
                .buttonStyle(.quiet)
                .keyboardShortcut(.return, modifiers: .command)
                .disabled(reply.isEmpty || sending)
        }
        .onAppear { focused = true }
    }

    private func send() {
        sending = true
        Task {
            if await session.replyToAI(task, reply) { sent() } else { sending = false }
        }
    }
}

extension AppSession {
    /// Posts a reply to the AI on a task, and says what came of it.
    func replyToAI(_ task: PMTask, _ text: String) async -> Bool {
        do {
            let body = "\(task.source == "pm" ? "@ai" : "/ai") \(text)"
            let made: TaskComment = try await client().send("POST", "/tasks/\(task.id)/comments", body: NewTaskComment(body: body))
            show(.success, made.message ?? "Added the comment")
            didChangeData()
            await loadOverview()
            return true
        } catch {
            show(.failure, "Could not send your reply: \(error.localizedDescription)")
            return false
        }
    }
}
