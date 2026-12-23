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
                    Button("Mark done", icon: "check") { Task { await session.update(task, status: "done") } }
                }
                // Closed at GitHub as not planned; cancelled in pm, ClickUp, Linear and Jira.
                Button("Close as not planned", icon: "circle-x") { Task { await session.update(task, status: "dropped") } }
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
        content.animation(reduceMotion ? nil : .easeOut(duration: 0.22), value: value)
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
    var empty = "Nothing here."
    /// Whether the list carries its own Select button above the rows (the Tasks page puts it in its filter row instead).
    var selectButton = true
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
    }

    /// A task's row, with a checkbox in select mode (a tap ticks it instead of opening it).
    @ViewBuilder private func row(_ task: PMTask, highlight: Bool = false) -> some View {
        let selecting = session.bulk.selecting
        HStack(alignment: .top, spacing: 0) {
            if selecting { SelectionBox(checked: session.bulk.contains(task.id)).padding(.leading, 14).padding(.top, 12) }
            TaskRow(task: task, showClient: showClient, showProject: showProject, isSelected: !selecting && router.selectedTaskID == task.id, highlight: highlight, marked: !selecting)
        }
        // With the checkbox before the row, the wash and the edge belong to the whole line: the edge at its start, before the checkbox.
        .modifier(MarkedRow(tint: selecting ? TaskRow.markTint(for: task, highlight: highlight) : nil))
        .contentShape(Rectangle())
        .onTapGesture { if selecting { session.bulk.toggle(task) } else { router.select(task) } }
        .contextMenu { if !selecting { TaskMenu(task: task) } }
        .accessibilityAddTraits(selecting && session.bulk.contains(task.id) ? .isSelected : [])
    }

    var body: some View {
        let visible = sections.filter { $0.count > 0 }
        if visible.isEmpty {
            EmptyNote(text: empty)
        } else {
            let selectable = visible.flatMap(\.allTasks)
            VStack(spacing: 0) {
                // Select mode: tick tasks and change them together (the bar is the window's, above the page).
                // The button is above the rows, outlined, and filled in while select mode is on; pressing it again ends it. Its checkbox icon sits
                // in the column of the rows' own checkboxes (`SelectModeButton.inLine`).
                if selectButton, selectable.filter({ !$0.isDone }).count > 1 {
                    HStack {
                        SelectModeButton(on: session.bulk.selecting) { if session.bulk.selecting { session.bulk.stop() } else { session.bulk.begin(selectable) } }
                            .inLine()
                        Spacer()
                    }
                    .padding(.leading, 14).padding(.vertical, 6)
                }
                list(visible)
            }
        }
    }

    private func list(_ visible: [TaskSection]) -> some View {
        let listed = visible.flatMap { section in section.allTasks.map { "\(section.id)/\($0.id)" } }
        return LazyVStack(spacing: 0, pinnedViews: [.sectionHeaders]) {
            ForEach(Array(visible.enumerated()), id: \.element.id) { lane, section in
                // Each lane arrives with a fade and a small rise, a beat after the one above (only the first few, so a long page is not slow).
                let arriving = !settled && lane < Motion.staggered / 2
                Section {
                    if !isFolded(section) {
                        if !section.birthdays.isEmpty {
                            BirthdayStrip(entries: section.birthdays, showDay: section.entries == nil).reveal(order: lane * 2 + 1, enabled: arriving)
                            Hairline()
                        }
                        if let entries = section.entries {
                            ForEach(entries.filter { $0.birthday == nil }.map { Scoped(section: section.id, item: $0) }) { scoped in
                                switch scoped.item {
                                case .event(let event):
                                    EventRow(entry: event).reveal(order: lane * 2 + 1, enabled: arriving)
                                case .task(let task, _):
                                    row(task, highlight: true).reveal(order: lane * 2 + 1, enabled: arriving)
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
                        ForEach(section.tasks.map { Scoped(section: section.id, item: $0) }) { scoped in
                            row(scoped.item).reveal(order: lane * 2 + 1, enabled: arriving)
                            Hairline()
                        }
                    }
                } header: {
                    if !section.headerless {
                        GroupHeader(title: section.title, count: section.count, tint: section.tint, icon: section.icon,
                                    collapsed: Binding(get: { isFolded(section) }, set: { setFolded(section, $0) }))
                            .reveal(order: lane * 2, enabled: arriving)
                    }
                }
            }
        }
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
        .onExitCommand { if pushed, !router.path.isEmpty { router.path.removeLast() } }
        .paneToolbar(help: "Close the task (Esc)", shown: !pushed) { router.selectedTaskID = nil }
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
            .keyboardShortcut(.cancelAction)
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
        toolButton("Open in terminal", icon: "terminal") { await session.launch(task: task, action: "terminal") }
        toolButton("Open in editor", icon: "code-xml") { await session.launch(task: task, action: "editor") }
        toolButton("Copy as prompt", icon: "clipboard") { await session.copyPrompt(task) }
    }

    private func toolButton(_ title: String, icon: String, action: @escaping () async -> Void) -> some View {
        Button { Task { await action() } } label: { Lucide(icon) }
            .buttonStyle(.quiet)
            .accessibilityLabel(title)
            .help(title)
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
                Text(task.assignedText).font(Theme.small.weight(.medium)).foregroundStyle(Theme.primary)
                Spacer(minLength: 8)
                Button { Task { await session.markAssignmentSeen(task) } } label: { Label("Got it", icon: "check") }.buttonStyle(.quiet)
            }
            .padding(10)
            .background(Theme.raised, in: RoundedRectangle(cornerRadius: 6))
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
                Text("\(subtasks.count)").font(Theme.small).foregroundStyle(Theme.secondary)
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
            .clipShape(RoundedRectangle(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.divider))
        }
    }

    /// Everything but the buttons, the description and the other sections: the text column.
    private func column(sidebar: Bool) -> some View {
        VStack(alignment: .leading, spacing: 22) {
            assignedBanner
            VStack(alignment: .leading, spacing: 12) {
                ParentLink(task: task)
                Text(task.title).font(.system(size: 20, weight: .semibold)).foregroundStyle(Theme.primary).textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if !sidebar { summary }
                actionBar
                ReplyOutcomes(task: task)
            }

            if task.canEditBody || !(task.body ?? "").isEmpty { TaskDescription(task: task) }

            if !detail.subtasks.isEmpty {
                subtasks(detail.subtasks)
            } else if task.canHaveSubtasks {
                Button { session.subtaskParent = task } label: { Label("Add subtask", icon: "list-plus") }.buttonStyle(.quiet)
            }

            // Its pull requests first, then its agents, then what they left (artifacts).
            if !detail.pulls.isEmpty { TaskPullRequestsSection(task: task, pulls: detail.pulls) }
            if !(task.isDone && detail.threadStates.isEmpty && detail.backgroundRuns.isEmpty) { TaskThreadsSection(task: task, threads: detail.threadStates, runs: detail.backgroundRuns) }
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
                    HStack(alignment: .top, spacing: 22) {
                        column(sidebar: true).frame(maxWidth: .infinity, alignment: .leading)
                        Hairline()
                        TaskProperties(task: task, summaryShown: false).frame(width: 236, alignment: .leading)
                    }
                } else {
                    column(sidebar: false)
                }
            }
            .padding(18)
            .frame(maxWidth: asPage ? (sidebar ? 1080 : 760) : .infinity, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .task(id: task.id) { if !artifactsGiven { await artifacts.load(task.id, session: session) } }
    }
}

