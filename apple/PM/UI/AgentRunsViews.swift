import SwiftUI
import SeferUI
import SeferBrand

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
                if let url = run.thread?.prUrl {
                    if let taskId = run.taskId {
                        PullRequestButton(taskId: taskId, url: url) { Text("Pull request") }.foregroundStyle(Theme.accent)
                    } else if let pull = URL(string: url) {
                        Link("Pull request", destination: pull).foregroundStyle(Theme.accent)
                    }
                }
                if let started = ISO8601DateFormatter.moment(run.startedAt) {
                    Text(started, format: .relative(presentation: .named)).foregroundStyle(Theme.tertiary)
                }
            }
            .font(Theme.small)
        }
        .padding(.vertical, 6)
    }
}

/// A task's pull requests, the first section of its page: one row each. The first line is its state, its number (which opens it beside the
/// page), where its checks and review stand, when pm last looked, and a link to it at its source. Its screenshots and links are in the
/// Artifacts section. Nothing for a task with none.
struct TaskPullRequestsSection: View {
    @Environment(AppSession.self) private var session
    @Environment(\.brandCalm) private var calm
    var task: PMTask
    var pulls: [TaskPullRequest]
    /// GitHub's answer for one of them, which is newer than what pm last saw.
    var details: PullRequestDetails?

    private func look(_ state: String) -> (icon: String, tint: Color) {
        switch state {
        case "merged": ("git-merge", Theme.accent)
        case "closed": ("git-pull-request-closed", Theme.danger)
        default: ("git-pull-request", Theme.success)
        }
    }

    var body: some View {
        if !pulls.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                // What to do about a failing or reviewed pull request (re-running its checks is the menu's first item). Following checks and
                // review comments is GitHub's; a Bitbucket pull request is only shown.
                HStack {
                    Text("Pull requests").font(calm ? BrandFont.sized(12, weight: .semibold) : Theme.heading).foregroundStyle(calm ? Theme.secondary : Theme.primary)
                    Spacer(minLength: 8)
                    if task.source == "github", let pr = task.prStatus {
                        Menu {
                            PullRequestMenuItems(task: task, status: pr)
                        } label: { Label("Follow up", icon: "redo-2") }
                        .menuStyle(.button).buttonStyle(.quiet).fixedSize()
                    }
                }
                ForEach(pulls) { pull in
                    if calm { calmRow(pull) } else {
                    VStack(alignment: .leading, spacing: 6) {
                        ViewThatFits(in: .horizontal) {
                            HStack(spacing: 10) {
                                facts(pull)
                                Spacer(minLength: 8)
                                openButton(pull)
                            }
                            HStack(alignment: .top, spacing: 8) {
                                FlowLayout(spacing: 8) { facts(pull) }
                                Spacer(minLength: 0)
                                openButton(pull)
                            }
                        }
                        .font(Theme.small)
                    }
                    .padding(.vertical, 6)
                    if pull.id != pulls.last?.id { Hairline() }
                    }
                }
            }
        }
    }

    /// Calm: one line, its number, whether it is open, and where its checks and review stand.
    private func calmRow(_ pull: TaskPullRequest) -> some View {
        var shown = pull
        if let details, details.url == pull.url {
            shown.status = details.standing
            if let state = details.state { shown.state = state }
        }
        return HStack(spacing: 12) {
            FlowLayout(spacing: 10) { facts(shown, checked: false) }.font(BrandFont.sized(13))
            Spacer(minLength: 8)
            openButton(pull)
        }
        .frame(minHeight: 32)
    }

    @ViewBuilder private func facts(_ pull: TaskPullRequest, checked shows: Bool = true) -> some View {
        let look = look(pull.state)
        Lucide(look.icon, size: 14).foregroundStyle(look.tint).accessibilityHidden(true)
        PullRequestButton(taskId: task.id, url: pull.url) { Text(pull.number).font(Theme.small.weight(.medium)).foregroundStyle(Theme.primary) }
        Text(pull.stateText).fontWeight(.medium).foregroundStyle(look.tint)
        if pull.state == "open", let status = pull.status {
            if let text = status.checksText { Text(text).foregroundStyle(status.checksFailing ? Theme.danger : status.checks == "passing" ? Theme.success : Theme.secondary) }
            if let text = status.reviewText { Text(text).foregroundStyle(status.changesRequested ? Theme.danger : status.review == "approved" ? Theme.success : Theme.secondary) }
            if let text = status.threadsText { Text(text).foregroundStyle(Theme.danger) }
            if let text = status.conflictText { Text(text).foregroundStyle(Theme.danger) }
        }
        if shows, let checked = pull.checkedAt.flatMap(ISO8601DateFormatter.moment) {
            Text("checked \(checked.formatted(.relative(presentation: .named)))").foregroundStyle(Theme.tertiary).lineLimit(1)
        }
    }

    @ViewBuilder private func openButton(_ pull: TaskPullRequest) -> some View {
        if let link = URL(string: pull.url) {
            // Icon-only so the whole pull request stays on one row in a narrow pane.
            Link(destination: link) { Lucide("external-link").frame(width: 26, height: 22).contentShape(Rectangle()) }
                .buttonStyle(.hoverIcon).foregroundStyle(Theme.secondary)
                .accessibilityLabel("Open pull request \(pull.number)")
                .help("Open the pull request where it lives")
        }
    }
}

