import SwiftUI

/// Start of Week, the same as the web app's page: the week ahead (each day, its events, what is due and how full it is), the decisions (what
/// is behind, follow-ups waiting for you, tasks with a plan and no due date, retainers that need a look) and the planner, which the last step
/// opens for the week. It only reads; each change is made where the task already has its own control.
struct StartOfWeekScreen: View {
    @Environment(AppSession.self) private var session
    @State private var week: String?

    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: "Start of Week") {
                HStack(spacing: 6) {
                    Button { move(-7) } label: { Lucide("chevron-left", size: 14) }.buttonStyle(.quiet).accessibilityLabel("Previous week")
                    Button { move(7) } label: { Lucide("chevron-right", size: 14) }.buttonStyle(.quiet).accessibilityLabel("Next week")
                    Button { Task { await copy() } } label: { Label("Copy", icon: "clipboard").labelStyle(.titleAndIcon) }.buttonStyle(.quiet)
                }
            }
            Hairline()
            Loaded(load: { session in try await session.get("/workflows/start-of-week", query: week.map { ["week": $0] } ?? [:]) as WeekKickoff }) { kickoff, _ in
                ScrollView { StartOfWeekContent(kickoff: kickoff).id(kickoff.week.start) }
            }
            .id(week ?? "now")
        }
    }

    private func move(_ days: Int) {
        Task {
            let current: WeekKickoff? = try? await session.get("/workflows/start-of-week", query: week.map { ["week": $0] } ?? [:])
            if let start = week ?? current?.week.start { week = Day.adding(days, to: start) }
        }
    }

    private func copy() async {
        do {
            let kickoff: WeekKickoff = try await session.get("/workflows/start-of-week", query: week.map { ["week": $0] } ?? [:])
            Pasteboard.copy(kickoff.markdown)
            session.show(.success, "Copied the week")
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// The three steps (drawn on its own by the snapshot test, since a snapshot does not draw a scroll view).
struct StartOfWeekContent: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var kickoff: WeekKickoff
    @State private var step = "ahead"
    @State private var reached = "ahead"
    @State private var retainers: [RetainerItem]?
    @State private var days: [Int: Date] = [:]
    @State private var gone: Set<Int> = []
    @State private var problems: [Int: String] = [:]

    private let steps = [WorkflowStep(id: "ahead", title: "The week ahead"), WorkflowStep(id: "decide", title: "Decisions"), WorkflowStep(id: "plan", title: "Plan the week")]

    private var events: [CalendarEvent] { kickoff.events.filter { !$0.allDay } }
    private var needRetainers: [RetainerItem] { (retainers ?? []).filter { $0.retainer.available && ($0.warning != nil || $0.retainer.over == true || $0.retainer.pace == "behind") } }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("\(Day.label(kickoff.week.start)) to \(Day.label(kickoff.week.end)). Look at the week before you plan it; the planner opens at the end.")
                .font(Theme.body).foregroundStyle(Theme.secondary)
            WorkflowStepper(steps: steps, current: step, reached: reached) { step = $0 }
            switch step {
            case "ahead": ahead
            case "decide": decide
            default: plan
            }
            WorkflowNav(steps: steps, current: $step, reached: $reached) {
                Button { router.openPlan(kind: "week", date: kickoff.week.start) } label: {
                    Label(kickoff.plan == nil ? "Plan the week" : "Open the week's plan", icon: "calendar-clock").labelStyle(.titleAndIcon)
                }
                .buttonStyle(.prominent)
            }
        }
        .padding(20)
        .task { retainers = (try? await session.get("/retainers") as RetainerOverview)?.items }
    }

    private func heading(_ title: String, _ count: Int? = nil) -> some View {
        HStack(spacing: 6) {
            Text(title).font(Theme.heading).foregroundStyle(Theme.primary)
            if let count { Text("\(count)").font(Theme.small).foregroundStyle(Theme.secondary) }
        }
    }

    // MARK: Steps

    private var ahead: some View {
        VStack(alignment: .leading, spacing: 14) {
            FlowLayout(spacing: 8) {
                ForEach(kickoff.days) { day in dayCard(day) }
            }
            CapacityBanner(warnings: kickoff.capacity.warnings)
                .clipShape(RoundedRectangle(cornerRadius: 8))
            heading("Meetings and events", events.count)
            if events.isEmpty {
                EmptyNote(text: "Nothing on your calendars this week.")
            } else {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(events.prefix(30)) { event in
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            Text("\(Day.label(event.days.first ?? kickoff.week.start).prefix(3)) \(String(event.startLocal.suffix(5)))").font(Theme.small).foregroundStyle(Theme.secondary).frame(width: 88, alignment: .leading)
                            Text(event.title).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(1)
                        }
                    }
                }
            }
            heading("Due this week", kickoff.due.count)
            TaskSections(sections: [TaskSection(title: "Due this week", tasks: kickoff.due, headerless: true)], empty: "Nothing is due this week.")
        }
    }

    private func dayCard(_ day: WeekKickoff.DayLoad) -> some View {
        let share = day.capacityMinutes == 0 ? 0 : min(1, Double(day.plannedMinutes) / Double(day.capacityMinutes))
        return VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(Day.label(day.day).prefix(3)).font(.system(size: 13, weight: .medium)).foregroundStyle(Theme.primary)
                Spacer(minLength: 8)
                Text(Day.short(day.day)).font(Theme.small).foregroundStyle(Theme.secondary)
            }
            if day.working {
                GeometryReader { proxy in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Theme.hover)
                        Capsule().fill(day.overbooked ? Theme.inProgress : Theme.accent.opacity(0.7)).frame(width: proxy.size.width * share)
                    }
                }
                .frame(height: 6).accessibilityHidden(true)
                Text("\(Clock.duration(day.plannedMinutes)) of \(Clock.duration(day.capacityMinutes))\(day.overbooked ? " · over" : "")").font(Theme.small).foregroundStyle(Theme.secondary)
            } else {
                Text("Day off").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            Text("\(day.events) \(day.events == 1 ? "event" : "events") · \(day.due) due").font(Theme.small).foregroundStyle(Theme.secondary)
        }
        .padding(10).frame(width: 128, alignment: .leading)
        .background(Theme.hover.opacity(0.5), in: RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(day.overbooked ? Theme.inProgress : Theme.divider, lineWidth: 1))
        .opacity(day.working ? 1 : 0.6)
        .accessibilityElement(children: .combine)
    }

    private var decide: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(kickoff.toSettle == 0 ? "Nothing is behind, and nothing is waiting for you." : "\(kickoff.toSettle) \(kickoff.toSettle == 1 ? "thing" : "things") to settle before the week is planned. Each row has its own menu: finish it, snooze it, plan it for a day.")
                .font(Theme.body).foregroundStyle(Theme.secondary)
            heading("Overdue", kickoff.overdue.count)
            TaskSections(sections: [TaskSection(title: "Overdue", tasks: kickoff.overdue, tint: Theme.danger, headerless: true)], empty: "Nothing is overdue.")
            heading("Follow up and replies", kickoff.followUps.count)
            TaskSections(sections: [TaskSection(title: "Follow up", tasks: kickoff.followUps, headerless: true)], empty: "No follow-up is due this week.")
            heading("Planned with no due date", kickoff.noDueDate.filter { !gone.contains($0.id) }.count)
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
                        Text(item.clientName).font(.system(size: 13, weight: .medium))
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
                .padding(10)
                .background(Theme.hover.opacity(0.5), in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.divider, lineWidth: 1))
            }
        }
    }

    private var plan: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(kickoff.plan.map { "A plan for this week exists (\($0.isBooked ? "booked on your calendar" : "a draft, not booked yet")). Open it to look it over, change it or book it." }
                 ?? "The planner makes the week's plan from your calendars and tasks, around the meetings. You approve it, or edit it first; nothing reaches your calendar until you book it.")
                .font(Theme.body).foregroundStyle(Theme.primary).fixedSize(horizontal: false, vertical: true)
            if !kickoff.capacity.warnings.isEmpty {
                Label("\(kickoff.capacity.warnings.count) \(kickoff.capacity.warnings.count == 1 ? "day is" : "days are") still booked past what it holds. The planner works around that, or go back and push the work out.", icon: "triangle-alert")
                    .font(Theme.small).foregroundStyle(Theme.inProgress)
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
