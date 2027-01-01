import SDCUpdate
import SwiftUI
#if os(iOS)
import WidgetKit
#endif
import SeferUI
import SeferBrand
import Testing
@testable import PM

#if os(macOS)
/// A window for drawing a view in that is never on your screen and never takes the keyboard: macOS would pull a titled window back onto a
/// display, so that is turned off, and it says it is the key window so its controls are drawn as in the window you are using.
private final class OffScreenWindow: NSWindow {
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
    override var isKeyWindow: Bool { true }
    override var isMainWindow: Bool { true }
}

private final class OffScreenPanel: NSPanel {
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
    override var isKeyWindow: Bool { true }
}

private extension NSWindow {
    /// Orders the window in, far from every display. Never `makeKeyAndOrderFront` or `NSApp.activate()` in a test.
    func showOffScreen() {
        setFrameOrigin(NSPoint(x: -20000, y: -20000))
        orderFrontRegardless()
    }
}
#endif

/// Draws a few views to PNG files so the look can be checked without a screen: `TEST_RUNNER_PM_SNAPSHOTS=/some/dir make test`.
struct SnapshotTests {
    @MainActor
    private func render<V: View>(_ view: V, name: String, dark: Bool, size: CGSize) {
        guard let directory = ProcessInfo.processInfo.environment["PM_SNAPSHOTS"] else { return }
        let framed = view
            .frame(width: size.width, height: size.height, alignment: .topLeading)
            .background(Theme.canvas)
            .environment(\.colorScheme, dark ? .dark : .light)
            .environment(Shared.session)
            .environment(Shared.router)
            .brandTheme(.pm)
        let renderer = ImageRenderer(content: framed)
        renderer.scale = 2
        renderer.isOpaque = true
        #if os(macOS)
        guard let image = renderer.nsImage, let tiff = image.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else { return }
        #else
        guard let png = renderer.uiImage?.pngData() else { return }
        #endif
        try? png.write(to: URL(fileURLWithPath: directory).appending(path: "\(name)-\(dark ? "dark" : "light").png"))
    }

