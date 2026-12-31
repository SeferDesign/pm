import Foundation

/// Which task to start next, which pull requests want attention, and what the menu bar counts. One set of rules, so Siri, a shortcut and the menu bar agree.
enum NextTask {
    /// Of what Today lists (overdue, then planned or due today, then tomorrow), the earliest that is not finished, not a pull request,
    /// has no agent working on it or waiting for you, and is not waiting for its own scheduled run. Ties keep the list's order.
    static func pick(_ tasks: [PMTask], today: String = Day.today()) -> PMTask? {
        TodayScreen.sections(tasks, today: today).flatMap(\.tasks).first { task in
            !task.isDone && task.kind != "pr" && task.threadStatus != "working" && task.threadStatus != "needs_you" && !task.awaitsScheduledRun
        }
    }

    /// Whether Today features a task at all: on a working day something is due (or planned) today or tomorrow, on any other day today.
    /// What is late counts too. `workdays` are Planning Settings' (0 is Sunday).
    static func isFeatured(_ tasks: [PMTask], today: String = Day.today(), workdays: [Int] = TodayViewSettings.workweek) -> Bool {
        guard let date = Day.date(today) else { return false }
        let working = workdays.contains(Calendar(identifier: .gregorian).component(.weekday, from: date) - 1)
        let last = working ? Day.adding(1, to: today) : today
        return tasks.contains { task in !task.isDone && !task.isWaiting && !task.awaitsScheduledRun && task.scheduledDay.map { $0 <= last } == true }
    }

    /// What the menu bar shows first: the task an agent is on, else one that is in progress, else the next one to start.
    static func current(overview: Overview?, today: [PMTask]) -> (task: PMTask, started: Bool)? {
        let busy = ((overview?.agents ?? []) + (overview?.active ?? [])).first { $0.kind != "pr" && !$0.isDone && $0.threadStatus == "working" }
        if let busy { return (busy, true) }
        if let active = overview?.active.first(where: { $0.kind != "pr" && !$0.isDone }) { return (active, true) }
        return pick(today).map { ($0, false) }
    }
}

nonisolated enum PullRequestList {
    /// The open pull requests, those that need something done first (a list from an older server may hold other tasks, which are left out).
    static func open(_ tasks: [PMTask]) -> [PMTask] {
        let pulls = tasks.filter { $0.kind == "pr" && !$0.isDone }
        return pulls.filter(needsAttention) + pulls.filter { !needsAttention($0) }
    }

    /// Failing checks, changes requested, open review comments or a merge conflict.
    static func needsAttention(_ task: PMTask) -> Bool {
        guard let status = task.prStatus else { return false }
        return status.checksFailing || status.changesRequested || status.openThreads > 0 || status.hasConflict
    }

    /// What is wrong, in a few words ("CI failing, 2 open comments").
    static func problem(_ task: PMTask) -> String? {
        guard let status = task.prStatus else { return nil }
        var parts: [String] = []
        if status.checksFailing { parts.append("CI failing") }
        if status.changesRequested { parts.append("Changes requested") }
        if status.openThreads > 0 { parts.append("\(status.openThreads) open \(status.openThreads == 1 ? "comment" : "comments")") }
        if status.hasConflict { parts.append("Merge conflict") }
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }
}

/// What needs you, for the menu bar's count: agents waiting for you and pull requests that need something done.
nonisolated struct AttentionSummary: Equatable {
    var waitingAgents = 0
    var runningAgents = 0
    var pullRequestsNeedingAttention = 0
    var pullRequestsOpen = 0

    var count: Int { waitingAgents + pullRequestsNeedingAttention }

    init(waitingAgents: Int = 0, runningAgents: Int = 0, pullRequestsNeedingAttention: Int = 0, pullRequestsOpen: Int = 0) {
        self.waitingAgents = waitingAgents
        self.runningAgents = runningAgents
        self.pullRequestsNeedingAttention = pullRequestsNeedingAttention
        self.pullRequestsOpen = pullRequestsOpen
    }

    init(overview: Overview?, pullRequests: [PMTask]) {
        // `agents` is every task with an agent working or waiting; a server without it is read from the lists the overview always had.
        var seen = Set<Int>()
        let withAgent = ((overview?.agents ?? []) + (overview?.active ?? []) + (overview?.focus ?? [])).filter { seen.insert($0.id).inserted }
        let open = PullRequestList.open(pullRequests)
        self.init(waitingAgents: withAgent.filter { $0.threadStatus == "needs_you" }.count,
                  runningAgents: withAgent.filter { $0.threadStatus == "working" }.count,
                  pullRequestsNeedingAttention: open.filter(PullRequestList.needsAttention).count,
                  pullRequestsOpen: open.count)
    }

    /// "2 need you · 1 agent running", or nil when there is nothing to say.
    var text: String? {
        var parts: [String] = []
        if count > 0 { parts.append("\(count) \(count == 1 ? "needs" : "need") you") }
        if runningAgents > 0 { parts.append("\(runningAgents) \(runningAgents == 1 ? "agent" : "agents") running") }
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }
}

