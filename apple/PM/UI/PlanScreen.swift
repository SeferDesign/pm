import SwiftUI

nonisolated struct PlanCreate: Encodable, Sendable {
    var kind: String
    var date: String
    var instruction: String?
    var claude: Bool
    /// "project" or "task"; left out, the planning setting decides.
    var by: String? = nil
}

nonisolated struct PlanPatch: Encodable, Sendable {
    var blocks: [BlockEdit]
}

nonisolated struct InstructionBody: Encodable, Sendable { var instruction: String }
nonisolated struct TaskBody: Encodable, Sendable { var taskId: Int }

/// Your day or week, planned from your calendars and tasks: propose, edit, approve and lock (which creates the calendar events).
struct PlanScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @State private var kind = "day"
    @State private var date = Day.today()
    @State private var plan: Plan?
    @State private var loaded = false
    @State private var failure: String?

    private var start: String { kind == "week" ? Day.monday(of: date) : date }

    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: "Plan", subtitle: kind == "week" ? "Week of \(Day.label(start))" : Day.label(date)) {
                HStack(spacing: 8) {
                    Picker("", selection: $kind) {
                        Text("Day").tag("day")
                        Text("Week").tag("week")
                    }
                    .pickerStyle(.segmented).labelsHidden().frame(width: 120)
                    Button { date = Day.adding(kind == "week" ? -7 : -1, to: date) } label: { Image(systemName: "chevron.left") }.buttonStyle(.quiet)
                    Button("Today") { date = Day.today() }.buttonStyle(.quiet)
                    Button { date = Day.adding(kind == "week" ? 7 : 1, to: date) } label: { Image(systemName: "chevron.right") }.buttonStyle(.quiet)
                }
            }
            Divider().overlay(Theme.divider)
            ScrollView {
                if let plan {
                    PlanBody(plan: plan, onChange: { self.plan = $0 }, onDiscard: { self.plan = nil; session.didChangeData() })
                        .id("\(plan.id)-\(plan.revision ?? 0)-\(plan.status)")
                } else if loaded {
                    PlanStart(kind: kind, date: start) { self.plan = $0 }
                } else if let failure {
                    EmptyNote(text: failure)
                } else {
                    ProgressView().controlSize(.small).frame(maxWidth: .infinity).padding(40)
                }
            }
        }
        .task(id: "\(kind)-\(start)-\(session.revision)") { await load() }
        .task(id: plan?.isDrafting == true) { await pollWhileDrafting() }
        .onAppear {
            if let request = router.planRequest {
                kind = request.kind
                date = request.date
                router.planRequest = nil
            }
        }
    }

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

