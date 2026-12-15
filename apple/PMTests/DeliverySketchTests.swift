import SwiftUI
import Testing
@testable import PM

/// SDC-160: a sketch of how GitHub Actions and deployments could sit on a pull request's page on the Mac (docs/source-data.md). Sample
/// data only, nothing is wired to the API: this draws it to a PNG so the idea can be judged in the app's own look.
/// `TEST_RUNNER_PM_SNAPSHOTS=/some/dir make test`.
private struct DeliverySketch: View {
    enum Tone { case quiet, merged, good, bad }
    struct Event: Identifiable {
        let id = UUID(); var icon: String; var tone: Tone; var title: String; var detail: String?; var address: String? = nil; var time: String; var actions: [String] = []
    }

    let events = [
        Event(icon: "circle-check", tone: .quiet, title: "Checks passed", detail: "lint, test and build · 3m 12s", time: "11:00"),
        Event(icon: "eye", tone: .quiet, title: "Preview ready", detail: nil, address: "pr-42.preview.example.com", time: "11:02"),
        Event(icon: "git-merge", tone: .merged, title: "dana merged this into main", detail: "3f9c2ab", time: "11:40"),
        Event(icon: "rocket", tone: .good, title: "Deployed to staging", detail: "2m 04s", address: "staging.example.com", time: "11:46"),
        Event(icon: "circle-x", tone: .bad, title: "Production deploy failed", detail: "at “Run migrations” after 1m 48s", time: "11:52", actions: ["View log", "Re-run", "Fix with agent"])
    ]

    private func color(_ tone: Tone) -> Color {
        switch tone {
        case .quiet: Theme.tertiary
        case .merged: Color(red: 0.58, green: 0.45, blue: 0.86)
        case .good: Theme.success
        case .bad: Theme.danger
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Text("Delivery").font(Theme.heading)
                Text("production is behind main").font(Theme.small).foregroundStyle(Theme.danger)
                Spacer()
                Text("3 workflows · 3 deploys").font(Theme.small).foregroundStyle(Theme.tertiary)
            }
            .padding(.bottom, 10)
            ForEach(Array(events.enumerated()), id: \.element.id) { index, event in
                HStack(alignment: .top, spacing: 10) {
                    // The gutter: the icon, and a hairline joining it to the next event.
                    VStack(spacing: 0) {
                        Rectangle().fill(index == 0 ? .clear : Theme.divider).frame(width: 1, height: 6)
                        Lucide(event.icon, size: 14).foregroundStyle(color(event.tone)).frame(height: 18)
                        Rectangle().fill(index == events.count - 1 ? .clear : Theme.divider).frame(width: 1).frame(maxHeight: .infinity)
                    }
                    .frame(width: 18)
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 6) {
                            Text(event.title).font(Theme.body).foregroundStyle(event.tone == .bad ? Theme.danger : Theme.primary)
                            if let detail = event.detail { Text(detail).font(Theme.small).foregroundStyle(Theme.tertiary) }
                            Spacer(minLength: 8)
                            Text(event.time).font(Theme.small).foregroundStyle(Theme.tertiary)
                        }
                        .padding(.top, 6)
                        if let address = event.address {
                            HStack(spacing: 4) { Text(address).font(Theme.small).foregroundStyle(Theme.secondary); Lucide("external-link", size: 10).foregroundStyle(Theme.tertiary) }
                        }
                        if !event.actions.isEmpty {
                            HStack(spacing: 4) {
                                ForEach(event.actions, id: \.self) { action in
                                    Text(action).font(Theme.small).foregroundStyle(Theme.secondary)
                                        .padding(.horizontal, 7).padding(.vertical, 2).background(Theme.hover, in: RoundedRectangle(cornerRadius: 5))
                                }
                            }
                        }
                    }
                    .padding(.bottom, 8)
                }
                .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(20)
    }
}

struct DeliverySketchTests {
    @Test @MainActor func drawsTheDeploymentSteps() async {
        guard let directory = ProcessInfo.processInfo.environment["PM_SNAPSHOTS"] else { return }
        #if os(macOS)
        for dark in [false, true] {
            let size = CGSize(width: 560, height: 300)
            let hosting = NSHostingView(rootView: DeliverySketch().frame(width: size.width, height: size.height, alignment: .topLeading).background(Theme.canvas))
            let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled], backing: .buffered, defer: false)
            window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
            window.contentView = hosting
            NSApp.activate()
            window.makeKeyAndOrderFront(nil)
            for _ in 0..<6 {
                try? await Task.sleep(for: .milliseconds(100))
                hosting.layoutSubtreeIfNeeded()
            }
            guard let bitmap = hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds) else { return }
            hosting.cacheDisplay(in: hosting.bounds, to: bitmap)
            try? bitmap.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: directory).appending(path: "delivery-steps-\(dark ? "dark" : "light").png"))
            window.orderOut(nil)
        }
        #endif
    }
}
