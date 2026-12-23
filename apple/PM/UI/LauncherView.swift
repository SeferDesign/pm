import SDCUpdate
import SwiftUI
import SeferUI
import SeferBrand

/// One line in the launcher.
struct LauncherItem: Identifiable, Hashable {
    enum Kind: Hashable {
        case task(PMTask)
        case command(Command)
        case project(Project)
        case client(Client)
        case planBlock(PlanBlock)
        /// A meeting on today's calendar.
        case event(CalendarEvent)
    }

    enum Command: Hashable {
        case newTask, startNext, planDay, replanDay, planWeek, reviewDay, lockDay, planTomorrow, sync, openApp, openSettings
        /// The Tasks page, showing what is waiting on someone else.
        case waitingOnOthers
        case goTo(Route)
        /// A meeting's follow-through (its action items, a recap): the note given, else the Notes page.
        case followUp(Int?)
        /// Hand Off or Pause a Client: on the client given, else one to choose (a paused client opens on Resume).
        case handOff(String?)
        /// Decision mode (SDC-241): Needs Me one item at a time, in a sheet.
        case decide
        /// Push the lowest-ranked work off an overbooked day or week to the next day with room.
        case relieve(CapacityWarning)
        /// Mac only: records the call you are on.
        case recordMeeting
        /// Updates from pm's repository through pm agent when one is set in Settings, else opens the newest release on GitHub; when this build is behind it. `checkForUpdate` asks the server for a newer release now.
        case updateApp, checkForUpdate
        /// A pull request you were asked to review, at GitHub.
        case openLink(String)
        /// iPhone and iPad: installs the newer build your Mac is serving over Tailscale (`make send-iphone`).
        case installBuild
        /// Starts "Snooze which task?": the launcher lists tasks to choose from, then Tomorrow and Next week.
        case snoozePick
        /// Sets the task aside until a day (nil wakes it), pm only.
        case snoozeUntil(PMTask, SnoozeChoice?)
        /// The Tasks page, on a saved view's filters and sort.
        case openView(SavedTaskView)
        /// Wrap Up for a task whose pull request merged (its outcome, a line for the client).
        case wrapUp(PMTask)
    }

    var id: String, section: String
    var title: String, subtitle: String?
    /// Shown at the right of the line, dimmed: a shortcut.
    var trailing: String?
    var icon: String
    var tint: Color = Theme.secondary
    /// A task's state ("open", "active", "done", "dropped"): drawn with the same status icon as the task lists, instead of `icon`.
    var state: String?
    /// Tints `trailing` (a due date that is overdue is red).
    var trailingTint: Color?
    var kind: Kind
    /// Other words that find a command ("calendar" finds "Plan my day"), matched when you type but not shown.
    var keywords = ""
}

/// What the launcher shows and does. Without a query: the day's agenda options and the tasks that matter now. With one: matches.
///
/// It is quick because it asks the server for almost nothing: the tasks come from what the session already keeps fresh (the overview,
/// today's tasks and the pull requests), the list is built once per change rather than on every read, typing finds matches among
/// those at once while the server's search catches up, and showing it again within a few seconds asks for nothing at all.
@Observable
final class LauncherModel {
    var query = "" { didSet { if query != oldValue { queryChanged() } } }
    var selection: String?
    /// The lines shown, built by `rebuild()` whenever what they are made from changes. Kept in the order they are drawn (a section's
    /// lines together), so the arrows, ⇥ and ⌘1–9 all go down the list as it looks.
    private(set) var items: [LauncherItem] = [] { didSet { let ordered = Self.grouped(items); if ordered.map(\.id) != items.map(\.id) { items = ordered } } }
    /// ⇥ has moved from the field into the list: the line chosen is outlined, and ⇥ and ⇧⇥ step through it. Typing goes back to the field.
    private(set) var listMode = false
    /// ⌘ is down, so the first nine lines show the number that runs them.
    var commandHeld = false
    private var results: SearchResults = .empty
    /// What `results` is the answer to, so an answer for an earlier query is not shown against a later one.
    private var resultsQuery = ""
    private var todaysPlan: Plan?
    /// Whether a week plan exists for the week the Start of Week line is about (read only on the days that line can show).
    private var weekPlanned = true
    private var todaysEvents: [CalendarEvent] = []
    private(set) var message: String?
    /// Where "Snooze…" is: choosing the task, then the day. Reset with the launcher.
    private(set) var snooze: SnoozeStep = .none
    enum SnoozeStep: Hashable { case none, pick, when(PMTask) }
    /// Counts the times the launcher was brought up, so the view can put the cursor in the field each time.
    private(set) var focusRequests = 0
    private var searchTask: Task<Void, Never>?
    private var loadedAt: Date?
    private var loadedRevision = -1

    /// Asks the view to put the cursor in the field; call it once the window is on screen and key.
    func requestFocus() { focusRequests += 1 }

    func reset() {
        searchTask?.cancel()
        query = ""
        results = .empty
        resultsQuery = ""
        message = nil
        snooze = .none
        listMode = false
        commandHeld = false
        rebuild()
        selection = items.first?.id
    }

    /// Lines of one section next to each other, sections in the order they first appear.
    private static func grouped(_ items: [LauncherItem]) -> [LauncherItem] {
        var order: [String] = []
        var bySection: [String: [LauncherItem]] = [:]
        for item in items {
            if bySection[item.section] == nil { order.append(item.section) }
            bySection[item.section, default: []].append(item)
        }
        return order.flatMap { bySection[$0] ?? [] }
    }

    /// ⇥ (or ⇧⇥) from the field goes to the first line, then the next, and so on; ⇧⇥ on the first goes back to the field.
    func tab(back: Bool) {
        guard !items.isEmpty else { return }
        if back {
            guard listMode else { return }
            if items.first?.id == selection { listMode = false } else { move(-1) }
        } else if listMode {
            move(1)
        } else {
            listMode = true
            selection = items.first?.id
        }
    }

