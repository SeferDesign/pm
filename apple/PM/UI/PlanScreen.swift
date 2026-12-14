import SwiftUI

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
nonisolated struct TaskBody: Encodable, Sendable { var taskId: Int }

/// Your day or week, planned from your calendars and tasks: propose, edit, approve and book (which creates the calendar events).
struct PlanScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @State private var kind = "day"
    @State private var date = Day.planning()
    @State private var plan: Plan?
    @State private var loaded = false
    @State private var failure: String?

    /// Whether the day (or, in Week, the week) on screen is the one that has today in it: Today has nowhere to go.
    private var onToday: Bool { kind == "week" ? Day.monday(of: date) == Day.monday(of: Day.today()) : date == Day.today() }
    private var start: String { kind == "week" ? Day.monday(of: date) : date }
    /// Nothing is planned in the past: a day before today, or a week that is over (one that has begun is planned from today on).
    private var past: Bool { (kind == "week" ? Day.adding(6, to: start) : start) < Day.today() }

    var body: some View {
        VStack(spacing: 0) {
            // On the Mac Day | Week and the arrows are in the window's toolbar; the iPhone and iPad keep them in the title row.
            PageTitle(title: "Plan", subtitle: kind == "week" ? "Week of \(Day.label(start))" : Day.label(date)) {
                #if !os(macOS)
                HStack(spacing: 8) {
                    kindPicker
                    Button { step(-1) } label: { Lucide("chevron-left") }.buttonStyle(.quiet)
                    Button("Today") { date = Day.today() }.buttonStyle(.quiet).disabled(onToday)
                    Button { step(1) } label: { Lucide("chevron-right") }.buttonStyle(.quiet)
                }
                #endif
            }
            Divider().overlay(Theme.divider)
            if !past {
                // What is planned for the day (or week) against what it holds; the planner's own blocks are the plan, this is the tasks' days.
                let week = Day.monday(of: start)
                CapacityBannerLoader(from: start, to: kind == "week" ? Day.adding(6, to: start) : start, keep: { [kind, start] warning in
                    kind == "week" ? warning.weekStart == start : warning.day == start || warning.weekStart == week
                })
            }
            if plan == nil, loaded {
                // A form, like the others (Meeting, a new client): it is the page, not something inside a scroll view.
                PlanStart(kind: kind, date: start, past: past, selected: $date) { self.plan = $0 }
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
        #if os(macOS)
        .toolbar {
            ToolbarItemGroup(placement: .principal) {
                kindPicker
                Button { step(-1) } label: { Lucide("chevron-left", size: 16) }.help(kind == "week" ? "Previous week" : "Previous day").accessibilityLabel("Previous")
                Button("Today") { date = Day.today() }.disabled(onToday)
                Button { step(1) } label: { Lucide("chevron-right", size: 16) }.help(kind == "week" ? "Next week" : "Next day").accessibilityLabel("Next")
            }
        }
        #endif
        .task(id: "\(kind)-\(start)-\(session.revision)") { await load() }
        .onChange(of: router.todayRequests) { date = Day.today() }
        .task(id: plan?.isDrafting == true) { await pollWhileDrafting() }
        .onAppear {
            if let request = router.planRequest {
                kind = request.kind
                date = request.date
                router.planRequest = nil
            }
        }
    }

    private var kindPicker: some View {
        Picker("", selection: $kind) {
            Text("Day").tag("day")
            Text("Week").tag("week")
        }
        .pickerStyle(.segmented).labelsHidden().frame(width: 120)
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
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(3))
            guard let next: Plan = try? await session.get("/plans/\(current.id)") else { continue }
            if !next.isDrafting {
                plan = next
                session.show(.success, "AI proposed a plan")
                return
            }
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
    /// The page's chosen day: the mini calendar shows it (the week it is in, for a week) and changes it.
    @Binding var selected: String
    var created: (Plan) -> Void
    @State private var instruction = ""
    @State private var busy: String?
    @State private var by = "project"

    var body: some View {
        Form {
            Section {
                MiniCalendar(selected: $selected, week: kind == "week")
            }
            Section {
                TextField("Anything to keep in mind?", text: $instruction, prompt: Text("Optional, e.g. leave the afternoon clear"), axis: .vertical)
                    .lineLimit(1...4)
                LabeledContent("Plan by") {
                    RichMenuPicker(selection: $by, options: [
                        .init("project", "Project", mark: .symbol("folder-kanban")),
                        .init("task", "Task", mark: .symbol("list-todo"))
                    ])
                }
            } footer: {
                if past {
                    Text("Plans cannot be made for \(kind == "week" ? "a week" : "a day") before today.").foregroundStyle(Theme.danger)
                } else {
                    Text("Fits your tasks around your calendar. Nothing is booked until you approve it.")
                }
            }
            Section {
                HStack(spacing: 8) {
                    Button { Task { await make(claude: true) } } label: { Label(busy == "claude" ? "Planning…" : "Plan my \(kind) with AI", icon: "sparkles")}
                        .buttonStyle(.prominent).keyboardShortcut(.defaultAction)
                    Button(busy == "rules" ? "Planning…" : "Plan without AI") { Task { await make(claude: false) } }.buttonStyle(.quiet)
                }
                .disabled(busy != nil || past)
            }
        }
        .pageForm()
        .task {
            if let settings: PlanningSettings = try? await session.get("/planning/settings"), let planBy = settings.planBy { by = planBy }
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
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.divider))
            .shadow(color: .black.opacity(0.15), radius: 10, y: 3)
            .accessibilityElement(children: .combine)
            .accessibilityLabel("Planning, \(seconds) seconds")
        }
    }
}

