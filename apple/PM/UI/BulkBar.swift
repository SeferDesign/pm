import SwiftUI
import SeferUI
import SeferBrand

/// The checkbox of a row in select mode.
struct SelectionBox: View {
    var checked: Bool

    var body: some View {
        Lucide(checked ? "square-check" : "square", size: 16)
            .foregroundStyle(checked ? Theme.accent : Theme.secondary)
            .accessibilityHidden(true)
    }
}

/// Turns select mode on and off: an outlined "Select" button above the rows (the Tasks page: at the left of its filter row), filled in while the mode
/// is on (press it again to end the mode). Its checkbox icon lines up with the rows' own checkboxes (`inLine()`).
struct SelectModeButton: View {
    var on: Bool
    var action: () -> Void

    var body: some View {
        Button("Select", icon: on ? "square-check" : "square", action: action)
            .buttonStyle(QuietButtonStyle(prominent: on))
            .help(on ? "Stop selecting" : "Select tasks to change several at once")
            .accessibilityLabel("Select tasks")
            .accessibilityValue(on ? "On" : "Off")
            .accessibilityAddTraits(.isToggle)
    }

    /// The button's padding before its icon (`QuietButtonStyle`'s 10 pt): the button starts that far before the column of the rows' checkboxes,
    /// so the icon, not the button's edge, is what lines up with them. Use it where the content's own padding is the rows' (14 pt).
    static let iconInset: CGFloat = 10
}

extension SelectModeButton {
    /// Moves the button left so its checkbox icon sits where a row's checkbox does.
    func inLine() -> some View { padding(.leading, -Self.iconInset) }
}

/// A day to plan the ticked tasks for, or to snooze them until, picked from a calendar.
private enum BulkDayChoice: String, Identifiable {
    case plan, snooze
    var id: String { rawValue }
}