/// Opens the task a subtask is part of, in the pane or page the app is set to open tasks in. Plain text when pm does not hold the parent.
private struct ParentButton: View {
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

/// The task's properties as labelled rows, the way Linear lists them beside an issue: its status, due day, client and project, then who
/// it is for, when, how long, where it lives and which folders it is worked on in. A row with nothing to say is left out. Beside the text
/// it is the sidebar (all of it, in two groups); where the page is narrow the first four are already in the line under the title (`summaryShown`), and
/// the rest come last, under "Details".
private struct TaskProperties: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var task: PMTask
    var summaryShown: Bool

    private func go(_ destination: AppRouter.Destination) {
        if router.compact { router.selectedTaskID = nil }
        router.open(destination)
    }

    private var statusName: String { task.status.map { $0.capitalized } ?? StatusIcon.name(task.shownState) }

    private var showsHold: Bool { task.isWaiting || (task.isInReview && !statusSaysInReview(task)) }
    private var showsDue: Bool { task.canChangeDueDate || DueField.value(task) != nil }

    /// Two groups: the ones you look at (status, due day, client, project, when it changed), then the rest, quieter, after a gap and a
    /// hairline. In the sidebar there is no heading; on a narrow page, where they come last, "Details" says what they are, and the
    /// first four are already in the line under the title.
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if summaryShown {
                Hairline()
                Text("Details").font(Theme.heading)
            }
            VStack(alignment: .leading, spacing: 9) {
                if !summaryShown {
                    PropertyRow("Status") {
                        HStack(spacing: 6) { StatusIcon(state: task.shownState, size: 14); Text(statusName) }
                    }
                    if showsDue { PropertyRow("Due") { DueChip(task: task, bordered: false) } }
                    if let name = task.clientName {
                        PropertyRow("Client") {
                            if let slug = task.clientSlug {
                                Button { go(.client(slug)) } label: { propertyLabel(name, icon: "users", tint: task.clientColorValue) }
                                    .buttonStyle(.hover).help("Open \(name)").accessibilityHint("Opens the client")
                            } else { propertyLabel(name, icon: "users", tint: task.clientColorValue) }
                        }
                    }
                    if let project = task.projectName {
                        PropertyRow("Project") {
                            if let clientSlug = task.clientSlug, let slug = task.projectSlug {
                                Button { go(.project("\(clientSlug)/\(slug)")) } label: { propertyLabel(project, icon: "folder-kanban", tint: nil) }
                                    .buttonStyle(.hover).help("Open \(project)").accessibilityHint("Opens the project")
                            } else { propertyLabel(project, icon: "folder-kanban", tint: nil) }
                        }
                    }
                }
                if let moment = task.lastUpdated { PropertyRow("Updated") { Text(moment.formatted(.relative(presentation: .named, unitsStyle: .wide))) } }
            }
            if !summaryShown { Hairline() }
            VStack(alignment: .leading, spacing: 8) {
                if task.canChangePriority && !task.isDone {
                    PropertyRow("Priority", quiet: true) { PriorityField(task: task) }
                } else if PriorityIcon(priority: task.priority).level > 0 {
                    PropertyRow("Priority", quiet: true) { HStack(spacing: 6) { PriorityIcon(priority: task.priority); Text((task.priority ?? "").capitalized) } }
                }
                if showsHold { PropertyRow(task.isSnoozed ? "Snoozed" : "Waiting", quiet: true) { HoldChip(task: task, full: true) } }
                if let plan = task.plannedFor, !task.isWaiting { PropertyRow("Planned", quiet: true) { Text(Day.relative(plan)) } }
                if task.assignedLabel != nil { PropertyRow("Assigned", quiet: true) { Text(task.assignedBy.map { "By \($0)" } ?? "To you").help(task.assignedText) } }
                if let names = task.assigneeText { PropertyRow("Assignees", quiet: true) { Text(names).help((task.assignees ?? []).joined(separator: ", ")) } }
                if !task.isDone { PropertyRow("Estimate", quiet: true) { EstimateField(task: task) } } else if let minutes = task.shownEstimate { PropertyRow("Estimate", quiet: true) { Text(Clock.duration(minutes)) } }
                if let progress = task.progress { PropertyRow("Progress", quiet: true) { Text(progress.title) } }
                if let blockers = task.blockedBy, !blockers.isEmpty { PropertyRow("Blocked by", quiet: true) { Text(blockers.map(\.id).joined(separator: ", ")).foregroundStyle(Theme.danger) } }
                // A task made in pm can repeat, and any open task can start an agent when it is due; a source's own repeat is only said.
                if task.isDone || task.kind == "pr" || task.source != "pm" {
                    if task.recurring == true { PropertyRow("Repeats", quiet: true) { Text(task.recurringLabel ?? "On a schedule") } }
                }
                if !task.isDone && task.kind != "pr" { ScheduleRows(task: task) }
                if !task.isDone, let show = task.showOn, show > Day.today() { PropertyRow("Shows from", quiet: true) { Text(Day.short(show)) } }
                if let parent = task.parentTitle { PropertyRow("Part of", quiet: true) { ParentButton(task: task, title: parent) } }
                if let start = task.startDate, start <= Day.today() { PropertyRow("Started", quiet: true) { Text(Day.short(start)) } }
                if let author = task.author { PropertyRow("Opened by", quiet: true) { Text(author) } }
                PropertyRow("Source", quiet: true) { SourceLine(task: task) }
                if let moved = task.legacyUrl.flatMap(URL.init(string:)) { PropertyRow("Moved from", quiet: true) { Link(destination: moved) { Label("Linear", source: "linear") } } }
                #if os(macOS)
                let folders = task.projectRepos ?? task.projectRepoPath.map { [$0] } ?? []
                if !folders.isEmpty { PropertyRow("Folders", quiet: true) { RepoFolders(paths: folders, wraps: true) } }
                #endif
            }
        }
    }

    private func propertyLabel(_ text: String, icon: String, tint: Color?) -> some View {
        HStack(spacing: 6) {
            Lucide(icon, size: 12).foregroundStyle(tint ?? Theme.secondary)
            Text(text).foregroundStyle(Theme.primary)
        }
    }
}

