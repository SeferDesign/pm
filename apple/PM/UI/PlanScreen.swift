import SDCPower
import SwiftUI
import SeferUI
import SeferBrand

nonisolated struct PlanCreate: Encodable, Sendable {
    var kind: String
    var date: String
    var instruction: String?
    var claude: Bool
    /// "project" or "task"; left out, the planning setting decides.
    var by: String? = nil
    /// "device" when this device's own AI model answers the plan's request (`DevicePlanner`); left out, `pm agent` does.
    var engine: String? = nil
}

nonisolated struct PlanPatch: Encodable, Sendable {
    var blocks: [BlockEdit]
}

nonisolated struct InstructionBody: Encodable, Sendable { var instruction: String; var engine: String? = nil }
/// Adds one task, or (in a plan by project) a project, or a client's work with no project, to a plan: only the one that is set is sent.
nonisolated struct TaskBody: Encodable, Sendable {
    var taskId: Int? = nil
    var projectId: Int? = nil
    var clientId: Int? = nil
}

/// Your day or week, planned from your calendars and tasks: propose, edit, approve and book (which creates the calendar events).
struct PlanScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @State private var kind = "day"
    @State private var date = Day.planning()
    @State private var plan: Plan?
    @State private var loaded = false
    @State private var failure: String?
    #if !os(macOS)
    @State private var showingWeek = false
    #endif

    /// Whether the day (or, in Week, the week) on screen is the one that has today in it: Today has nowhere to go.
    private var onToday: Bool { kind == "week" ? Day.monday(of: date) == Day.monday(of: Day.today()) : date == Day.today() }
    private var start: String { kind == "week" ? Day.monday(of: date) : date }
    /// Nothing is planned in the past: a day before today, or a week that is over (one that has begun is planned from today on).
    private var past: Bool { (kind == "week" ? Day.adding(6, to: start) : start) < Day.today() }

    var body: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            if let plan {
                // The plan's buttons go in the title row, at its right, so the plan draws that row itself (it owns what they act on).
                PlanBody(plan: plan, onChange: { self.plan = $0 }, onDiscard: { self.plan = nil; session.didChangeData() }, top: { actions in AnyView(top(actions)) })
                    .id("\(plan.id)-\(plan.revision ?? 0)-\(plan.status)")
                    .refreshable { await load() }
            } else {
                top(nil)
                content
            }
            #else
            top(nil)
            content
            #endif
        }
        #if os(macOS)
        .macTrailingToolbar()
        .toolbar {
            ToolbarItem(placement: .principal) { kindPicker }
        }
        #endif
        #if !os(macOS)
        .navigationDestination(isPresented: $showingWeek) { WeekScreen(week: start).background(Theme.canvas) }
        #endif
        .task(id: "\(kind)-\(start)-\(session.revision)") { await load() }
        .onChange(of: router.todayRequests) { date = Day.today() }
        // It does not offer to plan a day off: opened on one, it shows the next day that is not.
        .onChange(of: session.daysOff, initial: true) {
            if date == Day.planning(), router.planRequest == nil { date = DaysOff.next(from: date, off: session.daysOff) }
        }
        .task(id: plan?.isDrafting == true) { await pollWhileDrafting() }
        .onAppear {
            if let request = router.planRequest {
                kind = request.kind
                date = request.date
                router.planRequest = nil
            }
        }
    }

    /// The title row, with the capacity banner under it. `actions` (the Mac's plan buttons) sit at the right of the title.
    private func top(_ actions: AnyView?) -> some View {
        VStack(spacing: 0) {
            // On the Mac Day | Week is in the window's toolbar; the iPhone and iPad keep it in the title row. The arrows sit by the date
            // on every platform: in the toolbar a narrow window dropped them into the overflow menu.
            PageTitle(title: "Plan", subtitle: kind == "week" ? "Week of \(Day.label(start))" : [Day.label(date), session.daysOff[date]].compactMap(\.self).joined(separator: ", ")) {
                HStack(spacing: 8) {
                    #if !os(macOS)
                    kindPicker
                    #endif
                    Button { step(-1) } label: { Lucide("chevron-left") }.buttonStyle(.quiet).help(kind == "week" ? "Previous week" : "Previous day").accessibilityLabel(kind == "week" ? "Previous week" : "Previous day")
                    Button { date = Day.today() } label: { Lucide("calendar-check") }.buttonStyle(.quiet).disabled(onToday).help("Back to today").accessibilityLabel("Back to today")
                    Button { step(1) } label: { Lucide("chevron-right") }.buttonStyle(.quiet).help(kind == "week" ? "Next week" : "Next day").accessibilityLabel(kind == "week" ? "Next week" : "Next day")
                }
                if let actions { actions }
            }
            Hairline()
            if !past {
                // What is planned for the day (or week) against what it holds; the planner's own blocks are the plan, this is the tasks' days.
                let week = Day.monday(of: start)
                CapacityBannerLoader(from: start, to: kind == "week" ? Day.adding(6, to: start) : start, keep: { [kind, start] warning in
                    kind == "week" ? warning.weekStart == start : warning.day == start || warning.weekStart == week
                })
            }
        }
    }

    @ViewBuilder private var content: some View {
        if plan == nil, loaded {
            // A form, like the others (Meeting, a new client): it is the page, not something inside a scroll view.
            PlanStart(kind: kind, date: start, past: past) { self.plan = $0 }
                .refreshable { await load() }
        } else {
            ScrollView {
                if let plan {
                    PlanBody(plan: plan, onChange: { self.plan = $0 }, onDiscard: { self.plan = nil; session.didChangeData() })
                        .id("\(plan.id)-\(plan.revision ?? 0)-\(plan.status)")
                } else if let failure {
                    EmptyNote(text: failure)
                } else {
                    ProgressView().controlSize(.small).frame(maxWidth: .infinity).padding(40)
                }
            }
            .refreshable { await load() }
        }
    }

    /// Day, Week and Overview (the Week page on the week being planned; the iPhone pushes it on the Plan tab, so Back returns here).
    private var kindPicker: some View {
        Picker("View", selection: Binding(get: { kind }, set: { value in
            guard value == "overview" else { kind = value; return }
            #if os(macOS)
            router.openWeek(start)
            #else
            if router.compact { showingWeek = true } else { router.openWeek(start) }
            #endif
        })) {
            Text("Day").tag("day")
            Text("Week").tag("week")
            Text("Overview").tag("overview")
        }
        .pickerStyle(.segmented).labelsHidden().fixedSize()
    }

    private func step(_ direction: Int) { date = Day.adding(direction * (kind == "week" ? 7 : 1), to: date) }

    private func load() async {
        do {
            let listing: [PlanListing] = try await session.get("/plans", query: ["date": start, "kind": kind])
            if let newest = listing.filter({ $0.status != "discarded" }).max(by: { $0.id < $1.id }) {
                plan = try await session.get("/plans/\(newest.id)")
            } else {
                plan = nil
            }
            failure = nil
            loaded = true
        } catch {
            failure = error.localizedDescription
            loaded = false
        }
    }

    private func pollWhileDrafting() async {
        guard let current = plan, current.isDrafting else { return }
        // Ends when the plan arrives: it becomes what is shown, which cancels this view's task.
        await Power.shared.every(Pace(onScreen: .seconds(3))) {
            guard plan?.isDrafting == true, let next: Plan = try? await session.get("/plans/\(current.id)"), !next.isDrafting else { return }
            plan = next
            session.show(.success, "AI proposed a plan")
        }
    }
}

