import SwiftUI
import Testing
import SeferUI
import SeferBrand
@testable import PM

#if os(macOS)
private final class UnseenWindow: NSWindow {
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
    override var isKeyWindow: Bool { true }
    override var isMainWindow: Bool { true }
}
#endif

/// The task page's review card with an AI review on it, drawn off screen: `TEST_RUNNER_PM_SNAPSHOTS=/some/dir make test`.
@MainActor
struct AIReviewSnapshotTests {
    /// `scrolled` moves the view's first scrolling part down by that much (the Mac only).
    private func draw(_ view: some View, name: String, size: CGSize, dark: Bool = false, scrolled: CGFloat = 0) async {
        guard let directory = ProcessInfo.processInfo.environment["PM_SNAPSHOTS"] else { return }
        let content = view.frame(width: size.width, height: size.height, alignment: .top).background(Theme.canvas).calmLook()
            .environment(Shared.session).environment(Shared.router).brandTheme(.pm)
        let file = URL(fileURLWithPath: directory).appending(path: "\(name)-\(dark ? "dark" : "light").png")
        #if os(macOS)
        let hosting = NSHostingView(rootView: content)
        let window = UnseenWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled], backing: .buffered, defer: false)
        window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        window.contentView = hosting
        window.setFrameOrigin(NSPoint(x: -20000, y: -20000))
        window.orderFrontRegardless()
        for _ in 0..<6 {
            try? await Task.sleep(for: .milliseconds(100))
            hosting.layoutSubtreeIfNeeded()
        }
        if scrolled > 0, let scroll = Self.scrollView(in: hosting) {
            scroll.contentView.scroll(to: NSPoint(x: 0, y: scrolled))
            scroll.reflectScrolledClipView(scroll.contentView)
            try? await Task.sleep(for: .milliseconds(300))
        }
        guard let bitmap = hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds) else { return }
        hosting.cacheDisplay(in: hosting.bounds, to: bitmap)
        try? bitmap.representation(using: .png, properties: [:])?.write(to: file)
        window.orderOut(nil)
        #else
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else { return }
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(origin: .zero, size: size)
        window.overrideUserInterfaceStyle = dark ? .dark : .light
        let controller = UIHostingController(rootView: content)
        // A simulator with insets at one side (an open Duo) would otherwise push the picture across.
        controller.safeAreaRegions = []
        window.rootViewController = controller
        window.isHidden = false
        try? await Task.sleep(for: .milliseconds(600))
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        try? image.pngData()?.write(to: file)
        window.isHidden = true
        #endif
    }

    #if os(macOS)
    private static func scrollView(in view: NSView) -> NSScrollView? {
        view as? NSScrollView ?? view.subviews.lazy.compactMap { scrollView(in: $0) }.first
    }
    #endif

    private func card(_ review: AIReview?, head: String = "aaa111", unfolded: Bool = false) throws -> some View {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let task = try decoder.decode(PMTask.self, from: Data(#"{"id":1,"title":"Fix the checkout redirect","source":"pm","state":"open","focus":false,"project_repos":["/Users/example/shop"]}"#.utf8))
        let details = try decoder.decode(PullRequestDetails.self, from: Data(#"{"number":412,"title":"Fix the checkout redirect","url":"https://github.com/globex/shop/pull/412","state":"open","pr_checks":"passing","pr_mergeable":"mergeable","head_sha":"\#(head)","can_merge":true}"#.utf8))
        var pull = TaskPullRequest(url: "https://github.com/globex/shop/pull/412")
        pull.status = details.standing
        return ReviewCardView(task: task, pull: pull, details: details, artifacts: TaskArtifactsLoader(), review: review, unfolded: unfolded, askForChange: {}, merged: {})
            .padding(16)
    }

    @Test func drawsTheReviewCard() async throws {
        let recent = Date(timeIntervalSinceNow: -600)
        let findings = try AIReviewFixtures.review(started: recent)
        for dark in [false, true] {
            await draw(try card(findings), name: "ai-review-findings", size: CGSize(width: 760, height: 520), dark: dark)
            await draw(try card(findings), name: "ai-review-findings-phone", size: CGSize(width: 390, height: 720), dark: dark)
        }
        let none = try card(nil)
        let running = try card(try AIReviewFixtures.review(status: "running", started: Date(timeIntervalSinceNow: -200)))
        let passed = try card(try AIReviewFixtures.review(status: "passed", started: recent), unfolded: true)
        let sent = try card(try AIReviewFixtures.review(sentAt: "2026-12-01T11:00:00.000Z", started: recent))
        let stale = try card(findings, head: "bbb222")
        let failed = try card(try AIReviewFixtures.review(status: "failed"))
        let states = VStack(spacing: 0) { none; running; passed; sent; stale; failed }
        await draw(states, name: "ai-review-states", size: CGSize(width: 760, height: 980))
        await draw(states, name: "ai-review-states-phone", size: CGSize(width: 390, height: 1400))
    }

    #if os(macOS)
    @Test func drawsTheProjectsSwitch() async {
        var draft = ProjectDraft(clientId: 1)
        draft.name = "Shop"
        draft.aiReview = true
        await draw(ProjectFormView(seed: draft), name: "ai-review-project", size: CGSize(width: 560, height: 720), scrolled: 620)
    }
    #endif
}
