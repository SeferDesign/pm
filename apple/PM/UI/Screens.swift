import SwiftUI

// The pages of the web app, one after the other: Today, In Progress, Tasks, Upcoming, Projects, Clients, Sources, Accounts.

private func page<Content: View>(_ title: String, subtitle: String? = nil, @ViewBuilder _ content: () -> Content) -> some View {
    VStack(spacing: 0) {
        PageTitle(title, subtitle: subtitle)
        Divider().overlay(Theme.divider)
        ScrollView { content() }
    }
}

// MARK: Today

/// What needs working on now: overdue, planned or due today, and tomorrow, with the day's events and plan beside it (above it on the iPhone).
struct TodayScreen: View {
    #if !os(macOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    private var phone: Bool { sizeClass == .compact }
    #else
    private var phone: Bool { false }
    #endif

    var body: some View {
        VStack(spacing: 0) {
            // New task and Sync are toolbar items, not buttons on the page.
            PageTitle("Today").syncToolbar()
            Divider().overlay(Theme.divider)
            if phone {
                // One column: the day's events and plan, then the tasks.
                tasks(in: { content in VStack(alignment: .leading, spacing: 0) { TodaySidebar(inline: true); Divider().overlay(Theme.divider); content } })
            } else {
                HStack(spacing: 0) {
                    tasks(in: { $0 })
                    Divider().overlay(Theme.divider)
                    TodaySidebar().frame(width: 320)
                }
            }
        }
    }

    /// What the page lists: the tasks with a day, and the ones waiting on someone else (an older server has no waiting filter, and answers with none).
    struct Content: Sendable {
        var scheduled: [PMTask]
        var waiting: [PMTask]
    }

    private func tasks<Wrapper: View>(in wrap: @escaping (TaskSections) -> Wrapper) -> some View {
        Loaded(load: { session in
            let scheduled: [PMTask] = try await session.get("/tasks", query: ["scheduled": "true", "limit": "500"])
            let waiting: [PMTask] = (try? await session.get("/tasks", query: ["hold": "waiting", "limit": "200"])) ?? []
            return Content(scheduled: scheduled, waiting: waiting.filter(\.isWaiting))
        }) { content, _ in
            let sections = Self.sections(content.scheduled) + Self.waitingSections(content.waiting)
            VStack(spacing: 0) {
                CapacityBannerLoader(from: Day.today(), to: Day.adding(1, to: Day.today()))
                ScrollView { wrap(TaskSections(sections: sections, empty: "Nothing is overdue, or planned or due today or tomorrow. See Upcoming for what is further out.")) }
            }
        }
    }

    /// The Overdue, Today and Tomorrow sections of the upcoming buckets. A waiting task is not worked on, so it is listed under Waiting instead.
    static func sections(_ tasks: [PMTask], today: String = Day.today()) -> [TaskSection] {
        UpcomingScreen.buckets(tasks.filter { !$0.isWaiting }, today: today).filter { ["Overdue", "Today", "Tomorrow"].contains($0.title) }
    }

    /// The tasks waiting on someone else: those to follow up with now first, then the rest, the longest waiting first.
    static func waitingSections(_ tasks: [PMTask], today: String = Day.today()) -> [TaskSection] {
        let waiting = tasks.filter(\.isWaiting)
        let due = waiting.filter { $0.followUpDue(today: today) }.sorted { ($0.followUpOn ?? "") < ($1.followUpOn ?? "") }
        let rest = waiting.filter { !$0.followUpDue(today: today) }.sorted { ($0.holdSince ?? "") < ($1.holdSince ?? "") }
        return [TaskSection(title: "Follow up", tasks: due, tint: Theme.danger, icon: "hourglass"), TaskSection(title: "Waiting", tasks: rest, icon: "hourglass")]
    }
}

// MARK: In Progress

struct InProgressScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    var body: some View {
        Loaded(load: { session in try await session.get("/overview") as Overview }) { overview, _ in
            VStack(spacing: 0) {
                PageTitle("In Progress").syncToolbar()
                Divider().overlay(Theme.divider)
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        if !overview.agent.online {
                            Text("pm agent is not running, so launches will wait. Run `pm agent install` on this Mac.").font(Theme.small).foregroundStyle(Theme.secondary).padding(.horizontal, 20).padding(.top, 12)
                        }
                        TodayPlanCard().padding(.horizontal, 20).padding(.top, 12)
                        Grid(horizontalSpacing: 10, verticalSpacing: 10) {
                            GridRow {
                                Stat(label: "Focus", value: overview.counts.focus)
                                Stat(label: "In progress", value: overview.counts.active)
                                #if os(macOS)
                                Stat(label: "Open tasks", value: overview.counts.open)
                                Stat(label: "Active projects", value: overview.projects.count)
                                #endif
                            }
                            #if !os(macOS)
                            GridRow {
                                Stat(label: "Open tasks", value: overview.counts.open)
                                Stat(label: "Active projects", value: overview.projects.count)
                            }
                            #endif
                        }
                        .padding(20)
                        TaskSections(sections: [
                            TaskSection(title: "Agents", tasks: (overview.agents ?? []).sorted { ($0.threadStatus == "needs_you" ? 0 : 1) < ($1.threadStatus == "needs_you" ? 0 : 1) }, icon: "sparkles"),
                            TaskSection(title: "Focus", tasks: overview.focus, tint: Theme.inProgress, icon: "star-filled"),
                            TaskSection(title: "In progress", tasks: overview.active.filter { !$0.focus }, icon: "circle-dot")
                        ], empty: "Nothing in progress. Star a task to pin it here.")
                        if !overview.projects.isEmpty {
                            GroupHeader(title: "Active projects", count: overview.projects.count, icon: "folder-kanban")
                            ForEach(overview.projects) { project in
                                ProjectRow(project: project).onTapGesture { router.open(.project("\(project.clientSlug ?? "")/\(project.slug)")) }
                                Divider().overlay(Theme.divider)
                            }
                        }
                    }
                }
            }
        }
    }
}