    /// The line ⌘1–⌘9 runs: the first nine as they are drawn.
    func item(numbered number: Int) -> LauncherItem? {
        (1...9).contains(number) && number <= items.count ? items[number - 1] : nil
    }

    /// The number to show beside a line while ⌘ is down.
    func number(of item: LauncherItem) -> Int? {
        guard let index = items.prefix(9).firstIndex(where: { $0.id == item.id }) else { return nil }
        return index + 1
    }

    /// What the field asks for.
    var prompt: String {
        switch snooze {
        case .none: "Search tasks and projects, or plan your day"
        case .pick: "Snooze which task?"
        case .when(let task): "Snooze “\(task.title)” until…"
        }
    }

    /// Shows what the session already has at once, then reads today's plan and events (together) unless they were read moments ago.
    func refresh() async {
        let session = Shared.session
        rebuild()
        if selection == nil { selection = items.first?.id }
        // Biz is read in the background (never before the first frame) for the line about retainers; the lines are built again when it answers.
        Task { await session.refreshRetainersIfStale(); rebuild() }
        if let loadedAt, loadedRevision == session.revision, Date().timeIntervalSince(loadedAt) < 20 { return }
        let revision = session.revision
        async let plan = Self.plan(session)
        async let events = Self.events(session)
        async let weekPlan = Self.weekPlanned(session)
        let (foundPlan, foundEvents, foundWeek) = await (plan, events, weekPlan)
        todaysPlan = foundPlan
        todaysEvents = foundEvents
        weekPlanned = foundWeek
        loadedAt = .now
        loadedRevision = revision
        rebuild()
        if selection == nil || !items.contains(where: { $0.id == selection }) { selection = items.first?.id }
    }

    /// Today's newest plan that is not thrown away.
    private static func plan(_ session: AppSession) async -> Plan? {
        let today = Day.today()
        guard let listing = try? await session.get("/plans", query: ["date": today, "kind": "day"]) as [PlanListing],
              let newest = listing.filter({ $0.status != "discarded" }).max(by: { $0.id < $1.id }) else { return nil }
        return try? await session.get("/plans/\(newest.id)") as Plan
    }

    /// Whether the week the Start of Week line is about already has a plan. True (so no line) on the days the line does not show, with no request.
    private static func weekPlanned(_ session: AppSession) async -> Bool {
        guard let monday = StartOfWeekLine.week() else { return true }
        let listing = (try? await session.get("/plans", query: ["date": monday, "kind": "week"]) as [PlanListing]) ?? []
        return listing.contains { $0.status != "discarded" }
    }

    /// Today's events on the calendars you plan with, the earliest first.
    private static func events(_ session: AppSession) async -> [CalendarEvent] {
        let today = Day.today()
        let found = (try? await session.get("/calendar/events", query: ["from": today, "to": today]) as CalendarEvents)?.events ?? []
        return found.filter { !$0.allDay }.sorted { $0.startLocal < $1.startLocal }
    }

    // MARK: Search

    private func queryChanged() {
        let text = query.trimmingCharacters(in: .whitespaces)
        searchTask?.cancel()
        listMode = false
        // What the session has matches at once; the server's answer replaces it when it arrives.
        rebuild()
        selection = items.first?.id
        guard text.count >= 2, resultsQuery != text else { return }
        searchTask = Task {
            try? await Task.sleep(for: .milliseconds(150))
            guard !Task.isCancelled else { return }
            let found = (try? await Shared.session.get("/search", query: ["q": text]) as SearchResults) ?? .empty
            guard !Task.isCancelled else { return }
            results = found
            resultsQuery = text
            rebuild()
            selection = items.first?.id
        }
    }

    // MARK: Items

    private var now: Int {
        let parts = Calendar.current.dateComponents([.hour, .minute], from: .now)
        return (parts.hour ?? 0) * 60 + (parts.minute ?? 0)
    }

    /// Today's meetings that are not over, the soonest first.
    private var upNext: [CalendarEvent] {
        let today = Day.today(), now = now
        return todaysEvents.filter { event in
            let end = Clock.day(event.endLocal) > today ? 24 * 60 : Clock.minutes(event.endLocal)
            return end > now && event.free != true
        }
    }

    private func line(_ id: String, _ section: String, _ title: String, _ subtitle: String? = nil, icon: String, tint: Color = Theme.secondary,
                         trailing: String? = nil, keywords: String = "", _ command: LauncherItem.Command) -> LauncherItem {
        LauncherItem(id: "cmd-\(id)", section: section, title: title, subtitle: subtitle, trailing: trailing, icon: icon, tint: tint, kind: .command(command), keywords: keywords)
    }

    /// "Resume Acme" for each client that is paused or handed off (listed when you type, since the empty state has its own line for the ones that ended).
    private var resumeCommands: [LauncherItem] {
        (Shared.session.overview?.workflows?.paused ?? []).map { pause in
            line("resume-\(pause.client.slug)", "Create", "Resume \(pause.client.name)", pause.endsOn.map { "Paused until \(Day.short($0))" } ?? "Paused", icon: "play", keywords: "pause paused away back handover", .handOff(pause.client.slug))
        }
    }

