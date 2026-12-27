import SwiftUI
import SeferUI
import SeferBrand

// The pages of the web app, one after the other: Today, In Progress and Tasks here; Upcoming, the projects and clients, and the sources and
// accounts in their own files next to this one.

// MARK: Today

/// How Today lays out a day that has a plan: the tasks and the plan side by side, or the tasks with the plan in a sidebar.
enum TodayLayout: String, CaseIterable {
    case combined, separate
    var title: String { self == .combined ? "Combined" : "Separate" }
}

/// What needs working on now: overdue, planned or due today, and tomorrow, with the day's calendar events among the tasks and the plan
/// beside it (above it on the iPhone). Any other day can be looked at with the arrows; the page always opens on today.
struct TodayScreen: View {
    #if !os(macOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    private var phone: Bool { sizeClass == .compact }
    #else
    private var phone: Bool { false }
    #endif
    @Environment(AppRouter.self) private var router
    /// The day shown. Never remembered: coming back to the page (or ⌘T) is today again.
    @State private var day = Day.today()
    /// How a planned day is laid out (remembered on this device): the tasks and the plan side by side, or the plan in a sidebar.
    @AppStorage("today.view") private var layout = TodayLayout.combined.rawValue
    /// Whether the day shown has a plan the combined view can draw: without one, the page is laid out as Separate and the switch is off.
    @State private var combinable = false
    /// The day's plan, and whether the page is showing it combined: the title row then carries the plan's status and buttons (set by the page once it has loaded).
    @State private var plan: Plan?
    @State private var showsPlanInTitle = false
    /// Whether `plan` is the shown day's (it is not until that day has loaded), so the status line says nothing rather than something wrong.
    @State private var planKnown = false
    /// "5h of 6h" for the day shown.
    @State private var capacity: String?
    /// Whether the page draws the plan itself (combined, or the calm one list): the title row then does not say what the plan holds.
    @State private var showsCombined = false
    @Environment(\.brandCalm) private var calm

    /// The Combined | Separate switch (Mac and iPad: the iPhone has one column). Natural width, like Upcoming's pickers: a fixed width left extra space in its capsule.
    private var layoutPicker: some View {
        CalmSegments(selection: $layout, options: TodayLayout.allCases.map { ($0.rawValue, $0.title) })
        .disabled(!combinable)
        .help(combinable ? calm ? "Tasks and the plan side by side, or one list by time" : "Tasks and the plan side by side, or the plan in a sidebar" : "Plan the day to see tasks beside it")
    }

    /// On the Mac the switch is in the middle of the header.
    private var macLayoutPicker: AnyView? {
        #if os(macOS)
        AnyView(layoutPicker)
        #else
        nil
        #endif
    }

    /// The previous and next day, and back to today: with the day's name, under the title on a narrow screen.
    private var dayButtons: some View {
        HStack(spacing: calm ? 12 : 8) {
            #if !os(macOS)
            if !phone { layoutPicker }
            #endif
            dayButton("chevron-left", "Previous day") { day = Day.adding(-1, to: day) }
            // Nothing to go back to on today itself.
            if !calm || day != Day.today() {
                dayButton("calendar-check", "Back to today") { day = Day.today() }.disabled(day == Day.today())
            }
            dayButton("chevron-right", "Next day") { day = Day.adding(1, to: day) }
        }
    }

    @ViewBuilder private func dayButton(_ icon: String, _ label: String, action: @escaping () -> Void) -> some View {
        let button = Button(action: action) { Lucide(icon).foregroundStyle(calm ? Theme.secondary : Theme.primary) }.help(label).accessibilityLabel(label)
        if calm { button.buttonStyle(.hoverIcon) } else { button.buttonStyle(.quiet) }
    }

    private var titleActions: some View {
        HStack(spacing: calm ? 24 : 16) {
            if showsPlanInTitle, planKnown { PlanActions(day: day, plan: plan) }
            dayButtons
        }
    }

    private var titleDetail: String? {
        [Day.pageTitleDate(day), showsCombined ? nil : capacity].compactMap(\.self).joined(separator: "   ").nilIfEmpty
    }

    var body: some View {
        VStack(spacing: 0) {
            // New task and Sync are toolbar items, not buttons on the page.
            // Named for the day (Today, Tomorrow, Yesterday, with its date beside it; else "Mon, Dec 15"). Under it, the plan's status (always a line, so the bar is as
            // tall on every day); in the combined view the plan's buttons are beside the arrows.
            PageTitle(title: Day.pageTitle(day), subtitle: showsCombined ? nil : planKnown ? (plan?.statusText ?? " ") : " ", detail: titleDetail, centre: macLayoutPicker) { titleActions }.syncToolbar()
            if !calm { Hairline() }
            Loaded(load: { [day] session in try await Self.load(session, day: day) }) { content, _ in
                page(content)
            }
            // Another day is read again (its events, plan and tasks).
            .id(day)
        }
        .onChange(of: day) { planKnown = false; capacity = nil }
        .onChange(of: router.todayRequests) { day = Day.today() }
        .onDisappear { day = Day.today() }
    }

