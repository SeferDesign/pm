import SwiftUI
import SeferUI
import SeferBrand

// What the task lists share beyond a click: moving through them with the keyboard, buttons on the row under the pointer, the status
// circle's menu, and dragging a task onto a day.

/// A task being dragged, as a link to it, so it lands as one outside pm too.
nonisolated struct TaskDrag: Hashable, Sendable, Transferable {
    var id: Int
    /// A waiting task is listed by its follow-up day, so a drop moves that.
    var waiting = false

    var text: String { "seferpm://task/\(id)\(waiting ? "?waiting" : "")" }

    init(id: Int, waiting: Bool = false) {
        self.id = id
        self.waiting = waiting
    }

    init?(text: String) {
        guard let url = URLComponents(string: text), url.scheme == AppLink.scheme, url.host == "task",
              let id = Int(url.path.dropFirst()) else { return nil }
        self.init(id: id, waiting: url.query == "waiting")
    }

    struct NotATask: Error {}

    static var transferRepresentation: some TransferRepresentation {
        ProxyRepresentation(exporting: { (drag: TaskDrag) in drag.text }, importing: { (text: String) in
            guard let drag = TaskDrag(text: text) else { throw NotATask() }
            return drag
        })
    }
}

private struct DayDrop: ViewModifier {
    @Environment(AppSession.self) private var session
    var day: String?

    func body(content: Content) -> some View {
        if let day {
            content.dropTarget(for: TaskDrag.self) { drags in
                Task { for drag in drags { await session.reschedule(taskID: drag.id, waiting: drag.waiting, to: day) } }
                return !drags.isEmpty
            }
        } else {
            content
        }
    }
}

extension View {
    /// A task dropped here is planned for `day`. Nil is no target.
    func dayDrop(_ day: String?) -> some View { modifier(DayDrop(day: day)) }
}

// MARK: Keyboard

/// One row the keyboard can be on: the same task can be listed under two headers, so the id says where it is too.
struct ListRow: Equatable {
    var id: String
    var task: PMTask
}

struct ListRowsKey: PreferenceKey {
    static let defaultValue: [ListRow] = []
    static func reduce(value: inout [ListRow], nextValue: () -> [ListRow]) { value += nextValue() }
}

extension EnvironmentValues {
    /// The row the keyboard is on, in a list with `taskKeys`.
    @Entry var listCursor: Binding<String?> = .constant(nil)
}

private struct TaskKeys: ViewModifier {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @State private var cursor: String?
    @State private var rows: [ListRow] = []
    var selects = true

    private func task(_ id: String?) -> PMTask? { rows.first { $0.id == id }?.task }

    /// Tells the Task menu what is listed and the row the keyboard is on, as it now is.
    private func publish() {
        router.listedTaskIDs = rows.map(\.task.id)
        router.cursorTask = task(cursor)
    }

    private func tick(_ id: String) {
        guard selects, let task = task(id) else { return }
        if session.bulk.selecting { session.bulk.toggle(task) } else { session.bulk.begin(rows.map(\.task), ticking: task) }
    }

    func body(content: Content) -> some View {
        content
            .environment(\.listCursor, $cursor)
            .onPreferenceChange(ListRowsKey.self) { found in
                rows = found
                publish()
            }
            .listKeys(rows.map(\.id), selection: $cursor, keys: [
                "e": { id in if let task = task(id), task.canChangeStatus, !task.isDone { Task { await session.finish(task) } } },
                "d": { id in if let task = task(id), task.canChangeDueDate { session.dueDateTask = task } },
                "s": { id in if let task = task(id), !task.isDone { session.snoozeTask = task } },
                "x": tick,
                .space: tick
            ]) { id in
                guard let task = task(id) else { return }
                if session.bulk.selecting { session.bulk.toggle(task) } else { router.select(task) }
            }
            .onChange(of: cursor) {
                guard let task = task(cursor) else { return }
                router.cursorTask = task
                // With a task open beside the list, the arrows change the one shown.
                if router.selectedTaskID != nil, router.selectedTaskID != task.id { router.openTask(task.id) }
            }
            .onAppear { publish() }
            // Only what is still this list's: the next page's may already be there.
            .onDisappear {
                if router.cursorTask?.id == task(cursor)?.id { router.cursorTask = nil }
                if router.listedTaskIDs == rows.map(\.task.id) { router.listedTaskIDs = [] }
            }
    }
}

extension View {
    /// ↑↓ to move through the task rows below, Return to open, E done, D due date, S snooze, Space or X to tick (unless `selects` is off).
    /// Put it on the scrolling list.
    func taskKeys(selects: Bool = true) -> some View { modifier(TaskKeys(selects: selects)) }
}

// MARK: Row controls

/// The status circle of a row; where the source allows a change, a click offers them.
struct StatusMenu: View {
    @Environment(AppSession.self) private var session
    var task: PMTask