    private var commands: [LauncherItem] {
        let session = Shared.session
        let planned = todaysPlan.map { !$0.isDrafting } ?? false
        var list: [LauncherItem] = []
        list.append(line("new-task", "Create", "New Task", "In pm (or at GitHub, ClickUp or Linear)", icon: "circle-plus", tint: Theme.accent, trailing: newTaskShortcut, keywords: "add create issue", .newTask))
        list.append(line("new-meeting", "Create", "New Meeting", "A note for the meeting, tied to the client or project", icon: "handshake", keywords: "add create note agenda call", .goTo(.meeting)))
        list.append(line("scope-project", "Create", "Scope a Project", "AI proposes tasks and milestones from a brief", icon: "ruler", keywords: "brief email transcript call estimate milestones proposal plan project tasks", .goTo(.scope)))
        list.append(line("onboard-client", "Create", "Onboard Client", "Set up a new client or project, and a GitHub repository for it", icon: "rocket", keywords: "add create new project onboarding", .goTo(.onboarding)))
        list.append(line("wrap-up", "Create", "Wrap Up a Merged PR", "Mark the task done, record the outcome, tell the client", icon: "package-check",
                            keywords: "add create wrap up merged release shipped outcome client update done close", .goTo(.prWrapUp)))
        // A workflow like the two above: the follow-ups that are due, one at a time. Its line says how many, from the waiting tasks the session holds.
        let sweepDue = WaitingSweep.summary(session.waitingTasks)
        list.append(line("sweep", "Create", "Sweep Follow-ups", sweepDue.map { "\($0.title): chase, snooze, resolve or drop" } ?? "Chase, snooze or close what you are waiting on", icon: "hourglass",
                            keywords: "waiting follow up chase nudge overdue client hold sweep workflow", .goTo(.waitingSweep)))
        list.append(line("hand-off", "Create", "Hand Off or Pause a Client", "Going away: decide each open task, leave a note", icon: "circle-pause", keywords: "away holiday vacation leave pause handover hand over cover status note", .handOff(nil)))
        let waitingFollowUps = session.overview?.workflows?.followUps
        list.append(line("follow-up", "Create", "Follow Up on a Meeting", waitingFollowUps.flatMap { $0.count > 0 ? "\($0.count) waiting: \($0.notes.first?.title ?? "")" : nil } ?? "Action items to tasks, and a recap email",
                         icon: "list-checks", keywords: "meeting notes action items recap email after call", .followUp(waitingFollowUps?.notes.first?.id)))
        if let next = NextTask.pick(session.todayTasks) {
            list.append(line("start-next", "Create", "Start Next Task", next.title, icon: "sparkles", tint: Theme.accent, keywords: "agent work begin go", .startNext))
        }
        if let plan = todaysPlan, !plan.isDrafting {
            list.append(line("review", "Agenda", plan.isLocked ? "Open Today's Plan" : "Review Today's Plan",
                                "\(Clock.duration(plan.blocks.reduce(0) { $0 + $1.minutes })) across \(plan.blocks.count) \(plan.blocks.count == 1 ? "block" : "blocks")\(plan.isLocked ? ", on your calendar" : "")",
                                icon: "calendar-clock", tint: Theme.accent, keywords: "agenda schedule", .reviewDay))
            if !plan.isLocked && !plan.blocks.isEmpty {
                list.append(line("lock", "Agenda", "Approve & Book Today's Plan", "Adds the blocks to your calendar", icon: "calendar-plus", tint: Theme.success, keywords: "confirm schedule", .lockDay))
            }
            if !plan.isLocked {
                list.append(line("replan", "Agenda", "Plan My Day Again", "From scratch, with the same request", icon: "rotate-cw", keywords: "re-plan redo rerun", .replanDay))
            }
        }
        if !planned {
            list.append(line("plan-day", "Agenda", todaysPlan?.isDrafting == true ? "AI is planning today…" : "Plan My Day", "From your calendars and tasks, with AI",
                                icon: "sparkles", tint: Theme.accent, keywords: "agenda schedule today", .planDay))
        }
        list.append(line("week", "Agenda", "Week", "Look ahead and settle what needs a decision, or look back over a past week", icon: "calendar-range", keywords: "agenda start of week weekly review monday kickoff week ahead overbooked retainers summary slipped last done", .goTo(.week)))
        list.append(line("plan-week", "Agenda", "Plan My Week", "Monday to Friday, around your meetings", icon: "calendar", keywords: "agenda schedule", .planWeek))
        list.append(line("plan-tomorrow", "Agenda", "Plan Tomorrow", icon: "sunrise", keywords: "agenda schedule", .planTomorrow))
        list.append(line("waiting", "Agenda", "Waiting on Others", "Tasks with the client or someone else, and when to follow up", icon: "hourglass", keywords: "agenda client waiting follow up review blocked", .waitingOnOthers))
        // End of Day is a section at the bottom of Today (SDC-281).
        list.append(line("wrapup", "Agenda", "End of Day", "What got done, and carry the rest to tomorrow (on Today)", icon: "sunset", keywords: "agenda wrap up end evening close carry over tomorrow shutdown", .goTo(.today)))
        // The Tasks page's saved views (Tasks → Views), each a command that opens it that way.
        for view in session.savedViews {
            list.append(line("view-\(view.id)", "Views", view.name, "Saved view of Tasks", icon: "bookmark", keywords: "saved view tasks filter", .openView(view)))
        }
        if session.attention.count > 0 {
            list.append(line("decide", "Commands", "Decide What Needs Me", "Go through Needs Me one item at a time: done, snooze, chat, skip", icon: "layers", tint: Theme.accent, keywords: "decision mode needs me attention triage inbox snooze done", .decide))
        }
        list.append(line("snooze", "Commands", "Snooze…", "Set a task aside for an hour, until this evening, tomorrow or next week. Only in pm", icon: "moon", keywords: "snooze later postpone defer hide wake remind", .snoozePick))
        list.append(line("retainers", "Commands", "Retainers", "Each client's hours used this period and its pace, on the Clients page", icon: "timer", keywords: "retainer hours pace biz budget overrun clients time", .goTo(.clients)))
        list.append(line("sync", "Commands", "Sync All Sources", icon: "refresh-cw", keywords: "refresh update github clickup linear jira bitbucket", .sync))
        #if os(macOS)
        list.append(line("record", "Commands", "Record a Meeting", "Transcribe the call on this Mac", icon: "mic", keywords: "call transcript notes", .recordMeeting))
        #endif
        if !AppEnvironment.isTest { list.append(line("check-update", "Commands", "Check for Updates", "Look for a newer release of PM now", icon: "refresh-cw", keywords: "newer release version upgrade latest", .checkForUpdate)) }
        list.append(line("settings", "Commands", "Settings", icon: "settings", keywords: "preferences options shortcuts account permissions accessibility microphone", .openSettings))
        #if os(macOS)
        list.append(line("open", "Commands", "Open pm", "The full app", icon: "app-window", .openApp))
        #endif
        return list
    }