private struct Stat: View {
    var label: String
    var value: Int
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("\(value)").font(.system(size: 22, weight: .semibold)).monospacedDigit()
            Text(label).font(Theme.small).foregroundStyle(Theme.secondary)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.raised, in: RoundedRectangle(cornerRadius: 8))
    }
}

/// Today's plan, or a nudge to make one.
struct TodayPlanCard: View {
    @Environment(AppRouter.self) private var router

    var body: some View {
        Loaded(load: { session in
            let today = Day.today()
            let listing: [PlanListing] = try await session.get("/plans", query: ["date": today, "kind": "day"])
            guard let newest = listing.filter({ $0.status != "discarded" }).max(by: { $0.id < $1.id }) else { return nil as Plan? }
            return try await session.get("/plans/\(newest.id)") as Plan
        }) { plan, _ in
            Group {
                if let plan, !plan.isDrafting {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text(plan.isLocked ? "Today is planned" : "Today's plan is waiting for you").font(Theme.heading)
                            Text("\(Clock.duration(plan.blocks.reduce(0) { $0 + $1.minutes })) across \(plan.blocks.count) \(plan.blocks.count == 1 ? "block" : "blocks")").font(Theme.small).foregroundStyle(Theme.secondary)
                            Spacer()
                            Button(plan.isLocked ? "Open" : "Review and book") { router.openPlan(kind: "day", date: Day.today()) }.buttonStyle(.quiet)
                        }
                        ForEach(plan.blocks.prefix(4)) { block in
                            Text("\(Clock.label(block.startLocal))  \(block.title)").font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1)
                        }
                    }
                } else if plan == nil {
                    HStack {
                        Text("Plan \(Day.label(Day.today())) from your calendar and tasks.").font(Theme.body)
                        Spacer()
                        Button("Plan my day") { router.openPlan(kind: "day", date: Day.today()) }.buttonStyle(.prominent)
                    }
                }
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.raised, in: RoundedRectangle(cornerRadius: 8))
        }
        .frame(minHeight: 0)
    }
}

// MARK: Tasks

struct TasksScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @State private var state = "open"
    @State private var source = "all"
    @State private var focusOnly = false
    @State private var staleOnly = false
    @State private var query = ""

    private var statePicker: some View {
        RichMenuPicker(selection: $state, options: [
            .init("open", "Open", mark: .symbol("circle")), .init("active", "In progress", mark: .symbol("circle-dot", Theme.accent)),
            .init("waiting", "Waiting", mark: .symbol("hourglass", Theme.secondary)), .init("in_review", "In review", mark: .symbol("eye", Theme.accent)),
            .init("done", "Closed", mark: .symbol("circle-check", Theme.success)),
            .init("completed", "Completed", mark: .symbol("circle-check", Theme.success)),
            .init("not_planned", "Not planned", mark: .symbol("circle-x", Theme.secondary)), .init("all", "All", mark: .symbol("layers"))
        ]).fixedSize()
    }

    private var sourcePicker: some View {
        RichMenuPicker(selection: $source, options: [
            .init("all", "Every source", mark: .symbol("layers")), .init("github", "GitHub", mark: .source("github")),
            .init("clickup", "ClickUp", mark: .source("clickup")), .init("linear", "Linear", mark: .source("linear")),
            .init("jira", "Jira", mark: .source("jira"))
        ]).fixedSize()
    }

    /// The launcher's "Waiting on others" opens this page on that state.
    private func takeRequestedState() {
        guard let requested = router.tasksState else { return }
        state = requested
        router.tasksState = nil
    }

    var body: some View {
        VStack(spacing: 0) {
            // On the Mac the filters are in the window's toolbar; the iPhone and iPad keep them in the title row.
            PageTitle(title: "Tasks") {
                #if !os(macOS)
                HStack(spacing: 8) {
                    TextField("Filter", text: $query).textFieldStyle(.roundedBorder).frame(minWidth: 140, maxWidth: 160)
                    statePicker
                    sourcePicker
                    Toggle(isOn: $focusOnly) { Lucide("star") }.toggleStyle(.button).help("Focus tasks only").accessibilityLabel("Focus tasks only")
                    Toggle(isOn: $staleOnly) { Lucide("hourglass") }.toggleStyle(.button).help("Stale tasks only: no activity for a while").accessibilityLabel("Stale tasks only")
                }
                #endif
            }
            Divider().overlay(Theme.divider)
            TaskQuery(state: state, source: source, focusOnly: focusOnly, staleOnly: staleOnly, query: query)
        }
        .onAppear { takeRequestedState() }
        .onChange(of: router.tasksState) { takeRequestedState() }
        #if os(macOS)
        .searchable(text: $query, placement: .toolbar, prompt: "Filter tasks")
        .toolbar {
            ToolbarItemGroup(placement: .principal) {
                statePicker
                sourcePicker
                Toggle(isOn: $focusOnly) { Lucide(focusOnly ? "star-filled" : "star", size: 16) }.toggleStyle(.button)
                    .help("Focus tasks only").accessibilityLabel("Focus tasks only")
                Toggle(isOn: $staleOnly) { Lucide("hourglass", size: 16) }.toggleStyle(.button)
                    .help("Stale tasks only: no activity for a while").accessibilityLabel("Stale tasks only")
            }
        }
        #endif
    }
}

