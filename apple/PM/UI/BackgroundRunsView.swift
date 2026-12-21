import SwiftUI
import SeferUI
import SeferBrand

/// The AI's research and design runs on a task, rows of its Agents section (SDC-286). They run in the background on the Mac and say nothing until they comment,
/// so each row says where the run is (waiting for pm agent, running, done, failed) and, while it runs, what it is doing now: the tools it calls, which pm agent sends
/// as it goes. The steps stay with the run once it ends. While one is open the list is read every few seconds, and when the last one ends the page is reloaded,
/// since its comment is there and the task has moved to In Review.
struct BackgroundRunsList: View {
    @Environment(AppSession.self) private var session
    var taskId: Int
    /// What the task's page was loaded with (it brings a new list when the page reloads).
    var initial: [BackgroundRun]
    @State private var runs: [BackgroundRun] = []
    @State private var loaded = false

    private var anyOpen: Bool { runs.contains { $0.isOpen } }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(runs.enumerated()), id: \.element.id) { index, run in
                BackgroundRunRow(run: run).padding(.vertical, 6)
                if index < runs.count - 1 { Hairline() }
            }
        }
        .onAppear { if !loaded { runs = initial; loaded = true } }
        .onChange(of: initial) { _, next in runs = next }
        .task(id: anyOpen) {
            guard anyOpen else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(3))
                guard !Task.isCancelled, let next: [BackgroundRun] = try? await session.get("/tasks/\(taskId)/background-runs") else { continue }
                let stillOpen = next.contains { $0.isOpen }
                runs = next
                if !stillOpen { session.didChangeData(); return }
            }
        }
    }
}

private struct BackgroundRunRow: View {
    var run: BackgroundRun
    @State private var expanded: Bool

    init(run: BackgroundRun) {
        self.run = run
        _expanded = State(initialValue: run.status == "running")
    }

    private var tint: Color {
        switch run.status {
        case "running": Theme.inProgress
        case "done": Theme.success
        case "failed": Theme.danger
        default: Theme.secondary
        }
    }

    private var steps: [BackgroundRun.Step] { Array((run.steps ?? []).reversed()) }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            FlowLayout(spacing: 8) {
                HStack(spacing: 5) {
                    Lucide(run.icon, size: 14).accessibilityHidden(true)
                    Text(run.kindText).fontWeight(.medium).foregroundStyle(Theme.primary)
                }
                HStack(spacing: 5) {
                    if run.status == "running" { ProgressView().controlSize(.mini) } else { Circle().fill(tint).frame(width: 7, height: 7).accessibilityHidden(true) }
                    Text(run.statusText).lineLimit(1)
                }
                .foregroundStyle(tint)
                if run.isOpen && run.status == "running" {
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        if let duration = run.duration(now: context.date) { Text("for \(duration)").foregroundStyle(Theme.tertiary) }
                    }
                } else if let duration = run.duration() {
                    Text("took \(duration)").foregroundStyle(Theme.tertiary)
                }
                if !steps.isEmpty { Text("\(steps.count) \(steps.count == 1 ? "step" : "steps")").foregroundStyle(Theme.tertiary) }
            }
            .font(Theme.small)
            Text(run.nowText)
                .font(Theme.small).foregroundStyle(run.status == "failed" ? Theme.danger : Theme.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityLabel("\(run.kindText), \(run.statusText): \(run.nowText)")
            if !steps.isEmpty {
                DisclosureGroup("What it did", isExpanded: $expanded) {
                    VStack(alignment: .leading, spacing: 3) {
                        ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
                            Text(step.text).font(Theme.small).foregroundStyle(index == 0 && run.status == "running" ? Theme.primary : Theme.secondary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    .padding(.top, 4)
                }
                .font(Theme.small).foregroundStyle(Theme.secondary)
            }
        }
    }
}
