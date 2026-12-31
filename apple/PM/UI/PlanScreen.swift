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

/// `changes`: this app's device model can answer with changes to the plan.
nonisolated struct InstructionBody: Encodable, Sendable { var instruction: String; var engine: String? = nil; var changes = true }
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
    @Environment(\.brandCalm) private var brandCalm
    /// The calm Mac page is drawn for a day; a week keeps its own.
    private var calm: Bool {
        #if os(macOS)
        brandCalm && kind == "day"
        #else
        false
        #endif
    }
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
                PlanBody(plan: plan, onChange: { self.plan = $0 }, onDiscard: { self.plan = nil; session.didChangeData() }, top: { actions in AnyView(top(actions)) },
                         calm: calm && plan.kind == "day", calmMenu: AnyView(dayMenu))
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
        #if !os(macOS)
        .navigationDestination(isPresented: $showingWeek) { WeekScreen(week: start).background(Theme.canvas) }
        #endif
        // Before there is a plan the page is its form.
        .environment(\.brandHeaderWidth, plan == nil && loaded ? BrandLayout.formWidth : BrandLayout.pageWidth)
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

    /// On the Mac Day | Week is in the middle of the header.
    private var macKindPicker: AnyView? {
        #if os(macOS)
        AnyView(kindPicker)
        #else
        nil
        #endif
    }

    /// The title row, with the capacity banner under it. `actions` (the Mac's plan buttons) sit at the right of the title.
    private func top(_ actions: AnyView?) -> some View {
        VStack(spacing: 0) {
            // On the Mac Day | Week is in the window's toolbar; the iPhone and iPad keep it in the title row. The arrows sit by the date
            // on every platform: in the toolbar a narrow window dropped them into the overflow menu.
            if calm {
                PageTitle(title: "Plan", detail: [Day.label(date), session.daysOff[date]].compactMap(\.self).joined(separator: ", "), newTask: false, back: { router.show(.today) }) {
                    if let actions {
                        actions
                    } else {
                        Menu { dayMenu } label: { Lucide("ellipsis", size: 16).foregroundStyle(Theme.secondary).frame(width: 26, height: 26).contentShape(Rectangle()) }
                            .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).menuIcons().fixedSize().accessibilityLabel("More")
                    }
                }
            } else {
            PageTitle(title: "Plan", subtitle: kind == "week" ? "Week of \(Day.label(start))" : [Day.label(date), session.daysOff[date]].compactMap(\.self).joined(separator: ", "), centre: macKindPicker) {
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
            HeaderRule()
            }
            if !past {
                // What is planned for the day (or week) against what it holds; the planner's own blocks are the plan, this is the tasks' days.
                let week = Day.monday(of: start)
                CapacityBannerLoader(from: start, to: kind == "week" ? Day.adding(6, to: start) : start, keep: { [kind, start] warning in
                    kind == "week" ? warning.weekStart == start : warning.day == start || warning.weekStart == week
                })
            }
        }
    }

    /// The calm day's way to another day, and to the week.
    @ViewBuilder private var dayMenu: some View {
        Section {
            Button("Previous day", icon: "chevron-left") { step(-1) }
            Button("Next day", icon: "chevron-right") { step(1) }
            Button("Back to today", icon: "calendar-check") { date = Day.today() }.disabled(onToday)
        }
        Section {
            Button("Week", icon: "calendar-days") { kind = "week" }
            Button("Overview", icon: "calendar-clock") { router.openWeek(start) }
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
            .scrollColumn(inset: 20)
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
    /// The Mac's calm day: the calendar beside what it adds up to, with the page's buttons and ⋯ menu in the title row.
    var calm = false
    var calmMenu: AnyView? = nil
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
        if calm, let top {
            calmBody(top)
        } else if let top {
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
        let shown = plan.isDrafting && plan.revising != true ? current.filter { $0.pinned == true } : current
        VStack(alignment: .leading, spacing: 14) {
            header(current)
            if let summary = plan.summary, !plan.isDrafting { Text(Clock.localize(summary)).font(Theme.body) }
            if let note = plan.note, !plan.isDrafting { Text(Clock.localize(note)).font(Theme.small).foregroundStyle(Theme.secondary) }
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
            if plan.isDrafting { Text(plan.revising == true ? "AI is changing the plan." : plan.deviceRequest == nil ? "AI is planning: \(shown.isEmpty ? "the blocks" : "the other blocks") appear when it is done. It needs the Mac helper running." : "The AI model on this device is planning: \(shown.isEmpty ? "the blocks" : "the other blocks") appear when it is done.").font(Theme.small).foregroundStyle(Theme.secondary) }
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

    // MARK: The calm day

    private static let inspectorWidth: CGFloat = 328

    private func calmBody(_ top: (AnyView) -> AnyView) -> some View {
        let current = blocks
        let shown = plan.isDrafting && plan.revising != true ? current.filter { $0.pinned == true } : current
        return VStack(spacing: 0) {
            top(AnyView(calmActions(current).disabled(busy != nil)))
            HStack(spacing: 0) {
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(plan.days) { day in calmDay(day, shown) }
                    }
                    .padding(.horizontal, 24).padding(.top, 16).padding(.bottom, 24)
                }
                ScrollView {
                    calmSummary(current, shown: shown)
                        .padding(.horizontal, 24).padding(.top, 10).padding(.bottom, 24)
                }
                .frame(width: Self.inspectorWidth)
            }
            .sheetSplit(trailing: Self.inspectorWidth)
        }
    }

    @ViewBuilder private func calmDay(_ day: PlanDay, _ shown: [PlanBlock]) -> some View {
        let dayBlocks = shown.filter { Clock.day($0.startLocal) == day.day }
        let editable = !plan.isLocked && !plan.isDrafting && busy == nil
        let ignored = day.events.filter { $0.ignored == true }
        if !ignored.isEmpty {
            FlowLayout(spacing: 12) {
                Text("Ignored").foregroundStyle(Theme.tertiary)
                ForEach(ignored) { event in
                    Button("\(Clock.label(event.startLocal)) \(event.title)") { Task { await toggle(event) } }
                        .buttonStyle(.plain).foregroundStyle(Theme.secondary).disabled(!editable).help("Ignored by the planner only. Click to count it again")
                }
            }
            .font(BrandFont.sized(12)).padding(.bottom, 14)
        }
        DayTimeline(events: day.events, blocks: dayBlocks, start: plan.settings.workStart, end: plan.settings.workEnd, lunch: day.lunch,
                    onEvent: editable ? { event in Task { await toggle(event) } } : nil,
                    onMoveBlock: editable ? { block, start in move(block, to: start, among: dayBlocks, free: day.free ?? []) } : nil,
                    onResizeBlock: editable ? { block, start, minutes in resize(block, start: start, minutes: minutes, among: dayBlocks, free: day.free ?? []) } : nil,
                    placement: { block, start in PlanDrag.placement(block, at: start, among: dayBlocks, free: day.free ?? []) },
                    calm: true,
                    menu: plan.isLocked || plan.isDrafting ? nil : { block in AnyView(blockMenu(block)) })
            .opacity(plan.isDrafting ? 0.45 : 1)
            .overlay(alignment: .center) { if plan.isDrafting { PlanningOverlay(engine: plan.deviceRequest == nil ? "AI, through the Mac helper" : "Apple FM, on this device", compact: false) } }
    }

    @ViewBuilder private func blockMenu(_ block: PlanBlock) -> some View {
        let pinned = block.pinned == true
        Button(pinned ? "Unlock" : "Lock", icon: pinned ? "lock-open" : "lock") { Task { await setLock(block, !pinned, blocks) } }.disabled(busy != nil)
        Button("Remove from plan", icon: "x") {
            var change = edits[block.id] ?? BlockChange()
            change.removed = true
            edits[block.id] = change
        }
    }

    /// Save and Undo while something is changed, re-run, the one button that matters, and the rest under ⋯.
    private func calmActions(_ current: [PlanBlock]) -> some View {
        HStack(spacing: 18) {
            if plan.isLocked {
                Button("Unbook") { Task { await run("unlock") { try await session.client().send("POST", "/plans/\(plan.id)/unlock") } } }
                    .buttonStyle(.plain).font(BrandFont.sized(14)).foregroundStyle(Theme.secondary).help("Take this plan's events off your calendar")
            } else {
                if dirty {
                    Group {
                        Button("Undo") { edits = [:] }.help("Undo what you changed")
                        Button("Save") { Task { await run("save") { try await save(current) } } }.help("Save what you changed")
                    }
                    .buttonStyle(.plain).font(BrandFont.sized(14)).foregroundStyle(Theme.secondary)
                }
                Button { Task { await rerun() } } label: { Lucide("refresh-cw", size: 15).foregroundStyle(Theme.secondary) }
                    .buttonStyle(.hoverIcon).disabled(plan.isDrafting || past).help("Re-run: re-plan, keeping locked and added blocks").accessibilityLabel("Re-run")
                Button(busy == "lock" ? "Booking…" : dirty ? "Save & book" : "Approve & book") { Task { await lock(current) } }
                    .buttonStyle(.prominent).keyboardShortcut(.return, modifiers: .command).disabled(plan.isDrafting || current.isEmpty)
            }
            Menu {
                if let calmMenu { calmMenu }
                Section { Button("Discard plan", icon: "trash-2", role: .destructive) { Task { await discard() } } }
            } label: {
                Lucide("ellipsis", size: 16).foregroundStyle(Theme.secondary).frame(width: 26, height: 26).contentShape(Rectangle())
            }
            .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).menuIcons().fixedSize().accessibilityLabel("More")
        }
        .padding(.trailing, 12)
        // The column beside the calendar starts where the buttons end.
        .padding(.trailing, Self.inspectorWidth)
    }

    @ViewBuilder private func calmSummary(_ current: [PlanBlock], shown: [PlanBlock]) -> some View {
        let lines = PlanBlock.totals(shown)
        VStack(alignment: .leading, spacing: 0) {
            Text("\(Clock.duration(shown.reduce(0) { $0 + $1.minutes })) planned").font(BrandFont.sized(13, weight: .semibold)).accessibilityAddTraits(.isHeader)
            Theme.divider.frame(height: 1).padding(.top, 8).padding(.bottom, 2)
            ForEach(lines, id: \.title) { line in
                HStack(alignment: .firstTextBaseline) {
                    Text(line.title).font(BrandFont.sized(14))
                    Spacer(minLength: 12)
                    Text(Clock.duration(line.minutes)).font(BrandFont.sized(12)).foregroundStyle(Theme.secondary)
                }
                .padding(.vertical, 9)
                .accessibilityElement(children: .combine)
            }
            calmAdd(current)
            if !plan.deferred.isEmpty && !plan.isDrafting {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Did not fit").font(BrandFont.sized(12, weight: .semibold)).foregroundStyle(Theme.inProgress)
                    ForEach(plan.deferred, id: \.taskId) { item in
                        Text(item.title ?? "A task").font(BrandFont.sized(14)).fixedSize(horizontal: false, vertical: true).help(Clock.localize(item.reason ?? ""))
                    }
                }
                .padding(.top, 20)
            }
            ForEach(Array(([plan.isDrafting ? nil : plan.note].compactMap(\.self) + plan.problems + current.compactMap { block in placementNote(block, current).map { "\(block.title): \($0)" } }).enumerated()), id: \.offset) { _, problem in
                Text(Clock.localize(problem)).font(BrandFont.sized(12)).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true).padding(.top, 12)
            }
            if !plan.isLocked && !past {
                HStack(spacing: 10) {
                    TextField("Ask AI to change the plan", text: $instruction).textFieldStyle(.plain).font(BrandFont.sized(14)).onSubmit { Task { await revise() } }
                    Button { Task { await revise() } } label: { Lucide("arrow-up", size: 15).foregroundStyle(instruction.isEmpty ? Theme.tertiary : Theme.accent) }
                        .buttonStyle(.plain).disabled(instruction.trimmingCharacters(in: .whitespaces).isEmpty || busy != nil || plan.isDrafting)
                        .help("Locked blocks stay").accessibilityLabel("Revise")
                }
                .padding(.horizontal, 12).frame(height: 37)
                .background(Theme.hover, in: RoundedRectangle(cornerRadius: BrandLayout.radiusMedium))
                .padding(.top, 28)
            }
            if (plan.summary?.isEmpty == false || plan.rules?.isEmpty == false) && !plan.isDrafting {
                DisclosureGroup("Why this plan") {
                    VStack(alignment: .leading, spacing: 6) {
                        if let summary = plan.summary { Text(Clock.localize(summary)) }
                        ForEach(plan.rules ?? []) { Text("• " + Clock.localize($0.text)) }
                    }
                    .fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading).padding(.top, 6)
                }
                .font(BrandFont.sized(12)).foregroundStyle(Theme.secondary).padding(.top, 20)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Under what is planned, since that is where an addition shows up. Choosing adds it.
    @ViewBuilder private func calmAdd(_ current: [PlanBlock]) -> some View {
        let addable = addOptions(current)
        if !plan.isLocked, !plan.isDrafting, !addable.isEmpty {
            RichMenuPicker(selection: Binding<String?>(get: { nil }, set: { if let key = $0 { Task { await add(key) } } }), options: addable, placeholder: addLabel, quiet: true)
                .disabled(busy != nil)
                // The field's own padding would set its words in from the rows above.
                .padding(.horizontal, -8).padding(.top, 6)
        }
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
        if plan.by == "project" { return (plan.projects ?? []).filter { $0.open > 0 }.map { ($0.key, $0.title, Color(hex: $0.clientColor)) } }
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
                .help("Re-plan with ignored events free. Keeps locked and added blocks.")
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
                    RichMenuPicker(selection: $addKey, options: addable, placeholder: "\(addLabel)…")
                        .accessibilityLabel(addLabel)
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

    private var addLabel: String { plan.by == "project" ? "Add a project" : "Add a task or project" }

    /// What can be added: any active client or project with no block yet, and in a plan by task the tasks worth planning too.
    private func addOptions(_ current: [PlanBlock]) -> [RichMenuPicker<String?>.Option] {
        let tasks: [RichMenuPicker<String?>.Option] = plan.by == "project" ? [] : plan.candidates.filter { candidate in !current.contains { $0.taskId == candidate.id } }.map { .init(String?.some(String($0.id)), $0.title) }
        return tasks + (plan.projects ?? []).map { .init(String?.some($0.key), $0.title, detail: $0.open == 1 ? "1 open task" : $0.open > 0 ? "\($0.open) open tasks" : nil, mark: .color(Color(hex: $0.clientColor))) }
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
        let body = key.hasPrefix("p") ? TaskBody(projectId: Int(key.dropFirst())) : key.hasPrefix("c") ? TaskBody(clientId: Int(key.dropFirst())) : TaskBody(taskId: Int(key))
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
