import SwiftUI
import SeferUI
import SeferBrand

// The controls of a task's schedule, shared by New task and a task's own page: how it repeats, when a task of the series shows, and the
// agent to start when it is due.

/// The repeat, with how often for a custom one or one that counts from when it is done.
struct RepeatField: View {
    @Binding var rule: RepeatRule?
    var due: Date
    /// Only its icon until something is chosen (New task).
    var compact = false
    /// The chosen repeat in short, as quiet text, for a narrow column (a task's page); none reads "None".
    var brief = false

    var body: some View {
        // The compact field is only its chosen row's icon, so there "Does not repeat" carries the field's own.
        // With nothing set, a task's page offers no "none" row, so the closed field reads "None".
        RichMenuPicker(selection: Binding(get: { RepeatChoice.of(rule) }, set: { rule = $0.rule(from: rule) }),
                       collapsedAt: compact ? RepeatChoice.none : nil, label: "Repeat",
                       options: RepeatChoice.allCases.filter { !(brief && rule == nil && $0 == .none) }.map { .init($0, brief && $0 == .none ? "None" : $0.title(due: due), mark: .symbol($0 == .none && !compact ? "x" : "repeat-2"), closedTitle: brief && $0 != .none ? $0.brief(due: due) : nil) },
                       placeholder: "None", quiet: brief)
            .fixedSize().padding(.leading, brief ? -8 : 0)
        if let current = rule, RepeatChoice.of(current) == .custom || current.from == "done" {
            HStack(spacing: 6) {
                Stepper("Every \(current.every)", value: Binding(get: { current.every }, set: { rule?.every = $0 }), in: 1...365)
                    .fixedSize()
                RichMenuPicker(selection: Binding(get: { current.unit }, set: { rule?.unit = $0 }), label: "Repeat unit",
                               options: RepeatChoice.units.map { .init($0, current.every == 1 ? $0 : "\($0)s", mark: .symbol("calendar")) })
                    .fixedSize()
                if current.from == "done" { Text("after it’s done").foregroundStyle(Theme.secondary) }
            }
            .font(Theme.small)
        }
    }
}

/// When a task of the series first shows in lists.
struct ShowField: View {
    @Binding var days: Int?
    /// Quiet text, on a task's page.
    var quiet = false

    var body: some View {
        let offered = Set([0, 1, 3, 7, 14] + [days].compactMap(\.self)).sorted()
        RichMenuPicker(selection: Binding(get: { days ?? -1 }, set: { days = $0 < 0 ? nil : $0 }), label: "Show in lists",
                       options: [.init(-1, RepeatChoice.showTitle(nil), mark: .symbol("eye"))] + offered.map { .init($0, RepeatChoice.showTitle($0), mark: .symbol("eye")) },
                       quiet: quiet)
            .fixedSize().padding(.leading, quiet ? -8 : 0)
    }
}

/// The agent to start when the task is due: which kind (coding needs a repository folder, design a connected tool), at what time, and for
/// a coding agent its folder and app.
struct AgentScheduleField: View {
    @Binding var agent: ScheduleAgent?
    var repos: [String]
    var designReady: Bool
    var compact = false

    private var kinds: [(value: String, title: String, icon: String)] {
        [("coding", "Coding agent", "rocket"), ("research", "Research", "search"), ("design", "Design", "palette")].filter { kind in
            kind.0 == agent?.type || (kind.0 == "coding" ? !repos.isEmpty : kind.0 == "design" ? designReady : true)
        }
    }

    private func choose(_ type: String) {
        guard type != "none" else { agent = nil; return }
        var next = agent ?? ScheduleAgent(type: type)
        next.type = type
        if type == "coding" && repos.count > 1 && next.repo == nil { next.repo = repos[0] }
        agent = next
    }

    private var time: Binding<Date> {
        Binding(get: {
            let parts = (agent?.time ?? "09:00").split(separator: ":").compactMap { Int($0) }
            return Calendar.current.date(bySettingHour: parts.first ?? 9, minute: parts.last ?? 0, second: 0, of: Date()) ?? Date()
        }, set: { date in
            let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
            agent?.time = String(format: "%02d:%02d", parts.hour ?? 9, parts.minute ?? 0)
        })
    }

    var body: some View {
        RichMenuPicker(selection: Binding(get: { agent?.type ?? "none" }, set: choose), collapsedAt: compact ? "none" : nil, label: "Run an agent when due",
                       options: [.init("none", "No agent", mark: .symbol("bot"))] + kinds.map { .init($0.value, $0.title, mark: .symbol($0.icon)) })
            .fixedSize()
        if let current = agent {
            if current.after == nil { DatePicker("Start the agent at", selection: time, displayedComponents: .hourAndMinute).labelsHidden().fixedSize() }
            if current.type == "coding" {
                if repos.count > 1 {
                    RichMenuPicker(selection: Binding(get: { current.repo ?? repos[0] }, set: { agent?.repo = $0 }), label: "Folder",
                                   options: repos.map { .init($0, ($0 as NSString).lastPathComponent, mark: .symbol("folder")) })
                        .fixedSize()
                }
                RichMenuPicker(selection: Binding(get: { current.app ?? "default" }, set: { agent?.app = $0 == "default" ? nil : $0 }), label: "App",
                               options: [.init("default", "Default app", mark: .symbol("bot")), .init("t3", "T3 Code", mark: .app("AppT3")),
                                         .init("claude", "Claude Code", mark: .app("AppClaude")), .init("codex", "Codex", mark: .app("AppCodex"))])
                    .fixedSize()
            }
        }
    }
}