/// The bar of a task list in select mode (SDC-232): how many tasks are ticked and what to do to them all: plan, snooze, focus, mark waiting,
/// move, set a priority, mark done. One request changes them each as the task's own menu would; the banner says what became of them and offers Undo for
/// what only pm keeps. Done, a priority and a move write at each task's source, so they ask first. It floats over the page, above the banner.
struct BulkBar: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @State private var picking: BulkDayChoice?
    @State private var waiting = false
    @State private var confirmDone = false
    @State private var moveTo: Project?
    @State private var priorityTo: PriorityChoice?

    private var bulk: BulkSelection { session.bulk }
    private var picked: [PMTask] { bulk.picked }
    private func off(_ action: BulkAction) -> Bool { bulk.busy || BulkRules.eligible(action, picked).isEmpty }
    private var focusing: Bool { !BulkRules.eligible(.focus, picked).allSatisfy(\.focus) }

    var body: some View {
        Group {
            if bulk.selecting { bar }
        }
        // Another page is another list: select mode stays with the one it was started on.
        .onChange(of: router.route) { bulk.stop() }
    }

    private func run(_ action: BulkAction, _ fields: [String: JSONValue] = [:], focus: Bool = true, clearsPlan: Bool = false) {
        let tasks = picked
        Task { await session.runBulk(action, tasks, fields: fields, focus: focus, clearsPlan: clearsPlan) }
    }

    private var bar: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Text(picked.isEmpty ? "Select tasks" : "\(picked.count) selected").font(Theme.body.weight(.medium))
                Button(bulk.everyone ? "Select none" : "Select all") { bulk.toggleAll() }.buttonStyle(.quiet)
                Spacer(minLength: 0)
                Button("Cancel") { bulk.stop() }.buttonStyle(.cancel)
            }
            FlowLayout(spacing: 6) {
                planMenu
                snoozeMenu
                Button { run(.focus, ["focus": .bool(focusing)], focus: focusing) } label: { Label(focusing ? "Focus" : "Remove focus", icon: "target") }
                    .buttonStyle(.quiet).disabled(off(.focus))
                priorityMenu
                Button { waiting = true } label: { Label("Waiting…", icon: "hourglass") }.buttonStyle(.quiet).disabled(off(.waiting))
                moveMenu
                Button { confirmDone = true } label: { Label("Mark done", icon: "check") }.buttonStyle(.tinted(Theme.success)).disabled(off(.done))
            }
        }
        .disabled(bulk.busy)
        .padding(.horizontal, 14).padding(.vertical, 10)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: Theme.radius))
        .overlay(RoundedRectangle(cornerRadius: Theme.radius).strokeBorder(Theme.divider))
        .shadow(color: .black.opacity(0.2), radius: 12, y: 4)
        .frame(maxWidth: 640)
        .padding(.horizontal, 12)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Actions for the selected tasks")
        .sheet(item: $picking) { choice in
            if choice == .plan {
                BulkDaySheet(choice: choice) { day in run(.plan, ["planned_for": .string(day)]) }.environment(session)
            } else {
                SnoozeTimeSheet(subject: "\(BulkRules.eligible(.snooze, picked).count) tasks", note: "They leave Today, your plans and Needs Me until then. Only in pm: nothing changes at the tasks' sources.") { choice in
                    run(.snooze, ["snooze": .string(choice.day), "snooze_at": .string(choice.moment)])
                }.environment(session)
            }
        }
        .sheet(isPresented: $waiting) { BulkWaitingSheet(count: BulkRules.eligible(.waiting, picked).count) { who, day in
            run(.waiting, ["waiting_on": who.map(JSONValue.string) ?? .null, "follow_up_on": day.map(JSONValue.string) ?? .null])
        }.environment(session) }
        .confirmationDialog("Mark \(BulkRules.eligible(.done, picked).count) tasks done?", isPresented: $confirmDone, titleVisibility: .visible) {
            Button("Mark done") { run(.done) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Each one is closed at its source (pm itself, GitHub, ClickUp, Linear or Jira), where others will see it.")
        }
        .confirmationDialog(priorityTo.map { $0.value == "none" ? "Clear the priority of \(BulkRules.eligible(.priority, picked).count) tasks?" : "Set the priority of \(BulkRules.eligible(.priority, picked).count) tasks to \($0.title)?" } ?? "Set the priority?",
                            isPresented: Binding(get: { priorityTo != nil }, set: { if !$0 { priorityTo = nil } }), titleVisibility: .visible) {
            Button("Set priority") { if let choice = priorityTo { run(.priority, ["priority": .string(choice.value)]) } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("It is changed at each task's source, where others will see it.")
        }
        .confirmationDialog("Move \(BulkRules.eligible(.move, picked).count) tasks to \(moveTo?.name ?? "the project")?", isPresented: Binding(get: { moveTo != nil }, set: { if !$0 { moveTo = nil } }), titleVisibility: .visible) {
            Button("Move") { if let project = moveTo { run(.move, ["project": .int(project.id)]) } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("A task made in pm moves within pm. A Linear task moves in Linear itself, into the project's Linear project or team.")
        }
    }

    private var planMenu: some View {
        Menu {
            Button("Today", icon: "calendar-check") { run(.plan, ["planned_for": .string(Day.today())]) }
            Button("Tomorrow", icon: "sunrise") { run(.plan, ["planned_for": .string(SnoozeDays.tomorrow)]) }
            Button("Next Monday", icon: "calendar-days") { run(.plan, ["planned_for": .string(SnoozeDays.nextWeek)]) }
            Button("In a week", icon: "calendar-days") { run(.plan, ["planned_for": .string(Day.adding(7, to: Day.today()))]) }
            Button("Pick a day…", icon: "calendar") { picking = .plan }
            Section { Button("Clear the plan", icon: "x") { run(.plan, ["planned_for": .null], clearsPlan: true) } }
        } label: { Label("Plan", icon: "calendar-plus") }
        .menuIcons().menuStyle(.button).buttonStyle(.quiet).fixedSize().disabled(off(.plan))
    }

    private var snoozeMenu: some View {
        Menu {
            SnoozeMenuItems(choose: { choice in run(.snooze, ["snooze": .string(choice.day), "snooze_at": .string(choice.moment)]) }, pick: { picking = .snooze })
        } label: { Label("Snooze", icon: "moon") }
        .menuIcons().menuStyle(.button).buttonStyle(.quiet).fixedSize().disabled(off(.snooze))
    }

    /// The levels the ticked tasks' sources let pm choose (Jira has no None, so a selection of only Jira tasks leaves it out).
    private var priorityMenu: some View {
        let targets = BulkRules.eligible(.priority, picked)
        return Menu {
            Text("Set at each task's source")
            ForEach(PriorityChoice.choices(includingNone: !(targets.allSatisfy { $0.source == "jira" } && !targets.isEmpty))) { choice in
                Button(choice.title, icon: choice.icon) { priorityTo = choice }
            }
        } label: { Label("Priority", icon: "signal-high") }
        .menuIcons().menuStyle(.button).buttonStyle(.quiet).fixedSize().disabled(off(.priority))
    }

    /// The active projects, by client: a pm task can go to any of them, a Linear task only to one that follows a Linear project or team.
    private var moveGroups: [(client: String, projects: [Project])] {
        let others = session.projects.filter { ($0.status ?? "active") == "active" }
        return Dictionary(grouping: others) { $0.clientName ?? "" }
            .map { (client: $0.key, projects: $0.value.sorted { $0.name < $1.name }) }
            .sorted { $0.client < $1.client }
    }

    private var moveMenu: some View {
        Menu {
            if moveGroups.isEmpty {
                Text("No active project")
            } else {
                ForEach(moveGroups, id: \.client) { group in
                    Section(group.client) {
                        ForEach(group.projects) { project in Button(project.name) { moveTo = project } }
                    }
                }
            }
        } label: { Label("Move…", icon: "folder-input") }
        .menuIcons().menuStyle(.button).buttonStyle(.quiet).fixedSize().disabled(off(.move))
    }
}

/// The day to plan the ticked tasks for, or to snooze them until.
private struct BulkDaySheet: View {
    @Environment(\.dismiss) private var dismiss
    var choice: BulkDayChoice
    var pick: (String) -> Void
    @State private var day: Date

    init(choice: BulkDayChoice, pick: @escaping (String) -> Void) {
        self.choice = choice
        self.pick = pick
        _day = State(initialValue: Day.date(choice == .plan ? Day.today() : SnoozeDays.tomorrow) ?? .now)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(choice == .plan ? "Plan for" : "Snooze until").font(Theme.heading)
            DatePicker(choice == .plan ? "Plan for" : "Snooze until", selection: $day, in: (Day.date(choice == .plan ? Day.today() : SnoozeDays.tomorrow) ?? .now)..., displayedComponents: .date)
                .datePickerStyle(.compact)
            Text("Only in pm: nothing changes at the tasks' sources.").font(Theme.small).foregroundStyle(Theme.secondary)
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                Button(choice == .plan ? "Plan" : "Snooze") { let chosen = Day.string(day); dismiss(); pick(chosen) }.keyboardShortcut(.defaultAction).buttonStyle(.prominent)
            }
        }
        .padding(18)
        .frame(minWidth: 320, idealWidth: 360)
        .presentationDetents([.medium])
    }
}

/// Marks the ticked tasks waiting: on whom and the day to follow up, both optional (the same as one task's Waiting sheet).
private struct BulkWaitingSheet: View {
    @Environment(\.dismiss) private var dismiss
    var count: Int
    var save: (String?, String?) -> Void
    @State private var who = ""
    @State private var follow: String?

    private var quick: [(title: String, icon: String, day: String)] {
        let today = Day.today()
        return [("Tomorrow", "sunrise", Day.adding(1, to: today)), ("In 3 days", "calendar-days", Day.adding(3, to: today)), ("Next week", "calendar-days", Day.adding(7, to: Day.monday(of: today)))]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Waiting").font(Theme.heading)
            Text("\(count) \(count == 1 ? "task" : "tasks")").font(Theme.small).foregroundStyle(Theme.secondary)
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
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Save") {
                    let name = who.trimmingCharacters(in: .whitespacesAndNewlines)
                    let day = follow
                    dismiss()
                    save(name.isEmpty ? nil : name, day)
                }.keyboardShortcut(.defaultAction).buttonStyle(.prominent)
            }
        }
        .padding(18)
        .frame(minWidth: 320, idealWidth: 360)
        .presentationDetents([.medium, .large])
    }
}