/// The first plan for a day or week: what to keep in mind and how to plan, then make it. The same grouped form as Meeting and the others.
struct PlanStart: View {
    @Environment(AppSession.self) private var session
    var kind: String
    var date: String
    /// The day or week is before today: it can be looked at but not planned.
    var past = false
    var created: (Plan) -> Void
    @State private var instruction = ""
    @State private var busy: String?
    @State private var by = "project"
    @State private var recent: [String] = []

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 6) {
                TextField("Notes for the plan", text: $instruction, axis: .vertical).lineLimit(1...4).textFieldStyle(.roundedBorder)
                    .onKeyPress(.return, phases: .down) { press in
                        guard press.modifiers.contains(.command), busy == nil, !past else { return .ignored }
                        Task { await make(claude: true) }
                        return .handled
                    }
                if !recent.isEmpty {
                    Menu {
                        ForEach(recent, id: \.self) { note in Button(note, icon: "history") { instruction = note } }
                            .menuIcons()
                    } label: { Lucide("history") }
                    .menuStyle(.button).buttonStyle(.quiet).menuIndicator(.hidden).fixedSize()
                    .help("Recent notes").accessibilityLabel("Recent notes")
                }
            }
            .background {
                Button("") { Task { await make(claude: true) } }.keyboardShortcut(.return, modifiers: .command)
                    .disabled(busy != nil || past).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
            }
            LabeledContent("Plan by") {
                RichMenuPicker(selection: $by, options: [
                    .init("project", "Project", mark: .symbol("folder-kanban")),
                    .init("task", "Task", mark: .symbol("list-todo"))
                ])
            }
            .fixedSize()
            if past {
                Text("Plans cannot be made for \(kind == "week" ? "a week" : "a day") before today.").font(Theme.small).foregroundStyle(Theme.danger)
            }
            AgentSplitButton(title: busy == nil ? "Plan my \(kind)" : "Planning…", icon: "calendar-clock", help: "Nothing is booked until you approve", prominent: true,
                             groups: [[.init(id: "rules", title: "Plan without AI", icon: "list-checks") { Task { await make(claude: false) } }]],
                             menuLabel: "More ways to plan") { Task { await make(claude: true) } }
                .disabled(busy != nil || past)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: 560, alignment: .leading)
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .task {
            if let settings: PlanningSettings = try? await session.get("/planning/settings"), let planBy = settings.planBy { by = planBy }
            recent = (try? await session.get("/plans/notes") as PlanNotes)?.notes ?? []
        }
    }

    private func make(claude: Bool) async {
        busy = claude ? "claude" : "rules"
        defer { busy = nil }
        do {
            let text = instruction.trimmingCharacters(in: .whitespacesAndNewlines)
            let plan: Plan = try await session.client().send("POST", "/plans", body: PlanCreate(kind: kind, date: date, instruction: text.isEmpty ? nil : text, claude: claude, by: by, engine: claude ? DevicePlanner.engine : nil))
            DevicePlanner.start(plan, session: session)
            created(plan)
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// Over the calendar while the AI works on the plan: the quick plan below it is dimmed, and a pill says what is happening and for how long.
private struct PlanningOverlay: View {
    var engine: String
    var compact: Bool
    @State private var since = Date()

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let seconds = max(0, Int(context.date.timeIntervalSince(since)))
            HStack(spacing: 10) {
                ProgressView().controlSize(.small)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Planning… \(seconds)s").font(Theme.body.weight(.medium))
                    if !compact { Text(engine).font(Theme.small).foregroundStyle(Theme.secondary) }
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: Theme.radius))
            .overlay(RoundedRectangle(cornerRadius: Theme.radius).strokeBorder(Theme.divider))
            .shadow(color: .black.opacity(0.15), radius: 10, y: 3)
            .accessibilityElement(children: .combine)
            .accessibilityLabel("Planning, \(seconds) seconds")
        }
    }
}