    /// What the page lists: the tasks with a day, the ones waiting on someone else (an older server has no waiting filter, and answers
    /// with none), the day's events and plan, and (for a day that is past) what was finished on it.
    struct Content: Sendable {
        var day: String
        var scheduled: [PMTask]
        var waiting: [PMTask]
        var events: [CalendarEvent] = []
        var plan: Plan?
        /// Settings → Planning → Today → Show free time (on unless turned off, and on for an older server that does not know it).
        var showFreeTime = true
        var completed: [PMTask] = []
        var capacity: String?
        /// Why the events could not be read, when they could not.
        var problem: String?
    }

    /// Everything the page shows, read at once (the tasks, the day's events, its plan and what was finished) rather than one after another.
    static func load(_ session: AppSession, day: String) async throws -> Content {
        let today = Day.today()
        async let scheduled: [PMTask] = session.get("/tasks", query: ["scheduled": "true", "limit": "500"])
        async let waiting: [PMTask] = day == today ? ((try? await session.get("/tasks", query: ["hold": "waiting", "limit": "200"])) ?? []) : []
        // Today also lists tomorrow; any other day is that day alone.
        async let events: Result<CalendarEvents, Error> = {
            do { return .success(try await session.get("/calendar/events", query: ["from": day, "to": day == today ? Day.adding(1, to: today) : day])) } catch { return .failure(error) }
        }()
        async let plan: Plan? = try? await TodaySidebar.plan(session, day: day)
        async let viewSettings: TodayViewSettings? = try? await session.get("/planning/settings")
        async let completed: CompletedTasks? = day < today ? (try? await session.get("/calendar/completed", query: ["from": day, "to": day])) : nil
        var content = Content(day: day, scheduled: try await scheduled, waiting: await waiting.filter { $0.isWaiting && !$0.isSnoozed })
        switch await events {
        case .success(let found):
            content.events = found.events
            content.problem = found.problems?.first
        case .failure(let error):
            content.problem = "Events could not be read: \(error.localizedDescription)"
        }
        content.plan = await plan
        content.showFreeTime = await viewSettings?.showFreeTime ?? true
        content.completed = await completed?.days[day] ?? []
        content.capacity = day < today ? nil : (try? await session.get("/capacity", query: ["from": day, "to": day]) as DayCapacityReport)?.days?.first?.text
        return content
    }

