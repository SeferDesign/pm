import SwiftUI
import SeferUI
import SeferBrand

/// Today's combined view: a column of times, the day's tasks, and the plan's column (blocks, events, lunch and free time). Each task is beside
/// its own block. A task shows no client or project here (the block says whose it is).
struct CombinedDayView: View {
    @Environment(AppRouter.self) private var router
    var rows: [CombinedRow]
    var day = Day.today()
    var plan: Plan?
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
            ForEach(Array(shown.enumerated()), id: \.element.id) { index, row in
                line(row, late: isLate(row) && !(index > 0 && isLate(shown[index - 1])))
            }
        }
        #if os(macOS)
        // The room between the toolbar's title and the names of the columns.
        .padding(.top, 8)
        #endif
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .rowsLeaving(rows.map(\.id))
    }

    /// Which column is which, and how much of the day the plan has.
    private var header: some View {
        HStack(spacing: 0) {
            Text("Tasks").frame(maxWidth: .infinity, alignment: .leading).padding(.leading, CombinedColumn.time + 10)
            Text(planTitle).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading).padding(.horizontal, CombinedColumn.planInset)
                .frame(width: planWidth).overlay(alignment: .leading) { Theme.divider.frame(width: 1) }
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

    private func isLate(_ row: CombinedRow) -> Bool {
        if case .task(let task) = row, let planned = task.scheduledDay { planned < day } else { false }
    }

    @ViewBuilder private func line(_ row: CombinedRow, late: Bool) -> some View {
        switch row {
        case .event(let entry):
            columns(time: entry.event.allDay ? "" : Clock.figures(entry.event.startLocal)) { Color.clear } right: { EventCell(entry: entry) }
        case .lunch(let span):
            columns(time: Clock.figures(span.startLocal)) { Color.clear } right: { LunchCell(span: span) }
        case .free(let span):
            columns(time: Clock.figures(span.startLocal)) { Color.clear } right: { FreeCell(span: span) }
        case .task(let task):
            columns(time: late ? "Late" : "") { tasks([task]) } right: { Color.clear }
        case .slot(let block, let tasks):
            TimelineView(.everyMinute) { context in
                let left = block.minutesLeft(at: context.date)
                columns(time: Clock.figures(block.startLocal), isNow: left != nil) { self.tasks(tasks) } right: {
                    BlockCell(block: block, tasks: tasks, minutesLeft: left)
                }
            }
        }
    }

    /// One row across the three columns, each as tall as the tallest.
    private func columns(time: String, isNow: Bool = false, @ViewBuilder left: () -> some View, @ViewBuilder right: () -> some View) -> some View {
        HStack(spacing: 0) {
            Text(time).font(BrandFont.sized(12, weight: isNow ? .semibold : .regular)).monospacedDigit()
                .foregroundStyle(isNow ? Theme.accent : Theme.tertiary)
                .lineLimit(1).minimumScaleFactor(0.8)
                .frame(width: CombinedColumn.time - 16, alignment: .trailing).padding(.trailing, 16).padding(.top, 13)
                .frame(maxHeight: .infinity, alignment: .top)
            left().padding(.vertical, 3).padding(.trailing, 12).frame(maxWidth: .infinity, minHeight: CombinedColumn.row + 6, maxHeight: .infinity, alignment: .top)
            right().padding(.vertical, 3).padding(.horizontal, CombinedColumn.planInset)
                .frame(width: planWidth).frame(maxHeight: .infinity, alignment: .top)
                .overlay(alignment: .leading) { Theme.divider.frame(width: 1) }
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private func tasks(_ tasks: [PMTask]) -> some View {
        VStack(spacing: 0) {
            ForEach(tasks) { task in
                TaskRow(task: task, showClient: false, showProject: false, isSelected: router.selectedTaskID == task.id, highlight: true)
                    .onTapGesture { router.select(task) }
                    .contextMenu { TaskMenu(task: task) }
            }
        }
        .rowsLeaving(tasks.map(\.id))
    }
}

/// The calm Today's one list (Separate): a column of times, then events, lunch, free time and each block's tasks under its project.
struct AgendaDayView: View {
    @Environment(AppRouter.self) private var router
    @Environment(\.listCursor) private var cursor
    var rows: [CombinedRow]
    var day = Day.today()
    /// The iPhone has no room for a column of times: each time is a heading over what is at it.
    var headings = false

    var body: some View {
        VStack(spacing: 0) {
            let birthdays = rows.compactMap { row -> EventEntry? in if case .event(let entry) = row, entry.event.isBirthday { entry } else { nil } }
            if !birthdays.isEmpty { BirthdayStrip(entries: birthdays) }
            let shown = rows.filter { if case .event(let entry) = $0 { !entry.event.isBirthday } else { true } }
            ForEach(Array(shown.enumerated()), id: \.element.id) { index, row in
                entry(row, firstLate: isLate(row) && !(index > 0 && isLate(shown[index - 1])))
                    // What is late is set apart from the day.
                    .padding(.bottom, isLate(row) && !(index + 1 < shown.count && isLate(shown[index + 1])) ? 8 : 0)
            }
        }
        .padding(.top, 12)
        .rowsLeaving(rows.map(\.id))
        .preference(key: ListRowsKey.self, value: listRows)
    }

    /// The tasks as the keyboard moves through them.
    private var listRows: [ListRow] {
        rows.flatMap { row -> [PMTask] in
            switch row {
            case .task(let task): [task]
            case .slot(_, let tasks): tasks
            default: []
            }
        }.map { ListRow(id: "agenda/\($0.id)", task: $0) }
    }

    private func isLate(_ row: CombinedRow) -> Bool {
        if case .task(let task) = row, let planned = task.scheduledDay { planned < day } else { false }
    }

    @ViewBuilder private func entry(_ row: CombinedRow, firstLate: Bool) -> some View {
        if headings { headed(row, firstLate: firstLate) } else { line(row, firstLate: firstLate) }
    }

    @ViewBuilder private func headed(_ row: CombinedRow, firstLate: Bool) -> some View {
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
                if firstLate { heading("Late") }
                taskRow(task).padding(.horizontal, 10)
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
                    ForEach(tasks) { taskRow($0).padding(.horizontal, 10) }
                }
            }
        }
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

    @ViewBuilder private func line(_ row: CombinedRow, firstLate: Bool) -> some View {
        switch row {
        case .event(let entry):
            timed(entry.event.allDay ? "" : Clock.figures(entry.event.startLocal)) { AgendaEventLine(entry: entry) }
        case .lunch(let span):
            timed(Clock.figures(span.startLocal)) { plain("Lunch", Theme.secondary) }
        case .free(let span):
            timed(Clock.figures(span.startLocal)) { plain("Free until \(Clock.figures(span.endLocal))", Theme.tertiary) }
        case .task(let task):
            timed(firstLate ? "Late" : "") { taskRow(task) }
        case .slot(let block, let tasks):
            TimelineView(.everyMinute) { context in
                let left = block.minutesLeft(at: context.date)
                timed(Clock.figures(block.startLocal), isNow: left != nil, timeHeight: 26) {
                    VStack(spacing: 0) {
                        blockHeading(block, tasks: tasks, minutesLeft: left)
                        ForEach(tasks) { taskRow($0) }
                    }
                }
                .padding(.top, 4)
            }
        }
    }

    /// The time, then what is at it; the block the clock is in has an accent line between them.
    private func timed(_ time: String, isNow: Bool = false, timeHeight: CGFloat = 36, @ViewBuilder content: () -> some View) -> some View {
        HStack(alignment: .top, spacing: 0) {
            Text(time).font(BrandFont.sized(12, weight: isNow ? .semibold : .regular)).monospacedDigit()
                .foregroundStyle(isNow ? Theme.accent : Theme.tertiary)
                .lineLimit(1).minimumScaleFactor(0.8)
                .frame(width: 60, height: timeHeight, alignment: .trailing)
            content().frame(maxWidth: .infinity)
                .padding(.leading, 24)
                .overlay(alignment: .leading) { if isNow { Theme.accent.frame(width: 2).padding(.leading, 16) } }
        }
        .padding(.vertical, 3).padding(.trailing, 16)
    }

    private func plain(_ text: String, _ color: Color) -> some View {
        Text(text).font(BrandFont.sized(14)).foregroundStyle(color).padding(.horizontal, 10).frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
    }

    private func blockHeading(_ block: PlanBlock, tasks: [PMTask], minutesLeft: Int?) -> some View {
        let shared = tasks.first.flatMap { first in tasks.allSatisfy({ $0.projectId == first.projectId }) ? first.projectName : nil }
        return HStack {
            Text(shared ?? block.title).font(BrandFont.sized(13, weight: .semibold)).foregroundStyle(Theme.secondary).lineLimit(1)
            Spacer(minLength: 8)
            if let minutesLeft { Text("\(Clock.duration(minutesLeft)) left").font(BrandFont.sized(12)).foregroundStyle(Theme.accent) }
        }
        .padding(.horizontal, 10)
        .frame(minHeight: tasks.isEmpty ? 36 : 26)
        .contentShape(Rectangle())
        .onTapGesture {
            if let project = CombinedDay.projectRoute(tasks) { router.open(.project(project)) } else if let id = block.taskId { router.openTask(id) }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Planned: \(shared ?? block.title), \(Clock.label(block.startLocal)) to \(Clock.label(block.endLocal))")
    }

    private func taskRow(_ task: PMTask) -> some View {
        TaskRow(task: task, showClient: false, showProject: false, isSelected: router.selectedTaskID == task.id, highlight: true)
            .listSelected(cursor.wrappedValue == "agenda/\(task.id)")
            .onTapGesture { cursor.wrappedValue = "agenda/\(task.id)"; router.select(task) }
            .contextMenu { TaskMenu(task: task) }
    }
}

/// An event in the one list: its title and, until it is over, Join.
private struct AgendaEventLine: View {
    var entry: EventEntry
    @Environment(AppRouter.self) private var router

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { context in
            let ended = entry.event.hasEnded(on: entry.day, now: Day.nowLocal(now: context.date))
            let event = entry.event
            HStack(spacing: 14) {
                Text(event.title).font(BrandFont.sized(14)).foregroundStyle(ended ? Theme.secondary : Theme.primary).lineLimit(1)
                if !ended, let link = event.videoUrl, let url = URL(string: link) {
                    Link("Join", destination: url).font(BrandFont.sized(14, weight: .medium)).foregroundStyle(Theme.accent).buttonStyle(.plain).fixedSize()
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 10).frame(minHeight: 36)
            .contentShape(Rectangle())
            .onTapGesture { router.selectedEvent = entry }
            .help([event.allDay ? "All day" : "\(Clock.label(event.startLocal)) – \(Clock.label(event.endLocal))", event.calendar, event.locationText].compactMap(\.self).joined(separator: ", "))
            .accessibilityElement(children: .combine)
            .accessibilityValue(ended ? "Ended" : "")
            .accessibilityAction { router.selectedEvent = entry }
        }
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
