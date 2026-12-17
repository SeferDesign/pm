import SwiftUI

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
                // Closed at GitHub as not planned; cancelled in ClickUp, Linear and Jira.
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
            if task.canMoveProject { MoveToProjectMenu(task: task) }
            if task.canHaveSubtasks {
                Button("Add subtask…", icon: "list-plus") { session.subtaskParent = task }
                Button("Make a subtask of…", icon: "corner-down-right") { session.parentChoiceTask = task }
            }
        }
        // A note about the task, or a recording of a call about it, is rare, so the task's page has no button for either: they are here.
        Section {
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

/// The due date's choices: a few days, a day to pick, or none. In the More menu and under the due date itself.
struct DueDateMenuItems: View {
    @Environment(AppSession.self) private var session
    var task: PMTask

    var body: some View {
        items.menuIcons()
    }

    @ViewBuilder private var items: some View {
        Button("Today", icon: "calendar-check") { Task { await session.update(task, dueDate: .some(Day.today())) } }
        Button("Tomorrow", icon: "sunrise") { Task { await session.update(task, dueDate: .some(Day.adding(1, to: Day.today()))) } }
        Button("Next Monday", icon: "calendar-days") { Task { await session.update(task, dueDate: .some(Day.adding(7, to: Day.monday(of: Day.today())))) } }
        Button("In a week", icon: "calendar-days") { Task { await session.update(task, dueDate: .some(Day.adding(7, to: Day.today()))) } }
        Button("Pick a day…", icon: "calendar") { session.dueDateTask = task }
        if task.dueDate != nil { Button("Remove the due date", icon: "x") { Task { await session.update(task, dueDate: .some(nil)) } } }
    }
}

/// Moves a Linear task to another project (at Linear, so it stays there): the projects that follow a Linear project or team,
/// by client.
struct MoveToProjectMenu: View {
    @Environment(AppSession.self) private var session
    var task: PMTask

    private var groups: [(client: String, projects: [Project])] {
        let others = session.projects.filter { $0.id != task.projectId && $0.followsLinear && ($0.status ?? "active") == "active" }
        return Dictionary(grouping: others) { $0.clientName ?? "" }
            .map { (client: $0.key, projects: $0.value.sorted { $0.name < $1.name }) }
            .sorted { $0.client < $1.client }
    }

    var body: some View {
        Menu {
            if groups.isEmpty {
                Text("No other project follows Linear")
            } else {
                ForEach(groups, id: \.client) { group in
                    Section(group.client) {
                        ForEach(group.projects) { project in
                            Button(project.name) { Task { await session.update(task, project: project.id) } }
                        }
                    }
                }
            }
        } label: { Label("Move to project", menuIcon: "folder-input") }
        .menuIcons()
    }
}

/// What to do about a task's pull request: run its failed checks again, send an agent back to fix them or to answer the review,
/// or copy that prompt. Each is enabled only when there is something to do.
struct PullRequestMenuItems: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    var status: PRStatus

    var body: some View {
        items.menuIcons()
    }

    @ViewBuilder private var items: some View {
        Button("Re-run failed checks", icon: "rotate-cw") { Task { await session.rerunChecks(task) } }.disabled(!status.checksFailing)
        Button("Fix CI with an agent", icon: "bot") { Task { await session.launch(task: task, followup: "fix_ci") } }.disabled(!status.checksFailing || task.projectRepoPath == nil)
        Button("Address review comments with an agent", icon: "bot") { Task { await session.launch(task: task, followup: "address_review") } }.disabled(!status.needsReview || task.projectRepoPath == nil)
        Menu {
            Button("Fix CI", icon: "circle-alert") { Task { await session.copyFollowUpPrompt(task, kind: "fix_ci") } }.disabled(!status.checksFailing)
            Button("Address review", icon: "message-square-warning") { Task { await session.copyFollowUpPrompt(task, kind: "address_review") } }.disabled(!status.needsReview)
        } label: { Label("Copy follow-up prompt", menuIcon: "clipboard") }
    }
}