    @ViewBuilder private func page(_ content: Content) -> some View {
        // A day that is over is not planned any more: no plan beside it.
        let planned = content.day >= Day.today()
        // The plan has its sidebar (Mac and iPad) once there is one: until then the tasks have the width, and the title row offers to make it.
        let hasSidebar = !phone && planned && content.plan != nil
        let unplanned = !phone && planned && content.plan == nil
        // Separate (chosen): the events are in the sidebar, not among the tasks.
        let eventsInSidebar = hasSidebar && layout == TodayLayout.separate.rawValue
        // The next task is a card over the list, so the list leaves it out (the combined view keeps it: its row sits beside its block).
        let next = content.day == Day.today() ? NextTask.pick(content.scheduled) : nil
        let canCombine = !phone && planned && CombinedDay.isPlanned(content.plan, day: content.day)
        let combined = canCombine && layout == TodayLayout.combined.rawValue
        // Calm Separate: one list by time (events, blocks and their tasks), with no plan sidebar. The calm iPhone always has that list,
        // with each time as a heading over what is in it.
        let phoneList = calm && phone && planned && CombinedDay.isPlanned(content.plan, day: content.day)
        let oneList = phoneList || (calm && canCombine && !combined)
        let byPlan = combined || oneList
        let sections = Self.agendaSections(Self.without(byPlan ? nil : next, in: content), withEvents: !eventsInSidebar) + Self.waitingSections(content.waiting)
        let list = TaskSections(sections: sections, empty: content.day == Day.today()
            ? "Nothing overdue or due by tomorrow. See Upcoming."
            : "Nothing is planned, due or on your calendar for \(Day.label(content.day)).")
        let sidebar = TodaySidebar(day: content.day, agenda: TodayAgenda(events: content.events, plan: content.plan, problem: content.problem), showEvents: eventsInSidebar, inline: phone)
        // Combined: the tasks and the plan's blocks in two columns, for a day that has a plan (never on the iPhone, which has one column).
        // What follows the combined columns: tomorrow (folded), and the tasks waiting on someone else.
        let later = Self.agendaSections(content, combined: true) + Self.waitingSections(content.waiting)
        VStack(spacing: 0) {
            CapacityBannerLoader(from: content.day, to: content.day == Day.today() ? Day.adding(1, to: content.day) : content.day)
            // The card says the next task; this line is left the meetings. The calm combined view has both in its columns.
            if content.day == Day.today(), !(calm && byPlan) { NextUpLine(events: content.events, tasks: next == nil ? content.scheduled : []) }
            if byPlan {
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        if let next, !calm { NextTaskCard(task: next) }
                        let rows = Self.combinedRows(content, showFreeTime: content.showFreeTime)
                        if oneList { AgendaDayView(rows: rows, day: content.day, headings: phoneList) } else { CombinedDayView(rows: rows, day: content.day, plan: content.plan) }
                        if later.contains(where: { $0.count > 0 }) { TaskSections(sections: later, selectButton: !phoneList) }
                        // The iPhone's title has no room for the plan's buttons.
                        if phoneList { PlanActions(day: content.day, plan: content.plan).padding(16) }
                        if content.day == Day.today() { EndOfDaySection() }
                    }
                }
                .taskKeys()
            } else if phone {
                // One column: the day's plan, then the tasks and events.
                ScrollView { VStack(alignment: .leading, spacing: 0) { if let next { NextTaskCard(task: next) }; if planned { sidebar; Hairline() }; list; if content.day == Day.today() { EndOfDaySection() } } }.taskKeys()
            } else {
                HStack(spacing: 0) {
                    ScrollView { VStack(spacing: 0) { if let next { NextTaskCard(task: next) }; list; if content.day == Day.today() { EndOfDaySection() } } }.taskKeys()
                    if hasSidebar {
                        Hairline()
                        sidebar.frame(width: 320)
                    }
                }
            }
        }
        .onChange(of: canCombine, initial: true) { combinable = canCombine }
        .onChange(of: byPlan, initial: true) { showsCombined = byPlan && calm }
        .onChange(of: byPlan || unplanned, initial: true) { showsPlanInTitle = (byPlan && !phoneList) || unplanned }
        .onChange(of: content.plan, initial: true) { plan = content.plan; planKnown = true }
        .onChange(of: content.capacity, initial: true) { capacity = content.capacity }
    }

    /// The page's content less the task that has its own card.
    static func without(_ task: PMTask?, in content: Content) -> Content {
        var content = content
        content.scheduled.removeAll { $0.id == task?.id }
        return content
    }

    /// The tasks and plan of the day in the combined view: what is late and what is for the day (today also has what is late), beside their blocks.
    static func combinedRows(_ content: Content, today: String = Day.today(), showFreeTime: Bool = false) -> [CombinedRow] {
        let open = content.scheduled.filter { !$0.isWaiting }
        let tasks = open.filter { ($0.scheduledDay ?? "9") == content.day || (content.day == today && ($0.scheduledDay ?? today) < today) }
            .sorted { ($0.scheduledDay ?? "9") < ($1.scheduledDay ?? "9") }
        let blocks = content.plan?.blocks ?? []
        let lunch = content.plan?.days.first { $0.day == content.day }?.lunch
        // On today, what is already over is not free time any more (and the next five minutes are, rounded up).
        let free = showFreeTime && content.plan != nil ? CombinedDay.freeSpans(
            day: content.day, workStart: content.plan?.settings.workStart ?? "09:00", workEnd: content.plan?.settings.workEnd ?? "17:00",
            events: content.events, blocks: blocks, lunch: lunch,
            after: content.day == today ? (Clock.minutes(Day.nowLocal()) + 4) / 5 * 5 : nil) : []
        return CombinedDay.rows(day: content.day, today: today, tasks: tasks, events: content.events, blocks: blocks, lunch: lunch, free: free)
    }

    /// Today: Overdue, Today (its header only below overdue rows, so they read apart) and Tomorrow (folded at first), each with its events among its tasks. Another day: that day alone, and what was finished on it.
    /// `combined`: only what the combined view does not draw itself (tomorrow, on today).
    /// `withEvents` off (Separate: the sidebar lists them): the tasks alone.
    static func agendaSections(_ content: Content, today: String = Day.today(), combined: Bool = false, withEvents: Bool = true) -> [TaskSection] {
        let open = content.scheduled.filter { !$0.isWaiting }.sorted { ($0.scheduledDay ?? "9") < ($1.scheduledDay ?? "9") }
        let times = DayAgenda.plannedTimes(content.plan)
        func entries(_ day: String, _ tasks: [PMTask]) -> [AgendaEntry] {
            DayAgenda.entries(day: day, today: today, tasks: tasks, events: withEvents ? content.events.filter { $0.days.contains(day) } : [], times: times)
        }
        // Until 6am yesterday is not late yet: its tasks are still listed with today's.
        let lateBefore = Day.lateBefore(today: today)
        func section(_ title: String, _ day: String, headerless: Bool = false, folded: Bool = false) -> TaskSection {
            let listed = open.filter { task in task.scheduledDay == day || (day == today && task.scheduledDay.map { $0 >= lateBefore && $0 < today } == true) }
            return TaskSection(title: title, tasks: [], day: day, entries: entries(day, listed), headerless: headerless, foldedAtStart: folded)
        }
        if combined { return content.day == today ? [section("Tomorrow", Day.adding(1, to: today), folded: true)] : [] }
        if content.day == today {
            let late = open.filter { ($0.scheduledDay ?? today) < lateBefore }
            var tomorrow = section("Tomorrow", Day.adding(1, to: today), folded: true)
            tomorrow.keepsEmpty = true
            return [TaskSection(title: "Overdue", tasks: [], limit: 5, entries: DayAgenda.entries(day: today, today: today, tasks: late, events: []), header: .moveOverdue),
                    section("Today", today, headerless: late.isEmpty), tomorrow]
        }
        return [section(Day.relative(content.day, today: today) == Day.short(content.day) ? Day.label(content.day) : Day.relative(content.day, today: today), content.day, headerless: true),
                TaskSection(title: "Completed", tasks: content.completed, icon: "circle-check")]
    }

    /// The Overdue, Today and Tomorrow sections of the upcoming buckets. A waiting task is not worked on, so it is listed under Waiting instead.
    static func sections(_ tasks: [PMTask], today: String = Day.today()) -> [TaskSection] {
        UpcomingScreen.buckets(tasks.filter { !$0.isWaiting }, today: today).filter { ["Overdue", "Today", "Tomorrow"].contains($0.title) }
    }

    /// The tasks waiting on someone else: those to follow up with now first, then the rest, the longest waiting first.
    static func waitingSections(_ tasks: [PMTask], today: String = Day.today()) -> [TaskSection] {
        let waiting = tasks.filter { $0.isWaiting && !$0.isSnoozed }
        let due = waiting.filter { $0.followUpDue(today: today) }.sorted { ($0.followUpOn ?? "") < ($1.followUpOn ?? "") }
        let rest = waiting.filter { !$0.followUpDue(today: today) }.sorted { ($0.holdSince ?? "") < ($1.holdSince ?? "") }
        return [TaskSection(title: "Follow up", tasks: due, icon: "hourglass"), TaskSection(title: "Waiting", tasks: rest, icon: "hourglass")]
    }
}

