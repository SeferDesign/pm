import SwiftUI

/// The status circle of a task row: a moon for a snoozed task (set aside in pm until a day), the usual circle otherwise.
struct RowStatusIcon: View {
    var task: PMTask

    var body: some View {
        if task.isSnoozed {
            Lucide("moon", size: 16).foregroundStyle(Theme.accent).frame(width: 16, height: 16).accessibilityLabel("Snoozed")
        } else {
            StatusIcon(state: task.shownState)
        }
    }
}

/// The day choices of a snooze (the menu, the launcher): tomorrow, and the Monday after this week.
enum SnoozeDays {
    static var tomorrow: String { Day.adding(1, to: Day.today()) }
    static var nextWeek: String { Day.adding(7, to: Day.monday(of: Day.today())) }
}

/// Snooze for a task's menu (the row's right-click or long-press menu and its page's More menu): tomorrow, next week, a day you pick, and
/// wake now when it is snoozed. A closed task cannot be snoozed.
struct SnoozeMenu: View {
    @Environment(AppSession.self) private var session
    var task: PMTask

    var body: some View {
        if !task.isDone {
            Menu {
                Section {
                    Button("Tomorrow", icon: "sunrise") { Task { await session.snooze(task, until: SnoozeDays.tomorrow) } }
                    Button("Next week", icon: "calendar-days") { Task { await session.snooze(task, until: SnoozeDays.nextWeek) } }
                    Button("Pick a day…", icon: "calendar-clock") { session.snoozeTask = task }
                }
                if task.isSnoozed { Section { Button("Wake now", icon: "sun") { Task { await session.snooze(task, until: nil) } } } }
            } label: { Label("Snooze", menuIcon: "moon") }
        }
    }
}

/// The day to snooze a task until, and the reminder that only pm knows.
struct SnoozeView: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    @State private var day: Date

    init(task: PMTask) {
        self.task = task
        _day = State(initialValue: task.followUpOn.flatMap(Day.date) ?? Day.date(SnoozeDays.tomorrow) ?? .now)
    }

    private func close() { session.snoozeTask = nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Snooze until").font(Theme.heading)
            Text(task.title).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(2)
            DatePicker("Snooze until", selection: $day, in: (Day.date(SnoozeDays.tomorrow) ?? .now)..., displayedComponents: .date)
                .datePickerStyle(.compact)
            Text("It leaves Today, your plans and Needs Me until \(Day.label(Day.string(day))), and stays in your lists, dimmed. Only in pm: nothing changes in \(task.sourceName).")
                .font(Theme.small).foregroundStyle(Theme.secondary)
            HStack {
                Spacer()
                Button("Cancel") { close() }.keyboardShortcut(.cancelAction)
                Button("Snooze") {
                    let chosen = Day.string(day)
                    close()
                    Task { await session.snooze(task, until: chosen) }
                }.keyboardShortcut(.defaultAction).buttonStyle(.prominent)
            }
        }
        .padding(18)
        .frame(minWidth: 320, idealWidth: 360)
        .presentationDetents([.medium])
    }
}

extension View {
    /// Shows the day sheet when a task's Snooze menu asks to pick one.
    func snoozeChooser() -> some View { modifier(SnoozeChooserModifier()) }
}

private struct SnoozeChooserModifier: ViewModifier {
    @Environment(AppSession.self) private var session

    func body(content: Content) -> some View {
        content.sheet(item: Binding(get: { session.snoozeTask }, set: { session.snoozeTask = $0 })) { task in
            SnoozeView(task: task).environment(session)
        }
    }
}