extension Theme {
    /// The properties list is one size: the monospaced ids and folder names match the text beside them.
    fileprivate static let propertyMono = Font.system(size: 12 * scale, design: .monospaced)
}

/// Repeats (tasks made in pm), Shows (a repeating one) and Agent, each saved as it is changed.
private struct ScheduleRows: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    @State private var rule: RepeatRule?
    @State private var days: Int? = 0
    @State private var agent: ScheduleAgent?
    @State private var designReady = false

    private var repos: [String] { task.projectRepos ?? task.projectRepoPath.map { [$0] } ?? [] }
    private var held: ScheduleBody { ScheduleBody(repeat: task.schedule?.repeat, showDays: task.schedule.map(\.showDays) ?? 0, agent: task.schedule?.agent, zone: task.schedule?.zone ?? TimeZone.current.identifier) }

    private func adopt() {
        rule = held.repeat
        days = held.repeat == nil ? 0 : held.showDays
        agent = held.agent
    }

    /// Sends what differs from the task's own, so adopting it saves nothing.
    private func save() {
        guard rule != held.repeat || agent != held.agent || (rule != nil && days != held.showDays) else { return }
        let body = ScheduleBody(repeat: rule, showDays: days, agent: agent, zone: held.zone)
        Task { if await session.setSchedule(task, body) == nil { adopt() } }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            if task.source == "pm" {
                PropertyRow("Repeats", quiet: true) { FlowLayout(spacing: 6) { RepeatField(rule: $rule, due: task.dueDate.flatMap(Day.date) ?? Date(), brief: true) } }
            }
            if rule != nil { PropertyRow("Shows", quiet: true) { ShowField(days: $days) } }
            if task.source == "pm" || task.dueDate != nil || task.plannedFor != nil || agent != nil {
                PropertyRow("Agent", quiet: true) {
                    FlowLayout(spacing: 6) {
                        AgentScheduleField(agent: $agent, repos: repos, designReady: designReady)
                        if let current = agent, current.type == "coding" {
                            Toggle("Open a PR", isOn: Binding(get: { current.openPr ?? task.openPr ?? false }, set: { agent?.openPr = $0 }))
                            Toggle("Merge", isOn: Binding(get: { current.autoMerge ?? task.autoMerge ?? false }, set: { agent?.autoMerge = $0 }))
                        }
                    }
                }
                if let problem = task.schedule?.runError { Label(problem, icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.danger) }
            }
        }
        .onAppear(perform: adopt)
        .onChange(of: task.schedule) { adopt() }
        .onChange(of: rule) { save() }
        .onChange(of: days) { save() }
        .onChange(of: agent) { save() }
        .task {
            if let settings: DesignSettings = try? await session.get("/settings") { designReady = !(settings.designTools ?? []).isEmpty }
        }
    }
}

