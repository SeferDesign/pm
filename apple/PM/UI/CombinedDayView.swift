import SwiftUI

/// Today's combined view: two equal columns, the day's tasks on the left and the plan's blocks on the right, each task beside its own block,
/// with the calendar's events across both. A task shows no client or project here (the plan's block says whose it is).
struct CombinedDayView: View {
    @Environment(AppRouter.self) private var router
    var rows: [CombinedRow]

    var body: some View {
        LazyVStack(spacing: 0) {
            ForEach(rows) { row in
                switch row {
                case .event(let entry):
                    EventRow(entry: entry)
                case .task(let task):
                    columns(left: { tasks([task]) }, right: { Color.clear })
                case .slot(let block, let tasks):
                    columns(left: { self.tasks(tasks) }, right: { BlockCell(block: block, label: CombinedDay.label(block, tasks: tasks)) })
                }
                Divider().overlay(Theme.divider)
            }
        }
    }

    /// The row's two halves, equally wide; the right one is as tall as the left, whatever it holds.
    private func columns(left: () -> some View, right: () -> some View) -> some View {
        HStack(spacing: 0) {
            left().frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            Divider().overlay(Theme.divider)
            right().frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).background(Theme.sidebar)
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private func tasks(_ tasks: [PMTask]) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(tasks.enumerated()), id: \.element.id) { index, task in
                if index > 0 { Divider().overlay(Theme.divider) }
                TaskRow(task: task, showClient: false, showProject: false, isSelected: router.selectedTaskID == task.id, highlight: true, narrowBelow: 420)
                    .onTapGesture { router.select(task) }
                    .contextMenu { TaskMenu(task: task) }
            }
        }
    }
}

/// A block of the plan: when it is (and for how long), and what it is time for.
private struct BlockCell: View {
    @Environment(AppRouter.self) private var router
    var block: PlanBlock
    /// "Client - Project", or the block's title.
    var label: String

    var body: some View {
        // As tall as a task's row, so a block beside one task lines up with it; its title first, then when and for how long, as a task has its chips.
        HStack(spacing: 8) {
            Text(label).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(1)
            Spacer(minLength: 8)
            Text(Clock.duration(block.minutes)).font(Theme.small).foregroundStyle(Theme.secondary)
            Chip("\(Clock.label(block.startLocal)) – \(Clock.label(block.endLocal))", icon: "clock", tint: Theme.primary)
        }
        .padding(.horizontal, 14)
        .frame(height: 38)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .contentShape(Rectangle())
        .onTapGesture { if let id = block.taskId { router.openTask(id) } }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Planned: \(label), \(Clock.label(block.startLocal)) to \(Clock.label(block.endLocal))")
    }
}
