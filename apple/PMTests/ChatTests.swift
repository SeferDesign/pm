import Foundation
import ImageIO
import SwiftUI
import Testing
import SeferBrand
import SDCChat
@testable import PM

/// Plays back what Claude Code would write, one script per message sent.
private final class ScriptedEngine: ChatEngine, @unchecked Sendable {
    private(set) var forgotten: [String] = []
    func forget(_ sessionID: String) { forgotten.append(sessionID) }

    var scripts: [(lines: [String], error: String?)]
    private(set) var requests: [ChatRequest] = []

    init(_ scripts: [(lines: [String], error: String?)]) { self.scripts = scripts }

    func lines(_ request: ChatRequest) -> AsyncThrowingStream<String, any Error> {
        requests.append(request)
        let script = scripts.isEmpty ? (lines: [], error: nil) : scripts.removeFirst()
        return AsyncThrowingStream { continuation in
            script.lines.forEach { continuation.yield($0) }
            continuation.finish(throwing: script.error.map { ChatFailure($0) })
        }
    }
}

private let initLine = #"{"type":"system","subtype":"init"}"#
private let done = #"{"type":"result","subtype":"success","is_error":false,"result":"Hello"}"#
private func event(_ json: String) -> String { #"{"type":"stream_event","parent_tool_use_id":null,"event":\#(json)}"# }
private func say(_ text: String) -> [String] {
    [event(#"{"type":"content_block_start","content_block":{"type":"text","text":""}}"#),
     event(#"{"type":"content_block_delta","delta":{"type":"text_delta","text":"\#(text)"}}"#),
     event(#"{"type":"content_block_stop"}"#)]
}

struct ChatStreamTests {
    @Test func aReplyIsBuiltInTheOrderItHappened() {
        var stream = ChatStream()
        var reply = ChatMessage(role: .assistant, state: .writing)
        let lines = [initLine,
                     event(#"{"type":"content_block_start","content_block":{"type":"thinking"}}"#),
                     event(#"{"type":"content_block_stop"}"#),
                     event(#"{"type":"content_block_start","content_block":{"type":"tool_use","id":"t1","name":"WebSearch","input":{}}}"#),
                     event(#"{"type":"content_block_stop"}"#),
                     #"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"WebSearch","input":{"query":"clock change 2027"}}]}}"#]
        for line in lines { stream.read(line, into: &reply) }
        #expect(stream.started)
        #expect(reply.parts.map(\.kind) == [.thought, .tool])
        #expect(reply.parts[0].done && reply.parts[0].seconds == 1)
        #expect(reply.parts[1].text == "Searching the web: clock change 2027")
        #expect(!reply.parts[1].done)

        let rest = [#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1"}]}}"#] + say("Hello") + [done]
        for line in rest { stream.read(line, into: &reply) }
        #expect(stream.finished)
        #expect(reply.state == .done)
        #expect(reply.parts[1].done)
        #expect(reply.text == "Hello")
    }

    @Test func aFailedRunSaysWhy() {
        var stream = ChatStream()
        var reply = ChatMessage(role: .assistant, state: .writing)
        stream.read(#"{"type":"result","subtype":"success","is_error":true,"result":"Usage limit reached"}"#, into: &reply)
        #expect(reply.state == .failed)
        #expect(reply.error == "Usage limit reached")
    }

    @Test func whatASubagentWritesIsLeftOut() {
        var stream = ChatStream()
        var reply = ChatMessage(role: .assistant, state: .writing)
        stream.read(#"{"type":"stream_event","parent_tool_use_id":"x","event":{"type":"content_block_start","content_block":{"type":"text"}}}"#, into: &reply)
        #expect(reply.parts.isEmpty)
    }
}

@MainActor
struct ChatStoreTests {
    private let directory = FileManager.default.temporaryDirectory.appending(path: "pm-chat-tests-\(UUID().uuidString)")

    @Test func theModelIsTheChatsOwnAndANewOneStartsWithTheDefault() async throws {
        let engine = ScriptedEngine(Array(repeating: (lines: [initLine, done], error: nil), count: 4))
        let store = ChatStore(directory: directory, engine: engine)
        store.preferred = { .opus }
        let first = try #require(store.send("One"))
        await store.settled(first)

        store.choose(.haiku, for: nil)
        #expect(store.model(for: nil) == .haiku && store.model(for: first) == .opus)
        let second = try #require(store.send("Two"))
        await store.settled(second)
        // The choice was for that chat only.
        #expect(store.model(for: nil) == .opus)

        store.choose(.fable, for: first)
        #expect(store.chats.map(\.id) == [second, first])
        store.send("Three", to: first)
        await store.settled(first)
        #expect(engine.requests.map(\.model) == [.opus, .haiku, .fable])
        // Kept with the chat.
        let reopened = ChatStore(directory: directory, engine: engine)
        #expect(reopened.model(for: first) == .fable && reopened.model(for: second) == .haiku)
    }

    @Test func theSessionIsStartedOnceThenResumedAndTheChatIsKept() async throws {
        let engine = ScriptedEngine([([initLine] + say("Hello") + [done], nil), ([initLine] + say("Again") + [done], nil)])
        let store = ChatStore(directory: directory, engine: engine)
        let id = try #require(store.send("Hi there", context: "Today is Monday."))
        await store.settled(id)
        store.send("More", to: id, context: "Today is Monday.")
        await store.settled(id)

        #expect(engine.requests.map(\.resume) == [false, true])
        #expect(engine.requests[0].sessionID == engine.requests[1].sessionID)
        // Your day is told once, and again only when it changes.
        #expect(engine.requests[0].prompt == "<pm_context>\nToday is Monday.\n</pm_context>\n\nHi there")
        #expect(engine.requests[1].prompt == "More")

        let again = ChatStore(directory: directory, engine: engine)
        #expect(again.chats.map(\.title) == ["Hi there"])
        #expect(again.chats[0].messages.map(\.text) == ["Hi there", "Hello", "More", "Again"])
        again.delete(id)
        #expect(ChatStore(directory: directory, engine: engine).chats.isEmpty)
    }

    @Test func oldChatsAreDeletedOnlyWhenSettingsSaysTo() async throws {
        let store = ChatStore(directory: directory, engine: ScriptedEngine([([initLine] + say("Hello") + [done], nil)]))
        let id = try #require(store.send("Hi"))
        await store.settled(id)
        let later = Date.now.addingTimeInterval(31 * 86_400)

        store.prune(days: 0, now: later)
        store.prune(days: 365, now: later)
        #expect(store.chats.map(\.id) == [id])

        store.prune(days: 30, now: later)
        #expect(store.chats.isEmpty)
        #expect(ChatStore(directory: directory, engine: ScriptedEngine([])).chats.isEmpty)
    }

    @Test func aSessionClaudeCodeNoLongerHasIsStartedAgainWithWhatWasSaid() async throws {
        let engine = ScriptedEngine([([initLine] + say("Blue") + [done], nil), ([], "No conversation found with session ID: x"), ([initLine] + say("It was blue") + [done], nil)])
        let store = ChatStore(directory: directory, engine: engine)
        let id = try #require(store.send("Pick a color"))
        await store.settled(id)
        store.send("Which was it?", to: id)
        await store.settled(id)

        #expect(engine.requests.map(\.resume) == [false, true, false])
        #expect(engine.requests[2].sessionID != engine.requests[0].sessionID)
        #expect(engine.requests[2].prompt.contains("Me: Pick a color\n\nYou: Blue"))
        #expect(store.chat(id)?.messages.last?.text == "It was blue")
        #expect(store.chat(id)?.messages.last?.state == .done)
    }

    @Test func aRunThatDiesCanBeTriedAgain() async throws {
        let engine = ScriptedEngine([([], "claude failed"), ([initLine] + say("Hello") + [done], nil)])
        let store = ChatStore(directory: directory, engine: engine)
        let id = try #require(store.send("Hi"))
        await store.settled(id)
        #expect(store.chat(id)?.messages.last?.state == .failed)
        #expect(store.chat(id)?.messages.last?.error == "claude failed")
        store.retry(id)
        await store.settled(id)
        #expect(store.chat(id)?.messages.map(\.text) == ["Hi", "Hello"])
    }
}

@MainActor
struct ChatAttachmentTests {
    private let directory = FileManager.default.temporaryDirectory.appending(path: "pm-chat-files-\(UUID().uuidString)")

    /// A 3000 by 1000 red picture.
    private func picture() throws -> Data {
        let context = try #require(CGContext(data: nil, width: 3000, height: 1000, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.setFillColor(CGColor(red: 1, green: 0, blue: 0, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: 3000, height: 1000))
        let data = NSMutableData()
        let destination = try #require(CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil))
        CGImageDestinationAddImage(destination, try #require(context.makeImage()), nil)
        CGImageDestinationFinalize(destination)
        return data as Data
    }

    @Test func aPictureIsShrunkKeptAndSentAndGoesWithItsChat() async throws {
        let engine = ScriptedEngine([([initLine] + say("Red") + [done], nil)])
        let store = ChatStore(directory: directory, engine: engine)
        store.attach(try ChatAttachmentDraft.picture(try picture(), name: "shot.png"), to: nil)
        store.attach(ChatAttachmentDraft.paste("line one\nline two"), to: nil)
        let attachments = try #require(store.pending[""])
        let url = try #require(store.url(of: attachments[0]))
        #expect(FileManager.default.fileExists(atPath: url.path))

        let id = try #require(store.send("What color?", attachments: attachments))
        await store.settled(id)
        #expect(engine.requests[0].files.map(\.mediaType) == ["image/png"])
        #expect(engine.requests[0].prompt == "<attachment name=\"line one line two\">\nline one\nline two\n</attachment>\n\nWhat color?")
        let sent = try #require(CGImageSourceCreateWithData(engine.requests[0].files[0].data as CFData, nil))
        let size = try #require(CGImageSourceCopyPropertiesAtIndex(sent, 0, nil) as? [CFString: Any])
        #expect(size[kCGImagePropertyPixelWidth] as? Int == 1568)

        let session = try #require(store.chat(id)?.sessionID)
        store.delete(id)
        #expect(!FileManager.default.fileExists(atPath: url.path))
        #expect(engine.forgotten == [session])
    }

    @Test func onlyWhatCanBeReadIsAttached() throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let notes = directory.appending(path: "notes.md"), binary = directory.appending(path: "tool.bin")
        try "# Notes".write(to: notes, atomically: true, encoding: .utf8)
        try Data([0, 1, 2, 0]).write(to: binary)
        #expect(try ChatAttachmentDraft.file(notes).attachment.text == "# Notes")
        #expect(throws: ChatFailure.self) { try ChatAttachmentDraft.file(binary) }
        #expect(throws: ChatFailure.self) { try ChatAttachmentDraft.file(directory) }
        #expect(!ChatAttachmentDraft.isLong("a short paste"))
        #expect(ChatAttachmentDraft.isLong(String(repeating: "line\n", count: 20)))
    }

    @Test func anAtSignAsksForSomethingInPm() {
        let task = PMTask(id: 7, title: "Fix checkout", source: "github", state: "open", focus: false)
        let found = ChatReference.matches("check", tasks: [task, task], projects: [], clients: [], notes: [])
        #expect(found.map(\.link) == ["seferpm://task/7"])
    }

    #if os(macOS)
    @Test func theMessageCarriesItsFiles() throws {
        let request = ChatRequest(prompt: "Hi", sessionID: "a", resume: false, files: [ChatFile(mediaType: "application/pdf", data: Data("x".utf8))])
        let line = try #require(try JSONSerialization.jsonObject(with: ClaudeChatEngine.input(request)) as? [String: Any])
        let content = try #require((line["message"] as? [String: Any])?["content"] as? [[String: Any]])
        #expect(content.map { $0["type"] as? String } == ["text", "document"])
    }
    #endif
}

struct ChatContextTests {
    @Test func theDayIsListedPlainly() {
        var task = PMTask(id: 1, title: "Fix checkout", source: "github", state: "open", focus: false)
        task.dueDate = "2026-12-09"
        let text = ChatContext.text(today: "2026-12-09", tasks: [task], events: [], blocks: [])
        #expect(text == "Today is 2026-12-09.\nTasks on Today (overdue, due or planned):\n- [Fix checkout](seferpm://task/1) (due 2026-12-09)")
    }

    #if os(macOS)
    @Test func claudeCodeIsGivenOnlyTheWebAndResumesByItsSession() {
        let first = ClaudeChatEngine.arguments(ChatRequest(prompt: "p", sessionID: "abc", resume: false))
        #expect(first.suffix(2) == ["--session-id", "abc"])
        #expect(first[first.firstIndex(of: "--model")! + 1] == "sonnet")
        #expect(first[first.firstIndex(of: "--tools")! + 1] == "WebSearch,WebFetch")
        #expect(first.contains("--strict-mcp-config"))
        #expect(ClaudeChatEngine.arguments(ChatRequest(prompt: "p", sessionID: "abc", resume: true)).suffix(2) == ["--resume", "abc"])
        #expect(!first.contains("--mcp-config"))
    }

    @Test func claudeCodeReachesPMWithoutTheTokenOnTheCommandLine() {
        let pm = ChatPM(url: URL(string: "https://api.example.com/v1/mcp")!, token: "secret-token")
        let arguments = ClaudeChatEngine.arguments(ChatRequest(prompt: "p", sessionID: "abc", resume: false, pm: pm))
        #expect(!arguments.contains { $0.contains("secret-token") })
        #expect(arguments.contains("--strict-mcp-config"))
        #expect(arguments[arguments.firstIndex(of: "--tools")! + 1] == "WebSearch")
        #expect(arguments[arguments.firstIndex(of: "--allowedTools")! + 1] == "WebSearch,mcp__pm")
        #expect(arguments[arguments.firstIndex(of: "--mcp-config")! + 1].contains(#""X-PM-No-Run":"1""#))
        #expect(arguments[arguments.firstIndex(of: "--disallowedTools")! + 1] == "mcp__pm__start_task_thread,mcp__pm__unlock_plan")
        #expect(arguments[arguments.firstIndex(of: "--mcp-config")! + 1].contains("https://api.example.com/v1/mcp"))
        #expect(arguments.suffix(2) == ["--session-id", "abc"])
    }

    @Test func onlyChangesToPMAreReadAgain() {
        #expect(ChatPM.changes("mcp__pm__update_task"))
        #expect(!ChatPM.changes("mcp__pm__list_tasks"))
        #expect(!ChatPM.changes("mcp__pm__search"))
        #expect(!ChatPM.changes("WebSearch"))
    }
    #endif
}

#if os(macOS)
private final class KeyWindow: NSWindow {
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
    override var isKeyWindow: Bool { true }
    override var canBecomeKey: Bool { true }
}

/// Real key presses to the composer, in a window far off every display.
@Suite(.serialized) @MainActor
struct ChatKeysTests {
    private func press(_ window: NSWindow, _ characters: String, code: UInt16, _ flags: NSEvent.ModifierFlags = []) async {
        if let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags, timestamp: 0, windowNumber: window.windowNumber, context: nil,
                                        characters: characters, charactersIgnoringModifiers: characters, isARepeat: false, keyCode: code) {
            window.sendEvent(event)
        }
        try? await Task.sleep(for: .milliseconds(300))
    }

    @Test func tabFromTheLauncherPutsTheCursorInTheChatBox() async throws {
        let directory = FileManager.default.temporaryDirectory.appending(path: "pm-chat-focus-\(UUID().uuidString)")
        let model = LauncherModel()
        model.chats = ChatStore(directory: directory, engine: ScriptedEngine([]))
        model.reset()
        let view = LauncherView(model: model, close: {}).environment(Shared.session).environment(Shared.router).brandTheme(.pm)
        let window = KeyWindow(contentRect: NSRect(x: 0, y: 0, width: 680, height: 600), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = NSHostingView(rootView: view)
        window.setFrameOrigin(NSPoint(x: -20000, y: -20000))
        window.orderFrontRegardless()
        defer { window.orderOut(nil) }
        try? await Task.sleep(for: .milliseconds(500))
        model.requestFocus()
        try? await Task.sleep(for: .milliseconds(500))

        // Twice over: into a chat, back to the list, and into one again.
        for letter in ["h", "i"] {
            model.tab(back: false)
            try? await Task.sleep(for: .milliseconds(600))
            await press(window, letter, code: letter == "h" ? 4 : 34)
            #expect(model.chats.drafts[""]?.hasSuffix(letter) == true)
            #expect(model.query.isEmpty)
            // The panel's fallback, for when SwiftUI's focus does not land: it finds the chat's box.
            window.makeFirstResponder(nil)
            let box = try #require(window.contentView?.firstEditableField())
            window.makeFirstResponder(box)
            try? await Task.sleep(for: .milliseconds(200))
            box.currentEditor()?.moveToEndOfDocument(nil)
            await press(window, "x", code: 7)
            #expect(model.chats.drafts[""]?.hasSuffix("x") == true)
            #expect(model.query.isEmpty)
            model.endChat()
            try? await Task.sleep(for: .milliseconds(600))
        }
    }

    @Test func returnSendsShiftReturnBreaksTheLineAndEscapeGoesBack() async throws {
        let directory = FileManager.default.temporaryDirectory.appending(path: "pm-chat-keys-\(UUID().uuidString)")
        let store = ChatStore(directory: directory, engine: ScriptedEngine([([initLine] + say("Hello") + [done], nil)]))
        var chat: String?
        var wentBack = false
        let view = ChatView(store: store, chatID: Binding { chat } set: { chat = $0 }, back: { wentBack = true })
            .environment(Shared.session).environment(Shared.router).brandTheme(.pm)
        let window = KeyWindow(contentRect: NSRect(x: 0, y: 0, width: 680, height: 600), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = NSHostingView(rootView: view)
        window.setFrameOrigin(NSPoint(x: -20000, y: -20000))
        window.orderFrontRegardless()
        defer { window.orderOut(nil) }
        try? await Task.sleep(for: .milliseconds(500))

        await press(window, "h", code: 4)
        await press(window, "i", code: 34)
        await press(window, "\r", code: 36, .shift)
        await press(window, "x", code: 7)
        #expect(store.drafts[""] == "hi\nx")
        #expect(store.chats.isEmpty)
        await press(window, "\r", code: 36)
        #expect(store.chats.first?.messages.first?.text == "hi\nx")
        await press(window, "\u{1b}", code: 53)
        #expect(wentBack)
    }
}
#endif

@MainActor
struct ChatCommandTests {
    private let home = FileManager.default.temporaryDirectory.appending(path: "pm-command-tests-\(UUID().uuidString)")

    private func write(_ path: String, _ text: String) throws {
        let file = home.appending(path: path)
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try text.write(to: file, atomically: true, encoding: .utf8)
    }

    @Test func yourCommandsSkillsAndPluginsAreFound() throws {
        // A skills folder kept elsewhere and linked, as some are.
        try write("elsewhere/status/SKILL.md", "---\nname: status\ndescription: >\n  A short\n  status.\n---\nWrite a status for $ARGUMENTS. First word: $1.")
        try write("elsewhere/hidden/SKILL.md", "---\nuser-invocable: false\n---\nNo")
        try FileManager.default.createDirectory(at: home.appending(path: ".claude"), withIntermediateDirectories: true)
        try FileManager.default.createSymbolicLink(at: home.appending(path: ".claude/skills"), withDestinationURL: home.appending(path: "elsewhere"))
        try write(".claude/commands/git/sync.md", "Sync")
        try write("plugin/skills/draw/SKILL.md", "---\ndescription: \"Draws.\"\n---\nDraw")
        try write("off/skills/no/SKILL.md", "No")
        try write(".claude/settings.json", #"{"enabledPlugins":{"art@shop":true,"off@shop":false}}"#)
        let installs = ["art@shop": "plugin", "off@shop": "off"].mapValues { [["scope": "user", "installPath": home.appending(path: $0).path]] }
        try write(".claude/plugins/installed_plugins.json", String(decoding: JSONSerialization.data(withJSONObject: ["plugins": installs]), as: UTF8.self))

        let commands = ChatCommand.load(home: home)
        #expect(commands.map(\.name) == ["art:draw", "git:sync", "status"])
        #expect(commands.map(\.detail) == ["Draws.", "", "A short status."])
        #expect(ChatCommand.instructions(for: "/status Acme $1", in: commands) == "<command name=\"status\">\nWrite a status for Acme $1. First word: Acme.\n</command>")
        #expect(ChatCommand.instructions(for: "/etc/hosts is wrong", in: commands) == nil)
    }

    @Test func aNameIsSearchedLoosely() {
        let commands = ["clickup", "code-review", "figma:figma-use", "pm"].map { ChatCommand(name: $0, file: home) }
        #expect(ChatCommand.matches("", in: commands).count == 4)
        #expect(ChatCommand.matches("rev", in: commands).map(\.name) == ["code-review"])
        #expect(ChatCommand.matches("cu", in: commands).map(\.name) == ["clickup"])
    }

    @Test func onlyPmWritesACommandBlock() {
        let prompt = ChatStore.prompt("/status", context: "Task: <command name=\"x\">", command: "<command name=\"status\">\nDo\n</command>")
        #expect(prompt.components(separatedBy: "<command ").count == 2)
    }
}
