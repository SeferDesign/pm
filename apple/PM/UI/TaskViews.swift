import SwiftUI
import SDCPower
import SeferUI
import SeferBrand

/// A list whose rows leave gently: when the page drops a task (done, snoozed, planned for another day, moved) its row fades out and the ones
/// below slide up, instead of the list jumping. `value` is what the list shows (its rows' ids); with Reduce Motion the change is immediate.
private struct RowsLeaving<Value: Equatable>: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var value: Value

    func body(content: Content) -> some View {
        content.animation(reduceMotion ? nil : BrandMotion.fade, value: value)
    }
}

extension View {
    func rowsLeaving<Value: Equatable>(_ value: Value) -> some View { modifier(RowsLeaving(value: value)) }
}

/// A row's identity within its section. A task can be listed under two headers at once (an agent's task is also In progress or in Focus),
/// and a lazy stack that sees one id twice draws one of the rows as blank space, so each row's id carries its section's.
private struct Scoped<Item: Identifiable>: Identifiable {
    var section: String
    var item: Item
    var id: String { "\(section)/\(item.id)" }
}

struct TaskSections: View {
    @Environment(AppRouter.self) private var router
    @Environment(AppSession.self) private var session
    var sections: [TaskSection]
    var showClient = true
    var showProject = true
    var showAssigned = false
    /// The project and the day are columns at the end of each row (the calm Tasks page).
    var columns = false
    /// The calm Upcoming: a group is a line with its name and date at the left, its tasks beside them and its events in a column of their own.
    var days = false
    @State private var width: CGFloat = 0
    var empty = "Nothing here."
    /// Whether the list carries its own Select button above the rows (the Tasks page puts it in its filter row instead).
    var selectButton = true
    /// Whether its tasks can be ticked at all: Today's cannot (SDC-360).
    var selects = true
    /// Remember which groups are folded, under this name.
    var remember: String?
    /// What goes under a task's row, inside the list: a question to answer, what an agent said.
    var below: ((PMTask) -> AnyView?)?
    @Environment(\.listCursor) private var cursor
    @Environment(\.brandCalm) private var calm
    /// The titles of the sections folded away: tap a header to fold or unfold its group.
    @State private var folded: Set<String> = []
    /// The sections that start folded and have been opened since.
    @State private var opened: Set<String> = []
    /// False while the app's first page arrives: its first lanes fade in one after another; later pages and rows are not staged.
    @State private var settled = Motion.hasArrived

    private func isFolded(_ section: TaskSection) -> Bool { section.foldedAtStart ? !opened.contains(section.id) : folded.contains(section.id) }

    private func setFolded(_ section: TaskSection, _ value: Bool) {
        if section.foldedAtStart {
            if value { opened.remove(section.id) } else { opened.insert(section.id) }
        } else if value { folded.insert(section.id) } else { folded.remove(section.id) }
        if let remember { UserDefaults.standard.set(folded.sorted(), forKey: "folded.\(remember)") }
    }

    /// The rows as the keyboard moves through them: what is drawn, in its order.
    private var rows: [ListRow] {
        sections.filter { $0.count > 0 && !isFolded($0) }.flatMap { section in
            let limit = section.limit.flatMap { opened.contains("\(section.id)/all") ? nil : $0 }
            let entries: [PMTask] = section.entries?.filter { $0.birthday == nil }.prefix(limit ?? .max).compactMap { entry in
                if case .task(let task, _) = entry { task } else { nil }
            } ?? []
            return (entries + section.tasks.prefix(limit ?? .max)).map { ListRow(id: "\(section.id)/\($0.id)", task: $0) }
        }
    }

    /// ⇧-click ticks every row from the one the keyboard was on to this one.
    private func tickRange(to id: String, task: PMTask) {
        let rows = rows
        if !session.bulk.selecting { session.bulk.begin(sections.flatMap(\.allTasks)) }
        let from = rows.firstIndex { $0.id == cursor.wrappedValue }
        let to = rows.firstIndex { $0.id == id }
        let range = from.flatMap { from in to.map { rows[min(from, $0)...max(from, $0)].map(\.task) } } ?? [task]
        for task in range where !session.bulk.contains(task.id) { session.bulk.toggle(task) }
        cursor.wrappedValue = id
    }

    /// A task's row, with a checkbox in select mode (a tap ticks it instead of opening it).
    @ViewBuilder private func row(_ task: PMTask, id: String, highlight: Bool = false, groupDay: String? = nil) -> some View {
        let selecting = session.bulk.selecting
        HStack(alignment: .top, spacing: 0) {
            if selecting { SelectionBox(checked: session.bulk.contains(task.id)).padding(.leading, 14).padding(.top, 12) }
            TaskRow(task: task, showClient: showClient, showProject: showProject, showAssigned: showAssigned, isSelected: !selecting && router.selectedTaskID == task.id, highlight: highlight, groupDay: groupDay, columns: columns)
        }
        .contentShape(Rectangle())
        .hoverActions { if !selecting && !task.isDone { TaskRowActions(task: task) } }
        .listSelected(cursor.wrappedValue == id)
        .onTapGesture {
            cursor.wrappedValue = id
            if selecting { session.bulk.toggle(task) } else { router.select(task) }
        }
        .modifierTaps {
            guard selects else { return router.select(task) }
            if selecting { session.bulk.toggle(task) } else { session.bulk.begin(sections.flatMap(\.allTasks), ticking: task) }
            cursor.wrappedValue = id
        } shift: {
            if selects { tickRange(to: id, task: task) } else { router.select(task) }
        }
        .draggable(TaskDrag(id: task.id, waiting: task.isWaiting))
        .contextMenu { if !selecting { TaskMenu(task: task) } }
        .accessibilityAddTraits(selecting && session.bulk.contains(task.id) ? .isSelected : [])
        if let extra = below?(task) { extra }
    }