private struct TaskQuery: View {
    var state: String
    var source: String
    var focusOnly: Bool
    var staleOnly: Bool
    var query: String

    var body: some View {
        Loaded(load: { [state, source, focusOnly, staleOnly, query] session in
            // Waiting and In review are marks on open tasks, not states of their own.
            let held = ["waiting", "in_review"].contains(state)
            var parameters = ["state": held ? "open" : state, "limit": "500"]
            if held { parameters["hold"] = state }
            if source != "all" { parameters["source"] = source }
            if focusOnly { parameters["focus"] = "true" }
            if staleOnly { parameters["stale"] = "true" }
            if !query.trimmingCharacters(in: .whitespaces).isEmpty { parameters["q"] = query }
            let found: [PMTask] = try await session.get("/tasks", query: parameters)
            // A server that does not know the filter answers with every open task, and none of them carries the mark.
            return held ? found.filter { state == "waiting" ? $0.isWaiting : $0.isInReview } : found
        }) { tasks, _ in
            ScrollView {
                // Stale ones are listed stalest first, as the server sends them, not by client.
                TaskSections(sections: staleOnly ? [TaskSection(title: "Stale", tasks: tasks, icon: "hourglass")] : grouped(tasks), showClient: staleOnly, empty: staleOnly ? "No stale tasks." : "No tasks match.")
            }
        }
        .id("\(state)-\(source)-\(focusOnly)-\(staleOnly)-\(query)")
    }

    /// By client, the ones with something in progress first.
    private func grouped(_ tasks: [PMTask]) -> [TaskSection] {
        Dictionary(grouping: tasks) { $0.clientName ?? "No client" }
            .map { TaskSection(title: $0.key, tasks: $0.value.sorted { ($0.isActive ? 0 : 1, $0.title) < ($1.isActive ? 0 : 1, $1.title) }) }
            .sorted { $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending }
    }
}

// MARK: Upcoming

struct UpcomingScreen: View {
    enum Style: String { case list, calendar }
    /// What to show: everything (the default), only tasks, or only the events on the calendars you use for planning.
    enum Show: String, CaseIterable { case all = "All", tasks = "Tasks", events = "Events" }

    /// How far back and ahead (days) the list looks for events.
    static let eventDaysAhead = 90

    nonisolated struct Content: Sendable {
        var tasks: [PMTask] = []
        var events: [CalendarEvent] = []
        /// Tasks finished on each past day of the calendar, by day.
        var completed: [String: [PMTask]] = [:]
        var problems: [String] = []
    }

    @State private var style = Style.list
    @State private var show = Show.all
    @State private var month = String(Day.today().prefix(7))
    @State private var selected = Day.today()
    @Environment(AppRouter.self) private var router

    /// List or Calendar, and the filter beside it: the same native segmented control, so the two look alike on every platform.
    private var viewPicker: some View {
        Picker("View", selection: $style) {
            Text("List").tag(Style.list)
            Text("Calendar").tag(Style.calendar)
        }
        .pickerStyle(.segmented).labelsHidden()
    }

    private var showPicker: some View {
        Picker("Show", selection: $show) {
            ForEach(Show.allCases, id: \.self) { Text($0.rawValue).tag($0) }
        }
        .pickerStyle(.segmented).labelsHidden()
    }