extension AppSession {
    /// Starts the AI agent on the next task, as the launcher does (through `pm agent` on the Mac), and says what happened.
    @discardableResult
    func startNextTask() async -> String {
        banner = nil
        guard let tasks: [PMTask] = try? await get("/tasks", query: ["scheduled": "true", "limit": "500"]) else {
            return "Could not reach pm."
        }
        guard let task = NextTask.pick(tasks) else {
            return "Nothing is waiting: no task that is overdue, or planned or due today or tomorrow is free to start."
        }
        await launch(task: task)
        return banner?.text ?? "Asked the Mac helper to start \(task.title)."
    }

    /// Makes a task in a project, at the project's own source, assigned to you (what the New task form and `pm new` do).
    func addTask(projectId: Int, title: String, body: String? = nil, due: Date? = nil) async throws -> CreatedTask {
        let made: CreatedTask = try await client().send("POST", "/tasks", body: NewTaskBody(
            project: projectId, title: title, body: body, dueDate: due.map { Day.string($0) }, destination: nil, assignToMe: true))
        didChangeData()
        return made
    }

    /// Today's tasks, the open pull requests and today's plan, kept for what shows them without opening a page: the widgets and the menu bar.
    func loadAttention() async {
        async let lists: Void = loadMenuLists()
        async let waiting: [PMTask]? = try? get("/tasks", query: ["hold": "waiting", "limit": "200"])
        async let plan = todaysPlanBlocks()
        async let capacity = capacityWarnings(from: Day.today(), to: Day.adding(13, to: Day.today()))
        async let limits: UsageLimits? = try? get("/usage/limits")
        let (foundWaiting, blocks, warnings, foundLimits) = await (waiting, plan, capacity, limits)
        await lists
        // Started alongside the overview, and given up with it when that fails: what was shown stays as it was.
        guard !Task.isCancelled else { return }
        overbooked = warnings
        usageLimits = foundLimits
        if let foundWaiting { waitingTasks = foundWaiting.filter { $0.isWaiting && !$0.isSnoozed } }
        todayPlan = blocks
    }

    /// Of what `loadAttention` reads, the lists the menu bar is made of.
    func loadMenuLists() async {
        async let tasks: [PMTask]? = try? get("/tasks", query: ["scheduled": "true", "limit": "500"])
        async let pulls: [PMTask]? = try? get("/tasks", query: ["kind": "pr", "limit": "200"])
        async let needing: Attention? = try? get("/attention", query: ["today": Day.today()])
        let (found, foundPulls, foundNeeding) = await (tasks, pulls, needing)
        guard !Task.isCancelled else { return }
        if let found { todayTasks = found }
        if let foundNeeding {
            attention = foundNeeding
            attentionAnswered = true
            // Not under test, where each test says what the server is asked.
            if !AppEnvironment.isTest { recommendAhead(foundNeeding) }
        }
        if let foundPulls { pullRequests = PullRequestList.open(foundPulls) }
    }

    /// The blocks of today's plan, when there is one that is not still being thought up or thrown away.
    private func todaysPlanBlocks() async -> [PlanBlock] {
        guard let listing: [PlanListing] = try? await get("/plans", query: ["date": Day.today(), "kind": "day"]),
              let newest = listing.filter({ $0.status != "discarded" }).max(by: { $0.id < $1.id }),
              let plan: Plan = try? await get("/plans/\(newest.id)"), !plan.isDrafting else { return [] }
        return plan.blocks.sorted { $0.startLocal < $1.startLocal }
    }
}
