import SwiftUI
import SeferUI
import SeferBrand

/// A day on Today: one band for each booked block of the plan, its tasks on the left and the block's card on the right, with what is late in a
/// band on top and lunch, events and free time as thin lines between. Without a plan the tasks are rows and the events lines. A narrow screen
/// stacks them: each block's line over its tasks. As the web's `CombinedDay`.
struct CombinedDayView: View {
    var rows: [CombinedRow]
    var day = Day.today()
    var plan: Plan?
    /// Stacked whatever the width (the iPhone); otherwise the width decides.
    var stacked = false
    @State private var width: CGFloat = 1000
    /// The late tasks past the first few, shown.
    @State private var allLate = false
    private static let lateShown = 4

    private var isCompact: Bool { stacked || width < 560 }
    // An open iPhone Duo splits the two at the fold.
    private var planWidth: CGFloat { !Platform.hasTaskPane ? (width * 0.46).rounded() : width < 760 ? 220 : 276 }
    private var hasPlan: Bool { rows.contains { if case .slot = $0 { true } else { false } } }

    var body: some View {
        VStack(spacing: isCompact ? 0 : 4) {
            // Birthdays are a small strip above the rows, not rows among them.
            let birthdays = rows.compactMap { row -> EventEntry? in if case .event(let entry) = row, entry.event.isBirthday { entry } else { nil } }
            if !birthdays.isEmpty {
                BirthdayStrip(entries: birthdays)
                Hairline()
            }
            ForEach(DayBand.bands(rows, day: day)) { band($0) }
        }
        .padding(.top, 8)
        .padding(.horizontal, isCompact ? 0 : 16)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .rowsLeaving(rows.map(\.id))
        .preference(key: ListRowsKey.self, value: rows.flatMap(\.tasks).map { ListRow(id: "agenda/\($0.id)", task: $0) })
    }

    @ViewBuilder private func band(_ band: DayBand) -> some View {
        switch band {
        case .tasks(let label, let every):
            // A long late list folds, so the day is in sight.
            let folded = label == "Late" && !allLate && every.count > Self.lateShown + 1
            let tasks = folded ? Array(every.prefix(Self.lateShown)) : every
            let more = every.count - tasks.count
            if isCompact {
                VStack(spacing: 0) {
                    if let label { heading(label, tint: label == "Late" ? Theme.danger : Theme.secondary) { if label == "Late" { moveAll } } }
                    taskList(tasks).padding(.horizontal, 10)
                    if folded { moreLate(more).padding(.horizontal, 10) }
                }
            } else {
                columns {
                    VStack(alignment: .trailing, spacing: 2) {
                        if let label {
                            Text(label).font(BrandFont.sized(12, weight: .medium)).foregroundStyle(label == "Late" ? Theme.danger : Theme.tertiary)
                                .accessibilityAddTraits(.isHeader)
                        }
                        if label == "Late" { moveAll }
                    }
                } left: {
                    VStack(spacing: 0) {
                        taskList(tasks)
                        if folded { moreLate(more) }
                    }
                } right: {
                    Color.clear
                }
            }
        case .block(let block, let tasks):
            TimelineView(.everyMinute) { context in
                let left = block.minutesLeft(at: context.date)
                // The first task still to do in the block the clock is in gets the card.
                let featured = left == nil ? nil : tasks.first { !$0.isDone && !$0.awaitsScheduledRun }?.id
                if isCompact {
                    VStack(spacing: 0) {
                        CompactBlockLine(block: block, tasks: tasks, minutesLeft: left)
                        taskList(tasks, featured: featured).padding(.horizontal, 10)
                    }
                } else {
                    columns {
                        time(block.startLocal, isNow: left != nil)
                    } left: {
                        taskList(tasks, featured: featured)
                            .padding(featured == nil ? 0 : 6)
                            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                            .background(left == nil ? Color.clear : Theme.accentSoft, in: RoundedRectangle(cornerRadius: Theme.radius))
                    } right: {
                        BlockCell(block: block, tasks: tasks, minutesLeft: left)
                    }
                }
            }
        case .event(let entry):
            EventLine(entry: entry) { ended, label in
                line(entry.event.allDay ? nil : entry.event.startLocal, label).opacity(ended ? 0.55 : 1)
            }
        case .lunch(let span):
            LunchLine(span: span) { line(span.startLocal, LineLabel(title: "Lunch", length: span.length)) }
        case .free(let span):
            line(span.startLocal, LineLabel(title: "Free", length: span.length))
                .help("\(Clock.label(span.startLocal)) – \(Clock.label(span.endLocal))")
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Free for \(span.length), \(Clock.label(span.startLocal)) to \(Clock.label(span.endLocal))")
        }
    }