/// The next meeting or task, with the button for it.
struct NextUpLine: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var events: [CalendarEvent]
    var tasks: [PMTask]

    var body: some View {
        TimelineView(.everyMinute) { context in
            let parts = Calendar.current.dateComponents([.hour, .minute], from: context.date)
            if let next = NextUp.pick(events: events, tasks: tasks, today: Day.today(now: context.date), now: (parts.hour ?? 0) * 60 + (parts.minute ?? 0)) {
                HStack(spacing: 10) {
                    switch next {
                    case .meeting(let event):
                        line("calendar-days", "\(Clock.label(event.startLocal))  \(event.title)")
                        if let link = event.videoUrl.flatMap(URL.init(string:)) {
                            Button { Platform.open(link) } label: { Label("Join", icon: "video") }.buttonStyle(.quiet)
                        }
                    case .task(let task):
                        Button { router.select(task) } label: { line("circle-dot", task.title) }.buttonStyle(.hover)
                        Button { Task { await session.launch(task: task) } } label: { Label("Start", icon: "rocket") }.buttonStyle(.quiet)
                    }
                }
                .padding(.horizontal, Theme.listInset).padding(.vertical, 8)
                .overlay(alignment: .bottom) { Hairline() }
            }
        }
    }

    private func line(_ icon: String, _ title: String) -> some View {
        HStack(spacing: 8) {
            Text("Next").font(Theme.small).foregroundStyle(Theme.tertiary)
            Lucide(icon, size: 14).foregroundStyle(Theme.accent)
            Text(title).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(2).multilineTextAlignment(.leading)
            Spacer(minLength: 0)
        }
    }
}

// MARK: In Progress

struct InProgressScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    /// Active projects start folded: the page is about what is in progress.
    @State private var projectsFolded = true

    var body: some View {
        Loaded(load: { session in try await session.get("/overview") as Overview }) { overview, _ in
            VStack(spacing: 0) {
                PageTitle("In Progress").syncToolbar()
                Hairline()
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        if let host = overview.agent.standingBy {
                            Text("Your Mac is offline. \(host) runs AI work only.").font(Theme.small).foregroundStyle(Theme.secondary).padding(.horizontal, 20).padding(.top, 12)
                        } else if !overview.agent.online {
                            Text("The Mac helper is not running, so launches will wait. Run `pm agent install` on this Mac.").font(Theme.small).foregroundStyle(Theme.secondary).padding(.horizontal, 20).padding(.top, 12)
                        }
                        TodayPlanCard().padding(.horizontal, 20).padding(.vertical, 12)
                        // Snoozed tasks still asleep sit in a group of their own, the soonest to wake first.
                        let sleeping = Dictionary((overview.focus + overview.active).filter(\.isAsleep).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first }).values.sorted(by: PMTask.wakesSooner)
                        TaskSections(sections: [
                            TaskSection(title: "Agents", tasks: (overview.agents ?? []).sorted { ($0.threadStatus == "needs_you" ? 0 : 1) < ($1.threadStatus == "needs_you" ? 0 : 1) }, icon: "bot"),
                            TaskSection(title: "Focus", tasks: overview.focus.filter { !$0.isAsleep }, icon: "target"),
                            TaskSection(title: "In progress", tasks: overview.active.filter { !$0.focus && !$0.isAsleep }, icon: "circle-dot"),
                            TaskSection(title: "Sleeping", tasks: sleeping, icon: "moon")
                        ], empty: "Nothing in progress. Focus a task to pin it here.")
                        if !overview.projects.isEmpty {
                            VStack(spacing: 0) {
                                GroupHeader(title: "Active projects", icon: "folder-kanban", collapsed: $projectsFolded)
                                if !projectsFolded {
                                    ForEach(overview.projects) { project in
                                        ProjectRow(project: project).onTapGesture { router.open(.project("\(project.clientSlug ?? "")/\(project.slug)")) }
                                        Hairline()
                                    }
                                }
                            }
                            .listCard()
                        }
                    }
                }
                .taskKeys()
            }
        }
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
            .background(Theme.raised, in: RoundedRectangle(cornerRadius: Theme.radiusMedium))
        }
        .frame(minHeight: 0)
    }
}