    /// The pages of the app, for typing a name and going there. Not listed until you type.
    private var pages: [LauncherItem] {
        // New Meeting, Onboard Client and Sweep Follow-ups are Create commands above, and Retainers is one of the Commands.
        Route.sidebarOrder.map { route in
            LauncherItem(id: "page-\(route.rawValue)", section: "Go to", title: route.title, subtitle: "Open the page", icon: route.icon, kind: .command(.goTo(route)))
        }
    }

    /// What opens the New task form from any app (Mac only).
    private var newTaskShortcut: String? {
        #if os(macOS)
        ShortcutSettings.shared.shortcut(.newTask)?.display
        #else
        nil
        #endif
    }

    private func taskItem(_ task: PMTask, section: String) -> LauncherItem {
        let problem = task.kind == "pr" ? PullRequestList.problem(task) : nil
        let assigned = section == "Assigned to you" ? task.assignedBy.map { "by \($0)" } : nil
        // An agent waiting on you says which way: a question or approval pending, or idle until you reply.
        let agent = section == "Needs you" ? task.agentMark?.text : nil
        // The date is at the right: when it is done, the day it was; otherwise the due date, red when it has gone by.
        let date = task.isDone ? task.doneText : task.dueText
        // Where it stands: who it waits on, or in review, else the status its source gives it (not once it is done: the date says so).
        let hold: String? = task.isWaiting ? task.waitingText() : task.isInReview ? "In review" : task.isDone ? nil : task.status?.capitalized
        return LauncherItem(id: "task-\(section)-\(task.id)", section: section, title: task.title,
                            subtitle: [problem, assigned, agent, task.clientName, task.projectName, hold].compactMap { $0 }.joined(separator: " · "),
                            trailing: date, icon: task.sourceIcon, tint: problem != nil || task.isOverdue ? Theme.danger : Theme.secondary,
                            state: task.shownState, trailingTint: task.isOverdue ? Theme.danger : nil, kind: .task(task))
    }

    private func eventItem(_ event: CalendarEvent, section: String) -> LauncherItem {
        let today = Day.today()
        let minutes = Clock.minutes(event.startLocal) - now
        let soon = minutes > 0 && minutes <= 90 ? "in \(Clock.duration(minutes))" : minutes <= 0 ? "now" : nil
        return LauncherItem(id: "event-\(event.key)", section: section, title: event.title,
                            subtitle: [event.when(on: today), soon, event.videoUrl == nil ? nil : "Join with ↩"].compactMap { $0 }.joined(separator: " · "),
                            icon: event.videoUrl == nil ? "calendar-days" : "link-2", tint: minutes <= 10 ? Theme.accent : Theme.secondary, kind: .event(event))
    }

    /// Tasks the session already has that match, for the moments before the server's search answers.
    private func localTasks(_ text: String) -> [PMTask] {
        let session = Shared.session
        let overview = session.overview
        let pool = (overview?.agents ?? []) + (overview?.focus ?? []) + (overview?.active ?? []) + session.todayTasks + session.attentionTasks + session.waitingTasks + session.pullRequests
        var seen = Set<Int>()
        return Array(pool.filter { task in
            seen.insert(task.id).inserted && [task.title, task.clientName, task.projectName].compactMap { $0 }.joined(separator: " ").lowercased().contains(text)
        }.prefix(10))
    }

    private func localProjects(_ text: String) -> [Project] {
        Shared.session.projects.filter { ($0.name + " " + ($0.clientName ?? "")).lowercased().contains(text) }.prefix(5).map { $0 }
    }

