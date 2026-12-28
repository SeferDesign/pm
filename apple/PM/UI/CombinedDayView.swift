import SwiftUI
import SeferUI
import SeferBrand

/// A day on Today (Mac and iPad): a column of times, the day's tasks and, with a plan, the plan's column (blocks, events, lunch and free time),
/// each task beside its own block. Beside a plan a task shows no client or project (the block says whose it is); without one the events are
/// rows among the tasks. As the web's `CombinedDay`.
struct CombinedDayView: View {
    @Environment(AppRouter.self) private var router
    var rows: [CombinedRow]
    var day = Day.today()
    var plan: Plan?
    /// Every task of the page, which select mode ticks.
    var selectable: [PMTask] = []
    @State private var width: CGFloat = 1000

    // An open iPhone Duo splits the two at the fold.
    private var planWidth: CGFloat { !Platform.hasTaskPane ? (width * 0.46).rounded() : width < 900 ? 260 : 340 }

    var body: some View {
        VStack(spacing: 0) {
            header
            // Birthdays are a small strip above the rows, not rows among them.
            let birthdays = rows.compactMap { row -> EventEntry? in if case .event(let entry) = row, entry.event.isBirthday { entry } else { nil } }
            if !birthdays.isEmpty {
                BirthdayStrip(entries: birthdays)
                Hairline()
            }
            let shown = rows.filter { if case .event(let entry) = $0 { !entry.event.isBirthday } else { true } }
            let labels = CombinedDay.labels(shown, day: day)
            ForEach(shown) { row in
                line(row, label: labels[row.id])
            }
        }
        #if os(macOS)
        // The room between the toolbar's title and the names of the columns.
        .padding(.top, 8)
        #endif
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .rowsLeaving(rows.map(\.id))
        .preference(key: ListRowsKey.self, value: rows.flatMap(\.tasks).map { ListRow(id: "agenda/\($0.id)", task: $0) })
    }

    private var hasPlan: Bool { rows.contains { if case .slot = $0 { true } else { false } } }