/// Changes to a block you have not saved yet: a new start time and length, or removal (a lock is saved at once, not kept here).
private struct BlockChange { var start: Int?; var minutes: Int?; var removed = false }

struct PlanBody: View {
    @Environment(AppSession.self) private var session
    var plan: Plan
    var onChange: (Plan) -> Void
    var onDiscard: () -> Void
    @State private var edits: [String: BlockChange] = [:]
    @State private var busy: String?
    @State private var instruction = ""
    @State private var addID: Int?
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
        let current = blocks
        VStack(alignment: .leading, spacing: 14) {
            header(current)
            if let note = plan.note { Text(Clock.localize(note)).font(Theme.small).foregroundStyle(Theme.secondary) }
            if let summary = plan.summary { Text(Clock.localize(summary)).font(Theme.body) }
            if !plan.problems.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(plan.problems, id: \.self) { Text(Clock.localize($0)).font(Theme.small).foregroundStyle(Theme.secondary) }
                }
                .padding(10).background(Theme.raised, in: RoundedRectangle(cornerRadius: 6))
            }
            if !plan.isLocked && !plan.isDrafting {
                let lockedCount = current.filter { $0.pinned == true }.count
                VStack(alignment: .leading, spacing: 3) {
                    hint("Drag a block to move it, or pull its top or bottom edge to change its length. Save or Approve & book keeps the changes.")
                    hint("Lock a block to keep it where it is: Re-run and Ask AI replan everything else around it. A lock is saved straight away." + (lockedCount > 0 ? " \(lockedCount) locked now." : ""))
                    hint(ignoredCount > 0 ? "Ignoring \(ignoredCount) \(ignoredCount == 1 ? "event" : "events"). Re-run to use the free time. Your calendar is unchanged." : "Tap a meeting to ignore it, then Re-run. Your calendar is unchanged.")
                }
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
                    Text("Rules this plan follows (\(rules.count))").font(Theme.small.weight(.medium))
                }
                .padding(10).background(Theme.raised, in: RoundedRectangle(cornerRadius: 6))
            }
            if plan.isDrafting { Text(plan.deviceRequest == nil ? "A quick plan is shown while AI works. It needs `pm agent` running." : "A quick plan is shown while the AI model on this device works.").font(Theme.small).foregroundStyle(Theme.secondary) }
            if current.isEmpty && !plan.isDrafting { Text("Nothing fits. Add a task, or free up time and re-run.").font(Theme.body).foregroundStyle(Theme.secondary) }

            if phone {
                // One column, so each day gets the full width and its hour labels.
                ForEach(plan.days) { day in dayColumn(day, current) }
                blockList(current)
            } else if plan.kind == "week" {
                ScrollView(.horizontal) {
                    HStack(alignment: .top, spacing: 10) {
                        ForEach(plan.days) { day in dayColumn(day, current).frame(width: 190) }
                    }
                }
                blockList(current)
            } else {
                HStack(alignment: .top, spacing: 20) {
                    ForEach(plan.days) { day in dayColumn(day, current) }
                    blockList(current).frame(width: 340)
                }
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: Header

    private func header(_ current: [PlanBlock]) -> some View {
        let status = HStack(spacing: 10) {
            Chip(plan.isDrafting ? "AI is planning" : plan.isLocked ? "Booked" : "Proposed", icon: plan.isLocked ? "calendar-check" : plan.isDrafting ? "hourglass" : "file-text", tint: plan.isLocked ? Theme.success : Theme.secondary)
            if plan.source == "claude" || plan.source == "device" { Label(plan.source == "device" ? "By AI (Apple FM)" : "By AI (Claude)", icon: "sparkles").font(Theme.small).foregroundStyle(Theme.secondary) }
            else if plan.source == "rules" { Text("By rules").font(Theme.small).foregroundStyle(Theme.secondary) }
            if plan.origin == "auto" { Label("Planned automatically", icon: "calendar-clock").font(Theme.small).foregroundStyle(Theme.secondary) }
        }
        return Group {
            if phone {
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
        } else {
            if dirty {
                Button { edits = [:] } label: { Label("Undo", icon: "undo-2") }.buttonStyle(.quiet)
                Button { Task { await run("save") { try await save(current) } } } label: { Label("Save", icon: "save") }.buttonStyle(.quiet)
            }
            Button { Task { await rerun() } } label: { Label(busy == "rerun" ? "Planning…" : "Re-run", icon: "rotate-cw") }.buttonStyle(.quiet)
                .disabled(plan.isDrafting || past)
                .help("Plan again from scratch with the same request, counting ignored events as free. Replaces every block that is not locked.")
            if !primaryFirst { bookButton(current) }
        }
        Button { Task { await discard() } } label: { Label("Discard", icon: "trash-2") }.buttonStyle(.quiet)
    }

    private func bookButton(_ current: [PlanBlock]) -> some View {
        Button { Task { await lock(current) } } label: { Label(busy == "lock" ? "Booking…" : dirty ? "Save & book" : "Approve & book", icon: "calendar-plus") }
            .buttonStyle(.prominent).keyboardShortcut(.return, modifiers: .command)
            .disabled(plan.isDrafting || current.isEmpty)
    }

    // MARK: Days and blocks

    private func dayColumn(_ day: PlanDay, _ current: [PlanBlock]) -> some View {
        let dayBlocks = current.filter { Clock.day($0.startLocal) == day.day }
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(Day.label(day.day)).font(Theme.heading)
                Spacer()
                Text("\(Clock.duration(dayBlocks.reduce(0) { $0 + $1.minutes })) planned").font(Theme.small).foregroundStyle(Theme.secondary)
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
                .overlay(alignment: .center) { if plan.isDrafting { PlanningOverlay(engine: plan.deviceRequest == nil ? "Claude, through pm agent" : "Apple FM, on this device", compact: plan.kind == "week" && !phone) } }
        }
        .padding(phone ? 10 : 12)
        .background(Theme.raised, in: RoundedRectangle(cornerRadius: 8))
        .frame(maxWidth: plan.kind == "week" && !phone ? nil : .infinity)
    }

    private func hint(_ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text("•")
            Text(text).fixedSize(horizontal: false, vertical: true)
        }
        .font(Theme.small).foregroundStyle(Theme.secondary)
    }

    private func blockList(_ current: [PlanBlock]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            GroupHeaderPlain(title: "Blocks", count: current.count)
            if !plan.isLocked {
                // Above the blocks: it changes the whole plan, not one block. Locked blocks stay.
                VStack(alignment: .leading, spacing: 4) {
                    Text("Ask AI to change the plan (locked blocks stay)").font(Theme.small.weight(.medium)).foregroundStyle(Theme.secondary)
                    HStack {
                        TextField("For example: keep the afternoon clear", text: $instruction).textFieldStyle(.roundedBorder)
                            .onSubmit { Task { await revise() } }
                        Button { Task { await revise() } } label: { Label(busy == "revise" ? "Asking…" : "Revise", icon: "sparkles") }
                            .buttonStyle(.quiet).disabled(instruction.trimmingCharacters(in: .whitespaces).isEmpty || busy != nil || plan.isDrafting || past)
                    }
                }
            }
            ForEach(current) { block in
                BlockRow(block: block, locked: plan.isLocked, showDay: plan.kind == "week", note: placementNote(block, current), lockEnabled: busy == nil && !plan.isDrafting, toggleLock: { Task { await setLock(block, !(block.pinned ?? false), current) } }) { change in
                    var edit = edits[block.id] ?? BlockChange()
                    change(&edit)
                    edits[block.id] = edit
                }
            }
            if !plan.isLocked, !availableCandidates(current).isEmpty {
                HStack {
                    Picker("Add a task", selection: $addID) {
                        Text("Add a task…").tag(Int?.none)
                        ForEach(availableCandidates(current)) { Text($0.title).tag(Int?.some($0.id)) }
                    }
                    .labelsHidden()
                    Button("Add") { Task { await add() } }.buttonStyle(.quiet).disabled(addID == nil || busy != nil)
                }
            }
            if !plan.deferred.isEmpty {
                Text("Did not fit").font(Theme.small.weight(.medium)).foregroundStyle(Theme.secondary).padding(.top, 4)
                ForEach(plan.deferred, id: \.taskId) { Text("\($0.title ?? "Task \($0.taskId)"): \(Clock.localize($0.reason ?? ""))").font(Theme.small).foregroundStyle(Theme.secondary) }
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
        case .busy: return "Not in free time: it overlaps a meeting or is outside your working hours."
        default: return nil
        }
    }

    private func availableCandidates(_ current: [PlanBlock]) -> [PlanCandidate] {
        plan.candidates.filter { candidate in !current.contains { $0.taskId == candidate.id } }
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

    private func add() async {
        guard let id = addID else { return }
        addID = nil
        let current = blocks
        await run("add") {
            if dirty { _ = try await save(current) }
            return try await session.client().send("POST", "/plans/\(plan.id)/tasks", body: TaskBody(taskId: id))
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
    var count: Int
    var body: some View {
        HStack(spacing: 8) {
            Text(title).font(Theme.heading)
            Text("\(count)").font(Theme.small).foregroundStyle(Theme.secondary)
            Spacer()
        }
    }
}

private struct BlockRow: View {
    var block: PlanBlock
    var locked: Bool
    var showDay: Bool
    /// The block is over a meeting, outside working hours or on another block: allowed, with a quiet note.
    var note: String? = nil
    /// Setting or clearing the lock saves at once; it is off while another change is under way.
    var lockEnabled = true
    var toggleLock: () -> Void = {}
    var edit: ((inout BlockChange) -> Void) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(block.title).font(Theme.body.weight(.medium)).lineLimit(2)
                    if let reason = block.reason, !reason.isEmpty { Text(Clock.localize(reason)).font(Theme.small).foregroundStyle(Theme.secondary) }
                    if let tasks = block.tasks, !tasks.isEmpty {
                        Text(tasks.map(\.title).joined(separator: " · ")).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(2)
                    }
                }
                Spacer()
                if !locked {
                    HStack(spacing: 0) {
                        Button { toggleLock() } label: {
                            Label(block.pinned == true ? "Locked" : "Lock", icon: block.pinned == true ? "lock" : "lock-open").font(Theme.small.weight(block.pinned == true ? .semibold : .regular))
                                .padding(.horizontal, 8).frame(height: 28).contentShape(Rectangle())
                        }
                            .buttonStyle(.hover).foregroundStyle(block.pinned == true ? Theme.accent : Theme.secondary).disabled(!lockEnabled)
                            .help(block.pinned == true ? "Locked: Re-run and Ask AI leave it where it is. Click to unlock" : "Lock it so Re-run and Ask AI leave it where it is")
                            .accessibilityLabel(block.pinned == true ? "Unlock \(block.title)" : "Lock \(block.title)")
                            .accessibilityAddTraits(block.pinned == true ? .isSelected : [])
                        Button { edit { $0.removed = true } } label: { Lucide("x").frame(width: 28, height: 28).contentShape(Rectangle()) }.buttonStyle(.hover).foregroundStyle(Theme.secondary).help("Remove from the plan")
                            .accessibilityLabel("Remove \(block.title)")
                    }
                }
            }
            if let note {
                Text(note).font(Theme.tiny).foregroundStyle(Theme.inProgress)
            }
            HStack(spacing: 8) {
                if showDay { Text(Day.label(Clock.day(block.startLocal))).font(Theme.small).foregroundStyle(Theme.secondary) }
                if locked {
                    Text("\(Clock.label(block.startLocal))–\(Clock.label(block.endLocal)) · \(Clock.duration(block.minutes))").font(Theme.small).foregroundStyle(Theme.secondary)
                } else {
                    DatePicker("", selection: startBinding, displayedComponents: .hourAndMinute).labelsHidden().plannerPickerStyle().frame(width: 100)
                    // The length sits at the right, right-aligned in a space of its own, so "1h" becoming "1h 15m" does not move anything.
                    Spacer(minLength: 0)
                    Stepper(value: minutesBinding, in: 5...480, step: 5) {
                        Text(Clock.duration(block.minutes)).font(Theme.small).monospacedDigit().frame(width: 64 * Theme.scale, alignment: .trailing)
                    }
                    .fixedSize()
                }
            }
        }
        .padding(10)
        .background(Theme.raised, in: RoundedRectangle(cornerRadius: 8))
    }

    /// The start time as a `Date` on an arbitrary day, so the time picker can edit it; only the hour and minute are used.
    private var startBinding: Binding<Date> {
        Binding {
            Calendar.current.date(bySettingHour: Clock.minutes(block.startLocal) / 60, minute: Clock.minutes(block.startLocal) % 60, second: 0, of: .now) ?? .now
        } set: { date in
            let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
            edit { $0.start = (parts.hour ?? 0) * 60 + (parts.minute ?? 0) }
        }
    }

    private var minutesBinding: Binding<Int> {
        Binding { block.minutes } set: { value in edit { $0.minutes = value } }
    }
}