/// One line of the properties: its name in grey, its value beside it.
private struct PropertyRow<Value: View>: View {
    var label: String
    var value: Value
    /// The second group's rows: the value is grey too, so the first group stands out.
    var quiet: Bool

    init(_ label: String, quiet: Bool = false, @ViewBuilder value: () -> Value) {
        self.label = label
        self.quiet = quiet
        self.value = value()
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(label).foregroundStyle(Theme.secondary).frame(width: 78, alignment: .leading)
            value.frame(maxWidth: .infinity, alignment: .leading)
        }
        .font(Theme.small)
        .foregroundStyle(quiet ? Theme.secondary : Theme.primary)
        .accessibilityElement(children: .contain)
    }
}

#if os(macOS)
/// The project's folders on this Mac: each one's own name (the last part of its path) with a button that copies the whole path.
private struct RepoFolders: View {
    @Environment(AppSession.self) private var session
    var paths: [String]
    /// Wrap onto more lines when there is not room for them all on one.
    var wraps: Bool

    var body: some View {
        if !paths.isEmpty {
            if wraps { FlowLayout(spacing: 10) { folders } } else { HStack(spacing: 10) { folders }.fixedSize() }
        }
    }

    private var folders: some View {
        Group {
            ForEach(paths, id: \.self) { path in
                HStack(spacing: 4) {
                    Lucide("folder", size: 12)
                    Text((path as NSString).lastPathComponent).font(Theme.propertyMono).textSelection(.enabled)
                    Button { Pasteboard.copy(path); session.show(.success, "Copied the folder's path") } label: { Lucide("copy", size: 12) }
                        .buttonStyle(.hover)
                        .frame(width: 22, height: 22).contentShape(Rectangle())
                        .accessibilityLabel("Copy the path of \((path as NSString).lastPathComponent)")
                        .help("Copy the path: \(path)")
                }
                .foregroundStyle(Theme.secondary)
            }
        }
    }
}
#endif

