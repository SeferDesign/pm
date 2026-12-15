import SwiftUI

/// A run as a row: who ran, what kind, how it ended (colored), the thread and pull request, and when.
struct AgentRunRow: View {
    var run: AgentRun
    var showTask = false

    private var tone: Color {
        switch run.outcome {
        case "merged": Theme.success
        case "failed", "closed": Theme.danger
        case "needs_you": Theme.accent
        default: Theme.secondary
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            if showTask, let title = run.taskTitle {
                Text(title).font(Theme.body).lineLimit(1)
                Text(run.who).font(Theme.small).foregroundStyle(Theme.secondary)
            } else {
                Text(run.who).font(Theme.body)
            }
            FlowLayout(spacing: 8) {
                Text(run.kindText).foregroundStyle(Theme.secondary)
                Text(run.outcomeText).foregroundStyle(tone)
                if let link = run.threadLink { Button("Thread") { AgentLinks.open(link) }.buttonStyle(.plain).foregroundStyle(Theme.accent) }
                if let pull = run.thread?.prUrl.flatMap(URL.init(string:)) { Link("Pull request", destination: pull).foregroundStyle(Theme.accent) }
                if let started = ISO8601DateFormatter.moment(run.startedAt) {
                    Text(started, format: .relative(presentation: .named)).foregroundStyle(Theme.tertiary)
                }
            }
            .font(Theme.small)
        }
        .padding(.vertical, 6)
    }
}

/// The agents working on a task, and the follow-ups for its pull request. pm follows threads in T3 Code only, so that is the app of every row. Each row says which app, what
/// the thread is doing, opens the thread and its pull request, and says when pm last looked.
struct TaskThreadsSection: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    var threads: [TaskThread]

    private func tone(_ status: String?) -> Color {
        switch status {
        case "working": Theme.inProgress
        case "needs_you": Theme.accent
        case "settled": Theme.success
        default: Theme.secondary
        }
    }

    var body: some View {
        // A closed task with no agents has nothing to show, and nothing to start.
        if !(task.isDone && threads.isEmpty) { content }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 4) {
            Divider().overlay(Theme.divider)
            HStack {
                Text("Agents").font(Theme.heading)
                Spacer(minLength: 8)
                // A closed task (done, or not planned) has no work to start.
                if !task.isDone {
                    Button { Task { await session.launch(task: task) } } label: { Label("Start Agent", icon: "sparkles") }
                        .buttonStyle(.prominent)
                        .disabled(task.projectRepoPath == nil)
                        .help(task.projectRepoPath == nil ? "Set a repository folder on the project first (on the web: project settings)." : "Starts an agent for this task in the app chosen in Settings or for the project, or opens the T3 Code thread already working on it")
                }
            }
            // Room between the hairline above and the button.
            .padding(.top, 8)
            // What to do about a failing or reviewed pull request. Following checks and review comments is GitHub's; a Bitbucket
            // pull request is only shown.
            if task.source == "github", let pr = task.prStatus {
                FlowLayout(spacing: 6) {
                    Button("Re-run failed checks") { Task { await session.rerunChecks(task) } }.buttonStyle(.quiet).disabled(!pr.checksFailing)
                    Menu {
                        PullRequestMenuItems(task: task, status: pr)
                    } label: { Label("Follow up", icon: "redo-2") }
                    .menuStyle(.button).buttonStyle(.quiet).fixedSize()
                }
                .padding(.vertical, 2)
            }
            if threads.isEmpty {
                Text("No agents on this task yet.").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            Group {
                ForEach(threads) { thread in
                    // One row each, without the thread's title (it is nearly always the task's own): what it is doing, its pull request,
                    // when pm last looked, and the button that opens it in T3 Code at the end. Only a very narrow pane wraps it.
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 10) {
                            threadFacts(thread)
                            Spacer(minLength: 8)
                            openButton(thread)
                        }
                        VStack(alignment: .leading, spacing: 6) {
                            FlowLayout(spacing: 8) { threadFacts(thread) }
                            openButton(thread)
                        }
                    }
                    .font(Theme.small)
                    .padding(.vertical, 6)
                    if thread.id != threads.last?.id { Divider().overlay(Theme.divider) }
                }
            }
        }
    }

    @ViewBuilder private func threadFacts(_ thread: TaskThread) -> some View {
        HStack(spacing: 5) {
            Circle().fill(tone(thread.status)).frame(width: 7, height: 7).accessibilityHidden(true)
            Text(thread.statusText).lineLimit(1)
        }
        .foregroundStyle(tone(thread.status))
        if let text = thread.prBrief, let pull = thread.prUrl.flatMap(URL.init(string:)) {
            Link(destination: pull) { Label(text, icon: "git-pull-request").lineLimit(1) }.foregroundStyle(Theme.accent)
        }
        if let checked = thread.checkedAt.flatMap(ISO8601DateFormatter.moment) {
            Text("checked \(checked.formatted(.relative(presentation: .named)))").foregroundStyle(Theme.tertiary).lineLimit(1)
        }
    }

    @ViewBuilder private func openButton(_ thread: TaskThread) -> some View {
        if let link = thread.link, !link.isEmpty {
            // Icon-only so the whole thread stays on one row in a narrow pane.
            Button { AgentLinks.open(link) } label: { Lucide("external-link").frame(width: 26, height: 22).contentShape(Rectangle()) }
                .buttonStyle(.hoverIcon).foregroundStyle(Theme.secondary)
                .accessibilityLabel("Open thread in T3 Code")
                .help("Open the thread in T3 Code")
        }
    }
}

