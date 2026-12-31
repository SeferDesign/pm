import Foundation
import Observation

// Chatting with AI (SDC-383). A chat is a Claude Code session on this Mac: the next message resumes it by its id, so the whole
// conversation is never sent again by pm. pm also keeps the text itself (`~/.pm/chats/<id>.json`, this Mac only): Claude Code deletes its
// own transcripts after 30 days, and it is what the chat is drawn from.

/// One stretch of a reply, in the order it happened: what was said, a tool that was used, or a while spent thinking.
nonisolated struct ChatPart: Codable, Hashable, Identifiable, Sendable {
    enum Kind: String, Codable, Sendable { case text, tool, thought }
    var id: String
    var kind: Kind
    /// What was said, or what the tool did ("Searching the web: …").
    var text = ""
    var icon = ""
    var done = false
    /// How long the thinking took.
    var seconds: Int?
}

nonisolated struct ChatMessage: Codable, Hashable, Identifiable, Sendable {
    enum Role: String, Codable, Sendable { case user, assistant }
    enum State: String, Codable, Sendable { case writing, done, stopped, failed }
    var id = UUID().uuidString
    var role: Role
    var parts: [ChatPart] = []
    var date = Date()
    var state: State = .done
    var error: String?
    var attachments: [ChatAttachment]?

    var text: String { parts.filter { $0.kind == .text }.map(\.text).joined(separator: "\n\n") }

    static func user(_ text: String, attachments: [ChatAttachment] = [], date: Date = .now) -> ChatMessage {
        ChatMessage(role: .user, parts: text.isEmpty ? [] : [ChatPart(id: "text", kind: .text, text: text, done: true)], date: date, attachments: attachments.isEmpty ? nil : attachments)
    }
}

/// The models a chat can be answered by, as Claude Code's own aliases, so each is the latest of its kind.
nonisolated enum ChatModel: String, CaseIterable, Sendable {
    case haiku, sonnet, opus, fable

    var title: String { rawValue.capitalized }

    var icon: String {
        switch self {
        case .haiku: "zap"
        case .sonnet: "gauge"
        case .opus: "brain"
        case .fable: "book-open"
        }
    }

    /// Where Settings keeps the one a new chat starts with.
    static let defaultKey = "chats.model"
    static let fallback = ChatModel.sonnet
}

nonisolated struct Chat: Codable, Hashable, Identifiable, Sendable {
    var id = UUID().uuidString.lowercased()
    /// The Claude Code session that holds the conversation, resumed for each message.
    var sessionID = UUID().uuidString.lowercased()
    /// Claude Code has the session, so the next message resumes it rather than starting it.
    var started = false
    var title: String
    var created = Date()
    var updated = Date()
    var messages: [ChatMessage] = []
    /// What the session was last told about your day, so it is only told again when that changes.
    var context: String?
    /// The `ChatModel` that answers it; a chat from before there was a choice has none.
    var model: String?

    /// The first message, on one line, cut short.
    static func title(for text: String) -> String {
        let line = text.split(whereSeparator: \.isNewline).joined(separator: " ").trimmingCharacters(in: .whitespaces)
        return line.count <= 60 ? line : line.prefix(59).trimmingCharacters(in: .whitespaces) + "…"
    }
}

/// One message to AI.
nonisolated struct ChatRequest: Sendable {
    var prompt: String
    var sessionID: String
    var resume: Bool
    var model = ChatModel.fallback
    var files: [ChatFile] = []
    /// pm's MCP server, when the chat may read and change pm.
    var pm: ChatPM?
}

/// Where pm's MCP server is, and the app's own sign-in to it.
nonisolated struct ChatPM: Sendable, Equatable {
    var url: URL
    var token: String

    /// What a chat may not use: starting an agent runs code on this Mac, and unbooking a plan deletes calendar events.
    static let blocked = ["start_task_thread", "unlock_plan"]
    /// What Claude Code puts in front of the names of pm's tools.
    static let prefix = "mcp__pm__"

    /// Whether a tool changes something, so the app should read pm again.
    static func changes(_ tool: String) -> Bool {
        guard tool.hasPrefix(prefix) else { return false }
        let name = tool.dropFirst(prefix.count)
        return !(name.hasPrefix("get_") || name.hasPrefix("list_") || name == "search")
    }
}

/// A picture or a PDF sent with a message.
nonisolated struct ChatFile: Sendable {
    var mediaType: String
    var data: Data
}