// MARK: Tasks

struct TasksScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @State private var filters = TaskFilters()
    @State private var clients: [Client] = []
    @State private var assignees: [TaskAssignee] = []
    @State private var naming = false
    /// The filter just picked from the Filter menu: it shows, with its list open, before it has a value.
    @State private var adding: String?
    /// The name being typed, to save a view or to rename one.
    @State private var viewName = ""
    @State private var renaming = false
    @FocusState private var searching: Bool
    /// The view whose filters are on screen, as last read.
    @State private var shownView: SavedTaskView?
    /// The tasks the list shows now, as the list reports them: what select mode ticks, and whether there is more than one to select.
    @State private var listed: [PMTask] = []
    @Environment(\.brandCalm) private var calm
    /// The calm page's usual order: by due date, or by client.
    @AppStorage("tasks.group") private var group = "due"
    /// The calm page's filter row, asked for from the Filter menu (it also shows once a filter is set).
    @State private var showsFilters = false

    /// The calm page has the sort and the filter menu in its header, and the filter row only when it is in use.
    private var headerFilters: Bool { calm }

    private var showsFilterRow: Bool { !headerFilters || showsFilters || adding != nil || filters.count > 0 || !filters.query.isEmpty }

    private var sortName: String {
        ["due": "Due", "updated": "Updated", "priority": "Priority", "title": "Title"][filters.sort] ?? (group == "due" ? "Due" : "Client")
    }

    private var headerControls: some View {
        HStack(spacing: 18) {
            sweepButton
            #if os(macOS)
            Menu {
                sortChoices
            } label: {
                HStack(spacing: 6) { Text(sortName); Lucide("chevron-down", size: 13) }.font(BrandFont.sized(14)).foregroundStyle(Theme.secondary).contentShape(Rectangle())
            }
            .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).menuIcons().fixedSize()
            .accessibilityLabel("Sort: \(sortName)").help("Sort")
            #endif
            Menu {
                // The iPhone's title has no room for a sort beside it.
                #if !os(macOS)
                Menu { sortChoices } label: { Label("Sort", icon: "arrow-up-down") }
                #endif
                Section {
                    Button("Search", icon: "search") { showsFilters = true; Task { searching = true } }
                    Button("State", icon: "circle-dot") { showsFilters = true }
                    ForEach(filterChoices.filter { !$0.set && $0.key != "sort" }, id: \.key) { choice in
                        Button(choice.title, icon: choice.icon) { adding = choice.key }
                    }
                }
                Section {
                    Button("Focus only", icon: filters.focusOnly ? "check" : "target") { filters.focusOnly.toggle() }
                    Button("Stale only", icon: filters.staleOnly ? "check" : "hourglass") { filters.staleOnly.toggle() }
                    Button("Unplanned only", icon: filters.unplanned ? "check" : "calendar-off") { filters.unplanned.toggle() }
                }
                if listed.filter({ !$0.isDone }).count > 1 {
                    Section { Button(session.bulk.selecting ? "Stop selecting" : "Select", icon: "square-check") { if session.bulk.selecting { session.bulk.stop() } else { session.bulk.begin(listed) } } }
                }
            } label: {
                Lucide("list-filter", size: 16).foregroundStyle(filters.count > 0 ? Theme.accent : Theme.secondary).contentShape(Rectangle())
            }
            .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).menuIcons().fixedSize()
            .accessibilityLabel("Filter").help("Filter")
        }
    }

    @ViewBuilder private var sortChoices: some View {
        sortButton("Due", on: sortName == "Due") { group = "due"; filters.sort = "usual" }
        sortButton("Client", on: sortName == "Client") { group = "client"; filters.sort = "usual" }
        sortButton("Updated", on: filters.sort == "updated") { filters.sort = "updated" }
        sortButton("Priority", on: filters.sort == "priority") { filters.sort = "priority" }
        sortButton("Title", on: filters.sort == "title") { filters.sort = "title" }
    }

    private func sortButton(_ title: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(title, icon: on ? "check" : "arrow-up-down", action: action)
    }

    private var statePicker: some View {
        RichMenuPicker(selection: $filters.state, label: "State", options: [
            .init("open", "Open", mark: .symbol("circle")), .init("active", "In progress", mark: .symbol("circle-dot", Theme.accent)),
            .init("waiting", "Waiting", mark: .symbol("hourglass", Theme.secondary)), .init("snoozed", "Snoozed", mark: .symbol("moon", Theme.accent)), .init("in_review", "In review", mark: .symbol("eye", Theme.accent)),
            .init("done", "Closed", mark: .symbol("circle-check", Theme.success)),
            .init("completed", "Completed", mark: .symbol("circle-check", Theme.success)),
            .init("not_planned", "Not planned", mark: .symbol("circle-x", Theme.secondary)), .init("all", "All", mark: .symbol("layers"))
        ]).fixedSize()
    }

    private var sourcePicker: some View {
        RichMenuPicker(selection: $filters.source, label: "Source", options: [
            .init("all", "Every source", mark: .symbol("layers")), .init("pm", "pm", mark: .source("pm")),
            .init("github", "GitHub", mark: .source("github")), .init("clickup", "ClickUp", mark: .source("clickup")),
            .init("linear", "Linear", mark: .source("linear")), .init("jira", "Jira", mark: .source("jira")),
            .init("bitbucket", "Bitbucket", mark: .source("bitbucket"))
        ]).opening(adding == "source") { adding = nil }.fixedSize()
    }

    private var clientPicker: some View {
        RichMenuPicker(selection: $filters.client, label: "Client", options: [.init("all", "Every client", mark: .symbol("users"))]
                       + clients.map { .init($0.slug, $0.name, mark: .color(Color(hex: $0.color))) }).opening(adding == "client") { adding = nil }.fixedSize()
    }

    private var projectPicker: some View {
        // A client's own projects once one is chosen.
        let projects = session.projects.filter { filters.client == "all" || $0.clientSlug == filters.client }
        return RichMenuPicker(selection: $filters.project, label: "Project", options: [.init("all", "Every project", mark: .symbol("folder-kanban"))]
                              + projects.map { .init(String($0.id), $0.name, detail: filters.client == "all" ? $0.clientName : nil, mark: .color(Color(hex: $0.clientColor))) }).opening(adding == "project") { adding = nil }.fixedSize()
    }

    private var duePicker: some View {
        RichMenuPicker(selection: $filters.due, label: "Due date", options: [
            .init("all", "Any due date", mark: .symbol("calendar-clock")), .init("overdue", "Overdue", mark: .symbol("calendar-x", Theme.danger)),
            .init("today", "Due today", mark: .symbol("calendar-check")), .init("week", "Due this week", mark: .symbol("calendar-range")),
            .init("none", "No due date", mark: .symbol("calendar-off"))
        ]).opening(adding == "due") { adding = nil }.fixedSize()
    }

    private var priorityPicker: some View {
        RichMenuPicker(selection: $filters.priority, label: "Priority", options: [
            .init("all", "Any priority", mark: .symbol("signal-high")), .init("urgent", "Urgent", mark: .symbol("siren", Theme.danger)),
            .init("high", "High", mark: .symbol("signal-high", Theme.inProgress)), .init("medium", "Medium", mark: .symbol("signal-medium")),
            .init("low", "Low", mark: .symbol("signal-low")), .init("none", "No priority", mark: .symbol("signal-zero", Theme.tertiary))
        ]).opening(adding == "priority") { adding = nil }.fixedSize()
    }

    private var assigneePicker: some View {
        // The one chosen stays in the list even when nobody has open tasks for them now (a saved view can name them).
        var names = assignees.map(\.name)
        if filters.assignee != "all", filters.assignee != "none", !names.contains(filters.assignee) { names.insert(filters.assignee, at: 0) }
        return RichMenuPicker(selection: $filters.assignee, label: "Assignee", options: [.init("all", "Anyone", mark: .symbol("user-round")), .init("none", "Unassigned", mark: .symbol("user-round-x"))]
                              + names.map { .init($0, $0, mark: .symbol("user-round")) }).opening(adding == "assignee") { adding = nil }.fixedSize()
    }

    private var sortPicker: some View {
        RichMenuPicker(selection: $filters.sort, label: "Sort", options: [
            .init("usual", "Usual order", mark: .symbol("arrow-up-down")), .init("due", "By due date", mark: .symbol("calendar-clock")),
            .init("updated", "By last updated", mark: .symbol("clock")), .init("priority", "By priority", mark: .symbol("signal-high")),
            .init("title", "By title", mark: .symbol("arrow-down-a-z"))
        ]).opening(adding == "sort") { adding = nil }.fixedSize()
    }

    /// The view whose page this is, if any.
    private var currentView: SavedTaskView? { session.savedViews.first { $0.id == router.taskViewID } }

    /// A view's page hides, renames and deletes it; Tasks itself lists the views, and once something is set, saves it as one.
    @ViewBuilder private var viewActions: some View {
        if let view = currentView {
            Menu {
                Section {
                    Button("All views", icon: "bookmark") { router.push(.taskViews) }
                }
                TaskViewMenuItems(view: view) { viewName = view.name; renaming = true }
            } label: {
                Lucide("ellipsis", size: 16)
                    #if !os(macOS)
                    .frame(width: Theme.touchHeight, height: Theme.touchHeight).contentShape(Rectangle())
                    #endif
            }
            .menuIcons()
            .accessibilityLabel("View actions")
            .help("Hide, rename or delete this view")
        } else {
            if filters.isSet {
                Button { viewName = ""; naming = true } label: { Label("Save view", icon: "bookmark-plus") }
                    .help("Save these filters and sort as a view")
            }
            if !session.savedViews.isEmpty {
                Button { router.push(.taskViews) } label: { Label("Views", icon: "bookmark") }
                    .help("All saved views")
            }
        }
    }

    /// Puts the page's view on screen: its filters when it is opened or changed elsewhere, and none once it is left or deleted.
    private func followView() {
        let view = currentView
        if let view {
            if view.id != shownView?.id || view.filters != shownView?.filters { filters = TaskFilters(saved: view.filters) }
        } else if router.taskViewID != nil {
            // Not read yet, or deleted while it was open.
            guard shownView != nil else { return }
            router.taskViewID = nil
            filters = TaskFilters()
        } else if let shownView, filters.matches(shownView) {
            filters = TaskFilters()
        }
        shownView = view
    }

    /// Changing a filter on a view's page goes back to Tasks with those filters, as on the web.
    private func leaveViewIfChanged() {
        guard let shownView, shownView.id == router.taskViewID, !filters.matches(shownView) else { return }
        self.shownView = nil
        router.taskViewID = nil
    }

    /// Saves what is showing under the name (a name already used is replaced, as on the web).
    private func saveView() async {
        let name = viewName.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        guard !name.isEmpty else { return }
        var views = session.savedViews
        if let same = views.firstIndex(where: { $0.name.lowercased() == name.lowercased() }) {
            views[same].name = name
            views[same].filters = filters.saved
        } else {
            views.append(SavedTaskView(id: "", name: name, filters: filters.saved))
        }
        guard await session.saveViews(views) else { return }
        session.show(.success, "Saved \(name)")
        if let kept = session.savedViews.first(where: { $0.name == name }) { router.showView(kept.id) }
    }

    /// "Waiting on Others" opens this page on a state.
    private func takeRequested() {
        if let client = router.tasksClient {
            filters = TaskFilters()
            filters.client = client
            router.tasksClient = nil
        }
        guard let requested = router.tasksState else { return }
        filters.state = requested
        router.tasksState = nil
    }

    private func renameView() async {
        let name = viewName.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        guard !name.isEmpty, let id = router.taskViewID else { return }
        _ = await session.renameView(id, to: name)
    }

    private func loadChoices() async {
        async let found: [Client]? = try? session.get("/clients")
        async let people: [TaskAssignee]? = try? session.get("/tasks/assignees")
        clients = await found ?? clients
        assignees = await people ?? assignees
    }

    /// The filters, as chips of the `FilterBar`: the search, the state, then only the ones that are set (or being chosen), the Filter menu with
    /// the rest.
    @ViewBuilder private var chips: some View {
        SearchField("Search", text: $filters.query, focus: $searching).frame(width: 200)
            .findShortcut($searching)
            .onKeyPress(.escape) { filters.query = ""; searching = false; return .handled }
        statePicker
        if shows("source", set: filters.source != "all") { sourcePicker }
        if shows("client", set: filters.client != "all") { clientPicker }
        if shows("project", set: filters.project != "all") { projectPicker }
        if shows("due", set: filters.due != "all") { duePicker }
        if shows("priority", set: filters.priority != "all") { priorityPicker }
        if shows("assignee", set: filters.assignee != "all") { assigneePicker }
        if !headerFilters, shows("sort", set: filters.sort != "usual") { sortPicker }
        if filters.focusOnly {
            OptionChip(title: "Focus", icon: "target", on: true, label: "Focus tasks only") { filters.focusOnly = false }.help("Remove: focus tasks only")
        }
        if filters.staleOnly {
            OptionChip(title: "Stale", icon: "hourglass", on: true, label: "Stale tasks only") { filters.staleOnly = false }.help("Remove: stale tasks only")
        }
        if filters.unplanned {
            OptionChip(title: "Unplanned", icon: "calendar-off", on: true, label: "Unplanned tasks only") { filters.unplanned = false }.help("Remove: unplanned tasks only")
        }
        if !headerFilters { filterMenu }
    }

    private func shows(_ filter: String, set: Bool) -> Bool { set || adding == filter }

    private var filterChoices: [(key: String, title: String, icon: String, set: Bool)] {
        [
            ("source", "Source", "layers", filters.source != "all"), ("client", "Client", "users", filters.client != "all"),
            ("project", "Project", "folder-kanban", filters.project != "all"), ("due", "Due date", "calendar-clock", filters.due != "all"),
            ("priority", "Priority", "signal-high", filters.priority != "all"), ("assignee", "Assignee", "user-round", filters.assignee != "all"),
            ("sort", "Sort", "arrow-up-down", filters.sort != "usual")
        ]
    }

    private var filterMenu: some View {
        SeferUI.FilterMenu(filters: filterChoices.filter { !$0.set }.map { choice in .init(choice.title, icon: choice.icon) { adding = choice.key } }, toggles: [
            .init("Focus only", icon: "target", isOn: filters.focusOnly) { filters.focusOnly.toggle() },
            .init("Stale only", icon: "hourglass", isOn: filters.staleOnly) { filters.staleOnly.toggle() },
            .init("Unplanned only", icon: "calendar-off", isOn: filters.unplanned) { filters.unplanned.toggle() }
        ])
    }

    /// One row, the `FilterBar`: Select at the left and every filter at the right. When the filters do not fit beside it (a phone, a narrow window) they scroll sideways instead.
    private var filterRow: some View {
        FilterBar(isActive: filters.isSet || headerFilters, overflow: .scroll, onClear: { filters = TaskFilters(); showsFilters = false }) {
            if listed.filter({ !$0.isDone }).count > 1 {
                SelectModeButton(on: session.bulk.selecting) { if session.bulk.selecting { session.bulk.stop() } else { session.bulk.begin(listed) } }
            }
        } chips: { chips }
    }

    /// On the waiting view: the Waiting-on sweep.
    @ViewBuilder private var sweepButton: some View {
        if filters.state == "waiting" {
            Button { router.show(.waitingSweep) } label: { Label("Sweep follow-ups", icon: "hourglass") }
                .buttonStyle(.quiet).help("Go through the follow-ups that are due, one at a time")
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            // The title, then one row of filters: the search, state, source and the rest are all in it, on the Mac, the iPad and the iPhone.
            #if os(macOS)
            PageTitle(title: currentView?.name ?? "Tasks") {
                if calm { headerControls } else { sweepButton }
                if currentView != nil || filters.isSet || !session.savedViews.isEmpty { viewActions }
            }
            #else
            PageTitle(title: currentView?.name ?? "Tasks") {
                if calm { headerControls } else { sweepButton }
                viewActions
            }
            #endif
            if !calm { Hairline() }
            if showsFilterRow {
                filterRow
                Hairline()
            }
            TaskQuery(filters: filters, byDue: headerFilters && (filters.sort == "due" || (filters.sort == "usual" && group == "due")), listed: $listed)
        }
        .background {
            if !showsFilterRow {
                Button("") { showsFilters = true; Task { searching = true } }.keyboardShortcut("f", modifiers: .command)
                    .opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
            }
        }
        .task(id: session.revision) { await loadChoices() }
        .onAppear { followView(); takeRequested() }
        .onChange(of: router.taskViewID) { followView() }
        .onChange(of: router.taskViewRequests) { followView() }
        .onChange(of: session.savedViews) { followView() }
        .onChange(of: router.tasksState) { takeRequested() }
        .onChange(of: router.tasksClient) { takeRequested() }
        .onChange(of: filters) { listed = []; leaveViewIfChanged() }
        .onChange(of: filters, initial: true) {
            router.tasksContext = (filters.client == "all" ? nil : filters.client, Int(filters.project))
        }
        .alert("Save view", isPresented: $naming) {
            TextField("Name", text: $viewName)
            Button("Save") { Task { await saveView() } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("An existing name is replaced.")
        }
        .alert("Rename view", isPresented: $renaming) {
            TextField("Name", text: $viewName)
            Button("Save") { Task { await renameView() } }
            Button("Cancel", role: .cancel) {}
        }
    }
}

