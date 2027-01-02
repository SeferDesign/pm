#if os(macOS)
import SwiftUI
import SeferUI
import SeferBrand
import SDCChat

/// A conversation with AI: what was said, a line for each thing it is doing, and where you write. Drawn in the launcher and on the Chats page,
/// after shadcn/ui's chat components: a sent message goes to the top with the reply growing under it, the view follows the reply until you
/// scroll, and a button takes you back to the end.
struct ChatView: View {
    @Environment(AppSession.self) private var session
    var store: ChatStore
    /// The chat shown; nil is a new one, set once its first message is sent.
    @Binding var chatID: String?
    /// The launcher's chevron (and Esc) back to the list. The Chats page has none.
    var back: (() -> Void)?
    /// A link in the chat was clicked; `inApp` when it opens a page of pm.
    var linked: (_ inApp: Bool) -> Void = { _ in }
    /// Counts the launcher's showings, so the box takes the cursor again.
    var focusRequests = 0

    /// Read so a new chat's model follows Settings as it changes.
    @AppStorage(ChatModel.defaultKey) private var defaultModel = ChatModel.fallback.rawValue
    @FocusState private var writing: Bool
    /// The chat asked about before it is deleted.
    @State private var deleting: String?
    /// Why the last thing could not be attached.
    @State private var problem: String?
    /// Attachments still being read from pm.
    @State private var loading: [ChatReference] = []
    @State private var autocomplete = Autocomplete()
    @State private var window: NSWindow?
    @State private var monitor: Any?

    static let suggestions = ["What should I do first today?", "What is overdue, and what can wait?", "Draft a short status update for a client"]

    private var chat: Chat? { store.chat(chatID) }
    private var replying: Bool { chatID.map(store.replying.contains) ?? false }

