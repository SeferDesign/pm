import Foundation

/// One line of Today's combined view: the day's tasks and its plan side by side.
nonisolated enum CombinedRow: Identifiable, Hashable, Sendable {
    /// A calendar event: it spans both columns.
    case event(EventEntry)
    /// A task with no block in the plan: the left column only.
    case task(PMTask)
    /// A block of the plan (right) beside the tasks it is time for (left; none for a block that is not for a task in the list).
    case slot(PlanBlock, [PMTask])
    /// The lunch the plan assumed (nothing on the calendar says lunch, so it kept the time clear): across both columns.
    case lunch(PlanSpan)
    /// A stretch of the working day with nothing in it (Settings → Appearance → Show free time): across both columns, as long as it is, not drawn to scale.
    case free(PlanSpan)

    /// The tasks in the row.
    var tasks: [PMTask] {
        switch self {
        case .task(let task): [task]
        case .slot(_, let tasks): tasks
        default: []
        }
    }

    var id: String {
        switch self {
        case .event(let entry): "event-\(entry.id)"
        case .task(let task): "task-\(task.id)"
        case .slot(let block, _): "block-\(block.id)"
        case .lunch: "lunch"
        case .free(let span): "free-\(span.startLocal)"
        }
    }
}

nonisolated extension Day {
    /// What Today is called for a day: "Today", "Tomorrow", "Yesterday", else "Mon, Dec 15".
    static func pageTitle(_ day: String, today: String = Day.today()) -> String {
        let relative = relative(day, today: today)
        return relative == short(day) ? label(day) : relative
    }
}

nonisolated extension Day {
    /// The date shown beside a title that is a name for the day ("Today", "Tomorrow", "Yesterday"): "Mon, Dec 15". Nil when the title is the date itself.
    static func pageTitleDate(_ day: String, today: String = Day.today()) -> String? {
        relative(day, today: today) == short(day) ? nil : label(day)
    }
}

nonisolated extension Plan {
    /// Where the day's plan stands, for a day's heading: "Booked: 3h across 3 blocks", "Proposed: …", "AI is planning…".
    var statusText: String {
        if isDrafting { return "AI is planning…" }
        let summary = "\(Clock.duration(blocks.reduce(0) { $0 + $1.minutes })) across \(blocks.count) \(blocks.count == 1 ? "block" : "blocks")"
        return isLocked ? "Booked: \(summary)" : "Proposed: \(summary)"
    }
}