    /// Which column is which, and how much of the day the plan has.
    private var header: some View {
        HStack(spacing: 0) {
            HStack(spacing: 8) {
                Text("Tasks")
                Spacer(minLength: 8)
                let late = CombinedDay.late(rows, day: day)
                if day == Day.today(), !late.isEmpty { MoveOverdueButton(tasks: late, plain: true) }
            }
            .padding(.leading, CombinedColumn.time + 10).padding(.trailing, 12).frame(maxWidth: .infinity)
            if hasPlan {
                Text(planTitle).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading).padding(.horizontal, CombinedColumn.planInset)
                    .frame(width: planWidth).overlay(alignment: .leading) { Theme.divider.frame(width: 1) }
            }
        }
        .font(BrandFont.sized(12, weight: .semibold)).foregroundStyle(Theme.secondary)
        .frame(height: 30)
        .overlay(alignment: .bottom) { Hairline() }
    }

    private var planTitle: String {
        guard let plan else { return "Plan" }
        let minutes = plan.blocks.filter { Clock.day($0.startLocal) == day }.reduce(0) { $0 + $1.minutes }
        return "Plan, \(Clock.duration(minutes)) \(plan.isLocked ? "booked" : "proposed")"
    }

    @ViewBuilder private func line(_ row: CombinedRow, label: String?) -> some View {
        switch row {
        case .event(let entry):
            let time = entry.event.allDay ? "" : Clock.figures(entry.event.startLocal)
            if hasPlan {
                columns(time: time) { Color.clear } right: { EventCell(entry: entry) }
            } else {
                columns(time: time) { EventCell(entry: entry) } right: { Color.clear }
            }
        case .lunch(let span):
            columns(time: Clock.figures(span.startLocal)) { Color.clear } right: { LunchCell(span: span) }
        case .free(let span):
            columns(time: Clock.figures(span.startLocal)) { Color.clear } right: { FreeCell(span: span) }
        case .task(let task):
            columns(time: label ?? "") { tasks([task]) } right: { Color.clear }
        case .slot(let block, let tasks):
            TimelineView(.everyMinute) { context in
                let left = block.minutesLeft(at: context.date)
                columns(time: Clock.figures(block.startLocal), isNow: left != nil) { self.tasks(tasks) } right: {
                    BlockCell(block: block, tasks: tasks, minutesLeft: left)
                }
            }
        }
    }

    /// One row across the columns, each as tall as the tallest.
    private func columns(time: String, isNow: Bool = false, @ViewBuilder left: () -> some View, @ViewBuilder right: () -> some View) -> some View {
        HStack(spacing: 0) {
            Text(time).font(BrandFont.sized(12, weight: isNow ? .semibold : .regular)).monospacedDigit()
                .foregroundStyle(isNow ? Theme.accent : Theme.tertiary)
                .lineLimit(1).minimumScaleFactor(0.8)
                .frame(width: CombinedColumn.time - 16, alignment: .trailing).padding(.trailing, 16).padding(.top, 13)
                .frame(maxHeight: .infinity, alignment: .top)
            left().padding(.vertical, 3).padding(.trailing, 12).frame(maxWidth: .infinity, minHeight: CombinedColumn.row + 6, maxHeight: .infinity, alignment: .top)
            if hasPlan {
                right().padding(.vertical, 3).padding(.horizontal, CombinedColumn.planInset)
                    .frame(width: planWidth).frame(maxHeight: .infinity, alignment: .top)
                    .overlay(alignment: .leading) { Theme.divider.frame(width: 1) }
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private func tasks(_ tasks: [PMTask]) -> some View {
        VStack(spacing: 0) {
            ForEach(tasks) { DayTaskRow(task: $0, showProject: !hasPlan, selectable: selectable) }
        }
        .rowsLeaving(tasks.map(\.id))
    }
}

/// A task on a day of Today: opened by a click, ticked in select mode, moved through with the keyboard and dragged to another day.
private struct DayTaskRow: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @Environment(\.listCursor) private var cursor
    var task: PMTask
    var showProject: Bool
    var selectable: [PMTask]

    var body: some View {
        let selecting = session.bulk.selecting
        let id = "agenda/\(task.id)"
        HStack(alignment: .top, spacing: 0) {
            if selecting { SelectionBox(checked: session.bulk.contains(task.id)).padding(.leading, 6).padding(.top, 12) }
            TaskRow(task: task, showClient: false, showProject: showProject, isSelected: !selecting && router.selectedTaskID == task.id, highlight: true)
        }
        .contentShape(Rectangle())
        .hoverActions { if !selecting && !task.isDone { TaskRowActions(task: task) } }
        .listSelected(cursor.wrappedValue == id)
        .onTapGesture {
            cursor.wrappedValue = id
            if selecting { session.bulk.toggle(task) } else { router.select(task) }
        }
        .modifierTaps(command: tick, shift: tick)
        .draggable(TaskDrag(id: task.id, waiting: task.isWaiting))
        .contextMenu { if !selecting { TaskMenu(task: task) } }
        .accessibilityAddTraits(selecting && session.bulk.contains(task.id) ? .isSelected : [])
    }

    private func tick() {
        if session.bulk.selecting { session.bulk.toggle(task) } else { session.bulk.begin(selectable, ticking: task) }
    }
}

/// A day on Today on the iPhone, which has no room for columns: each time is a heading over what is at it.
struct AgendaDayView: View {
    @Environment(AppRouter.self) private var router
    var rows: [CombinedRow]
    var day = Day.today()
    var selectable: [PMTask] = []

    var body: some View {
        VStack(spacing: 0) {
            let birthdays = rows.compactMap { row -> EventEntry? in if case .event(let entry) = row, entry.event.isBirthday { entry } else { nil } }
            if !birthdays.isEmpty { BirthdayStrip(entries: birthdays) }
            let shown = rows.filter { if case .event(let entry) = $0 { !entry.event.isBirthday } else { true } }
            let labels = CombinedDay.labels(shown, day: day)
            ForEach(shown) { entry($0, label: labels[$0.id]) }
        }
        .padding(.top, 12)
        .rowsLeaving(rows.map(\.id))
        .preference(key: ListRowsKey.self, value: rows.flatMap(\.tasks).map { ListRow(id: "agenda/\($0.id)", task: $0) })
    }

    @ViewBuilder private func entry(_ row: CombinedRow, label: String?) -> some View {
        switch row {
        case .event(let entry):
            let event = entry.event
            heading(event.allDay ? event.title : "\(Clock.figures(event.startLocal)), \(event.title)", join: event.videoUrl.flatMap(URL.init(string:))) { router.selectedEvent = entry }
        case .lunch(let span):
            heading("\(Clock.figures(span.startLocal)), Lunch")
        case .free(let span):
            heading("\(Clock.figures(span.startLocal)), Free until \(Clock.figures(span.endLocal))")
        case .task(let task):
            VStack(spacing: 0) {
                if let label {
                    HStack(spacing: 0) {
                        heading(label)
                        let late = CombinedDay.late(rows, day: day)
                        if label == "Late", day == Day.today() { MoveOverdueButton(tasks: late, plain: true).padding(.trailing, 20).padding(.top, 10) }
                    }
                }
                taskRow(task)
            }
        case .slot(let block, let tasks):
            TimelineView(.everyMinute) { context in
                let left = block.minutesLeft(at: context.date)
                let shared = tasks.first.flatMap { first in tasks.allSatisfy({ $0.projectId == first.projectId }) ? first.projectName : nil }
                VStack(spacing: 0) {
                    heading("\(Clock.figures(block.startLocal)) – \(Clock.figures(block.endLocal)), \(shared ?? block.title)", isNow: left != nil,
                            trailing: left.map { "\(Clock.duration($0)) left" }) {
                        if let project = CombinedDay.projectRoute(tasks) { router.open(.project(project)) } else if let id = block.taskId { router.openTask(id) }
                    }
                    ForEach(tasks) { taskRow($0) }
                }
            }
        }
    }

    private var hasPlan: Bool { rows.contains { if case .slot = $0 { true } else { false } } }

    private func taskRow(_ task: PMTask) -> some View {
        DayTaskRow(task: task, showProject: !hasPlan, selectable: selectable).padding(.horizontal, 10)
    }

    private func heading(_ text: String, isNow: Bool = false, trailing: String? = nil, join: URL? = nil, action: (() -> Void)? = nil) -> some View {
        HStack(spacing: 10) {
            Text(text).font(BrandFont.sized(13, weight: .semibold)).foregroundStyle(isNow ? Theme.accent : Theme.secondary).lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
                .onTapGesture { action?() }
                .accessibilityAddTraits(action == nil ? .isHeader : .isButton)
            if let trailing { Text(trailing).font(BrandFont.sized(13, weight: .semibold)).foregroundStyle(Theme.accent) }
            if let join { Link("Join", destination: join).font(BrandFont.sized(13, weight: .semibold)).foregroundStyle(Theme.accent).buttonStyle(.plain) }
        }
        .padding(.horizontal, 20).padding(.top, 14).padding(.bottom, 4).frame(minHeight: 36)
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
    static let time: CGFloat = 76
    static let planInset: CGFloat = 24
    static let row: CGFloat = 36
}

/// A block of the plan: what it is time for and when. The one the clock is in is tinted and says how long is left. Tapping it opens that project.
private struct BlockCell: View {
    @Environment(AppRouter.self) private var router
    var block: PlanBlock
    var tasks: [PMTask]
    var minutesLeft: Int?

    /// The project its tasks share, else the block's own title.
    private var label: String {
        if let first = tasks.first, let name = first.projectName, tasks.allSatisfy({ $0.projectId == first.projectId }) { name } else { block.title }
    }
    private var times: String { "\(Clock.figures(block.startLocal)) – \(Clock.figures(block.endLocal))" }
    /// Beside one task or none there is room for one line.
    private var oneLine: Bool { tasks.count <= 1 && minutesLeft == nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(spacing: 8) {
                Text(label).font(BrandFont.sized(13, weight: .semibold)).foregroundStyle(Theme.primary).lineLimit(1)
                Spacer(minLength: 8)
                Text(minutesLeft.map { "\(Clock.duration($0)) left" } ?? (oneLine ? times : Clock.duration(block.minutes)))
                    .font(BrandFont.sized(12)).foregroundStyle(minutesLeft == nil ? Theme.secondary : Theme.accent).lineLimit(1)
            }
            if !oneLine { Text(times).font(BrandFont.sized(12)).foregroundStyle(Theme.secondary) }
        }
        .padding(.horizontal, 14).padding(.vertical, oneLine ? 0 : 9)
        .frame(maxWidth: .infinity, minHeight: CombinedColumn.row, maxHeight: .infinity, alignment: oneLine ? .leading : .topLeading)
        .background(minutesLeft == nil ? Theme.selected.opacity(0.75) : Theme.accentSoft, in: RoundedRectangle(cornerRadius: BrandLayout.radiusMedium))
        .padding(.vertical, oneLine ? 0 : 1)
        .contentShape(Rectangle())
        .onTapGesture {
            if let project = CombinedDay.projectRoute(tasks) { router.open(.project(project)) } else if let id = block.taskId { router.openTask(id) }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Planned: \(label), \(Clock.label(block.startLocal)) to \(Clock.label(block.endLocal))")
    }
}

/// The outlined line an event or lunch is in the plan's column.
private struct OutlinedLine<Extra: View>: View {
    var title: String
    var time: String
    @ViewBuilder var extra: Extra

    var body: some View {
        HStack(spacing: 10) {
            Text(title).font(BrandFont.sized(13)).foregroundStyle(Theme.primary).lineLimit(1)
            extra
            Spacer(minLength: 0)
            Text(time).font(BrandFont.sized(12)).foregroundStyle(Theme.secondary).lineLimit(1).fixedSize()
        }
        .padding(.horizontal, 13)
        .frame(height: 34)
        .overlay { RoundedRectangle(cornerRadius: BrandLayout.radiusMedium).strokeBorder(Theme.divider) }
        .contentShape(Rectangle())
    }
}

private struct EventCell: View {
    var entry: EventEntry
    @Environment(AppRouter.self) private var router

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { context in
            let ended = entry.event.hasEnded(on: entry.day, now: Day.nowLocal(now: context.date))
            let event = entry.event
            OutlinedLine(title: event.title, time: event.allDay ? "All day" : "\(Clock.figures(event.startLocal)) – \(Clock.figures(event.endLocal))") {
                if !ended, let link = event.videoUrl, let url = URL(string: link) {
                    Link("Join", destination: url).font(BrandFont.sized(13, weight: .medium)).foregroundStyle(Theme.accent).buttonStyle(.plain).fixedSize()
                }
            }
            .opacity(ended ? 0.55 : 1)
            .onTapGesture { router.selectedEvent = entry }
            .help([event.calendar, event.locationText].compactMap(\.self).joined(separator: ", "))
            .accessibilityElement(children: .combine)
            .accessibilityValue(ended ? "Ended" : "")
            .accessibilityAction { router.selectedEvent = entry }
        }
    }
}

/// The lunch the plan assumed: nothing on your calendar says lunch, so the plan keeps the time clear. Tapping it opens Settings → Planning.
private struct LunchCell: View {
    var span: PlanSpan
    @Environment(AppRouter.self) private var router
    #if os(macOS)
    @Environment(\.openSettings) private var openSettings
    #endif

    var body: some View {
        OutlinedLine(title: "Lunch", time: "\(Clock.figures(span.startLocal)) – \(Clock.figures(span.endLocal))") { EmptyView() }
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

private struct FreeCell: View {
    var span: PlanSpan

    var body: some View {
        let length = Clock.duration(Clock.minutes(span.endLocal) - Clock.minutes(span.startLocal))
        Text("Free \(length)").font(BrandFont.sized(12)).foregroundStyle(Theme.secondary)
            .padding(.leading, 14)
            .frame(maxWidth: .infinity, minHeight: CombinedColumn.row, alignment: .leading)
            .help("\(Clock.label(span.startLocal)) – \(Clock.label(span.endLocal))")
            .accessibilityLabel("Free for \(length), \(Clock.label(span.startLocal)) to \(Clock.label(span.endLocal))")
    }
}