    var body: some View {
        VStack(spacing: 0) {
            if back != nil {
                header
                Hairline()
            }
            if let chat { transcript(chat) } else { start }
            if deleting != nil { confirmDelete } else { composer }
        }
        .onAppear { writing = true; watchPaste() }
        .onDisappear { if let monitor { NSEvent.removeMonitor(monitor) }; monitor = nil }
        .onChange(of: chatID) { writing = true; problem = nil; deleting = nil }
        .onChange(of: focusRequests) { writing = false; DispatchQueue.main.async { writing = true } }
        .background(WindowReader { window = $0 })
        .dropsFiles(attach)
        // The message field's Esc arrives here too (the field itself is not asked), so an open list is closed first.
        .onKeyPress(.escape) {
            if autocomplete.isOpen { autocomplete.dismiss() }
            else if deleting != nil { deleting = nil } else if replying, let chatID { store.stop(chatID) } else if let back { back() } else { return .ignored }
            return .handled
        }
        .environment(\.onOpenLink) { url in
            // Only pages: an answer cannot make a click open a file or run another app's link.
            guard ["http", "https", "mailto", AppLink.scheme].contains(url.scheme?.lowercased() ?? "") else { return false }
            linked(url.scheme == AppLink.scheme || WebLink.isOnWeb(url, webURLs: session.knownWebURLs))
            return true
        }
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 8) {
            Button { back?() } label: { Lucide("chevron-left", size: 18).frame(width: 22, height: 22) }
                .buttonStyle(.quiet).accessibilityLabel("Back").help("Back (Esc)")
            Text(chat?.title ?? "New chat").font(Theme.rowTitle).lineLimit(1)
            Spacer(minLength: 8)
            if !store.chats.isEmpty {
                Menu {
                    Section { ForEach(store.chats.prefix(10)) { other in Button(other.title, icon: "message-square") { chatID = other.id } } }
                    Section { Button("All chats", icon: "messages-square") { Shared.router.show(.chats); MainWindow.show() } }
                } label: { Lucide("history", size: 16).frame(width: 22, height: 22) }
                    .menuStyle(.button).buttonStyle(.quiet).menuIndicator(.hidden).fixedSize().menuIcons()
                    .accessibilityLabel("Recent chats").help("Recent chats")
            }
            if let chat {
                Button { deleting = chat.id } label: { Lucide("trash-2", size: 16).frame(width: 22, height: 22) }
                    .buttonStyle(.quiet).accessibilityLabel("Delete chat").help("Delete chat")
            }
            Button { chatID = nil } label: { Lucide("plus", size: 16).frame(width: 22, height: 22) }
                .buttonStyle(.quiet).accessibilityLabel("New chat").help("New chat (⌘N)")
                .keyboardShortcut("n", modifiers: .command)
        }
        .padding(.horizontal, 14).frame(height: 48)
    }

    // MARK: A new chat

    private var start: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                PaletteSectionTitle("Ask")
                ForEach(Self.suggestions, id: \.self) { suggestion in
                    ChatStartRow(title: suggestion, icon: "message-circle") { send(suggestion) }
                }
                if back != nil, !store.chats.isEmpty {
                    PaletteSectionTitle("Recent")
                    ForEach(store.chats.prefix(5)) { chat in
                        ChatStartRow(title: chat.title, icon: "message-square", trailing: ChatDay.label(chat.updated)) { chatID = chat.id }
                            .contextMenu { Button("Delete", icon: "trash-2", role: .destructive) { deleting = chat.id }.menuIcons() }
                    }
                }
            }
            .padding(.bottom, 8)
        }
        .frame(maxHeight: .infinity)
    }

    // MARK: The conversation

    private func transcript(_ chat: Chat) -> some View {
        ChatTranscript(chat.messages, date: \.date, mine: { $0.role == .user }, inset: PaletteMetrics.inset) { message, latest in
            ChatMessageView(message: message, latest: latest, store: store) { store.retry(chat.id, context: context) }
        }
        .id(chat.id)
    }

    // MARK: Deleting

    private var confirmDelete: some View {
        HStack(spacing: 8) {
            Text("Delete this chat?").font(Theme.body).lineLimit(1)
            Spacer(minLength: 8)
            Button("Cancel") { deleting = nil }.buttonStyle(.quiet)
            Button("Delete", role: .destructive) {
                guard let id = deleting else { return }
                store.delete(id)
                if chatID == id { chatID = nil }
                deleting = nil
            }
            .buttonStyle(.tinted(Theme.danger)).keyboardShortcut(.defaultAction)
        }
        .padding(.horizontal, PaletteMetrics.inset).frame(height: 62)
        .overlay(alignment: .top) { Hairline() }
    }

    // MARK: Writing

    private var draft: Binding<String> {
        Binding { store.drafts[chatID ?? ""] ?? "" } set: { store.drafts[chatID ?? ""] = $0 }
    }

    private var attached: [ChatAttachment] { store.pending[chatID ?? ""] ?? [] }

    /// The text view behind the box while you write in it, where it says what is in it.
    private var editor: NSTextView? {
        guard let editor = window?.firstResponder as? NSTextView, editor.string == draft.wrappedValue else { return nil }
        return editor
    }

    private func complete() {
        let text = draft.wrappedValue
        autocomplete.update(text: text, caret: editor?.selectedRange().location ?? text.utf16.count)
    }

    /// The `@`, `#` and `/` lists.
    private var sources: [any AutocompleteSource] {
        let references = PMReferenceSource(triggers: [AutocompleteTrigger(character: "@"), AutocompleteTrigger(character: "#")], session: session) { source, reference, token in
            var item = PMReferenceSource.item(reference)
            // `@` attaches what it names; `#` writes its address. Notes are only attached.
            if token.trigger.character == "#" {
                guard reference.kind != .note else { return nil }
                item.insert = reference.address(web: source.web) + " "
            } else {
                item.run = { attachReference(reference) }
            }
            return item
        }
        return [references, ChatCommandSource { store.commands() }]
    }

    private var sendable: Bool {
        loading.isEmpty && (!draft.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attached.isEmpty)
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 6) {
            if autocomplete.isOpen { AutocompleteList(autocomplete: autocomplete, choose: accept) }
            if let problem { ChatMarker(icon: "triangle-alert", text: problem, tint: Theme.danger).padding(.horizontal, 6) }
            ChatComposer(text: draft, placeholder: chat == nil ? "Ask anything" : "Reply", focus: $writing, replying: replying, sendable: sendable,
                         send: { send(draft.wrappedValue) }, stop: { if let chatID { store.stop(chatID) } }, key: key) {
                if !attached.isEmpty || !loading.isEmpty {
                    FlowLayout(spacing: 6) {
                        ForEach(attached) { attachment in AttachmentCard(attachment: attachment, store: store) { store.detach(attachment, from: chatID) } }
                        ForEach(loading) { reference in ChatMarker(icon: "loader-circle", text: reference.title, running: true) }
                    }
                }
            } leading: {
                addMenu
            } trailing: {
                modelMenu
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
        .onAppear { autocomplete.sources = sources }
        .onChange(of: draft.wrappedValue) { complete() }
        // The cursor moved away from what was being completed.
        .onReceive(NotificationCenter.default.publisher(for: NSTextView.didChangeSelectionNotification)) { note in
            if autocomplete.token != nil, let editor, note.object as? NSTextView === editor { complete() }
        }
        .onChange(of: chatID) { autocomplete.reset(); autocomplete.sources = sources }
    }

    private var addMenu: some View {
        Menu {
            Button("File or image…", icon: "paperclip") { chooseFiles() }
            Button("Something in pm", icon: "at-sign") {
                let text = draft.wrappedValue
                draft.wrappedValue = text + (text.isEmpty || text.last?.isWhitespace == true ? "@" : " @")
                writing = true
            }
        } label: { ChatAttachLabel() }
            .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize().menuIcons()
            .accessibilityLabel("Attach").help("Attach a file, or type @ for something in pm")
    }

    private var modelMenu: some View {
        ChatModelMenu(ChatModel.allCases.map { ChatModelChoice($0.rawValue, $0.title, icon: $0.icon) }, chosen: Binding {
            store.model(for: chatID).rawValue
        } set: {
            if let model = ChatModel(rawValue: $0) { store.choose(model, for: chatID) }
            writing = true
        })
    }

    /// Takes a line of the list.
    private func accept(_ index: Int? = nil) {
        guard let (range, item) = autocomplete.choose(index) else { return }
        if let editor {
            editor.insertText(item.insert, replacementRange: range)
        } else {
            draft.wrappedValue = (draft.wrappedValue as NSString).replacingCharacters(in: range, with: item.insert)
        }
        item.run?()
        writing = true
    }

    private func key(_ press: KeyPress) -> KeyPress.Result {
        if let item = autocomplete.current {
            switch press.key {
            case .upArrow: autocomplete.move(-1); return .handled
            case .downArrow: autocomplete.move(1); return .handled
            // ↩ on a command typed in full sends it.
            case .return where item.leavesReturn: break
            default: accept(); return .handled
            }
        }
        guard press.key == .return, !press.modifiers.contains(.option) else { return .ignored }
        if press.modifiers.contains(.shift) {
            (window?.firstResponder as? NSTextView)?.insertNewlineIgnoringFieldEditor(nil)
        } else {
            send(draft.wrappedValue)
        }
        return .handled
    }

    private func attachReference(_ reference: ChatReference) {
        let id = chatID
        guard !(store.pending[id ?? ""] ?? []).contains(where: { $0.link == reference.link }), !loading.contains(reference) else { return }
        loading.append(reference)
        Task {
            do {
                let attachment = try await reference.attachment(from: session)
                store.attach(ChatAttachmentDraft(attachment: attachment), to: id)
            } catch {
                problem = "Could not read “\(reference.title)”: \(error.localizedDescription)"
            }
            loading.removeAll { $0 == reference }
        }
    }

    private func attach(_ urls: [URL]) {
        problem = nil
        for url in urls {
            do { store.attach(try ChatAttachmentDraft.file(url), to: chatID) } catch { problem = error.localizedDescription }
        }
    }

    private func chooseFiles() {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        // Over the launcher, which would otherwise close as it loses the keyboard.
        panel.level = NSWindow.Level(rawValue: NSWindow.Level.floating.rawValue + 1)
        LauncherPanel.holdsOpen = true
        NSApp.activate()
        panel.begin { response in
            if response == .OK { attach(panel.urls) }
            LauncherPanel.holdsOpen = false
            window?.makeKeyAndOrderFront(nil)
            writing = true
        }
    }

    /// ⌘V with files, a picture or a long stretch of text on the clipboard attaches it; anything else pastes as usual.
    private func watchPaste() {
        guard monitor == nil else { return }
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            guard writing, event.window === window, event.modifierFlags.intersection([.command, .shift, .option, .control]) == .command,
                  event.charactersIgnoringModifiers == "v" else { return event }
            return paste(from: .general) ? nil : event
        }
    }

    private func paste(from board: NSPasteboard) -> Bool {
        problem = nil
        switch ChatPaste.read(board) {
        case .files(let urls): attach(urls)
        case .text(let text):
            guard ChatAttachmentDraft.isLong(text) else { return false }
            store.attach(ChatAttachmentDraft.paste(text), to: chatID)
        case .picture(let data):
            do { store.attach(try ChatAttachmentDraft.picture(data, name: "Pasted image"), to: chatID) } catch { problem = error.localizedDescription }
        case nil: return false
        }
        return true
    }

    private var context: String {
        ChatContext.text(today: Day.today(), tasks: session.todayTasks, events: session.chatEvents, blocks: session.chatPlanBlocks)
    }

    private func send(_ text: String) {
        let attachments = attached
        guard !replying, loading.isEmpty, let id = store.send(text, to: chatID, context: context, attachments: attachments) else { return }
        store.drafts[chatID ?? ""] = nil
        store.pending[chatID ?? ""] = nil
        problem = nil
        chatID = id
    }
}

