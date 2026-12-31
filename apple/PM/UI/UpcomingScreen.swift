import SwiftUI
import SeferUI
import SeferBrand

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
        /// Active projects with a target date (under All): the day a project is due is part of what is coming up.
        var targets: [Project] = []
        /// Tasks finished on each past day of the calendar, by day.
        var completed: [String: [PMTask]] = [:]
        var problems: [String] = []
    }

    @State private var style = Style.list
    @State private var show = Show.all
    @State private var month = String(Day.today().prefix(7))
    @State private var selected = Day.today()
    @Environment(AppRouter.self) private var router
    @Environment(AppSession.self) private var session
    @Environment(\.brandCalm) private var brandCalm
    /// The calm Mac page: the brand's switch, what to show behind a filter button, and the list by day with events beside it.
    private var calm: Bool {
        #if os(macOS)
        brandCalm
        #else
        false
        #endif
    }

    #if os(macOS)
    private var filterMenu: some View {
        Menu {
            Group {
                ForEach(Show.allCases, id: \.self) { choice in
                    Button(choice.rawValue, icon: show == choice ? "check" : choice.icon) { show = choice }
                }
            }
            .menuIcons()
        } label: {
            Lucide("list-filter", size: 16).foregroundStyle(show == .all ? Theme.secondary : Theme.accent).contentShape(Rectangle())
        }
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
        .accessibilityLabel("Show: \(show.rawValue)").help("Show")
    }

    /// List | Calendar, in the middle of the header.
    private var macViewSwitch: AnyView? {
        calm ? AnyView(CalmSegments(selection: $style, options: [(Style.list, "List"), (Style.calendar, "Calendar")])) : nil
    }

    /// The header's trailing end: what is shown, and on the calendar the month's arrows.
    @ViewBuilder private var macActions: some View {
        if calm {
            filterMenu
        } else {
            viewPicker.fixedSize()
            showPicker.fixedSize()
        }
        if style == .calendar {
            let thisMonth = month == String(Day.today().prefix(7)) && selected == Day.today()
            StepControl(previousHelp: "Previous month", nextHelp: "Next month", atToday: thisMonth,
                        previous: { step(-1) }, today: { month = String(Day.today().prefix(7)); selected = Day.today() }, next: { step(1) })
        }
    }
    #endif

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
    /// The month's buttons, under the title on the iPhone and iPad (on the Mac they are in the window's toolbar).
    private var monthButtons: some View {
        HStack(spacing: 8) {
            Button { step(-1) } label: { Lucide("chevron-left") }.buttonStyle(.quiet).help("Previous month").accessibilityLabel("Previous month")
            Button("Today") { month = String(Day.today().prefix(7)); selected = Day.today() }.buttonStyle(.quiet)
                .disabled(month == String(Day.today().prefix(7)) && selected == Day.today())
            Button { step(1) } label: { Lucide("chevron-right") }.buttonStyle(.quiet).help("Next month").accessibilityLabel("Next month")
        }
    }
    #endif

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
                HStack { Spacer(minLength: 0); monthButtons; Spacer(minLength: 0) }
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
            // On the Mac the switches and the calendar's month arrows are in the header.
            #if os(macOS)
            // Calm: the month is beside the title, as Today's date is.
            PageTitle(title: "Upcoming", subtitle: style == .calendar && !calm ? Day.monthLabel(month) : nil,
                      detail: style == .calendar && calm ? Day.monthLabel(month) : nil, centre: macViewSwitch) { macActions }
            #else
            PageTitle("Upcoming", subtitle: style == .calendar ? Day.monthLabel(month) : nil)
            controls
            #endif
            // The calm list's first day has its own line over it.
            HeaderRule()
            if show != .events { CapacityBannerLoader(from: Day.today(), to: Day.adding(27, to: Day.today())) }
            Loaded(load: { session in try await Self.load(session, show: show, style: style, from: from, to: to) }) { content, _ in
                VStack(spacing: 0) {
                    ForEach(content.problems, id: \.self) { Text($0).font(Theme.small).foregroundStyle(Theme.danger).padding(.horizontal, 20).padding(.top, 8).frame(maxWidth: .infinity, alignment: .leading) }
                    if style == .calendar {
                        UpcomingCalendar(tasks: content.tasks, events: content.events, targets: content.targets, completed: content.completed, month: month, selected: $selected, show: show)
                    } else {
                        ScrollView {
                            TaskSections(sections: Self.buckets(content.tasks, events: content.events, targets: content.targets), dated: calm, empty: show.nothing, selectButton: !calm)
                                .padding(.top, calm ? 8 : 0)
                        }
                            .scrollColumn(inset: 24)
                        .taskKeys()
                    }
                }
            }
            // Another filter, or another month (which needs other events), reads the page again.
            .id("\(show.rawValue)-\(style.rawValue)-\(style == .calendar ? month : "")")
        }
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
        // A server that does not know target dates sends projects without them, and one that cannot be read leaves them out.
        if show == .all {
            let projects: [Project]? = try? await session.get("/projects", query: ["status": "active"])
            content.targets = (projects ?? []).filter { $0.targetDate != nil }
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

    /// Overdue, today, tomorrow, each day of the week after by name, next week, later (weeks start on Monday), then what is snoozed, folded. Each event is under the first of
    /// its days that is not past (one still going on today is today's); one that is over is not overdue, and is not listed. Each group
    /// that is one day takes a dropped task and offers a new one.
    static func buckets(_ tasks: [PMTask], events: [CalendarEvent] = [], targets: [Project] = [], today: String = Day.today()) -> [TaskSection] {
        let tomorrow = Day.adding(1, to: today)
        let week = (2...7).map { Day.adding($0, to: today) }
        let endOfWeek = Day.adding(6, to: Day.monday(of: today))
        let endOfNextWeek = Day.adding(7, to: endOfWeek)
        let names = Dictionary(uniqueKeysWithValues: week.map { ($0, Day.weekday($0)) })
        let late = Day.lateBefore(today: today)
        func name(_ day: String) -> String {
            day < late ? "Overdue" : day <= today ? "Today" : day == tomorrow ? "Tomorrow" : names[day] ?? (day <= endOfNextWeek ? "Next week" : "Later")
        }
        var lists: [String: [PMTask]] = [:]
        var snoozed: [PMTask] = []
        for task in tasks {
            guard let day = task.scheduledDay else { continue }
            if task.asleep(on: today) { snoozed.append(task) } else { lists[name(day), default: []].append(task) }
        }
        var eventLists: [String: [EventEntry]] = [:]
        for event in events {
            guard let day = event.days.first(where: { $0 >= today }) else { continue }
            eventLists[name(day), default: []].append(EventEntry(event: event, day: day))
        }
        var targetLists: [String: [Project]] = [:]
        for project in targets {
            guard let day = project.targetDate else { continue }
            targetLists[name(day), default: []].append(project)
        }
        var days = ["Today": today, "Tomorrow": tomorrow]
        for (day, name) in names { days[name] = day }
        var sections = (["Overdue", "Today", "Tomorrow"] + week.map { Day.weekday($0) } + ["Next week", "Later"]).map { name in
            TaskSection(title: name, tasks: (lists[name] ?? []).sorted { ($0.scheduledDay ?? "") < ($1.scheduledDay ?? "") },
                        day: days[name], limit: name == "Overdue" ? 5 : nil,
                        events: (eventLists[name] ?? []).sorted { $0.day < $1.day },
                        targets: (targetLists[name] ?? []).sorted { ($0.targetDate ?? "") < ($1.targetDate ?? "") },
                        header: name == "Overdue" ? .moveOverdue : days[name].map { .add(day: $0) })
        }
        sections.append(TaskSection(title: "Snoozed", tasks: snoozed.sorted(by: PMTask.wakesSooner), icon: "moon", foldedAtStart: true))
        return sections
    }
}

extension UpcomingScreen.Show {
    var icon: String {
        switch self {
        case .all: "layers"
        case .tasks: "list-todo"
        case .events: "calendar-days"
        }
    }

    /// What the list says when there is nothing to show.
    var nothing: String {
        switch self {
        case .all: "Nothing scheduled. Plan a task or set a due date."
        case .tasks: "No tasks scheduled. Plan a task or set a due date."
        case .events: "No events in the next \(UpcomingScreen.eventDaysAhead) days on the calendars you use."
        }
    }
}