/// One split button, as the new task form has: its main action is the type of agent last started on this task (else its project, else coding
/// where there is a folder), with the other type, another coding agent and connecting a thread in the arrow's menu. With an agent already on
/// the task (each has its own Open button below) Code starts another, and the button is quiet, since the page's one filled button is for
/// when there is no agent to look at.
struct AgentStartButton: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var task: PMTask
    var threads: [TaskThread]
    /// Filled even with an agent already on the task (the calm task, where it is the page's one filled button), and as wide as it is given.
    var filled = false
    var wide = false
    /// Never filled: something else on the page is the one filled button (Merge).
    var quiet = false
    /// Connecting a thread that already exists (see ConnectThreadView).
    @State private var connecting = false

    var body: some View {
        let canCode = task.projectRepoPath != nil
        let type = AgentType.suggested(last: task.lastAgentType, canCode: canCode, canResearch: task.canResearch, canDesign: task.canDesign) ?? .coding
        let code = SplitMenuItem(id: "code", title: "Code", icon: "rocket", enabled: canCode) { Task { await session.launch(task: task, newThread: !threads.isEmpty) } }
        let research = SplitMenuItem(id: "research", title: "Research", icon: "search") { Task { await session.research(task: task) } }
        let design = SplitMenuItem(id: "design", title: "Design", icon: "palette") { Task { await session.design(task: task) } }
        let noFolder = "Set a repository folder on the project first (on the web: project settings)."
        AgentSplitButton(
            title: type.title, icon: type.icon,
            help: type == .research ? "AI researches it, comments the answer and moves it to In Review"
                : type == .design ? "AI designs it in your design tools, comments the result and moves it to In Review"
                : canCode ? "\(threads.isEmpty ? "Starts an agent" : "Starts another agent") for this task in the app chosen in Settings or for the project" : noFolder,
            prominent: !quiet && (filled || threads.isEmpty),
            wide: wide,
            groups: [
                [type != .coding ? code : nil, type != .research && task.canResearch ? research : nil, type != .design && task.canDesign ? design : nil].compactMap { $0 },
                canCode || task.canResearch ? [.init(id: "tonight", title: "Run tonight…", icon: "moon-star") { router.tonight = task }] : [],
                [.init(id: "connect", title: "Add existing thread…", icon: "link-2") { connecting = true }]
            ],
            menuLabel: "More about agents"
        ) {
            switch type {
            case .research: Task { await session.research(task: task) }
            case .design: Task { await session.design(task: task) }
            case .coding: Task { await session.launch(task: task, newThread: !threads.isEmpty) }
            }
        }
        .disabled(type == .coding && !canCode)
        .sheet(isPresented: $connecting) { ConnectThreadView(task: task).environment(session) }
    }
}