/// Repeats (tasks made in pm), Shows (a repeating one) and Agent, each saved as it is changed.
struct ScheduleRows: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var task: PMTask
    /// Only the agent that starts on its day (the Agents section); otherwise only the repeat (the properties).
    var agentOnly = false
    @State private var rule: RepeatRule?
    @State private var days: Int? = 0
    @State private var agent: ScheduleAgent?
    @State private var designReady = false
    /// The project's other open tasks, one of which the agent can wait for.
    @State private var others: [PMTask] = []

    /// Whether it can run on a day of its own.
    private var canRun: Bool { task.source == "pm" || task.dueDate != nil || task.plannedFor != nil }

    private var waits: [TaskSchedule.Waited] {
        var list = others.map { TaskSchedule.Waited(id: $0.id, title: $0.title) }
        // The one waited for may have left the open list since.
        if let after = agent?.after, !list.contains(where: { $0.id == after }) {
            list.insert(.init(id: after, title: task.schedule?.after.flatMap { $0.id == after ? $0.title : nil } ?? "another task"), at: 0)
        }
        return list
    }

    private func startAfter(_ id: Int) {
        guard id != 0 else { agent?.after = nil; return }
        // Once, not on a schedule: it is queued, and what is scheduled stays as it is.
        guard id != -1 else { router.tonight = task; return }
        var next = agent ?? ScheduleAgent(type: repos.isEmpty ? "research" : "coding", repo: repos.count > 1 ? repos[0] : nil)
        next.after = id
        agent = next
    }

    private var repos: [String] { task.projectRepos ?? task.projectRepoPath.map { [$0] } ?? [] }
    private var held: ScheduleBody { ScheduleBody(repeat: task.schedule?.repeat, showDays: task.schedule.map(\.showDays) ?? 0, agent: task.schedule?.agent, zone: task.schedule?.zone ?? TimeZone.current.identifier) }

    private func adopt() {
        rule = held.repeat
        days = held.repeat == nil ? 0 : held.showDays
        agent = held.agent
    }

    /// Sends what differs from the task's own, so adopting it saves nothing.
    private func save() {
        guard rule != held.repeat || agent != held.agent || (rule != nil && days != held.showDays) else { return }
        let body = ScheduleBody(repeat: rule, showDays: days, agent: agent, zone: held.zone)
        Task { if await session.setSchedule(task, body) == nil { adopt() } }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            if task.source == "pm" && !agentOnly {
                PropertyRow("Repeats", quiet: true) { FlowLayout(spacing: 6) { RepeatField(rule: $rule, due: task.dueDate.flatMap(Day.date) ?? Date(), brief: true) } }
            }
            if rule != nil && !agentOnly { PropertyRow("Shows", quiet: true) { ShowField(days: $days, quiet: true) } }
            if agentOnly && (canRun || agent != nil || !others.isEmpty) {
                PropertyRow("Start", quiet: true) {
                    FlowLayout(spacing: 6) {
                        if waits.isEmpty {
                            Text("When due").foregroundStyle(Theme.secondary)
                        } else {
                            RichMenuPicker(selection: Binding(get: { agent?.after ?? 0 }, set: startAfter), label: "Start",
                                           options: [.init(0, canRun ? "When due" : "Not scheduled", mark: .symbol(canRun ? "calendar-clock" : "x")),
                                                     .init(-1, "Tonight", mark: .symbol("moon-star"))]
                                               + waits.map { .init($0.id, "After \($0.title)", mark: .symbol("git-merge")) })
                                .fixedSize()
                        }
                        if canRun || agent != nil { AgentScheduleField(agent: $agent, repos: repos, designReady: designReady) }
                        if let current = agent, current.type == "coding" {
                            Toggle("Open a PR", isOn: Binding(get: { current.openPr ?? task.openPr ?? false }, set: { agent?.openPr = $0 }))
                            if current.openPr ?? task.openPr ?? false {
                                Toggle("AI review", isOn: Binding(get: { current.aiReview ?? task.aiReview ?? false }, set: { on in
                                    var next = current
                                    next.aiReview = on
                                    if on { next.autoMerge = false }
                                    agent = next
                                }))
                            }
                            Toggle("Merge", isOn: Binding(get: { current.autoMerge ?? task.autoMerge ?? false }, set: { on in
                                var next = current
                                next.autoMerge = on
                                if on { next.aiReview = false }
                                agent = next
                            }))
                        }
                    }
                }
                if let problem = task.schedule?.runError { Label(problem, icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.danger) }
            }
        }
        .onAppear(perform: adopt)
        .onChange(of: task.schedule) { adopt() }
        .onChange(of: rule) { save() }
        .onChange(of: days) { save() }
        .onChange(of: agent) { save() }
        .task(id: task.id) {
            if agentOnly, let project = task.projectId,
               let found: [PMTask] = try? await session.get("/tasks", query: ["project": String(project), "state": "open", "limit": "500"]) {
                others = found.filter { $0.id != task.id && $0.kind != "pr" }
            }
            if let settings: DesignSettings = try? await session.get("/settings") { designReady = !(settings.designTools ?? []).isEmpty }
        }
    }
}
