import SwiftUI
import SeferUI

/// Marks a task waiting (with the client, or on anyone else): who it waits on and the day to follow up, both optional. pm moves it
/// to the source's own waiting status where there is one, else only marks it in pm; the answer says which. A task that is already
/// waiting is changed the same way.
struct WaitingView: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    @State private var who: String
    @State private var follow: String?

    init(task: PMTask) {
        self.task = task
        _who = State(initialValue: task.holdNote ?? "")
        _follow = State(initialValue: task.followUpOn)
    }

    private func close() { session.waitingTask = nil }

    private func save() {
        close()
        let name = who.trimmingCharacters(in: .whitespacesAndNewlines)
        Task { await session.update(task, status: "waiting", waitingOn: .some(name.isEmpty ? nil : name), followUpOn: .some(follow)) }
    }

    private var quick: [(title: String, icon: String, day: String)] {
        let today = Day.today()
        return [("Tomorrow", "sunrise", Day.adding(1, to: today)), ("In 3 days", "calendar-days", Day.adding(3, to: today)), ("Next week", "calendar-days", Day.adding(7, to: Day.monday(of: today)))]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Waiting").font(Theme.heading)
            Text(task.title).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(2)
            TextField("Waiting on (optional)", text: $who).textFieldStyle(.roundedBorder).accessibilityLabel("Waiting on")
            Text("Follow up").font(Theme.small).foregroundStyle(Theme.secondary)
            FlowLayout(spacing: 6) {
                ForEach(quick, id: \.day) { choice in
                    Button { follow = choice.day } label: { Chip(choice.title, icon: choice.icon, tint: follow == choice.day ? Theme.accent : Theme.secondary) }
                        .buttonStyle(.plain).accessibilityLabel("Follow up \(choice.title.lowercased())")
                }
                if follow != nil { Button { follow = nil } label: { Chip("Clear", icon: "x") }.buttonStyle(.plain).accessibilityLabel("No follow-up day") }
            }
            DatePicker("Follow up", selection: Binding(get: { follow.flatMap(Day.date) ?? Date() }, set: { follow = Day.string($0) }), displayedComponents: .date)
                .datePickerStyle(.compact)
            if let follow { Text("Follows up \(Day.label(follow)).").font(Theme.small).foregroundStyle(Theme.secondary) }
            HStack {
                Spacer()
                Button("Cancel") { close() }.keyboardShortcut(.cancelAction)
                Button("Save") { save() }.keyboardShortcut(.defaultAction).buttonStyle(.prominent)
            }
        }
        .padding(18)
        .frame(minWidth: 320, idealWidth: 360)
        .presentationDetents([.medium, .large])
    }
}

extension View {
    /// Shows the waiting sheet when a task's menu asks to mark it waiting.
    func waitingChooser() -> some View { modifier(WaitingChooserModifier()) }
}

private struct WaitingChooserModifier: ViewModifier {
    @Environment(AppSession.self) private var session

    func body(content: Content) -> some View {
        content.sheet(item: Binding(get: { session.waitingTask }, set: { session.waitingTask = $0 })) { task in
            WaitingView(task: task).environment(session)
        }
    }
}