/// Groups of tasks under headers, each row opening the task beside the list.
struct TaskSection: Identifiable {
    var title: String
    var tasks: [PMTask]
    var tint: Color = Theme.secondary
    var icon: String?
    /// Calendar events under the same header (Upcoming), listed before the tasks.
    var events: [EventEntry] = []
    /// A day's events and tasks as one list (Today), in this order; with it, `tasks` and `events` are not listed again. Late and
    /// important tasks are marked, and a task planned for a time shows it.
    var entries: [AgendaEntry]?
    /// No header over the list (Today's own day: the day is already named above the page).
    var headerless = false
    /// Starts folded, until it is opened (Today's Tomorrow).
    var foldedAtStart = false
    var id: String { title }
    var count: Int { entries?.count ?? tasks.count + events.count }
}

struct TaskSections: View {
    @Environment(AppRouter.self) private var router
    var sections: [TaskSection]
    var showClient = true
    var showProject = true
    var empty = "Nothing here."
    /// The titles of the sections folded away: tap a header to fold or unfold its group.
    @State private var folded: Set<String> = []
    /// The sections that start folded and have been opened since.
    @State private var opened: Set<String> = []

    private func isFolded(_ section: TaskSection) -> Bool { section.foldedAtStart ? !opened.contains(section.id) : folded.contains(section.id) }

    private func setFolded(_ section: TaskSection, _ value: Bool) {
        if section.foldedAtStart {
            if value { opened.remove(section.id) } else { opened.insert(section.id) }
        } else if value { folded.insert(section.id) } else { folded.remove(section.id) }
    }

    var body: some View {
        let visible = sections.filter { $0.count > 0 }
        if visible.isEmpty {
            EmptyNote(text: empty)
        } else {
            LazyVStack(spacing: 0, pinnedViews: [.sectionHeaders]) {
                ForEach(visible) { section in
                    Section {
                        if !isFolded(section) {
                            if let entries = section.entries {
                                ForEach(entries) { entry in
                                    switch entry {
                                    case .event(let event):
                                        EventRow(entry: event)
                                    case .task(let task, _):
                                        TaskRow(task: task, showClient: showClient, showProject: showProject, isSelected: router.selectedTaskID == task.id, highlight: true)
                                            .onTapGesture { router.select(task) }
                                            .contextMenu { TaskMenu(task: task) }
                                    }
                                    Divider().overlay(Theme.divider)
                                }
                            }
                            ForEach(section.events) { entry in
                                EventRow(entry: entry)
                                Divider().overlay(Theme.divider)
                            }
                            ForEach(section.tasks) { task in
                                TaskRow(task: task, showClient: showClient, showProject: showProject, isSelected: router.selectedTaskID == task.id)
                                    .onTapGesture { router.select(task) }
                                    .contextMenu { TaskMenu(task: task) }
                                Divider().overlay(Theme.divider)
                            }
                        }
                    } header: {
                        if !section.headerless {
                            GroupHeader(title: section.title, count: section.count, tint: section.tint, icon: section.icon,
                                        collapsed: Binding(get: { isFolded(section) }, set: { setFolded(section, $0) }))
                        }
                    }
                }
            }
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
        .overlay(alignment: .bottom) { Divider().overlay(Theme.divider) }
    }
}

struct TaskDetailBody: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var detail: TaskDetail
    /// On a page of its own the text stays a readable width, centered.
    var asPage = false
    @State private var pictures: TaskPicturesLoader
    /// Screenshots handed in (a snapshot test draws them without asking the server); otherwise they load when the task opens.
    private let picturesGiven: Bool