/// An attachment's card, which opens what it names.
struct AttachmentCard: View {
    var attachment: ChatAttachment
    var store: ChatStore
    var remove: (() -> Void)?
    @Environment(\.onOpenLink) private var onOpenLink

    var body: some View {
        ChatAttachmentChip(name: attachment.name, icon: attachment.symbol, thumbnail: thumbnail, open: open, remove: remove)
    }

    private var thumbnail: Image? {
        guard attachment.kind == .image, let url = store.url(of: attachment), let image = NSImage(contentsOf: url) else { return nil }
        return Image(nsImage: image)
    }

    private func open() {
        if let link = attachment.link.flatMap(URL.init(string:)) {
            _ = onOpenLink?(link)
            Shared.router.handle(link)
        } else if let url = store.url(of: attachment) {
            NSWorkspace.shared.open(url)
        }
    }
}

/// The window a view is in.
private struct WindowReader: NSViewRepresentable {
    var found: (NSWindow?) -> Void

    final class Reader: NSView {
        var found: (NSWindow?) -> Void = { _ in }
        override func viewDidMoveToWindow() {
            let window = window
            DispatchQueue.main.async { [found] in found(window) }
        }
    }

    func makeNSView(context: Context) -> Reader {
        let view = Reader()
        view.found = found
        return view
    }

