import SwiftUI

/// What an agent said in answer to a message that waited for its reply. It is the agent's last message, shown as Markdown.
struct ThreadReplyView: View {
    @Environment(AppSession.self) private var session
    var reply: ThreadReply

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(reply.status == "waiting" ? "The agent is waiting for your answer" : "The agent replied").font(Theme.heading)
            if let label = reply.label, !label.isEmpty {
                Text(label).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(2)
            }
            ScrollView {
                MarkdownView(source: reply.text, taskChips: false)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(10)
            }
            .frame(minHeight: 160, maxHeight: 420)
            .background(Theme.raised, in: RoundedRectangle(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.divider))
            HStack {
                if let link = reply.link {
                    Button { AgentLinks.open(link) } label: { Label("Open thread", icon: "external-link") }
                }
                Spacer()
                Button("Close") { session.threadReply = nil }
                    .buttonStyle(.prominent)
                    .keyboardShortcut(.cancelAction)
            }
        }
        .padding(18)
        .frame(minWidth: 320, idealWidth: 520)
        .presentationDetents([.medium, .large])
    }
}

extension View {
    /// Shows what an agent replied when a message waited for it.
    func threadReplyViewer() -> some View { modifier(ThreadReplyModifier()) }
}

private struct ThreadReplyModifier: ViewModifier {
    @Environment(AppSession.self) private var session

    func body(content: Content) -> some View {
        content.sheet(item: Binding(get: { session.threadReply }, set: { session.threadReply = $0 })) { reply in
            ThreadReplyView(reply: reply).environment(session)
        }
    }
}