/// The agents working on a task, the second section of its page. pm follows threads in T3 Code only, so that is the app of every row. Each row says which app, what
/// the thread is doing, when pm last looked, and opens the thread; the screenshots the agent sent in its thread are small thumbnails under it.
/// (Its pull requests are the section above.) The section holds the button that starts an agent, so an open task always has it.
struct TaskThreadsSection: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    var threads: [TaskThread]
    /// The AI's research and design runs, in the background (see BackgroundRunsList).
    var runs: [BackgroundRun] = []
    /// Off where the page has the button elsewhere (the wide task page's column of actions).
    var showsStart = true
    /// Off where the page asks an agent's question itself (the calm task).
    var showsQuestions = true
    /// The task page's: one line per agent, with what can be done named on it.
    var lines = false
    /// Where the screenshots come from; a row shows its own.
    /// The thread being written to (see ThreadMessageView).
    @State private var messaging: TaskThread?
    /// The skills on the Mac, for the Skill menu of each row; read when the section appears.
    @State private var skills: AgentSkills?
    /// The thread a skill is being searched for (see SkillPickerView).
    @State private var pickingSkill: TaskThread?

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
        if !(task.isDone && threads.isEmpty && runs.isEmpty) {
            content
                .sheet(item: $messaging) { thread in ThreadMessageView(task: task, thread: thread).environment(session) }
                .sheet(item: $pickingSkill) { thread in
                    SkillPickerView(skills: skills?.skills ?? []) { skill in runSkill(skill, in: thread) }
                }
                .task(id: threads.contains { $0.status != "settled" }) {
                    if threads.contains(where: { $0.status != "settled" }) { skills = try? await session.get("/agent/skills") }
                }
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text("Agents").font(lines ? BrandFont.sized(12, weight: .semibold) : Theme.heading).foregroundStyle(lines ? Theme.secondary : Theme.primary)
                Spacer(minLength: 8)
                // A closed task (done, or not planned) has no work to start.
                if !task.isDone && showsStart { AgentStartButton(task: task, threads: threads) }
            }
            OvernightStatusLine(taskId: task.id)
            if !lines && !task.isDone && task.kind != "pr" { ScheduleRows(task: task, agentOnly: true) }
            // The AI's runs have no thread: where each is, and what it is doing as it goes.
            if !runs.isEmpty {
                BackgroundRunsList(taskId: task.id, initial: runs)
                if !threads.isEmpty { Hairline() }
            }
            if lines {
                ForEach(threads) { thread in agentLine(thread) }
                if !task.isDone && task.kind != "pr" { ScheduleRows(task: task, agentOnly: true) }
            } else {
                ForEach(threads) { thread in
                    // One row each, without the thread's title (it is nearly always the task's own): what it is doing, when pm last looked,
                    // and the button that opens it in T3 Code at the end. Only a very narrow pane wraps it. The screenshots it sent go under.
                    VStack(alignment: .leading, spacing: 6) {
                        ViewThatFits(in: .horizontal) {
                            HStack(spacing: 10) {
                                threadFacts(thread)
                                Spacer(minLength: 8)
                                HStack(spacing: 2) { lastMessageButton(thread); messageButton(thread); skillMenu(thread); disconnectButton(thread); openButton(thread) }
                            }
                            VStack(alignment: .leading, spacing: 6) {
                                FlowLayout(spacing: 8) { threadFacts(thread) }
                                HStack(spacing: 2) { lastMessageButton(thread); messageButton(thread); skillMenu(thread); disconnectButton(thread); openButton(thread) }
                            }
                        }
                        .font(Theme.small)
                        if showsQuestions { DecisionRequestView(taskId: task.id, thread: thread) }
                    }
                    .padding(.vertical, 6)
                    if thread.id != threads.last?.id { Hairline() }
                }
            }
        }
    }

    /// "Code  Done 12m ago", then each thing to do named: read, message, run a skill, disconnect, open.
    private func agentLine(_ thread: TaskThread) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 14) {
                    lineFacts(thread)
                    Spacer(minLength: 12)
                    lineActions(thread)
                }
                VStack(alignment: .leading, spacing: 4) {
                    FlowLayout(spacing: 10) { lineFacts(thread) }
                    FlowLayout(spacing: 14) { lineActions(thread) }
                }
            }
            if let left = thread.workLeft {
                Chip(left.short, icon: "triangle-alert", tint: Theme.inProgress).help("The agent left work only in its worktree: \(left.text)").accessibilityLabel(left.text)
            }
        }
        .font(BrandFont.sized(13))
        .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
    }

    @ViewBuilder private func lineFacts(_ thread: TaskThread) -> some View {
        Text("Code").foregroundStyle(Theme.primary).fixedSize()
        Text(Self.standing(thread)).foregroundStyle(thread.status == "working" || thread.status == "needs_you" ? tone(thread.status) : Theme.secondary).fixedSize()
            .help(thread.checkedAt.flatMap(ISO8601DateFormatter.moment).map { "Checked \($0.formatted(.relative(presentation: .named)))" } ?? "")
        if let spawned = thread.spawnedText(among: threads) { Text(spawned).foregroundStyle(Theme.tertiary).lineLimit(1) }
        if thread.adopted == true { Text("Found by its branch").foregroundStyle(Theme.tertiary).fixedSize().help("Found by its branch name. Disconnect if it’s wrong") }
    }

    /// "Running for 12m", "Done 12m ago".
    nonisolated static func standing(_ thread: TaskThread, now: Date = Date()) -> String {
        if let duration = thread.statusDuration(now: now) { return "\(thread.statusText) \(duration)" }
        guard thread.status == "settled", let since = thread.statusSince.flatMap(ISO8601DateFormatter.moment) else { return thread.statusText }
        let time = TaskActivityTime.text(since, now: now)
        return "\(thread.statusText) \(time == "Just now" ? "just now" : time)"
    }

    @ViewBuilder private func lineActions(_ thread: TaskThread) -> some View {
        if let threadId = thread.threadId {
            lineButton("Last message") { Task { await session.readLastMessage(taskId: task.id, threadId: threadId, label: thread.title, link: thread.link) } }
            if thread.status != "settled" {
                lineButton("Message") { messaging = thread }
                Menu { skillItems(thread) } label: { Text("Skill").foregroundStyle(Theme.secondary) }
                    .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).menuIcons().fixedSize()
                    .help("Run a skill in this thread").accessibilityLabel("Run a skill")
            }
        }
        if thread.manual == true { lineButton("Disconnect") { Task { await session.disconnectThread(taskId: task.id, thread: thread) } } }
        if let link = thread.link, !link.isEmpty { lineButton("Open in T3 Code") { AgentLinks.open(link) } }
    }

    private func lineButton(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { Text(title).foregroundStyle(Theme.secondary).contentShape(Rectangle()) }.buttonStyle(.plain).fixedSize()
    }

    @ViewBuilder private func threadFacts(_ thread: TaskThread) -> some View {
        if let spawned = thread.spawnedText(among: threads) {
            HStack(spacing: 4) { Lucide("git-fork", size: 12).accessibilityHidden(true); Text(spawned).lineLimit(1) }
                .foregroundStyle(Theme.tertiary).help("T3 Code spawned this thread off another one on this task")
        }
        if thread.adopted == true {
            HStack(spacing: 4) { Lucide("git-branch", size: 12).accessibilityHidden(true); Text("Found by its branch").lineLimit(1) }
                .foregroundStyle(Theme.tertiary).help("Found by its branch name. Disconnect if it’s wrong")
        }
        HStack(spacing: 5) {
            Circle().fill(tone(thread.status)).frame(width: 7, height: 7).accessibilityHidden(true)
            Text(thread.statusText).lineLimit(1)
        }
        .foregroundStyle(tone(thread.status))
        if let left = thread.workLeft {
            Chip(left.short, icon: "triangle-alert", tint: Theme.inProgress).help("The agent left work only in its worktree: \(left.text)").accessibilityLabel(left.text)
        }
        if let duration = thread.statusDuration() { Text(duration).foregroundStyle(Theme.tertiary).lineLimit(1) }
        if let checked = thread.checkedAt.flatMap(ISO8601DateFormatter.moment) {
            Text("checked \(checked.formatted(.relative(presentation: .named)))").foregroundStyle(Theme.tertiary).lineLimit(1)
        }
    }

    /// Reads the last thing the agent said, on demand: pm agent asks T3 Code on this Mac and nothing is kept. A thread that is done can be read too.
    @ViewBuilder private func lastMessageButton(_ thread: TaskThread) -> some View {
        if let threadId = thread.threadId {
            Button { Task { await session.readLastMessage(taskId: task.id, threadId: threadId, label: thread.title, link: thread.link) } } label: { Lucide("message-square-text").frame(width: 26, height: 22).contentShape(Rectangle()) }
                .buttonStyle(.hoverIcon).foregroundStyle(Theme.secondary)
                .accessibilityLabel("Read the agent's last message")
                .help("Read the agent's last message")
        }
    }

    /// Writes to the thread. A thread that is done takes no more messages: start a new agent instead.
    @ViewBuilder private func messageButton(_ thread: TaskThread) -> some View {
        if thread.threadId != nil, thread.status != "settled" {
            // Icon-only, like the row's other buttons: there can be several agents, and these are the quiet ones.
            Button { messaging = thread } label: { Lucide("message-square").frame(width: 26, height: 22).contentShape(Rectangle()) }
                .buttonStyle(.hoverIcon).foregroundStyle(Theme.secondary)
                .accessibilityLabel("Message the agent")
                .help("Message the agent")
        }
    }

    private func runSkill(_ skill: AgentSkill, in thread: TaskThread) {
        guard let threadId = thread.threadId else { return }
        skills?.ran(skill.name)
        Task { await session.sendThreadMessage(taskId: task.id, threadId: threadId, text: "/\(skill.name)") }
    }

    @ViewBuilder private func skillItems(_ thread: TaskThread) -> some View {
                if let skills, !skills.skills.isEmpty {
                    let recent = skills.recentSkills
                    if !recent.isEmpty {
                        Section("Recent") {
                            ForEach(recent) { skill in Button("/\(skill.name)", icon: "clock") { runSkill(skill, in: thread) } }
                        }
                    }
                    Section {
                        Button("All skills…", icon: "search") { pickingSkill = thread }
                    }
                } else {
                    Text(skills == nil ? "Loading…" : "No skills yet. The Mac helper lists them after starting.")
                }
    }

    /// Runs a skill in the thread in two taps, without opening it: the ones run lately, then a searchable list of all of them. It sends `/name`; Message is for adding words.
    @ViewBuilder private func skillMenu(_ thread: TaskThread) -> some View {
        if thread.threadId != nil, thread.status != "settled" {
            Menu {
                skillItems(thread)
            } label: { Lucide("square-slash").frame(width: 26, height: 22).contentShape(Rectangle()) }
                // Not `.borderlessButton`: on the Mac it draws the label as a picture, black in dark mode.
                .menuStyle(.button).buttonStyle(.hoverIcon).menuIndicator(.hidden).menuIcons().fixedSize()
                .foregroundStyle(Theme.secondary)
                .help("Run a skill in this thread")
                .accessibilityLabel("Run a skill")
        }
    }

    /// Stops following a thread that was connected by hand; the ones pm started stay.
    @ViewBuilder private func disconnectButton(_ thread: TaskThread) -> some View {
        if thread.manual == true {
            Button { Task { await session.disconnectThread(taskId: task.id, thread: thread) } } label: { Lucide("unlink").frame(width: 26, height: 22).contentShape(Rectangle()) }
                .buttonStyle(.hoverIcon).foregroundStyle(Theme.secondary)
                .accessibilityLabel("Disconnect the thread")
                .help("Disconnect: stop following this thread (it stays in T3 Code)")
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

/// How agents did: the totals, runs by app, model and kind, and the latest runs.
struct AgentRunsScreen: View {
    @Environment(AppSession.self) private var session
    @State private var days = 90
    @State private var filter = AgentRunFilter()
    /// False once a year's read finds nothing, so there is no range to choose.
    @State private var any = true
    /// What was last read, which stays on screen while another period or filter loads.
    @State private var stats: AgentRunStats?
    @State private var failure: String?

    private var key: String { "\(days)|\(filter)|\(session.revision)" }

    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: "Agent Runs") {
                if any {
                    Picker("Period", selection: $days) {
                        Text("30 days").tag(30)
                        Text("90 days").tag(90)
                        Text("A year").tag(365)
                    }
                    .pickerStyle(.segmented).labelsHidden().fixedSize()
                    #if os(macOS)
                    // The filters are in the header; an app, model or kind is picked from its row in the tables.
                    HeaderMenu(icon: "list-filter", label: "Filter", on: filter.isActive) {
                        Picker("Outcome", selection: $filter.outcome) {
                            Label("Any outcome", icon: "list-filter").tag("")
                            ForEach(AgentRunFilter.outcomes, id: \.self) { Label(AgentRun.filterText($0), icon: $0 == "failed" ? "circle-x" : $0 == "merged" ? "git-merge" : "message-circle-question").tag($0) }
                        }
                        .pickerStyle(.inline)
                        if filter.isActive { Section { Button("Clear", icon: "x") { filter = AgentRunFilter() } } }
                    }
                    #endif
                }
            }
            HeaderRule()
            #if os(macOS)
            let picked = [filter.app.isEmpty ? nil : AgentRun.appName(filter.app), filter.model.isEmpty ? nil : filter.model == "default" ? "Default model" : filter.model,
                          filter.kind.isEmpty ? nil : AgentRun.kindText(filter.kind), filter.outcome.isEmpty ? nil : AgentRun.filterText(filter.outcome)].compactMap(\.self)
            if !picked.isEmpty {
                Button(picked.joined(separator: ", "), icon: "x") { filter = AgentRunFilter() }.buttonStyle(.quiet).help("Clear filters")
                    .frame(maxWidth: .infinity, alignment: .leading).pageColumn(inset: 0).padding(.horizontal, 24).padding(.top, 8)
            }
            #else
            if any {
                FilterBar(isActive: filter.isActive, onClear: { filter = AgentRunFilter() }) {
                    EmptyView()
                } chips: {
                    RichMenuPicker(selection: $filter.outcome, collapsedAt: "", label: "Outcome", options: [.init("", "Any outcome", mark: .symbol("list-filter"))]
                        + AgentRunFilter.outcomes.map { .init($0, AgentRun.filterText($0), mark: .symbol($0 == "failed" ? "circle-x" : $0 == "merged" ? "git-merge" : "message-circle-question")) })
                        .fixedSize()
                    if !filter.app.isEmpty { chip(AgentRun.appName(filter.app)) { filter.app = ""; filter.model = "" } }
                    if !filter.model.isEmpty { chip(filter.model == "default" ? "Default model" : filter.model) { filter.model = "" } }
                    if !filter.kind.isEmpty { chip(AgentRun.kindText(filter.kind)) { filter.kind = "" } }
                }
                Hairline()
            }
            #endif
            if let stats {
                AgentRunStatsView(stats: stats, filter: $filter)
            } else if let failure {
                EmptyNote(text: failure)
                Spacer(minLength: 0)
            } else {
                ProgressView().controlSize(.small).frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task(id: key) {
            do {
                stats = try await session.get("/agent-runs", query: filter.query(days: days)) as AgentRunStats
                failure = nil
            } catch {
                if !Task.isCancelled { failure = error.localizedDescription }
            }
        }
        .task {
            if let year = try? await session.get("/agent-runs", query: ["days": "365"]) as AgentRunStats { any = !year.recent.isEmpty }
        }
    }

    #if !os(macOS)
    private func chip(_ text: String, remove: @escaping () -> Void) -> some View {
        Chip(text, tint: Theme.accent, onRemove: remove)
    }
    #endif
}

extension AgentRun {
    nonisolated static func filterText(_ outcome: String) -> String {
        ["failed": "Failed", "needs_you": "Needs you", "merged": "Merged"][outcome] ?? outcome
    }
}

/// The numbers and the latest runs of GET /agent-runs.
struct AgentRunStatsView: View {
    var stats: AgentRunStats
    var filter: Binding<AgentRunFilter> = .constant(AgentRunFilter())

    var body: some View {
        ScrollView { AgentRunStatsContent(stats: stats, filter: filter) }.scrollColumn(inset: 24)
    }
}

/// What the page scrolls (drawn on its own by the snapshot test, since a snapshot does not draw a scroll view).
struct AgentRunStatsContent: View {
    var stats: AgentRunStats
    var filter: Binding<AgentRunFilter> = .constant(AgentRunFilter())

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if stats.recent.isEmpty && !filter.wrappedValue.isActive {
                Text("No agent runs").font(Theme.body).foregroundStyle(Theme.secondary).help("Only T3 Code runs are followed")
            }
            VStack(alignment: .leading, spacing: 12) {
                group("By app", stats.byApp, columns: true, name: { AgentRun.appName($0.app ?? "") }) { filter.wrappedValue.app = $0.app ?? ""; filter.wrappedValue.model = "" }
                group("By model", stats.byModel, name: { "\(AgentRun.appName($0.app ?? "")), \($0.model ?? "default model")" }) {
                    filter.wrappedValue.app = $0.app ?? ""; filter.wrappedValue.model = $0.model ?? "default"
                }
                group("By kind", stats.byKind, name: { AgentRun.kindText($0.kind ?? "") }) { filter.wrappedValue.kind = $0.kind ?? "" }
            }
            if let reviews = stats.reviews { reviewTables(reviews) }
            if stats.recent.isEmpty && filter.wrappedValue.isActive { Text("No runs match").font(Theme.body).foregroundStyle(Theme.secondary).padding(.horizontal, 4) }
            if !stats.recent.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    SectionHeading("Latest", inset: 4)
                    ForEach(stats.recent) { AgentRunListRow(run: $0) }
                }
                if stats.recent.count >= filter.wrappedValue.limit, filter.wrappedValue.limit < AgentRunFilter.most {
                    Button("Show more", icon: "chevron-down") { filter.wrappedValue.limit += 30 }.buttonStyle(.quiet)
                }
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// How the AI reviews went: by the model that reviewed, and by who wrote the pull request.
    @ViewBuilder private func reviewTables(_ reviews: AgentRunStats.Reviews) -> some View {
        let share = { (count: Int, of: Int) in of > 0 ? "\(Int((Double(count) / Double(of) * 100).rounded()))%" : "" }
        let each = { (total: Int, of: Int) in of > 0 ? String(format: "%.1f", Double(total) / Double(of)) : "" }
        if !reviews.byReviewer.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                SectionHeading("Reviewers", inset: 4) {
                    cells("Passed", "Must fix", "Dismissed").font(BrandFont.sized(12)).foregroundStyle(Theme.secondary).accessibilityHidden(true)
                }
                ForEach(reviews.byReviewer) { row in
                    reviewRow("\(row.model ?? "Default model"), \(row.reviews) \(row.reviews == 1 ? "review" : "reviews")",
                              share(row.passed, row.reviews), each(row.mustFix, row.reviews), "\(row.dismissed)",
                              said: "\(share(row.passed, row.reviews)) passed, \(each(row.mustFix, row.reviews)) to fix each, \(row.dismissed) dismissed")
                }
            }
        }
        if !reviews.byAuthor.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                SectionHeading("Reviewed authors", inset: 4) {
                    cells("PRs", "1st pass", "Reviews each").font(BrandFont.sized(12)).foregroundStyle(Theme.secondary).accessibilityHidden(true)
                }
                ForEach(reviews.byAuthor) { row in
                    reviewRow("\(AgentRun.appName(row.app)), \(row.model ?? "default model")",
                              "\(row.pulls)", share(row.passedFirst, row.pulls), each(row.reviews, row.pulls),
                              said: "\(row.pulls) pull requests, \(share(row.passedFirst, row.pulls)) passed first, \(each(row.reviews, row.pulls)) reviews each")
                }
            }
        }
    }

    private func reviewRow(_ name: String, _ first: String, _ second: String, _ third: String, said: String) -> some View {
        HStack(spacing: 8) {
            Text(name).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(2)
            Spacer(minLength: 8)
            cells(first, second, third).font(Theme.body).monospacedDigit().foregroundStyle(Theme.secondary)
        }
        .padding(.horizontal, 4).frame(minHeight: 34)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(name): \(said)")
    }

    /// Its column headings are on the first table only; every table's columns line up.
    @ViewBuilder private func group(_ title: String, _ rows: [AgentRunStats.Row], columns: Bool = false, name: @escaping (AgentRunStats.Row) -> String, pick: @escaping (AgentRunStats.Row) -> Void) -> some View {
        if !rows.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                SectionHeading(title, inset: 4) {
                    if columns { cells("Runs", "Merged", "Did not start").font(BrandFont.sized(12)).foregroundStyle(Theme.secondary).accessibilityHidden(true) }
                }
                ForEach(rows) { row in
                    Button { pick(row) } label: {
                        HStack(spacing: 8) {
                            Text(name(row)).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(2).multilineTextAlignment(.leading)
                            Spacer(minLength: 8)
                            cells("\(row.runs)", row.followed > 0 ? "\(row.merged)" : "–", row.failed > 0 ? "\(row.failed)" : "")
                                .font(Theme.body).monospacedDigit().foregroundStyle(Theme.secondary)
                        }
                        .padding(.horizontal, 4).frame(minHeight: 34)
                    }
                    .buttonStyle(.plain).hoverFill()
                    .accessibilityLabel("\(name(row)): \(row.runs) runs, \(row.mergedText), \(row.failed) did not start")
                    .accessibilityHint("Shows only these runs below")
                }
            }
        }
    }

    private func cells(_ runs: String, _ merged: String, _ failed: String) -> some View {
        HStack(spacing: 8) {
            Text(runs).frame(width: 48, alignment: .trailing)
            Text(merged).frame(width: 60, alignment: .trailing)
            Text(failed).frame(width: 96, alignment: .trailing)
        }
        .lineLimit(1)
    }
}