/// One day laid out by the clock: calendar events in grey, planned work in colour; anything that overlaps sits side by side.
/// Events marked Free are a dashed outline over the plan: they are not booked time, so work goes over them.
/// An hour of padding on each side of the work day. `compact` drops the hour labels, for a narrow column beside others.
struct DayTimeline: View {
    var events: [PlanEvent]
    var blocks: [PlanBlock]
    var start: String
    var end: String
    /// Time kept clear for lunch, drawn like a free event.
    var lunch: PlanSpan? = nil
    var compact = false
    /// Tapping an event ignores it (or counts it again). Nil: events are only shown.
    var onEvent: ((PlanEvent) -> Void)?
    /// With this, a block can be dragged up or down (on iPhone and iPad after a short press) and is told where it was dropped, as minutes into
    /// its day. It snaps to five minutes and stays inside the day on view.
    var onMoveBlock: ((PlanBlock, Int) -> Void)? = nil
    /// With this, the top and bottom edge of a block can be dragged to change when it starts or how long it is (the other edge stays); told the new
    /// start (minutes into the day) and length. `placement` judges the new span the same way.
    var onResizeBlock: ((PlanBlock, Int, Int) -> Void)? = nil
    /// How a block fares starting at a time: held so it would run past midnight it shows red (and the drop is refused); over time that is not free, or
    /// on another block, it is only outlined in amber with a note, and the drop is allowed (overlapping blocks are drawn side by side).
    var placement: ((PlanBlock, Int) -> PlanDrag.Placement)? = nil
    /// The block being dragged and where it would land now.
    @State private var dragged: Dragged?

