import SwiftUI
import SeferUI
import SeferBrand

/// Today's combined view: two equal columns, the day's tasks on the left and the plan's blocks on the right, each task beside its own block,
/// with the calendar's events across both. A task shows no client or project here (the plan's block says whose it is).
struct CombinedDayView: View {
    @Environment(AppRouter.self) private var router
    var rows: [CombinedRow]

    var body: some View {
        LazyVStack(spacing: 0) {
            // Which column is which: quiet, as a group's header is.
            HStack(spacing: 0) {
                Text("Tasks").frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, Theme.rowInset)
                Hairline()
                Text("Plan").frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 14)
            }
            .font(Theme.small.weight(.medium)).foregroundStyle(Theme.tertiary)
            .frame(height: 30).background(Theme.raised)
            Hairline()
            // Birthdays are a small strip above the rows, not rows among them.
            let birthdays = rows.compactMap { row -> EventEntry? in if case .event(let entry) = row, entry.event.isBirthday { entry } else { nil } }
            if !birthdays.isEmpty {
                BirthdayStrip(entries: birthdays)
                Hairline()
            }
            ForEach(rows.filter { if case .event(let entry) = $0 { !entry.event.isBirthday } else { true } }) { row in
                switch row {
                case .event(let entry):
                    EventRow(entry: entry)
                case .lunch(let span):
                    LunchRow(span: span)
                case .free(let span):
                    FreeRow(span: span)
                case .task(let task):
                    columns(left: { tasks([task]) }, right: { Color.clear })
                case .slot(let block, let tasks):
                    columns(left: { self.tasks(tasks) }, right: { BlockCell(block: block, label: CombinedDay.label(block, tasks: tasks), project: CombinedDay.projectRoute(tasks), color: tasks.first?.clientColorValue ?? Theme.accent) })
                }
                Hairline()
            }
        }
        .rowsLeaving(rows.map(\.id))
    }

    /// The row's two halves, equally wide; the right one is as tall as the left, whatever it holds.
    private func columns(left: () -> some View, right: () -> some View) -> some View {
        HStack(spacing: 0) {
            left().frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            Hairline()
            right().frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).background(Theme.sidebar)
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private func tasks(_ tasks: [PMTask]) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(tasks.enumerated()), id: \.element.id) { index, task in
                if index > 0 { Hairline() }
                TaskRow(task: task, showClient: false, showProject: false, isSelected: router.selectedTaskID == task.id, highlight: true, narrowBelow: 420)
                    .onTapGesture { router.select(task) }
                    .contextMenu { TaskMenu(task: task) }
            }
        }
        .rowsLeaving(tasks.map(\.id))
    }
}

/// A block of the plan: when it is (and for how long), and what it is time for. Tapping it opens that project.
private struct BlockCell: View {
    @Environment(AppRouter.self) private var router
    var block: PlanBlock
    /// "Client - Project", or the block's title.
    var label: String
    /// The project the block is time for, as the address the app opens it by; tapping the cell opens it (else the block's own task).
    var project: String?
    /// The client's colour: a bar down the block's leading edge, as the plan's timeline draws it.
    var color: Color = Theme.accent

    /// Whether the block is the one the clock is in (today only: the block's day is not told here, so a block of another day never lines up with now).
    private var isNow: Bool {
        guard block.startLocal.hasPrefix(Day.today()) else { return false }
        let now = Calendar.current.component(.hour, from: Date()) * 60 + Calendar.current.component(.minute, from: Date())
        return Clock.minutes(block.startLocal) <= now && now < Clock.minutes(block.endLocal)
    }

    var body: some View {
        // As tall as a task's row, so a block beside one task lines up with it; its title first, then when and for how long, as a task has its chips.
        HStack(alignment: .top, spacing: 8) {
            Text(label).font(Theme.rowTitle).foregroundStyle(Theme.primary).lineLimit(1).frame(height: Theme.rowHeight)
            Spacer(minLength: 8)
            Text(Clock.duration(block.minutes)).font(Theme.small).foregroundStyle(Theme.tertiary).frame(height: Theme.rowHeight)
            Chip("\(Clock.label(block.startLocal)) – \(Clock.label(block.endLocal))", icon: "clock", tint: Theme.primary).frame(height: Theme.rowHeight)
        }
        .padding(.leading, 14).padding(.trailing, Theme.rowInset)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .background(isNow ? Theme.accentSoft : .clear)
        .overlay(alignment: .leading) { Rectangle().fill(isNow ? Theme.accent : color).frame(width: 3) }
        .contentShape(Rectangle())
        .onTapGesture {
            if let project { router.open(.project(project)) } else if let id = block.taskId { router.openTask(id) }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Planned: \(label), \(Clock.label(block.startLocal)) to \(Clock.label(block.endLocal))")
    }
}

/// The lunch the plan assumed, across both columns: nothing on your calendar says lunch, so the plan keeps the time clear for it. Drawn as the plan's
/// timeline draws it (a dashed outline, quiet: the dashes say it is assumed). Tapping it opens Settings → Planning, where its time and length are yours to change.
private struct LunchRow: View {
    var span: PlanSpan
    @Environment(AppRouter.self) private var router
    @Environment(AppSession.self) private var session
    #if os(macOS)
    @Environment(\.openSettings) private var openSettings
    #endif

    var body: some View {
        HStack(spacing: 10) {
            if session.taskPreview.shows(.source) { Color.clear.frame(width: TaskRow.leadingColumns(source: true), height: 1) }
            Lucide("utensils", size: 14).foregroundStyle(Theme.tertiary).frame(width: 14, height: 14)
            Text("Lunch").font(Theme.body).foregroundStyle(Theme.secondary)
            Spacer(minLength: 8)
            Chip("\(Clock.label(span.startLocal)) – \(Clock.label(span.endLocal))", icon: "clock", tint: Theme.secondary)
        }
        .padding(.horizontal, Theme.rowInset)
        .frame(height: Theme.rowHeight)
        .overlay { RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(Theme.divider, style: StrokeStyle(lineWidth: 1, dash: [4, 3])).padding(.horizontal, 4).padding(.vertical, 3) }
        .contentShape(Rectangle())
        .onTapGesture { open() }
        .help("Kept clear because nothing on your calendar says lunch. Change when and for how long in Settings → Planning.")
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Lunch, assumed because nothing on your calendar says lunch, \(Clock.label(span.startLocal)) to \(Clock.label(span.endLocal))")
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

/// A stretch of the day with nothing in it, across both columns: a quiet line saying how long, at the height of one line whatever the time it stands for.
private struct FreeRow: View {
    var span: PlanSpan

    var body: some View {
        // On the right, where an event's time is: how much, then when.
        HStack(spacing: 8) {
            Spacer(minLength: 8)
            Text("Free \(Clock.duration(Clock.minutes(span.endLocal) - Clock.minutes(span.startLocal)))").font(Theme.small).foregroundStyle(Theme.tertiary)
            Text("\(Clock.label(span.startLocal)) – \(Clock.label(span.endLocal))").font(Theme.small).foregroundStyle(Theme.tertiary)
        }
        .padding(.horizontal, Theme.rowInset)
        .frame(height: 28)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Free for \(Clock.duration(Clock.minutes(span.endLocal) - Clock.minutes(span.startLocal))), \(Clock.label(span.startLocal)) to \(Clock.label(span.endLocal))")
    }
}