    #if !os(macOS)
    /// On the iPhone and iPad the page's controls sit under its title, in the width the screen has: the two switches share one line
    /// (each takes half), and the month's buttons, in the calendar, have a line of their own.
    private var controls: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                viewPicker.frame(maxWidth: .infinity)
                showPicker.frame(maxWidth: .infinity)
            }
            if style == .calendar {
                HStack(spacing: 8) {
                    Spacer(minLength: 0)
                    Button { step(-1) } label: { Lucide("chevron-left") }.buttonStyle(.quiet).accessibilityLabel("Previous month")
                    Button("Today") { month = String(Day.today().prefix(7)); selected = Day.today() }.buttonStyle(.quiet)
                    Button { step(1) } label: { Lucide("chevron-right") }.buttonStyle(.quiet).accessibilityLabel("Next month")
                    Spacer(minLength: 0)
                }
            }
        }
        .padding(.horizontal, 20).padding(.bottom, 12)
    }
    #endif

    var body: some View {
        let show = show, style = style
        // Events are read for the days the page shows: the calendar's grid, or today and the 90 days ahead for the list.
        let weeks = Day.monthWeeks(month)
        let from = style == .calendar ? weeks.first?.first ?? Day.today() : Day.today()
        let to = style == .calendar ? weeks.last?.last ?? Day.today() : Day.adding(Self.eventDaysAhead, to: Day.today())
        VStack(spacing: 0) {
            // On the Mac the switches are in the window's toolbar.
            PageTitle("Upcoming", subtitle: style == .calendar ? Day.monthLabel(month) : nil)
            #if !os(macOS)
            controls
            #endif
            Divider().overlay(Theme.divider)
            if show != .events { CapacityBannerLoader(from: Day.today(), to: Day.adding(27, to: Day.today())) }
            Loaded(load: { session in try await Self.load(session, show: show, style: style, from: from, to: to) }) { content, _ in
                VStack(spacing: 0) {
                    ForEach(content.problems, id: \.self) { Text($0).font(Theme.small).foregroundStyle(Theme.danger).padding(.horizontal, 20).padding(.top, 8).frame(maxWidth: .infinity, alignment: .leading) }
                    if style == .calendar {
                        UpcomingCalendar(tasks: content.tasks, events: content.events, completed: content.completed, month: month, selected: $selected, show: show)
                    } else {
                        ScrollView { TaskSections(sections: Self.buckets(content.tasks, events: content.events), empty: show.nothing) }
                    }
                }
            }
            // Another filter, or another month (which needs other events), reads the page again.
            .id("\(show.rawValue)-\(style.rawValue)-\(style == .calendar ? month : "")")
        }
        #if os(macOS)
        .toolbar {
            ToolbarItemGroup(placement: .principal) {
                viewPicker.frame(width: 150)
                showPicker.frame(width: 190)
                if style == .calendar {
                    Button { step(-1) } label: { Lucide("chevron-left", size: 16) }.help("Previous month").accessibilityLabel("Previous month")
                    Button("Today") { month = String(Day.today().prefix(7)); selected = Day.today() }
                    Button { step(1) } label: { Lucide("chevron-right", size: 16) }.help("Next month").accessibilityLabel("Next month")
                }
            }
        }
        #endif
        // ⌘T: on the calendar, back to this month with today chosen.
        .onChange(of: router.todayRequests) {
            guard style == .calendar else { return }
            month = String(Day.today().prefix(7)); selected = Day.today()
        }
    }

    /// The tasks with a day and the events in the days asked for. A server that does not know events yet still gives the tasks.
    static func load(_ session: AppSession, show: Show, style: Style, from: String, to: String) async throws -> Content {
        var content = Content()
        if show != .events { content.tasks = try await session.get("/tasks", query: ["scheduled": "true", "limit": "500"]) }
        if show != .tasks {
            do {
                let found: CalendarEvents = try await session.get("/calendar/events", query: ["from": from, "to": to])
                content.events = found.events
                content.problems = found.problems ?? []
            } catch {
                if show == .events { throw error }
                content.problems = ["Events could not be read: \(error.localizedDescription)"]
            }
        }
        // The calendar's past days say how many tasks were finished on them (and list them when chosen).
        let yesterday = Day.adding(-1, to: Day.today())
        if style == .calendar, show != .events, from <= yesterday {
            do {
                let found: CompletedTasks = try await session.get("/calendar/completed", query: ["from": from, "to": min(to, yesterday)])
                content.completed = found.days
            } catch {
                content.problems.append("Finished tasks could not be read: \(error.localizedDescription)")
            }
        }
        return content
    }

    /// Another month, with its first day (or today, in the current month) chosen.
    private func step(_ count: Int) {
        month = Day.addingMonths(count, to: month)
        selected = Day.today().hasPrefix(month) ? Day.today() : "\(month)-01"
    }

    /// Overdue, today, tomorrow, the rest of this week, next week, later (weeks start on Monday), Each event is under the first of
    /// its days that is not past (one still going on today is today's); one that is over is not overdue, and is not listed.
    static func buckets(_ tasks: [PMTask], events: [CalendarEvent] = [], today: String = Day.today()) -> [TaskSection] {
        let tomorrow = Day.adding(1, to: today)
        let endOfWeek = Day.adding(6, to: Day.monday(of: today))
        let endOfNextWeek = Day.adding(7, to: endOfWeek)
        func name(_ day: String) -> String {
            day < today ? "Overdue" : day == today ? "Today" : day == tomorrow ? "Tomorrow" : day <= endOfWeek ? "Later this week" : day <= endOfNextWeek ? "Next week" : "Later"
        }
        var lists: [String: [PMTask]] = [:]
        for task in tasks {
            guard let day = task.scheduledDay else { continue }
            lists[name(day), default: []].append(task)
        }
        var eventLists: [String: [EventEntry]] = [:]
        for event in events {
            guard let day = event.days.first(where: { $0 >= today }) else { continue }
            eventLists[name(day), default: []].append(EventEntry(event: event, day: day))
        }
        return ["Overdue", "Today", "Tomorrow", "Later this week", "Next week", "Later"].map { name in
            TaskSection(title: name, tasks: (lists[name] ?? []).sorted { ($0.scheduledDay ?? "") < ($1.scheduledDay ?? "") }, tint: name == "Overdue" ? Theme.danger : Theme.secondary,
                        events: (eventLists[name] ?? []).sorted { $0.day < $1.day })
        }
    }
}

extension UpcomingScreen.Show {
    /// What the list says when there is nothing to show.
    var nothing: String {
        switch self {
        case .all: "Nothing is scheduled. Plan a task from its menu, or give it a due date at its source."
        case .tasks: "No tasks are scheduled. Plan a task from its menu, or give it a due date at its source."
        case .events: "No events in the next \(UpcomingScreen.eventDaysAhead) days on the calendars you use."
        }
    }
}

// MARK: Projects and clients

struct ProjectRow: View {
    var project: Project
    @State private var hovering = false

