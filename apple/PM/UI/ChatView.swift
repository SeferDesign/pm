#if os(macOS)
import SwiftUI
import SeferUI
import SeferBrand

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

    @FocusState private var writing: Bool
    @State private var following = true
    @State private var atEnd = true
    @State private var viewport: CGFloat = 0
    /// The chat asked about before it is deleted.
    @State private var deleting: String?
    /// Why the last thing could not be attached.
    @State private var problem: String?
    /// Attachments still being read from pm.
    @State private var loading: [ChatReference] = []
    /// What `@` found beyond what the app already holds.
    @State private var found = SearchResults.empty
    @State private var notes: [PMNote] = []
    @State private var clients: [Client] = []
    @State private var highlighted = 0
    /// Esc closed the list for this `@`.
    @State private var dismissed: String?
    /// Your commands and skills, read when a `/` is typed.
    @State private var commands: [ChatCommand] = []
    /// Esc closed the list for this `/`.
    @State private var dismissedSlash: String?
    @State private var window: NSWindow?
    @State private var monitor: Any?

    /// How much of what came before stays in sight above the message just sent.
    static let peek: CGFloat = 96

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
        .onChange(of: chatID) { following = true; writing = true; problem = nil; deleting = nil }
        .onChange(of: focusRequests) { writing = false; DispatchQueue.main.async { writing = true } }
        .background(WindowReader { window = $0 })
        .dropsFiles(attach)
        .onKeyPress(.escape) {
            if deleting != nil { deleting = nil } else if replying, let chatID { store.stop(chatID) } else if let back { back() } else { return .ignored }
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

    /// The last question and its answer are kept together, at least as tall as the view, so the question sits at the top as the answer grows.
    private func turns(_ chat: Chat) -> (earlier: [ChatMessage], last: [ChatMessage]) {
        let start = chat.messages.lastIndex { $0.role == .user } ?? 0
        return (Array(chat.messages[..<start]), Array(chat.messages[start...]))
    }

    private func transcript(_ chat: Chat) -> some View {
        let (earlier, last) = turns(chat)
        return ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    rows(earlier, in: chat, after: nil)
                    VStack(alignment: .leading, spacing: 18) { rows(last, in: chat, after: earlier.last) }
                        .frame(minHeight: earlier.isEmpty ? 0 : max(0, viewport - Self.peek), alignment: .top)
                    Color.clear.frame(height: 1).id("end")
                }
                .padding(.horizontal, PaletteMetrics.inset).padding(.top, 16)
            }
            .defaultScrollAnchor(.bottom, for: .initialOffset)
            .onScrollGeometryChange(for: CGFloat.self) { $0.containerSize.height } action: { _, height in viewport = height }
            .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y + $0.containerSize.height >= $0.contentSize.height - 24 } action: { _, end in atEnd = end }
            // Scrolling by hand stops the following; coming back to the end starts it again.
            .onScrollPhaseChange { old, new in
                if new == .interacting || new == .decelerating { following = false }
                if new == .idle, old != .animating { following = atEnd }
            }
            .onScrollGeometryChange(for: CGFloat.self) { $0.contentSize.height } action: { _, _ in if following { proxy.scrollTo("end", anchor: .bottom) } }
            .onChange(of: chat.messages.count) { following = true; withAnimation(.smooth) { proxy.scrollTo("end", anchor: .bottom) } }
            .overlay(alignment: .bottom) {
                if !atEnd && !following {
                    Button { following = true; withAnimation(.smooth) { proxy.scrollTo("end", anchor: .bottom) } } label: {
                        Lucide("arrow-down", size: 16).frame(width: 30, height: 30).background(Theme.raised, in: Circle()).overlay(Circle().strokeBorder(Theme.divider))
                    }
                    .buttonStyle(.plain).padding(.bottom, 8).accessibilityLabel("Scroll to the end")
                    .transition(.opacity)
                }
            }
        }
        .id(chat.id)
    }

    @ViewBuilder private func rows(_ messages: [ChatMessage], in chat: Chat, after: ChatMessage?) -> some View {
        ForEach(Array(messages.enumerated()), id: \.element.id) { index, message in
            let previous = index == 0 ? after : messages[index - 1]
            if let previous, !Calendar.current.isDate(previous.date, inSameDayAs: message.date) { ChatSeparator(text: ChatDay.label(message.date)) }
            ChatMessageView(message: message, latest: message.id == chat.messages.last?.id, store: store) { store.retry(chat.id, context: context) }
        }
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
        Binding { store.drafts[chatID ?? ""] ?? "" } set: { store.drafts[chatID ?? ""] = $0; highlighted = 0 }
    }

    private var attached: [ChatAttachment] { store.pending[chatID ?? ""] ?? [] }

    /// What is being looked for after an `@`, while its list is open.
    private var mention: String? {
        ChatReference.query(in: draft.wrappedValue).flatMap { $0 == dismissed ? nil : $0 }
    }

    private var matches: [ChatReference] {
        guard let mention else { return [] }
        let overview = session.overview
        let held = session.todayTasks + (overview?.focus ?? []) + (overview?.active ?? []) + session.attentionTasks + session.waitingTasks
        return ChatReference.matches(mention, tasks: held + found.tasks, projects: session.projects + found.projects, clients: found.clients + clients, notes: notes)
    }

    /// What is being looked for after a `/` at the start, while its list is open.
    private var slash: String? {
        ChatCommand.query(in: draft.wrappedValue).flatMap { $0 == dismissedSlash ? nil : $0 }
    }

    private var sendable: Bool {
        loading.isEmpty && (!draft.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attached.isEmpty)
    }

    private var composer: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        let matches = matches
        let offered = slash.map { ChatCommand.matches($0, in: commands) } ?? []
        return VStack(alignment: .leading, spacing: 6) {
            if !matches.isEmpty { mentionList(matches) }
            if !offered.isEmpty { commandList(offered) }
            if let problem { ChatMarker(icon: "triangle-alert", text: problem, tint: Theme.danger).padding(.horizontal, 6) }
            VStack(alignment: .leading, spacing: 6) {
                if !attached.isEmpty || !loading.isEmpty {
                    FlowLayout(spacing: 6) {
                        ForEach(attached) { attachment in ChatAttachmentChip(attachment: attachment, store: store) { store.detach(attachment, from: chatID) } }
                        ForEach(loading) { reference in ChatMarker(icon: "loader-circle", text: reference.title, running: true) }
                    }
                }
                HStack(alignment: .bottom, spacing: 8) {
                    addMenu
                    TextField(chat == nil ? "Ask anything" : "Reply", text: draft, axis: .vertical)
                        .textFieldStyle(.plain).lineLimit(1...6).font(Theme.body).focused($writing)
                        .padding(.vertical, 5)
                        // ↩ sends; ⌥↩ starts a new line as in any field, and so does ⇧↩.
                        .onKeyPress(keys: [.return, .tab, .upArrow, .downArrow, .escape], phases: .down) { press in key(press, matches, offered) }
                    Button {
                        if replying, let chatID { store.stop(chatID) } else { send(draft.wrappedValue) }
                    } label: {
                        Lucide(replying ? "square" : "arrow-up", size: replying ? 11 : 15)
                            .foregroundStyle(replying || sendable ? Theme.onAccent : Theme.tertiary)
                            .frame(width: 26, height: 26)
                            .background(replying || sendable ? Theme.accent : Theme.hover, in: Circle())
                    }
                    .buttonStyle(.plain).disabled(!replying && !sendable)
                    .accessibilityLabel(replying ? "Stop" : "Send").help(replying ? "Stop (Esc)" : "Send (↩)")
                }
            }
            .padding(7)
            .background(Theme.canvas, in: shape)
            .overlay(shape.strokeBorder(writing ? Theme.accent.opacity(0.6) : Theme.divider))
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
        .task(id: mention) { await search(mention) }
        .onChange(of: slash != nil, initial: true) { _, open in
            if open { commands = store.commands() } else if ChatCommand.query(in: draft.wrappedValue) == nil { dismissedSlash = nil }
        }
    }

    private var addMenu: some View {
        Menu {
            Button("File or image…", icon: "paperclip") { chooseFiles() }
            Button("Something in pm", icon: "at-sign") {
                let text = draft.wrappedValue
                draft.wrappedValue = text + (text.isEmpty || text.last?.isWhitespace == true ? "@" : " @")
                dismissed = nil
                writing = true
            }
        } label: { Lucide("plus", size: 16).foregroundStyle(Theme.secondary).frame(width: 26, height: 26) }
            .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize().menuIcons()
            .accessibilityLabel("Attach").help("Attach a file, or type @ for something in pm")
    }

    private func mentionList(_ matches: [ChatReference]) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(matches.enumerated()), id: \.element.id) { index, reference in
                Button { choose(reference) } label: {
                    PaletteRow(reference.title, trailing: reference.detail, selected: index == min(highlighted, matches.count - 1)) {
                        Lucide(ChatAttachment(kind: reference.kind, name: "").icon, size: 15).foregroundStyle(Theme.secondary)
                    }
                }
                .buttonStyle(.plain)
                .onHover { if $0 { highlighted = index } }
            }
        }
        .padding(.vertical, 6)
        .background(Theme.raised, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.divider))
    }

    private func commandList(_ offered: [ChatCommand]) -> some View {
        let selected = min(highlighted, offered.count - 1)
        return ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: 0) {
                    ForEach(Array(offered.enumerated()), id: \.element.id) { index, command in
                        Button { choose(command) } label: {
                            PaletteRow("/\(command.name)", subtitle: command.detail, selected: index == selected) {
                                Lucide("terminal", size: 15).foregroundStyle(Theme.secondary)
                            }
                        }
                        .buttonStyle(.plain)
                        .onHover { if $0 { highlighted = index } }
                        .help(command.detail)
                        .id(command.id)
                    }
                }
                .padding(.vertical, 6)
            }
            .onChange(of: selected) { proxy.scrollTo(offered[selected].id) }
        }
        // Six rows and a bit, so it shows there is more.
        .frame(height: min(CGFloat(offered.count) * 38 + 12, 256))
        .background(Theme.raised, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.divider))
    }

    private func choose(_ command: ChatCommand) {
        draft.wrappedValue = "/\(command.name) "
        writing = true
    }

    private func key(_ press: KeyPress, _ matches: [ChatReference], _ offered: [ChatCommand]) -> KeyPress.Result {
        if !offered.isEmpty {
            let index = min(highlighted, offered.count - 1)
            switch press.key {
            case .upArrow: highlighted = max(index - 1, 0); return .handled
            case .downArrow: highlighted = min(index + 1, offered.count - 1); return .handled
            case .escape: dismissedSlash = slash; return .handled
            // ↩ on a name typed in full sends it; otherwise it fills in the one chosen.
            case .return where offered[index].name == slash: break
            default: choose(offered[index]); return .handled
            }
        }
        if !matches.isEmpty {
            let index = min(highlighted, matches.count - 1)
            switch press.key {
            case .upArrow: highlighted = max(index - 1, 0); return .handled
            case .downArrow: highlighted = min(index + 1, matches.count - 1); return .handled
            case .escape: dismissed = mention; return .handled
            default: choose(matches[index]); return .handled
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

    /// Reads what `@` is looking for from the server, a moment after typing stops.
    private func search(_ query: String?) async {
        guard let query else { dismissed = nil; return }
        if clients.isEmpty { clients = (try? await session.get("/clients") as [Client]) ?? [] }
        guard query.count >= 2 else { found = .empty; notes = []; return }
        try? await Task.sleep(for: .milliseconds(150))
        if Task.isCancelled { return }
        async let results = try? session.get("/search", query: ["q": query]) as SearchResults
        async let written = try? session.get("/notes/pm", query: ["q": query, "limit": "3"]) as [PMNote]
        let (tasks, others) = await (results, written)
        if Task.isCancelled { return }
        found = tasks ?? .empty
        notes = others ?? []
    }

    private func choose(_ reference: ChatReference) {
        let id = chatID
        draft.wrappedValue = ChatReference.removingQuery(from: draft.wrappedValue)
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
        if let urls = board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL], !urls.isEmpty {
            attach(urls)
        } else if let text = board.string(forType: .string) {
            guard ChatAttachmentDraft.isLong(text) else { return false }
            store.attach(ChatAttachmentDraft.paste(text), to: chatID)
        } else if let data = board.data(forType: .png) ?? board.data(forType: .tiff) {
            do { store.attach(try ChatAttachmentDraft.picture(data, name: "Pasted image"), to: chatID) } catch { problem = error.localizedDescription }
        } else {
            return false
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
        following = true
        chatID = id
    }
}

/// An attachment as a small card: a picture's thumbnail, else its icon and name. It can be opened, and removed before it is sent.
struct ChatAttachmentChip: View {
    var attachment: ChatAttachment
    var store: ChatStore
    var remove: (() -> Void)?
    @Environment(\.openURL) private var openURL
    @Environment(\.onOpenLink) private var onOpenLink
    @State private var hovering = false

    var body: some View {
        HStack(spacing: 6) {
            Button(action: open) {
                HStack(spacing: 6) {
                    if attachment.kind == .image, let url = store.url(of: attachment), let image = NSImage(contentsOf: url) {
                        Image(nsImage: image).resizable().scaledToFill().frame(width: 26, height: 26).clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
                    } else {
                        Lucide(attachment.icon, size: 14).foregroundStyle(Theme.secondary).frame(width: 16, height: 26)
                    }
                    Text(attachment.name).font(Theme.small).foregroundStyle(Theme.primary).lineLimit(1).frame(maxWidth: 220).fixedSize()
                }
            }
            .buttonStyle(.plain)
            if let remove {
                Button(action: remove) { Lucide("x", size: 12).foregroundStyle(Theme.secondary).frame(width: 18, height: 18) }
                    .buttonStyle(.plain).accessibilityLabel("Remove \(attachment.name)")
            }
        }
        .padding(.leading, 8).padding(.trailing, remove == nil ? 10 : 4).padding(.vertical, 2)
        .background(hovering ? Theme.hover : Theme.canvas, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(hovering ? Theme.tertiary : Theme.divider))
        .onHover { hovering = $0 }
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

enum ChatDay {
    static func label(_ date: Date) -> String {
        if Calendar.current.isDateInToday(date) { return "Today" }
        if Calendar.current.isDateInYesterday(date) { return "Yesterday" }
        return date.formatted(.dateTime.month(.abbreviated).day())
    }
}

/// A centred label with a line on each side.
struct ChatSeparator: View {
    var text: String

    var body: some View {
        HStack(spacing: 10) {
            Hairline()
            Text(text).font(Theme.tiny).foregroundStyle(Theme.tertiary).fixedSize()
            Hairline()
        }
    }
}

/// One message: yours in a bubble at the right, AI's as text across the width with the lines of what it did.
struct ChatMessageView: View {
    var message: ChatMessage
    var latest: Bool
    var store: ChatStore
    var retry: () -> Void
    @State private var hovering = false
    @State private var copied = false
    @Environment(\.onOpenLink) private var onOpenLink

    static func linked(_ text: String) -> AttributedString {
        var result = AttributedString(text)
        let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)
        for match in detector?.matches(in: text, range: NSRange(text.startIndex..., in: text)) ?? [] {
            if let url = match.url, let range = Range(match.range, in: text), let found = Range(range, in: result) { result[found].link = url }
        }
        return result
    }

    var body: some View {
        if message.role == .user {
            VStack(alignment: .trailing, spacing: 6) {
                if let attachments = message.attachments {
                    ForEach(attachments) { ChatAttachmentChip(attachment: $0, store: store) }
                }
                if !message.text.isEmpty {
                    // As written, with its addresses clickable.
                    SelectableMarkdown(pieces: [.paragraph(Self.linked(message.text))], hugs: true)
                        .padding(.horizontal, 14).padding(.vertical, 9)
                        .background(Theme.selected, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .environment(\.openURL, OpenURLAction { url in
                            if let onOpenLink, !onOpenLink(url) { return .discarded }
                            return Shared.router.openWebLink(url) ? .handled : .systemAction
                        })
                        .accessibilityLabel("You: \(message.text)")
                }
            }
            .padding(.leading, 90)
            .frame(maxWidth: .infinity, alignment: .trailing)
        } else {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(message.parts) { part in
                    switch part.kind {
                    case .text: ChatText(text: part.text, writing: message.state == .writing)
                    case .tool: ChatMarker(icon: part.icon, text: part.text, running: !part.done)
                    case .thought: ChatMarker(icon: part.icon, text: part.done ? "Thought for \(part.seconds ?? 1)s" : "Thinking…", running: !part.done)
                    }
                }
                if waiting { ChatMarker(icon: "brain", text: "Thinking…", running: true) }
                if message.state == .stopped { ChatMarker(icon: "square", text: "Stopped") }
                if let error = message.error { ChatMarker(icon: "triangle-alert", text: error, tint: Theme.danger) }
                if message.state != .writing { footer }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
            .onHover { hovering = $0; if !$0 { copied = false } }
        }
    }

    /// Nothing is under way to show: before the first word, and between a tool's answer and what comes of it.
    private var waiting: Bool {
        guard message.state == .writing else { return false }
        guard let last = message.parts.last else { return true }
        return last.done && last.kind != .text
    }

    private var footer: some View {
        HStack(spacing: 4) {
            if !message.text.isEmpty {
                Button {
                    Pasteboard.copy(message.text)
                    copied = true
                } label: { Lucide(copied ? "check" : "copy", size: 14).frame(width: 18, height: 18) }
                    .buttonStyle(.quiet).accessibilityLabel(copied ? "Copied" : "Copy").help("Copy")
            }
            if latest && message.state != .done {
                Button(action: retry) { Lucide("rotate-ccw", size: 14).frame(width: 18, height: 18) }
                    .buttonStyle(.quiet).accessibilityLabel("Try again").help("Try again")
            }
        }
        // Kept in place so the text does not move; shown on the newest reply, and on the others while the pointer is on them.
        .opacity(latest || hovering ? 1 : 0)
    }
}

/// AI's words. While it writes, what has arrived is let out a little at a time, so it flows rather than jumping in chunks.
struct ChatText: View {
    var text: String
    var writing: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shown = 0

    var body: some View {
        MarkdownView(source: writing && !reduceMotion ? String(text.prefix(shown)) : text, flowing: true)
            .task(id: text) {
                guard writing, !reduceMotion else { shown = text.count; return }
                while shown < text.count, !Task.isCancelled {
                    shown = min(text.count, shown + max(2, (text.count - shown) / 10))
                    try? await Task.sleep(for: .milliseconds(24))
                }
            }
    }
}

/// A line of status: an icon and what is happening, which shimmers while it does.
struct ChatMarker: View {
    var icon: String
    var text: String
    var running = false
    var tint: Color = Theme.secondary

    var body: some View {
        HStack(spacing: 8) {
            // While it is under way a spinner turns in the icon's place.
            if running { ChatSpinner() } else { Lucide(icon, size: 14).frame(width: 16) }
            Text(text).font(Theme.small).lineLimit(2).modifier(Shimmer(active: running))
        }
        .foregroundStyle(tint)
        .accessibilityElement(children: .combine)
    }
}

struct ChatSpinner: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation(paused: reduceMotion)) { timeline in
            Lucide("loader-circle", size: 14)
                .rotationEffect(.degrees(timeline.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1) * 360))
        }
        .frame(width: 16, height: 16)
        .accessibilityLabel("In progress")
    }
}

/// A band of light passing over live text (shadcn's `shimmer`). The brand package has no such motion yet.
struct Shimmer: ViewModifier {
    var active: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        if active && !reduceMotion {
            TimelineView(.animation) { timeline in
                let phase = timeline.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1.8) / 1.8
                content.opacity(0.55).overlay {
                    content.foregroundStyle(Theme.primary).mask {
                        GeometryReader { space in
                            LinearGradient(colors: [.clear, Theme.primary, .clear], startPoint: .leading, endPoint: .trailing)
                                .frame(width: 90)
                                .offset(x: -90 + (space.size.width + 90) * phase)
                        }
                    }
                }
            }
        } else {
            content
        }
    }
}
#endif
