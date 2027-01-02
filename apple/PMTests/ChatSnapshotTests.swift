import SwiftUI
import Testing
import SeferUI
import SeferBrand
import SDCChat
@testable import PM

#if os(macOS)
private final class AwayWindow: NSWindow {
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
    override var isKeyWindow: Bool { true }
    override var isMainWindow: Bool { true }
}

/// Records a real chat in the launcher, off screen, on the local stack's demo data: `TEST_RUNNER_PM_CHAT_SHOTS=/some/dir TEST_RUNNER_PM_LIVE_API=1`.
/// It asks Claude Code real questions, so it is skipped without both. Writes stills, and numbered frames with their times for a video.
@MainActor
struct ChatSnapshotTests {
    private final class Stage {
        let window: AwayWindow
        let hosting: NSHostingView<AnyView>
        let directory: URL
        var frames: [(name: String, at: Date)] = []
        var recording = true

        init(_ view: some View, size: CGSize, directory: URL, dark: Bool = false) {
            hosting = NSHostingView(rootView: AnyView(view.frame(width: size.width, height: size.height)
                .environment(Shared.session).environment(Shared.router).brandTheme(.pm)))
            window = AwayWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless], backing: .buffered, defer: false)
            window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
            window.contentView = hosting
            window.setFrameOrigin(NSPoint(x: -20000, y: -20000))
            window.orderFrontRegardless()
            self.directory = directory
        }

        private func write(_ name: String) {
            hosting.layoutSubtreeIfNeeded()
            guard let bitmap = hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds) else { return }
            hosting.cacheDisplay(in: hosting.bounds, to: bitmap)
            try? bitmap.representation(using: .png, properties: [:])?.write(to: directory.appending(path: "\(name).png"))
        }

        func still(_ name: String) async {
            await wait(0.6)
            write(name)
        }

        /// Lets `seconds` pass, taking frames for the video as they do.
        func wait(_ seconds: Double) async {
            let end = Date().addingTimeInterval(seconds)
            repeat {
                if recording {
                    let name = String(format: "frame-%05d", frames.count)
                    write("frames/\(name)")
                    frames.append((name, .now))
                }
                try? await Task.sleep(for: .milliseconds(70))
            } while Date() < end
        }

        /// The frames as ffmpeg's concat list, each shown as long as it was.
        /// A click at a point, measured from the top left.
        func click(_ x: CGFloat, _ y: CGFloat) async {
            let point = NSPoint(x: x, y: hosting.bounds.height - y)
            for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
                if let event = NSEvent.mouseEvent(with: type, location: point, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1) {
                    window.sendEvent(event)
                }
            }
            await wait(0.3)
        }

        func press(_ characters: String, code: UInt16) async {
            if let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil,
                                            characters: characters, charactersIgnoringModifiers: characters, isARepeat: false, keyCode: code) {
                window.sendEvent(event)
            }
            await wait(0.3)
        }

        func finish() {
            let lines = frames.indices.map { index in
                let next = index + 1 < frames.count ? frames[index + 1].at.timeIntervalSince(frames[index].at) : 1.5
                return "file 'frames/\(frames[index].name).png'\nduration \(String(format: "%.3f", next))"
            }
            try? lines.joined(separator: "\n").write(to: directory.appending(path: "frames.txt"), atomically: true, encoding: .utf8)
            window.orderOut(nil)
        }
    }

    private struct Card: View {
        var model: LauncherModel
        var body: some View {
            ZStack(alignment: .top) {
                Theme.chrome
                LauncherView(model: model, close: {}).padding(.top, 24)
            }
        }
    }

    /// A made-up text message, as a patient might send it.
    private static func screenshot() throws -> Data {
        let renderer = ImageRenderer(content: VStack(alignment: .leading, spacing: 12) {
            Text("Messages").font(.headline)
            Text("Reminder: your appointment at Lumen Health is today at 9:00 AM.").padding(12).background(Theme.selected, in: RoundedRectangle(cornerRadius: 14))
            Text("Received 9:00 AM").font(.caption).foregroundStyle(Theme.secondary)
            Text("I only got this as my appointment started!").padding(12).background(Theme.accentSoft, in: RoundedRectangle(cornerRadius: 14))
        }.foregroundStyle(Theme.primary).padding(20).frame(width: 360, alignment: .leading).background(Theme.canvas))
        renderer.scale = 2
        let image = try #require(renderer.nsImage?.tiffRepresentation.flatMap { NSBitmapImageRep(data: $0)?.representation(using: .png, properties: [:]) })
        return image
    }

    @Test(.timeLimit(.minutes(8))) func aChatInTheLauncher() async throws {
        let environment = ProcessInfo.processInfo.environment
        guard environment["PM_LIVE_API"] == "1", let path = environment["PM_CHAT_SHOTS"] else { return }
        let directory = URL(fileURLWithPath: path)
        try FileManager.default.createDirectory(at: directory.appending(path: "frames"), withIntermediateDirectories: true)
        let session = Shared.session
        await session.loadOverviewIfChanged()
        await session.loadAttention()
        let store = ChatStore.shared
        store.chats.map(\.id).forEach(store.delete)

        let model = LauncherModel()
        model.reset()
        await model.refresh()
        let stage = Stage(Card(model: model), size: CGSize(width: 728, height: 648), directory: directory)

        await stage.wait(1.2)
        await stage.still("01-launcher")
        model.tab(back: false)
        await stage.wait(0.8)
        await stage.still("02-new-chat")

        func ask(_ question: String, midway: String? = nil, waiting: String? = nil) async {
            for end in stride(from: 3, through: question.count + 2, by: 3) {
                store.drafts[model.chatID ?? ""] = String(question.prefix(end))
                await stage.wait(0.05)
            }
            await stage.wait(0.3)
            let draft = model.chatID ?? ""
            model.chatID = store.send(question, to: model.chatID, context: ChatContext.text(today: Day.today(), tasks: session.todayTasks, events: session.chatEvents, blocks: session.chatPlanBlocks))
            store.drafts[draft] = nil
            let id = model.chatID ?? ""
            var tool = waiting, words = midway
            if let name = tool { await stage.wait(0.5); await stage.still(name); tool = nil }
            while store.replying.contains(id) {
                await stage.wait(0.1)
                let parts = store.chat(id)?.messages.last?.parts ?? []
                if let name = words, (store.chat(id)?.messages.last?.text.count ?? 0) > 80 { await stage.still(name); words = nil }
                if parts.contains(where: { $0.kind == .tool && !$0.done }), !FileManager.default.fileExists(atPath: directory.appending(path: "05-searching.png").path) {
                    await stage.still("05-searching")
                }
            }
            await stage.wait(2.0)
        }

        await ask("What should I do first today, and why?", midway: "04-streaming", waiting: "03-thinking")
        await stage.still("04b-answered")
        await ask("Search the web: when do the US clocks change in spring 2027? Does that matter for the late reminders?")
        await stage.still("06-sources")
        await ask("Draft a two-line update to the client about that bug.")
        await stage.still("07-follow-up")

        // Context: something in pm by `@`, a picture and a long paste.
        for text in ["Is this the @", "Is this the @r", "Is this the @rem", "Is this the @remind"] {
            store.drafts[model.chatID ?? ""] = text
            await stage.wait(0.25)
        }
        await stage.wait(1.0)
        await stage.still("11-mention")
        await stage.press("\r", code: 36)
        await stage.wait(1.0)
        store.attach(try ChatAttachmentDraft.picture(try Self.screenshot(), name: "Patient screenshot.png"), to: model.chatID)
        await stage.wait(0.5)
        store.attach(ChatAttachmentDraft.paste((0..<14).map { "09:0\($0 % 10) reminder job: scheduled SMS for appointment \(4100 + $0) at 09:00 UTC-5 (fixed offset)" }.joined(separator: "\n")), to: model.chatID)
        await stage.wait(0.5)
        store.drafts[model.chatID ?? ""] = "Is this the same bug as what the patient and the log show?"
        await stage.wait(0.6)
        await stage.still("12-attached")
        let attached = store.pending[model.chatID ?? ""] ?? []
        let chatID = model.chatID
        model.chatID = store.send("Is this the same bug as what the patient and the log show?", to: chatID, attachments: attached)
        store.drafts[chatID ?? ""] = nil
        store.pending[chatID ?? ""] = nil
        while store.replying.contains(model.chatID ?? "") { await stage.wait(0.2) }
        await stage.wait(2)
        await stage.still("13-answer-with-links")
        // Delete asks first (the trash button in the header).
        await stage.click(619, 48)
        await stage.still("14-delete")
        await stage.press("\u{1b}", code: 53)

        // Closed and opened again: the chat is one line at the top of the list.
        model.endChat()
        await stage.wait(1.5)
        await stage.still("08-launcher-with-chat")
        stage.finish()

        // Dark, the finished chat.
        let dark = LauncherModel()
        dark.reset()
        dark.startChat(store.chats.first?.id)
        let night = Stage(Card(model: dark), size: CGSize(width: 728, height: 648), directory: directory, dark: true)
        night.recording = false
        await night.wait(2)
        await night.still("09-dark")
        night.window.orderOut(nil)

        let router = Shared.router
        router.show(.chats)
        let page = Stage(SidebarSplit(isSidebarHidden: false) { Sidebar() } page: { Detail() }.background(Theme.chrome), size: CGSize(width: 1280, height: 800), directory: directory)
        page.recording = false
        await page.wait(3)
        await page.still("10-chats-page")
        page.window.orderOut(nil)
        router.show(.today)
    }
}
#endif