    /// Builds the lines from the query and what is known now. Called when either changes, not when the view reads.
    func rebuild() {
        let session = Shared.session
        let text = query.trimmingCharacters(in: .whitespaces).lowercased()
        if snooze != .none { items = snoozeItems(text); return }
        if text.isEmpty {
            var list: [LauncherItem] = []
            let meetings = upNext.prefix(2)
            list += meetings.map { eventItem($0, section: "Up next") }
            // A pause whose last day has come: time to resume the client.
            list += (session.overview?.workflows?.paused ?? []).filter(\.ended).prefix(3).map { pause in
                LauncherItem(id: "pause-ended-\(pause.pauseId)", section: "Paused clients", title: "\(pause.client.name)'s pause ended: resume", subtitle: pause.endsOn.map { "Paused until \(Day.short($0))" }, icon: "play", tint: Theme.inProgress,
                             kind: .command(.handOff(pause.client.slug)))
            }
            // Meeting notes whose action items have not been gone through.
            if let waiting = session.overview?.workflows?.followUps, waiting.count > 0 {
                list.append(LauncherItem(id: "follow-ups-line", section: "Meetings", title: "Meeting notes with no follow-up yet (\(waiting.count))", subtitle: waiting.notes.first?.title, icon: "list-checks", tint: Theme.inProgress,
                                         kind: .command(.followUp(waiting.notes.first?.id))))
            }
            // Monday (or Sunday evening) with no week plan yet.
            if !weekPlanned, StartOfWeekLine.week() != nil {
                list.append(LauncherItem(id: "start-of-week-line", section: "Start of week", title: StartOfWeekLine.title(), subtitle: "Look ahead, decide, then plan", icon: "sunrise", tint: Theme.accent, kind: .command(.goTo(.week))))
            }
            // Days booked past what the working day holds, with the one-step fix.
            list += session.overbooked.prefix(2).map { warning in
                LauncherItem(id: "overbooked-\(warning.id)", section: "Overbooked", title: warning.message, subtitle: warning.suggestion, icon: warning.canMove ? "calendar-arrow-down" : "triangle-alert",
                             tint: Theme.inProgress, kind: .command(.relieve(warning)))
            }
            // Claude's five-hour or weekly limit nearly used up (from the last reading T3 Code logged).
            if let limits = session.usageLimits, let percent = limits.claudeHighest, percent >= 80 {
                let window = (limits.claude.fiveHour?.percent ?? 0) >= (limits.claude.sevenDay?.percent ?? 0) ? "5-hour" : "weekly"
                list.append(LauncherItem(id: "usage-limit", section: "Usage", title: "Claude's \(window) limit is at \(percent)%", subtitle: "Open usage", icon: "gauge", tint: percent >= 90 ? Theme.danger : Theme.inProgress, kind: .command(.goTo(.usage))))
            }
            // Clients behind pace or heading for an overrun, from the last read of Biz (read in the background when the launcher opens).
            if let line = session.retainers.flatMap(RetainerOverview.attention) {
                list.append(LauncherItem(id: "retainers-attention", section: "Retainers", title: "Retainers: \(line)", subtitle: "Open clients", icon: "timer", tint: Theme.inProgress, kind: .command(.goTo(.clients))))
            }
            if let step = session.updater.progress {
                list.append(LauncherItem(id: "update-available", section: "Update", title: "Updating PM", subtitle: step.text,
                                         icon: "download", tint: Theme.inProgress, kind: .command(.updateApp)))
            } else if let release = session.updater.status.installable {
                let dev = session.updater.status.isDevelopment
                list.append(LauncherItem(id: "update-available", section: "Update", title: dev ? "Install the newest release: \(release.version)" : "Update available: \(release.version)",
                                         subtitle: "You have \(dev ? "a development build, " : "")\(BuildStatus.running). " + (session.updatesFromRepo ? "Install it from your pm repository" : "Open the release on GitHub"),
                                         icon: "download", tint: Theme.inProgress, kind: .command(.updateApp)))
            }
            if let build = BuildUpdates.shared.available {
                list.append(LauncherItem(id: "mac-build", section: "Update", title: "Install the new build from your Mac", subtitle: "\(build.version), build \(build.build). You have \(MacBuildAddress.running)",
                                         icon: "download", tint: Theme.inProgress, kind: .command(.installBuild)))
            }
            list += commands
            if let plan = todaysPlan, !plan.isDrafting {
                list += plan.blocks.sorted { $0.startLocal < $1.startLocal }.prefix(5).map { block in
                    LauncherItem(id: "block-\(block.id)", section: "Today's plan", title: block.title, subtitle: "\(Clock.label(block.startLocal))–\(Clock.label(block.endLocal))",
                                 icon: block.onCalendar ? "calendar-check" : "clock", kind: .planBlock(block))
                }
            }
            var seen = Set<Int>()
            func unique(_ tasks: [PMTask]) -> [PMTask] { tasks.filter { seen.insert($0.id).inserted } }
            let overview = session.overview
            // Agents waiting on you: a question or approval pending, or idle until you reply (the same as Needs Me's first section).
            for (key, name) in [("agents", "Needs you"), ("responses", "Agent responded")] { list += unique(session.attention.tasks(in: key)).map { taskItem($0, section: name) } }
            list += LauncherItem.toWrapUp(unique(session.attention.tasks(in: "wrap_up")))
            list += unique(overview?.assigned ?? []).map { taskItem($0, section: "Assigned to you") }
            list += unique(session.pullRequests.filter(PullRequestList.needsAttention)).prefix(5).map { taskItem($0, section: "Pull requests to fix") }
            list += unique(overview?.focus ?? []).map { taskItem($0, section: "Focus") }
            // One line first for the whole pile ("3 follow-ups overdue"), which opens the sweep; then the first few tasks themselves.
            if let sweep = WaitingSweep.summary(session.waitingTasks) {
                list.append(LauncherItem(id: "sweep-due", section: "Follow up", title: sweep.title, subtitle: sweep.subtitle, icon: "hourglass",
                                         tint: sweep.overdue ? Theme.danger : Theme.accent, kind: .command(.goTo(.waitingSweep))))
            }
            list += unique(session.waitingTasks.filter { $0.followUpDue() }).prefix(5).map { taskItem($0, section: "Follow up") }
            list += unique(session.todayTasks.filter { ($0.scheduledDay ?? "9999") <= Day.today() && !$0.isDone && !$0.isWaiting }).prefix(8).map { taskItem($0, section: "Due or planned") }
            // Pull requests you were asked to review, and what is in review (the overdue ones are above): the rest of what Needs Me lists.
            list += (session.attention.sections.first { $0.key == "reviews" }?.requests ?? []).prefix(5).map { request in
                LauncherItem(id: "review-\(request.id)", section: "Review requested", title: request.title, subtitle: [request.id, request.author.map { "by \($0)" }].compactMap { $0 }.joined(separator: " · "),
                             icon: "git-pull-request", tint: Theme.accent, kind: .command(.openLink(request.url)))
            }
            // Who mentioned you (a tap opens it at its source), and the waiting tasks that have been answered.
            list += (session.attention.sections.first { $0.key == "mentions" }?.mentions ?? []).prefix(5).map { mention in
                LauncherItem(id: "mention-\(mention.key)", section: "Mentioned you", title: mention.title, subtitle: [mention.by.map { "by \($0)" }, mention.ref].compactMap { $0 }.joined(separator: " · "),
                             icon: "message-square", tint: Theme.accent, kind: .command(.openLink(mention.url)))
            }
            // Email you included on Needs Me: a tap goes to the page, where it can be read, answered or archived.
            list += (session.attention.sections.first { $0.key == "email" }?.emails ?? []).prefix(3).map { email in
                LauncherItem(id: "email-\(email.key)", section: "Email", title: email.subject, subtitle: email.summary,
                             icon: "mail", tint: Theme.accent, kind: .command(.goTo(.attention)))
            }
            list += unique(session.attention.tasks(in: "woke")).prefix(5).map { taskItem($0, section: "Snooze ended") }
            list += unique(session.attention.tasks(in: "replies")).prefix(5).map { taskItem($0, section: "New replies") }
            list += unique(session.attention.tasks(in: "in_review")).prefix(5).map { taskItem($0, section: "In review") }
            list += unique(overview?.active ?? []).prefix(8).map { taskItem($0, section: "In progress") }
            items = list
            return
        }
        let matching = (commands + resumeCommands + pages).filter { ($0.title + " " + ($0.subtitle ?? "") + " " + $0.keywords).lowercased().contains(text) }
        // The ones that start with what you typed come first.
        var list = matching.filter { $0.title.lowercased().hasPrefix(text) } + matching.filter { !$0.title.lowercased().hasPrefix(text) }
        list += LauncherItem.wrapUpMatches(session.attention.tasks(in: "wrap_up"), text)
        list += upNext.filter { $0.title.lowercased().contains(text) }.map { eventItem($0, section: "Today's events") }
        let answered = resultsQuery == text
        list += (answered ? results.tasks : localTasks(text)).map { taskItem($0, section: "Tasks") }
        list += (answered ? results.projects : localProjects(text)).map { LauncherItem(id: "project-\($0.id)", section: "Projects", title: $0.name, subtitle: [$0.clientName, $0.targetDate.map { "Target \(Day.short($0))" }].compactMap { $0 }.joined(separator: " · ").nilIfEmpty, icon: "folder-kanban", kind: .project($0)) }
        if answered { list += results.clients.map { LauncherItem(id: "client-\($0.id)", section: "Clients", title: $0.name, subtitle: pausedNote($0.id), icon: "users", kind: .client($0)) } }
        items = list
    }

