import SwiftUI
import SeferUI
import SeferBrand

/// Today's calendar events and plan, read together for the Today page's sidebar.
nonisolated struct TodayAgenda: Sendable {
    var events: [CalendarEvent] = []
    var plan: Plan?
    /// Why the events could not be read, when they could not.
    var problem: String?
}

/// The Today page's sidebar: the day's plan and the button that plans the day (or plans it again), then the day's schedule: the plan's blocks
/// with the events already on your calendar among them, greyed. The events are also in the page's own list, among the tasks. On the iPhone it is the top of the page instead of a column beside it.
struct TodaySidebar: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    /// The day shown (today, unless the page was moved to another).
    var day: String
    var agenda: TodayAgenda
    /// Whether the events are listed here (Separate), since the page does not list them among its tasks.
    var showEvents = false
    /// True on the iPhone, where it sits at the top of the page's own scroll view instead of being a column with one of its own.
    var inline = false
    @State private var busy = false

    var body: some View {
        TodayAgendaView(agenda: agenda, day: day, showEvents: showEvents, inline: inline, busy: busy, open: open, replan: { plan in Task { await replan(plan) } })
            .background(inline ? Color.clear : Theme.sidebar)
    }

    /// The newest plan for a day that is not discarded, if it has one.
    static func plan(_ session: AppSession, day: String) async throws -> Plan? {
        let listing: [PlanListing] = try await session.get("/plans", query: ["date": day, "kind": "day"])
        guard let newest = listing.filter({ $0.status != "discarded" }).max(by: { $0.id < $1.id }) else { return nil }
        return try await session.get("/plans/\(newest.id)") as Plan
    }

    private func open() { router.openPlan(kind: "day", date: day) }

    private func replan(_ plan: Plan) async {
        busy = true
        defer { busy = false }
        await PlanActions.replan(plan, day: day, session: session, router: router)
    }
}