    init(detail: TaskDetail, asPage: Bool = false, pictures given: TaskPicturesLoader? = nil) {
        self.detail = detail
        self.asPage = asPage
        _pictures = State(initialValue: given ?? TaskPicturesLoader())
        picturesGiven = given != nil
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
                    TaskRow(task: subtask, showClient: false, showProject: false).onTapGesture { router.select(subtask) }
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
                TaskTitle(task: task)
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

            // Its pull requests first, then its agents.
            if !detail.pulls.isEmpty { TaskPullRequestsSection(task: task, pulls: detail.pulls, pictures: pictures) }
            if !(task.isDone && detail.threadStates.isEmpty) { TaskThreadsSection(task: task, threads: detail.threadStates, pictures: pictures) }
            TaskPicturesNote(loader: pictures)

            NotesSection(taskId: task.id)

            if task.canComment {
                Divider().overlay(Theme.divider)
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
                        Divider().overlay(Theme.divider)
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
        .task(id: task.id) { if !picturesGiven { await pictures.load(task.id, session: session) } }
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
                Divider().overlay(Theme.divider)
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
            if !summaryShown { Divider().overlay(Theme.divider) }
            VStack(alignment: .leading, spacing: 8) {
                if PriorityIcon(priority: task.priority).level > 0 {
                    PropertyRow("Priority", quiet: true) { HStack(spacing: 6) { PriorityIcon(priority: task.priority); Text((task.priority ?? "").capitalized) } }
                }
                if showsHold { PropertyRow(task.isSnoozed ? "Snoozed" : "Waiting", quiet: true) { HoldChip(task: task, full: true) } }
                if let plan = task.plannedFor, !task.isWaiting { PropertyRow("Planned", quiet: true) { Text(Day.relative(plan)) } }
                if task.assignedLabel != nil { PropertyRow("Assigned", quiet: true) { Text(task.assignedBy.map { "By \($0)" } ?? "To you").help(task.assignedText) } }
                if let names = task.assigneeText { PropertyRow("Assignees", quiet: true) { Text(names).help((task.assignees ?? []).joined(separator: ", ")) } }
                if let progress = task.progress { PropertyRow("Progress", quiet: true) { Text(progress.title) } }; if let minutes = task.shownEstimate { PropertyRow("Estimate", quiet: true) { Text(Clock.duration(minutes)) } }
                if let blockers = task.blockedBy, !blockers.isEmpty { PropertyRow("Blocked by", quiet: true) { Text(blockers.map(\.id).joined(separator: ", ")).foregroundStyle(Theme.danger) } }
                if task.recurring == true { PropertyRow("Repeats", quiet: true) { Text("On a schedule") } }
                if let start = task.startDate, start <= Day.today() { PropertyRow("Started", quiet: true) { Text(Day.short(start)) } }
                if let author = task.author { PropertyRow("Opened by", quiet: true) { Text(author) } }
                PropertyRow("Source", quiet: true) { SourceLine(task: task) }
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

struct DueField: View {
    var task: PMTask
    var editable: Bool
    var bordered = true

    /// "today", "tomorrow", "Dec 23" or "Dec 11 · overdue"; nil when there is no due date.
    static func value(_ task: PMTask) -> String? {
        guard let due = task.dueDate else { return nil }
        if task.isOverdue { return "\(Day.short(due)) · overdue" }
        let word = Day.relative(due)
        return word == Day.short(due) ? word : word.lowercased()
    }

    private var value: String? { Self.value(task) }
    /// Only lateness is colored: the rest stays in the text color so it is readable on any background.
    private var tint: Color { task.isOverdue ? Theme.danger : Theme.primary }

    var body: some View {
        HStack(spacing: 5) {
            Lucide("calendar", size: 12)
            if let value {
                // In the properties list the row's own name says "Due".
                if bordered { Text("Due").foregroundStyle(task.isOverdue ? Theme.danger : Theme.secondary) }
                Text(value).fontWeight(bordered ? .medium : .regular)
            } else {
                Text("Set a due date")
            }
            if editable { Lucide("chevron-down", size: 10).opacity(0.7) }
        }
        .font(Theme.small)
        .foregroundStyle(value == nil ? Theme.secondary : tint)
        .padding(.horizontal, bordered ? 8 : 0).padding(.vertical, bordered ? 4 : 0)
        .overlay { if bordered { RoundedRectangle(cornerRadius: 6).strokeBorder(task.isOverdue ? Theme.danger.opacity(0.6) : Theme.divider.opacity(2.5), style: StrokeStyle(lineWidth: 1, dash: value == nil ? [3, 2] : [])) } }
    }
}

/// A task's title. Where pm can change it at the source it is a field: click it and type, and leaving it (or Return) saves a changed
/// title; the same or an empty one is not sent, and Escape puts the old one back.
private struct TaskTitle: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    @State private var draft = ""
    @State private var saving = false
    @FocusState private var focused: Bool

    var body: some View {
        if task.canEditTitle {
            TextField("Title", text: $draft, axis: .vertical)
                .textFieldStyle(.plain).font(Theme.title).foregroundStyle(Theme.primary).lineLimit(1...8)
                .focused($focused)
                .padding(.horizontal, 6).padding(.vertical, 2)
                .background(focused ? Theme.hover : .clear, in: RoundedRectangle(cornerRadius: 6))
                .padding(.horizontal, -6)
                .frame(maxWidth: .infinity, alignment: .leading)
                .onAppear { draft = task.title }
                .onChange(of: task.title) { draft = task.title }
                .onChange(of: focused) { if !focused { commit() } }
                .onSubmit { focused = false }
                .onKeyPress(.escape) {
                    guard focused else { return .ignored }
                    draft = task.title
                    focused = false
                    return .handled
                }
                .help("Click to rename")
                .accessibilityLabel("Title")
        } else {
            Text(task.title).font(Theme.title).foregroundStyle(Theme.primary).textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func commit() {
        let next = draft.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        guard !saving else { return }
        guard !next.isEmpty, next != task.title else { draft = task.title; return }
        draft = next
        saving = true
        Task {
            let updated = await session.update(task, title: next)
            saving = false
            draft = updated?.title ?? task.title
        }
    }
}

/// The description as Markdown. Where pm can change it at the source it has an Edit (pencil) button: nothing is editable until it
/// is pressed, and Save writes the text back.
private struct TaskDescription: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    @State private var editing = false
    @State private var saving = false
    @State private var text = ""
    @State private var selection = ""
    @State private var previewing = false
    /// The text with a checkbox just ticked, shown at once while it is saved.
    @State private var ticked: String?

    private var source: String { ticked ?? task.body ?? "" }
    /// Boxes can be ticked where the description can be changed.
    private var toggle: ((Int) -> Void)? {
        guard task.canEditBody else { return nil }
        return { line in tick(line) }
    }

    private func edit() { text = source; selection = ""; previewing = false; editing = true }

    /// No heading: the text follows the title, as in Linear. Edit is a pencil at its end; with nothing written there is a line to add it.
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if editing {
                HStack {
                    PreviewEye(on: $previewing)
                    Spacer()
                    Button("Cancel") { editing = false }.buttonStyle(.quiet).disabled(saving)
                    Button { save() } label: { Label("Save", icon: "check") }.buttonStyle(.prominent).disabled(saving || text == source)
                }
                Group {
                    if previewing {
                        ScrollView { if text.isBlank { Text("Nothing written yet.").font(Theme.small).foregroundStyle(Theme.secondary) } else { MarkdownView(source: text) } }
                            .frame(maxWidth: .infinity, alignment: .leading).padding(12)
                    } else {
                        MarkdownTextEditor(text: $text, selection: $selection)
                    }
                }
                .frame(minHeight: 200)
                    .clipShape(RoundedRectangle(cornerRadius: 6))
                    .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.divider))
            } else if source.isEmpty {
                Button { edit() } label: { Label("Add a description", icon: "pencil") }
                    .buttonStyle(.quiet)
                    .help("Write the description")
            } else {
                HStack(alignment: .top, spacing: 6) {
                    MarkdownView(source: source, onToggle: toggle).frame(maxWidth: .infinity, alignment: .leading)
                    if task.canEditBody {
                        Button { edit() } label: { Lucide("pencil").frame(width: 26, height: 22).contentShape(Rectangle()) }
                            .buttonStyle(.hoverIcon).foregroundStyle(Theme.secondary)
                            .accessibilityLabel("Edit the description")
                            .help("Edit the description")
                    }
                }
            }
        }
        .onChange(of: task.id) { editing = false; ticked = nil }
        .onChange(of: task.body) { ticked = nil }
    }

    /// Ticking a box saves the description as if it had been edited by hand.
    private func tick(_ line: Int) {
        guard !saving else { return }
        let next = MarkdownChecklist.toggled(source, line: line)
        guard next != source else { return }
        ticked = next
        saving = true
        Task {
            let updated = await session.update(task, body: .some(next))
            saving = false
            if updated == nil { ticked = nil }
        }
    }

    private func save() {
        saving = true
        Task {
            let updated = await session.update(task, body: .some(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : text))
            saving = false
            if updated != nil { editing = false }
        }
    }
}