private struct PlanStart: View {
    @Environment(AppSession.self) private var session
    var kind: String
    var date: String
    var created: (Plan) -> Void
    @State private var instruction = ""
    @State private var busy: String?
    @State private var by = "project"

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("pm looks at your calendars and your late, in-progress and upcoming tasks, then proposes where each fits. You approve it, or edit first. Nothing reaches your calendar until you lock it.")
                .font(Theme.body).foregroundStyle(Theme.secondary)
            TextField("Anything to keep in mind? (optional)", text: $instruction).textFieldStyle(.roundedBorder)
            Picker("Plan by", selection: $by) {
                Text("Project (\"Client - project\")").tag("project")
                Text("Task (one event per task)").tag("task")
            }
            .pickerStyle(.segmented)
            HStack {
                Button { Task { await make(claude: true) } } label: { Label(busy == "claude" ? "Planning…" : "Plan my \(kind) with AI", systemImage: "sparkles") }.buttonStyle(.prominent)
                Button(busy == "rules" ? "Planning…" : "Plan without AI") { Task { await make(claude: false) } }.buttonStyle(.quiet)
            }
            .disabled(busy != nil)
        }
        .frame(maxWidth: 520, alignment: .leading)
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .task {
            if let settings: PlanningSettings = try? await session.get("/planning/settings"), let planBy = settings.planBy { by = planBy }
        }
    }

    private func make(claude: Bool) async {
        busy = claude ? "claude" : "rules"
        defer { busy = nil }
        do {
            let text = instruction.trimmingCharacters(in: .whitespacesAndNewlines)
            created(try await session.client().send("POST", "/plans", body: PlanCreate(kind: kind, date: date, instruction: text.isEmpty ? nil : text, claude: claude, by: by)))
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// Changes to a block you have not saved yet: a new start time and length, or removal.
private struct BlockChange { var start: Int?; var minutes: Int?; var removed = false }

private struct PlanBody: View {
    @Environment(AppSession.self) private var session
    var plan: Plan
    var onChange: (Plan) -> Void
    var onDiscard: () -> Void
    @State private var edits: [String: BlockChange] = [:]
    @State private var busy: String?
    @State private var instruction = ""
    @State private var addID: Int?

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
    private var ignoredCount: Int { plan.days.reduce(0) { $0 + $1.events.filter { $0.ignored == true }.count } }

    var body: some View {
        let current = blocks
        VStack(alignment: .leading, spacing: 14) {
            header(current)
            if let note = plan.note { Text(note).font(Theme.small).foregroundStyle(Theme.secondary) }
            if let summary = plan.summary { Text(summary).font(Theme.body) }
            if !plan.problems.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(plan.problems, id: \.self) { Text($0).font(Theme.small).foregroundStyle(Theme.secondary) }
                }
                .padding(10).background(Theme.raised, in: RoundedRectangle(cornerRadius: 6))
            }
            if !plan.isLocked && !plan.isDrafting {
                Text(ignoredCount > 0 ? "The planner is ignoring \(ignoredCount) calendar \(ignoredCount == 1 ? "event" : "events"), so the time counts as free. Your calendar is unchanged. Click Re-run to plan again with that, or click an ignored event above the day to count it again." : "Click a calendar event to have the planner ignore it. Your calendar is never changed; Re-run then plans again with that time free.")
                    .font(Theme.small).foregroundStyle(Theme.secondary)
            }
            if plan.isDrafting { Text("The rule-based plan is below while the AI thinks. It needs `pm agent` running on this Mac.").font(Theme.small).foregroundStyle(Theme.secondary) }
            if current.isEmpty && !plan.isDrafting { Text("Nothing fits. Add a task below, or free some time on your calendar and plan again.").font(Theme.body).foregroundStyle(Theme.secondary) }

            if plan.kind == "week" {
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
        HStack(spacing: 10) {
            Chip(plan.isDrafting ? "AI is working on it" : plan.isLocked ? "Locked on your calendar" : "Proposed", systemImage: plan.isLocked ? "lock.fill" : plan.isDrafting ? "hourglass" : "doc.text", tint: plan.isLocked ? Theme.success : Theme.secondary)
            if plan.source == "claude" { Label("Planned by AI", systemImage: "sparkles").font(Theme.small).foregroundStyle(Theme.secondary) }
            else if plan.source == "rules" { Text("Planned by pm's rules").font(Theme.small).foregroundStyle(Theme.secondary) }
            Spacer()
            if plan.isLocked {
                Button("Unlock") { Task { await run("unlock") { try await session.client().send("POST", "/plans/\(plan.id)/unlock") } } }.buttonStyle(.quiet)
            } else {
                if dirty {
                    Button("Undo edits") { edits = [:] }.buttonStyle(.quiet)
                    Button("Save changes") { Task { await run("save") { try await save(current) } } }.buttonStyle(.quiet)
                }
                Button(busy == "rerun" ? "Planning…" : "Re-run") { Task { await rerun() } }.buttonStyle(.quiet)
                    .disabled(plan.isDrafting)
                    .help("Plan again from scratch with the same request and settings, counting the events you ignored as free. Replaces edits made here.")
                Button(busy == "lock" ? "Locking…" : dirty ? "Save & lock" : "Approve & lock") { Task { await lock(current) } }
                    .buttonStyle(.prominent).keyboardShortcut(.return, modifiers: .command)
                    .disabled(plan.isDrafting || current.isEmpty)
            }
            Button("Discard") { Task { await discard() } }.buttonStyle(.quiet)
        }
        .disabled(busy != nil)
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
                    Text("Ignored:").font(Theme.small).foregroundStyle(Theme.secondary)
                    ForEach(ignored) { event in
                        Button { Task { await toggle(event) } } label: {
                            Text("\(Clock.label(event.startLocal)) \(event.title)").font(Theme.small).strikethrough().lineLimit(1)
                                .padding(.horizontal, 8).padding(.vertical, 2)
                                .overlay(Capsule().strokeBorder(Theme.divider, style: StrokeStyle(lineWidth: 1, dash: [3, 2])))
                        }
                        .buttonStyle(.plain).foregroundStyle(Theme.secondary)
                        .disabled(plan.isLocked || plan.isDrafting || busy != nil)
                        .help("Ignored by the planner only; your calendar is not changed. Click to count it again")
                    }
                }
            }
            DayTimeline(events: day.events, blocks: dayBlocks, start: plan.settings.workStart, end: plan.settings.workEnd, compact: plan.kind == "week", onEvent: plan.isLocked || plan.isDrafting || busy != nil ? nil : { event in Task { await toggle(event) } })
        }
        .padding(12)
        .background(Theme.raised, in: RoundedRectangle(cornerRadius: 8))
        .frame(maxWidth: plan.kind == "week" ? nil : .infinity)
    }

    private func blockList(_ current: [PlanBlock]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            GroupHeaderPlain(title: "Blocks", count: current.count)
            ForEach(current) { block in
                BlockRow(block: block, locked: plan.isLocked, showDay: plan.kind == "week") { change in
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
                ForEach(plan.deferred, id: \.taskId) { Text("\($0.title ?? "Task \($0.taskId)"): \($0.reason ?? "")").font(Theme.small).foregroundStyle(Theme.secondary) }
            }
            if !plan.isLocked {
                Text("Ask AI to change it").font(Theme.small.weight(.medium)).foregroundStyle(Theme.secondary).padding(.top, 4)
                TextField("Keep the afternoon clear, and put the Acme work first", text: $instruction).textFieldStyle(.roundedBorder)
                    .onSubmit { Task { await revise() } }
                Button { Task { await revise() } } label: { Label(busy == "revise" ? "Asking…" : "Revise with AI", systemImage: "sparkles") }
                    .buttonStyle(.quiet).disabled(instruction.trimmingCharacters(in: .whitespaces).isEmpty || busy != nil || plan.isDrafting)
            }
        }
    }

    private func availableCandidates(_ current: [PlanBlock]) -> [PlanCandidate] {
        plan.candidates.filter { candidate in !current.contains { $0.taskId == candidate.id } }
    }

    // MARK: Actions

    private func edit(_ blocks: [PlanBlock]) -> PlanPatch {
        PlanPatch(blocks: blocks.map { BlockEdit(id: $0.id, taskId: $0.taskId, startLocal: $0.startLocal, endLocal: $0.endLocal, reason: $0.reason) })
    }

    private func save(_ current: [PlanBlock]) async throws -> Plan {
        try await session.client().send("PATCH", "/plans/\(plan.id)", body: edit(current))
    }

    private func run(_ name: String, success: String? = nil, keepEdits: Bool = false, _ action: () async throws -> Plan) async {
        busy = name
        defer { busy = nil }
        do {
            let next = try await action()
            if !keepEdits { edits = [:] }
            onChange(next)
            if let success { session.show(.success, success) }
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

    /// Plans again from scratch: the same request and settings, with ignored events counted as free. Replaces edits.
    private func rerun() async {
        await run("rerun", success: "Planning again") { try await session.client().send("POST", "/plans/\(plan.id)/rerun", body: ClaudeBody(claude: true)) }
    }

    private func add() async {
        guard let id = addID else { return }
        addID = nil
        await run("add") { try await session.client().send("POST", "/plans/\(plan.id)/tasks", body: TaskBody(taskId: id)) }
    }

    private func revise() async {
        let text = instruction.trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty else { return }
        instruction = ""
        await run("revise", success: "Asked the AI to revise it") { try await session.client().send("POST", "/plans/\(plan.id)/revise", body: InstructionBody(instruction: text)) }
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
    var edit: ((inout BlockChange) -> Void) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(block.title).font(Theme.body.weight(.medium)).lineLimit(2)
                    if let reason = block.reason, !reason.isEmpty { Text(reason).font(Theme.small).foregroundStyle(Theme.secondary) }
                    if let tasks = block.tasks, !tasks.isEmpty {
                        Text(tasks.map(\.title).joined(separator: " · ")).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(2)
                    }
                }
                Spacer()
                if locked {
                    Chip("On calendar", systemImage: "calendar.badge.checkmark", tint: Theme.success)
                } else {
                    Button { edit { $0.removed = true } } label: { Image(systemName: "xmark") }.buttonStyle(.plain).foregroundStyle(Theme.secondary).help("Remove from the plan")
                }
            }
            HStack(spacing: 8) {
                if showDay { Text(Day.label(Clock.day(block.startLocal))).font(Theme.small).foregroundStyle(Theme.secondary) }
                if locked {
                    Text("\(Clock.label(block.startLocal))–\(Clock.label(block.endLocal)) · \(Clock.duration(block.minutes))").font(Theme.small).foregroundStyle(Theme.secondary)
                } else {
                    DatePicker("", selection: startBinding, displayedComponents: .hourAndMinute).labelsHidden().plannerPickerStyle().frame(width: 100)
                    Stepper(value: minutesBinding, in: 5...480, step: 5) { Text(Clock.duration(block.minutes)).font(Theme.small).monospacedDigit() }.fixedSize()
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

/// One day laid out by the clock: calendar events in grey, planned work in colour. An hour of padding on each side of the work day.
struct DayTimeline: View {
    var events: [PlanEvent]
    var blocks: [PlanBlock]
    var start: String
    var end: String
    var compact = false
    /// Tapping an event ignores it (or counts it again). Nil: events are only shown.
    var onEvent: ((PlanEvent) -> Void)?

    private let pixelsPerHour: CGFloat = 52

    var body: some View {
        let from = max((Clock.minutes(start) - 30) / 60 * 60, 0)
        let to = min((Clock.minutes(end) + 30 + 59) / 60 * 60, 24 * 60)
        let hours = Array(stride(from: from, through: to, by: 60))
        func y(_ minutes: Int) -> CGFloat { CGFloat(min(max(minutes, from), to) - from) / 60 * pixelsPerHour }
        func span(_ startLocal: String, _ endLocal: String) -> (top: CGFloat, height: CGFloat, visible: Bool) {
            let a = Clock.minutes(startLocal)
            let b = Clock.day(endLocal) > Clock.day(startLocal) ? 24 * 60 : Clock.minutes(endLocal)
            return (y(a), max(y(b) - y(a), 14), b > from && a < to)
        }
        return ZStack(alignment: .topLeading) {
            ForEach(hours, id: \.self) { minutes in
                HStack(spacing: 4) {
                    if !compact { Text(Clock.label(Clock.text(minutes))).font(.system(size: 9)).foregroundStyle(Theme.tertiary).frame(width: 40, alignment: .trailing) }
                    Rectangle().fill(Theme.divider).frame(height: 1)
                }
                .offset(y: y(minutes) - 5)
            }
            // An ignored event takes no room in the plan: only a faint outline of its hour is left.
            ForEach(events.filter { $0.ignored == true && !$0.allDay }) { event in
                let place = span(event.startLocal, event.endLocal)
                if place.visible {
                    RoundedRectangle(cornerRadius: 4).strokeBorder(Theme.divider.opacity(0.8), style: StrokeStyle(lineWidth: 1, dash: [3, 2]))
                        .frame(maxWidth: .infinity, minHeight: place.height, maxHeight: place.height)
                        .padding(.leading, compact ? 0 : 46)
                        .offset(y: place.top)
                        .allowsHitTesting(false)
                }
            }
            ForEach(events.filter { $0.busy && $0.ignored != true && !$0.allDay }) { event in
                let place = span(event.startLocal, event.endLocal)
                if place.visible {
                    Text(event.title).font(.system(size: 11, weight: .medium)).foregroundStyle(Theme.secondary).lineLimit(2)
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .frame(maxWidth: .infinity, minHeight: place.height, maxHeight: place.height, alignment: .topLeading)
                        .background(Theme.selected, in: RoundedRectangle(cornerRadius: 4))
                        .contentShape(Rectangle())
                        .onTapGesture { onEvent?(event) }
                        .padding(.leading, compact ? 0 : 46)
                        .offset(y: place.top)
                        .help("\(event.title) (\(Clock.label(event.startLocal))–\(Clock.label(event.endLocal)))" + (onEvent == nil ? "" : ". Click to have the planner ignore it (your calendar is not changed)"))
                }
            }
            ForEach(blocks) { block in
                let place = span(block.startLocal, block.endLocal)
                VStack(alignment: .leading, spacing: 0) {
                    Text(block.title).font(.system(size: 11, weight: .medium)).lineLimit(2)
                    if place.height > 34 && !compact { Text("\(Clock.label(block.startLocal))–\(Clock.label(block.endLocal))").font(.system(size: 10)).opacity(0.8) }
                }
                .foregroundStyle(block.onCalendar ? Theme.success : Theme.accent)
                .padding(.horizontal, 6).padding(.vertical, 2)
                .frame(maxWidth: .infinity, minHeight: place.height, maxHeight: place.height, alignment: .topLeading)
                .background(Theme.canvas, in: RoundedRectangle(cornerRadius: 4))
                .background((block.onCalendar ? Theme.success : Theme.accent).opacity(0.16), in: RoundedRectangle(cornerRadius: 4))
                .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder((block.onCalendar ? Theme.success : Theme.accent).opacity(0.5), lineWidth: 1))
                .padding(.leading, compact ? 0 : 46).padding(.horizontal, 3)
                .offset(y: place.top)
                .help(block.reason.map { "\(block.title): \($0)" } ?? block.title)
            }
        }
        .frame(height: CGFloat(to - from) / 60 * pixelsPerHour, alignment: .topLeading)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("The day's calendar and planned work")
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
