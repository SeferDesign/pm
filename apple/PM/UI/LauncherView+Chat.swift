import SwiftUI
import SDCChat

/// The launcher's side of a chat with AI: opening one, leaving it and the line that leads back.
extension LauncherModel {
    func leftForLink() { left = chatID.map { ($0, .now) } }

    /// Opens a chat: the one given, else a new one, saying `message` straight away when there is one.
    func startChat(_ id: String? = nil, saying message: String? = nil) {
        #if os(macOS)
        chatID = id
        if let message {
            let session = Shared.session
            chatID = chats.send(message, context: ChatContext.text(today: Day.today(), tasks: session.todayTasks, events: session.chatEvents, blocks: session.chatPlanBlocks))
        }
        chatting = true
        #endif
    }

    /// A new chat with the task attached.
    func chatAbout(_ task: PMTask) {
        #if os(macOS)
        snooze = .none
        query = ""
        startChat()
        let reference = ChatReference(kind: .task, number: task.id, title: task.title)
        Task {
            if let attachment = try? await reference.attachment(from: Shared.session) { chats.attach(ChatAttachmentDraft(attachment: attachment), to: nil) }
        }
        #endif
    }

    /// Back to the list, with the field ready.
    func endChat() {
        chatting = false
        reset()
        requestFocus()
    }

    #if os(macOS)
    /// A reply still being written, or a chat from the last hour, to get back to.
    var chatLine: LauncherItem? {
        guard let chat = chats.chats.first else { return nil }
        let writing = chats.replying.contains(chat.id)
        guard writing || Date().timeIntervalSince(chat.updated) < 3600 else { return nil }
        return LauncherItem(id: "chat-\(chat.id)", section: "Chat", title: chat.title, subtitle: writing ? "AI is replying…" : nil, icon: "message-square",
                            tint: writing ? Theme.inProgress : Theme.secondary, kind: .command(.chat(chat.id, saying: nil)))
    }
    #endif
}