    var body: some View {
        HStack(spacing: 10) {
            Circle().fill(Color(hex: project.clientColor) ?? Theme.tertiary).frame(width: 8, height: 8)
            Text(project.name).font(Theme.body).lineLimit(2)
            if let client = project.clientName { Text(client).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
            Spacer(minLength: 4)
            if let active = project.activeCount, active > 0 { Chip(Theme.scale > 1 ? "\(active)" : "\(active) in progress", icon: "circle-dot", tint: Theme.inProgress) }
            Text("\(project.openCount ?? 0) open").font(Theme.small).foregroundStyle(Theme.secondary).monospacedDigit()
        }
        .padding(.horizontal, 14).frame(minHeight: 38).padding(.vertical, Theme.scale > 1 ? 6 : 0)
        .background(hovering ? Theme.hover : .clear)
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
    }
}

struct ProjectsScreen: View {
    @Environment(AppRouter.self) private var router
    /// False inside the iPhone's More stack, which pushes the projects itself.
    var stacked = true
    @State private var creating = false
    /// Which projects to list: the active ones unless told otherwise.
    @State private var status = "active"
    @State private var search = ""

    var body: some View {
        PageStack(stacked: stacked) {
            VStack(spacing: 0) {
                PageTitle(title: "Projects") {
                    // On the Mac New project is in the window's toolbar.
                    #if !os(macOS)
                    Button { creating = true } label: { Label("New project", icon: "plus") }.buttonStyle(.quiet)
                    #endif
                }
                Divider().overlay(Theme.divider)
                HStack(spacing: 10) {
                    SearchField(prompt: "Search projects", text: $search)
                    RichMenuPicker(selection: $status, options: [
                        .init("active", "Active", mark: .symbol("circle-dot", Theme.inProgress)),
                        .init("paused", "Paused", mark: .symbol("circle-pause", Theme.secondary)),
                        .init("done", "Done", mark: .symbol("circle-check", Theme.success)),
                        .init("all", "All", mark: .symbol("layers"))
                    ]).fixedSize()
                }
                .padding(.horizontal, 14).padding(.vertical, 8)
                Divider().overlay(Theme.divider)
                Loaded(load: { session in try await session.get("/projects", query: ["status": "all"]) as [Project] }) { all, _ in
                    let needle = search.trimmingCharacters(in: .whitespaces)
                    let projects = all.filter { project in
                        (status == "all" || (project.status ?? "active") == status)
                            && (needle.isEmpty || [project.name, project.slug, project.clientName, project.description].contains { $0?.localizedCaseInsensitiveContains(needle) == true })
                    }
                    if projects.isEmpty {
                        Text(needle.isEmpty ? "No \(status == "all" ? "" : status + " ")projects." : "No projects match.").font(Theme.body).foregroundStyle(Theme.secondary).frame(maxWidth: .infinity, alignment: .leading).padding(14)
                    }
                    ScrollView {
                        LazyVStack(spacing: 0, pinnedViews: [.sectionHeaders]) {
                            ForEach(Dictionary(grouping: projects) { $0.clientName ?? "No client" }.sorted { $0.key.localizedCaseInsensitiveCompare($1.key) == .orderedAscending }, id: \.key) { client, list in
                                Section {
                                    ForEach(list) { project in
                                        NavigationLink(value: AppRouter.Destination.project("\(project.clientSlug ?? "")/\(project.slug)")) { ProjectRow(project: project) }.buttonStyle(.plain)
                                        Divider().overlay(Theme.divider)
                                    }
                                } header: { GroupHeader(title: client, count: list.count) }
                            }
                        }
                    }
                }
            }
            .taskPane()
            .newTaskToolbar()
            .launcherToolbar()
            #if os(macOS)
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button { creating = true } label: { Label("New project", icon: "plus").labelStyle(.titleAndIcon) }.help("New project")
                }
            }
            #endif
        }
        .sheet(isPresented: $creating) {
            ProjectFormView { project in router.open(.project("\(project.clientSlug ?? "")/\(project.slug)")) }.environment(Shared.session)
        }
    }
}

struct ProjectDetailScreen: View {
    var ref: String
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @State private var editing: Project?
    @State private var deleting: Project?
    /// Which of the project's tasks to list: the open ones, or the finished ones (either way, or only how they ended).
    @State private var state = "open"

    /// Which of the project's tasks to list.
    private var projectStatePicker: some View {
        RichMenuPicker(selection: $state, options: [
            .init("open", "Open", mark: .symbol("circle")),
            .init("done", "Closed", mark: .symbol("circle-check", Theme.success)),
            .init("completed", "Completed", mark: .symbol("circle-check", Theme.success)),
            .init("not_planned", "Not planned", mark: .symbol("circle-x", Theme.secondary)),
            .init("all", "All", mark: .symbol("layers"))
        ]).fixedSize()
    }