    var body: some View {
        if task.canChangeStatus {
            Menu {
                StatusMenuItems(task: task)
            } label: {
                RowStatusIcon(task: task).frame(width: 16, height: 16).contentShape(Rectangle())
            }
            .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
            .accessibilityLabel("Status: \(StatusIcon.name(task.shownState)). Change it")
            .help("Change status")
        } else {
            RowStatusIcon(task: task)
        }
    }
}

struct StatusMenuItems: View {
    @Environment(AppSession.self) private var session
    var task: PMTask

    var body: some View {
        items.menuIcons()
    }

    @ViewBuilder private var items: some View {
        if task.isDone {
            Button("Reopen", icon: "rotate-ccw") { Task { await session.update(task, status: "open") } }
        } else {
            Button("Start", icon: "circle-dot") { Task { await session.update(task, status: "in_progress") } }.disabled(task.isActive)
            Button("Mark done", icon: "check") { Task { await session.finish(task) } }
            if task.kind != "pr" {
                Button("In review", icon: "eye") { Task { await session.update(task, status: "in_review") } }.disabled(task.isInReview)
                Button("Waiting…", icon: "hourglass") { session.waitingTask = task }
            }
        }
    }
}

/// Done, snooze and due date on the row under the pointer (a touch screen has them in the row's menu).
struct TaskRowActions: View {
    @Environment(AppSession.self) private var session
    var task: PMTask

    var body: some View {
        if task.canChangeStatus {
            Button { Task { await session.finish(task) } } label: { Lucide("check") }
                .buttonStyle(.quiet).help("Mark done (E)").accessibilityLabel("Mark done")
        }
        Menu {
            SnoozeMenuItems(choose: { choice in Task { await session.snooze(task, to: choice) } }, pick: { session.snoozeTask = task },
                            wake: task.isSnoozed ? { Task { await session.snooze(task, until: nil) } } : nil)
                .menuIcons()
        } label: { Lucide("moon") }
        .menuStyle(.button).buttonStyle(.quiet).menuIndicator(.hidden).fixedSize()
        .help("Snooze (S)").accessibilityLabel("Snooze")
        if task.canChangeDueDate {
            Menu { DueDateMenuItems(task: task) } label: { Lucide("calendar-clock") }
                .menuStyle(.button).buttonStyle(.quiet).menuIndicator(.hidden).fixedSize()
                .help("Due date (D)").accessibilityLabel("Due date")
        }
    }
}

// MARK: Header controls

/// The button on the Overdue header: every one of them to today, or a day you choose.
struct MoveOverdueButton: View {
    @Environment(AppSession.self) private var session
    var tasks: [PMTask]
    /// Quiet words rather than a button (the calm Upcoming).
    var plain = false
    @State private var picking = false
    @State private var day = Date.now

    var body: some View {
        Menu {
            Group {
                Button("Today", icon: "calendar-check") { move(Day.today()) }
                Button("Tomorrow", icon: "sunrise") { move(Day.adding(1, to: Day.today())) }
                Button("Next Monday", icon: "calendar-days") { move(Day.adding(7, to: Day.monday(of: Day.today()))) }
                Button("Pick a day…", icon: "calendar") { picking = true }
            }
            .menuIcons()
        } label: {
            if plain { Text("Move all").font(BrandFont.sized(12)).foregroundStyle(Theme.accent).contentShape(Rectangle()) } else { Label("Move all", icon: "calendar-arrow-down") }
        }
        .menuStyle(.button).menuIndicator(plain ? .hidden : .automatic).modifier(MoveAllStyle(plain: plain)).fixedSize()
        .popover(isPresented: $picking) {
            VStack(alignment: .trailing, spacing: 8) {
                DatePicker("Day", selection: $day, in: Date.now..., displayedComponents: .date).datePickerStyle(.graphical).labelsHidden()
                Button("Move") { picking = false; move(Day.string(day)) }.buttonStyle(.prominent).keyboardShortcut(.defaultAction)
            }
            .padding(12).frame(minWidth: 260)
            .presentationCompactAdaptation(.popover)
        }
    }

    private func move(_ day: String) { Task { await session.moveAll(tasks, to: day) } }
}

extension View {
    /// ⌘F puts the cursor in the search field this is on.
    func findShortcut(_ focus: FocusState<Bool>.Binding) -> some View {
        background {
            Button("") { focus.wrappedValue = true }.keyboardShortcut("f", modifiers: .command)
                .opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
        }
    }
}

/// The oldest late day of a project's or client's open tasks, only when there is one.
struct LateChip: View {
    var day: String?

    var body: some View {
        if let day, day < Day.lateBefore() {
            Chip(Day.short(day), icon: "calendar-x", tint: Theme.danger).accessibilityLabel("Late since \(Day.short(day))").help("Late since \(Day.short(day))")
        }
    }
}

private struct MoveAllStyle: ViewModifier {
    var plain: Bool

    func body(content: Content) -> some View {
        if plain { content.buttonStyle(.plain) } else { content.buttonStyle(.quiet) }
    }
}