    var body: some View {
        let visible = sections.filter { $0.count > 0 || $0.keepsEmpty }
        if !visible.contains(where: { $0.count > 0 }) {
            EmptyNote(text: empty)
        } else {
            let selectable = visible.flatMap(\.allTasks)
            VStack(spacing: 0) {
                // Select mode: tick tasks and change them together (the bar is the window's, above the page).
                // The button is above the rows, outlined, and filled in while select mode is on; pressing it again ends it.
                if selects, selectButton, selectable.filter({ !$0.isDone }).count > 1 {
                    HStack {
                        SelectModeButton(on: session.bulk.selecting) { if session.bulk.selecting { session.bulk.stop() } else { session.bulk.begin(selectable) } }
                        Spacer()
                    }
                    .padding(.leading, Theme.listInset).padding(.top, Theme.listGap / 2)
                }
                if days { dayLines(visible) } else { list(visible) }
            }
            .preference(key: ListRowsKey.self, value: rows)
            .onAppear {
                if let remember { folded = Set(UserDefaults.standard.stringArray(forKey: "folded.\(remember)") ?? []) }
            }
        }
    }

    @ViewBuilder private func header(_ section: TaskSection) -> some View {
        let collapsed = Binding(get: { isFolded(section) }, set: { setFolded(section, $0) })
        switch section.header {
        case nil:
            // Calm: while the "N more" row offers to open it, the heading is only its name.
            GroupHeader(title: section.title, icon: section.icon, collapsed: calm && section.foldedAtStart && isFolded(section) ? nil : collapsed)
        case .moveOverdue:
            GroupHeader(title: section.title, icon: section.icon, collapsed: collapsed, onHover: calm) { MoveOverdueButton(tasks: section.allTasks) }
        case .add(let day):
            GroupHeader(title: section.title, icon: section.icon, collapsed: collapsed, onHover: true) {
                addButton("New task due \(Day.relative(day))") { router.startNewTask(due: day) }
            }
        case .client(let slug):
            GroupHeader(title: section.title, icon: section.icon, collapsed: collapsed, onHover: true) {
                addButton("New task for \(section.title)") { router.startNewTask(client: slug) }
            }
            .contextMenu {
                Group {
                    Button("New task", icon: "plus") { router.startNewTask(client: slug) }
                    Button("Open client", icon: "users") { router.open(.client(slug)) }
                }
                .menuIcons()
            }
        }
    }

    private func addButton(_ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { Lucide("plus") }.buttonStyle(.quiet).help(label).accessibilityLabel(label)
    }