    var body: some View {
        Loaded(load: { [ref, state] session in try await session.get("/projects/\(APIClient.segment(ref))", query: ["state": state]) as ProjectDetail }, syncScope: { ["project": String($0.project.id)] }) { detail, _ in
            VStack(spacing: 0) {
                PageTitle(title: detail.project.name, subtitle: [detail.project.clientName, (detail.project.githubRepos ?? []).isEmpty ? detail.project.githubRepo : (detail.project.githubRepos ?? []).joined(separator: ", "), (detail.project.repos ?? []).isEmpty ? detail.project.repoPath : (detail.project.repos ?? []).joined(separator: ", ")].compactMap { $0 }.joined(separator: " · ")) {
                    // On the Mac these are in the window's toolbar.
                    #if !os(macOS)
                    HStack(spacing: 8) {
                        projectStatePicker
                        Button { editing = detail.project } label: { Label("Edit", icon: "pencil") }.buttonStyle(.quiet)
                        Button(role: .destructive) { deleting = detail.project } label: { Label("Delete", icon: "trash-2") }.buttonStyle(.quiet)
                    }
                    #endif
                }
                Divider().overlay(Theme.divider)
                ScrollView {
                    VStack(spacing: 0) {
                        TaskSections(sections: state == "open" ? [
                            TaskSection(title: "In progress", tasks: detail.tasks.filter(\.isActive), icon: "circle-dot"),
                            TaskSection(title: "Open", tasks: detail.tasks.filter { !$0.isActive && !$0.isDone }, icon: "circle-dashed")
                        ] : [
                            TaskSection(title: state == "completed" ? "Completed" : state == "not_planned" ? "Not planned" : state == "done" ? "Closed" : "All", tasks: detail.tasks)
                        ], showClient: false, showProject: false, empty: state == "open" ? "No open tasks." : "No tasks.")
                        NotesSection(projectId: detail.project.id)
                    }
                }
            }
            #if os(macOS)
            .toolbar {
                ToolbarItemGroup(placement: .primaryAction) {
                    projectStatePicker
                    Button { editing = detail.project } label: { Label("Edit", icon: "pencil").labelStyle(.titleAndIcon) }.help("Edit the project")
                    Menu {
                        Button("Delete", icon: "trash-2", role: .destructive) { deleting = detail.project }
                    } label: { Lucide("ellipsis", size: 16) }
                    .menuIcons().help("More").accessibilityLabel("More")
                }
            }
            #endif
        }
        .id(state)
        .newTaskToolbar()
        .sheet(item: $editing) { project in
            ProjectFormView(editing: project) { saved in
                // A renamed project has a new address: follow it.
                let address = "\(saved.clientSlug ?? project.clientSlug ?? "")/\(saved.slug)"
                if address != ref { router.open(.project(address)) }
            }
            .environment(session)
        }
        .confirmationDialog("Remove \(deleting?.name ?? "this project") from pm?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible) {
            Button("Remove project", role: .destructive) {
                if let project = deleting { Task { await remove(project) } }
            }
        } message: {
            Text("Its tasks stop showing here. Nothing changes at GitHub, ClickUp, Linear or Jira, and its notes stay where they are.")
        }
    }