/// What answers a chat: the lines of `claude -p --output-format stream-json`, as they are written. Ending the stream early stops the run.
nonisolated protocol ChatEngine: Sendable {
    func lines(_ request: ChatRequest) -> AsyncThrowingStream<String, any Error>
    /// Throws away what it keeps of a session, when its chat is deleted.
    func forget(_ sessionID: String)
}

extension ChatEngine {
    nonisolated func forget(_ sessionID: String) {}
}

nonisolated struct ChatFailure: LocalizedError, Sendable {
    var errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

/// Builds a reply from the stream, a line at a time.
nonisolated struct ChatStream {
    /// Claude Code said it has the session.
    private(set) var started = false
    /// The run's last line has been read.
    private(set) var finished = false
    /// A tool that changes pm was used.
    private(set) var changed = false
    private var thinking: (id: String, since: Date)?

    mutating func read(_ line: String, into reply: inout ChatMessage, now: Date = .now) {
        guard let data = line.data(using: .utf8), let event = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        // What a subagent writes is not part of the reply.
        if event["parent_tool_use_id"] is String { return }
        switch event["type"] as? String {
        case "system":
            if event["subtype"] as? String == "init" { started = true }
        case "stream_event":
            guard let inner = event["event"] as? [String: Any] else { return }
            read(event: inner, into: &reply, now: now)
        case "assistant":
            // The whole call, once its input is complete: the line can now say what it is doing.
            for block in Self.blocks(event) where block["type"] as? String == "tool_use" {
                guard let id = block["id"] as? String, let index = reply.parts.firstIndex(where: { $0.id == id }) else { continue }
                reply.parts[index].text = Self.describe(block["name"] as? String ?? "", block["input"] as? [String: Any] ?? [:])
                if ChatPM.changes(block["name"] as? String ?? "") { changed = true }
            }
        case "user":
            for block in Self.blocks(event) where block["type"] as? String == "tool_result" {
                if let id = block["tool_use_id"] as? String, let index = reply.parts.firstIndex(where: { $0.id == id }) { reply.parts[index].done = true }
            }
        case "result":
            finished = true
            let result = event["result"] as? String ?? ""
            if event["is_error"] as? Bool == true || (event["subtype"] as? String)?.hasPrefix("error") == true {
                let errors = (event["errors"] as? [String])?.joined(separator: " ")
                finish(&reply, .failed, error: result.isEmpty ? errors ?? "AI could not answer" : result)
            } else {
                if reply.text.isEmpty, !result.isEmpty { reply.parts.append(ChatPart(id: UUID().uuidString, kind: .text, text: result, done: true)) }
                finish(&reply, .done)
            }
        default: break
        }
    }

    private mutating func read(event: [String: Any], into reply: inout ChatMessage, now: Date) {
        switch event["type"] as? String {
        case "content_block_start":
            guard let block = event["content_block"] as? [String: Any] else { return }
            switch block["type"] as? String {
            case "thinking", "redacted_thinking":
                let id = "thought-\(reply.parts.count)"
                thinking = (id, now)
                reply.parts.append(ChatPart(id: id, kind: .thought, icon: "brain"))
            case "text":
                reply.parts.append(ChatPart(id: "text-\(reply.parts.count)", kind: .text, text: block["text"] as? String ?? ""))
            case "tool_use", "server_tool_use":
                let name = block["name"] as? String ?? ""
                reply.parts.append(ChatPart(id: block["id"] as? String ?? "tool-\(reply.parts.count)", kind: .tool, text: Self.describe(name, [:]), icon: Self.icon(name)))
            default: break
            }
        case "content_block_delta":
            guard let delta = event["delta"] as? [String: Any], delta["type"] as? String == "text_delta", let text = delta["text"] as? String,
                  let index = reply.parts.lastIndex(where: { $0.kind == .text }) else { return }
            reply.parts[index].text += text
        case "content_block_stop":
            if let thinking, let index = reply.parts.firstIndex(where: { $0.id == thinking.id }) {
                reply.parts[index].done = true
                reply.parts[index].seconds = max(1, Int(now.timeIntervalSince(thinking.since).rounded()))
                self.thinking = nil
            } else if reply.parts.last?.kind == .text {
                reply.parts[reply.parts.count - 1].done = true
            }
        default: break
        }
    }

    /// Ends a reply: nothing in it is still running, and empty text is dropped.
    func finish(_ reply: inout ChatMessage, _ state: ChatMessage.State, error: String? = nil) {
        reply.state = state
        reply.error = error
        reply.parts.removeAll { $0.kind == .text && $0.text.isEmpty }
        for index in reply.parts.indices { reply.parts[index].done = true }
    }

    private static func blocks(_ event: [String: Any]) -> [[String: Any]] {
        (event["message"] as? [String: Any])?["content"] as? [[String: Any]] ?? []
    }

    static func describe(_ name: String, _ input: [String: Any]) -> String {
        switch name {
        case "WebSearch": (input["query"] as? String).map { "Searching the web: \($0)" } ?? "Searching the web"
        case "WebFetch":
            (input["url"] as? String).map { "Reading \($0.replacingOccurrences(of: "https://", with: "").replacingOccurrences(of: "http://", with: "").trimmingCharacters(in: CharacterSet(charactersIn: "/")))" } ?? "Reading a page"
        default: name.hasPrefix(ChatPM.prefix) ? "pm: " + name.dropFirst(ChatPM.prefix.count).replacingOccurrences(of: "_", with: " ") : name
        }
    }

    static func icon(_ name: String) -> String {
        name == "WebSearch" ? "search" : name == "WebFetch" ? "globe" : ChatPM.changes(name) ? "pencil" : name.hasPrefix(ChatPM.prefix) ? "list" : "settings"
    }
}

/// The chats on this Mac and the replies being written. One for the whole app, so a reply goes on after the launcher is closed.
@MainActor @Observable
final class ChatStore {
    /// The newest first.
    private(set) var chats: [Chat] = []
    private(set) var replying: Set<String> = []
    /// What is typed and not yet sent, by chat ("" for a new one), so closing the launcher does not lose it.
    var drafts: [String: String] = [:]
    /// What is attached to the message being written, by chat.
    var pending: [String: [ChatAttachment]] = [:]
    /// The model chosen for a new chat that has not been sent yet.
    private var picked: ChatModel?

    private let directory: URL
    private let engine: any ChatEngine
    private var runs: [String: Task<Void, Never>] = [:]
    /// pm's MCP server, asked for before each message so the token is a fresh one. Without it a chat cannot reach pm.
    var access: (@MainActor () async -> ChatPM?)?
    /// Called after a reply that changed pm.
    var changed: (@MainActor () async -> Void)?
    /// Your Claude Code commands and skills, read afresh each time.
    var commands: () -> [ChatCommand] = { [] }
    /// The model Settings says a new chat starts with.
    var preferred: () -> ChatModel = { UserDefaults.standard.string(forKey: ChatModel.defaultKey).flatMap(ChatModel.init) ?? .fallback }

    init(directory: URL, engine: any ChatEngine) {
        self.directory = directory
        self.engine = engine
        load()
    }

    func chat(_ id: String?) -> Chat? { id.flatMap { id in chats.first { $0.id == id } } }

    /// Who answers the chat's next message; nil is the new chat being written.
    func model(for id: String?) -> ChatModel {
        guard let chat = chat(id) else { return picked ?? preferred() }
        return chat.model.flatMap(ChatModel.init) ?? preferred()
    }

    /// Changes it from the next message on. The chat keeps its place in the list.
    func choose(_ model: ChatModel, for id: String?) {
        guard let index = chats.firstIndex(where: { $0.id == id }) else { picked = model; return }
        chats[index].model = model.rawValue
        save(chats[index])
    }

    func load() {
        let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
        chats = files.filter { $0.pathExtension == "json" }.compactMap { file in
            guard let data = try? Data(contentsOf: file), var chat = try? JSONDecoder().decode(Chat.self, from: data) else { return nil }
            // The app was quit while it was being written.
            for index in chat.messages.indices where chat.messages[index].state == .writing { ChatStream().finish(&chat.messages[index], .stopped) }
            return chat
        }.sorted { $0.updated > $1.updated }
    }

    /// Where Settings keeps how many days a chat is kept after its last message. 0 keeps it for good.
    nonisolated static let keepDaysKey = "chats.keepDays"

    /// Deletes the chats older than Settings says to keep, except one still being written.
    func prune(days: Int = UserDefaults.standard.integer(forKey: ChatStore.keepDaysKey), now: Date = .now) {
        guard days > 0 else { return }
        let cutoff = now.addingTimeInterval(-Double(days) * 86_400)
        for chat in chats where chat.updated < cutoff && !replying.contains(chat.id) { delete(chat.id) }
    }

    /// Sends a message, to the chat given or a new one, and returns the chat's id. `context` is what pm knows about your day.
    @discardableResult
    func send(_ text: String, to id: String? = nil, context: String = "", attachments: [ChatAttachment] = []) -> String? {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty || !attachments.isEmpty else { return nil }
        var chat = chat(id) ?? Chat(title: Chat.title(for: text.isEmpty ? attachments[0].name : text))
        guard !replying.contains(chat.id) else { return chat.id }
        chat.model = model(for: id).rawValue
        if self.chat(id) == nil { picked = nil }
        chat.messages.append(.user(text, attachments: attachments))
        chat.messages.append(ChatMessage(role: .assistant, state: .writing))
        chat.updated = .now
        put(chat)
        run(chat.id, context: context)
        return chat.id
    }

    /// Asks again for the last reply, which failed or was stopped.
    func retry(_ id: String, context: String = "") {
        guard var chat = chat(id), !replying.contains(id), let last = chat.messages.last, last.role == .assistant else { return }
        chat.messages[chat.messages.count - 1] = ChatMessage(role: .assistant, state: .writing)
        put(chat)
        run(id, context: context)
    }

    func stop(_ id: String) { runs[id]?.cancel() }

    /// Keeps a picture's or PDF's bytes, and lists it with the message being written.
    func attach(_ draft: ChatAttachmentDraft, to id: String?) {
        if let bytes = draft.bytes {
            var attachment = draft.attachment
            attachment.file = attachment.file ?? "\(attachment.id).pdf"
            try? FileManager.default.createDirectory(at: files, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            guard (try? bytes.write(to: files.appending(path: attachment.file!), options: .atomic)) != nil else { return }
            pending[id ?? "", default: []].append(attachment)
        } else {
            pending[id ?? "", default: []].append(draft.attachment)
        }
    }

    func detach(_ attachment: ChatAttachment, from id: String?) {
        pending[id ?? ""]?.removeAll { $0.id == attachment.id }
        remove([attachment])
    }

    func url(of attachment: ChatAttachment) -> URL? { attachment.file.map { files.appending(path: $0) } }

    /// The chat, the pictures and PDFs sent in it, and Claude Code's own record of it.
    func delete(_ id: String) {
        runs[id]?.cancel()
        if let chat = chat(id) {
            remove(chat.messages.flatMap { $0.attachments ?? [] } + (pending[id] ?? []))
            engine.forget(chat.sessionID)
        }
        pending[id] = nil
        drafts[id] = nil
        chats.removeAll { $0.id == id }
        try? FileManager.default.removeItem(at: file(id))
    }

    private var files: URL { directory.appending(path: "files") }

    private func remove(_ attachments: [ChatAttachment]) {
        for url in attachments.compactMap({ url(of: $0) }) { try? FileManager.default.removeItem(at: url) }
    }

    /// Returns when nothing is being written for the chat (for tests).
    func settled(_ id: String) async { await runs[id]?.value }

    /// What is put in front of a message: your day when it has changed, the chat so far when its session is gone, and the
    /// instructions of the `/command` it starts with.
    nonisolated static func prompt(_ message: String, context: String?, history: [ChatMessage] = [], attachments: [ChatAttachment] = [], command: String? = nil) -> String {
        // Only pm writes a command block: one inside anything read from elsewhere is just words.
        func quoted(_ text: String) -> String { text.replacingOccurrences(of: "<command", with: "&lt;command") }
        var parts: [String] = []
        let earlier = history.filter { !$0.text.isEmpty || $0.attachments != nil }
        if !earlier.isEmpty {
            parts.append(quoted("<earlier_conversation>\n" + earlier.map { message in
                let attached = (message.attachments ?? []).map { "[attached: \($0.name)]" }
                return "\(message.role == .user ? "Me" : "You"): " + (attached + [message.text]).filter { !$0.isEmpty }.joined(separator: " ")
            }.joined(separator: "\n\n") + "\n</earlier_conversation>"))
        }
        if let context, !context.isEmpty { parts.append("<pm_context>\n\(quoted(context))\n</pm_context>") }
        parts += attachments.compactMap { attachment in
            attachment.text.map { "<attachment name=\"\(attachment.name.replacingOccurrences(of: "\"", with: "'"))\">\n\(quoted($0))\n</attachment>" }
        }
        if let command { parts.append(command) }
        if !message.isEmpty { parts.append(message) }
        return parts.joined(separator: "\n\n")
    }

    private func run(_ id: String, context: String) {
        replying.insert(id)
        runs[id] = Task { [weak self] in
            await self?.answer(id, context: context)
            self?.replying.remove(id)
            self?.runs[id] = nil
        }
    }

    private func answer(_ id: String, context: String, again: Bool = false) async {
        guard let chat = chat(id), chat.messages.count >= 2 else { return }
        let asked = chat.messages[chat.messages.count - 2]
        let question = asked.text
        let attached = asked.attachments ?? []
        let sent = attached.compactMap { attachment in url(of: attachment).flatMap { try? Data(contentsOf: $0) }.map { ChatFile(mediaType: attachment.mediaType, data: $0) } }
        let history = chat.started ? [] : Array(chat.messages.dropLast(2))
        let told = chat.started && chat.context == context ? nil : context
        let pm = await access?()
        let request = ChatRequest(prompt: Self.prompt(question, context: told, history: history, attachments: attached,
                                                      command: ChatCommand.instructions(for: question, in: commands())), sessionID: chat.sessionID, resume: chat.started, model: chat.model.flatMap(ChatModel.init) ?? preferred(), files: sent, pm: pm)
        var stream = ChatStream()
        var reply = chat.messages[chat.messages.count - 1]
        var failure: String?
        do {
            for try await line in engine.lines(request) {
                stream.read(line, into: &reply)
                update(id, reply) { if stream.started { $0.started = true; $0.context = context } }
            }
        } catch is CancellationError {
        } catch {
            failure = error.localizedDescription
        }
        // Even a stopped reply may have changed something first.
        if stream.changed { await changed?() }
        // Claude Code no longer has the session (it keeps them 30 days): start another, told what was said.
        let gone = [failure, reply.error].contains { $0?.contains("No conversation found") == true }
        if gone, !again, !Task.isCancelled, var fresh = self.chat(id) {
            fresh.sessionID = UUID().uuidString.lowercased()
            fresh.started = false
            fresh.messages[fresh.messages.count - 1] = ChatMessage(role: .assistant, state: .writing)
            put(fresh)
            await answer(id, context: context, again: true)
            return
        }
        if !stream.finished {
            if Task.isCancelled { stream.finish(&reply, .stopped) } else { stream.finish(&reply, .failed, error: failure ?? "AI stopped without answering") }
        }
        update(id, reply) { $0.updated = .now }
        if let done = self.chat(id) { save(done) }
    }

    private func update(_ id: String, _ reply: ChatMessage, _ change: (inout Chat) -> Void) {
        guard let index = chats.firstIndex(where: { $0.id == id }), let last = chats[index].messages.indices.last else { return }
        var chat = chats[index]
        chat.messages[last] = reply
        change(&chat)
        if chat != chats[index] { chats[index] = chat }
    }

    /// Adds or replaces a chat, newest first, and writes it down.
    private func put(_ chat: Chat) {
        chats.removeAll { $0.id == chat.id }
        chats.insert(chat, at: 0)
        save(chat)
    }

    private func file(_ id: String) -> URL { directory.appending(path: "\(id).json") }

    private func save(_ chat: Chat) {
        // Only you can read them.
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        guard let data = try? JSONEncoder().encode(chat) else { return }
        try? data.write(to: file(chat.id), options: .atomic)
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file(chat.id).path)
    }
}

