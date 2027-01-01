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
            if !task.isDone && task.kind != "pr" { Button("Run tonight…", icon: "moon-star") { router.tonight = task } }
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