    /// "Paused until Dec 24" for a client that is paused or handed off.
    private func pausedNote(_ clientId: Int) -> String? {
        Shared.session.overview?.workflows?.paused?.first { $0.client.id == clientId }.map { $0.endsOn.map { "Paused until \(Day.short($0))" } ?? "Paused" }
    }

    /// The lines of "Snooze…": which task (what needs you and today's, or what you type), then which day.
    private func snoozeItems(_ text: String) -> [LauncherItem] {
        let session = Shared.session
        switch snooze {
        case .none:
            return []
        case .pick:
            var seen = Set<Int>()
            let pool: [PMTask]
            if text.isEmpty {
                let overview = session.overview
                pool = session.todayTasks + (overview?.focus ?? []) + (overview?.active ?? []) + session.attentionTasks
            } else {
                pool = resultsQuery == text ? results.tasks : localTasks(text)
            }
            return pool.filter { !$0.isDone && $0.kind != "pr" && seen.insert($0.id).inserted }.prefix(12).map { taskItem($0, section: "Snooze which task?") }
        case .when(let task):
            func line(_ id: String, _ title: String, _ subtitle: String, _ icon: String, _ choice: SnoozeChoice?) -> LauncherItem {
                LauncherItem(id: "snooze-\(id)", section: "Snooze until…", title: title, subtitle: subtitle, icon: icon, kind: .command(.snoozeUntil(task, choice)))
            }
            let now = Date.now
            var list = SnoozeChoice.choices(now: now).map { line($0.key, $0.title, $0.note(now: now), $0.icon, $0) }
            if task.isSnoozed { list.append(line("wake", "Wake now", "Back on your lists at once", "sun", nil)) }
            return list
        }
    }

    func move(_ offset: Int) {
        guard !items.isEmpty else { return }
        let index = items.firstIndex { $0.id == selection } ?? (offset > 0 ? -1 : items.count)
        selection = items[min(max(index + offset, 0), items.count - 1)].id
    }

    var selected: LauncherItem? { items.first { $0.id == selection } }

    // MARK: Running things

    /// ↩ (or a tap): what the line is for. A task, project or client opens in the app; a command runs; a meeting is joined.
    func run(_ item: LauncherItem, close: () -> Void) async {
        let session = Shared.session
        let router = Shared.router
        switch item.kind {
        case .task(let task) where snooze == .pick:
            snooze = .when(task)
            query = ""
            rebuild()
            selection = items.first?.id
        case .task:
            open(item, close: close)
        case .planBlock(let block):
            if let id = block.taskId { router.openTask(id) }
            close()
            MainWindow.show()
        case .event(let event):
            close()
            if let link = event.videoUrl, let url = URL(string: link) {
                Platform.open(url)
            } else {
                router.show(.today)
                MainWindow.show()
            }
        case .project(let project):
            router.open(.project("\(project.clientSlug ?? "")/\(project.slug)"))
            close()
            MainWindow.show()
        case .client(let client):
            router.open(.client(client.slug))
            close()
            MainWindow.show()
        case .command(let command):
            await runCommand(command, close: close)
        }
    }

    /// Whether ⌘↩ starts an agent from this line: a task, a block of today's plan with a task, or Start Next Task.
    func startsAgent(_ item: LauncherItem) -> Bool {
        switch item.kind {
        case .task: snooze != .pick
        case .planBlock(let block): block.taskId != nil
        case .command(.startNext): true
        default: false
        }
    }

    /// ⌘↩: start an agent where the line has a task, else open it in the app.
    func commandReturn(_ item: LauncherItem, close: () -> Void) async {
        guard startsAgent(item) else { open(item, close: close); return }
        let session = Shared.session
        switch item.kind {
        case .task(let task):
            close()
            await launch(task)
        case .planBlock(let block):
            guard let id = block.taskId else { return }
            close()
            // Read for its project's folders, so it can ask which to use.
            if let task = try? await session.get("/tasks/\(id)") as PMTask { await launch(task) } else { await session.launch(taskId: id) }
        default:
            await runCommand(.startNext, close: close)
        }
    }

    private func launch(_ task: PMTask) async {
        // The question about which folder is asked in the main window.
        if (task.projectRepos ?? []).count > 1 { MainWindow.show() }
        await Shared.session.launch(task: task)
    }

