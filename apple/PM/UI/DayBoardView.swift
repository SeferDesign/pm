import SwiftUI
import SeferUI
import SeferBrand

/// Today by the clock (the list's other view): your time, what the agents did and are doing (one track when wide, side by side when narrow), and who is due to hear from you, with what is
/// queued for tonight under it. Time runs across where there is room and down where there is not. As the web's `DayBoard`.
struct DayBoardView: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var board: DayBoardData
    var events: [CalendarEvent]
    var plan: Plan?
    @State private var latest: DayBoardData?
    /// Blocks as saved, until the page is read again.
    @State private var saved: [PlanBlock]?
    /// The block being dragged and how many minutes it has moved.
    @State private var dragged: (id: String, minutes: Int)?
    @State private var width: CGFloat = 900
    /// Overnight starts folded where time runs down.
    @State private var nightOpen = false

    private static let row: CGFloat = 44
    private static let hourDown: CGFloat = 56
    private static let label: CGFloat = 56
    /// The least an hour takes across: a half-hour block still holds two short lines. A longer day scrolls.
    private static let hourAcross: CGFloat = 224
    @State private var scrolled = ScrollPosition(edge: .leading)

    private var shown: DayBoardData { latest ?? board }
    private var blocks: [PlanBlock] { saved ?? plan?.blocks ?? [] }
    private var movable: Bool { plan.map { !$0.isLocked && !$0.isDrafting } ?? false }

    var body: some View {
        let data = shown
        let now = data.now.map { Clock.minutes($0) }
        let mine = DayBoard.own(data.day, events: events, blocks: blocks)
        let agents = DayBoard.agents(data.day, bars: data.ai, now: data.now)
        let axis = DayBoard.axis(own: mine, agents: agents, workStart: plan?.settings.workStart ?? "09:00", workEnd: plan?.settings.workEnd ?? "17:00", now: now)
        let cut = DayBoard.cut(agents, at: axis.from)
        let night = DayBoard.overnight(data.results, earlier: cut.earlier)
        VStack(alignment: .leading, spacing: 16) {
            if !night.isEmpty {
                if width >= 600 { section("Overnight") { overnight(night) } } else { folded(night) }
            }
            if width >= 600 {
                across(mine, cut.later, axis: axis, now: now)
            } else {
                down(DayBoard.placed(mine), DayBoard.placed(cut.later), axis: axis, now: now)
            }
            section("Others") {
                if data.others.isEmpty { Text("Nothing due.").font(Theme.small).foregroundStyle(Theme.tertiary) }
                ForEach(data.others) { other in
                    chip(other.who.map { "\($0): \(other.title)" } ?? other.title, icon: "hourglass", tint: other.late ? Theme.danger : Theme.secondary,
                         says: other.late ? "Follow-up late" : "Follow up") { router.openTask(other.taskId) }
                }
            }
            if !data.tonight.isEmpty { section("Tonight") { runs(data.tonight) } }
        }
        // A minimum of nothing, so this takes the width offered: the tracks are sized from it, and measuring them would never let it narrow.
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .padding(.horizontal, Theme.listInset).padding(.vertical, 12)
        .onChange(of: plan) { saved = nil }
        // Read again each minute, so running bars and the now line move.
        .task(id: board.day) {
            guard board.now != nil else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(60))
                if let next: DayBoardData = try? await session.get("/day-timeline", query: ["day": board.day]) { latest = next }
            }
        }
    }

    // MARK: Wide

    private func across(_ mine: [DayBoard.Item], _ agents: [DayBoard.Item], axis: (from: Int, to: Int), now: Int?) -> some View {
        let length = CGFloat(axis.to - axis.from)
        let track = max(width, length / 60 * Self.hourAcross)
        let point = track / length
        // Yours and the agents' on one track; a bot marks theirs.
        let items = DayBoard.placed(mine + agents)
        let deep = CGFloat(items.map(\.lanes).max() ?? 1) * Self.row
        // Today opens an hour before now, or at the start of a block of yours already under way, so its title shows; another day at its start.
        let lead = now.map { time in
            let under = mine.filter { $0.start <= time && $0.end > time }.map(\.start)
            return max(CGFloat((under + [time - 60]).min()! - axis.from) * point, 0)
        } ?? 0
        return VStack(alignment: .leading, spacing: 0) {
            ScrollView(.horizontal) {
                VStack(alignment: .leading, spacing: 0) {
                    ZStack(alignment: .topLeading) {
                        ForEach(Array(stride(from: axis.from, to: axis.to, by: 60)), id: \.self) { hour in
                            hourText(hour).offset(x: CGFloat(hour - axis.from) * point)
                        }
                    }
                    .frame(width: track, height: 20, alignment: .topLeading)
                    .accessibilityHidden(true)
                    Hairline()
                    ZStack(alignment: .topLeading) {
                        if let now, now >= axis.from, now <= axis.to {
                            Rectangle().fill(Theme.accent).frame(width: 1).offset(x: CGFloat(now - axis.from) * point).accessibilityHidden(true)
                        }
                        ForEach(items) { item in
                            bar(item, per: point, vertical: false)
                                .frame(width: max(CGFloat(max(item.end, item.start + DayBoard.shortest) - item.start) * point - 2, 0), height: Self.row - 4)
                                .offset(x: CGFloat(start(of: item) - axis.from) * point, y: CGFloat(item.lane) * Self.row)
                        }
                    }
                    .frame(width: track, height: deep, alignment: .topLeading)
                    .padding(.vertical, 8)
                }
                .frame(width: track, alignment: .leading)
            }
            .scrollPosition($scrolled)
            .onAppear { scrolled.scrollTo(x: lead) }
            .onChange(of: board.day) { scrolled.scrollTo(x: lead) }
            Hairline()
        }
    }

    // MARK: Narrow

    private func down(_ mine: [DayBoard.Item], _ agents: [DayBoard.Item], axis: (from: Int, to: Int), now: Int?) -> some View {
        let point = Self.hourDown / 60
        let height = CGFloat(axis.to - axis.from) * point
        let column = max((width - Self.label - 8) / 2, 1)
        return HStack(alignment: .top, spacing: 0) {
            VStack(alignment: .leading, spacing: 4) {
                Text(" ").font(Theme.small)
                ZStack(alignment: .topLeading) {
                    ForEach(Array(stride(from: axis.from, to: axis.to, by: 60)), id: \.self) { hour in
                        hourText(hour).offset(y: CGFloat(hour - axis.from) * point)
                    }
                }
                .frame(width: Self.label, height: height, alignment: .topLeading)
                .accessibilityHidden(true)
            }
            HStack(alignment: .top, spacing: 8) {
                ForEach([("You", mine), ("AI", agents)], id: \.0) { name, items in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(name).font(Theme.small.weight(.semibold)).foregroundStyle(Theme.tertiary).accessibilityAddTraits(.isHeader)
                        ZStack(alignment: .topLeading) {
                            if let now, now >= axis.from, now <= axis.to {
                                Rectangle().fill(Theme.accent).frame(height: 1).offset(y: CGFloat(now - axis.from) * point).accessibilityHidden(true)
                            }
                            ForEach(items) { item in
                                let lane = column / CGFloat(item.lanes)
                                bar(item, per: point, vertical: true)
                                    .frame(width: max(lane - 2, 0), height: CGFloat(max(item.end, item.start + DayBoard.shortest) - item.start) * point - 2)
                                    .offset(x: CGFloat(item.lane) * lane, y: CGFloat(start(of: item) - axis.from) * point)
                            }
                        }
                        .frame(width: column, height: height, alignment: .topLeading)
                    }
                }
            }
        }
    }

    // MARK: Pieces

    private func hourText(_ minutes: Int) -> some View {
        Text(DayTimeline.hourLabel(minutes, first: true)).font(BrandFont.sized(11)).foregroundStyle(Theme.tertiary).lineLimit(1).fixedSize()
    }

    private func start(of item: DayBoard.Item) -> Int {
        guard case .block(let block) = item.kind, let dragged, dragged.id == block.id else { return item.start }
        return PlanDrag.start(item.start, moved: Double(dragged.minutes), minutes: block.minutes)
    }

    @ViewBuilder private func bar(_ item: DayBoard.Item, per point: CGFloat, vertical: Bool) -> some View {
        switch item.kind {
        case .event:
            box(item.title, fill: .clear, edge: Theme.divider, ink: Theme.secondary)
        case .block(let block):
            let face = box(item.title, fill: Theme.accentSoft, edge: .clear, ink: Theme.primary)
                .accessibilityLabel("\(item.title), \(Clock.label(block.startLocal))")
            if movable {
                face.gesture(DragGesture(minimumDistance: 4)
                    .onChanged { dragged = (block.id, Int((vertical ? $0.translation.height : $0.translation.width) / point)) }
                    .onEnded { _ in drop(block) })
                    .accessibilityAction(named: "Move earlier") { move(block, to: item.start - 15) }
                    .accessibilityAction(named: "Move later") { move(block, to: item.start + 15) }
            } else {
                face
            }
        case .agent(let run):
            let words = "\(DayBoard.stateWords(run.state))\(run.state == "scheduled" ? " \(Clock.label(Clock.text(item.start)))" : "")"
            Button { router.openTask(run.taskId) } label: {
                box(item.title, agent: !vertical, icon: run.state == "ran" && !vertical ? nil : Self.icon(run.state), night: run.overnight, fill: run.state == "scheduled" ? .clear : Theme.hover,
                    edge: run.state == "running" ? Theme.accent : run.state == "waiting" ? Theme.inProgress : run.state == "failed" ? Theme.danger : Theme.divider,
                    ink: run.state == "ran" ? Theme.secondary : Theme.primary, dashed: run.state == "scheduled")
            }
            .buttonStyle(.plain)
            .help("\(item.title). AI, \(run.label). \(words)")
            .accessibilityLabel("\(item.title), AI, \(run.label), \(words)")
        }
    }

    private func box(_ title: String, agent: Bool = false, icon: String? = nil, night: Bool = false, fill: Color, edge: Color, ink: Color, dashed: Bool = false) -> some View {
        HStack(spacing: 4) {
            if agent { Lucide("bot", size: 13).foregroundStyle(Theme.accent) }
            if let icon { Lucide(icon, size: 13) }
            if night { Lucide("moon-star", size: 13) }
            Text(title).font(BrandFont.sized(12, weight: .medium)).lineLimit(2).multilineTextAlignment(.leading)
            Spacer(minLength: 0)
        }
        .foregroundStyle(ink)
        .padding(.horizontal, 6)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .clipped()
        .background(fill, in: RoundedRectangle(cornerRadius: BrandLayout.radiusMedium))
        .overlay(RoundedRectangle(cornerRadius: BrandLayout.radiusMedium).strokeBorder(edge, style: StrokeStyle(lineWidth: 1, dash: dashed ? [3, 2] : [])))
        .contentShape(Rectangle())
        .help(title)
    }

    private static func icon(_ state: String) -> String {
        switch state {
        case "running": "circle-dot"
        case "waiting": "hourglass"
        case "failed": "triangle-alert"
        case "scheduled": "clock"
        default: "check"
        }
    }

    private func section<Rows: View>(_ title: String, @ViewBuilder rows: () -> Rows) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(Theme.small.weight(.semibold)).foregroundStyle(Theme.tertiary).accessibilityAddTraits(.isHeader)
            rows()
        }
    }

    /// Overnight on a narrow screen: its count, and the list once opened.
    private func folded(_ items: [DayBoard.Night]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Button { nightOpen.toggle() } label: {
                HStack(spacing: 6) {
                    Text("Overnight").font(Theme.small.weight(.semibold))
                    Text("\(items.count)").font(Theme.small.monospacedDigit()).padding(.horizontal, 6).background(Theme.hover, in: Capsule())
                    Lucide(nightOpen ? "chevron-down" : "chevron-right", size: 13)
                }
                .foregroundStyle(Theme.tertiary)
                .frame(minHeight: Platform.hasTaskPane ? 28 : 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Overnight, \(items.count)")
            .accessibilityValue(nightOpen ? "Expanded" : "Collapsed")
            if nightOpen { overnight(items) }
        }
    }

    private func runs(_ runs: [DayBoardData.Run]) -> some View {
        ForEach(runs) { run in
            chip(run.title, icon: "moon-star", tint: Theme.secondary, says: nil) { router.openTask(run.taskId) }
        }
    }

    /// What the agents did before the day began: a queue's result opens Needs Me, anything else its task.
    private func overnight(_ items: [DayBoard.Night]) -> some View {
        ForEach(items) { item in
            let words = "\(DayBoard.stateWords(item.state))\(item.state == "scheduled" ? " \(Clock.label(Clock.text(item.start ?? 0)))" : "")"
            chip(item.title, icon: item.result && item.state == "ran" ? "moon-star" : Self.icon(item.state),
                 tint: item.state == "failed" ? Theme.danger : item.state == "waiting" ? Theme.inProgress : Theme.secondary, says: words) {
                if item.result { router.show(.attention) } else { router.openTask(item.taskId) }
            }
        }
    }

    private func chip(_ title: String, icon: String, tint: Color, says: String?, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Lucide(icon, size: 13).foregroundStyle(tint)
                Text(title).font(Theme.small).foregroundStyle(Theme.primary).lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 8).frame(minHeight: Platform.hasTaskPane ? 28 : 44)
            .overlay(RoundedRectangle(cornerRadius: BrandLayout.radiusMedium).strokeBorder(Theme.divider, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(says.map { "\($0): \(title)" } ?? title)
    }

    // MARK: Moving a block

    private func drop(_ block: PlanBlock) {
        guard let moved = dragged, moved.id == block.id else { return }
        dragged = nil
        move(block, to: PlanDrag.start(Clock.minutes(block.startLocal), moved: Double(moved.minutes), minutes: block.minutes))
    }

    private func move(_ block: PlanBlock, to start: Int) {
        guard let plan, start != Clock.minutes(block.startLocal), start >= 0, start + block.minutes <= DayBoard.day else { return }
        var changed = block
        changed.startLocal = "\(shown.day)T\(Clock.text(start))"
        changed.endLocal = "\(shown.day)T\(Clock.text(start + block.minutes))"
        let next = blocks.map { $0.id == block.id ? changed : $0 }
        saved = next
        Task {
            do {
                let _: Plan = try await session.client().send("PATCH", "/plans/\(plan.id)", body: PlanPatch(blocks: next.map { BlockEdit(id: $0.id, taskId: $0.taskId, startLocal: $0.startLocal, endLocal: $0.endLocal, reason: $0.reason, pinned: $0.pinned ?? false) }))
                session.didChangeData()
            } catch {
                saved = nil
                session.show(.failure, error.localizedDescription)
            }
        }
    }
}