/// Where the task lives: its source's logo and its id there, which opens it (the source's name when it has none).
private struct SourceLine: View {
    var task: PMTask

    var body: some View {
        HStack(spacing: 6) {
            SourceLogo(source: task.source, size: 13)
            if let key = task.externalId {
                if let url = task.url.flatMap(URL.init(string:)) {
                    Link(key, destination: SourceLinks.destination(for: url, source: task.source)).font(Theme.propertyMono)
                } else {
                    Text(key).font(Theme.propertyMono).foregroundStyle(Theme.secondary).textSelection(.enabled)
                }
            }
            Text(task.sourceName + (task.kind == "pr" ? " pull request" : "")).foregroundStyle(Theme.secondary)
        }
    }
}

/// Where a finished task stands, apart from the buttons: a solid green badge, not something to press.
private struct DoneBadge: View {
    var text: String
    /// Closed without doing it: quiet and grey, not the green of something finished.
    var notPlanned = false

    var body: some View {
        Label(text, icon: notPlanned ? "circle-x" : "circle-check")
            .font(Theme.small.weight(.medium))
            .foregroundStyle(notPlanned ? Theme.secondary : Theme.canvas)
            .padding(.horizontal, 10)
            .frame(height: 26)
            .fixedSize()
            .background(notPlanned ? Theme.secondary.opacity(0.15) : Theme.success, in: RoundedRectangle(cornerRadius: 6))
            .transition(.scale(scale: 0.85).combined(with: .opacity))
            .accessibilityElement(children: .combine)
    }
}