    private func moreLate(_ count: Int) -> some View {
        Button { allLate = true } label: {
            HStack(spacing: 12) { Lucide("chevron-right", size: 15).frame(width: 15); Text("\(count) more").font(BrandFont.sized(14)) }
                .foregroundStyle(Theme.secondary).padding(.horizontal, 10).frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityLabel("Show \(count) more late tasks")
    }

    @ViewBuilder private var moveAll: some View {
        let late = CombinedDay.late(rows, day: day)
        if day == Day.today(), !late.isEmpty { MoveOverdueButton(tasks: late, plain: true) }
    }

    private func time(_ start: String, isNow: Bool = false) -> some View {
        Text(Clock.figures(start)).font(BrandFont.sized(12, weight: isNow ? .semibold : .regular)).monospacedDigit()
            .foregroundStyle(isNow ? Theme.accent : Theme.tertiary).lineLimit(1).fixedSize()
    }

    /// One band across the columns, each part as tall as the tallest: the time, the tasks and, with a plan, the plan's column.
    private func columns(@ViewBuilder gutter: () -> some View, @ViewBuilder left: () -> some View, @ViewBuilder right: () -> some View) -> some View {
        HStack(alignment: .top, spacing: 0) {
            gutter().frame(width: CombinedColumn.time, alignment: .trailing).padding(.trailing, CombinedColumn.gap).padding(.top, 11)
            left().frame(maxWidth: .infinity, minHeight: CombinedColumn.row, maxHeight: .infinity, alignment: .top)
            if hasPlan {
                right().frame(width: planWidth).frame(maxHeight: .infinity, alignment: .top).padding(.leading, CombinedColumn.gap)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    /// Lunch, an event or free time: its time, a line across the tasks' side and what it is at the right.
    @ViewBuilder private func line(_ start: String?, _ label: LineLabel) -> some View {
        if isCompact {
            HStack(spacing: 10) {
                if let start { time(start) }
                Theme.divider.frame(height: 1)
                label.frame(maxWidth: 260, alignment: .trailing).layoutPriority(1)
            }
            .padding(.horizontal, 20).frame(minHeight: CombinedColumn.row)
        } else {
            HStack(spacing: 0) {
                Group { if let start { time(start) } else { Color.clear.frame(height: 1) } }
                    .frame(width: CombinedColumn.time, alignment: .trailing).padding(.trailing, CombinedColumn.gap)
                Theme.divider.frame(height: 1).frame(maxWidth: .infinity)
                if hasPlan {
                    label.padding(.horizontal, 14).frame(width: planWidth, alignment: .leading).padding(.leading, CombinedColumn.gap)
                } else {
                    label.fixedSize().padding(.leading, 12)
                }
            }
            .frame(minHeight: CombinedColumn.row - 4)
        }
    }

    private func taskList(_ tasks: [PMTask], featured: Int? = nil) -> some View {
        VStack(spacing: 0) {
            ForEach(tasks) { task in
                if task.id == featured { FeaturedTaskRow(task: task).padding(.bottom, 2) } else { DayTaskRow(task: task, showProject: !hasPlan) }
            }
        }
        .rowsLeaving(tasks.map(\.id))
    }

    private func heading(_ text: String, tint: Color, @ViewBuilder trailing: () -> some View) -> some View {
        HStack(spacing: 10) {
            Text(text).font(BrandFont.sized(13, weight: .semibold)).foregroundStyle(tint).accessibilityAddTraits(.isHeader)
            Spacer(minLength: 8)
            trailing()
        }
        .padding(.horizontal, 20).padding(.top, 14).padding(.bottom, 4).frame(minHeight: 36)
    }
}

/// The rows of a day gathered into what is drawn: loose tasks under one word ("Late", "Today"), a block with its tasks, and the lines between.
nonisolated enum DayBand: Identifiable, Hashable {
    case tasks(label: String?, [PMTask])
    case block(PlanBlock, [PMTask])
    case event(EventEntry)
    case lunch(PlanSpan)
    case free(PlanSpan)

    var id: String {
        switch self {
        case .tasks(let label, let tasks): "tasks-\(label ?? "")-\(tasks.first?.id ?? 0)"
        case .block(let block, _): "block-\(block.id)"
        case .event(let entry): "event-\(entry.id)"
        case .lunch: "lunch"
        case .free(let span): "free-\(span.startLocal)"
        }
    }

    /// Birthdays are left out: they have their own strip.
    static func bands(_ rows: [CombinedRow], day: String, today: String = Day.today()) -> [DayBand] {
        let late = Set(CombinedDay.late(rows, day: day, today: today).map(\.id))
        var bands: [DayBand] = []
        // Whether the band being filled is the late one; nil when the last band is not a band of loose tasks.
        var filling: Bool?
        var hadLate = false
        for row in rows {
            if case .task(let task) = row {
                let isLate = late.contains(task.id)
                if filling == isLate, case .tasks(let label, let tasks) = bands.last {
                    bands[bands.count - 1] = .tasks(label: label, tasks + [task])
                } else {
                    // "Today" only heads what follows something late.
                    bands.append(.tasks(label: isLate ? "Late" : hadLate ? "Today" : nil, [task]))
                }
                filling = isLate
                hadLate = hadLate || isLate
                continue
            }
            switch row {
            case .event(let entry): if entry.event.isBirthday { continue } else { bands.append(.event(entry)) }
            case .slot(let block, let tasks): bands.append(.block(block, tasks))
            case .lunch(let span): bands.append(.lunch(span))
            case .free(let span): bands.append(.free(span))
            case .task: break
            }
            filling = nil
        }
        return bands
    }
}

nonisolated extension PlanSpan {
    /// "1h 30m".
    var length: String { Clock.duration(Clock.minutes(endLocal) - Clock.minutes(startLocal)) }
}

/// A task on a day of Today: opened by a click, moved through with the keyboard and dragged to another day.
private struct DayTaskRow: View {
    @Environment(AppRouter.self) private var router
    @Environment(\.listCursor) private var cursor
    var task: PMTask
    var showProject: Bool

    var body: some View {
        let id = "agenda/\(task.id)"
        TaskRow(task: task, showClient: false, showProject: showProject, isSelected: router.selectedTaskID == task.id, highlight: true)
            .contentShape(Rectangle())
            .hoverActions { if !task.isDone { TaskRowActions(task: task) } }
            .listSelected(cursor.wrappedValue == id)
            .onTapGesture {
                cursor.wrappedValue = id
                router.select(task)
            }
            .draggable(TaskDrag(id: task.id, waiting: task.isWaiting))
            .contextMenu { TaskMenu(task: task) }
    }
}

/// The task to get on with, in the block the clock is in: a card with what was last said (or how it starts) and Start.
private struct FeaturedTaskRow: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @Environment(\.listCursor) private var cursor
    var task: PMTask
    @State private var excerpt: String?

    var body: some View {
        let id = "agenda/\(task.id)"
        HStack(spacing: 12) {
            StatusMenu(task: task)
            VStack(alignment: .leading, spacing: 2) {
                Text(task.title).font(BrandFont.sized(14, weight: .semibold)).foregroundStyle(Theme.primary).fixedSize(horizontal: false, vertical: true)
                if let excerpt { Text(excerpt).font(BrandFont.sized(12.5)).foregroundStyle(Theme.secondary).lineLimit(1) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if task.canChangeStatus, !task.isActive {
                Button("Start") { Task { await session.update(task, status: "in_progress") } }.buttonStyle(.prominent).fixedSize()
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 11)
        .background(Theme.canvas, in: RoundedRectangle(cornerRadius: Theme.radius))
        .overlay { RoundedRectangle(cornerRadius: Theme.radius).strokeBorder(cursor.wrappedValue == id || router.selectedTaskID == task.id ? Theme.accent : Theme.divider) }
        .contentShape(Rectangle())
        .onTapGesture {
            cursor.wrappedValue = id
            router.select(task)
        }
        .draggable(TaskDrag(id: task.id, waiting: task.isWaiting))
        .contextMenu { TaskMenu(task: task) }
        .accessibilityAction(named: "Open") { router.select(task) }
        .task(id: "\(task.id) \(task.lastCommentAt ?? "")") { excerpt = await TaskExcerpt.read(task, session: session) }
    }
}

nonisolated extension PlanBlock {
    /// The minutes left of a block the clock is in; nil for any other.
    func minutesLeft(at date: Date) -> Int? {
        guard Clock.day(startLocal) == Day.today(now: date) else { return nil }
        let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
        let now = (parts.hour ?? 0) * 60 + (parts.minute ?? 0)
        return Clock.minutes(startLocal) <= now && now < Clock.minutes(endLocal) ? Clock.minutes(endLocal) - now : nil
    }
}

private enum CombinedColumn {
    static let time: CGFloat = 52
    static let gap: CGFloat = 14
    static let row: CGFloat = 38
}

/// Where a block's card and its compact line go: the project its tasks share, else the block's own task.
@MainActor private func openBlock(_ block: PlanBlock, _ tasks: [PMTask], _ router: AppRouter) {
    if let project = CombinedDay.projectRoute(tasks) { router.open(.project(project)) } else if let id = block.taskId { router.openTask(id) }
}

/// The project its tasks share, else the block's own title.
private func blockLabel(_ block: PlanBlock, _ tasks: [PMTask]) -> String {
    if let first = tasks.first, let name = first.projectName, tasks.allSatisfy({ $0.projectId == first.projectId }) { name } else { block.title }
}

private func blockTimes(_ block: PlanBlock) -> String { "\(Clock.figures(block.startLocal)) – \(Clock.figures(block.endLocal))" }

/// A block of the plan: what it is time for and when. The one the clock is in is tinted and says how long is left. Tapping it opens that project.
private struct BlockCell: View {
    @Environment(AppRouter.self) private var router
    var block: PlanBlock
    var tasks: [PMTask]
    var minutesLeft: Int?

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(blockLabel(block, tasks)).font(BrandFont.sized(13.5, weight: .semibold)).foregroundStyle(Theme.primary).lineLimit(2)
                Spacer(minLength: 8)
                if let minutesLeft { Text("\(Clock.duration(minutesLeft)) left").font(BrandFont.sized(12)).foregroundStyle(Theme.accent).lineLimit(1).fixedSize() }
            }
            Text(blockTimes(block)).font(BrandFont.sized(12)).monospacedDigit().foregroundStyle(Theme.secondary)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(maxWidth: .infinity, minHeight: 56, maxHeight: .infinity, alignment: .topLeading)
        .background(minutesLeft == nil ? Theme.selected.opacity(0.75) : Theme.accentSoft, in: RoundedRectangle(cornerRadius: Theme.radius))
        .contentShape(Rectangle())
        .onTapGesture { openBlock(block, tasks, router) }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Planned: \(blockLabel(block, tasks)), \(Clock.label(block.startLocal)) to \(Clock.label(block.endLocal))")
        .accessibilityAddTraits(.isButton)
    }
}

/// A block's line over its tasks on a narrow screen.
private struct CompactBlockLine: View {
    @Environment(AppRouter.self) private var router
    var block: PlanBlock
    var tasks: [PMTask]
    var minutesLeft: Int?

    var body: some View {
        HStack(spacing: 10) {
            Text("\(blockTimes(block))  \(blockLabel(block, tasks))").font(BrandFont.sized(13, weight: .semibold))
                .foregroundStyle(minutesLeft == nil ? Theme.secondary : Theme.accent).lineLimit(1)
            Spacer(minLength: 8)
            if let minutesLeft { Text("\(Clock.duration(minutesLeft)) left").font(BrandFont.sized(12)).foregroundStyle(Theme.accent).fixedSize() }
        }
        .padding(.horizontal, 20).padding(.top, 14).padding(.bottom, 4).frame(minHeight: 36)
        .contentShape(Rectangle())
        .onTapGesture { openBlock(block, tasks, router) }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }
}

/// What a thin line says: a name, Join where there is a call to join, and how long.
private struct LineLabel: View {
    var title: String
    var length: String
    var join: URL?

    var body: some View {
        HStack(spacing: 12) {
            Text(title).font(BrandFont.sized(12.5)).foregroundStyle(Theme.secondary).lineLimit(1)
            if let join { Link("Join", destination: join).font(BrandFont.sized(12.5, weight: .semibold)).foregroundStyle(Theme.accent).buttonStyle(.plain).fixedSize() }
            Spacer(minLength: 0)
            Text(length).font(BrandFont.sized(12)).monospacedDigit().foregroundStyle(Theme.secondary).lineLimit(1).fixedSize()
        }
    }
}

/// A calendar event: opens its details; dimmed once it has ended.
private struct EventLine<Content: View>: View {
    var entry: EventEntry
    @ViewBuilder var content: (Bool, LineLabel) -> Content
    @Environment(AppRouter.self) private var router

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { context in
            let event = entry.event
            let ended = event.hasEnded(on: entry.day, now: Day.nowLocal(now: context.date))
            let length = event.allDay ? "All day" : PlanSpan(startLocal: event.startLocal, endLocal: event.endLocal).length
            content(ended, LineLabel(title: event.title, length: length, join: ended ? nil : event.videoUrl.flatMap(URL.init(string:))))
                .contentShape(Rectangle())
                .onTapGesture { router.selectedEvent = entry }
                .help([blockTimes(event), event.calendar, event.locationText].compactMap(\.self).joined(separator: ", "))
                .accessibilityElement(children: .combine)
                .accessibilityValue(ended ? "Ended" : "")
                .accessibilityAction { router.selectedEvent = entry }
        }
    }

    private func blockTimes(_ event: CalendarEvent) -> String? {
        event.allDay ? nil : "\(Clock.figures(event.startLocal)) – \(Clock.figures(event.endLocal))"
    }
}

/// The lunch the plan assumed: nothing on your calendar says lunch, so the plan keeps the time clear. Tapping it opens Settings → Planning.
private struct LunchLine<Content: View>: View {
    var span: PlanSpan
    @ViewBuilder var content: Content
    @Environment(AppRouter.self) private var router
    #if os(macOS)
    @Environment(\.openSettings) private var openSettings
    #endif

    var body: some View {
        content
            .contentShape(Rectangle())
            .onTapGesture { open() }
            .help("Kept clear because nothing on your calendar says lunch. Change when and for how long in Settings → Planning.")
            .accessibilityElement(children: .combine)
            .accessibilityHint("Opens the planning settings")
            .accessibilityAddTraits(.isButton)
    }

    private func open() {
        #if os(macOS)
        router.chooseSettings("planning")
        openSettings()
        #else
        router.showSettings = true
        #endif
    }
}