    /// Where there is no room for the events' own column, they go under the day's tasks.
    private func dayLines(_ visible: [TaskSection]) -> some View {
        let beside = width >= 720
        let eventWidth = min(340, max(width * 0.34, 260))
        return LazyVStack(spacing: 0) {
            ForEach(visible) { section in
                let open = !isFolded(section)
                Theme.divider.frame(height: 1)
                HStack(alignment: .top, spacing: 0) {
                    dayName(section).frame(width: 120, alignment: .leading)
                    VStack(alignment: .leading, spacing: 0) {
                        if open {
                            let limit = section.limit.flatMap { opened.contains("\(section.id)/all") ? nil : $0 }
                            ForEach(section.tasks.prefix(limit ?? .max).map { Scoped(section: section.id, item: $0) }) { scoped in
                                row(scoped.item, id: scoped.id, groupDay: section.day)
                            }
                            if let limit, section.tasks.count > limit { moreRow("\(section.tasks.count - limit) more") { opened.insert("\(section.id)/all") } }
                        } else {
                            moreRow("\(section.count) more") { setFolded(section, false) }
                        }
                        if !beside && open { dayEvents(section).padding(.top, 4) }
                    }
                    .padding(.vertical, 8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if beside {
                        VStack(spacing: 4) { if open { dayEvents(section) } }
                            .padding(.leading, 24).padding(.top, 9).padding(.bottom, 8)
                            .frame(width: eventWidth)
                            .frame(maxHeight: .infinity, alignment: .top)
                            .overlay(alignment: .leading) { Theme.divider.frame(width: 1) }
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .contentShape(Rectangle())
                .dayDrop(section.day)
            }
        }
        .padding(.horizontal, 24)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .rowsLeaving(visible.flatMap { section in section.allTasks.map { "\(section.id)/\($0.id)" } })
    }

    private func moreRow(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) { Lucide("chevron-right", size: 15).frame(width: 15); Text(title).font(BrandFont.sized(14)) }
                .foregroundStyle(Theme.secondary).padding(.horizontal, 10).frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func dayName(_ section: TaskSection) -> some View {
        DayName(section: section) { day in router.startNewTask(due: day) }
    }

    @ViewBuilder private func dayEvents(_ section: TaskSection) -> some View {
        if !section.birthdays.isEmpty { BirthdayStrip(entries: section.birthdays, showDay: section.day == nil) }
        ForEach(section.targets.map { Scoped(section: section.id, item: $0) }) { DayTargetCard(project: $0.item) }
        ForEach(section.events.filter { !$0.event.isBirthday }.map { Scoped(section: section.id, item: $0) }) { DayEventCard(entry: $0.item, showDay: section.day == nil) }
    }

    private func list(_ visible: [TaskSection]) -> some View {
        let listed = visible.flatMap { section in section.allTasks.map { "\(section.id)/\($0.id)" } }
        return LazyVStack(spacing: 0, pinnedViews: [.sectionHeaders]) {
            ForEach(Array(visible.enumerated()), id: \.element.id) { lane, section in
                // Each lane arrives with a fade and a small rise, a beat after the one above (only the first few, so a long page is not slow).
                let arriving = !settled && lane < Motion.staggered / 2
                // A group is a card: the heading is the top of it, and its end is drawn over the last row, so no room is left under it.
                let open = !isFolded(section) && section.count > 0
                Section {
                    if section.headerless && open {
                        Color.clear.frame(height: Theme.listGap / 2)
                        GroupCardStart()
                    }
                    Group {
                    if !isFolded(section) {
                        if !section.birthdays.isEmpty {
                            BirthdayStrip(entries: section.birthdays, showDay: section.entries == nil).reveal(order: lane * 2 + 1, enabled: arriving)
                            RowRule()
                        }
                        // A capped section (Overdue) lists its first few until "Show more".
                        let limit = section.limit.flatMap { opened.contains("\(section.id)/all") ? nil : $0 }
                        if let entries = section.entries {
                            ForEach(entries.filter { $0.birthday == nil }.prefix(limit ?? .max).map { Scoped(section: section.id, item: $0) }) { scoped in
                                switch scoped.item {
                                case .event(let event):
                                    EventRow(entry: event).reveal(order: lane * 2 + 1, enabled: arriving)
                                case .task(let task, _):
                                    row(task, id: "\(section.id)/\(task.id)", highlight: true, groupDay: section.day).dayDrop(section.day).reveal(order: lane * 2 + 1, enabled: arriving)
                                }
                                RowRule()
                            }
                        }
                        ForEach(section.targets.map { Scoped(section: section.id, item: $0) }) { scoped in
                            ProjectTargetRow(project: scoped.item).reveal(order: lane * 2 + 1, enabled: arriving)
                            RowRule()
                        }
                        ForEach(section.events.filter { !$0.event.isBirthday }.map { Scoped(section: section.id, item: $0) }) { scoped in
                            EventRow(entry: scoped.item).reveal(order: lane * 2 + 1, enabled: arriving)
                            RowRule()
                        }
                        ForEach(section.tasks.prefix(limit ?? .max).map { Scoped(section: section.id, item: $0) }) { scoped in
                            row(scoped.item, id: scoped.id, groupDay: section.day).dayDrop(section.day).reveal(order: lane * 2 + 1, enabled: arriving)
                            RowRule()
                        }
                        if let limit, (section.entries?.count ?? section.tasks.count) > limit {
                            Button("Show more", icon: "chevron-down") { opened.insert("\(section.id)/all") }
                                .buttonStyle(.quiet).padding(.horizontal, Theme.rowInset).padding(.vertical, 6).frame(maxWidth: .infinity, alignment: .leading)
                            RowRule()
                        }
                    } else if calm, section.foldedAtStart, section.count > 0 {
                        // Calm: a group that starts folded says how much it holds, as a row.
                        Button { setFolded(section, false) } label: {
                            HStack(spacing: 12) { Lucide("chevron-right", size: 15).frame(width: 15); Text("\(section.count) more").font(BrandFont.sized(14)) }
                                .foregroundStyle(Theme.secondary).padding(.horizontal, 10).frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain).accessibilityLabel("Show \(section.count) more in \(section.title)")
                    }
                    }
                    .groupCardBody()
                } header: {
                    if !section.headerless {
                        header(section).groupCardHeader(folded: !open).padding(.top, calm ? 0 : Theme.listGap / 2).background(Theme.canvas)
                            .dayDrop(section.day).reveal(order: lane * 2, enabled: arriving)
                    }
                } footer: {
                    if open { GroupCardEnd() }
                    Color.clear.frame(height: calm ? 16 : Theme.listGap / 2)
                }
            }
        }
        .padding(.horizontal, calm ? 14 : Theme.listInset)
        .padding(.top, columns ? 14 : 0)
        .rowsLeaving(listed)
        .task(id: listed.isEmpty) {
            guard !listed.isEmpty, !settled else { return }
            Motion.hasArrived = true; try? await Task.sleep(for: .seconds(1)); settled = true
        }
    }
}

/// A day of the calm Upcoming: its name, its date, and on hover a new task for it; Overdue has Move all.
private struct DayName: View {
    var section: TaskSection
    var add: (String) -> Void
    @State private var hovering = false

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(spacing: 6) {
                Text(section.title).font(BrandFont.sized(13, weight: .semibold)).accessibilityAddTraits(.isHeader)
                if let day = section.day {
                    Button { add(day) } label: { Lucide("plus", size: 13).foregroundStyle(Theme.secondary).frame(width: 16, height: 16).contentShape(Rectangle()) }
                        .buttonStyle(.plain).opacity(hovering ? 1 : 0).help("New task due \(Day.relative(day))").accessibilityLabel("New task due \(Day.relative(day))")
                }
            }
            if let day = section.day { Text(Day.short(day)).font(BrandFont.sized(12)).foregroundStyle(Theme.tertiary) }
            if section.header == .moveOverdue { MoveOverdueButton(tasks: section.allTasks, plain: true).padding(.top, 4) }
        }
        .padding(.top, 16).padding(.bottom, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
    }
}

/// The line between two rows of a list; the calm look has none.
struct RowRule: View {
    @Environment(\.brandCalm) private var calm

    var body: some View {
        if !calm { Hairline() }
    }
}

/// One task, opened beside the list or as a page of its own: its details, what to do with it, and the prompt an agent would get.
struct TaskDetailView: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var id: Int
    /// Pushed onto a navigation stack as a page: the stack's own Back button (and Esc) returns, so there is no bar of ours.
    var pushed = false
    #if !os(macOS)
    @Environment(\.brandCalm) private var calm
    @Environment(\.horizontalSizeClass) private var sizeClass
    /// The iPhone shows a task in a sheet that has its own Done button; the iPad and the Mac show it beside the page.
    private var beside: Bool { sizeClass == .regular }
    #else
    private var beside: Bool { true }
    #endif

    var body: some View {
        VStack(spacing: 0) {
            // On the Mac the Close button is in the window's toolbar.
            #if !os(macOS)
            // The calm iPhone's task carries its own Close.
            if beside && !pushed && !(calm && !Platform.hasTaskPane) { closeBar }
            #endif
            Loaded(load: { [id] session in try await session.get("/tasks/\(id)") as TaskDetail }, syncScope: { $0.task.projectId.map { ["project": String($0)] } }) { detail, _ in
                TaskDetailBody(detail: detail, asPage: pushed)
            }
            .id(id)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.canvas)
        // While the task is on screen the server hears of it, so the Mac helper checks its pull request more often.
        .task(id: id) { await Power.shared.every(Pace(onScreen: .seconds(30), lowPower: .seconds(30))) { await session.seeing(task: id) } }
        #if os(macOS)
        .onExitCommand { if pushed, !router.path.isEmpty, !router.editingText { router.path.removeLast() } }
        .paneToolbar(help: "Close the task (Esc)", shown: !pushed, escCloses: !router.editingText) { router.selectedTaskID = nil }
        #endif
    }
}

extension TaskDetailView {
    /// A close button at the top of the pane, where it can be found; Escape does the same.
    private var closeBar: some View {
        HStack {
            Text("Task").font(Theme.small.weight(.medium)).foregroundStyle(Theme.secondary)
            Spacer()
            Button { router.selectedTaskID = nil } label: { Lucide("panel-right", size: 16) }
            .buttonStyle(.quiet)
            .accessibilityLabel("Close")
            .keyboardShortcut(router.editingText ? nil : .cancelAction)
            .help("Close the task (Esc)")
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
        .overlay(alignment: .bottom) { Hairline() }
    }
}

struct TaskDetailBody: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var detail: TaskDetail
    /// On a page of its own the text stays a readable width, centered.
    var asPage = false
    @State private var artifacts: TaskArtifactsLoader
    /// Screenshots handed in (a snapshot test draws them without asking the server); otherwise they load when the task opens.
    private let artifactsGiven: Bool