    private struct Dragged: Equatable { var id: String; var start: Int; var minutes: Int; var edge: PlanDrag.Edge?; var how: PlanDrag.Placement }

    private let pixelsPerHour: CGFloat = 56
    /// The calendar's own coordinates, which stay put while a block is resized. An edge handle moves with its block, so measuring a drag in the handle's
    /// own coordinates would shift under the pointer with every step and make the block jitter.
    private static let space = "plan-timeline"
    private let minHeight: CGFloat = 20

    private enum Item { case event(PlanEvent), block(PlanBlock) }

    var body: some View {
        let from = max((Clock.minutes(start) - 30) / 60 * 60, 0)
        let to = min((Clock.minutes(end) + 30 + 59) / 60 * 60, 24 * 60)
        let hours = Array(stride(from: from, through: to, by: 60))
        let labelWidth: CGFloat = compact ? 0 : 46
        func y(_ minutes: Int) -> CGFloat { CGFloat(min(max(minutes, from), to) - from) / 60 * pixelsPerHour }
        func span(_ startLocal: String, _ endLocal: String) -> (top: CGFloat, height: CGFloat, visible: Bool) {
            let a = Clock.minutes(startLocal)
            let b = Clock.day(endLocal) > Clock.day(startLocal) ? 24 * 60 : Clock.minutes(endLocal)
            return (y(a), max(y(b) - y(a), minHeight), b > from && a < to)
        }
        let ignored = events.filter { $0.ignored == true && !$0.allDay && span($0.startLocal, $0.endLocal).visible }
        var freeSpans: [(id: String, label: String, top: CGFloat, height: CGFloat)] = events.filter { $0.free == true && $0.ignored != true && !$0.allDay && span($0.startLocal, $0.endLocal).visible }.map { event in
            let place = span(event.startLocal, event.endLocal)
            return ("f\(event.id)", "\(event.title) · Free", place.top, place.height)
        }
        if let lunch, span(lunch.startLocal, lunch.endLocal).visible {
            let place = span(lunch.startLocal, lunch.endLocal)
            freeSpans.append(("lunch", "Lunch", place.top, place.height))
        }
        let items: [(item: Item, id: String, top: CGFloat, height: CGFloat)] =
            events.filter { $0.busy && $0.ignored != true && !$0.allDay && span($0.startLocal, $0.endLocal).visible }.map { event in
                let place = span(event.startLocal, event.endLocal)
                return (.event(event), "e\(event.id)", place.top, place.height)
            } + blocks.map { block in
                let place = span(block.startLocal, block.endLocal)
                return (.block(block), "b\(block.id)", place.top, place.height)
            }
        let lanes = Lanes.layout(items.map { (top: Double($0.top), bottom: Double($0.top + $0.height)) })
        return GeometryReader { proxy in
            let width = max(proxy.size.width - labelWidth, 0)
            ZStack(alignment: .topLeading) {
                ForEach(hours, id: \.self) { minutes in
                    HStack(spacing: 4) {
                        if !compact { Text(Clock.label(Clock.text(minutes))).font(.system(size: 10)).foregroundStyle(Theme.tertiary).frame(width: 40, alignment: .trailing) }
                        Rectangle().fill(Theme.divider).frame(height: 1)
                    }
                    .offset(y: y(minutes) - 5)
                }
                // An ignored event takes no room in the plan: only a faint outline of its hour is left.
                ForEach(ignored) { event in
                    let place = span(event.startLocal, event.endLocal)
                    RoundedRectangle(cornerRadius: 4).strokeBorder(Theme.divider.opacity(0.8), style: StrokeStyle(lineWidth: 1, dash: [3, 2]))
                        .frame(width: width, height: place.height)
                        .offset(x: labelWidth, y: place.top)
                        .allowsHitTesting(false)
                }
                ForEach(Array(items.enumerated()), id: \.element.id) { index, entry in
                    let lane = lanes[index]
                    let laneWidth = width / CGFloat(lane.lanes)
                    let live = liveSpan(entry.item, top: entry.top, height: entry.height, y: y)
                    Group {
                        switch entry.item {
                        case .event(let event): eventView(event, height: entry.height)
                        case .block(let block): blockView(block, height: live.height, alone: lane.lanes == 1, from: from, to: to)
                        }
                    }
                    .frame(width: max(laneWidth - 2, 0), height: live.height, alignment: .topLeading)
                    .offset(x: labelWidth + laneWidth * CGFloat(lane.lane), y: live.top)
                    .zIndex(isDragged(entry.item) ? 1 : 0)
                    .gesture(blockDrag(entry.item, from: from, to: to), including: onMoveBlock != nil && isBlock(entry.item) ? .all : .subviews)
                }
                // Not booked time: an outline over the plan, so it shows even where work is booked over it.
                // Where a block or event sits over it, the label goes to the bottom corner on a solid chip, clear of that block's
                // own title, and a span too short to hold both shows only its outline.
                ForEach(freeSpans, id: \.id) { entry in
                    let covered = items.contains { $0.top < entry.top + entry.height && $0.top + $0.height > entry.top }
                    Group {
                        if !covered {
                            Text(entry.label).font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.secondary).lineLimit(max(Int((entry.height - 4) / 15), 1))
                                .padding(.horizontal, 6).padding(.vertical, 2)
                        } else if entry.height >= 40 {
                            Text(entry.label).font(.system(size: 11, weight: .medium)).foregroundStyle(Theme.secondary).lineLimit(1)
                                .padding(.horizontal, 4)
                                .background(Theme.canvas.opacity(0.9), in: RoundedRectangle(cornerRadius: 3))
                                .padding(2)
                        }
                    }
                        .frame(width: width, height: entry.height, alignment: covered ? .bottomTrailing : .topTrailing)
                        .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(Theme.secondary.opacity(0.5), style: StrokeStyle(lineWidth: 1, dash: [3, 2])))
                        .offset(x: labelWidth, y: entry.top)
                        .allowsHitTesting(false)
                }
            }
        }
        .frame(height: CGFloat(to - from) / 60 * pixelsPerHour, alignment: .topLeading)
        .coordinateSpace(name: Self.space)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("The day's calendar and planned work")
    }

    private func isBlock(_ item: Item) -> Bool {
        if case .block = item { return true }
        return false
    }

    private func isDragged(_ item: Item) -> Bool {
        if case .block(let block) = item { return dragged?.id == block.id }
        return false
    }

    /// Where a block is drawn: its own place, or the one it would land on while it is dragged or resized.
    private func liveSpan(_ item: Item, top: CGFloat, height: CGFloat, y: (Int) -> CGFloat) -> (top: CGFloat, height: CGFloat) {
        if case .block(let block) = item, let dragged, dragged.id == block.id {
            return (y(dragged.start), max(y(dragged.start + dragged.minutes) - y(dragged.start), minHeight))
        }
        return (top, height)
    }

    /// Follows the pointer: the block, or one of its edges (`edge`), moved by `translation` points. The plan changes when it is dropped.
    private func follow(_ block: PlanBlock, edge: PlanDrag.Edge?, translation: CGFloat, from: Int, to: Int) {
        let delta = Double(translation) / Double(pixelsPerHour) * 60
        let start = Clock.minutes(block.startLocal)
        let landed: (start: Int, minutes: Int)
        if let edge { landed = PlanDrag.resized(start: start, minutes: block.minutes, edge: edge, moved: delta, from: from, to: to) }
        else { landed = (PlanDrag.start(start, moved: delta, minutes: block.minutes, from: from, to: to), block.minutes) }
        var changed = block
        changed.minutes = landed.minutes
        let next = Dragged(id: block.id, start: landed.start, minutes: landed.minutes, edge: edge, how: placement?(changed, landed.start) ?? .ok)
        if next != dragged { dragged = next }
    }

    private func drop(_ block: PlanBlock) {
        let landed = dragged
        dragged = nil
        guard let landed, landed.id == block.id, landed.start != Clock.minutes(block.startLocal) || landed.minutes != block.minutes else { return }
        if landed.edge == nil { onMoveBlock?(block, landed.start) } else { onResizeBlock?(block, landed.start, landed.minutes) }
    }

    /// The gesture that moves a block (none for an event).
    private func blockDrag(_ item: Item, from: Int, to: Int) -> some Gesture {
        let block: PlanBlock? = { if case .block(let block) = item { return block }; return nil }()
        #if os(macOS)
        return DragGesture(minimumDistance: 4)
            .onChanged { if let block { follow(block, edge: nil, translation: $0.translation.height, from: from, to: to) } }
            .onEnded { _ in if let block { drop(block) } }
        #else
        // A touch that starts on a block first has to rest a moment, so a swipe over the calendar still scrolls the page.
        return LongPressGesture(minimumDuration: 0.25)
            .sequenced(before: DragGesture(minimumDistance: 0))
            .onChanged { value in if let block, case .second(true, let drag?) = value { follow(block, edge: nil, translation: drag.translation.height, from: from, to: to) } }
            .onEnded { _ in if let block { drop(block) } }
        #endif
    }

    /// The strip along a block's top or bottom edge that resizes it.
    private func edgeHandle(_ block: PlanBlock, _ edge: PlanDrag.Edge, from: Int, to: Int) -> some View {
        #if os(macOS)
        let thickness: CGFloat = 12
        #else
        let thickness: CGFloat = 16
        #endif
        // A small pill on the edge, so it is plain that the edge can be pulled.
        return Capsule().fill(Theme.secondary).frame(width: 32, height: 4)
            .frame(maxWidth: .infinity, minHeight: thickness, maxHeight: thickness, alignment: edge == .top ? .top : .bottom)
            .padding(.vertical, 1)
            .contentShape(Rectangle())
            #if os(macOS)
            .pointerStyle(.rowResize)
            #endif
            .gesture(DragGesture(minimumDistance: 2, coordinateSpace: .named(Self.space))
                .onChanged { follow(block, edge: edge, translation: $0.translation.height, from: from, to: to) }
                .onEnded { _ in drop(block) })
            .accessibilityHidden(true)
    }

    private func eventView(_ event: PlanEvent, height: CGFloat) -> some View {
        Text(event.title).font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.secondary).lineLimit(max(Int((height - 4) / 15), 1))
            .padding(.horizontal, 6).padding(.vertical, 2)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Theme.selected, in: RoundedRectangle(cornerRadius: 4))
            .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(Theme.secondary.opacity(0.3), lineWidth: 1))
            .contentShape(Rectangle())
            .onTapGesture { onEvent?(event) }
            .help("\(event.title) (\(Clock.label(event.startLocal))–\(Clock.label(event.endLocal)))" + (onEvent == nil ? "" : ". Click to ignore it (your calendar is not changed)"))
    }

    private func blockView(_ block: PlanBlock, height: CGFloat, alone: Bool, from: Int, to: Int) -> some View {
        let held = dragged?.id == block.id ? dragged : nil
        let tint = held?.how == .blocked ? Theme.danger : (held?.how == .busy || held?.how == .overlap) ? Theme.inProgress : block.onCalendar ? Theme.success : Theme.accent
        return VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: 4) {
                Text(block.title).font(.system(size: 12, weight: .medium)).lineLimit(max(Int((height - 4) / 15), 1))
                if block.pinned == true {
                    Spacer(minLength: 0)
                    Lucide("lock", size: 11).padding(.top, 1).accessibilityLabel("Locked")
                }
            }
            if let held { Text("\(Clock.label(Clock.text(held.start)))–\(Clock.label(Clock.text(held.start + held.minutes)))" + (held.how == .overlap ? " · overlaps another block" : held.how == .busy ? " · not free time" : held.how == .blocked ? " · past midnight" : "")).font(.system(size: 11)).opacity(0.8) }
            else if height > 36 && !compact && alone { Text("\(Clock.label(block.startLocal))–\(Clock.label(block.endLocal))").font(.system(size: 11)).opacity(0.8) }
        }
        .foregroundStyle(tint)
        .padding(.horizontal, 6).padding(.top, onResizeBlock == nil || height < 32 ? 2 : 8).padding(.bottom, 2)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Theme.canvas, in: RoundedRectangle(cornerRadius: 4))
        .background(tint.opacity(0.16), in: RoundedRectangle(cornerRadius: 4))
        .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(tint.opacity(0.5), lineWidth: 1))
        .overlay(alignment: .top) { if onResizeBlock != nil { edgeHandle(block, .top, from: from, to: to) } }
        .overlay(alignment: .bottom) { if onResizeBlock != nil { edgeHandle(block, .bottom, from: from, to: to) } }
        .help((block.reason.map { "\(block.title): \(Clock.localize($0))" } ?? block.title) + (block.pinned == true ? ". Locked: a re-run keeps it here" : "") + (onMoveBlock == nil ? "" : ". Drag to move it") + (onResizeBlock == nil ? "" : ", or its top or bottom edge to change when it starts or ends"))
    }
}

private extension View {
    /// A typed-in time field on the Mac; the compact picker on iPhone and iPad.
    @ViewBuilder func plannerPickerStyle() -> some View {
        #if os(macOS)
        datePickerStyle(.field)
        #else
        datePickerStyle(.compact)
        #endif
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
                    if chosen { (week ? AnyShape(RoundedRectangle(cornerRadius: 8)) : AnyShape(Circle())).fill(Theme.accent).padding(2) }
                    else if day == today && !chosen { Circle().strokeBorder(Theme.accent, lineWidth: 1.5).padding(2) }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Day.label(day) + (day == today ? ", today" : ""))
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }
}