/// The runs made on a task, under its description. Nothing at all while it has none.
struct AgentRunsSection: View {
    @Environment(AppSession.self) private var session
    var taskId: Int
    @State private var runs: [AgentRun] = []

    var body: some View {
        Group {
            if !runs.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Divider().overlay(Theme.divider)
                    Text("Agent runs").font(Theme.heading)
                    ForEach(runs) { run in
                        AgentRunRow(run: run)
                        if run.id != runs.last?.id { Divider().overlay(Theme.divider) }
                    }
                }
            }
        }
        .task(id: session.revision) {
            runs = (try? await session.get("/tasks/\(taskId)/runs")) ?? []
        }
    }
}

/// How agents did: the totals, runs by app, model and kind, and the latest runs.
struct AgentRunsScreen: View {
    @State private var days = 90

    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: "Agent Runs") {
                Picker("Period", selection: $days) {
                    Text("30 days").tag(30)
                    Text("90 days").tag(90)
                    Text("A year").tag(365)
                }
                .pickerStyle(.segmented).labelsHidden().fixedSize()
            }
            Divider().overlay(Theme.divider)
            Loaded(load: { [days] session in try await session.get("/agent-runs", query: ["days": String(days)]) as AgentRunStats }) { stats, _ in
                AgentRunStatsView(stats: stats)
            }
            .id(days)
        }
    }
}

/// The numbers and the latest runs of GET /agent-runs.
struct AgentRunStatsView: View {
    var stats: AgentRunStats

    var body: some View {
        ScrollView { AgentRunStatsContent(stats: stats) }
    }
}

/// What the page scrolls (drawn on its own by the snapshot test, since a snapshot does not draw a scroll view).
struct AgentRunStatsContent: View {
    var stats: AgentRunStats

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Only T3 Code threads are followed after they start, so runs in other apps count as not followed.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
            Text(stats.summary).font(Theme.body)
            group("By app", stats.byApp) { AgentRun.appName($0.app ?? "") }
            group("By model", stats.byModel) { "\(AgentRun.appName($0.app ?? "")) · \($0.model ?? "default model")" }
            group("By kind", stats.byKind) { AgentRun.kindText($0.kind ?? "") }
            if !stats.recent.isEmpty {
                Text("Latest").font(Theme.heading)
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(stats.recent) { run in
                        AgentRunRow(run: run, showTask: true)
                        Divider().overlay(Theme.divider)
                    }
                }
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private func group(_ title: String, _ rows: [AgentRunStats.Row], name: @escaping (AgentRunStats.Row) -> String) -> some View {
        if !rows.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(Theme.heading)
                ForEach(rows) { row in
                    HStack(alignment: .firstTextBaseline) {
                        Text(name(row)).font(Theme.body).lineLimit(2)
                        Spacer(minLength: 12)
                        VStack(alignment: .trailing, spacing: 0) {
                            Text("\(row.runs) \(row.runs == 1 ? "run" : "runs")").font(Theme.body)
                            Text(row.mergedText + (row.failed > 0 ? ", \(row.failed) did not start" : "")).font(Theme.small).foregroundStyle(Theme.secondary)
                        }
                    }
                    Divider().overlay(Theme.divider)
                }
            }
        }
    }
}
