import SwiftUI
import SeferUI
import SeferBrand

/// What you can do to a task from a list: change it at its source, focus it, plan it, start an agent on it.
struct TaskMenu: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var task: PMTask
    /// The task's own page, which has buttons for starting, finishing, focusing, the agent, the due date and the pull request: its
    /// More menu leaves those out rather than say them twice.
    var onPage = false
    /// The page also has buttons for the terminal, the editor and the prompt when there is room for them; without room they stay here.
    var toolButtons = false
    /// The task's branch name (known on its own page), for Copy branch name.
    var branch: String? = nil

    var body: some View {
        content.menuIcons()
    }

    /// One `Section` per group of related items. SwiftUI puts the divider between sections that have something in them, so a
    /// group that is empty for this task leaves no stray divider; the web menu does the same with `DropdownMenuGroups`.
    @ViewBuilder private var content: some View {
        if !onPage {
            Section { Button("Open", icon: "panel-right") { router.select(task) } }
        }
        // A reply to what the task was waiting on: handled, or wait again.
        if ReplyOutcomes.applies(to: task) { Section { ReplyMenuItems(task: task) } }
        Section {
            if !task.canChangeStatus {
                // pm only reads Bitbucket: nothing here changes the task at its source.
            } else if task.isDone {
                if !onPage || task.kind == "pr" { Button("Reopen", icon: "rotate-ccw") { Task { await session.update(task, status: "open") } } }
            } else {
                if !onPage {
                    if !task.isActive { Button("Start", icon: "circle-dot") { Task { await session.update(task, status: "in_progress") } } }
                    Button("Mark done", icon: "check") { Task { await session.finish(task) } }
                }
                // Closed at GitHub as not planned; cancelled in pm, ClickUp, Linear and Jira.
                Button("Close as not planned", icon: "circle-x") { Task { await session.finish(task, as: "dropped") } }
            }
            if !task.isDone && task.kind != "pr" && task.canChangeStatus {
                // With someone else, or being checked. Both go to the source's own status where it has one, else only pm marks the task.
                if (task.isWaiting && !task.isSnoozed) || task.isInReview { Button("Back to work", icon: "circle-dot") { Task { await session.update(task, status: "in_progress") } } }
                Button(task.isWaiting && !task.isSnoozed ? "Change who it's waiting on…" : "Waiting…", icon: "hourglass") { session.waitingTask = task }
                if !task.isInReview { Button("In review", icon: "eye") { Task { await session.update(task, status: "in_review") } } }
            }
        }
        Section {
            if !onPage && !task.isDone { Button(task.focus ? "Remove from focus" : "Add to focus", icon: "target") { Task { await session.update(task, focus: !task.focus) } } }
            Menu {
                Button("Today", icon: "calendar-check") { Task { await session.update(task, plannedFor: .some(Day.today())) } }
                Button("Tomorrow", icon: "sunrise") { Task { await session.update(task, plannedFor: .some(Day.adding(1, to: Day.today()))) } }
                Button("Next Monday", icon: "calendar-days") { Task { await session.update(task, plannedFor: .some(Day.adding(7, to: Day.monday(of: Day.today())))) } }
                if task.plannedFor != nil { Button("Clear", icon: "x") { Task { await session.update(task, plannedFor: .some(nil)) } } }
            } label: { Label("Plan for", menuIcon: "calendar-plus") }
            if task.canChangeDueDate && !onPage {
                Menu { DueDateMenuItems(task: task) } label: { Label("Due date", menuIcon: "calendar-clock") }
            }
            SnoozeMenu(task: task)
            if task.canEditTitle { Button("Edit title…", icon: "pencil") { session.titleTask = task } }
            if task.canChangePriority && !task.isDone {
                Menu { PriorityMenuItems(task: task) } label: { Label("Priority", menuIcon: "signal-high") }
            }
            if task.canEditDetails { Button("Labels, assignees and blockers…", icon: "list-checks") { session.detailsTask = task } }
            if task.canMoveProject { MoveToProjectMenu(task: task) }
            if task.canHaveSubtasks {
                Button("Add subtask…", icon: "list-plus") { session.subtaskParent = task }
                Button("Make a subtask of…", icon: "corner-down-right") { session.parentChoiceTask = task }
            }
        }
        // A note about the task, or a recording of a call about it, is rare, so the task's page has no button for either: they are here.
        Section {
            if task.kind != "pr" { Button("Wrap up…", icon: "package-check") { router.wrapUp(task.id) } }
            Button("New note…", icon: "notebook-pen") { session.noteTask = task }
            #if os(macOS)
            Button("Record meeting…", icon: "mic") { CallTranscription.shared.recordRequest = CTRecordRequest(task: task.id) }
                .disabled(CallTranscription.shared.recorder.isRecording)
            #endif
        }
        // A task with an agent already has a thread: the first button opens it, the second starts another. Without one they would
        // be the same thing, so there is one.
        let hasThread = task.threadStatus != nil
        Section {
            // A closed task (done, or not planned) has no work to start.
            if !onPage && !task.isDone { Button(hasThread ? "Open agent" : "Start agent", icon: "rocket") { Task { await session.launch(task: task) } } }
            if hasThread && !task.isDone { Button("Start a new agent", icon: "rocket") { Task { await session.launch(task: task, newThread: true) } } }
            if !onPage && task.canResearch { Button("Research with AI", icon: "search") { Task { await session.research(task: task) } } }
            if !toolButtons {
                Button("Open in terminal", icon: "square-terminal") { Task { await session.launch(task: task, action: "terminal") } }
                Button("Open in editor", icon: "code-xml") { Task { await session.launch(task: task, action: "editor") } }
                Button("Copy as prompt", icon: "clipboard") { Task { await session.copyPrompt(task) } }
            }
            Button("Copy URL", icon: "link-2") { Task { await session.copyURL(path: "/tasks/\(task.id)") } }
            if let branch {
                Button("Copy branch name", icon: "git-branch") { Pasteboard.copy(branch); session.show(.success, "Copied the branch name") }
            }
        }
        if let pr = task.prStatus, !onPage, task.source == "github" {
            Section { PullRequestMenuItems(task: task, status: pr) }
        }
        if let url = task.url.flatMap(URL.init(string:)) {
            Section { Link(destination: SourceLinks.destination(for: url, source: task.source)) { Label("Open in \(task.sourceName)", source: task.source) } }
        }
        // (A GitHub issue cannot be deleted, only closed as not planned, which is already above.)
        if task.canDelete && task.source != "github" {
            Section { Button("Delete task…", icon: "trash-2", role: .destructive) { session.deleteRequest = task } }
        }
    }
}