    private func remove(_ project: Project) async {
        do {
            let _: APIClient.Empty = try await session.client().send("DELETE", "/projects/\(project.id)")
            session.show(.success, "Removed \(project.name)")
            session.didChangeData()
            router.path = []
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

struct ClientsScreen: View {
    @Environment(AppRouter.self) private var router
    /// False inside the iPhone's More stack, which pushes the clients itself.
    var stacked = true

    var body: some View {
        PageStack(stacked: stacked) {
            VStack(spacing: 0) {
                PageTitle("Clients")
                Divider().overlay(Theme.divider)
                Loaded(load: { session in try await session.get("/clients") as [Client] }) { clients, _ in
                    ScrollView {
                        LazyVStack(spacing: 0) {
                            ForEach(clients) { client in
                                NavigationLink(value: AppRouter.Destination.client(client.slug)) {
                                    HStack(spacing: 10) {
                                        Circle().fill(Color(hex: client.color) ?? Theme.tertiary).frame(width: 8, height: 8)
                                        Text(client.name).font(Theme.body)
                                        Spacer()
                                        Text("\(client.projectCount ?? 0) projects").font(Theme.small).foregroundStyle(Theme.secondary)
                                        Text("\(client.openCount ?? 0) open").font(Theme.small).foregroundStyle(Theme.secondary).monospacedDigit().frame(width: 60, alignment: .trailing)
                                    }
                                    .padding(.horizontal, 14).frame(height: 38).contentShape(Rectangle())
                                }
                                .buttonStyle(.hover)
                                Divider().overlay(Theme.divider)
                            }
                        }
                    }
                }
            }
            .taskPane()
            .newTaskToolbar()
            .launcherToolbar()
        }
    }
}

struct ClientDetailScreen: View {
    @Environment(AppSession.self) private var session
    var slug: String
    @State private var summary: String?
    @State private var editing: Client?

    var body: some View {
        Loaded(load: { [slug] session in try await session.get("/clients/\(slug)") as ClientDetail }, syncScope: { _ in ["client": slug] }) { detail, _ in
            VStack(spacing: 0) {
                PageTitle(title: detail.client.name, subtitle: ["\(detail.projects.count) projects", detail.client.linearInitiative?.name.map { "Linear: \($0)" }, detail.client.clickupWorkspace?.name.map { "ClickUp: \($0)" }, ClientDraft.describe(detail.client.rhythm).nilIfEmpty.map { "Planned on \($0)" }].compactMap { $0 }.joined(separator: " · ")) {
                    // On the Mac these are in the window's toolbar.
                    #if !os(macOS)
                    HStack(spacing: 8) {
                        Button { editing = detail.client } label: { Label("Edit", icon: "pencil") }.buttonStyle(.quiet)
                        Button { Task { await copySummary() } } label: { Label("Copy the week's summary", icon: "clipboard") }.buttonStyle(.quiet)
                    }
                    #endif
                }
                Divider().overlay(Theme.divider)
                ScrollView {
                    VStack(spacing: 0) {
                        if detail.client.retainerHours != nil { RetainerSection(client: detail.client) }
                        ClientUsageSection(slug: detail.client.slug)
                        GroupHeader(title: "Projects", count: detail.projects.count, icon: "folder-kanban")
                        ForEach(detail.projects) { project in
                            NavigationLink(value: AppRouter.Destination.project("\(detail.client.slug)/\(project.slug)")) { ProjectRow(project: project) }.buttonStyle(.plain)
                            Divider().overlay(Theme.divider)
                        }
                        TaskSections(sections: [TaskSection(title: "For the client as a whole", tasks: detail.tasks.filter { !$0.isDone })], showClient: false, showProject: false, empty: "")
                        NotesSection(clientSlug: detail.client.slug)
                    }
                }
            }
            #if os(macOS)
            .toolbar {
                ToolbarItemGroup(placement: .primaryAction) {
                    Button { editing = detail.client } label: { Label("Edit", icon: "pencil").labelStyle(.titleAndIcon) }.help("Edit the client")
                    Button { Task { await copySummary() } } label: { Label("Copy the week's summary", icon: "clipboard").labelStyle(.titleAndIcon) }
                }
            }
            #endif
        }
        .newTaskToolbar()
        .sheet(item: $editing) { client in ClientFormView(client: client).environment(session) }
    }

    private func copySummary() async {
        do {
            let result: ClientSummary = try await session.get("/clients/\(slug)/summary")
            Pasteboard.copy(result.markdown)
            session.show(.success, "Copied the week's summary")
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

// MARK: Sources, accounts

struct SourcesScreen: View {
    @Environment(AppSession.self) private var session

    var body: some View {
        Loaded(load: { session in
            SourcesData(runs: try await session.get("/sync") as [SyncRun], webhooks: (try? await session.get("/webhooks") as WebhookList)?.webhooks ?? [])
        }) { data, _ in
            let runs = data.runs
            VStack(spacing: 0) {
                PageTitle(title: "Sources") {
                    Button { Task { await session.sync() } } label: { Label("Sync now", icon: "refresh-cw") }.buttonStyle(.quiet)
                }
                Divider().overlay(Theme.divider)
                ScrollView {
                    LazyVStack(spacing: 0) {
                        ForEach(runs) { run in
                            VStack(alignment: .leading, spacing: 4) {
                                HStack {
                                    Lucide(run.ok ? "circle-check" : "triangle-alert").foregroundStyle(run.ok ? Theme.success : Theme.danger)
                                    Text(run.source.capitalized).font(Theme.body.weight(.medium))
                                    Spacer()
                                    Text("\(run.itemCount ?? 0) items").font(Theme.small).foregroundStyle(Theme.secondary)
                                }
                                if let problems = run.problems, !problems.isEmpty {
                                    ForEach(problems, id: \.scope) { problem in
                                        Text("\(problem.name ?? problem.scope): \(problem.message ?? "failed")").font(Theme.small).foregroundStyle(Theme.danger).textSelection(.enabled)
                                    }
                                } else if let message = run.message, !message.isEmpty {
                                    Text(message).font(Theme.small).foregroundStyle(run.ok ? Theme.secondary : Theme.danger).textSelection(.enabled)
                                }
                                if let hook = data.webhooks.first(where: { $0.source == run.source }) {
                                    Text("Live updates: \(hook.stateText)").font(Theme.small).foregroundStyle(hook.live ? Theme.success : Theme.secondary)
                                }
                                if let allowance = run.allowanceText {
                                    Text("API allowance: \(allowance)").font(Theme.small).foregroundStyle(Theme.secondary)
                                }
                            }
                            .padding(14)
                            Divider().overlay(Theme.divider)
                        }
                    }
                }
            }
        }
    }
}

struct AccountsScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(\.openURL) private var openURL
    @State private var deleting: Account?
    @State private var busy: Int?

    var body: some View {
        Loaded(load: { session in try await session.get("/accounts") as Accounts }) { accounts, reload in
            VStack(spacing: 0) {
                PageTitle("Accounts")
                Divider().overlay(Theme.divider)
                ScrollView {
                    if accounts.accounts.isEmpty { EmptyNote(text: "No accounts connected. Connect one on the web app's Accounts page.") }
                    LazyVStack(spacing: 0) {
                        ForEach(accounts.accounts) { account in
                            row(account, reload: reload)
                            Divider().overlay(Theme.divider)
                        }
                    }
                }
            }
            .confirmationDialog("Delete \(deleting?.login ?? "this account")?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible) {
                Button("Delete account", role: .destructive) {
                    if let account = deleting { Task { await remove(account, reload: reload) } }
                }
            } message: {
                Text("pm forgets it, and projects pinned to it go back to using any account. This does not revoke its access at \(deleting?.provider.capitalized ?? "the provider").")
            }
        }
    }

    private func row(_ account: Account, reload: @escaping () async -> Void) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                Chip(account.provider.capitalized)
                Text(account.login).font(Theme.body.weight(.medium))
                if let name = account.name, name != account.login { Text(name).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
                Spacer()
                statusChip(account)
            }
            if account.state == .needsReconnect, let message = account.statusMessage {
                Text(message).font(Theme.small).foregroundStyle(Theme.danger)
            } else if account.state == .disabled {
                Text("pm is not using this account. Enable it to test it and start using it again.").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            // Wraps under the name on a phone.
            FlowLayout(spacing: 4) {
                Button { Task { await check(account, reload: reload) } } label: { Label("Check", icon: "shield-check") }.buttonStyle(.quiet)
                Button { Task { await reconnect() } } label: { Label("Reconnect", icon: "refresh-cw") }.buttonStyle(.quiet)
                Button { Task { await toggle(account, reload: reload) } } label: { Label(account.disabled == true ? "Enable" : "Disable", icon: account.disabled == true ? "power" : "power-off") }.buttonStyle(.quiet)
                Button { deleting = account } label: { Lucide("trash-2") }.buttonStyle(.quiet).help("Delete").accessibilityLabel("Delete \(account.login)")
            }
            .disabled(busy == account.id)
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
    }

    @ViewBuilder private func statusChip(_ account: Account) -> some View {
        switch account.state {
        case .connected: Chip("Connected", icon: "circle-check", tint: Theme.success)
        case .needsReconnect: Chip("Needs reconnecting", icon: "triangle-alert", tint: Theme.danger)
        case .disabled: Chip("Disabled", icon: "ban")
        case .notChecked: Chip("Not checked yet", icon: "circle-dashed")
        }
    }

    private func check(_ account: Account, reload: () async -> Void) async {
        busy = account.id
        defer { busy = nil }
        do {
            let result: AccountCheck = try await session.client().send("POST", "/accounts/\(account.id)/check")
            switch result.status {
            case "ok": session.show(.success, "\(account.login) works")
            case "needs_reconnect": session.show(.failure, result.message ?? "\(account.login) needs connecting again")
            default: session.show(.failure, result.message ?? "Could not check \(account.login)")
            }
            await reload()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }

    /// Off keeps the account but stops pm using it. On tests it first; one that no longer works stays off, and signing in again (on the web app) turns it on.
    private func toggle(_ account: Account, reload: () async -> Void) async {
        busy = account.id
        defer { busy = nil }
        do {
            if account.disabled != true {
                let _: AccountCheck = try await session.client().send("POST", "/accounts/\(account.id)/disable")
                session.show(.success, "Disabled \(account.login)")
            } else {
                let result: AccountCheck = try await session.client().send("POST", "/accounts/\(account.id)/enable")
                if result.working == true {
                    session.show(.success, "Enabled \(account.login)")
                } else {
                    session.show(.failure, "\(account.login) no longer works. Reconnect it on the web app's Accounts page.")
                    await reload()
                    await reconnect()
                    return
                }
            }
            session.didChangeData()
            await reload()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }

    /// Signing in to an account happens in the browser: the provider sends it back to the web app, not to this one.
    private func reconnect() async {
        guard let web = await session.webURL(), let url = URL(string: "\(web)/accounts") else {
            session.show(.failure, "pm does not know the web app's address. Set PUBLIC_APP_URL on the server")
            return
        }
        openURL(url)
    }

    private func remove(_ account: Account, reload: () async -> Void) async {
        do {
            let _: APIClient.Empty = try await session.client().send("DELETE", "/accounts/\(account.id)")
            session.show(.success, "Deleted \(account.login)")
            session.didChangeData()
            await reload()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}


/// A client's retainer this period: the time logged for it in Biz and not yet on an invoice, as hours used, the share of the retainer and
/// whether that is ahead of, on or behind how far through the period it is.
private struct RetainerSection: View {
    @Environment(AppSession.self) private var session
    var client: Client
    @State private var retainer: Retainer?

    var body: some View {
        VStack(spacing: 0) {
            GroupHeader(title: "Retainer", icon: "gauge")
            content.padding(.horizontal, 14).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
            Divider().overlay(Theme.divider)
        }
        .task(id: "\(session.revision)-\(client.retainerHours ?? 0)-\(client.retainerPeriod ?? "")") {
            retainer = try? await session.get("/clients/\(APIClient.segment(client.slug))/retainer") as Retainer
        }
    }

    @ViewBuilder private var content: some View {
        if let retainer, retainer.available, let used = retainer.usedMinutes, let total = retainer.retainerMinutes {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(Retainer.duration(used)).font(.system(size: 22, weight: .semibold)).monospacedDigit()
                    Text("of \(Retainer.duration(total)) this \(retainer.periodName) (\(retainer.percent ?? 0)%)").font(Theme.small).foregroundStyle(Theme.secondary)
                    Spacer()
                    Chip(retainer.paceLabel, icon: retainer.over == true ? "triangle-alert" : retainer.pace == "ahead" ? "gauge" : "circle-check", tint: retainer.over == true ? Theme.danger : retainer.pace == "ahead" ? Theme.inProgress : Theme.secondary)
                }
                ProgressView(value: min(Double(used), Double(max(total, 1))), total: Double(max(total, 1))).tint(retainer.over == true ? Theme.danger : Theme.accent)
                    .accessibilityLabel("\(retainer.percent ?? 0) percent of the retainer used, \(retainer.elapsedPercent ?? 0) percent of the \(retainer.periodName) gone")
                Text("\(retainer.elapsedPercent ?? 0)% of the \(retainer.periodName) is gone, so about \(Retainer.duration(retainer.expectedMinutes ?? 0)) is where it should be. At this pace the \(retainer.periodName) ends at \(Retainer.duration(retainer.projectedMinutes ?? 0)). Time logged in Biz and not yet on an invoice.")
                    .font(Theme.small).foregroundStyle(Theme.secondary)
            }
        } else if let retainer {
            Text("\(client.retainerHours.map { String(format: "%g", $0) } ?? "")h a \(retainer.periodName). \(retainer.reason ?? "Biz could not say").").font(Theme.small).foregroundStyle(Theme.secondary)
        } else {
            ProgressView().controlSize(.small)
        }
    }
}