    init(detail: TaskDetail, asPage: Bool = false, artifacts given: TaskArtifactsLoader? = nil) {
        self.detail = detail
        self.asPage = asPage
        _artifacts = State(initialValue: given ?? TaskArtifactsLoader())
        artifactsGiven = given != nil
    }
    private var task: PMTask { detail.task }
    @Environment(\.brandCalm) private var calm
    /// The calm Mac page's earlier agent work, opened.
    @State private var showsWork = false

    /// The calm task has its own layout: on the Mac with the page's actions in the header, on the iPhone in a bar at the bottom.
    private var designed: Bool { calm }

    #if !os(macOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    /// Beside the list on an open Duo rather than in a sheet, so it needs its own Close.
    private var inPane: Bool { sizeClass == .regular }
    private var phone: Bool { calm && !Platform.hasTaskPane && !asPage }
    #else
    private var phone: Bool { false }
    private var inPane: Bool { false }
    #endif

    /// Start, finish and focus the task: its main buttons.
    @ViewBuilder private var primaryButtons: some View {
        if task.isDone {
            DoneBadge(text: task.doneText, notPlanned: task.isNotPlanned)
            if task.kind != "pr" && task.canChangeStatus { Button("Reopen") { Task { await session.update(task, status: "open") } }.buttonStyle(.quiet) }
        } else if task.canChangeStatus {
            if !task.isActive { Button("Start") { Task { await session.update(task, status: "in_progress") } }.buttonStyle(.quiet) }
            Button { Task { await session.markDone(task, leaving: router) } } label: { Label("Mark done", icon: "check") }.buttonStyle(.tinted(Theme.success))
        }
        // A closed task (done, or not planned) has nothing left to focus on.
        if !task.isDone {
            Button { Task { await session.update(task, focus: !task.focus) } } label: { Label(task.focus ? "Focused" : "Focus", icon: "target") }.buttonStyle(.quiet)
        }
    }

