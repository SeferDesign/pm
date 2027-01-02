#if os(macOS)
import SwiftUI
import SeferUI
import SeferBrand
import SDCChat

/// The chats on this Mac: the list, and the one chosen to read or carry on. Started from the launcher (⇥) or here.
struct ChatsScreen: View {
    var store = ChatStore.shared
    @State private var chosen: String?
    @State private var composingNew = false
    @State private var deleting: Chat?

    private var shown: String? { composingNew ? nil : store.chat(chosen)?.id ?? store.chats.first?.id }

    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: "Chats", newTask: false) {
                if let id = shown, let chat = store.chat(id) { WordButton("Delete", icon: "trash-2") { deleting = chat } }
                WordButton("New chat", icon: "plus") { composingNew = true; chosen = nil }
            }
            HeaderRule()
            HStack(spacing: 0) {
                if !store.chats.isEmpty {
                    list.frame(width: 260)
                    Rectangle().fill(Theme.divider).frame(width: 1)
                }
                ChatView(store: store, chatID: Binding { shown } set: { chosen = $0; composingNew = $0 == nil })
                    .frame(maxWidth: 760).frame(maxWidth: .infinity)
            }
        }
        .background(Theme.canvas)
        .onAppear { store.prune() }
        .confirmationDialog("Delete this chat?", isPresented: Binding { deleting != nil } set: { if !$0 { deleting = nil } }, presenting: deleting) { chat in
            Button("Delete", role: .destructive) { store.delete(chat.id); if chosen == chat.id { chosen = nil } }
        }
    }

    private var list: some View {
        ScrollView {
            LazyVStack(spacing: 2) {
                ForEach(store.chats) { chat in
                    Button { chosen = chat.id; composingNew = false } label: {
                        PaletteRow(chat.title, trailing: ChatDay.label(chat.updated), selected: chat.id == shown) {
                            if store.replying.contains(chat.id) { ChatSpinner() } else { Lucide("message-square", size: 15).foregroundStyle(Theme.secondary) }
                        }
                    }
                    .buttonStyle(.plain)
                    .contextMenu {
                        Button("Delete", icon: "trash-2", role: .destructive) { deleting = chat }.menuIcons()
                    }
                }
            }
            .padding(.vertical, 8)
        }
    }
}
#endif