/// Changes to a block you have not saved yet: a new start time and length, or removal (a lock is saved at once, not kept here).
struct BlockChange { var start: Int?; var minutes: Int?; var removed = false }

struct PlanBody: View {
    @Environment(AppSession.self) private var session
    var plan: Plan
    var onChange: (Plan) -> Void
    var onDiscard: () -> Void
    /// On the Mac: draws the page's title row (and what sits above the plan), given the plan's buttons to put at its right, so they sit
    /// beside "Plan" and the day. The plan then scrolls under it. Left out, the buttons are in the plan's own header.
    var top: ((AnyView) -> AnyView)? = nil
    @State private var edits: [String: BlockChange] = [:]
    @State private var busy: String?
    @State private var instruction = ""
    /// What the add menu has chosen: a task's id, or a project's key ("p12", "c3").
    @State private var addKey: String?
    /// The plan's width, which the week's columns share.
    @State private var width: CGFloat = 0
    #if !os(macOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    private var phone: Bool { sizeClass == .compact }
    #else
    private var phone: Bool { false }
    #endif

    private var blocks: [PlanBlock] {
        plan.blocks.compactMap { block in
            guard let edit = edits[block.id] else { return block }
            if edit.removed { return nil }
            var changed = block
            let start = edit.start ?? Clock.minutes(block.startLocal)
            let minutes = edit.minutes ?? block.minutes
            changed.startLocal = "\(Clock.day(block.startLocal))T\(Clock.text(start))"
            changed.endLocal = "\(Clock.day(block.startLocal))T\(Clock.text(start + minutes))"
            changed.minutes = minutes
            return changed
        }
    }

    private var dirty: Bool { !edits.isEmpty }
    /// A plan for days before today stays to look at, but is not planned again or revised.
    private var past: Bool { plan.endDate < Day.today() }
    private var ignoredCount: Int { plan.days.reduce(0) { $0 + $1.events.filter { $0.ignored == true }.count } }

    var body: some View {
        if let top {
            VStack(spacing: 0) {
                top(AnyView(HStack(spacing: 8) { actions(blocks, primaryFirst: false) }.disabled(busy != nil)))
                ScrollView { content }
            }
        } else {
            content
        }
    }