    /// Open the task in the terminal or the editor, or copy it as a prompt: icons only, so they fit beside the main buttons.
    @ViewBuilder private var toolButtons: some View {
        toolButton("Open in terminal", icon: "terminal", keys: "⌃⌘T") { await session.launch(task: task, action: "terminal") }
        toolButton("Open in editor", icon: "code-xml", keys: "⌃⌘E") { await session.launch(task: task, action: "editor") }
        toolButton("Copy as prompt", icon: "clipboard", keys: "⇧⌘C") { await session.copyPrompt(task) }
    }

    private func toolButton(_ title: String, icon: String, keys: String?, action: @escaping () async -> Void) -> some View {
        Button { Task { await action() } } label: { Lucide(icon) }
            .buttonStyle(.quiet)
            .accessibilityLabel(title)
            #if os(macOS)
            .help(keys.map { "\(title) (\($0))" } ?? title)
            #else
            .help(title)
            #endif
    }

    /// What is left that the buttons do not already do.
    private func moreMenu(toolButtons: Bool) -> some View {
        Menu {
            TaskMenu(task: task, onPage: true, toolButtons: toolButtons, branch: detail.branch)
        } label: { Label("More", icon: "ellipsis") }
        .menuStyle(.button).buttonStyle(.quiet).fixedSize()
    }

    private var statusName: String { task.status.map { $0.capitalized } ?? StatusIcon.name(task.shownState) }

    /// How wide the page is, which decides its layout: with room, the properties stand in a column beside the text (as Linear's do);
    /// without it (the pane beside a list, a phone), a line under the title says the few that matter and the rest are Details at the end.
    @State private var width: CGFloat = 0
    private static let sidebarFrom: CGFloat = 760

