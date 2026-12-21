import SwiftUI
import SeferUI
import SeferBrand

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

/// The choices every snooze menu offers (SDC-255): in an hour, later today, this evening, tomorrow morning, this weekend, next week, a date and time to pick,
/// and Wake now when it is asleep. Put it inside a `Menu`.
struct SnoozeMenuItems: View {
    var choose: (SnoozeChoice) -> Void
    var pick: () -> Void
    var wake: (() -> Void)?

    var body: some View {
        let now = Date.now
        Section {
            ForEach(SnoozeChoice.choices(now: now)) { choice in
                Button("\(choice.title) · \(choice.note(now: now))", icon: choice.icon) { choose(choice) }
            }
            Button("Pick a date and time…", icon: "calendar-clock", action: pick)
        }
        if let wake { Section { Button("Wake now", icon: "sun", action: wake) } }
    }
}

/// Snooze for a task's menu (the row's right-click or long-press menu and its page's More menu): the times above, and wake now when it is snoozed. A closed
/// task cannot be snoozed.
struct SnoozeMenu: View {
    @Environment(AppSession.self) private var session
    var task: PMTask

    var body: some View {
        if !task.isDone {
            Menu {
                SnoozeMenuItems(choose: { choice in Task { await session.snooze(task, to: choice) } }, pick: { session.snoozeTask = task },
                                wake: task.isSnoozed ? { Task { await session.snooze(task, until: nil) } } : nil)
            } label: { Label("Snooze", menuIcon: "moon") }
        }
    }
}

/// The date and time to snooze until, when none of the choices is it, and the reminder that only pm knows. `pick` runs with the chosen moment.
struct SnoozeTimeSheet: View {
    @Environment(\.dismiss) private var dismiss
    var subject: String
    var note: String
    var pick: (SnoozeChoice) -> Void
    @State private var moment: Date

    init(subject: String, note: String, current: String? = nil, pick: @escaping (SnoozeChoice) -> Void) {
        self.subject = subject
        self.note = note
        self.pick = pick
        let tomorrow = SnoozeChoice.choices().first { $0.key == "tomorrow" }?.at ?? .now.addingTimeInterval(86400)
        let kept = current.flatMap(ISO8601DateFormatter.moment).flatMap { $0 > .now ? $0 : nil }
        _moment = State(initialValue: kept ?? tomorrow)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Snooze until").font(Theme.heading)
            Text(subject).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(2)
            DatePicker("Snooze until", selection: $moment, in: Date.now..., displayedComponents: [.date, .hourAndMinute]).datePickerStyle(.compact)
            Text(note).font(Theme.small).foregroundStyle(Theme.secondary)
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Snooze") {
                    let chosen = SnoozeChoice(key: "pick", title: "", icon: "moon", at: moment)
                    dismiss()
                    pick(chosen)
                }.keyboardShortcut(.defaultAction).buttonStyle(.prominent)
            }
        }
        .padding(18)
        .frame(minWidth: 320, idealWidth: 360)
        .presentationDetents([.medium])
    }
}

/// The date and time to snooze a task until.
struct SnoozeView: View {
    @Environment(AppSession.self) private var session
    var task: PMTask

    var body: some View {
        SnoozeTimeSheet(subject: task.title, note: "It leaves Today, your plans and Needs Me until then, and stays in your lists, dimmed. Only in pm: nothing changes in \(task.sourceName).", current: task.snoozedUntil) { choice in
            session.snoozeTask = nil
            Task { await session.snooze(task, to: choice) }
        }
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