    @ViewBuilder private var content: some View {
        let current = blocks
        // The quick plan that stands in while the AI works is not shown: its blocks and what did not fit appear once the plan is made.
        // Locked blocks are not part of it: they stay where they are, so they stay on screen.
        let shown = plan.isDrafting ? current.filter { $0.pinned == true } : current
        VStack(alignment: .leading, spacing: 14) {
            header(current)
            if let summary = plan.summary, !plan.isDrafting { Text(Clock.localize(summary)).font(Theme.body) }
            if !plan.problems.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(plan.problems, id: \.self) { Text(Clock.localize($0)).font(Theme.small).foregroundStyle(Theme.secondary) }
                }
                .padding(10).background(Theme.raised, in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
            }
            if !plan.isLocked && !plan.isDrafting && ignoredCount > 0 {
                Text("Ignoring \(ignoredCount) \(ignoredCount == 1 ? "event" : "events"). Re-run to use the free time.")
                    .font(Theme.small).foregroundStyle(Theme.secondary)
            }
            // What could not be planned, where it is seen: not at the bottom of a long list.
            if !plan.deferred.isEmpty && !plan.isDrafting && !trayHasDeferred(current) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Did not fit").font(Theme.small.weight(.semibold))
                    ForEach(plan.deferred, id: \.taskId) { item in
                        Text("\(item.title ?? "A task"): \(Clock.localize(item.reason ?? ""))").font(Theme.small).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .foregroundStyle(Theme.inProgress)
                .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.inProgress.opacity(0.12), in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
                .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(Theme.inProgress.opacity(0.4)))
                .accessibilityElement(children: .combine)
            }
            if let rules = plan.rules, !rules.isEmpty {
                DisclosureGroup {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(rules) { rule in
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Text("•")
                                Text(Clock.localize(rule.text)).fixedSize(horizontal: false, vertical: true)
                            }
                            .font(Theme.small).foregroundStyle(Theme.secondary)
                        }
                        Text("Change them in Planning settings on the web.").font(Theme.tiny).foregroundStyle(Theme.tertiary)
                    }
                    .padding(.top, 6)
                } label: {
                    Text("Rules this plan follows").font(Theme.small.weight(.medium))
                }
                .padding(10).background(Theme.raised, in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
            }
            if plan.isDrafting { Text(plan.deviceRequest == nil ? "AI is planning: \(shown.isEmpty ? "the blocks" : "the other blocks") appear when it is done. It needs the Mac helper running." : "The AI model on this device is planning: \(shown.isEmpty ? "the blocks" : "the other blocks") appear when it is done.").font(Theme.small).foregroundStyle(Theme.secondary) }
            if current.isEmpty && !plan.isDrafting { Text("Nothing fits. Add a task, or free up time and re-run.").font(Theme.body).foregroundStyle(Theme.secondary) }

            if phone {
                // One column, so each day gets the full width and its hour labels.
                ForEach(plan.days) { day in dayColumn(day, shown) }
                blockList(shown, current)
            } else if plan.kind == "week" {
                // Equal columns across the page; they scroll only where each would get too narrow to read.
                let column = max((width - 40 - 12 * CGFloat(plan.days.count - 1)) / CGFloat(max(plan.days.count, 1)), 140)
                ScrollView(.horizontal) {
                    HStack(alignment: .top, spacing: 12) {
                        ForEach(plan.days) { day in dayColumn(day, shown).frame(width: column) }
                    }
                }
                .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
                if !plan.isLocked && !plan.isDrafting { unplannedTray(current) }
                blockList(shown, current)
            } else {
                HStack(alignment: .top, spacing: 20) {
                    ForEach(plan.days) { day in dayColumn(day, shown) }
                    blockList(shown, current).frame(width: 340)
                }
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }

    // MARK: Unplanned

    /// What has work and no time in the week yet: a click plans it. The rest of a long list is in "Add" under Blocks.
    @ViewBuilder private func unplannedTray(_ current: [PlanBlock]) -> some View {
        let waiting = unplanned(current)
        if !waiting.isEmpty {
            FlowLayout(spacing: 8) {
                Text("Unplanned").font(Theme.small).foregroundStyle(Theme.secondary).padding(.vertical, 6)
                ForEach(waiting.prefix(Self.trayLimit), id: \.key) { item in
                    Button { Task { await add(item.key) } } label: {
                        HStack(spacing: 7) {
                            if let color = item.color { Circle().fill(color).frame(width: 7, height: 7).accessibilityHidden(true) }
                            Text(item.title).font(Theme.small).foregroundStyle(Theme.primary).lineLimit(1)
                        }
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .overlay(Capsule().strokeBorder(Theme.divider))
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.hover).disabled(busy != nil)
                    .help(plan.deferred.first { String($0.taskId) == item.key }?.reason.map { "Add to the plan. \(Clock.localize($0))" } ?? "Add to the plan").accessibilityLabel("Add \(item.title) to the plan")
                }
            }
        }
    }

    private static let trayLimit = 6

    /// Whether the tray already shows everything that did not fit, so the box above the days need not say it again.
    private func trayHasDeferred(_ current: [PlanBlock]) -> Bool {
        guard plan.kind == "week", !phone, !plan.isLocked else { return false }
        let shown = Set(unplanned(current).prefix(Self.trayLimit).map(\.key))
        return plan.by != "project" && plan.deferred.allSatisfy { shown.contains(String($0.taskId)) }
    }

    private func unplanned(_ current: [PlanBlock]) -> [(key: String, title: String, color: Color?)] {
        if plan.by == "project" { return (plan.projects ?? []).map { ($0.key, $0.title, Color(hex: $0.clientColor)) } }
        return plan.candidates.filter { candidate in !current.contains { $0.taskId == candidate.id } }.map { (String($0.id), $0.title, Color(hex: $0.clientColor)) }
    }

    // MARK: Header

    private func header(_ current: [PlanBlock]) -> some View {
        let status = HStack(spacing: 10) {
            Chip(plan.isDrafting ? "AI is planning" : plan.isLocked ? "Booked" : "Proposed", icon: plan.isLocked ? "calendar-check" : plan.isDrafting ? "hourglass" : "file-text", tint: plan.isLocked ? Theme.success : Theme.secondary)
            if plan.source == "claude" || plan.source == "device" { Label(plan.source == "device" ? "By AI (Apple FM)" : "By AI (Claude)", icon: "wand").font(Theme.small).foregroundStyle(Theme.secondary) }
            else if plan.source == "rules" { Text("By rules").font(Theme.small).foregroundStyle(Theme.secondary) }
            if plan.origin == "auto" { Label("Planned automatically", icon: "calendar-clock").font(Theme.small).foregroundStyle(Theme.secondary) }
        }
        return Group {
            if top != nil {
                // On the Mac Unbook, Re-run, Approve & book and the rest are in the title row, right-aligned beside "Plan" and the day.
                status
            } else if phone {
                // The main action comes first and the rest wrap under it.
                VStack(alignment: .leading, spacing: 10) {
                    status
                    FlowLayout(spacing: 8) { actions(current, primaryFirst: true) }
                }
            } else {
                HStack(spacing: 10) {
                    status
                    Spacer()
                    actions(current, primaryFirst: false)
                }
            }
        }
        .disabled(busy != nil)
    }

    @ViewBuilder private func actions(_ current: [PlanBlock], primaryFirst: Bool) -> some View {
        if primaryFirst && !plan.isLocked { bookButton(current) }
        if plan.isLocked {
            Button { Task { await run("unlock") { try await session.client().send("POST", "/plans/\(plan.id)/unlock") } } } label: { Label("Unbook", icon: "calendar-x") }.buttonStyle(.quiet)
                .help("Take this plan's events off your calendar")
        } else {
            if dirty {
                Button { edits = [:] } label: { Label("Undo", icon: "undo-2") }.buttonStyle(.quiet).help("Undo what you changed")
                Button { Task { await run("save") { try await save(current) } } } label: { Label("Save", icon: "save") }.buttonStyle(.quiet).help("Save what you changed")
            }
            Button { Task { await rerun() } } label: { Label(busy == "rerun" ? "Planning…" : "Re-run", icon: "rotate-cw") }.buttonStyle(.quiet)
                .disabled(plan.isDrafting || past)
                .help("Re-plan with ignored events free. Replaces unlocked blocks.")
            if !primaryFirst { bookButton(current) }
        }
        Button { Task { await discard() } } label: { Lucide("trash-2") }.buttonStyle(.quiet)
            .accessibilityLabel("Discard plan").help("Discard this plan")
    }

    private func bookButton(_ current: [PlanBlock]) -> some View {
        Button { Task { await lock(current) } } label: { Label(busy == "lock" ? "Booking…" : dirty ? "Save & book" : "Approve & book", icon: "calendar-plus") }
            .buttonStyle(.prominent).keyboardShortcut(.return, modifiers: .command)
            .disabled(plan.isDrafting || current.isEmpty)
    }

    // MARK: Days and blocks

    private func dayColumn(_ day: PlanDay, _ current: [PlanBlock]) -> some View {
        let dayBlocks = current.filter { Clock.day($0.startLocal) == day.day }
        // A week's columns stand open on the page, each headed by how full it is; a day keeps its panel.
        let inWeek = plan.kind == "week" && !phone
        return VStack(alignment: .leading, spacing: 8) {
            if inWeek {
                weekHeader(day, current)
            } else {
                HStack {
                    Text(Day.label(day.day)).font(Theme.heading)
                    Spacer()
                    if !plan.isDrafting { Text("\(Clock.duration(dayBlocks.reduce(0) { $0 + $1.minutes })) planned").font(Theme.small).foregroundStyle(Theme.secondary) }
                }
            }
            let ignored = day.events.filter { $0.ignored == true }
            if !ignored.isEmpty {
                FlowLayout(spacing: 6) {
                    Text("Ignored").font(Theme.small).foregroundStyle(Theme.secondary)
                    ForEach(ignored) { event in
                        Button { Task { await toggle(event) } } label: {
                            Text("\(Clock.label(event.startLocal)) \(event.title)").font(Theme.small).lineLimit(1)
                                .padding(.horizontal, 10).padding(.vertical, 4)
                                .overlay(Capsule().strokeBorder(Theme.divider, style: StrokeStyle(lineWidth: 1, dash: [3, 2])))
                        }
                        .buttonStyle(.hover).foregroundStyle(Theme.secondary)
                        .disabled(plan.isLocked || plan.isDrafting || busy != nil)
                        .help("Ignored by the planner only. Click to count it again")
                    }
                }
            }
            let editable = !plan.isLocked && !plan.isDrafting && busy == nil
            DayTimeline(events: day.events, blocks: dayBlocks, start: plan.settings.workStart, end: plan.settings.workEnd, lunch: day.lunch, compact: plan.kind == "week" && !phone,
                        onEvent: editable ? { event in Task { await toggle(event) } } : nil,
                        onMoveBlock: editable ? { block, start in move(block, to: start, among: dayBlocks, free: day.free ?? []) } : nil,
                        onResizeBlock: editable ? { block, start, minutes in resize(block, start: start, minutes: minutes, among: dayBlocks, free: day.free ?? []) } : nil,
                        placement: { block, start in PlanDrag.placement(block, at: start, among: dayBlocks, free: day.free ?? []) })
                .opacity(plan.isDrafting ? 0.45 : 1)
                .overlay(alignment: .center) { if plan.isDrafting { PlanningOverlay(engine: plan.deviceRequest == nil ? "AI, through the Mac helper" : "Apple FM, on this device", compact: plan.kind == "week" && !phone) } }
        }
        .padding(inWeek ? 0 : phone ? 10 : 12)
        .background(inWeek ? .clear : Theme.raised, in: RoundedRectangle(cornerRadius: Theme.radiusMedium))
        .frame(maxWidth: inWeek ? nil : .infinity)
    }

    /// "Mon 14" (today's number filled), a bar of how full the day is, and what is left of it.
    private func weekHeader(_ day: PlanDay, _ current: [PlanBlock]) -> some View {
        let load = PlanLoad.of(day, blocks: current, workStart: plan.settings.workStart, workEnd: plan.settings.workEnd)
        let today = day.day == Day.today()
        let left = load.over ? "\(Clock.duration(load.planned - load.available)) over" : "\(Clock.duration(load.free)) free"
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text(Day.weekday(day.day).prefix(3)).font(Theme.body).foregroundStyle(Theme.secondary)
                Text("\(Int(day.day.suffix(2)) ?? 0)").font(Theme.body.weight(.semibold)).foregroundStyle(today ? Theme.onAccent : Theme.primary)
                    .frame(minWidth: 24, minHeight: 24).background(today ? Theme.accent : .clear, in: Circle())
                Spacer(minLength: 4)
                if !plan.isDrafting { Text(left).font(Theme.small).foregroundStyle(load.over ? Theme.danger : Theme.secondary).lineLimit(1) }
            }
            .accessibilityElement(children: .combine)
            ProgressBar(value: load.share, tint: load.over ? Theme.danger : Theme.tertiary, height: 3, label: "Planned", valueText: left)
        }
    }

    /// `shown` is what is listed (nothing while the AI plans); `current` is every block, which what can still be added is measured against.
    private func blockList(_ shown: [PlanBlock], _ current: [PlanBlock]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            GroupHeaderPlain(title: "Blocks")
            if !plan.isLocked {
                // Above the blocks: it changes the whole plan, not one block. Locked blocks stay.
                VStack(alignment: .leading, spacing: 4) {
                    Text("Ask AI to change the plan (locked blocks stay)").font(Theme.small.weight(.medium)).foregroundStyle(Theme.secondary)
                    HStack {
                        TextField("For example: keep the afternoon clear", text: $instruction).textFieldStyle(.roundedBorder)
                            .onSubmit { Task { await revise() } }
                        Button { Task { await revise() } } label: { Label(busy == "revise" ? "Asking…" : "Revise", icon: "wand") }
                            .buttonStyle(.quiet).disabled(instruction.trimmingCharacters(in: .whitespaces).isEmpty || busy != nil || plan.isDrafting || past)
                    }
                }
            }
            ForEach(shown) { block in
                BlockRow(block: block, locked: plan.isLocked, showDay: plan.kind == "week", note: placementNote(block, current), lockEnabled: busy == nil && !plan.isDrafting, toggleLock: { Task { await setLock(block, !(block.pinned ?? false), current) } }) { change in
                    var edit = edits[block.id] ?? BlockChange()
                    change(&edit)
                    edits[block.id] = edit
                }
            }
            let addable = addOptions(current)
            // In a week the tray under the days offers the first of these; the picker is for when there are more.
            let inTray = plan.kind == "week" && !phone && addable.count <= Self.trayLimit
            if !plan.isLocked, !plan.isDrafting, !addable.isEmpty, !inTray {
                HStack {
                    RichMenuPicker(selection: $addKey, options: addable, placeholder: plan.by == "project" ? "Add a project…" : "Add a task…")
                        .accessibilityLabel(plan.by == "project" ? "Add a project" : "Add a task")
                    Button("Add") { if let key = addKey { addKey = nil; Task { await add(key) } } }.buttonStyle(.quiet).disabled(addKey == nil || busy != nil)
                }
            }
        }
    }

    /// A block's top or bottom edge dropped on the calendar: a new start and length, kept as an edit unless another block is there.
    private func resize(_ block: PlanBlock, start: Int, minutes: Int, among dayBlocks: [PlanBlock], free: [PlanSpan]) {
        var changed = block
        changed.minutes = minutes
        guard PlanDrag.placement(changed, at: start, among: dayBlocks, free: free) != .blocked else {
            session.show(.failure, "That would run past midnight.")
            return
        }
        var change = edits[block.id] ?? BlockChange()
        change.start = start
        change.minutes = minutes
        edits[block.id] = change
    }

    /// A block dropped on the calendar: kept as an edit (saved with Save or Approve & book) if the plan can have it there.
    private func move(_ block: PlanBlock, to start: Int, among dayBlocks: [PlanBlock], free: [PlanSpan]) {
        guard PlanDrag.placement(block, at: start, among: dayBlocks, free: free) != .blocked else {
            session.show(.failure, "That would run past midnight.")
            return
        }
        var change = edits[block.id] ?? BlockChange()
        change.start = start
        edits[block.id] = change
    }

    /// A block put over a meeting, outside working hours or on another block is allowed; its row says so.
    private func placementNote(_ block: PlanBlock, _ current: [PlanBlock]) -> String? {
        guard !plan.isLocked, let day = plan.days.first(where: { $0.day == Clock.day(block.startLocal) }) else { return nil }
        switch PlanDrag.placement(block, at: Clock.minutes(block.startLocal), among: current, free: day.free ?? []) {
        case .overlap: return "It overlaps another block."
        case .busy: return "Overlaps a meeting or is outside working hours."
        default: return nil
        }
    }

    /// What can be added: in a plan by project, any project with work that has no block yet (ranked or not, so one the plan did not weigh can
    /// still be put in); in a plan by task, the tasks worth planning that it has no block for.
    private func addOptions(_ current: [PlanBlock]) -> [RichMenuPicker<String?>.Option] {
        if plan.by == "project" {
            return (plan.projects ?? []).map { .init(String?.some($0.key), $0.title, detail: $0.open == 1 ? "1 open task" : "\($0.open) open tasks", mark: .color(Color(hex: $0.clientColor))) }
        }
        return plan.candidates.filter { candidate in !current.contains { $0.taskId == candidate.id } }.map { .init(String?.some(String($0.id)), $0.title) }
    }

    // MARK: Actions

    private func edit(_ blocks: [PlanBlock]) -> PlanPatch {
        PlanPatch(blocks: blocks.map { BlockEdit(id: $0.id, taskId: $0.taskId, startLocal: $0.startLocal, endLocal: $0.endLocal, reason: $0.reason, pinned: $0.pinned ?? false) })
    }

    private func save(_ current: [PlanBlock]) async throws -> Plan {
        try await session.client().send("PATCH", "/plans/\(plan.id)", body: edit(current))
    }

    /// `success` is shown when the change is done; `progress` when it only began (the AI is now working on it).
    private func run(_ name: String, success: String? = nil, progress: String? = nil, keepEdits: Bool = false, _ action: () async throws -> Plan) async {
        busy = name
        defer { busy = nil }
        do {
            let next = try await action()
            if !keepEdits { edits = [:] }
            onChange(next)
            if let success { session.show(.success, success) }
            if let progress { session.show(.progress, progress) }
            session.didChangeData()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }

    private func lock(_ current: [PlanBlock]) async {
        await run("lock", success: "Added \(current.count) \(current.count == 1 ? "event" : "events") to your calendar") {
            let saved = dirty ? try await save(current) : plan
            return try await session.client().send("POST", "/plans/\(saved.id)/lock")
        }
    }

    /// Ignores a calendar event (or counts it again); the API plans the day again, which replaces edits made here.
    private func toggle(_ event: PlanEvent) async {
        guard let key = event.key else { return }
        var keys = Set(plan.days.flatMap { $0.events }.filter { $0.ignored == true }.compactMap(\.key))
        let ignoring = !keys.contains(key)
        if ignoring { keys.insert(key) } else { keys.remove(key) }
        await run("ignore", success: ignoring ? "Ignoring \(event.title)" : "Counting \(event.title) again", keepEdits: true) {
            try await session.client().send("PUT", "/plans/\(plan.id)/ignored", body: IgnoredBody(ignored: Array(keys)))
        }
    }

    /// Plans again from scratch: the same request and settings, with ignored events counted as free. Replaces edits, but blocks you
    /// locked stay where they are: what was done to them (a move, the lock itself) is saved first.
    private func rerun() async {
        let current = blocks
        await run("rerun", progress: "Planning again") {
            if dirty { _ = try await save(current) }
            return try await started(session.client().send("POST", "/plans/\(plan.id)/rerun", body: EngineBody(engine: DevicePlanner.engine)))
        }
    }

    /// A lock is saved the moment it is set (with what you changed so far), so it is never lost to a re-run, a revision or leaving the page.
    private func setLock(_ block: PlanBlock, _ pinned: Bool, _ current: [PlanBlock]) async {
        var blocks = current
        if let index = blocks.firstIndex(where: { $0.id == block.id }) { blocks[index].pinned = pinned }
        await run("lock-block", success: pinned ? "Locked \(block.title): a re-run keeps it here" : "Unlocked \(block.title)") { try await save(blocks) }
    }

    private func add(_ key: String) async {
        let current = blocks
        let number = Int(key.dropFirst(plan.by == "project" ? 1 : 0))
        let body = plan.by != "project" ? TaskBody(taskId: number) : key.hasPrefix("p") ? TaskBody(projectId: number) : TaskBody(clientId: number)
        await run("add") {
            if dirty { _ = try await save(current) }
            return try await session.client().send("POST", "/plans/\(plan.id)/tasks", body: body)
        }
    }

    private func revise() async {
        let text = instruction.trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty else { return }
        instruction = ""
        // The AI works from what is saved, so what you changed so far is saved first.
        let current = blocks
        await run("revise", progress: "Asked AI to revise it") {
            if dirty { _ = try await save(current) }
            return try await started(session.client().send("POST", "/plans/\(plan.id)/revise", body: InstructionBody(instruction: text, engine: DevicePlanner.engine)))
        }
    }

    /// A plan the API left waiting on this device's AI model is answered by it.
    private func started(_ plan: Plan) -> Plan {
        DevicePlanner.start(plan, session: session)
        return plan
    }

    private func discard() async {
        busy = "discard"
        defer { busy = nil }
        do {
            try await session.client().delete("/plans/\(plan.id)")
            onDiscard()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

private struct GroupHeaderPlain: View {
    var title: String
    var body: some View {
        HStack(spacing: 8) {
            Text(title).font(Theme.heading)
            Spacer()
        }
    }
}

/// A month to choose the day (or week) to plan from: the chosen day, or the Monday-to-Sunday days of its week, in the accent color; today
/// ringed; days of the neighbouring months dimmed. The same seven columns at any width.
struct MiniCalendar: View {
    @Binding var selected: String
    /// Choosing a day chooses its whole week (Monday to Sunday).
    var week = false
    @State private var month: String

    private static let weekdays = ["S", "M", "T", "W", "T", "F", "S"]

    init(selected: Binding<String>, week: Bool = false) {
        _selected = selected
        self.week = week
        _month = State(initialValue: String(selected.wrappedValue.prefix(7)))
    }

    var body: some View {
        let today = Day.today()
        let chosen = week ? Set((0..<7).map { Day.adding($0, to: Day.monday(of: selected)) }) : [selected]
        VStack(spacing: 4) {
            HStack(spacing: 4) {
                Text(Day.monthLabel(month)).font(Theme.heading)
                Spacer()
                Button { month = Day.addingMonths(-1, to: month) } label: { Lucide("chevron-left").frame(width: 28, height: 28).contentShape(Rectangle()) }
                    .buttonStyle(.hoverIcon).foregroundStyle(Theme.secondary).accessibilityLabel("Previous month")
                Button { month = Day.addingMonths(1, to: month) } label: { Lucide("chevron-right").frame(width: 28, height: 28).contentShape(Rectangle()) }
                    .buttonStyle(.hoverIcon).foregroundStyle(Theme.secondary).accessibilityLabel("Next month")
            }
            HStack(spacing: 0) {
                ForEach(Array(Self.weekdays.enumerated()), id: \.offset) { _, name in
                    Text(name).font(Theme.tiny).foregroundStyle(Theme.tertiary).frame(maxWidth: .infinity)
                }
            }
            ForEach(Day.monthWeeks(month), id: \.first) { days in
                HStack(spacing: 0) {
                    ForEach(days, id: \.self) { day in cell(day, chosen: chosen.contains(day), today: today) }
                }
            }
        }
        .frame(maxWidth: 320)
        .frame(maxWidth: .infinity)
        .onChange(of: selected) { _, day in if !day.hasPrefix(month) { month = String(day.prefix(7)) } }
    }

    private func cell(_ day: String, chosen: Bool, today: String) -> some View {
        let dimmed = !day.hasPrefix(month)
        return Button { selected = week ? Day.monday(of: day) : day } label: {
            Text("\(Int(day.suffix(2)) ?? 0)")
                .font(Theme.small).monospacedDigit()
                .foregroundStyle(chosen ? Theme.onAccent : dimmed ? Theme.tertiary : day < today ? Theme.secondary : Theme.primary)
                .frame(maxWidth: .infinity, minHeight: Theme.scale > 1 ? 38 : 30)
                .background {
                    // A week is Monday to Sunday (as plans count it), so on a grid that starts on Sunday it can run over into the next row.
                    if chosen { (week ? AnyShape(RoundedRectangle(cornerRadius: Theme.radiusMedium)) : AnyShape(Circle())).fill(Theme.accent).padding(2) }
                    else if day == today && !chosen { Circle().strokeBorder(Theme.accent, lineWidth: 1.5).padding(2) }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Day.label(day) + (day == today ? ", today" : ""))
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }
}