    /// Opens the line in the app.
    func open(_ item: LauncherItem, close: () -> Void) {
        let router = Shared.router
        switch item.kind {
        case .task(let task): router.show(.tasks); router.select(task)
        case .planBlock(let block): if let id = block.taskId { router.openTask(id) }
        case .event: router.show(.today)
        case .project(let project): router.open(.project("\(project.clientSlug ?? "")/\(project.slug)"))
        case .client(let client): router.open(.client(client.slug))
        case .command(let command):
            switch command {
            case .newTask: close(); presentNewTask(); return
            case .goTo(let route): router.show(route)
            case .followUp(let note): if let note { router.open(.followUp(note)) } else { router.show(.notes) }
            case .handOff(let slug): router.clientPauseSlug = slug; router.show(.clientPause)
            case .decide: router.show(.attention); Shared.session.deciding = true
            case .relieve(let warning): router.openPlan(kind: warning.kind == "week" ? "week" : "day", date: warning.day)
            case .waitingOnOthers: router.tasksState = "waiting"; router.show(.tasks)
            case .openView(let view): router.tasksRequest = TaskFilters(saved: view.filters); router.show(.tasks)
            case .planWeek: router.openPlan(kind: "week", date: Day.today())
            case .planTomorrow: router.openPlan(kind: "day", date: Day.adding(1, to: Day.today()))
            case .wrapUp(let task): router.wrapUp(task.id)
            case .snoozePick, .snoozeUntil: return
            default: router.openPlan(kind: "day", date: Day.today())
            }
        }
        close()
        MainWindow.show()
    }

    func copyPrompt(_ item: LauncherItem, close: () -> Void) async {
        guard case .task(let task) = item.kind else { return }
        await Shared.session.copyPrompt(task)
        close()
    }

    /// The Mac opens the form in a window of its own; on iPhone and iPad it is a sheet over the app.
    private func presentNewTask() {
        Shared.router.startNewTask()
    }

    private func runCommand(_ command: LauncherItem.Command, close: () -> Void) async {
        let session = Shared.session
        let router = Shared.router
        switch command {
        case .newTask:
            close()
            presentNewTask()
        case .startNext:
            close()
            _ = await session.startNextTask()
        case .goTo(let route):
            router.show(route)
            close()
            MainWindow.show()
        case .followUp(let note):
            if let note { router.open(.followUp(note)) } else { router.show(.notes) }
            close()
            MainWindow.show()
        case .handOff(let slug):
            router.clientPauseSlug = slug
            router.show(.clientPause)
            close()
            MainWindow.show()
        case .decide:
            // Over another app the Mac shows only the Decide card, as ⌃⌥D does.
            #if os(macOS)
            close()
            DecideShortcut.open()
            #else
            router.show(.attention)
            session.deciding = true
            close()
            #endif
        case .wrapUp(let task):
            router.wrapUp(task.id)
            close()
            MainWindow.show()
        case .waitingOnOthers:
            router.tasksState = "waiting"
            router.show(.tasks)
            close()
            MainWindow.show()
        case .openView(let view):
            router.tasksRequest = TaskFilters(saved: view.filters)
            router.show(.tasks)
            close()
            MainWindow.show()
        case .planDay, .planTomorrow, .planWeek:
            let kind = command == .planWeek ? "week" : "day"
            let date = command == .planTomorrow ? Day.adding(1, to: Day.today()) : Day.today()
            message = "Planning…"
            do {
                let plan: Plan = try await session.client().send("POST", "/plans", body: PlanCreate(kind: kind, date: date, instruction: nil, claude: true, engine: DevicePlanner.engine))
                DevicePlanner.start(plan, session: session)
                session.didChangeData()
                router.openPlan(kind: kind, date: date)
                close()
                MainWindow.show()
            } catch {
                message = error.localizedDescription
            }
        case .replanDay:
            guard let plan = todaysPlan else { return }
            message = "Planning again…"
            do {
                let next: Plan = try await session.client().send("POST", "/plans/\(plan.id)/rerun", body: EngineBody(engine: DevicePlanner.engine))
                DevicePlanner.start(next, session: session)
                session.didChangeData()
                router.openPlan(kind: "day", date: Day.today())
                close()
                MainWindow.show()
            } catch {
                message = error.localizedDescription
            }
        case .reviewDay:
            router.openPlan(kind: "day", date: Day.today())
            close()
            MainWindow.show()
        case .lockDay:
            guard let plan = todaysPlan else { return }
            message = "Booking…"
            do {
                let locked: Plan = try await session.client().send("POST", "/plans/\(plan.id)/lock")
                session.didChangeData()
                session.show(.success, "Added \(locked.blocks.count) \(locked.blocks.count == 1 ? "event" : "events") to your calendar")
                close()
            } catch {
                message = error.localizedDescription
            }
        case .relieve(let warning):
            close()
            await session.relieve(warning)
        case .sync:
            close()
            await session.sync()
        case .recordMeeting:
            #if os(macOS)
            close()
            if !CallTranscription.shared.recorder.isRecording {
                CallTranscription.shared.recordRequest = CTRecordRequest()
                MainWindow.show()
            }
            #endif
        case .openSettings:
            close()
            #if os(macOS)
            NSApp.activate()
            NSApp.sendAction(Selector(("showSettingsWindow:")), to: nil, from: nil)
            #else
            router.showSettings = true
            #endif
        case .openApp:
            close()
            MainWindow.show()
        case .openLink(let link):
            close()
            if let url = URL(string: link) { Platform.open(url) }
        case .updateApp, .checkForUpdate:
            close()
            // Its own task: the update (or the check) goes on after the launcher is gone.
            Task { if command == .checkForUpdate { await session.updater.checkForUpdate() } else { await session.updater.installUpdate() } }
        case .installBuild:
            close()
            BuildUpdates.shared.install()
        case .snoozePick:
            snooze = .pick
            query = ""
            rebuild()
            selection = items.first?.id
        case .snoozeUntil(let task, let choice):
            close()
            await session.snooze(task, until: choice?.day, at: choice?.moment)
        }
    }
}