/// The day's plan as buttons: **Plan my day** with none, **Review plan** and **Re-plan** for one that is proposed, **Open plan** once it is booked
/// or being drafted. Used in the Today page's title row (the combined view) and wherever the plan is listed.
struct PlanActions: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var day: String
    var plan: Plan?
    @State private var busy = false

    var body: some View {
        HStack(spacing: 8) {
            if let plan {
                if plan.isLocked || plan.isDrafting {
                    Button { open() } label: { Label("Open plan", icon: "calendar-clock") }.buttonStyle(.quiet)
                } else {
                    Button { open() } label: { Label("Review plan", icon: "calendar-clock") }.buttonStyle(.prominent)
                    Button { Task { busy = true; await Self.replan(plan, day: day, session: session, router: router); busy = false } } label: { Label(busy ? "Planning…" : "Re-plan", icon: "refresh-cw") }
                        .buttonStyle(.quiet).disabled(busy)
                        .help("Plan the day again from scratch with the same request. Replaces your edits")
                }
            } else {
                Button { open() } label: { Label("Plan my day", icon: "sparkles") }.buttonStyle(.prominent)
            }
        }
    }

    private func open() { router.openPlan(kind: "day", date: day) }

    /// Plans the day again (a booked plan has to be unbooked on the Plan page first), then shows the plan as it is made.
    static func replan(_ plan: Plan, day: String, session: AppSession, router: AppRouter) async {
        do {
            let next: Plan = try await session.client().send("POST", "/plans/\(plan.id)/rerun", body: EngineBody(engine: DevicePlanner.engine))
            DevicePlanner.start(next, session: session)
            session.didChangeData()
            session.show(.progress, "Planning again")
            router.openPlan(kind: "day", date: day)
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// What the sidebar shows for a day: the plan's status and its buttons, then the day's schedule: the plan's blocks and, greyed, your calendar's events.
struct TodayAgendaView: View {
    @Environment(AppRouter.self) private var router
    var agenda: TodayAgenda
    /// The day it is for (today, unless the page was moved).
    var day = Day.today()
    /// Whether to list the day's events here (the page lists them among its tasks, so it does not).
    var showEvents = true
    var inline = false
    var busy = false
    var open: () -> Void
    var replan: (Plan) -> Void

    var body: some View {
        let content = VStack(alignment: .leading, spacing: 0) {
            planBar(agenda.plan)
            Hairline()
            if showEvents { events }
            schedule
        }
        if inline {
            content
        } else {
            ScrollView { content }
        }
    }

    // MARK: Plan

    @ViewBuilder private func planBar(_ plan: Plan?) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(Day.label(day)).font(Theme.heading)
                Text(status(plan)).font(Theme.small).foregroundStyle(Theme.secondary)
            }
            FlowLayout(spacing: 8) {
                if let plan {
                    if plan.isLocked || plan.isDrafting {
                        Button { open() } label: { Label("Open plan", icon: "calendar-clock") }.buttonStyle(.quiet)
                    } else {
                        Button { open() } label: { Label("Review plan", icon: "calendar-clock") }.buttonStyle(.prominent)
                        Button { replan(plan) } label: { Label(busy ? "Planning…" : "Re-plan", icon: "refresh-cw") }
                            .buttonStyle(.quiet).disabled(busy)
                            .help("Plan the day again from scratch with the same request. Replaces your edits")
                    }
                } else {
                    Button { open() } label: { Label("Plan my day", icon: "sparkles") }.buttonStyle(.prominent)
                }
            }
        }
        .padding(14)
    }

    private func status(_ plan: Plan?) -> String { plan?.statusText ?? "Not planned yet" }

    // MARK: Events and blocks

    @ViewBuilder private var events: some View {
        let birthdays = agenda.events.filter(\.isBirthday)
        GroupHeader(title: "Events", count: agenda.events.count - birthdays.count, icon: "calendar-days")
        BirthdayStrip(entries: birthdays.map { EventEntry(event: $0, day: day) })
        if let problem = agenda.problem {
            Text(problem).font(Theme.small).foregroundStyle(Theme.danger).padding(.horizontal, 14).padding(.vertical, 8)
        }
        if agenda.events.isEmpty, agenda.problem == nil {
            Text("Nothing on your calendars today.").font(Theme.small).foregroundStyle(Theme.secondary).padding(.horizontal, 14).padding(.vertical, 10)
        }
        ForEach(agenda.events.filter { !$0.isBirthday }) { event in
            EventRow(entry: EventEntry(event: event, day: day))
            Hairline()
        }
    }

    /// The plan's blocks (not while the AI is still drafting them) and the calendar's events, by time. Events are greyed and do nothing when tapped: they are
    /// what the plan is made around, and pm only reads them.
    @ViewBuilder private var schedule: some View {
        let blocks = agenda.plan.map { $0.isDrafting ? [] : $0.blocks } ?? []
        let rows = TodaySchedule.rows(blocks: blocks, events: agenda.events, day: day)
        if !rows.isEmpty {
            GroupHeader(title: "Schedule", count: rows.count, icon: "clock")
            ForEach(rows) { row in
                switch row {
                case .block(let block):
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(Clock.label(block.startLocal)).font(Theme.small).foregroundStyle(Theme.secondary).monospacedDigit().frame(width: 64, alignment: .leading)
                        Text(block.title).font(Theme.body).lineLimit(2)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 7)
                    .contentShape(Rectangle())
                    .onTapGesture { if let id = block.taskId { router.openTask(id) } }
                case .event(let event):
                    let time = TodaySchedule.label(event, day: day)
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(time).font(Theme.small).monospacedDigit().lineLimit(1).minimumScaleFactor(0.8).frame(width: 64, alignment: .leading)
                        Text(event.title).font(Theme.body).lineLimit(2)
                        Spacer(minLength: 0)
                    }
                    .foregroundStyle(Theme.tertiary)
                    .padding(.horizontal, 14).padding(.vertical, 7)
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel("Calendar event: \(event.title), \(time)")
                }
                Hairline()
            }
        }
    }
}