/// Today's tasks and the day's plan as one list in two columns (the tasks on the left, the plan's blocks on the right, each task beside its
/// own block) with the calendar's events across both. The same rules as `web/lib/combined.js`.
nonisolated enum CombinedDay {
    /// Whether the day has a plan worth showing this way: made (not still being drafted) and with blocks on `day`.
    static func isPlanned(_ plan: Plan?, day: String) -> Bool {
        guard let plan, !plan.isDrafting else { return false }
        return plan.blocks.contains { Clock.day($0.startLocal) == day }
    }

    /// The ids of the tasks a block is for, in order: its own task, then the ones a project block covers.
    static func taskIds(_ block: PlanBlock) -> [Int] {
        var seen = Set<Int>()
        return ([block.taskId].compactMap { $0 } + (block.tasks ?? []).map(\.id)).filter { seen.insert($0).inserted }
    }

    /// What a block's cell says: whose time it is, "Client - Project" (the tasks beside it no longer say). A block for tasks of several projects, or
    /// one with no task in the list, says its own title (a plan by project already titles its blocks that way).
    static func label(_ block: PlanBlock, tasks: [PMTask]) -> String {
        guard let first = tasks.first else { return block.title }
        let parts = [first.clientName, first.projectName].compactMap { $0 }.filter { !$0.isEmpty }
        let same = tasks.allSatisfy { $0.clientName == first.clientName && $0.projectName == first.projectName }
        return same && !parts.isEmpty ? parts.joined(separator: " - ") : block.title
    }

    /// The project a block is time for, as the address the app opens a project by ("client/project"): the one its tasks share. Nil when they have none or
    /// span several projects (the cell then opens the block's own task).
    static func projectRoute(_ tasks: [PMTask]) -> String? {
        guard let first = tasks.first, let id = first.projectId, let slug = first.projectSlug, let client = first.clientSlug else { return nil }
        return tasks.allSatisfy({ $0.projectId == id }) ? "\(client)/\(slug)" : nil
    }

    /// The stretches of the working day (`workStart` to `workEnd`, "HH:MM") with nothing in them: not an event that blocks time (a Free one, and an all-day one, do not),
    /// not a block of the plan, not the lunch it kept clear. Only gaps of `shortest` minutes or more; on today `after` (minutes since midnight, now) leaves out
    /// what is already over.
    static func freeSpans(day: String, workStart: String, workEnd: String, events: [CalendarEvent], blocks: [PlanBlock], lunch: PlanSpan?, after: Int? = nil, shortest: Int = 15) -> [PlanSpan] {
        func range(_ start: String, _ end: String) -> (Int, Int) {
            (Clock.day(start) < day ? 0 : Clock.minutes(start), Clock.day(end) > day ? 24 * 60 : Clock.minutes(end))
        }
        var taken = events.filter { !$0.allDay && ($0.free != true) && $0.days.contains(day) }.map { range($0.startLocal, $0.endLocal) }
        taken += blocks.filter { Clock.day($0.startLocal) == day }.map { range($0.startLocal, $0.endLocal) }
        if let lunch { taken.append(range(lunch.startLocal, lunch.endLocal)) }
        var cursor = max(Clock.minutes(workStart), after ?? 0)
        let end = Clock.minutes(workEnd)
        var spans: [PlanSpan] = []
        func close(_ upTo: Int) {
            if upTo - cursor >= shortest { spans.append(PlanSpan(startLocal: "\(day)T\(Clock.text(cursor))", endLocal: "\(day)T\(Clock.text(upTo))")) }
        }
        for item in taken.sorted(by: { $0.0 < $1.0 }) {
            if item.0 >= end { break }
            close(min(item.0, end))
            cursor = max(cursor, item.1)
        }
        close(end)
        return spans
    }

    /// The late tasks among the rows: those for a day before `day` (until 6am yesterday is not late yet).
    static func late(_ rows: [CombinedRow], day: String, today: String = Day.today()) -> [PMTask] {
        let before = min(day, Day.lateBefore(today: today))
        return rows.flatMap(\.tasks).filter { ($0.scheduledDay ?? before) < before }
    }

    /// The words that head the late tasks and, where they end, the rest ("Late", "Today"), by row id.
    static func labels(_ rows: [CombinedRow], day: String, today: String = Day.today()) -> [String: String] {
        let late = Set(late(rows, day: day, today: today).map(\.id))
        let loose = rows.compactMap { row -> PMTask? in if case .task(let task) = row { task } else { nil } }
        guard let first = loose.first(where: { late.contains($0.id) }) else { return [:] }
        var labels = [CombinedRow.task(first).id: "Late"]
        if let current = loose.first(where: { !late.contains($0.id) }) { labels[CombinedRow.task(current).id] = "Today" }
        return labels
    }

    /// All-day events first, then the tasks that have no block (late and important first, as on Today), then by the clock the day's timed
    /// events, the lunch the plan assumed and the plan's blocks, each block with the tasks it is for: a task is beside the first block that holds it. An event at the time of a block comes first.
    static func rows(day: String, today: String = Day.today(), tasks: [PMTask], events: [CalendarEvent], blocks: [PlanBlock], lunch: PlanSpan? = nil, free: [PlanSpan] = []) -> [CombinedRow] {
        let dayBlocks = blocks.enumerated().filter { Clock.day($0.element.startLocal) == day }.sorted { ($0.element.startLocal, $0.offset) < ($1.element.startLocal, $1.offset) }.map(\.element)
        let byId = Dictionary(tasks.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var claimed = Set<Int>()
        var slots: [(block: PlanBlock, tasks: [PMTask])] = []
        for block in dayBlocks {
            let mine = taskIds(block).filter { !claimed.contains($0) }.compactMap { byId[$0] }
            claimed.formUnion(mine.map(\.id))
            slots.append((block, mine))
        }
        let dayEvents = events.filter { $0.days.contains(day) }
        // The first part is the day's own ordering of all-day events and tasks with no time.
        let top = DayAgenda.entries(day: day, today: today, tasks: tasks.filter { !claimed.contains($0.id) }, events: dayEvents.filter(\.allDay)).map { entry -> CombinedRow in
            switch entry {
            case .event(let event): .event(event)
            case .task(let task, _): .task(task)
            }
        }
        func minutes(_ event: CalendarEvent) -> Int { Clock.day(event.startLocal) == day ? Clock.minutes(event.startLocal) : 0 }
        let timed: [(row: CombinedRow, minutes: Int, kind: Int)] =
            dayEvents.filter { !$0.allDay }.map { (.event(EventEntry(event: $0, day: day)), minutes($0), 0) }
            + (lunch.map { [(.lunch($0), Clock.minutes($0.startLocal), 1)] } ?? [])
            + slots.map { (.slot($0.block, $0.tasks), Clock.minutes($0.block.startLocal), 2) }
            + free.map { (.free($0), Clock.minutes($0.startLocal), 3) }
        let rest = timed.enumerated().sorted { ($0.element.minutes, $0.element.kind, $0.offset) < ($1.element.minutes, $1.element.kind, $1.offset) }.map(\.element.row)
        return top + rest
    }
}