/// The question before a task is deleted: where it goes and that it cannot be undone. Deleting the task you have open closes it.
struct TaskDeleteConfirmation: ViewModifier {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    func body(content: Content) -> some View {
        content.confirmationDialog(
            session.deleteRequest.map { $0.source == "github" ? "Close this issue?" : "Delete this task?" } ?? "",
            isPresented: Binding(get: { session.deleteRequest != nil }, set: { if !$0 { session.deleteRequest = nil } }),
            titleVisibility: .visible, presenting: session.deleteRequest
        ) { task in
            Button(task.source == "github" ? "Close as not planned" : "Delete task", role: .destructive) {
                Task {
                    guard await session.delete(task) else { return }
                    if router.selectedTaskID == task.id { router.selectedTaskID = nil }
                    if router.path.last == .task(task.id) { router.path.removeLast() }
                }
            }
        } message: { task in
            Text(task.deleteWarning)
        }
    }
}

extension View {
    func taskDeleteConfirmation() -> some View { modifier(TaskDeleteConfirmation()) }
}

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
    var empty = "Nothing here."
    /// Whether the list carries its own Select button above the rows (the Tasks page puts it in its filter row instead).
    var selectButton = true
    /// Remember which groups are folded, under this name.
    var remember: String?
    /// What goes under a task's row, inside the list: a question to answer, what an agent said.
    var below: ((PMTask) -> AnyView?)?
    @Environment(\.listCursor) private var cursor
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
            TaskRow(task: task, showClient: showClient, showProject: showProject, showAssigned: showAssigned, isSelected: !selecting && router.selectedTaskID == task.id, highlight: highlight, groupDay: groupDay)
        }
        .contentShape(Rectangle())
        .hoverActions { if !selecting && !task.isDone { TaskRowActions(task: task) } }
        .listSelected(cursor.wrappedValue == id)
        .onTapGesture {
            cursor.wrappedValue = id
            if selecting { session.bulk.toggle(task) } else { router.select(task) }
        }
        .modifierTaps {
            if selecting { session.bulk.toggle(task) } else { session.bulk.begin(sections.flatMap(\.allTasks), ticking: task) }
            cursor.wrappedValue = id
        } shift: { tickRange(to: id, task: task) }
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
                if selectButton, selectable.filter({ !$0.isDone }).count > 1 {
                    HStack {
                        SelectModeButton(on: session.bulk.selecting) { if session.bulk.selecting { session.bulk.stop() } else { session.bulk.begin(selectable) } }
                        Spacer()
                    }
                    .padding(.leading, Theme.listInset).padding(.top, Theme.listGap / 2)
                }
                list(visible)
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
            GroupHeader(title: section.title, icon: section.icon, collapsed: collapsed)
        case .moveOverdue:
            GroupHeader(title: section.title, icon: section.icon, collapsed: collapsed) { MoveOverdueButton(tasks: section.allTasks) }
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
                            Hairline()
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
                                Hairline()
                            }
                        }
                        ForEach(section.targets.map { Scoped(section: section.id, item: $0) }) { scoped in
                            ProjectTargetRow(project: scoped.item).reveal(order: lane * 2 + 1, enabled: arriving)
                            Hairline()
                        }
                        ForEach(section.events.filter { !$0.event.isBirthday }.map { Scoped(section: section.id, item: $0) }) { scoped in
                            EventRow(entry: scoped.item).reveal(order: lane * 2 + 1, enabled: arriving)
                            Hairline()
                        }
                        ForEach(section.tasks.prefix(limit ?? .max).map { Scoped(section: section.id, item: $0) }) { scoped in
                            row(scoped.item, id: scoped.id, groupDay: section.day).dayDrop(section.day).reveal(order: lane * 2 + 1, enabled: arriving)
                            Hairline()
                        }
                        if let limit, (section.entries?.count ?? section.tasks.count) > limit {
                            Button("Show more", icon: "chevron-down") { opened.insert("\(section.id)/all") }
                                .buttonStyle(.quiet).padding(.horizontal, Theme.rowInset).padding(.vertical, 6).frame(maxWidth: .infinity, alignment: .leading)
                            Hairline()
                        }
                    }
                    }
                    .groupCardBody()
                } header: {
                    if !section.headerless {
                        header(section).groupCardHeader(folded: !open).padding(.top, Theme.listGap / 2).background(Theme.canvas)
                            .dayDrop(section.day).reveal(order: lane * 2, enabled: arriving)
                    }
                } footer: {
                    if open { GroupCardEnd() }
                    Color.clear.frame(height: Theme.listGap / 2)
                }
            }
        }
        .padding(.horizontal, Theme.listInset)
        .rowsLeaving(listed)
        .task(id: listed.isEmpty) {
            guard !listed.isEmpty, !settled else { return }
            Motion.hasArrived = true; try? await Task.sleep(for: .seconds(1)); settled = true
        }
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
            if beside && !pushed { closeBar }
            #endif
            Loaded(load: { [id] session in try await session.get("/tasks/\(id)") as TaskDetail }, syncScope: { $0.task.projectId.map { ["project": String($0)] } }) { detail, _ in
                TaskDetailBody(detail: detail, asPage: pushed)
            }
            .id(id)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.canvas)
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
            VStack(alignment: .leading, spacing: 12) {
                ParentLink(task: task)
                // With the column of actions beside it, the text is a page to read: the title is a page's title.
                Text(task.title).font(sidebar ? Theme.title : BrandFont.sized(20, .title3, weight: .semibold)).foregroundStyle(Theme.primary).textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if task.isWaiting && !task.isSnoozed { WaitingBanner(task: task) }
                if !sidebar { summary; actionBar }
                ReplyOutcomes(task: task)
            }

            if task.canEditBody || !(task.body ?? "").isEmpty { TaskDescription(task: task) }

            if !detail.subtasks.isEmpty {
                subtasks(detail.subtasks)
            } else if task.canHaveSubtasks {
                // A line to start from, like an empty description's.
                Button { session.subtaskParent = task } label: { Text("Add subtask").font(Theme.body).foregroundStyle(Theme.tertiary).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle()) }
                    .buttonStyle(.plain)
            }

            // Its pull requests first, then its agents, then what they left (artifacts).
            if !detail.pulls.isEmpty { TaskPullRequestsSection(task: task, pulls: detail.pulls) }
            if !(task.isDone && detail.threadStates.isEmpty && detail.backgroundRuns.isEmpty) { TaskThreadsSection(task: task, threads: detail.threadStates, runs: detail.backgroundRuns, showsStart: !sidebar) }
            // What the work left to look at (screenshots, links to other sites), all in one place.
            TaskArtifactsSection(loader: artifacts)
            TaskArtifactsNote(loader: artifacts)

            if !detail.emails.isEmpty { TaskEmailsSection(emails: detail.emails) }

            NotesSection(taskId: task.id)

            if task.canComment {
                Hairline()
                TaskCommentsSection(task: task)
            }

            if !sidebar { TaskProperties(task: task, summaryShown: true) }
        }
    }

    var body: some View {
        let sidebar = width >= Self.sidebarFrom
        ScrollView {
            Group {
                if sidebar {
                    HStack(alignment: .top, spacing: 40) {
                        column(sidebar: true).frame(maxWidth: 660, alignment: .leading)
                        VStack(alignment: .leading, spacing: 20) {
                            sideActions
                            TaskProperties(task: task, summaryShown: false)
                        }
                        .frame(width: 236, alignment: .leading)
                    }
                    .frame(maxWidth: .infinity)
                } else {
                    column(sidebar: false)
                }
            }
            .padding(18)
            .frame(maxWidth: asPage ? (sidebar ? 1000 : 760) : .infinity, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .task(id: task.id) { if !artifactsGiven { await artifacts.load(task.id, session: session) } }
        .onChange(of: task, initial: true) { router.openTaskInfo = task }
        .task(id: task.id) { if !AppEnvironment.isUnitTest { RecentTasks.add(.init(id: task.id, title: task.title)) } }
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