struct LauncherView: View {
    @Environment(AppSession.self) private var session
    var model: LauncherModel
    var close: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        @Bindable var model = model
        let items = model.items
        let selected = model.selected
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Lucide("search").foregroundStyle(Theme.secondary)
                TextField(model.prompt, text: $model.query)
                    .textFieldStyle(.plain).font(.system(size: 17)).focused($focused)
                    .onSubmit { if let item = model.selected { Task { await model.run(item, close: close) } } }
                if session.overviewError != nil { Chip("API not reachable", tint: Theme.danger) }
            }
            .padding(.horizontal, 16).frame(height: 54)
            Hairline()

            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(sections(items), id: \.title) { section in
                            Text(section.title).font(Theme.tiny.weight(.medium)).foregroundStyle(Theme.tertiary).padding(.horizontal, 16).padding(.top, 10).padding(.bottom, 4)
                            ForEach(section.items) { item in
                                LauncherRow(item: item, selected: item.id == model.selection, outlined: model.listMode && item.id == model.selection,
                                            number: model.commandHeld ? model.number(of: item) : nil)
                                    .id(item.id)
                                    .onTapGesture { Task { await model.run(item, close: close) } }
                                    .onHover { if $0 { model.selection = item.id } }
                            }
                        }
                        if items.isEmpty { EmptyNote(text: model.query.isEmpty ? "Loading…" : "No matches.") }
                    }
                    .padding(.bottom, 8)
                }
                .onChange(of: model.selection) { _, id in if let id { proxy.scrollTo(id) } }
            }

            #if os(macOS)
            Hairline()
            HStack(spacing: 14) {
                if let message = model.message {
                    Text(message).font(Theme.small).foregroundStyle(Theme.secondary)
                } else {
                    LauncherHint(keys: "↩", text: hintForReturn(selected))
                    LauncherHint(keys: "⌘↩", text: selected.map(model.startsAgent) == true ? "Start Agent" : "Open in pm")
                    LauncherHint(keys: "⇥", text: "Next")
                    if case .task = selected?.kind { LauncherHint(keys: "⌘P", text: "Copy prompt") }
                }
                Spacer()
                LauncherHint(keys: "esc", text: "Close")
            }
            .padding(.horizontal, 16).frame(height: 34)
            .background(Theme.sidebar)
            #else
            if let message = model.message {
                Hairline()
                Text(message).font(Theme.small).foregroundStyle(Theme.secondary).padding(.horizontal, 16).frame(height: 34)
            }
            #endif
        }
        #if os(macOS)
        .frame(width: 680, height: 460)
        .floatingCard()
        #else
        .background(Theme.canvas)
        #endif
        #if os(macOS)
        .onAppear { focused = true }
        // The panel is made once and shown again and again, so onAppear is not enough: each showing asks for the field again (and
        // lets go of it first, as it still counts as focused from the last time).
        .onChange(of: model.focusRequests) { _, _ in
            focused = false
            DispatchQueue.main.async { focused = true }
        }
        #endif
        .onKeyPress(.downArrow) { model.move(1); return .handled }
        .onKeyPress(.upArrow) { model.move(-1); return .handled }
        .onKeyPress(.escape) { close(); return .handled }
        .onKeyPress(phases: .down) { press in
            guard press.modifiers.contains(.command), let item = model.selected else { return .ignored }
            switch press.key {
            case .return: Task { await model.commandReturn(item, close: close) }; return .handled
            default:
                if press.characters == "p" { Task { await model.copyPrompt(item, close: close) }; return .handled }
                return .ignored
            }
        }
    }

    private func hintForReturn(_ item: LauncherItem?) -> String {
        switch item?.kind {
        case .task: model.snooze == .pick ? "Choose" : "Open"
        case .event(let event): event.videoUrl == nil ? "Open" : "Join"
        case .command(.lockDay): "Book"
        case .command(.newTask): "Create"
        case .command(.snoozePick): "Choose"
        case .command(.snoozeUntil): "Snooze"
        case .command(.startNext): "Start"
        case .command(.goTo): "Open"
        case .command(.decide): "Decide"
        case .command(.wrapUp): "Wrap Up"
        case .command: "Run"
        case .some: "Open"
        case nil: "Run"
        }
    }

    private func sections(_ items: [LauncherItem]) -> [(title: String, items: [LauncherItem])] {
        var result: [(title: String, items: [LauncherItem])] = []
        for item in items {
            if let index = result.firstIndex(where: { $0.title == item.section }) { result[index].items.append(item) } else { result.append((item.section, [item])) }
        }
        return result
    }
}

struct LauncherRow: View {
    var item: LauncherItem
    var selected: Bool
    /// ⇥ is on this line (as opposed to it being the one ↩ would choose from the field).
    var outlined = false
    /// The ⌘ number that runs this line, shown while ⌘ is held (Mac).
    var number: Int?

    var body: some View {
        HStack(spacing: 10) {
            if let state = item.state {
                StatusIcon(state: state).frame(width: 22)
            } else {
                Lucide(item.icon, size: 14 * Theme.scale).foregroundStyle(item.tint).frame(width: 22)
            }
            #if os(macOS)
            Text(item.title).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(1)
            if let subtitle = item.subtitle, !subtitle.isEmpty { Text(subtitle).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
            Spacer(minLength: 8)
            if let trailing = item.trailing { Text(trailing).font(Theme.small).foregroundStyle(item.trailingTint ?? Theme.tertiary).lineLimit(1).fixedSize() }
            if let number { Text("⌘\(number)").font(Theme.tiny.weight(.medium)).foregroundStyle(Theme.secondary).padding(.horizontal, 5).padding(.vertical, 1).background(Theme.hover, in: RoundedRectangle(cornerRadius: 4, style: .continuous)).fixedSize() }
            #else
            // A phone has no room for both on one line: the title, then what it is; the date at the right.
            VStack(alignment: .leading, spacing: 1) {
                Text(item.title).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(1)
                if let subtitle = item.subtitle, !subtitle.isEmpty { Text(subtitle).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
            }
            Spacer(minLength: 6)
            if item.state != nil, let trailing = item.trailing { Text(trailing).font(Theme.small).foregroundStyle(item.trailingTint ?? Theme.tertiary).lineLimit(1).fixedSize() }
            #endif
        }
        .padding(.horizontal, 10).frame(minHeight: Theme.scale > 1 ? 46 : 34)
        .background(selected ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
        .overlay { if outlined { RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(Theme.accent.opacity(0.7), lineWidth: 1) } }
        .padding(.horizontal, 6)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