/// The task's client and project as chips that open their pages.
private struct ClientProjectChips: View {
    @Environment(AppRouter.self) private var router
    var task: PMTask

    /// Opens the client's or project's page. Where the task is a sheet (the iPhone, a compact iPad) it is closed first so the page
    /// shows; a task in the pane beside the page stays open, as it does when you move around.
    private func go(_ destination: AppRouter.Destination) {
        if router.compact { router.selectedTaskID = nil }
        router.open(destination)
    }

    var body: some View {
        // A row of its own width (not a flow), so it sits at the end of a line beside the due date.
        HStack(spacing: 6) {
            if let name = task.clientName {
                if let slug = task.clientSlug {
                    Button { go(.client(slug)) } label: { ClientChip(name: name, color: task.clientColorValue) }
                        .buttonStyle(.hover).help("Open \(name)").accessibilityHint("Opens the client")
                } else {
                    ClientChip(name: name, color: task.clientColorValue)
                }
            }
            if let project = task.projectName {
                if let clientSlug = task.clientSlug, let slug = task.projectSlug {
                    Button { go(.project("\(clientSlug)/\(slug)")) } label: { ProjectChip(name: project) }
                        .buttonStyle(.hover).help("Open \(project)").accessibilityHint("Opens the project")
                } else {
                    ProjectChip(name: project)
                }
            }
        }
        .fixedSize()
    }
}

/// The status at the top already says "In review", so a chip saying it again is left out.
private func statusSaysInReview(_ task: PMTask) -> Bool {
    task.isInReview && (task.status ?? "").lowercased().filter(\.isLetter) == "inreview"
}

/// The due date, directly under the title: "Due today" with a calendar and a chevron, in the text color (red once late), in an
/// outlined button so it reads as something to change. Where the task can change it, it opens the day choices and a task with none
/// shows a dashed "Set a due date"; where it cannot (GitHub, Bitbucket) the day shows without the chevron.
private struct DueChip: View {
    var task: PMTask
    /// In the properties list the value stands without the outline.
    var bordered = true

    var body: some View {
        if task.canChangeDueDate {
            Menu {
                DueDateMenuItems(task: task)
            } label: {
                DueField(task: task, editable: true, bordered: bordered)
            }
            #if os(macOS)
            // The system's borderless menu draws its label as a picture of itself (an oversized, soft icon); a button's menu draws it as it is.
            .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
            #else
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
            #endif
            .help("Change or remove the due date")
            .accessibilityLabel(DueField.value(task).map { "Due \($0). Change the due date" } ?? "Set a due date")
        } else if DueField.value(task) != nil {
            DueField(task: task, editable: false, bordered: bordered)
        }
    }
}

/// The priority in the properties list: its level (or "No priority") with a chevron, opening the levels the source offers.
private struct PriorityField: View {
    var task: PMTask

    private var name: String? {
        PriorityChoice.choices(for: task).first { $0.level == PriorityIcon.level(of: task.priority) && $0.level > 0 }?.title
    }

    var body: some View {
        Menu {
            PriorityMenuItems(task: task)
        } label: {
            HStack(spacing: 6) {
                if let name {
                    PriorityIcon(priority: task.priority)
                    Text(name).foregroundStyle(Theme.primary)
                } else {
                    Text("No priority").foregroundStyle(Theme.secondary)
                }
                Lucide("chevron-down", size: 10).opacity(0.7)
            }
            .font(Theme.small)
        }
        #if os(macOS)
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
        #else
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
        #endif
        .help("Change the priority")
        .accessibilityLabel(name.map { "Priority \($0). Change the priority" } ?? "Set a priority")
    }
}
