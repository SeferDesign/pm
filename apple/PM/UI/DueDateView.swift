import SwiftUI

/// Picks a task's due date: any day, or none. The change is made at the task's source.
struct DueDateView: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    @State private var day: Date

    init(task: PMTask) {
        self.task = task
        _day = State(initialValue: task.dueDate.flatMap { Day.date($0) } ?? Date())
    }

    private func close() { session.dueDateTask = nil }

    private func save(_ value: String?) {
        close()
        Task { await session.update(task, dueDate: .some(value)) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Due date").font(Theme.heading)
            Text(task.title).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(2)
            DatePicker("Due", selection: $day, displayedComponents: .date)
                .datePickerStyle(.graphical)
                .labelsHidden()
            HStack {
                if task.dueDate != nil { Button("Remove") { save(nil) }.foregroundStyle(Theme.danger) }
                Spacer()
                Button("Cancel") { close() }.keyboardShortcut(.cancelAction)
                Button("Set") { save(Day.string(day)) }.keyboardShortcut(.defaultAction).buttonStyle(.prominent)
            }
        }
        .padding(18)
        .frame(minWidth: 320, idealWidth: 340)
        .presentationDetents([.medium, .large])
    }
}

extension View {
    /// Shows the day chooser when a task's menu asks to pick a due date.
    func dueDateChooser() -> some View { modifier(DueDateChooserModifier()) }
}

private struct DueDateChooserModifier: ViewModifier {
    @Environment(AppSession.self) private var session

    func body(content: Content) -> some View {
        content.sheet(item: Binding(get: { session.dueDateTask }, set: { session.dueDateTask = $0 })) { task in
            DueDateView(task: task).environment(session)
        }
    }
}
