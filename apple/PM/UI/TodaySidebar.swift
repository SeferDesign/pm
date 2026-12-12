import SwiftUI

/// Today's calendar events and plan, read together for the Today page's sidebar.
nonisolated struct TodayAgenda: Sendable {
    var events: [CalendarEvent] = []
    var plan: Plan?
    /// Why the events could not be read, when they could not.
    var problem: String?
}

/// The Today page's sidebar: the day's calendar events and plan, and the button that plans the day (or plans it again). On the iPhone
/// it is the top of the page instead of a column beside it.
struct TodaySidebar: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    /// True on the iPhone, where it sits at the top of the page's own scroll view instead of being a column with one of its own.
    var inline = false
    @State private var busy = false

    var body: some View {
        Loaded(load: { session in try await Self.load(session) }) { agenda, _ in
            TodayAgendaView(agenda: agenda, inline: inline, busy: busy, open: open, replan: { plan in Task { await replan(plan) } })
        }
        .background(inline ? Color.clear : Theme.sidebar)
    }

    /// The events on today's calendars (the ones you use for planning) and the newest plan for today that is not discarded.
    static func load(_ session: AppSession) async throws -> TodayAgenda {
        let today = Day.today()
        var agenda = TodayAgenda()
        async let found: Result<CalendarEvents, Error> = {
            do { return .success(try await session.get("/calendar/events", query: ["from": today, "to": today])) } catch { return .failure(error) }
        }()
        let listing: [PlanListing] = try await session.get("/plans", query: ["date": today, "kind": "day"])
        if let newest = listing.filter({ $0.status != "discarded" }).max(by: { $0.id < $1.id }) {
            agenda.plan = try await session.get("/plans/\(newest.id)") as Plan
        }
        switch await found {
        case .success(let result):
            // All-day events first, then by start; one that is over stays in the list.
            agenda.events = result.events.sorted { ($0.allDay ? 0 : 1, $0.startLocal) < ($1.allDay ? 0 : 1, $1.startLocal) }
            agenda.problem = result.problems?.first
        case .failure(let error):
            agenda.problem = "Events could not be read: \(error.localizedDescription)"
        }
        return agenda
    }

    private func open() { router.openPlan(kind: "day", date: Day.today()) }

    /// Plans today again (a booked plan has to be unbooked on the Plan page first), then shows the plan as it is made.
    private func replan(_ plan: Plan) async {
        busy = true
        defer { busy = false }
        do {
            let next: Plan = try await session.client().send("POST", "/plans/\(plan.id)/rerun", body: EngineBody(engine: DevicePlanner.engine))
            DevicePlanner.start(next, session: session)
            session.didChangeData()
            session.show(.progress, "Planning again")
            open()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// What the sidebar shows for a day: the plan's status and its buttons, then the events, then the plan's blocks.
struct TodayAgendaView: View {
    @Environment(AppRouter.self) private var router
    var agenda: TodayAgenda
    var inline = false
    var busy = false
    var open: () -> Void
    var replan: (Plan) -> Void

    var body: some View {
        let content = VStack(alignment: .leading, spacing: 0) {
            planBar(agenda.plan)
            Divider().overlay(Theme.divider)
            events
            if let plan = agenda.plan, !plan.isDrafting, !plan.blocks.isEmpty { blocks(plan) }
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
                Text(Day.label(Day.today())).font(Theme.heading)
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

    private func status(_ plan: Plan?) -> String {
        guard let plan else { return "Not planned yet" }
        if plan.isDrafting { return "AI is planning…" }
        let summary = "\(Clock.duration(plan.blocks.reduce(0) { $0 + $1.minutes })) across \(plan.blocks.count) \(plan.blocks.count == 1 ? "block" : "blocks")"
        return plan.isLocked ? "Booked: \(summary)" : "Proposed: \(summary)"
    }

    // MARK: Events and blocks

    @ViewBuilder private var events: some View {
        GroupHeader(title: "Events", count: agenda.events.count, icon: "calendar-days")
        if let problem = agenda.problem {
            Text(problem).font(Theme.small).foregroundStyle(Theme.danger).padding(.horizontal, 14).padding(.vertical, 8)
        }
        if agenda.events.isEmpty, agenda.problem == nil {
            Text("Nothing on your calendars today.").font(Theme.small).foregroundStyle(Theme.secondary).padding(.horizontal, 14).padding(.vertical, 10)
        }
        ForEach(agenda.events) { event in
            EventRow(entry: EventEntry(event: event, day: Day.today()))
            Divider().overlay(Theme.divider)
        }
    }

    @ViewBuilder private func blocks(_ plan: Plan) -> some View {
        GroupHeader(title: "Planned", count: plan.blocks.count, icon: "clock")
        ForEach(plan.blocks) { block in
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(Clock.label(block.startLocal)).font(Theme.small).foregroundStyle(Theme.secondary).monospacedDigit().frame(width: 64, alignment: .leading)
                Text(block.title).font(Theme.body).lineLimit(2)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 14).padding(.vertical, 7)
            .contentShape(Rectangle())
            .onTapGesture { if let id = block.taskId { router.openTask(id) } }
            Divider().overlay(Theme.divider)
        }
    }
}
