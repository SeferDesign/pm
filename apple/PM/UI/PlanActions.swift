import SwiftUI
import SeferUI
import SeferBrand

/// The day's plan as buttons: **Plan my day** with none, **Review plan** and **Re-plan** for one that is proposed, **Open plan** once it is booked
/// or being drafted. Used in the Today page's title row, and on the iPhone's page itself.
struct PlanActions: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var day: String
    var plan: Plan?
    @State private var busy = false
    @Environment(\.brandCalm) private var calm

    var body: some View {
        HStack(spacing: calm ? 14 : 8) {
            if calm {
                // In the header they are words, not filled buttons.
                if let plan, !plan.isLocked, !plan.isDrafting {
                    word("Review plan", action: open)
                    word(busy ? "Planning…" : "Re-plan") { Task { busy = true; await Self.replan(plan, day: day, session: session, router: router); busy = false } }
                        .disabled(busy).help("Re-plan the day. Replaces your edits")
                } else {
                    word(plan == nil ? "Plan my day" : "Open plan", action: open)
                }
            } else if let plan {
                if plan.isLocked || plan.isDrafting {
                    Button { open() } label: { Label("Open plan", icon: "calendar-clock") }.buttonStyle(.quiet)
                } else {
                    Button { open() } label: { Label("Review plan", icon: "calendar-clock") }.buttonStyle(.prominent)
                    Button { Task { busy = true; await Self.replan(plan, day: day, session: session, router: router); busy = false } } label: { Label(busy ? "Planning…" : "Re-plan", icon: "refresh-cw") }
                        .buttonStyle(.quiet).disabled(busy)
                        .help("Re-plan the day. Replaces your edits")
                }
            } else {
                Button { open() } label: { Label("Plan my day", icon: "calendar-clock") }.buttonStyle(.prominent)
            }
        }
    }

    /// The newest plan for a day that is not discarded, if it has one.
    static func newest(_ session: AppSession, day: String) async throws -> Plan? {
        let listing: [PlanListing] = try await session.get("/plans", query: ["date": day, "kind": "day"])
        guard let newest = listing.filter({ $0.status != "discarded" }).max(by: { $0.id < $1.id }) else { return nil }
        return try await session.get("/plans/\(newest.id)") as Plan
    }

    private func word(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { Text(title).font(BrandFont.sized(14)).foregroundStyle(Theme.secondary).padding(.horizontal, 4).fixedSize() }.buttonStyle(.hover)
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
