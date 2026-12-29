import SwiftUI
import Testing
import SeferUI
import SeferBrand
@testable import PM

#if os(macOS)
private final class AwayWindow: NSWindow {
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
    override var isKeyWindow: Bool { true }
    override var isMainWindow: Bool { true }
}

/// Draws the Mac window's own layout (the sidebar and the page) against the local stack's demo data, off screen:
/// `TEST_RUNNER_PM_SNAPSHOTS=/some/dir TEST_RUNNER_PM_LIVE_API=1`. Only reads; skipped without both.
@MainActor
struct RedesignSnapshotTests {
    private var directory: String? {
        let environment = ProcessInfo.processInfo.environment
        return environment["PM_LIVE_API"] == "1" ? environment["PM_SNAPSHOTS"] : nil
    }

    private func draw(_ view: some View, name: String, size: CGSize, dark: Bool = false, to directory: String) async {
        let hosting = NSHostingView(rootView: view.frame(width: size.width, height: size.height).background(size.width < 600 ? Theme.canvas : Theme.chrome).calmLook()
            .environment(Shared.session).environment(Shared.router).brandTheme(.pm))
        let window = AwayWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled], backing: .buffered, defer: false)
        window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        window.contentView = hosting
        window.setFrameOrigin(NSPoint(x: -20000, y: -20000))
        window.orderFrontRegardless()
        for _ in 0..<40 {
            try? await Task.sleep(for: .milliseconds(100))
            hosting.layoutSubtreeIfNeeded()
        }
        guard let bitmap = hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds) else { return }
        hosting.cacheDisplay(in: hosting.bounds, to: bitmap)
        try? bitmap.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: directory).appending(path: "\(name).png"))
        window.orderOut(nil)
    }

    private var shell: some View {
        SidebarSplit(isSidebarHidden: false) { Sidebar() } page: { Detail() }.environment(\.sidebarShown, true)
    }

    /// Today as it is while a block runs: the demo plan's second block moved to now (in memory only).
    private func currentBlock(_ session: AppSession, wide: CGSize, to directory: String) async {
        guard var content = try? await TodayScreen.load(session, day: Day.today()), var plan = content.plan, plan.blocks.count > 1 else { return }
        let now = Clock.minutes(Day.nowLocal())
        let start = max(0, now - 30), end = min(24 * 60 - 1, now + 105)
        plan.blocks[1].startLocal = "\(Day.today())T\(Clock.text(start))"
        plan.blocks[1].endLocal = "\(Day.today())T\(Clock.text(end))"
        content.plan = plan
        let rows = TodayScreen.combinedRows(content)
        let day = ScrollView { VStack(spacing: 0) { CombinedDayView(rows: rows, plan: plan); WorkingLine() } }.background(Theme.canvas)
        await draw(day, name: "today-current-block", size: CGSize(width: 940, height: 760), to: directory)
        await draw(day, name: "today-current-block-phone", size: CGSize(width: 390, height: 1100), to: directory)
    }

    @Test func screens() async {
        guard let directory else { return }
        let session = Shared.session
        let router = Shared.router
        await session.loadOverviewIfChanged()
        await session.loadAttention()
        session.pinnedProjectIDs = ["Booking app", "Brand site", "Portfolio redesign"].compactMap { name in session.projects.first { $0.name == name }?.id }
        let wide = CGSize(width: 1280, height: 800)
        await currentBlock(session, wide: wide, to: directory)

        router.show(.today)
        await draw(shell, name: "today", size: wide, to: directory)
        await draw(TodayScreen(), name: "today-phone", size: CGSize(width: 390, height: 1100), to: directory)

        router.show(.attention)
        await draw(shell, name: "needs-me", size: wide, to: directory)
        await draw(AttentionScreen(), name: "needs-me-phone", size: CGSize(width: 390, height: 1100), to: directory)

        router.show(.tasks)
        router.open(.task(17))
        await draw(shell, name: "task", size: CGSize(width: 1280, height: 1250), to: directory)
        await draw(TaskDetailView(id: 17, pushed: true), name: "task-phone", size: CGSize(width: 390, height: 1900), to: directory)

        router.show(.clients)
        router.open(.client("lumen-health"))
        await draw(shell, name: "client", size: CGSize(width: 1280, height: 1000), to: directory)
        await draw(ClientDetailScreen(slug: "lumen-health"), name: "client-phone", size: CGSize(width: 390, height: 1500), to: directory)
        router.show(.today)

        // The retainer's figure, which needs Biz and so is made up here; and the task as the pane beside a list draws it.
        let json = #"{"configured":true,"available":true,"period":"monthly","usedMinutes":510,"retainerMinutes":600,"percent":85,"elapsedPercent":90,"pace":"on_track"}"#
        if let retainer = try? JSONDecoder().decode(Retainer.self, from: Data(json.utf8)), let detail: ClientDetail = try? await session.get("/clients/lumen-health") {
            await draw(ClientFacts(client: detail.client, retainer: retainer) {}.padding(24), name: "client-facts", size: CGSize(width: 900, height: 160), to: directory)
        }
        await draw(TaskDetailView(id: 17), name: "task-pane", size: CGSize(width: 520, height: 1500), to: directory)
    }
}
#endif