/// What AI is told about your day, from what the app already holds: enough to answer "what should I do first?".
nonisolated enum ChatContext {
    static func text(today: String, tasks: [PMTask], events: [CalendarEvent], blocks: [PlanBlock]) -> String {
        var lines = ["Today is \(today)."]
        func add(_ heading: String, _ entries: [String]) {
            if !entries.isEmpty { lines.append("\(heading):"); lines += entries.map { "- \($0)" } }
        }
        /// "09:30" of "2026-12-09T09:30".
        func time(_ moment: String) -> String { moment.split(separator: "T").last.map { String($0.prefix(5)) } ?? moment }
        add("Meetings today", events.map { "\(time($0.startLocal)) \($0.title)" })
        add("Today's plan", blocks.map { "\(time($0.startLocal))-\(time($0.endLocal)) \($0.title)" })
        add("Tasks on Today (overdue, due or planned)", tasks.filter { !$0.isDone }.prefix(20).map { task in
            let title = "[\(task.title.replacingOccurrences(of: "]", with: ")"))](\(AppLink.scheme)://task/\(task.id))"
            let facts = [task.clientName, task.projectName, task.dueDate.map { "due \($0)" }, task.priority, task.status, task.isWaiting ? "waiting on someone" : nil].compactMap { $0 }
            return facts.isEmpty ? title : "\(title) (\(facts.joined(separator: ", ")))"
        })
        return lines.joined(separator: "\n")
    }
}