    /// Like `render`, but draws the view in a real (off-screen) window, which is how a `Form`, a `ScrollView` and the system's buttons
    /// are drawn as they are on screen. The Mac only: the image renderer leaves those blank.
    #if os(macOS)
    @MainActor
    private func renderInWindow<V: View>(_ view: V, name: String, dark: Bool, size: CGSize, session: AppSession = Shared.session) async {
        guard let directory = ProcessInfo.processInfo.environment["PM_SNAPSHOTS"] else { return }
        let hosting = NSHostingView(rootView: view.frame(width: size.width, height: size.height).background(Theme.canvas)
            .environment(session).environment(Shared.router).brandTheme(.pm))
        let window = OffScreenWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled], backing: .buffered, defer: false)
        window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        window.contentView = hosting
        window.showOffScreen()
        for _ in 0..<6 {
            try? await Task.sleep(for: .milliseconds(100))
            hosting.layoutSubtreeIfNeeded()
        }
        guard let bitmap = hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds) else { return }
        hosting.cacheDisplay(in: hosting.bounds, to: bitmap)
        try? bitmap.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: directory).appending(path: "\(name)-\(dark ? "dark" : "light").png"))
        window.orderOut(nil)
    }
    /// Draws the view in a real window with its toolbar, and the window's title bar in the picture (the Mac only).
    @MainActor
    private func renderToolbarWindow<V: View>(_ view: V, name: String, dark: Bool, size: CGSize) async {
        guard let directory = ProcessInfo.processInfo.environment["PM_SNAPSHOTS"] else { return }
        let controller = NSHostingController(rootView: view.background(Theme.canvas).environment(Shared.session).environment(Shared.router).brandTheme(.pm))
        let window = OffScreenWindow(contentViewController: controller)
        window.styleMask = [.titled, .fullSizeContentView]
        window.titleVisibility = .hidden
        window.toolbarStyle = .unified
        window.setContentSize(size)
        window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        window.showOffScreen()
        for _ in 0..<8 {
            try? await Task.sleep(for: .milliseconds(100))
            window.contentView?.layoutSubtreeIfNeeded()
        }
        guard let frame = window.contentView?.superview, let bitmap = frame.bitmapImageRepForCachingDisplay(in: frame.bounds) else { return }
        frame.cacheDisplay(in: frame.bounds, to: bitmap)
        try? bitmap.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: directory).appending(path: "\(name)-\(dark ? "dark" : "light").png"))
        window.orderOut(nil)
    }
    #endif

    /// The Waiting-on sweep with made-up waiting tasks (handed to the page, so no server is asked).
    @Test @MainActor func waitingSweep() async throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        func waiting(_ id: Int, _ title: String, who: String, client: String, project: String, followUp: Int, since: Int) throws -> PMTask {
            let json = #"{"id":\#(id),"title":"\#(title)","source":"linear","focus":false,"state":"open","hold":"waiting","hold_note":"\#(who)","hold_since":"\#(ISO8601DateFormatter().string(from: Date().addingTimeInterval(Double(-since) * 86400)))","follow_up_on":"\#(Day.adding(-followUp, to: Day.today()))","client_name":"\#(client)","project_name":"\#(project)"}"#
            return try decoder.decode(PMTask.self, from: Data(json.utf8))
        }
        let tasks = [
            try waiting(1, "Signed contract for the site rebuild", who: "Dana at Acme", client: "Acme Co", project: "Site rebuild", followUp: 7, since: 14),
            try waiting(2, "Logo files in vector format", who: "Sam from Globex", client: "Globex", project: "Brand refresh", followUp: 1, since: 6)
        ]
        #if os(macOS)
        for dark in [false, true] { await renderInWindow(WaitingSweepScreen(tasks: tasks), name: "sweep", dark: dark, size: CGSize(width: 760, height: 560)) }
        await renderInWindow(WaitingSweepScreen(tasks: tasks), name: "sweep-phone", dark: false, size: CGSize(width: 390, height: 760))
        #else
        for dark in [false, true] { render(WaitingSweepScreen(tasks: tasks), name: "sweep-phone", dark: dark, size: CGSize(width: 390, height: 700)) }
        #endif
    }

    /// The list of every saved view, with its counts (SDC-345), with made-up views on a session of its own.
    @Test @MainActor func drawsTheTaskViews() async {
        let session = AppSession()
        session.savedViews = [SavedTaskView(id: "a", name: "Overdue", filters: ["due": "overdue"]),
                              SavedTaskView(id: "b", name: "Urgent this week", filters: [:], hideWhenEmpty: true),
                              SavedTaskView(id: "c", name: "Waiting on others", filters: ["state": "waiting"], hideWhenEmpty: true)]
        session.viewCounts = ["a": 3, "b": 0, "c": 2]
        #if os(macOS)
        await renderInWindow(TaskViewsScreen(), name: "views", dark: false, size: CGSize(width: 760, height: 320), session: session)
        await renderInWindow(TaskViewsScreen(), name: "views-phone", dark: false, size: CGSize(width: 390, height: 420), session: session)
        #endif
    }

    #if os(macOS)
    @Test @MainActor func badgeSettings() async {
        let view = Form { BadgeSection() }.formStyle(.grouped)
        await renderInWindow(view, name: "badge-settings", dark: false, size: CGSize(width: 590, height: 200))
        await renderInWindow(view, name: "badge-settings", dark: true, size: CGSize(width: 590, height: 200))
    }
    #endif

    /// A conversation's messages with their attached files (SDC-336), the earlier one folded.
    @Test @MainActor func emailAttachments() async throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let messages = try decoder.decode([EmailMessage].self, from: Data("""
        [{"id": "1", "from_name": "Dana Lee", "from_email": "dana@example.com", "sent": false, "at": "2026-12-22T15:00:00Z", "text": "Here is the first draft of the menu.",
          "attachments": [{"filename": "menu-draft.pdf", "size": 120000}], "url": "https://mail.google.com/mail/#all/t1", "opens_in": "web"},
         {"id": "2", "from_name": "Dana Lee", "from_email": "dana@example.com", "sent": false, "at": "2026-12-23T16:30:00Z", "text": "And the revised files, with the photos we talked about.",
          "attachments": [{"filename": "menu-v2.pdf", "size": 245000}, {"filename": "dining-room.jpg", "size": 2400000}, {"filename": "Winter specials and holiday hours 2026 (final, approved).docx", "size": 48000}],
          "url": "https://mail.google.com/mail/#all/t1", "opens_in": "web"}]
        """.utf8))
        let view = VStack(alignment: .leading, spacing: 8) {
            EmailMessageView(message: messages[0], open: false)
            EmailMessageView(message: messages[1], open: true)
        }.padding(16)
        #if os(macOS)
        for dark in [false, true] { await renderInWindow(view, name: "email-attachments", dark: dark, size: CGSize(width: 640, height: 320)) }
        #else
        for dark in [false, true] { render(view, name: "email-attachments-phone", dark: dark, size: CGSize(width: 390, height: 380)) }
        #endif
    }

    @Test @MainActor func permissionsSettings() async {
        let form = Form { PermissionsSection() }.formStyle(.grouped)
        #if os(macOS)
        for dark in [false, true] { await renderInWindow(form, name: "permissions", dark: dark, size: CGSize(width: 560, height: 420)) }
        #else
        for dark in [false, true] { render(form, name: "permissions-phone", dark: dark, size: CGSize(width: 390, height: 300)) }
        #endif
    }

    /// The launcher and the New task window as they float (borderless, no background of their own), drawn over a grey so the corners show (the Mac only).
    #if os(macOS)
    @MainActor
    private func renderFloating<V: View>(_ view: V, name: String, dark: Bool, size: CGSize) async {
        guard let directory = ProcessInfo.processInfo.environment["PM_SNAPSHOTS"] else { return }
        let hosting = NSHostingView(rootView: view.environment(Shared.session).environment(Shared.router).brandTheme(.pm))
        let window = OffScreenPanel(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel, .fullSizeContentView], backing: .buffered, defer: false)
        window.isOpaque = false
        window.backgroundColor = .clear
        window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        window.contentView = hosting
        window.showOffScreen()
        for _ in 0..<6 {
            try? await Task.sleep(for: .milliseconds(100))
            hosting.layoutSubtreeIfNeeded()
        }
        guard let bitmap = hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds) else { return }
        hosting.cacheDisplay(in: hosting.bounds, to: bitmap)
        let image = NSImage(size: NSSize(width: size.width + 40, height: size.height + 40))
        image.lockFocus()
        (dark ? NSColor(white: 0.35, alpha: 1) : NSColor(white: 0.62, alpha: 1)).setFill()
        NSRect(x: 0, y: 0, width: size.width + 40, height: size.height + 40).fill()
        NSImage(cgImage: bitmap.cgImage!, size: size).draw(at: NSPoint(x: 20, y: 20), from: .zero, operation: .sourceOver, fraction: 1)
        image.unlockFocus()
        if let tiff = image.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) {
            try? png.write(to: URL(fileURLWithPath: directory).appending(path: "\(name)-\(dark ? "dark" : "light").png"))
        }
        window.orderOut(nil)
    }
    #endif

    @MainActor @Test func drawsTheFloatingWindows() async {
        #if os(macOS)
        for dark in [false, true] {
            await renderFloating(LauncherView(model: LauncherModel(), close: {}), name: "floating-launcher", dark: dark, size: CGSize(width: 680, height: 460))
            await renderFloating(NewTaskView(prefillTitle: "Follow up on the kickoff", onClose: {}), name: "floating-new-task", dark: dark, size: CGSize(width: 620, height: 340))
        }
        #endif
    }

    /// New task opened from selected text offers "Detect Tasks"; what AI proposed is then reviewed like a note's tasks (the Mac only).
    @Test @MainActor func newTaskFromSelectedText() async {
        #if os(macOS)
        let text = "- Call Dana about the invoice\n- Send the revised quote by Friday\n- Book the venue for the kickoff"
        let form = NewTaskView(prefill: text, prefillTitle: "Follow up on the kickoff")
        let proposed = NoteTasksView(tasks: [.init(title: "Call Dana about the invoice", body: nil), .init(title: "Send the revised quote by Friday", body: "Dana wants it before the kickoff."), .init(title: "Book the venue for the kickoff", body: nil)], projectId: nil, onCreated: { _ in })
        for dark in [false, true] {
            await renderInWindow(form, name: "new-task-from-text", dark: dark, size: CGSize(width: 620, height: 340))
            await renderInWindow(proposed, name: "tasks-from-text", dark: dark, size: CGSize(width: 560, height: 560))
        }
        #endif
    }

    /// The due date chip's list: the app's own month (as the plan's), not the system's graphical date picker (the Mac only).
    @Test @MainActor func dueDatePicker() async {
        #if os(macOS)
        let list = DueDateChip(hasDue: .constant(true), due: .constant(Day.date("2026-12-18") ?? Date())).picker
            .background(Theme.raised).clipShape(RoundedRectangle(cornerRadius: DropdownShape.panelRadius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: DropdownShape.panelRadius, style: .continuous).strokeBorder(Theme.divider, lineWidth: 1)).padding(16)
        for dark in [false, true] { await renderInWindow(list, name: "due-date-picker", dark: dark, size: CGSize(width: 320, height: 380)) }
        #endif
    }

    /// Settings → Apps and Agents, with where pm's repository is (SDC-239).
    @Test @MainActor func appsAndAgentsSettings() async {
        Shared.session.updateRepo = "/Users/you/sites/pm"
        defer { Shared.session.updateRepo = nil }
        let form = Form { AgentAppSection() }.formStyle(.grouped)
        #if os(macOS)
        for dark in [false, true] { await renderInWindow(form, name: "apps-and-agents", dark: dark, size: CGSize(width: 620, height: 520)) }
        #else
        for dark in [false, true] { render(form, name: "apps-and-agents-phone", dark: dark, size: CGSize(width: 390, height: 640)) }
        #endif
    }

    /// The split button of the Agents section, quiet (an agent is already on the task) and filled: one rule between the halves, not two.
    @Test @MainActor func agentSplitButton() async {
        func button(_ prominent: Bool) -> some View {
            AgentSplitButton(title: "Code", icon: "rocket", help: "", prominent: prominent, groups: [[.init(id: "a", title: "Research", icon: "search") {}]]) {}
        }
        let both = HStack(spacing: 24) { button(false); button(true) }.padding(20)
        #if os(macOS)
        for dark in [false, true] { await renderInWindow(both, name: "agent-split-button", dark: dark, size: CGSize(width: 260, height: 70)) }
        #else
        for dark in [false, true] { render(both, name: "agent-split-button", dark: dark, size: CGSize(width: 260, height: 70)) }
        #endif
    }

    /// Needs Me's Decision mode (SDC-241): one item of what is waiting on you, with what to decide about it.
    @Test @MainActor func decisionMode() async throws {
        let json = ##"""
        {"count":3,"sections":[
          {"key":"agents","title":"Agents waiting on you","items":[{"kind":"task","key":"task:1","task":{"id":1,"title":"Crash on launch with iOS 18.2","source":"linear","state":"open","focus":false,"priority":"urgent","due_date":"2026-12-15","client_name":"Northwind","project_name":"Mobile app","thread_status":"needs_you","thread_link":"https://t3.example.com/threads/env/t2","project_repo_path":"/tmp/app"}}]},
          {"key":"reviews","title":"Review requested","items":[{"kind":"review_request","key":"review:acme/site#31","request":{"repo":"acme/site","number":31,"title":"Add the new footer and legal links","url":"https://github.com/acme/site/pull/31","author":"dana"}}]},
          {"key":"assigned","title":"Assigned to you","items":[{"kind":"task","key":"task:2","task":{"id":2,"title":"Push notifications opt-in copy","source":"linear","state":"open","focus":false,"client_name":"Northwind","project_name":"Mobile app","assigned_by":"Dana","assigned_at":"2026-12-16T10:00:00Z"}}]}
        ]}
        """##
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let attention = try decoder.decode(Attention.self, from: Data(json.utf8))
        #if os(macOS)
        for dark in [false, true] {
            await renderInWindow(DecisionView(attention: attention), name: "decision-mode", dark: dark, size: CGSize(width: 480, height: 440))
            await renderInWindow(DecisionView(attention: attention), name: "decision-mode-phone", dark: dark, size: CGSize(width: 390, height: 560))
        }
        // On the Mac it is a card over the dimmed page, not a sheet, so the window stays resizable.
        Shared.session.attention = attention
        Shared.session.deciding = true
        await renderInWindow(Color.clear.decisionSheet(), name: "decision-mode-window", dark: false, size: CGSize(width: 1100, height: 700))
        Shared.session.deciding = false
        #else
        for dark in [false, true] { render(DecisionView(attention: attention), name: "decision-mode-phone", dark: dark, size: CGSize(width: 390, height: 560)) }
        #endif
    }

    /// The Tonight queue: a run to read on Decide's card, and "Run tonight". The pictures come from `PM_SNAPSHOT_PICTURES` (addresses, by
    /// commas), else they are drawn as missing.
    @Test @MainActor func overnight() async throws {
        let pictures = (ProcessInfo.processInfo.environment["PM_SNAPSHOT_PICTURES"] ?? "").split(separator: ",").map(String.init)
        let alts = ["Before: invoices page", "After: invoices page", "After: invoices page, phone width"]
        let images = pictures.enumerated().map { #"{"url":"\#($0.element)","alt":"\#(alts[$0.offset % alts.count])"}"# }.joined(separator: ",")
        let json = ##"""
        {"count":1,"sections":[{"key":"overnight","title":"Overnight","items":[{"kind":"task","key":"task:1",
          "task":{"id":1,"title":"Invoices page: download as PDF","source":"clickup","state":"open","focus":false,"client_name":"Lumen Health","project_name":"Patient portal"},
          "overnight":{"id":1,"task_id":1,"action":"coding","status":"ready","held":true,"report":{"thread_id":"t","screens":true,"images":[\##(images)],
            "text":"Changed:\n- Each invoice has a **Download PDF** button\n\nDecided on my own:\n- One file per invoice\n\nNot checked:\n- Printing on paper"}}}]}]}
        """##
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let attention = try decoder.decode(Attention.self, from: Data(json.utf8))
        let run = try #require(attention.sections.first?.items.first?.overnight)
        #expect(run.offersPullRequest)
        #expect(!run.offersComment(source: "clickup"))
        #expect(run.line == "Ready to review")
        let item = try #require(DecisionQueue(attention: attention).front)
        #expect(NeedsMeGroup(section: item.section) == .overnight)
        #if os(macOS)
        let task = try #require(attention.tasks.first)
        for dark in [false, true] {
            await renderInWindow(DecisionCard(item: item) {}.environment(\.choiceCard, ChoiceCardStyle(keys: false)), name: "overnight-card", dark: dark, size: CGSize(width: 660, height: 700))
            await renderInWindow(DecisionCard(item: item) {}.environment(\.choiceCard, ChoiceCardStyle(sheet: true, full: true, keys: false)), name: "overnight-card-phone", dark: dark, size: CGSize(width: 390, height: 844))
            await renderInWindow(TonightSheet(task: task), name: "overnight-sheet", dark: dark, size: CGSize(width: 440, height: 360))
        }
        #endif
    }

    /// Today by the clock, across and down.
    @Test @MainActor func dayBoard() async throws {
        let json = #"""
        {"day":"2026-12-14","today":"2026-12-14","now":"2026-12-14T13:25","ai":[
          {"task_id":1,"title":"Invoices page: download as PDF","key":"a","label":"Code","state":"waiting","overnight":true,"start":"2026-12-14T04:20","end":"2026-12-14T06:20"},
          {"task_id":2,"title":"Let patients move an appointment","key":"b","label":"Code","state":"ran","overnight":false,"start":"2026-12-14T09:30","end":"2026-12-14T10:50"},
          {"task_id":3,"title":"Case study layout","key":"c","label":"Code","state":"waiting","overnight":false,"start":"2026-12-14T10:10","end":"2026-12-14T11:20"},
          {"task_id":4,"title":"2027 content calendar","key":"d","label":"Code","state":"running","overnight":false,"start":"2026-12-14T12:25","end":null}],
         "others":[{"task_id":5,"title":"Replace the hero photo","who":"Jamie","late":true}],
         "tonight":[{"id":3,"task_id":6,"title":"Show stock levels on the product page","status":"queued"}],
         "results":[{"id":1,"task_id":1,"title":"Invoices page: download as PDF","status":"ready"}]}
        """#
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let board = try decoder.decode(DayBoardData.self, from: Data(json.utf8))
        let agents = DayBoard.agents(board.day, bars: board.ai, now: board.now)
        #expect(agents.last?.end == 13 * 60 + 25)
        let axis = DayBoard.axis(own: [], agents: agents, workStart: "09:00", workEnd: "17:00", now: 13 * 60 + 25)
        #expect(axis.from == 540 && axis.to == 1020)
        let cut = DayBoard.cut(agents, at: axis.from)
        // The 4am run is the queue's result, listed once.
        #expect(cut.earlier.map(\.id) == ["a"])
        #expect(DayBoard.overnight(board.results, earlier: cut.earlier).map(\.id) == ["r1"])
        #expect(DayBoard.placed(cut.later).map(\.lanes) == [2, 2, 1])
        #if os(macOS)
        let events = [CalendarEvent(key: "l", title: "Lunch", allDay: false, days: [board.day], startLocal: "2026-12-14T12:00", endLocal: "2026-12-14T13:00"),
                      CalendarEvent(key: "h", title: "Harbor & Pine weekly", allDay: false, days: [board.day], startLocal: "2026-12-14T14:00", endLocal: "2026-12-14T14:30")]
        for dark in [false, true] {
            await renderInWindow(DayBoardView(board: board, events: events), name: "day-board", dark: dark, size: CGSize(width: 900, height: 620))
        }
        await renderInWindow(ScrollView { DayBoardView(board: board, events: events) }, name: "day-board-phone", dark: false, size: CGSize(width: 390, height: 1060))
        #endif
    }

    /// The AI's answer to a research, as Decide's card shows it (SDC-312): the context, what you asked and all it said.
    @Test @MainActor func agentResponse() async throws {
        let json = ##"""
        {"id":3,"title":"Compare booking tools for the clinic","source":"clickup","state":"active","focus":false,"hold":"in_review","client_name":"Lumen Health","project_name":"Booking app",
         "body":"The clinic wants online booking with reminders. Compare three tools on price and calendar sync.",
         "agent_response":{"action":"research","reply":true,"asked":"Which of these handles two clinicians?","url":"https://example.com/clickup/3","finished_at":"2026-12-22T09:00:00.000Z",
          "text":"**Acuity** handles both clinicians on the cheapest plan that syncs calendars.\n\n| Tool | Clinicians | Monthly |\n| --- | --- | --- |\n| Acuity | 6 | $34 |\n| SimplyBook | 2 | $30 |\n| Calendly | per seat | $24 |\n\n- Reminders by text cost extra in all three.\n- I assumed US pricing."}}
        """##
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let detail = try decoder.decode(TaskDetail.self, from: Data(json.utf8))
        let response = try #require(detail.agentResponse)
        #expect(response.headline == "The AI replied")
        #expect(response.asked == "Which of these handles two clinicians?")
        let card = VStack(alignment: .leading, spacing: 16) {
            CardHeading(reason: "Agent responded", title: detail.task.title, priority: nil, openHelp: "Open the task", open: {}) { Chip("Lumen Health"); Chip("Booking app") }
            AgentResponseView(response: response, task: detail.task, context: detail.task.body ?? "")
            AgentReplyView(task: detail.task, sent: {})
            ActionGrid(actions: [DecisionAction(title: "Reply", icon: "reply") {}, DecisionAction(title: "Mark done", icon: "check") {}])
        }.padding(18).frame(maxHeight: .infinity, alignment: .top)
        #if os(macOS)
        for dark in [false, true] {
            await renderInWindow(card, name: "decision-agent-response", dark: dark, size: CGSize(width: 640, height: 720))
            await renderInWindow(card, name: "decision-agent-response-phone", dark: dark, size: CGSize(width: 390, height: 820))
        }
        #else
        for dark in [false, true] { render(card, name: "decision-agent-response-phone", dark: dark, size: CGSize(width: 390, height: 820)) }
        #endif
    }

    /// A card with no answer from the AI shows the start of the description (SDC-351).
    @Test @MainActor func descriptionExcerpt() async throws {
        let card = VStack(alignment: .leading, spacing: 16) {
            CardHeading(reason: "Snooze ended", title: "Compare e-signature tools for the consent step", priority: nil, openHelp: "Open the task", open: {}) { Chip("Lumen Health"); Chip("Intake forms") }
            DescriptionExcerpt(text: "The consent step needs a signature a patient can give on a phone.\n\n- Compare a few tools on **price**\n- Say what each keeps\n- Check the wording with the clinic\n- List what a patient has to type\n- Note where the records are held")
            ActionGrid(actions: [DecisionAction(title: "Mark done", icon: "check") {}, DecisionAction(title: "Snooze", icon: "moon") {}])
        }.padding(18).frame(maxHeight: .infinity, alignment: .top)
        #if os(macOS)
        for dark in [false, true] { await renderInWindow(card, name: "decision-excerpt", dark: dark, size: CGSize(width: 640, height: 380)) }
        #else
        for dark in [false, true] { render(card, name: "decision-excerpt-phone", dark: dark, size: CGSize(width: 390, height: 420)) }
        #endif
    }

    /// A finished task keeps the answer but takes no reply.
    @Test func finishedTaskAnswerTakesNoReply() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let finished = try decoder.decode(AgentResponse.self, from: Data(#"{"action":"research","text":"Done.","can_reply":false}"#.utf8))
        let older = try decoder.decode(AgentResponse.self, from: Data(#"{"action":"research","text":"Done."}"#.utf8))
        #expect(!finished.replyable)
        #expect(older.replyable)
    }

    @Test @MainActor func appearanceSettings() async {
        let form = Form { AppearanceSection(); TaskPreviewSection() }.formStyle(.grouped)
        #if os(macOS)
        for dark in [false, true] { await renderInWindow(form, name: "appearance", dark: dark, size: CGSize(width: 620, height: 700)) }
        #else
        for dark in [false, true] { render(form, name: "appearance-phone", dark: dark, size: CGSize(width: 390, height: 700)) }
        #endif
    }

    /// The pull request pane, as the Mac and iPad draw it beside the page and the iPhone in a sheet.
    @Test @MainActor func pullRequestPane() async throws {
        let json = ##"""
        {"number":9,"title":"Fix the footer on phones","url":"https://github.com/acme/site/pull/9","draft":false,"state":"open","author":"rob","head_ref":"SDC-1-fix-footer","base_ref":"main",
         "created_at":"2026-12-13T10:00:00.000Z","additions":128,"deletions":34,"changed_files":6,"commit_count":4,"labels":["bug","mobile"],
         "body":"Fixes #1.\n\n- The footer links wrap instead of overflowing at 390 px.\n- Padding follows the safe area on iPhone.",
         "reviewers":[{"name":"sam","state":"changes_requested"},{"name":"kim","state":"approved"},{"name":"lee","state":"requested"}],
         "checks":[{"name":"lint","state":"passing","url":null,"suite_id":1},{"name":"web tests","state":"failing","url":"https://example.com/web","suite_id":2},{"name":"e2e (phone)","state":"pending","url":null,"suite_id":3}],
         "threads":[{"path":"web/components/Footer.js","line":42,"outdated":false,"comments":[{"author":"sam","body":"This still overflows on a 320 px screen, can the links stack?"}]}],
         "pr_checks":"failing","pr_review":"changes_requested","pr_mergeable":"mergeable","pr_threads":1}
        """##
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let details = try decoder.decode(PullRequestDetails.self, from: Data(json.utf8))
        let pane = PullRequestBody(details: details, address: details.url)
        // The Mac only: the image renderer leaves a ScrollView blank.
        #if os(macOS)
        for dark in [false, true] { await renderInWindow(pane, name: "pull-request", dark: dark, size: CGSize(width: 400, height: 860)) }
        #endif
    }

    @Test @MainActor func toastCard() {
        let card = BannerCard(kind: .success, text: "Created Fix checkout redirect", action: BannerAction(label: "Open") {}, dismiss: {}).padding(24)
        for dark in [false, true] { render(card, name: "toast", dark: dark, size: CGSize(width: 420, height: 100)) }
    }

    #if !os(macOS)
    /// Draws in a window of the simulator's own, for controls `ImageRenderer` leaves a placeholder for (a progress bar).
    @MainActor private func renderInPhoneWindow<V: View>(_ view: V, name: String, dark: Bool, size: CGSize) async {
        guard let directory = ProcessInfo.processInfo.environment["PM_SNAPSHOTS"],
              let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else { return }
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(origin: .zero, size: size)
        window.overrideUserInterfaceStyle = dark ? .dark : .light
        window.rootViewController = UIHostingController(rootView: view.frame(width: size.width, height: size.height).background(Theme.canvas)
            .ignoresSafeArea().environment(Shared.session).environment(Shared.router).brandTheme(.pm))
        window.isHidden = false
        try? await Task.sleep(for: .milliseconds(600))
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        try? image.pngData()?.write(to: URL(fileURLWithPath: directory).appending(path: "\(name)-\(dark ? "dark" : "light").png"))
        window.isHidden = true
    }
    #endif

    #if os(iOS)
    /// The Needs Me widget at the sizes of a 402 pt phone, with items, with reasons, with nothing and before the app has been read.
    @MainActor @Test func drawsTheNeedsMeWidget() {
        func widget(_ family: WidgetFamily, _ snapshot: WidgetSnapshot?, _ style: NeedsMeStyle = .items) -> some View {
            let size: CGSize = switch family {
            case .systemSmall: CGSize(width: 170, height: 170)
            case .systemMedium: CGSize(width: 364, height: 170)
            case .systemLarge: CGSize(width: 364, height: 382)
            case .accessoryCircular: CGSize(width: 76, height: 76)
            case .accessoryInline: CGSize(width: 240, height: 24)
            default: CGSize(width: 172, height: 76)
            }
            let home = [.systemSmall, .systemMedium, .systemLarge].contains(family)
            return NeedsMeWidgetView(snapshot: snapshot, family: family, style: style)
                .padding(home ? 16 : 0)
                .frame(width: size.width, height: size.height)
                .background(Theme.canvas, in: RoundedRectangle(cornerRadius: home ? 24 : 10))
        }
        var quiet = WidgetSnapshot.sample
        quiet.needsMe = WidgetSnapshot.NeedsMe(count: 0, reasons: [], items: [])
        let sheets: [(String, AnyView)] = [
            ("needs-me-items", AnyView(VStack(spacing: 14) {
                HStack(spacing: 24) { widget(.systemSmall, .sample); widget(.systemSmall, .sample, .reasons) }
                widget(.systemMedium, .sample)
                widget(.systemLarge, .sample)
            })),
            ("needs-me-reasons-and-empty", AnyView(VStack(spacing: 14) {
                widget(.systemMedium, .sample, .reasons)
                HStack(spacing: 24) { widget(.systemSmall, quiet); widget(.systemSmall, nil) }
                widget(.systemMedium, quiet)
                widget(.systemLarge, quiet)
            })),
            ("needs-me-lock-screen", AnyView(VStack(spacing: 14) {
                ForEach(Array([WidgetSnapshot.sample, quiet].enumerated()), id: \.offset) { _, snapshot in
                    widget(.accessoryInline, snapshot)
                    HStack(spacing: 14) { widget(.accessoryCircular, snapshot); widget(.accessoryRectangular, snapshot) }
                }
            }))
        ]
        for (name, sheet) in sheets {
            let height: CGFloat = name == "needs-me-lock-screen" ? 300 : name == "needs-me-items" ? 860 : 1160
            let page = sheet.frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.gray.opacity(0.35))
            for dark in [false, true] { render(page.environment(\.colorScheme, dark ? .dark : .light), name: name, dark: dark, size: CGSize(width: 402, height: height)) }
        }
    }
    #endif

    /// The line at the bottom of the sidebar (More on the iPhone): behind, a development build, up to date, and an update under way.
    @MainActor @Test func drawsTheUpdateLines() async {
        func updater(_ running: String, latest: String?) -> AppUpdater {
            let updater = AppUpdater(name: "PM", backend: nil, running: running)
            updater.found(latest.map { Release(version: $0) })
            return updater
        }
        let page = VStack(alignment: .leading, spacing: 4) {
            SyncStatusButton().padding(.horizontal, 8)
            UpdateStatusLine(updater("2026.12.090", latest: "2026.12.092")).padding(.horizontal, 4)
            UpdateStatusLine(updater("dev-1a2b3c4", latest: "2026.12.092")).padding(.horizontal, 4)
            UpdateStatusLine(updater("2026.12.092", latest: "2026.12.092")).padding(.horizontal, 4)
            StepProgressBar("Building PM…", fraction: 0.45).padding(.horizontal, 14)
        }
        .padding(.vertical, 8).frame(width: 240).background(Theme.sidebar)
        for dark in [false, true] {
            #if os(macOS)
            await renderInWindow(page, name: "update-lines", dark: dark, size: CGSize(width: 240, height: 180))
            #else
            await renderInPhoneWindow(page, name: "update-lines-phone", dark: dark, size: CGSize(width: 390, height: 220))
            #endif
        }
    }

    private var tasks: [PMTask] {
        [
            PMTask(id: 1, title: "Review the deploy automations before Dana leaves", source: "clickup", state: "active", priority: "high", dueDate: "2026-12-08", focus: true, clientName: "Initech", clientColor: "#30443f", projectName: "Site Redesign"),
            PMTask(id: 2, title: "Search plugin", source: "linear", state: "active", priority: "urgent", dueDate: "2026-12-10", focus: false, clientName: "Umbrella", clientColor: "#019eff", projectName: "Internal Tools"),
            PMTask(id: 3, title: "Move DNS to the new registrar", source: "github", state: "open", plannedFor: "2026-12-09", focus: false, clientName: "Globex", clientColor: "#c0392b"),
            PMTask(id: 4, title: "Fix checkout redirect (#412)", source: "github", state: "open", priority: "medium", focus: false, clientName: "Hooli", clientColor: "#8e44ad", projectName: "Promo Site"),
            PMTask(id: 5, title: "Write the launch checklist", source: "github", state: "done", focus: false, clientName: "Globex", clientColor: "#c0392b")
        ]
    }

    private struct ColorFieldDemo: View {
        @State var hex: String
        var body: some View { ColorField(hex: $hex) }
    }

    @MainActor @Test func drawsADraftingPlanWithItsPlanningOverlay() throws {
        let json = #"""
        {"id":3,"kind":"day","by":"task","start_date":"2026-12-09","end_date":"2026-12-09","status":"drafting","source":"rules","summary":"2 blocks","note":null,"revision":1,
         "settings":{"work_start":"08:30","work_end":"16:30"},
         "blocks":[{"id":"b1","task_id":7,"title":"Fix the footer","start_local":"2026-12-09T08:30","end_local":"2026-12-09T09:30","minutes":60,"reason":"overdue","on_calendar":false},
                   {"id":"b2","task_id":8,"title":"Write the launch copy","start_local":"2026-12-09T13:00","end_local":"2026-12-09T14:00","minutes":60,"reason":"planned for today","on_calendar":false}],
         "deferred":[],"days":[{"day":"2026-12-09","events":[{"id":"e1","title":"Call with Globex","start_local":"2026-12-09T10:00","end_local":"2026-12-09T11:00","busy":true,"all_day":false}]}],
         "candidates":[],"problems":[],"device_request":{"system":"s","prompt":"p"}}
        """#
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let plan = try decoder.decode(Plan.self, from: Data(json.utf8))
        for dark in [true, false] {
            render(PlanBody(plan: plan, onChange: { _ in }, onDiscard: {}).padding(16), name: "plan-drafting", dark: dark, size: CGSize(width: 900, height: 700))
        }
    }

    #if os(macOS)
    /// A proposed plan as it is on the Mac: the header's buttons (each with its icon), the hints, and the calendar with its blocks' edge grips.
    /// Scope a Project, at the review: the new project's card, the milestones, and the tasks under them with their estimates and dates.
    @MainActor @Test func drawsTheScopeReview() async throws {
        let json = #"""
        {"project":{"name":"Marketing site","description":"A new site for Initech, with the pricing pages and a blog.","target_date":"2030-03-29"},
         "milestones":[{"name":"Design signed off","date":"2030-02-14"},{"name":"Launch","date":"2030-03-29"}],
         "tasks":[{"title":"Wireframe the home and pricing pages","body":"Three layouts for **home**, and one for pricing.","estimate_minutes":120,"due_date":"2030-02-07","milestone":"Design signed off"},
                  {"title":"Collect brand assets from Initech","body":"Logo files, fonts and photos.","estimate_minutes":45,"due_date":"2030-02-01","milestone":"Design signed off"},
                  {"title":"Build the blog templates","body":"","estimate_minutes":240,"due_date":"2030-03-15","milestone":"Launch"},
                  {"title":"Point the domain at the new site","body":"","estimate_minutes":15,"due_date":null,"milestone":null}]}
        """#
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let drafts = ScopeDrafts(try decoder.decode(ScopeAnswer.Proposal.self, from: Data(json.utf8)))
        for dark in [true, false] {
            await renderInWindow(ScopeProjectScreen(preview: drafts), name: "scope-review", dark: dark, size: CGSize(width: 900, height: 1500))
        }
    }

    @MainActor @Test func drawsAProposedPlan() async throws {
        let json = #"""
        {"id":3,"kind":"day","by":"task","start_date":"2026-12-14","end_date":"2026-12-14","status":"proposed","source":"rules","summary":"3 blocks, 3h of work.","note":null,"revision":1,
         "settings":{"work_start":"08:30","work_end":"16:30"},
         "blocks":[{"id":"b1","task_id":7,"title":"Fix the footer","start_local":"2026-12-14T08:30","end_local":"2026-12-14T09:30","minutes":60,"reason":"overdue","on_calendar":false,"pinned":true},
                   {"id":"b2","task_id":8,"title":"Write the launch copy","start_local":"2026-12-14T13:00","end_local":"2026-12-14T14:15","minutes":75,"reason":"planned for today","on_calendar":false}],
         "deferred":[{"task_id":9,"title":"Review the invoice export","reason":"no free time left in this range"},{"task_id":10,"title":"Reply to Initech","reason":"only part of it fits (25 min left over)"}],"days":[{"day":"2026-12-14","lunch":{"start_local":"2026-12-14T12:00","end_local":"2026-12-14T12:30"},"events":[{"id":"e1","title":"Call with Globex","start_local":"2026-12-14T10:00","end_local":"2026-12-14T11:00","busy":true,"all_day":false}],"free":[{"start_local":"2026-12-14T08:30","end_local":"2026-12-14T09:50"},{"start_local":"2026-12-14T11:10","end_local":"2026-12-14T16:30"}]}],
         "candidates":[],"projects":[{"key":"c4","client_id":4,"title":"Initech","client_color":"#c0392b","open":0}],"problems":[]}
        """#
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let plan = try decoder.decode(Plan.self, from: Data(json.utf8))
        for dark in [true, false] {
            await renderInWindow(ScrollView { PlanBody(plan: plan, onChange: { _ in }, onDiscard: {}) }, name: "plan-proposed", dark: dark, size: CGSize(width: 1000, height: 760))
            let calm = PlanBody(plan: plan, onChange: { _ in }, onDiscard: {}, top: { actions in AnyView(PageTitle(title: "Plan", detail: "Mon, Dec 14", newTask: false) { actions }) }, calm: true)
            await renderInWindow(calm, name: "plan-calm", dark: dark, size: CGSize(width: 1000, height: 760))
        }
    }

    /// The plan in a real window with a toolbar: the nav controls are in the toolbar, and the plan's own buttons (Unbook, Re-run, Approve & book,
    /// Discard) are in its title row, right-aligned beside "Plan" and the day. While the AI plans nothing is drawn on the calendar, nor "Did not fit".
    @MainActor @Test func drawsThePlanWithItsButtonsInTheTitleRow() async throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        func plan(_ status: String) throws -> Plan {
            try decoder.decode(Plan.self, from: Data(#"""
            {"id":3,"kind":"day","by":"task","start_date":"2026-12-14","end_date":"2026-12-14","status":"\#(status)","source":"rules","summary":"2 blocks, 2h of work; 1 did not fit.","note":"The AI's plan was adjusted: Moved Fix the footer.","revision":1,
             "settings":{"work_start":"08:30","work_end":"16:30"},
             "blocks":[{"id":"b1","task_id":7,"title":"Fix the footer","start_local":"2026-12-14T08:30","end_local":"2026-12-14T09:30","minutes":60,"reason":"overdue","on_calendar":false},
                       {"id":"b2","task_id":8,"title":"Write the launch copy","start_local":"2026-12-14T13:00","end_local":"2026-12-14T14:00","minutes":60,"reason":"planned for today","on_calendar":false}],
             "deferred":[{"task_id":9,"title":"Review the invoice export","reason":"no free time left in this range"}],
             "days":[{"day":"2026-12-14","events":[{"id":"e1","title":"Call with Globex","start_local":"2026-12-14T10:00","end_local":"2026-12-14T11:00","busy":true,"all_day":false}]}],
             "candidates":[],"problems":[]}
            """#.utf8))
        }
        for status in ["proposed", "drafting", "locked"] {
            let body = try plan(status)
            let page = NavigationStack {
                PlanBody(plan: body, onChange: { _ in }, onDiscard: {}, top: { actions in
                    AnyView(VStack(spacing: 0) { PageTitle(title: "Plan", subtitle: "Mon, Dec 14") { actions }; Divider().overlay(Theme.divider) })
                })
                    .toolbar {
                        ToolbarItemGroup(placement: .principal) {
                            Button("Day") {}
                            Button("Week") {}
                            Button {} label: { Lucide("chevron-left", size: 16) }.accessibilityLabel("Previous")
                            Button("Today") {}
                            Button {} label: { Lucide("chevron-right", size: 16) }.accessibilityLabel("Next")
                        }
                    }
            }
            for dark in [false, true] {
                await renderToolbarWindow(page, name: "plan-title-\(status)", dark: dark, size: CGSize(width: 1000, height: 640))
            }
        }
    }

    /// A task's page on the Mac, below its description: the Agents block (Start Agent clear of the line above, one row per thread, no
    /// thread title) and Notes laid out like the other sections. (Comments read the live source, so they are not drawn here.)
    @MainActor @Test func drawsATasksAgentsCommentsAndNotes() async throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let task = PMTask(id: 1, title: "Fix the checkout redirect", body: nil, source: "github", state: "active", focus: false, clientName: "Globex", clientColor: "#c0392b", projectName: "Shop", projectRepoPath: "/Users/example/shop")
        let threads = try decoder.decode([TaskThread].self, from: Data(##"""
        [{"id":1,"thread_id":"t1","link":"https://app.t3.codes/threads/e/t1","title":"Fix the checkout redirect","status":"working","pr_url":"https://github.com/globex/shop/pull/412","pr_state":"open","checked_at":"2026-12-14T08:00:00Z"},
         {"id":2,"thread_id":"t2","link":"https://app.t3.codes/threads/e/t2","title":"Fix the checkout redirect","status":"settled","pr_url":"https://github.com/globex/shop/pull/398","pr_state":"merged","checked_at":"2026-12-13T08:00:00Z"},
         {"id":3,"thread_id":"t3","link":"https://app.t3.codes/threads/e/t3","title":"Checkout edge cases","status":"idle","manual":true,"adopted":true,"work_dirty":3,"work_unpushed":2,"checked_at":"2026-12-14T08:00:00Z"},
         {"id":4,"thread_id":"t4","link":"https://app.t3.codes/threads/e/t4","title":"Checkout edge cases","status":"working","parent_thread_id":"t1","pr_url":"https://github.com/globex/shop/pull/415","pr_state":"open","checked_at":"2026-12-14T08:00:00Z"}]
        """##.utf8))
        let notes = try decoder.decode([PMNote].self, from: Data(##"""
        [{"id":1,"path":"a.md","title":"Call with Globex about the redirect","version":1,"tie":"task","task":{"id":1,"title":"Fix the checkout redirect","external_id":"#412","source":"github"},"updated_at":"2026-12-12T09:00:00Z"},
         {"id":2,"path":"b.md","title":"Checkout edge cases","version":1,"tie":"task","task":{"id":1,"title":"Fix the checkout redirect","external_id":"#412","source":"github"},"updated_at":"2026-12-10T09:00:00Z"}]
        """##.utf8))
        let detail = try decoder.decode(TaskDetail.self, from: Data(##"""
        {"id":1,"title":"Fix the checkout redirect","source":"github","state":"active","focus":false,"kind":"issue","pr_url":"https://github.com/globex/shop/pull/412",
         "pr_status":{"checks":"failing","review":"changes_requested","threads":2},
         "pull_requests":[{"id":2,"title":"Fix redirect","source":"github","state":"open","focus":false,"kind":"pr","url":"https://github.com/globex/shop/pull/412","updated_at":"2026-12-14T08:00:00Z"}],
         "thread_states":[{"id":1,"thread_id":"t1","pr_url":"https://github.com/globex/shop/pull/412","pr_state":"open","checked_at":"2026-12-14T08:00:00Z"},
                          {"id":2,"thread_id":"t2","pr_url":"https://github.com/globex/shop/pull/398","pr_state":"merged","checked_at":"2026-12-13T08:00:00Z"}]}
        """##.utf8))
        let page = ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                TaskPullRequestsSection(task: task, pulls: detail.pulls)
                Divider().overlay(Theme.divider)
                TaskThreadsSection(task: task, threads: threads)
                Divider().overlay(Theme.divider)
                TaskNotesBlock(taskId: 1, notes: notes, new: {}, open: { _ in })
            }
            .padding(20)
        }
        for dark in [false, true] {
            await renderInWindow(page, name: "task-sections", dark: dark, size: CGSize(width: 440, height: 560))
        }
    }

    /// The sheet that connects an agent thread that already exists to a task.
    @MainActor @Test func drawsTheConnectThreadSheet() async throws {
        let task = PMTask(id: 1, title: "Fix the checkout redirect", body: nil, source: "github", state: "active", focus: false, clientName: "Globex", clientColor: "#c0392b", projectName: "Shop", projectRepoPath: "/Users/example/shop")
        for dark in [false, true] {
            await renderInWindow(ConnectThreadView(task: task), name: "connect-thread", dark: dark, size: CGSize(width: 480, height: 230))
        }
    }

    /// A task's whole page on the Mac: the title and its buttons, then the description, the pull requests (each with its screenshots), the agents
    /// and the rest; the properties (status, due day, client, project, history, source) in a column beside the text when the page is wide, and
    /// as a line under the title and Details at the end when it is not.
    @MainActor @Test func drawsATasksPage() async throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let day = { (offset: Int) in Day.string(Calendar.current.date(byAdding: .day, value: offset, to: .now) ?? .now) }
        let json = """
        {"id":987654,"title":"Fix the checkout redirect","body":"Customers who sign in during checkout land on the home page.\\n\\n* keep the cart\\n* return to the step they were on","source":"github","state":"active","status":"In Review","hold":"in_review","focus":false,"kind":"issue","parent_id":654,"parent_title":"Rebuild the checkout",
         "client_name":"Globex","client_slug":"globex","client_color":"#c0392b","project_name":"Shop","project_slug":"shop","project_id":1,"project_repo_path":"/Users/example/shop",
         "due_date":"\(day(3))","start_date":"\(day(-2))","source_updated_at":"\(ISO8601DateFormatter().string(from: .now.addingTimeInterval(-10_800)))","pr_url":"https://github.com/globex/shop/pull/412",
         "pr_status":{"checks":"passing","review":"approved"},
         "pull_requests":[{"id":2,"title":"Fix redirect","source":"github","state":"open","focus":false,"kind":"pr","url":"https://github.com/globex/shop/pull/412","updated_at":"\(ISO8601DateFormatter().string(from: .now.addingTimeInterval(-600)))","pr_status":{"checks":"passing","review":"approved"}}],
         "thread_states":[{"id":1,"thread_id":"t1","link":"https://app.t3.codes/threads/e/t1","status":"working","pr_url":"https://github.com/globex/shop/pull/412","pr_state":"open","checked_at":"\(ISO8601DateFormatter().string(from: .now.addingTimeInterval(-600)))"},
                          {"id":2,"thread_id":"t2","link":"https://app.t3.codes/threads/e/t2","status":"settled","pr_url":"https://github.com/globex/shop/pull/398","pr_state":"merged","checked_at":"\(ISO8601DateFormatter().string(from: .now.addingTimeInterval(-86_400)))"}]}
        """
        let detail = try decoder.decode(TaskDetail.self, from: Data(json.utf8))
        // Pictures of different proportions, put in the cache first (no network).
        let space = CGColorSpaceCreateDeviceRGB()
        func picture(_ width: Int, _ height: Int, hue: CGFloat) -> Data {
            let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
            context.setFillColor(NSColor(hue: hue, saturation: 0.45, brightness: 0.92, alpha: 1).cgColor)
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
            context.setFillColor(NSColor.white.withAlphaComponent(0.6).cgColor)
            context.fill(CGRect(x: width / 8, y: height / 8, width: width / 3, height: height / 3))
            return NSBitmapImageRep(cgImage: context.makeImage()!).representation(using: .png, properties: [:])!
        }
        PictureLoader.remember(picture(1440, 900, hue: 0.58), for: "https://example.invalid/1.png")
        PictureLoader.remember(picture(390, 844, hue: 0.38), for: "https://example.invalid/2.png")
        PictureLoader.remember(picture(800, 800, hue: 0.08), for: "https://example.invalid/3.png")
        let pictures = TaskArtifactsLoader()
        pictures.found = try decoder.decode(TaskArtifacts.self, from: Data(##"""
        {"artifacts":[{"kind":"image","url":"https://example.invalid/1.png","alt":"Desktop","from":"pull_request","link":"https://github.com/globex/shop/pull/412"},{"kind":"image","url":"https://example.invalid/2.png","alt":"Phone","from":"pull_request","link":"https://github.com/globex/shop/pull/412"},{"kind":"image","url":"https://example.invalid/3.png","alt":"Square","from":"pull_request","link":"https://github.com/globex/shop/pull/412"},{"kind":"link","url":"https://figma.example.invalid/design/checkout","title":"Checkout redirect designs","from":"thread","link":"https://app.t3.codes/threads/e/t1"},{"kind":"link","url":"https://preview.example.invalid/checkout","title":"","from":"thread","link":"https://app.t3.codes/threads/e/t1"}]}
        """##.utf8))
        // A source where pm can change the due date shows it as a menu: its icon and text are the size of the rows around it.
        let linear = try decoder.decode(TaskDetail.self, from: Data(json.replacingOccurrences(of: "\"source\":\"github\"", with: "\"source\":\"linear\"").utf8))
        await renderInWindow(TaskDetailBody(detail: linear, artifacts: pictures), name: "task-page-linear-wide", dark: false, size: CGSize(width: 1040, height: 420))
        for dark in [false, true] {
            // The calm Mac's own page of a subtask: its parent is named above the title.
            await renderInWindow(TaskDetailBody(detail: detail, asPage: true, artifacts: pictures), name: "task-page-subtask", dark: dark, size: CGSize(width: 1040, height: 640))
            await renderInWindow(TaskDetailBody(detail: detail, artifacts: pictures), name: "task-page-wide", dark: dark, size: CGSize(width: 1040, height: 760))
            await renderInWindow(TaskDetailBody(detail: detail, artifacts: pictures), name: "task-page-pane", dark: dark, size: CGSize(width: 440, height: 1100))
            await renderInWindow(TaskDetailBody(detail: detail, artifacts: pictures), name: "task-page-narrow", dark: dark, size: CGSize(width: 360, height: 1100))
        }
    }

    /// SDC-320: a repeating task with an agent on its page, and the same controls as New task has them.
    @MainActor @Test func drawsATasksSchedule() async throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let due = Day.string(Calendar.current.date(byAdding: .day, value: 3, to: .now) ?? .now)
        let json = """
        {"id":987655,"title":"Update the dependencies","body":"Update what is out of date and run the tests.","source":"pm","state":"open","status":"Open","focus":false,"kind":"task","external_id":"SR-12",
         "client_name":"Globex","client_slug":"globex","client_color":"#c0392b","project_name":"Shop","project_slug":"shop","project_id":1,"project_repos":["/Users/example/shop"],
         "due_date":"\(due)","recurring":true,"recurring_label":"Weekly","open_pr":true,"auto_merge":false,
         "schedule":{"repeat":{"every":1,"unit":"week","from":"due"},"show_days":0,"agent":{"type":"coding","time":"09:00"},"zone":"UTC"}}
        """
        let detail = try decoder.decode(TaskDetail.self, from: Data(json.utf8))
        await renderInWindow(TaskDetailBody(detail: detail, artifacts: TaskArtifactsLoader()), name: "schedule-page-wide", dark: false, size: CGSize(width: 1040, height: 720))
        await renderInWindow(TaskDetailBody(detail: detail, artifacts: TaskArtifactsLoader()), name: "schedule-page-narrow", dark: false, size: CGSize(width: 390, height: 1100))
        await renderInWindow(NewTaskChips(), name: "schedule-new-task", dark: false, size: CGSize(width: 620, height: 90))
    }

    /// SDC-315: what is attached to a ClickUp task, its pictures, then its files as rows and its links as cards, wide and at a phone's width.
    @MainActor @Test func drawsAClickUpTasksArtifacts() async throws {
        let space = CGColorSpaceCreateDeviceRGB()
        for (name, width, height, hue) in [("layout", 960, 600, CGFloat(0.45)), ("phone", 360, 640, 0.08)] {
            let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
            context.setFillColor(NSColor(hue: hue, saturation: 0.4, brightness: 0.85, alpha: 1).cgColor)
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
            PictureLoader.remember(NSBitmapImageRep(cgImage: context.makeImage()!).representation(using: .png, properties: [:])!, for: "https://example.invalid/clickup-\(name).png")
        }
        let loader = TaskArtifactsLoader()
        loader.found = try JSONDecoder().decode(TaskArtifacts.self, from: Data(##"""
        {"artifacts":[{"kind":"image","url":"https://example.invalid/clickup-layout.png","alt":"Journal post layout","from":"clickup","group":"Attached in ClickUp"},{"kind":"image","url":"https://example.invalid/clickup-phone.png","alt":"Phone width","from":"clickup","group":"Attached in ClickUp"},{"kind":"file","url":"https://files.example.invalid/walkthrough.mp4","title":"garden-walkthrough.mp4","mimetype":"video/mp4","size":18400000,"from":"clickup","group":"Attached in ClickUp"},{"kind":"file","url":"https://files.example.invalid/brief.pdf","title":"Spring journal brief.pdf","mimetype":"application/pdf","size":245000,"from":"clickup","group":"Attached in ClickUp"},{"kind":"link","url":"https://figma.example.invalid/design/journal","title":"Journal layouts in Figma","from":"clickup","group":"Attached in ClickUp"}]}
        """##.utf8))
        #expect(loader.found?.links.count == 1 && loader.found?.artifacts.filter(\.isFile).count == 2)
        for (name, width) in [("clickup-artifacts", CGFloat(760)), ("clickup-artifacts-phone", 390)] {
            await renderInWindow(TaskArtifactsSection(loader: loader).padding(16).frame(maxHeight: .infinity, alignment: .top), name: name, dark: false, size: CGSize(width: width, height: width < 500 ? 660 : 520))
        }
    }

    /// SDC-303: the card for what an agent asked, with its before and after, wide and at a narrow phone's width.
    @MainActor @Test func drawsAnAgentsQuestion() async throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let space = CGColorSpaceCreateDeviceRGB()
        for (name, hue) in [("before", CGFloat(0.0)), ("after", 0.6)] {
            let context = CGContext(data: nil, width: 960, height: 600, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
            context.setFillColor(NSColor(hue: hue, saturation: 0.3, brightness: 0.9, alpha: 1).cgColor)
            context.fill(CGRect(x: 0, y: 0, width: 960, height: 600))
            PictureLoader.remember(NSBitmapImageRep(cgImage: context.makeImage()!).representation(using: .png, properties: [:])!, for: "https://example.invalid/\(name).png")
        }
        let thread = try decoder.decode(TaskThread.self, from: Data(##"{"id":1,"thread_id":"t1","status":"idle","reason":"question","question":{"title":"Use the wide hero for the case studies?","body":"The three featured projects now open with **one large picture**. Saying yes keeps it; the phone layout is waiting on this.","options":[{"label":"Use the wide hero","detail":"The picture is what a visitor came to see.","recommended":true},{"label":"Keep two columns","detail":"The summary stays visible without scrolling.","recommended":false}],"images":[{"url":"https://example.invalid/before.png","alt":"Before: case study page"},{"url":"https://example.invalid/after.png","alt":"After: case study page"}]}}"##.utf8))
        for (name, width) in [("decision-request", CGFloat(620)), ("decision-request-phone", 390)] {
            await renderInWindow(DecisionRequestView(taskId: 1, thread: thread, firstNumber: 1).padding(14), name: name, dark: false, size: CGSize(width: width, height: 700))
        }
        // SDC-306: once answered, the card says where the answer is instead of asking again.
        let question = try #require(thread.openQuestion)
        for (name, state) in [("decision-sending", SentAnswer.State.sending), ("decision-sent", .sent)] {
            Shared.session.sentAnswers[thread.id] = SentAnswer(question: question, text: "1. Use the wide hero", state: state)
            await renderInWindow(DecisionRequestView(taskId: 1, thread: thread).padding(14), name: name, dark: false, size: CGSize(width: 620, height: 110))
        }
        Shared.session.sentAnswers[thread.id] = nil
    }

    /// SDC-335: Decide shows only what bears on the question: the asking thread's and its pull request's artifacts, not the screenshots the card has.
    @MainActor @Test func drawsADecisionsArtifacts() async throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let thread = try decoder.decode(TaskThread.self, from: Data(##"{"id":1,"thread_id":"t1","link":"https://t3.example.com/t1","status":"idle","pr_url":"https://github.com/acme/site/pull/9","question":{"title":"Keep it?","images":[{"url":"https://example.invalid/shown.png","alt":"After"}]}}"##.utf8))
        let found = try decoder.decode(TaskArtifacts.self, from: Data(##"{"artifacts":[{"kind":"image","url":"https://example.invalid/shown.png","alt":"After","from":"thread","link":"https://t3.example.com/t1"},{"kind":"image","url":"https://example.invalid/phone.png","alt":"Phone width","from":"thread","link":"https://t3.example.com/t1"},{"kind":"link","url":"https://figma.example.com/design/layouts","title":"Case study layouts in Figma","from":"thread","link":"https://t3.example.com/t1"},{"kind":"link","url":"https://other.example.com","title":"Another thread's","from":"thread","link":"https://t3.example.com/t2"},{"kind":"link","url":"https://preview.example.com/case-study","title":"","from":"pull_request","link":"https://github.com/acme/site/pull/9"}]}"##.utf8))
        let shown = found.deciding([thread])
        #expect(shown.map(\.url) == ["https://example.invalid/phone.png", "https://figma.example.com/design/layouts", "https://preview.example.com/case-study"])
        #expect(found.deciding([]).count == 5)
        let context = CGContext(data: nil, width: 360, height: 640, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        context.setFillColor(NSColor(hue: 0.6, saturation: 0.3, brightness: 0.9, alpha: 1).cgColor)
        context.fill(CGRect(x: 0, y: 0, width: 360, height: 640))
        PictureLoader.remember(NSBitmapImageRep(cgImage: context.makeImage()!).representation(using: .png, properties: [:])!, for: "https://example.invalid/phone.png")
        for (name, width) in [("decision-artifacts", CGFloat(620)), ("decision-artifacts-phone", 390)] {
            await renderInWindow(DecisionArtifactsView(items: shown).padding(14), name: name, dark: false, size: CGSize(width: width, height: 360))
        }
    }

    /// SDC-335: the AI's recommendation, on a card's actions and on an agent's choices when it marked none.
    @MainActor @Test func drawsARecommendation() async throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let thread = try decoder.decode(TaskThread.self, from: Data(##"{"id":1,"thread_id":"t1","status":"idle","question":{"title":"Keep the summary beside the picture?","options":[{"label":"Use the wide hero","detail":"The picture is what a visitor came to see."},{"label":"Keep two columns","detail":"The summary stays visible without scrolling."}]}}"##.utf8))
        let card = VStack(alignment: .leading, spacing: 16) {
            DecisionRequestView(taskId: 1, thread: thread, firstNumber: 1, pick: Recommendation(choice: "Use the wide hero", reason: "The phone layout is already built on it."))
            RecommendationLine(pick: Recommendation(choice: "Snooze", reason: "Nothing is due until the client replies on Monday."), pending: false)
            ActionGrid(actions: [DecisionAction(title: "Mark done", icon: "check") {}, DecisionAction(title: "Snooze", icon: "moon") {}], after: 2, recommended: "Snooze")
        }
        for (name, width) in [("recommendation", CGFloat(620)), ("recommendation-phone", 390)] {
            await renderInWindow(card.padding(14), name: name, dark: false, size: CGSize(width: width, height: 440))
        }
    }

    /// SDC-335: a card too long for Decide scrolls above its choices and actions, which stay on screen.
    @MainActor @Test func drawsDecisionsPinnedUnderALongCard() async throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let body = Array(repeating: "The summary and the picture each want the room, and a visitor reads one of them first.", count: 8).joined(separator: "\\n\\n")
        let thread = try decoder.decode(TaskThread.self, from: Data(#"{"id":1,"thread_id":"t1","status":"idle","question":{"title":"Keep the summary beside the picture?","body":"\#(body)","options":[{"label":"Use the wide hero","recommended":true,"detail":"The picture is what a visitor came to see."},{"label":"Keep two columns","detail":"The summary stays visible without scrolling."}]}}"#.utf8))
        let card = DecisionLayout {
            CardHeading(reason: "Agents waiting on you", title: "Case study layout", priority: "high") { Chip("Northwind") }
            DecisionRequestView(taskId: 1, thread: thread, firstNumber: 1, part: .question)
        } decisions: {
            DecisionRequestView(taskId: 1, thread: thread, firstNumber: 1, part: .choices)
            ActionGrid(actions: [DecisionAction(title: "Mark done", icon: "check") {}, DecisionAction(title: "Snooze", icon: "moon") {}], after: 2)
        }
        for (name, size) in [("decision-pinned", CGSize(width: 840, height: 560)), ("decision-pinned-phone", CGSize(width: 390, height: 640))] {
            await renderInWindow(card, name: name, dark: false, size: size)
        }
    }

    /// A project's page header: its client and each place it lives at its sources, as links with their logos.
    @MainActor @Test func drawsAProjectsQuickLinks() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let project = try decoder.decode(Project.self, from: Data(##"""
        {"id":1,"slug":"site","name":"Marketing site","client_slug":"globex","client_name":"Globex","client_color":"#c0392b","github_repos":["globex/site","globex/design-system"],
         "clickup_targets":[{"kind":"list","id":"9","name":"Site backlog","url":"https://app.clickup.com/1/v/li/9"}],
         "linear_targets":[{"kind":"team","name":"Web team","url":"https://linear.app/globex/team/WEB"}],
         "jira_targets":[{"kind":"project","id":"WEB","url":"https://globex.atlassian.net/browse/WEB"}]}
        """##.utf8))
        for dark in [false, true] {
            for width in [900.0, 390.0] {
                render(VStack(spacing: 0) {
                    PageTitle(project.name)
                    QuickLinksRow(links: QuickLinks.build(for: [project])) { ClientLinkChip(project: project) { _ in } }
                    Divider().overlay(Theme.divider)
                }, name: "project-links-\(width < 500 ? "phone" : "mac")", dark: dark, size: CGSize(width: width, height: width < 500 ? 190 : 120))
            }
        }
    }

    @MainActor @Test func drawsTheMeetingSuggestionSettings() {
        for dark in [true, false] {
            render(VStack(alignment: .leading, spacing: 8) { MeetingSuggestionRows(model: CallTranscription.shared) }.padding(20),
                   name: "meeting-suggestions", dark: dark, size: CGSize(width: 560, height: 260))
        }
    }
    #endif

    @MainActor @Test func drawsTheAgentRunsPage() throws {
        let folder = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appending(path: "contracts")
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        var stats = try decoder.decode(AgentRunStats.self, from: Data(contentsOf: folder.appending(path: "agent-runs.json")))
        stats.reviews = .init(byReviewer: [.init(id: "gpt", model: "gpt", reviews: 8, passed: 5, mustFix: 4, dismissed: 1)],
                              byAuthor: [.init(id: "t3/opus", app: "t3", model: "opus", pulls: 6, passedFirst: 4, reviews: 8)])
        for dark in [true, false] {
            render(AgentRunStatsContent(stats: stats), name: "agent-runs", dark: dark, size: CGSize(width: 900, height: 760))
            render(AgentRunStatsContent(stats: stats), name: "agent-runs-phone", dark: dark, size: CGSize(width: 390, height: 900))
        }
    }

    @MainActor @Test func drawsTheBannerForProgressSuccessAndFailure() {
        let shown: [(String, Banner.Kind, String)] = [("progress", .progress, "Planning again"), ("success", .success, "Added 3 events to your calendar"), ("failure", .failure, "Could not plan")]
        for dark in [true, false] {
            for (name, kind, text) in shown {
                Shared.session.banner = Banner(kind: kind, text: text)
                render(BannerView().padding(16), name: "banner-\(name)", dark: dark, size: CGSize(width: 380, height: 70))
            }
        }
        Shared.session.banner = nil
    }

    @MainActor @Test func drawsTheColorFieldAndTheLucideIcons() {
        let names = ["calendar-check", "house", "bell", "calendar-clock", "calendar-days", "list-todo", "folder-kanban", "users", "notebook-pen", "refresh-cw", "link-2", "rocket", "key-round",
                     "target", "flag", "circle-dot", "circle-dashed", "circle-check", "circle-x", "triangle-alert", "sparkles", "plus", "pencil", "trash-2", "search", "settings", "x", "check", "chevron-right"]
        for dark in [true, false] {
            render(VStack(alignment: .leading, spacing: 18) {
                ColorFieldDemo(hex: "#3b82f6")
                ColorFieldDemo(hex: "")
                FlowLayout(spacing: 14) { ForEach(names, id: \.self) { Lucide($0, size: 18).foregroundStyle(Theme.primary) } }
                HStack(spacing: 12) {
                    Label("New task", icon: "plus").foregroundStyle(Theme.primary)
                    Chip("Dec 12", icon: "flag", tint: Theme.danger)
                    Chip("GitHub", icon: "git-branch")
                }
            }.padding(20), name: "color-field-icons", dark: dark, size: CGSize(width: 480, height: 330))
        }
    }

    #if os(macOS)
    @MainActor @Test func drawsTheSwipeBackPeek() {
        for dark in [true, false] {
            render(HStack(alignment: .top, spacing: 70) {
                ForEach([(0.3, false), (0.6, false), (1.0, true)], id: \.0) { SwipeBackPeek(progress: $0.0, armed: $0.1).padding(.leading, 14) }
            }.padding(.vertical, 16), name: "swipe-back", dark: dark, size: CGSize(width: 330, height: 72))
        }
    }
    /// The peek layer over a real split view in a real window, the way a swipe puts it there.
    @MainActor @Test func drawsTheSwipeBackPeekOverASplitView() throws {
        guard let directory = ProcessInfo.processInfo.environment["PM_SNAPSHOTS"] else { return }
        let window = OffScreenWindow(contentRect: CGRect(x: 0, y: 0, width: 700, height: 300), styleMask: [.titled, .resizable], backing: .buffered, defer: false)
        window.contentView = NSHostingView(rootView: NavigationSplitView {
            Text("Sidebar").frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.sidebar)
        } detail: {
            NavigationStack { Text("A pushed page").frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.canvas) }
        })
        window.layoutIfNeeded()
        let controller = SwipeBackController()
        controller.show(in: window)
        var gesture = SwipeBackGesture()
        gesture.add(dx: 100, dy: 0)
        controller.gesture = gesture
        RunLoop.main.run(until: Date().addingTimeInterval(0.5))
        let frame = try #require(window.contentView?.superview)
        let rep = try #require(frame.bitmapImageRepForCachingDisplay(in: frame.bounds))
        frame.cacheDisplay(in: frame.bounds, to: rep)
        try #require(rep.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: directory).appending(path: "swipe-back-window.png"))
    }

    #endif

    @MainActor @Test func drawsMarkdown() async {
        let source = "## Steps\n\nRedirect fails on **checkout** when the cart has a `coupon`. See [the ticket](https://example.com/412).\n\n- [x] Reproduce\n- [ ] Fix the redirect\n  - check the `Location` header\n1. Ship it\n\n> Not urgent, but customers notice.\n\n```\nwp cache flush\n```\n\n| Item | Qty | Note |\n|:--|--:|:-:|\n| **Ink** | 3 | on order |\n| Paper | 12 | a long note that has to wrap onto a second line in its cell |\n\n> [!WARNING]\n> Mind the **gap**."
        for dark in [true, false] {
            #if os(macOS)
            // The image renderer leaves the Mac's text view blank, so it is drawn in a window.
            await renderInWindow(MarkdownView(source: source, onToggle: { _ in }).padding(16), name: "markdown", dark: dark, size: CGSize(width: 520, height: 640))
            #else
            render(MarkdownView(source: source).padding(16), name: "markdown", dark: dark, size: CGSize(width: 520, height: 640))
            #endif
        }
    }

    #if os(macOS)
    /// Pictures in Markdown as thumbnails, drawn in a real window so the pictures load as they do on screen. They are put in the cache first, so
    /// there is no network: one at an ordinary address and one at Linear's, which pm reads for you (see PictureSource).
    @MainActor @Test func drawsMarkdownPictures() async throws {
        let space = CGColorSpaceCreateDeviceRGB()
        func picture(_ width: Int, _ height: Int, hue: CGFloat) -> Data {
            let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
            context.setFillColor(NSColor(hue: hue, saturation: 0.55, brightness: 0.9, alpha: 1).cgColor)
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
            context.setFillColor(NSColor.white.withAlphaComponent(0.6).cgColor)
            context.fill(CGRect(x: width / 8, y: height / 8, width: width / 3, height: height / 3))
            return NSBitmapImageRep(cgImage: context.makeImage()!).representation(using: .png, properties: [:])!
        }
        let ordinary = "https://example.com/mockup.png"
        let linear = "https://uploads.linear.app/ws/file/screenshot"
        PictureLoader.remember(picture(1200, 700, hue: 0.58), for: ordinary)
        PictureLoader.remember(picture(800, 800, hue: 0.08), for: linear)
        #expect(await PictureLoader.picture(ordinary) != nil)
        #expect(await PictureLoader.picture(linear) != nil)
        let source = "Here is the mockup:\n\n![mockup](\(ordinary))\n\nAnd what Linear holds:\n![image](\(linear))\nhttps://example.com/gone.png\n\nText after."
        for dark in [false, true] {
            await renderInWindow(MarkdownView(source: source).padding(16), name: "markdown-pictures", dark: dark, size: CGSize(width: 520, height: 520))
        }
    }
    #endif

    #if os(macOS)
    /// The lightbox with several pictures: arrows at the sides, "2 of 3" at the top. Pictures are put in the cache first (no network).
    @MainActor @Test func drawsTheLightboxWithSeveralPictures() async throws {
        let space = CGColorSpaceCreateDeviceRGB()
        func picture(hue: CGFloat) -> Data {
            let context = CGContext(data: nil, width: 1200, height: 700, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
            context.setFillColor(NSColor(hue: hue, saturation: 0.55, brightness: 0.9, alpha: 1).cgColor)
            context.fill(CGRect(x: 0, y: 0, width: 1200, height: 700))
            return NSBitmapImageRep(cgImage: context.makeImage()!).representation(using: .png, properties: [:])!
        }
        var pictures: [GalleryPicture] = []
        for (index, hue) in [0.58, 0.08, 0.35].enumerated() {
            let address = "https://example.com/shot-\(index).png"
            PictureLoader.remember(picture(hue: hue), for: address)
            #expect(await PictureLoader.picture(address) != nil)
            pictures.append(GalleryPicture(alt: "Shot \(index + 1)", url: address))
        }
        await renderInWindow(ImageLightbox(pictures: pictures, start: 1), name: "lightbox-gallery", dark: true, size: CGSize(width: 640, height: 440))
        await renderInWindow(ImageLightbox(pictures: [pictures[0]]), name: "lightbox-single", dark: true, size: CGSize(width: 640, height: 440))
        // A long caption wraps under the picture, at a phone's width too.
        let captioned = GalleryPicture(alt: "After: the checkout page with the total above the button, and the delivery choices folded into one row", url: pictures[0].url)
        await renderInWindow(ImageLightbox(pictures: [captioned]), name: "lightbox-caption", dark: true, size: CGSize(width: 390, height: 600))
    }
    #endif

    @MainActor @Test func drawsTaskChips() {
        let tasks = [("active", "Rich chips for pm tasks in notes"), ("done", "Delete a task, at its source"), ("open", "A very long title that runs on for far more than a single line of a phone's width allows")]
        for dark in [true, false] {
            render(VStack(alignment: .leading, spacing: 8) {
                ForEach(Array(tasks.enumerated()), id: \.offset) { index, task in
                    TaskChip(info: TaskChipInfo(id: 50 + index, title: task.1, state: task.0, source: index == 1 ? "linear" : nil), target: .task(50 + index))
                }
                TaskChip(info: TaskChipInfo(id: 8, title: "Fix the footer", state: "active", source: "github"), target: .source("https://github.com/acme/site/issues/8"))
                TaskChip(info: TaskChipInfo(id: 9, title: "Write the launch email", state: "open", source: "clickup"), target: .source("https://app.clickup.com/t/9"))
                TaskChip(info: TaskChipInfo(kind: .client, id: 2, title: "Acme Co", color: "#419f95", route: "acme"), target: .client("acme"))
                TaskChip(info: TaskChipInfo(kind: .project, id: 7, title: "Marketing site", route: "acme/site", detail: "Acme Co"), target: .project(7))
                TaskChip(info: nil, target: .task(99))
            }.frame(maxWidth: .infinity, alignment: .leading).padding(16), name: "task-chips", dark: dark, size: CGSize(width: 390, height: 340))
        }
    }

    @MainActor @Test func drawsTaskLists() {
        for dark in [true, false] {
            render(VStack(spacing: 0) {
                GroupHeader(title: "Focus", icon: "target")
                TaskRow(task: tasks[0], isSelected: true)
                GroupHeader(title: "In progress", icon: "circle-dot")
                TaskRow(task: tasks[1])
                GroupHeader(title: "Open", icon: "circle-dashed")
                ForEach(tasks[2...]) { TaskRow(task: $0) }
            }, name: "tasks", dark: dark, size: CGSize(width: 900, height: 330))
        }
    }

    /// A wide row with many chips keeps them on one line while the title has room, and moves the waiting mark and the agent under it when not.
    /// Merged work waiting to be wrapped up, as Needs Me and the Wrap Up page list it, wide and narrow.
    @MainActor @Test func drawsTheWrapUpRows() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        func item(_ id: Int, _ title: String, state: String, hoursAgo: Double) throws -> WrapUpItem {
            let merged = ISO8601DateFormatter().string(from: Date().addingTimeInterval(-hoursAgo * 3600))
            let json = ##"{"task":{"id":\##(id),"title":"\##(title)","source":"github","state":"\##(state)","focus":false,"client_name":"Acme Co","client_color":"#2f7dd1","project_name":"Online Shop"},"merged_at":"\##(merged)"}"##
            return try decoder.decode(WrapUpItem.self, from: Data(json.utf8))
        }
        let items = [try item(1, "Rebuild the checkout page", state: "active", hoursAgo: 2), try item(2, "Faster product search with filters for every category in the catalogue", state: "done", hoursAgo: 30)]
        for dark in [true, false] {
            for width in [760, 390] {
                render(VStack(spacing: 0) {
                    GroupHeader(title: "Merged, to wrap up", icon: "git-merge")
                    ForEach(items) { WrapUpRow(item: $0, open: {}); Hairline() }
                }, name: "wrap-up-rows-\(width)", dark: dark, size: CGSize(width: CGFloat(width), height: width < 500 ? 300 : 220))
            }
            // The bar over several, as narrow as Needs Me's list beside the item (SDC-350).
            render(VStack(alignment: .leading, spacing: 0) {
                WrapUpRows(items: items, open: { _ in }, compactRow: { item in AnyView(Text(item.task.title).padding(10)) })
            }, name: "wrap-up-bar-narrow", dark: dark, size: CGSize(width: 244, height: 260))
        }
    }

    @MainActor @Test func drawsCrowdedTaskRows() throws {
        func task(_ id: Int, _ title: String, _ json: String) throws -> PMTask {
            let decoder = JSONDecoder()
            decoder.keyDecodingStrategy = .convertFromSnakeCase
            let base = ##"{"id":\##(id),"title":"\##(title)","source":"linear","state":"active","focus":false,"client_name":"Sefer Design Co.","client_color":"#d9928f","project_name":"Centcom"\##(json)}"##
            return try decoder.decode(PMTask.self, from: Data(base.utf8))
        }
        let crowded = [
            try task(1, "Time Machine-compatible backups for the studio", #","hold":"waiting","hold_note":"Delivery of parts","due_date":"2026-12-27","thread_status":"working","thread_reason":"process""#),
            try task(2, "SearchWP component/plugin", #","hold":"waiting","hold_note":"Review with Alex""#),
            try task(3, "Time Machine-compatible backups for the studio", #","due_date":"2026-12-27""#)
        ]
        for dark in [true, false] {
            for width in [900, 640] {
                render(VStack(spacing: 0) {
                    GroupHeader(title: "Waiting", icon: "hourglass")
                    ForEach(crowded) { TaskRow(task: $0) }
                }, name: "crowded-rows-\(width)", dark: dark, size: CGSize(width: CGFloat(width), height: 220))
            }
        }
    }

    /// A waiting task someone has answered offers Handled and Wait 3 days under its title, wide and narrow.
    @MainActor @Test func drawsReplyOutcomes() async throws {
        let json = ##"{"id":1,"title":"Confirm the homepage copy","source":"linear","state":"open","focus":false,"client_name":"Acme Co","client_color":"#3b82f6","project_name":"Site Rebuild","hold":"waiting","hold_note":"Dana at Acme","hold_since":"2026-12-13T09:00:00Z","follow_up_on":"2026-12-19","last_comment_at":"2026-12-15T09:00:00Z","last_comment_by":"Dana","last_comment_mine":false,"new_reply":true}"##
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let task = try decoder.decode(PMTask.self, from: Data(json.utf8))
        for dark in [false, true] {
            for width in [900, 390] {
                let list = VStack(spacing: 0) {
                    GroupHeader(title: "New replies", icon: "message-square")
                    TaskRow(task: task)
                }
                let size = CGSize(width: CGFloat(width), height: width == 900 ? 130 : 190)
                // The wait menu is a system control, which only a real window draws.
                #if os(macOS)
                await renderInWindow(list, name: "reply-outcomes-\(width)", dark: dark, size: size)
                #else
                render(list, name: "reply-outcomes-\(width)", dark: dark, size: size)
                #endif
            }
        }
    }

    /// Select mode: a checkbox on each row, and the bar with the count and what to do to the ticked tasks, wide and narrow.
    @MainActor @Test func drawsSelectMode() async throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        func task(_ id: Int, _ title: String, due: String) throws -> PMTask {
            try decoder.decode(PMTask.self, from: Data(##"{"id":\##(id),"title":"\##(title)","source":"linear","state":"open","focus":false,"client_name":"Acme Co","client_color":"#3b82f6","project_name":"Site Rebuild","due_date":"\##(due)"}"##.utf8))
        }
        let tasks = [try task(1, "Fix the broken footer links", due: "2026-12-11"), try task(2, "Update the pricing page copy", due: "2026-12-13"), try task(3, "Renew the domain", due: "2026-12-14"), try task(4, "Compress the hero images", due: "2026-12-15")]
        let bulk = Shared.session.bulk
        // Before Select is pressed there are no checkboxes: only the quiet Select button above the list.
        #if os(macOS)
        await renderInWindow(TaskSections(sections: [TaskSection(title: "Overdue", tasks: tasks)]), name: "select-mode-off-900", dark: false, size: CGSize(width: 900, height: 300))
        #endif
        bulk.begin(tasks)
        bulk.toggle(tasks[0])
        bulk.toggle(tasks[2])
        defer { bulk.stop() }
        for dark in [false, true] {
            for width in [900, 390] {
                let page = VStack(spacing: 8) {
                    TaskSections(sections: [TaskSection(title: "Overdue", tasks: tasks)])
                    BulkBar()
                }
                // The bar's menus are system controls, which only a real window draws.
                #if os(macOS)
                await renderInWindow(page, name: "select-mode-\(width)", dark: dark, size: CGSize(width: CGFloat(width), height: width == 900 ? 330 : 520))
                #else
                render(page, name: "select-mode-\(width)", dark: dark, size: CGSize(width: CGFloat(width), height: width == 900 ? 330 : 520))
                #endif
            }
        }
    }

    /// A snoozed task stays in the list, dimmed with a moon; once its day comes it is a normal row that says the snooze ended.
    @MainActor @Test func drawsSnoozedRows() async throws {
        func task(_ id: Int, _ title: String, _ day: String) throws -> PMTask {
            let decoder = JSONDecoder()
            decoder.keyDecodingStrategy = .convertFromSnakeCase
            return try decoder.decode(PMTask.self, from: Data(##"{"id":\##(id),"title":"\##(title)","source":"linear","state":"open","focus":false,"client_name":"Acme Co","client_color":"#3b82f6","project_name":"Site Rebuild","hold":"waiting","snoozed":true,"hold_since":"2026-12-10T09:00:00Z","follow_up_on":"\##(day)"}"##.utf8))
        }
        let sleeping = try task(1, "Renew the domain", Day.adding(5, to: Day.today()))
        let woke = try task(2, "Send the quarterly report", Day.adding(-1, to: Day.today()))
        for width in [900, 390] {
            let list = VStack(spacing: 0) {
                GroupHeader(title: "Open", icon: "circle-dashed")
                TaskRow(task: sleeping)
                TaskRow(task: woke)
            }
            let size = CGSize(width: CGFloat(width), height: width == 900 ? 160 : 230)
            #if os(macOS)
            await renderInWindow(list, name: "snooze-rows-\(width)", dark: false, size: size)
            #else
            render(list, name: "snooze-rows-\(width)", dark: false, size: size)
            #endif
        }
    }

    /// A parent says how far along it is ("3 of 5") by its source's own count; a finished count turns green.
    @MainActor @Test func drawsProgressRows() async throws {
        func task(_ id: Int, _ title: String, _ source: String, _ done: Int, _ total: Int) throws -> PMTask {
            let decoder = JSONDecoder()
            decoder.keyDecodingStrategy = .convertFromSnakeCase
            return try decoder.decode(PMTask.self, from: Data(##"{"id":\##(id),"title":"\##(title)","source":"\##(source)","state":"active","focus":false,"client_name":"Acme Co","client_color":"#3b82f6","project_name":"Site Rebuild","children_done":\##(done),"children_total":\##(total)}"##.utf8))
        }
        let rows = [try task(1, "Launch the new site", "github", 3, 5), try task(2, "Collect the client's content", "clickup", 1, 4), try task(3, "Migrate the mailboxes", "jira", 2, 2)]
        for width in [900, 390] {
            let list = VStack(spacing: 0) {
                GroupHeader(title: "In progress", icon: "circle-dot")
                ForEach(rows) { TaskRow(task: $0) }
            }
            let size = CGSize(width: CGFloat(width), height: width == 900 ? 190 : 330)
            #if os(macOS)
            await renderInWindow(list, name: "progress-rows-\(width)", dark: false, size: size)
            #else
            render(list, name: "progress-rows-\(width)", dark: false, size: size)
            #endif
        }
    }

    /// The Clients list with each client's retainer under it: hours used out of the total, the slim bar with the pace line, and a chip for behind, on or ahead of pace.
    @MainActor @Test func drawsClientsWithRetainers() async throws {
        let items = try RetainerSamples.items()
        let clients = items.enumerated().map { index, item in
            Client(id: item.clientId, slug: item.client, name: item.clientName, color: item.clientColor, projectCount: index + 1, openCount: 3 * index + 2, retainerHours: item.retainer.hours, retainerPeriod: item.retainer.period)
        } + [Client(id: 9, slug: "plain", name: "No Retainer Ltd", color: "#6b7280", projectCount: 1, openCount: 4)]
        for width in [900, 390] {
            let page = VStack(spacing: 0) {
                PageTitle("Clients")
                Divider().overlay(Theme.divider)
                ClientsList(clients: clients, retainers: items)
            }
            let size = CGSize(width: CGFloat(width), height: width == 900 ? 380 : 440)
            #if os(macOS)
            await renderInWindow(page, name: "clients-retainers-\(width)", dark: false, size: size)
            #else
            render(page, name: "clients-retainers-\(width)", dark: false, size: size)
            #endif
        }
    }

    /// The Clients list with its status menu, and a paused and a done client listing their status after the name.
    @MainActor @Test func drawsClientsByStatus() async throws {
        let clients = [
            Client(id: 1, slug: "acme", name: "Acme Co", color: "#3b82f6", status: "active", projectCount: 3, openCount: 12),
            Client(id: 2, slug: "hooli", name: "Hooli", color: "#8b5cf6", status: "active", projectCount: 2, openCount: 7),
            Client(id: 3, slug: "globex", name: "Globex", color: "#f59e0b", status: "paused", projectCount: 1, openCount: 2),
            Client(id: 4, slug: "initech", name: "Initech", color: "#94a3b8", status: "done", projectCount: 2, openCount: 0)
        ]
        for width in [900, 390] {
            let page = VStack(spacing: 0) {
                PageTitle("Clients")
                Divider().overlay(Theme.divider)
                HStack(spacing: 10) {
                    RichMenuPicker(selection: .constant("all"), options: [
                        .init("active", "Active", mark: .symbol("circle-dot", Theme.inProgress)),
                        .init("paused", "Paused", mark: .symbol("circle-pause", Theme.secondary)),
                        .init("done", "Done", mark: .symbol("circle-check", Theme.success)),
                        .init("all", "All", mark: .symbol("layers"))
                    ]).fixedSize()
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 14).padding(.vertical, 8)
                Divider().overlay(Theme.divider)
                ClientsList(clients: clients, retainers: [])
            }
            let size = CGSize(width: CGFloat(width), height: 330)
            #if os(macOS)
            await renderInWindow(page, name: "clients-status-\(width)", dark: false, size: size)
            #else
            render(page, name: "clients-status-\(width)", dark: false, size: size)
            #endif
        }
    }

    /// The launcher's lines, drawn without its scroll view and text field (which a snapshot cannot draw).
    @MainActor @Test func drawsTheLauncher() {
        for dark in [true, false] {
            // The last one is ⇥ pressed twice (the second line outlined) with ⌘ held (the numbers).
            for (query, held) in [("", false), ("task", false), ("", true)] {
                let model = LauncherModel()
                model.query = query
                model.rebuild()
                if held { model.tab(back: false); model.tab(back: false); model.commandHeld = true }
                var sections: [(title: String, items: [LauncherItem])] = []
                for item in model.items {
                    if let index = sections.firstIndex(where: { $0.title == item.section }) { sections[index].items.append(item) } else { sections.append((item.section, [item])) }
                }
                let list = VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 10) {
                        Lucide("search").foregroundStyle(Theme.secondary)
                        Text(query.isEmpty ? "Search tasks and projects, or plan your day" : query).font(.system(size: 17)).foregroundStyle(query.isEmpty ? Theme.tertiary : Theme.primary)
                        Spacer()
                    }
                    .padding(.horizontal, 16).frame(height: 54)
                    Divider().overlay(Theme.divider)
                    ForEach(sections, id: \.title) { section in
                        Text(section.title).font(Theme.tiny.weight(.medium)).foregroundStyle(Theme.tertiary).padding(.horizontal, 16).padding(.top, 10).padding(.bottom, 4)
                        ForEach(section.items) { item in
                            LauncherRow(item: item, selected: held ? item.id == model.selection : item.id == model.items.first?.id, outlined: held && item.id == model.selection,
                                        number: held ? model.number(of: item) : nil)
                        }
                    }
                }
                #if os(macOS)
                render(list, name: "launcher\(held ? "-numbers" : query.isEmpty ? "" : "-typed")", dark: dark, size: CGSize(width: 680, height: 380))
                #else
                render(list, name: "launcher-phone\(query.isEmpty ? "" : "-typed")", dark: dark, size: CGSize(width: 390, height: 420))
                #endif
            }
        }
    }

    /// The launcher's Sweep Follow-ups command and its empty-state line, with made-up waiting tasks (the Create and Follow up sections only).
    @MainActor @Test func drawsTheLauncherSweepLines() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        func waiting(_ id: Int, _ title: String, who: String, followUp: Int) throws -> PMTask {
            try decoder.decode(PMTask.self, from: Data(#"{"id":\#(id),"title":"\#(title)","source":"linear","focus":false,"state":"open","hold":"waiting","hold_note":"\#(who)","follow_up_on":"\#(Day.adding(-followUp, to: Day.today()))","client_name":"Acme Co"}"#.utf8))
        }
        let before = Shared.session.waitingTasks
        defer { Shared.session.waitingTasks = before }
        Shared.session.waitingTasks = [try waiting(1, "Signed contract for the site rebuild", who: "Dana at Acme", followUp: 7), try waiting(2, "Logo files in vector format", who: "Sam from Globex", followUp: 1), try waiting(3, "Confirm the hosting plan", who: "Priya", followUp: 0)]
        let model = LauncherModel()
        model.rebuild()
        let shown = model.items.filter { ["Actions", "Follow up"].contains($0.section) }
        let list = VStack(alignment: .leading, spacing: 0) {
            ForEach(["Actions", "Follow up"], id: \.self) { title in
                Text(title).font(Theme.tiny.weight(.medium)).foregroundStyle(Theme.tertiary).padding(.horizontal, 16).padding(.top, 10).padding(.bottom, 4)
                ForEach(shown.filter { $0.section == title }) { item in
                    LauncherRow(item: item, selected: item.id == "sweep-due", outlined: false, number: nil)
                }
            }
        }
        #if os(macOS)
        render(list, name: "launcher-sweep", dark: false, size: CGSize(width: 680, height: 400))
        #else
        render(list, name: "launcher-sweep-phone", dark: false, size: CGSize(width: 390, height: 460))
        #endif
    }

    /// The new-plan form, which the Plan page shows.
    @MainActor @Test func drawsTheNewPlanForm() async throws {
        let today = Day.today()
        for dark in [true, false] {
            #if os(macOS)
            await renderInWindow(PlanStart(kind: "day", date: today) { _ in }, name: "plan-start", dark: dark, size: CGSize(width: 700, height: 620))
            await renderInWindow(PlanStart(kind: "week", date: Day.monday(of: today)) { _ in }, name: "plan-start-week", dark: dark, size: CGSize(width: 700, height: 620))
            await renderInWindow(PlanStart(kind: "day", date: today) { _ in }, name: "plan-start-phone", dark: dark, size: CGSize(width: 390, height: 640))
            await renderInWindow(PlanStart(kind: "day", date: Day.adding(-3, to: today), past: true) { _ in }, name: "plan-start-past", dark: dark, size: CGSize(width: 700, height: 620))
            await renderInWindow(HStack(spacing: 10) { Button("Re-run") {}.buttonStyle(.quiet); Button("Approve & book") {}.buttonStyle(.prominent); Button("Mark done") {}.buttonStyle(.tinted(Theme.success)); Button("Disabled") {}.buttonStyle(.quiet).disabled(true) }.padding(20),
                                 name: "buttons", dark: dark, size: CGSize(width: 520, height: 70))
            #else
            render(HStack(spacing: 10) { Button("Re-run") {}.buttonStyle(.quiet); Button("Approve & book") {}.buttonStyle(.prominent) }.padding(20), name: "buttons-ios", dark: dark, size: CGSize(width: 390, height: 80))
            #endif
        }
    }

    /// The Today page's list: events among the tasks, with late and important tasks marked.
    @MainActor @Test func drawsTheTodayList() async throws {
        let today = Day.today()
        func task(_ id: Int, _ title: String, due: String? = nil, planned: String? = nil, priority: String? = nil, focus: Bool = false) -> PMTask {
            PMTask(id: id, title: title, source: "linear", state: "open", priority: priority, dueDate: due, plannedFor: planned, focus: focus, clientName: "Acme Co", projectName: "Marketing site")
        }
        func event(_ key: String, _ title: String, _ start: String, _ end: String, allDay: Bool = false) -> CalendarEvent {
            CalendarEvent(key: key, title: title, allDay: allDay, free: false, days: [today], location: nil, startLocal: "\(today)T\(start)", endLocal: "\(today)T\(end)", calendar: "Work", color: "#019eff", videoUrl: nil)
        }
        let late = [task(1, "Fix checkout redirect loop", due: Day.adding(-3, to: today)), task(2, "Send revised quote", planned: Day.adding(-1, to: today))]
        let todays = [task(3, "Update DNS records", due: today), task(4, "Review pull request", planned: today, focus: true), task(5, "Write launch announcement", planned: today, priority: "Urgent")]
        let events = [event("a", "Company offsite", "00:00", "23:59", allDay: true), event("b", "Team standup", "09:00", "09:15"), event("c", "Acme weekly sync", "11:30", "12:00"), event("d", "Sprint retro", "16:00", "17:00")]
        let times = [4: "\(today)T10:00", 5: "\(today)T14:30"]
        let sections = [
            TaskSection(title: "Overdue", tasks: [], entries: DayAgenda.entries(day: today, today: today, tasks: late, events: [])),
            TaskSection(title: "Today", tasks: [], entries: DayAgenda.entries(day: today, today: today, tasks: todays, events: events, times: times))
        ]
        for dark in [true, false] {
            #if os(macOS)
            await renderInWindow(ScrollView { TaskSections(sections: sections) }, name: "today-list", dark: dark, size: CGSize(width: 900, height: 620))
            await renderInWindow(ScrollView { TaskSections(sections: sections) }, name: "today-list-phone", dark: dark, size: CGSize(width: 390, height: 900))
            // An event's icon stays under the tasks' status circles whether or not the rows show their source (a session of its own, which nothing refreshes).
            for shown in [true, false] {
                let quiet = AppSession(connection: Connection(url: "http://127.0.0.1:1", token: "none"))
                quiet.taskPreview = TaskPreview().setting(.source, shown: shown)
                await renderInWindow(ScrollView { TaskSections(sections: sections) }, name: "today-list-source-\(shown ? "on" : "off")", dark: dark, size: CGSize(width: 900, height: 620), session: quiet)
            }
            #else
            render(ScrollView { TaskSections(sections: sections) }, name: "today-list-ios", dark: dark, size: CGSize(width: 390, height: 900))
            #endif
        }
    }

    /// The Today page's title row: the day's name with its date beside it, the plan's status under it, and the plan's buttons.
    @MainActor @Test func drawsTheTodayTitle() async {
        for dark in [true, false] {
            #if os(macOS)
            await renderInWindow(VStack(spacing: 0) {
                PageTitle(title: "Tomorrow", subtitle: "Booked: 3h across 3 blocks", detail: "Mon, Dec 14") { Button("Open plan") {}.buttonStyle(.quiet) }
                PageTitle(title: "Wed, Dec 16", subtitle: "Not planned") { Button("Today") {}.buttonStyle(.quiet) }
            }, name: "today-title", dark: dark, size: CGSize(width: 700, height: 130))
            #endif
        }
    }

    /// The Today page's combined view: tasks on the left, each beside its block on the right, events across both.
    @MainActor @Test func drawsTheCombinedDay() async throws {
        let today = Day.today()
        func task(_ id: Int, _ title: String, due: String? = nil, priority: String? = nil, focus: Bool = false) -> PMTask {
            PMTask(id: id, title: title, source: "linear", state: "open", priority: priority, dueDate: due, plannedFor: today, focus: focus, clientName: "Acme Co", projectName: "Marketing site")
        }
        func event(_ key: String, _ title: String, _ start: String, _ end: String, link: String? = nil) -> CalendarEvent {
            CalendarEvent(key: key, title: title, allDay: false, free: false, days: [today], location: link, startLocal: "\(today)T\(start)", endLocal: "\(today)T\(end)", calendar: "Work", color: "#019eff", videoUrl: link)
        }
        func block(_ id: String, _ title: String, _ start: String, _ end: String, minutes: Int, tasks: [Int]) -> PlanBlock {
            PlanBlock(id: id, taskId: tasks.count == 1 ? tasks[0] : nil, title: title, startLocal: "\(today)T\(start)", endLocal: "\(today)T\(end)", minutes: minutes, reason: nil, onCalendar: false,
                      tasks: tasks.map { TaskRef(id: $0, title: "Task \($0)") })
        }
        var launch = task(4, "Launch Checklist", due: Day.adding(1, to: today), focus: true)
        launch.clientName = "Flashcut CNC"
        launch.projectName = "flashcutcnc.com Revamp"
        var late = task(5, "Consider moving the PDF flows to the website", due: Day.adding(-2, to: today))
        late.plannedFor = Day.adding(-2, to: today)
        let tasks = [task(1, "Code Audit", due: Day.adding(1, to: today), priority: "high"), task(2, "User-deletable weight entries", due: Day.adding(1, to: today)),
                     task(3, "Reconfigure Coaching Page per Chat", due: today), launch,
                     late]
        let rows = CombinedDay.rows(day: today, today: today, tasks: tasks,
                                    events: [event("a", "Workout", "08:30", "09:30"), event("b", "Meeting with Ron Worth", "13:00", "13:30", link: "https://app.clickup.com/90141390162/chat/r/2kydgxaj-16734/syncup")],
                                    blocks: [block("b1", "Meal Plans", "09:30", "12:30", minutes: 180, tasks: [1, 2, 3]), block("b2", "Flashcut CNC: Revamp", "14:00", "15:00", minutes: 60, tasks: [4])],
                                    lunch: PlanSpan(startLocal: "\(today)T12:30", endLocal: "\(today)T13:00"),
                                    free: [PlanSpan(startLocal: "\(today)T13:30", endLocal: "\(today)T14:00"), PlanSpan(startLocal: "\(today)T15:00", endLocal: "\(today)T17:00")])
        let unplanned = CombinedDay.rows(day: today, today: today, tasks: tasks, events: [event("a", "Workout", "08:30", "09:30"), event("b", "Meeting with Ron Worth", "13:00", "13:30")], blocks: [])
        for dark in [true, false] {
            #if os(macOS)
            await renderInWindow(ScrollView { CombinedDayView(rows: rows) }, name: "today-combined", dark: dark, size: CGSize(width: 1000, height: 560))
            // With no plan: the same list, the events among the tasks, and each task's project.
            await renderInWindow(ScrollView { CombinedDayView(rows: unplanned) }, name: "today-unplanned", dark: dark, size: CGSize(width: 1000, height: 460))
            await renderInWindow(ScrollView { CombinedDayView(rows: unplanned, stacked: true) }, name: "today-unplanned-phone", dark: dark, size: CGSize(width: 390, height: 620))
            await renderInWindow(ScrollView { CombinedDayView(rows: rows, stacked: true) }, name: "today-planned-phone", dark: dark, size: CGSize(width: 390, height: 760))
            #endif
        }
    }

    #if os(macOS)
    @MainActor @Test func drawsTheShortcutSettings() {
        for dark in [true, false] {
            render(VStack(alignment: .leading, spacing: 14) {
                Text("Keyboard shortcuts").font(Theme.small.weight(.medium)).foregroundStyle(Theme.tertiary)
                ForEach(ShortcutAction.allCases) { action in
                    HStack(alignment: .top) { Text(action.title).font(Theme.body); Spacer(); ShortcutRecorder(action: action) }
                }
                Text("They work from any app while pm is running. Click a shortcut, then press the keys you want (hold Control, Option or Command).").font(Theme.small).foregroundStyle(Theme.secondary)
            }.padding(20), name: "shortcut-settings", dark: dark, size: CGSize(width: 520, height: 200))
        }
    }
    #endif

    @MainActor @Test func drawsNotesSyncStatus() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        func status(_ json: String) throws -> NotesSyncStatus { try decoder.decode(NotesSyncStatus.self, from: Data(json.utf8)) }
        func note(_ json: String) throws -> PMNote { try decoder.decode(PMNote.self, from: Data(json.utf8)) }
        let at = ISO8601DateFormatter().string(from: Date().addingTimeInterval(-120))
        let states = [
            try status(#"{"agent":{"online":true},"last":{"at":"\#(at)","ok":true},"notes":4,"waiting":0,"conflict_copies":0}"#),
            try status(#"{"agent":{"online":true},"last":{"at":"\#(at)","ok":true},"notes":4,"waiting":2,"conflict_copies":1}"#),
            try status(#"{"agent":{"online":true},"last":{"at":"\#(at)","ok":false,"error":"~/.pm/notes is missing, so nothing was synced"},"notes":4,"waiting":2,"conflict_copies":0}"#),
            try status(#"{"agent":{"online":false},"last":{"at":"\#(at)","ok":true},"notes":4,"waiting":0,"conflict_copies":0}"#)
        ]
        let notes = [
            try note(##"{"id":1,"path":"Acme Co/Site/Kickoff.md","title":"Kickoff","version":3,"updated_at":"\##(at)","mac_sync":"waiting","client":{"id":1,"slug":"acme-co","name":"Acme Co","color":"#ff0000"},"project":{"id":7,"name":"Site"}}"##),
            try note(##"{"id":2,"path":"Acme Co/Site/Kickoff (conflict 2026-12-09).md","title":"Kickoff (conflict 2026-12-09)","version":1,"updated_at":"\##(at)","mac_sync":"synced","conflict_copy":true,"client":{"id":1,"slug":"acme-co","name":"Acme Co","color":"#ff0000"},"project":{"id":7,"name":"Site"}}"##),
            try note(#"{"id":3,"path":"Scratch.md","title":"Scratch","version":2,"updated_at":"\#(at)","mac_sync":"synced"}"#)
        ]
        let page = VStack(spacing: 0) {
            ForEach(Array(states.enumerated()), id: \.offset) { _, state in NotesSyncLine(status: state, syncNow: {}) }
            ForEach(notes) { NoteRow(note: $0); Divider().overlay(Theme.divider) }
        }
        for dark in [true, false] {
            render(page, name: "notes-sync", dark: dark, size: CGSize(width: 900, height: 330))
            render(page, name: "notes-sync-phone", dark: dark, size: CGSize(width: 390, height: 520))
        }
    }

    @MainActor @Test func drawsTheDayTimeline() {
        let events = [PlanEvent(id: "e1", title: "Standup", startLocal: "2026-12-09T09:30", endLocal: "2026-12-09T10:00", busy: true, allDay: false, calendar: "Work", pm: false),
                      PlanEvent(id: "e2", title: "Client call: Globex", startLocal: "2026-12-09T13:00", endLocal: "2026-12-09T14:00", busy: true, allDay: false, calendar: "Work", pm: false)]
        let blocks = [PlanBlock(id: "b1", taskId: 1, title: "Review claude automations", startLocal: "2026-12-09T08:30", endLocal: "2026-12-09T09:30", minutes: 60, reason: "overdue", onCalendar: false),
                      PlanBlock(id: "b2", taskId: 2, title: "Search plugin", startLocal: "2026-12-09T10:10", endLocal: "2026-12-09T11:40", minutes: 90, reason: nil, onCalendar: false),
                      PlanBlock(id: "b3", taskId: 3, title: "Move DNS", startLocal: "2026-12-09T14:10", endLocal: "2026-12-09T14:55", minutes: 45, reason: nil, onCalendar: true)]
        for dark in [true, false] {
            render(VStack(alignment: .leading) {
                PageTitle(title: "Plan", subtitle: "Wed, Dec 9") { Button("Approve & book") {}.buttonStyle(.prominent) }
                DayTimeline(events: events, blocks: blocks, start: "08:30", end: "16:30").padding(20)
            }, name: "plan", dark: dark, size: CGSize(width: 620, height: 560))
        }
    }
}

#if os(macOS)
private struct NewTaskChips: View {
    @State private var rule: RepeatRule? = RepeatRule(every: 1, unit: "week", from: "due")
    @State private var days: Int? = 0
    @State private var agent: ScheduleAgent? = ScheduleAgent(type: "coding")

    var body: some View {
        FlowLayout(spacing: 6) {
            RepeatField(rule: $rule, due: Date(), compact: true)
            ShowField(days: $days)
            AgentScheduleField(agent: $agent, repos: ["/Users/example/shop"], designReady: false, compact: true)
        }
        .padding(12)
    }
}
#endif
