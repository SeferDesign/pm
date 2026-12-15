import SwiftUI
import Testing
@testable import PM

/// SDC-160: a sketch of how GitHub Actions and deployments could sit on a pull request's page on the Mac (docs/source-data.md). Sample
/// data only, nothing is wired to the API: this draws it to a PNG so the idea can be judged in the app's own look.
/// `TEST_RUNNER_PM_SNAPSHOTS=/some/dir make test`.
private struct DeliverySketch: View {
    enum Stage { case done, failed, waiting }
    struct Step: Identifiable { let id = UUID(); var title: String; var detail: String; var stage: Stage }
    struct Deploy: Identifiable {
        let id = UUID(); var environment: String; var ref: String; var line: String; var address: String?; var stage: Stage; var actions: [String]
    }

    let steps = [
        Step(title: "Checks", detail: "passed · 3m 12s", stage: .done), Step(title: "Preview", detail: "ready · 11:02", stage: .done),
        Step(title: "Merged", detail: "by dana · 11:40", stage: .done), Step(title: "Staging", detail: "deployed · 11:46", stage: .done),
        Step(title: "Production", detail: "failed · 11:52", stage: .failed)
    ]
    let deploys = [
        Deploy(environment: "production", ref: "main @ 3f9c2ab", line: "Failed at “Run migrations” after 1m 48s", address: nil, stage: .failed, actions: ["View log", "Re-run", "Fix with agent"]),
        Deploy(environment: "staging", ref: "main @ 3f9c2ab", line: "Succeeded in 2m 04s", address: "staging.example.com", stage: .done, actions: ["Open"]),
        Deploy(environment: "preview · pr-42", ref: "feature/dns @ 81be07d", line: "Ready · removed when the pull request closes", address: "pr-42.preview.example.com", stage: .done, actions: ["Open"])
    ]

    private func color(_ stage: Stage) -> Color { stage == .done ? Theme.success : stage == .failed ? Theme.danger : Theme.inProgress }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Delivery").font(Theme.heading)
                Spacer()
                Chip("Production deploy failed", icon: "circle-x", tint: Theme.danger)
            }
            .padding(.bottom, 12)
            HStack(alignment: .top, spacing: 0) {
                ForEach(Array(steps.enumerated()), id: \.element.id) { index, step in
                    VStack(spacing: 5) {
                        ZStack {
                            HStack(spacing: 0) {
                                Rectangle().fill(index == 0 ? .clear : color(steps[index - 1].stage)).frame(height: 2)
                                Rectangle().fill(index == steps.count - 1 ? .clear : step.stage == .failed ? Theme.divider : color(step.stage)).frame(height: 2)
                            }
                            Circle().fill(color(step.stage)).frame(width: 12, height: 12)
                        }
                        .frame(height: 12)
                        Text(step.title).font(Theme.small).foregroundStyle(step.stage == .failed ? Theme.danger : Theme.primary)
                        Text(step.detail).font(Theme.tiny).foregroundStyle(Theme.secondary)
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .padding(.bottom, 14)
            ForEach(deploys) { deploy in
                Divider().overlay(Theme.divider)
                HStack(alignment: .top, spacing: 10) {
                    Circle().fill(color(deploy.stage)).frame(width: 8, height: 8).padding(.top, 5)
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 6) {
                            Text("Deploy · \(deploy.environment)").font(Theme.body)
                            Text(deploy.ref).font(Theme.mono).foregroundStyle(Theme.secondary)
                        }
                        Text(deploy.line).font(Theme.small).foregroundStyle(Theme.secondary)
                        if let address = deploy.address { Text(address).font(Theme.mono).foregroundStyle(Theme.accent) }
                    }
                    Spacer(minLength: 8)
                    HStack(spacing: 6) {
                        ForEach(deploy.actions, id: \.self) { action in
                            Text(action).font(Theme.small).padding(.horizontal, 8).padding(.vertical, 3)
                                .overlay(RoundedRectangle(cornerRadius: 5).stroke(Theme.divider.opacity(2)))
                        }
                    }
                }
                .padding(.vertical, 10)
            }
            Divider().overlay(Theme.divider)
            HStack(alignment: .top, spacing: 10) {
                Circle().fill(Theme.success).frame(width: 8, height: 8).padding(.top, 5)
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) { Text("Workflows").font(Theme.body); Text("3 runs on 81be07d").font(Theme.mono).foregroundStyle(Theme.secondary) }
                    Text("lint ✓ 41s   test ✓ 2m 31s   build ✓ 3m 12s").font(Theme.small).foregroundStyle(Theme.secondary)
                }
            }
            .padding(.top, 10)
        }
        .padding(20)
    }
}

struct DeliverySketchTests {
    @Test @MainActor func drawsTheDeploymentSteps() async {
        guard let directory = ProcessInfo.processInfo.environment["PM_SNAPSHOTS"] else { return }
        #if os(macOS)
        for dark in [false, true] {
            let size = CGSize(width: 640, height: 380)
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