private struct TaskQuery: View {
    var filters: TaskFilters
    /// Grouped by the day each is for (the calm Mac page), with project and date columns.
    var byDue = false
    /// Told which tasks are listed once they are, for the Select button in the filter row.
    @Binding var listed: [PMTask]

    private static let sortTitles = ["due": "By due date", "updated": "By last updated", "priority": "By priority", "title": "By title"]

    var body: some View {
        Loaded(load: { [filters] session in
            let found: [PMTask] = try await session.get("/tasks", query: filters.parameters(today: Day.today()))
            return filters.keeping(found)
        }) { tasks, _ in
            let shown = sections(tasks)
            ScrollView {
                // A sort, and stale ones (stalest first, as the server sends them), are listed as the server sends them, not by client.
                TaskSections(sections: shown, showClient: filters.staleOnly || filters.sort != "usual", columns: byDue, empty: filters.staleOnly ? "No stale tasks." : "No tasks match.", selectButton: false, remember: "tasks")
            }
            .taskKeys()
            .onAppear { listed = shown.flatMap(\.allTasks) }
            .onChange(of: tasks.map(\.id)) { listed = shown.flatMap(\.allTasks) }
        }
        .id("\(filters.hashValue) \(byDue)")
    }

    private func sections(_ tasks: [PMTask]) -> [TaskSection] {
        if byDue {
            return DueGroups.groups(tasks, today: Day.today()).map { group in
                TaskSection(title: group.title, tasks: group.tasks, foldedAtStart: group.title == "Later", header: group.title == "Overdue" ? .moveOverdue : nil)
            }
        }
        if filters.sort != "usual" { return [TaskSection(title: Self.sortTitles[filters.sort] ?? "Tasks", tasks: tasks, icon: "arrow-up-down")] }
        if filters.staleOnly { return [TaskSection(title: "Stale", tasks: tasks, icon: "hourglass")] }
        return grouped(tasks)
    }

    /// By client, the ones with something in progress first.
    private func grouped(_ tasks: [PMTask]) -> [TaskSection] {
        Dictionary(grouping: tasks) { $0.clientName ?? "No client" }
            .map { TaskSection(title: $0.key, tasks: $0.value.sorted(by: TaskOrder.urgency), header: $0.value.first?.clientSlug.map { .client($0) }) }
            .sorted { $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending }
    }
}