    /// Who assigned it: shown above everything, until you say you have seen it.
    @ViewBuilder private var assignedBanner: some View {
        if task.isNewlyAssigned {
            HStack(spacing: 8) {
                Lucide("user-round", size: 14).foregroundStyle(Theme.accent)
                Text(task.assignedLabel ?? "Assigned to you").font(Theme.small.weight(.medium)).foregroundStyle(Theme.primary).help(task.assignedText)
                Spacer(minLength: 8)
                Button { Task { await session.markAssignmentSeen(task) } } label: { Label("Got it", icon: "check") }.buttonStyle(.quiet)
            }
            .padding(10)
            .background(Theme.raised, in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
        }
    }

    /// With room, one row: what to do to the task, then its tools as icons at the end. Without, the buttons wrap onto a second line (no
    /// button is ever shortened) and the tools move into More.
    private var actionBar: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 6) {
                primaryButtons
                Spacer(minLength: 12)
                toolButtons
                moreMenu(toolButtons: true)
            }
            FlowLayout(spacing: 6) {
                primaryButtons
                moreMenu(toolButtons: false)
            }
        }
        // Mark done swaps the buttons for the badge: the badge pops in rather than the bar jumping.
        .animation(BrandMotion.reveal, value: task.isDone)
    }

    /// Beside the text: the agent, then finishing the task, then the rest as a row of small buttons.
    private var sideActions: some View {
        VStack(alignment: .leading, spacing: 8) {
            if task.isDone {
                HStack(spacing: 6) { primaryButtons }
            } else {
                HStack(spacing: 8) {
                    AgentStartButton(task: task, threads: detail.threadStates).fixedSize()
                    if task.canChangeStatus {
                        Button { Task { await session.markDone(task, leaving: router) } } label: { Label("Mark done", icon: "check") }.buttonStyle(.tinted(Theme.success)).fixedSize()
                    }
                }
            }
            // Icons past Start, so they stay on one line in the column.
            HStack(spacing: 4) {
                if !task.isDone {
                    if task.canChangeStatus && !task.isActive { Button("Start") { Task { await session.update(task, status: "in_progress") } }.buttonStyle(.quiet).fixedSize() }
                    toolButton(task.focus ? "Focused" : "Focus", icon: "target", keys: nil) { _ = await session.update(task, focus: !task.focus) }
                        .foregroundStyle(task.focus ? Theme.accent : Theme.primary)
                }
                toolButtons
                Menu { TaskMenu(task: task, onPage: true, toolButtons: true, branch: detail.branch) } label: { Lucide("ellipsis") }
                    .menuStyle(.button).buttonStyle(.quiet).menuIndicator(.hidden).fixedSize().help("More").accessibilityLabel("More")
            }
        }
        .animation(BrandMotion.reveal, value: task.isDone)
    }

    /// Where it stands and who it is for, as one line under the title (without the sidebar).
    private var summary: some View {
        FlowLayout(spacing: 8) {
            HStack(spacing: 6) {
                StatusIcon(state: task.shownState, size: 14)
                Text(statusName).font(Theme.small).foregroundStyle(Theme.secondary)
            }
            .fixedSize()
            DueChip(task: task)
            ClientProjectChips(task: task)
        }
    }

    private func subtasks(_ subtasks: [PMTask]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Text("Subtasks").font(Theme.heading)
                Spacer(minLength: 8)
                if task.canHaveSubtasks {
                    Button { session.subtaskParent = task } label: { Label("Add subtask", icon: "list-plus") }.buttonStyle(.quiet)
                }
            }
            VStack(spacing: 0) {
                ForEach(subtasks) { subtask in
                    TaskRow(task: subtask, showClient: false, showProject: false, showParent: false).onTapGesture { router.select(subtask) }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: Theme.radiusSmall))
            .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(Theme.divider))
        }
    }

    /// Everything but the buttons, the description and the other sections: the text column.
    private func column(sidebar: Bool) -> some View {
        VStack(alignment: .leading, spacing: 22) {
            assignedBanner
            boxed { VStack(alignment: .leading, spacing: 12) {
                ParentLink(task: task)
                // With the column of actions beside it, the text is a page to read: the title is a page's title.
                Text(task.title).font(sidebar ? Theme.title : BrandFont.sized(20, .title3, weight: .semibold)).foregroundStyle(Theme.primary).textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if task.isWaiting && !task.isSnoozed { WaitingBanner(task: task) }
                if !sidebar { summary; actionBar }
                ReplyOutcomes(task: task)
            } }

            if task.canEditBody || !(task.body ?? "").isEmpty { boxed { TaskDescription(task: task) } }

            if !detail.subtasks.isEmpty {
                boxed { subtasks(detail.subtasks) }
            } else if task.canHaveSubtasks {
                // A line to start from, like an empty description's.
                Button { session.subtaskParent = task } label: { Text("Add subtask").font(Theme.body).foregroundStyle(Theme.tertiary).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle()) }
                    .buttonStyle(.plain)
            }

            // Its pull requests first, then its agents, then what they left (artifacts).
            if !detail.pulls.isEmpty { boxed { TaskPullRequestsSection(task: task, pulls: detail.pulls) } }
            if !(task.isDone && detail.threadStates.isEmpty && detail.backgroundRuns.isEmpty) { boxed { TaskThreadsSection(task: task, threads: detail.threadStates, runs: detail.backgroundRuns, showsStart: !sidebar) } }
            // What the work left to look at (screenshots, links to other sites), all in one place.
            TaskArtifactsSection(loader: artifacts)
            TaskArtifactsNote(loader: artifacts)

            if !detail.emails.isEmpty { TaskEmailsSection(emails: detail.emails) }

            NotesSection(taskId: task.id)

            if task.canComment {
                Hairline()
                boxed { TaskCommentsSection(task: task) }
            }

            if !sidebar { boxed { TaskProperties(task: task, summaryShown: true) } }
        }
    }

    /// Calm: the text in one column (the agent's question straight after the description), its properties beside it, or under the
    /// description where the task is a narrow pane, with the buttons that are in the toolbar on a page.
    private func calmColumn(sidebar: Bool) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            assignedBanner.padding(.bottom, task.isNewlyAssigned ? 20 : 0)
            if task.parentTitle != nil { boxed { ParentLink(task: task).padding(.bottom, 8) } }
            // The iPhone's sheet says whose task it is, with the rest of what can be done at the end of that line.
            if phone {
                HStack(spacing: 8) {
                    Text(task.projectName ?? task.clientName ?? "").font(BrandFont.sized(14)).foregroundStyle(Theme.secondary).lineLimit(1)
                    Spacer(minLength: 8)
                    calmMore
                    if inPane {
                        Button { router.selectedTaskID = nil } label: { Lucide("x", size: 16).foregroundStyle(Theme.secondary).frame(width: 32, height: 32).contentShape(Rectangle()) }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Close")
                    }
                }
                .padding(.bottom, 16)
            }
            HStack(alignment: .top, spacing: 8) {
                Text(task.title).font(BrandFont.sized(sidebar ? 24 : 18, .title3, weight: .semibold)).tracking(sidebar ? -0.4 : 0)
                    .foregroundStyle(Theme.primary).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                // In a pane there is no toolbar of its own for the rest of what can be done.
                if !asPage && !phone { calmMore.padding(.top, 3) }
            }
            if phone { phoneFacts.padding(.top, 8) }
            if task.isWaiting && !task.isSnoozed { boxed { WaitingBanner(task: task).padding(.top, 12) } }
            boxed { ReplyOutcomes(task: task) }
            if task.canEditBody || !(task.body ?? "").isEmpty { boxed { TaskDescription(task: task).padding(.top, 16) } }
            ForEach(detail.threadStates) { thread in
                if thread.openQuestion != nil || session.sentAnswers[thread.id] != nil {
                    boxed { DecisionRequestView(taskId: task.id, thread: thread).padding(.top, 28) }
                }
            }
            if !sidebar && !phone {
                boxed { CalmProperties(task: task, short: true).padding(.top, 24) }
                if !asPage { paneButtons.padding(.top, 20) }
            }
            VStack(alignment: .leading, spacing: 24) {
                if !detail.subtasks.isEmpty {
                    boxed { subtasks(detail.subtasks) }
                } else if task.canHaveSubtasks && !asPage {
                    Button { session.subtaskParent = task } label: { Text("Add subtask").font(Theme.body).foregroundStyle(Theme.tertiary) }.buttonStyle(.plain)
                }
                if !detail.pulls.isEmpty { boxed { TaskPullRequestsSection(task: task, pulls: detail.pulls) } }
                boxed { earlierWork }
                TaskArtifactsSection(loader: artifacts)
                TaskArtifactsNote(loader: artifacts)
                if !detail.emails.isEmpty { TaskEmailsSection(emails: detail.emails) }
                NotesSection(taskId: task.id)
                if task.canComment { boxed { TaskCommentsSection(task: task).id(Self.comments) } }
                if !sidebar { boxed { TaskProperties(task: task, summaryShown: true) } }
            }
            .padding(.top, 32)
        }
    }

    private static let comments = "comments"

    /// The iPhone's one line under the title: where the task stands, then what presses (red).
    private var phoneFacts: some View {
        let pressing = [PriorityIcon.level(of: task.priority) >= 3 ? task.priority?.capitalized : nil,
                        task.isDone ? nil : task.dueText.map { "due \($0 == "Today" || $0 == "Tomorrow" ? $0.lowercased() : $0)" }].compactMap { $0 }.joined(separator: ", ")
        return HStack(spacing: 12) {
            Text(statusName).foregroundStyle(Theme.secondary)
            if !pressing.isEmpty {
                Text(pressing.prefix(1).uppercased() + pressing.dropFirst()).foregroundStyle(task.isOverdue || task.dueText == "Today" ? Theme.danger : Theme.secondary)
            }
        }
        .font(BrandFont.sized(14))
        .accessibilityElement(children: .combine)
    }

    /// The iPhone's actions, under the thumb: the agent, then start, finish and comment.
    private func phoneBar(_ scroll: ScrollViewProxy) -> some View {
        HStack(spacing: 10) {
            if task.isDone {
                primaryButtons
            } else {
                if task.kind != "pr" { AgentStartButton(task: task, threads: detail.threadStates, filled: true, wide: true) }
                HStack(spacing: 0) {
                    if task.canChangeStatus && !task.isActive { phoneAction("Start", "play") { Task { await session.update(task, status: "in_progress") } } }
                    if task.canChangeStatus { phoneAction("Mark done", "check") { Task { await session.markDone(task, leaving: router) } } }
                    if task.canComment { phoneAction("Comments", "message-square") { withAnimation { scroll.scrollTo(Self.comments, anchor: .top) } } }
                }
                .padding(.horizontal, 6)
                .background(Theme.selected.opacity(0.75), in: Capsule())
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
        .frame(maxWidth: .infinity)
        .background(Theme.canvas)
    }

    private func phoneAction(_ title: String, _ icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { Lucide(icon, size: 18).foregroundStyle(Theme.primary).frame(width: 46, height: 48).contentShape(Rectangle()) }
            .buttonStyle(.plain)
            .accessibilityLabel(title)
    }

    /// The agents' threads and runs: folded away unless one is at work.
    @ViewBuilder private var earlierWork: some View {
        if !detail.threadStates.isEmpty || !detail.backgroundRuns.isEmpty {
            let working = detail.threadStates.contains { $0.status == "working" }
            VStack(alignment: .leading, spacing: 8) {
                if !working {
                    Button { withAnimation(BrandMotion.fold) { showsWork.toggle() } } label: {
                        HStack(spacing: 12) {
                            Lucide(showsWork ? "chevron-down" : "chevron-right", size: 15).frame(width: 15)
                            Text("Earlier work").font(BrandFont.sized(14))
                        }
                        .foregroundStyle(Theme.secondary).frame(minHeight: 32).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityValue(showsWork ? "Expanded" : "Collapsed")
                }
                if working || showsWork { TaskThreadsSection(task: task, threads: detail.threadStates, runs: detail.backgroundRuns, showsStart: false, showsQuestions: false) }
            }
        }
    }

    /// In a pane, the two things to do with a task, across its width.
    private var paneButtons: some View {
        VStack(spacing: 6) {
            if task.isDone {
                HStack(spacing: 6) { primaryButtons }
            } else {
                if task.kind != "pr" { AgentStartButton(task: task, threads: detail.threadStates, filled: true, wide: true) }
                if task.canChangeStatus {
                    Button { Task { await session.markDone(task, leaving: router) } } label: {
                        HStack(spacing: 8) { Lucide("check", size: 15); Text("Mark done") }
                            .font(BrandFont.sized(14, weight: .medium)).foregroundStyle(Theme.primary)
                            .frame(maxWidth: .infinity, minHeight: 34)
                            .background(Theme.selected.opacity(0.75), in: RoundedRectangle(cornerRadius: BrandLayout.radiusMedium))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private var calmMore: some View {
        Menu {
            if !task.isDone {
                if task.canChangeStatus && !task.isActive { Button("Start", icon: "circle-dot") { Task { await session.update(task, status: "in_progress") } } }
                Button(task.focus ? "Remove from focus" : "Add to focus", icon: "target") { Task { await session.update(task, focus: !task.focus) } }
                Divider()
            }
            TaskMenu(task: task, onPage: true, branch: detail.branch)
        } label: { Lucide("ellipsis", size: 16).foregroundStyle(Theme.secondary).contentShape(Rectangle()) }
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).menuIcons().fixedSize()
        .help("More").accessibilityLabel("More")
    }

    #if os(macOS)
    /// The task page's header: back to where it was opened from, and what can be done with it.
    private var pageHeader: some View {
        MacHeader {
            HeaderBackButton(label: designed ? task.projectName ?? "Back" : nil) { if !router.path.isEmpty { router.path.removeLast() } }
        } centre: {
            EmptyView()
        } trailing: {
            if designed {
                HStack(spacing: 18) {
                    if task.isDone {
                        primaryButtons
                    } else {
                        if task.canChangeStatus {
                            Button { Task { await session.markDone(task, leaving: router) } } label: {
                                HStack(spacing: 7) { Lucide("check", size: 15); Text("Mark done") }.font(BrandFont.sized(14, weight: .medium)).foregroundStyle(Theme.primary).fixedSize()
                            }
                            .buttonStyle(.hover)
                        }
                        if task.kind != "pr" { AgentStartButton(task: task, threads: detail.threadStates, filled: true) }
                    }
                    calmMore
                }
            } else {
                MacNewTaskButton()
            }
        }
    }
    #endif

    var body: some View {
        let sidebar = width >= Self.sidebarFrom
        ScrollViewReader { scroll in
        ScrollView {
            Group {
                if designed {
                    HStack(alignment: .top, spacing: 56) {
                        boxed { calmColumn(sidebar: sidebar).frame(maxWidth: 640, alignment: .leading) }
                        if sidebar { boxed { CalmProperties(task: task, short: false).frame(width: 220, alignment: .leading).padding(.top, 4) } }
                    }
                    .padding(.horizontal, sidebar ? 38 : 6).padding(.vertical, sidebar ? 25 : 2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                } else if sidebar {
                    HStack(alignment: .top, spacing: 40) {
                        boxed { column(sidebar: true).frame(maxWidth: 660, alignment: .leading) }
                        VStack(alignment: .leading, spacing: 20) {
                            boxed { sideActions }
                            boxed { TaskProperties(task: task, summaryShown: false) }
                        }
                        .frame(width: 236, alignment: .leading)
                    }
                    .frame(maxWidth: .infinity)
                } else {
                    boxed { column(sidebar: false) }
                }
            }
            .padding(18)
            .frame(maxWidth: asPage && !designed ? (sidebar ? 1000 : 760) : .infinity, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .safeAreaInset(edge: .bottom, spacing: 0) { if phone { phoneBar(scroll) } }
        #if os(macOS)
        .safeAreaInset(edge: .top, spacing: 0) { if asPage { pageHeader.overlay(alignment: .bottom) { if designed { Hairline() } }.background(Theme.canvas) } }
        #endif
        .task(id: task.id) { if !artifactsGiven { await artifacts.load(task.id, session: session) } }
        .onChange(of: task, initial: true) { router.openTaskInfo = task }
        .task(id: task.id) { if !AppEnvironment.isUnitTest { RecentTasks.add(.init(id: task.id, title: task.title)) } }
        }
    }
}

/// Opens the task a subtask is part of, in the pane or page the app is set to open tasks in. Plain text when pm does not hold the parent.
struct ParentButton: View {
    @Environment(AppRouter.self) private var router
    var task: PMTask
    var title: String

    var body: some View {
        if let id = task.parentId {
            Button { router.openTask(id) } label: { Text(title).lineLimit(2).multilineTextAlignment(.leading) }
                .buttonStyle(.hover).help("Open \(title)").accessibilityHint("Opens the parent task")
        } else {
            Text(title).lineLimit(2)
        }
    }
}

/// "Subtask of …" above a subtask's title, linking to the task it is part of.
private struct ParentLink: View {
    var task: PMTask

    var body: some View {
        if let title = task.parentTitle {
            HStack(spacing: 6) {
                Lucide("corner-down-right", size: 12)
                Text("Subtask of")
                ParentButton(task: task, title: title).foregroundStyle(Theme.primary)
            }
            .font(Theme.small).foregroundStyle(Theme.secondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .contain)
        }
    }
}