/// A run on the Agent Runs page: the row opens its task.
private struct AgentRunListRow: View {
    @Environment(AppRouter.self) private var router
    var run: AgentRun

    var body: some View {
        // One line where there is room: the task, who ran it, how it ended and when. The thread and pull request are in its menu.
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) {
                Text(run.taskTitle ?? run.kindText).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(1).frame(minWidth: 220, maxWidth: .infinity, alignment: .leading)
                Text(run.who).frame(width: 160, alignment: .leading)
                Text(run.outcomeText).foregroundStyle(run.outcome == "failed" || run.outcome == "closed" ? Theme.danger : Theme.secondary).frame(width: 150, alignment: .leading)
                Text(ISO8601DateFormatter.moment(run.startedAt).map { Day.relative(Day.string($0)) } ?? "").frame(width: 76, alignment: .trailing)
            }
            .font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1)
            .padding(.horizontal, 4).frame(minHeight: 36)
            VStack(spacing: 0) { AgentRunRow(run: run, showTask: true).frame(maxWidth: .infinity, alignment: .leading); Hairline() }
        }
            .hoverFill()
            .onTapGesture { if let id = run.taskId { router.openTask(id) } }
            .accessibilityAddTraits(run.taskId == nil ? [] : .isButton)
            .contextMenu {
                Group {
                    if let id = run.taskId { Button("Open task", icon: "panel-right") { router.openTask(id) } }
                    if let link = run.threadLink { Button("Open thread", icon: "external-link") { AgentLinks.open(link) } }
                    if let url = run.thread?.prUrl.flatMap(URL.init(string:)) { Button("Open pull request", icon: "git-pull-request") { Platform.open(url) } }
                }
                .menuIcons()
            }
    }
}

extension View {
    /// A wash under the pointer, on a row that can be clicked.
    func hoverFill() -> some View { modifier(HoverFill()) }
}

private struct HoverFill: ViewModifier {
    @State private var hovering = false

    func body(content: Content) -> some View {
        content
            .contentShape(Rectangle())
            .background(hovering ? Theme.hover : .clear, in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
            .onHover { hovering = $0 }
    }
}