    func updateNSView(_ view: Reader, context: Context) {}
}

struct ChatStartRow: View {
    var title: String
    var icon: String
    var trailing: String?
    var action: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            PaletteRow(title, trailing: trailing, selected: hovering) { Lucide(icon, size: 15).foregroundStyle(Theme.secondary) }
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
    }
}

/// One message: yours in a bubble at the right, AI's as text across the width with the lines of what it did.
struct ChatMessageView: View {
    var message: ChatMessage
    var latest: Bool
    var store: ChatStore
    var retry: () -> Void
    @Environment(\.onOpenLink) private var onOpenLink

    var body: some View {
        if message.role == .user {
            ChatBubble(text: message.text, openLink: { url in
                if let onOpenLink, !onOpenLink(url) { return .discarded }
                return Shared.router.openWebLink(url) ? .handled : .systemAction
            }) {
                ForEach(message.attachments ?? []) { AttachmentCard(attachment: $0, store: store) }
            }
        } else {
            ChatReply(pieces: message.parts.map(\.piece), state: state, error: message.error, latest: latest, retry: retry) { text in
                MarkdownView(source: text, flowing: true)
            }
        }
    }

    private var state: ChatReply<MarkdownView>.State {
        switch message.state {
        case .writing: .writing
        case .done: .done
        case .stopped: .stopped
        case .failed: .failed
        }
    }
}

private extension ChatPart {
    var piece: ChatPiece {
        let shown: ChatPiece.Kind = switch kind {
        case .text: .text
        case .tool: .tool
        case .thought: .thought
        }
        return ChatPiece(id: id, kind: shown, text: text, icon: icon, done: done, seconds: seconds)
    }
}
#endif
