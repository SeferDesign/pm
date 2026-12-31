import SwiftUI
import SeferUI
import SeferBrand

/// Week (SDC-281), the old Start of Week and Weekly Review in one page, by where the week is: a past week shows its review (what was done, what
/// was planned in it and is still open), the current week the look ahead with a "So far" step of its review, and a future week only the look
/// ahead (the week ahead, the decisions and the planner). The same as the web app's Week page. It only reads; each change is made where the
/// task already has its own control.
struct WeekScreen: View {
    @Environment(AppSession.self) private var session
    /// The Monday of the week shown; this week (next from Saturday) until you move.
    @State private var start: String
    @Environment(AppRouter.self) private var router

    /// `week` is any day of the week to open on.
    init(week: String? = nil) {
        _start = State(initialValue: week.map { Day.monday(of: $0) } ?? WeekMode.defaultStart())
    }

    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: "Week", detail: "\(Day.label(start)) to \(Day.label(Day.adding(6, to: start)))") {
                HStack(spacing: 6) {
                    Button { start = Day.adding(-7, to: start) } label: { Lucide("chevron-left", size: 16) }.buttonStyle(.hoverIcon).accessibilityLabel("Previous week")
                    Button { start = Day.adding(7, to: start) } label: { Lucide("chevron-right", size: 16) }.buttonStyle(.hoverIcon).accessibilityLabel("Next week")
                    Button { Task { await copy() } } label: { Label("Copy", icon: "clipboard").labelStyle(.titleAndIcon).font(BrandFont.sized(14)).foregroundStyle(Theme.secondary) }.buttonStyle(.hover)
                }
            }
            HeaderRule()
            Loaded(load: { [start] session in try await WeekData.load(session, start: start) }) { data, _ in
                ScrollView {
                    switch data.mode {
                    case .past:
                        if let review = data.review { ReviewContent(review: review).id(start) }
                    default:
                        if let kickoff = data.kickoff { StartOfWeekContent(kickoff: kickoff, review: data.review).id(start) }
                    }
                }
                    .scrollColumn(inset: 24)
            }
            .id(start)
        }
        // Plan's "Week overview" names the week; taken once.
        .onChange(of: router.weekRequest, initial: true) { _, week in
            guard let week else { return }
            start = Day.monday(of: week)
            router.weekRequest = nil
        }
    }

    private func copy() async {
        do {
            let data = try await WeekData.load(session, start: start)
            Pasteboard.copy(data.markdown)
            session.show(.success, "Copied the week")
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// What the Week page reads for a week: the look ahead (not for a past week) and the review (not for a future one).
nonisolated struct WeekData: Sendable {
    var mode: WeekMode
    var kickoff: WeekKickoff?
    var review: WeeklyReview?

    /// The text Copy puts on the clipboard: the look ahead, then the review, as far as the week has them.
    var markdown: String { [kickoff?.markdown, review?.markdown].compactMap { $0 }.joined(separator: "\n") }

    static func load(_ session: AppSession, start: String, today: String = Day.today()) async throws -> WeekData {
        let mode = WeekMode.of(start: start, today: today)
        let kickoff: WeekKickoff? = mode == .past ? nil : try await session.get("/workflows/start-of-week", query: ["week": start]) as WeekKickoff
        let review: WeeklyReview? = mode == .future ? nil : try await session.get("/review", query: ["week": start, "today": today]) as WeeklyReview
        return WeekData(mode: mode, kickoff: kickoff, review: review)
    }
}

/// The three steps (drawn on its own by the snapshot test, since a snapshot does not draw a scroll view).
struct StartOfWeekContent: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var kickoff: WeekKickoff
    /// The week's review so far: only the current week has this step (a future week has nothing done, a past one is the review page).
    var review: WeeklyReview?
    @State private var step = "ahead"
    @State private var reached = "ahead"
    @State private var retainers: [RetainerItem]?
    @State private var days: [Int: Date] = [:]
    @State private var gone: Set<Int> = []
    @State private var problems: [Int: String] = [:]
    /// The day clicked on, whose contents show under the calendar.
    @State private var opened: String?
    /// What was finished on each day gone by, and what is on each day.
    @State private var done: [String: [PMTask]] = [:]
    @State private var scheduled: [PMTask] = []

    private var steps: [WorkflowStep] {
        [WorkflowStep(id: "ahead", title: "The week ahead")]
            + (review == nil ? [] : [WorkflowStep(id: "sofar", title: "So far")])
            + [WorkflowStep(id: "decide", title: "Decisions"), WorkflowStep(id: "plan", title: "Plan the week")]
    }

    private var needRetainers: [RetainerItem] { (retainers ?? []).filter { $0.retainer.available && ($0.warning != nil || $0.retainer.over == true || $0.retainer.pace == "behind") } }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            // Any step, in any order (⌘← and ⌘→).
            WorkflowStepper(steps: steps, current: step, reached: steps.last?.id ?? step) { step = $0 }
                .background {
                    Group {
                        Button("") { move(-1) }.keyboardShortcut(.leftArrow, modifiers: .command)
                        Button("") { move(1) }.keyboardShortcut(.rightArrow, modifiers: .command)
                    }
                    .opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
                }
            switch step {
            case "ahead": ahead
            case "sofar": if let review { ReviewContent(review: review).padding(.horizontal, -20) }
            case "decide": decide
            default: plan
            }
            WorkflowNav(steps: steps, current: $step, reached: $reached) {
                Button { router.openPlan(kind: "week", date: kickoff.week.start) } label: {
                    Label(kickoff.plan == nil ? "Plan the week" : "Open the week's plan", icon: "calendar-clock").labelStyle(.titleAndIcon)
                }
                .buttonStyle(.prominent).help("Plans around your meetings. Nothing is booked until you approve.")
            }
        }
        .padding(20)
        .task { retainers = (try? await session.get("/retainers") as RetainerOverview)?.items }
        .task(id: session.revision) { await loadDays() }
    }

    private func move(_ offset: Int) {
        let ids = steps.map(\.id)
        guard let at = ids.firstIndex(of: step), ids.indices.contains(at + offset) else { return }
        step = ids[at + offset]
        reached = step
    }

    private func loadDays() async {
        scheduled = (try? await session.get("/tasks", query: ["scheduled": "true", "limit": "500"]) as [PMTask]) ?? scheduled
        let yesterday = Day.adding(-1, to: kickoff.today)
        guard kickoff.week.start <= yesterday else { return }
        let found = try? await session.get("/calendar/completed", query: ["from": kickoff.week.start, "to": min(yesterday, kickoff.week.end)]) as CompletedTasks
        done = found?.days ?? done
    }

    private func heading(_ title: String) -> some View {
        Text(title).font(Theme.heading).foregroundStyle(Theme.primary)
    }

    // MARK: Steps

    private var ahead: some View {
        VStack(alignment: .leading, spacing: 14) {
            calendar
            if let opened { dayDetail(opened) }
            if kickoff.events.isEmpty, let problem = kickoff.problems?.first {
                Text("Nothing on your calendars this week: \(problem)").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            CapacityBanner(warnings: kickoff.capacity.warnings)
                .clipShape(RoundedRectangle(cornerRadius: Theme.radiusMedium))
            heading("Due this week")
            TaskSections(sections: [TaskSection(title: "Due this week", tasks: kickoff.due, headerless: true)], empty: "Nothing is due this week.")
        }
    }

    /// The week as a seven day calendar: a column a day, its heading on top, the day's events under it. On the Mac it is always columns
    /// (SDC-281): a window with the sidebar open can be narrower than the minimum a column asks of the iPad, and stacked days wasted the screen.
    /// Elsewhere, where seven columns do not fit (iPhone), the days run one under another.
    @ViewBuilder private var calendar: some View {
        #if os(macOS)
        columns(minWidth: 0)
        #else
        ViewThatFits(in: .horizontal) {
            columns(minWidth: 104)
            columns(minWidth: 84)
            VStack(alignment: .leading, spacing: 14) {
                ForEach(kickoff.days) { day in dayColumn(day).frame(maxWidth: .infinity) }
            }
        }
        #endif
    }

    private func columns(minWidth: CGFloat) -> some View {
        HStack(alignment: .top, spacing: 8) {
            ForEach(kickoff.days) { day in dayColumn(day).frame(minWidth: minWidth, maxWidth: .infinity) }
        }
    }

    private func dayColumn(_ day: WeekKickoff.DayLoad) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { opened = opened == day.day ? nil : day.day } label: { dayHeading(day) }
                .buttonStyle(.plain)
                .accessibilityHint("Shows what is on this day")
            // A day gone by: what got done.
            ForEach(day.day < kickoff.today ? done[day.day] ?? [] : []) { task in
                Button { router.select(task) } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 5) {
                        Lucide("circle-check", size: 12).foregroundStyle(Theme.success)
                        Text(task.title).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(2).multilineTextAlignment(.leading)
                    }
                }
                .buttonStyle(.plain).accessibilityLabel("Done: \(task.title)")
            }
            ForEach(kickoff.events(on: day.day)) { entry in
                    HStack(spacing: 0) {
                        Rectangle().fill(Color(hex: entry.event.color) ?? Theme.divider).frame(width: 2)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(entry.time).font(Theme.small).monospacedDigit().foregroundStyle(Theme.secondary)
                            Text(entry.event.title).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(3).fixedSize(horizontal: false, vertical: true)
                        }
                        .padding(.horizontal, 8).padding(.vertical, 5)
                        Spacer(minLength: 0)
                    }
                    .background(Theme.hover.opacity(0.5), in: RoundedRectangle(cornerRadius: 4))
                    .clipShape(RoundedRectangle(cornerRadius: 4))
                    .opacity(entry.event.free == true ? 0.6 : 1)
                    .accessibilityElement(children: .combine)
            }
        }
        .contentShape(Rectangle())
        .dayDrop(day.day >= kickoff.today ? day.day : nil)
    }

    /// What is on the day clicked, and the way to its plan.
    private func dayDetail(_ day: String) -> some View {
        let tasks = day < kickoff.today ? done[day] ?? [] : scheduled.filter { $0.scheduledDay == day && !$0.isWaiting }
        return VStack(alignment: .leading, spacing: 0) {
            HStack {
                heading(Day.label(day))
                Spacer()
                if day >= kickoff.today {
                    Button { router.openPlan(kind: "day", date: day) } label: { Label("Open plan", icon: "calendar-clock") }.buttonStyle(.quiet)
                }
                Button { opened = nil } label: { Lucide("x") }.buttonStyle(.quiet).accessibilityLabel("Close")
            }
            ForEach(kickoff.events(on: day)) { entry in
                Text("\(entry.time)  \(entry.event.title)").font(Theme.small).foregroundStyle(Theme.secondary).padding(.vertical, 2)
            }
            TaskSections(sections: [TaskSection(title: "Tasks", tasks: tasks, headerless: true)], empty: day < kickoff.today ? "Nothing was finished." : "Nothing planned or due.", selectButton: false)
        }
    }

    /// The day and how full it is. A day gone by says only which it is.
    private func dayHeading(_ day: WeekKickoff.DayLoad) -> some View {
        let share = day.capacityMinutes == 0 ? 0 : min(1, Double(day.plannedMinutes) / Double(day.capacityMinutes))
        return VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(Day.label(day.day).prefix(3)).font(BrandFont.sized(13, .footnote, weight: .medium)).foregroundStyle(day.day == kickoff.today ? Theme.accent : Theme.primary)
                Spacer(minLength: 8)
                Text(Day.short(day.day)).font(Theme.small).foregroundStyle(Theme.secondary)
            }
            if !day.working {
                Text(day.holiday ?? "Day off").font(Theme.small).foregroundStyle(Theme.secondary)
            } else if day.day >= kickoff.today {
                ProgressBar(value: share, tint: day.overbooked ? Theme.inProgress : Theme.accent.opacity(0.7)).accessibilityHidden(true)
                Text(day.overbooked ? "\(Clock.duration(day.plannedMinutes - day.capacityMinutes)) over" : "\(Clock.duration(day.plannedMinutes)) of \(Clock.duration(day.capacityMinutes))")
                    .font(Theme.small).foregroundStyle(day.overbooked ? Theme.inProgress : Theme.secondary)
            }
        }
        .padding(10).frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.hover.opacity(0.5), in: RoundedRectangle(cornerRadius: Theme.radiusMedium))
        .opacity(day.working ? 1 : 0.6)
        .accessibilityElement(children: .combine)
    }

    private var decide: some View {
        VStack(alignment: .leading, spacing: 14) {
            // The days, to drop what is behind onto.
            calendar
            if kickoff.toSettle == 0 { Text("Nothing is behind or waiting for you.").font(Theme.body).foregroundStyle(Theme.secondary) }
            heading("Overdue")
            TaskSections(sections: [TaskSection(title: "Overdue", tasks: kickoff.overdue, headerless: true)], empty: "Nothing is overdue.")
            heading("Follow up and replies")
            TaskSections(sections: [TaskSection(title: "Follow up", tasks: kickoff.followUps, headerless: true)], empty: "No follow-up is due this week.")
            heading("Planned with no due date")
            noDueDate
            heading("Retainers that need a look")
            if retainers == nil {
                Text("Reading Biz…").font(Theme.small).foregroundStyle(Theme.secondary)
            } else if needRetainers.isEmpty {
                EmptyNote(text: "Every retainer that could be read is on track, or none is set.")
            } else {
                ForEach(needRetainers) { item in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Circle().fill(Color(hex: item.clientColor) ?? Theme.secondary).frame(width: 9, height: 9)
                        Text(item.clientName).font(BrandFont.sized(13, .footnote, weight: .medium))
                        Text(item.retainer.paceLabel).font(Theme.small).foregroundStyle(Theme.inProgress)
                        Text(item.retainer.message ?? "").font(Theme.small).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
    }

    @ViewBuilder private var noDueDate: some View {
        let shown = kickoff.noDueDate.filter { !gone.contains($0.id) }
        if shown.isEmpty {
            EmptyNote(text: kickoff.noDueDate.isEmpty ? "Everything planned or under way has a due date." : "Every one has a due date now.")
        } else {
            ForEach(shown) { task in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(task.title).font(Theme.body).foregroundStyle(Theme.primary)
                            Text([task.clientName, task.projectName].compactMap { $0 }.joined(separator: " / ")).font(Theme.small).foregroundStyle(Theme.secondary)
                        }
                        Spacer(minLength: 8)
                        DatePicker("Due date for \(task.title)", selection: Binding(get: { days[task.id] ?? Self.suggested(task, kickoff.week.end) }, set: { days[task.id] = $0 }), displayedComponents: .date)
                            .labelsHidden()
                        Button("Set due date") { Task { await setDue(task) } }.buttonStyle(.quiet)
                    }
                    if let problem = problems[task.id] { Text(problem).font(Theme.small).foregroundStyle(Theme.danger) }
                }
                .padding(.vertical, 6)
            }
        }
    }

    private var plan: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let plan = kickoff.plan {
                Text(plan.isBooked ? "Booked on your calendar." : "A draft, not booked yet.").font(Theme.body).foregroundStyle(Theme.primary)
            }
        }
    }

    private static func suggested(_ task: PMTask, _ fallback: String) -> Date {
        Day.date(task.plannedFor ?? fallback) ?? .now
    }

    private func setDue(_ task: PMTask) async {
        let chosen = days[task.id] ?? Self.suggested(task, kickoff.week.end)
        do {
            let answer: BatchAnswer = try await session.client().send("POST", "/tasks/batch", body: BatchDue(ids: [task.id], dueDate: Day.string(chosen)))
            if let result = answer.results.first, !result.ok { problems[task.id] = result.error ?? "Could not set it"; return }
            gone.insert(task.id)
            session.show(.success, "Due \(Day.label(Day.string(chosen))): \(task.title)")
            session.didChangeData()
        } catch {
            problems[task.id] = error.localizedDescription
        }
    }
}
