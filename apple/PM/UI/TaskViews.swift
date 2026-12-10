import SwiftUI

/// What you can do to a task from a list: change it at its source, star it, plan it, start an agent on it.
struct TaskMenu: View {
    @Environment(AppSession.self) private var session
    var task: PMTask

    var body: some View {
        if task.isDone {
            Button("Reopen") { Task { await session.update(task, status: "open") } }
        } else {
            if !task.isActive { Button("Start") { Task { await session.update(task, status: "in_progress") } } }
            Button("Mark done") { Task { await session.update(task, status: "done") } }
            Button("Drop") { Task { await session.update(task, status: "dropped") } }
        }
        Button(task.focus ? "Remove from focus" : "Add to focus") { Task { await session.update(task, focus: !task.focus) } }
        Menu("Plan for") {
            Button("Today") { Task { await session.update(task, plannedFor: .some(Day.today())) } }
            Button("Tomorrow") { Task { await session.update(task, plannedFor: .some(Day.adding(1, to: Day.today()))) } }
            Button("Next Monday") { Task { await session.update(task, plannedFor: .some(Day.adding(7, to: Day.monday(of: Day.today())))) } }
            if task.plannedFor != nil { Button("Clear") { Task { await session.update(task, plannedFor: .some(nil)) } } }
        }
        if task.canChangeDueDate {
            Menu("Due date") {
                Button("Today") { Task { await session.update(task, dueDate: .some(Day.today())) } }
                Button("Tomorrow") { Task { await session.update(task, dueDate: .some(Day.adding(1, to: Day.today()))) } }
                Button("Next Monday") { Task { await session.update(task, dueDate: .some(Day.adding(7, to: Day.monday(of: Day.today())))) } }
                Button("In a week") { Task { await session.update(task, dueDate: .some(Day.adding(7, to: Day.today()))) } }
                Button("Pick a day…") { session.dueDateTask = task }
                if task.dueDate != nil { Button("Remove the due date") { Task { await session.update(task, dueDate: .some(nil)) } } }
            }
        }
        Divider()
        Button("Start Agent") { Task { await session.launch(task: task) } }
        Button("Start a new agent") { Task { await session.launch(task: task, newThread: true) } }
        Button("Open in Rex") { Task { await session.launch(task: task, action: "rex") } }
        Button("Open in editor") { Task { await session.launch(task: task, action: "editor") } }
        Button("Copy as prompt") { Task { await session.copyPrompt(task) } }
        if let pr = task.prStatus {
            Divider()
            PullRequestMenuItems(task: task, status: pr)
        }
        if let url = task.url.flatMap(URL.init(string:)) {
            Divider()
            Link("Open in \(task.sourceName)", destination: SourceLinks.destination(for: url, source: task.source))
        }
    }
}

/// What to do about a task's pull request: run its failed checks again, send an agent back to fix them or to answer the review,
/// or copy that prompt. Each is enabled only when there is something to do.
struct PullRequestMenuItems: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    var status: PRStatus

    var body: some View {
        Button("Re-run failed checks") { Task { await session.rerunChecks(task) } }.disabled(!status.checksFailing)
        Button("Fix CI with an agent") { Task { await session.launch(task: task, followup: "fix_ci") } }.disabled(!status.checksFailing || task.projectRepoPath == nil)
        Button("Address review comments with an agent") { Task { await session.launch(task: task, followup: "address_review") } }.disabled(!status.needsReview || task.projectRepoPath == nil)
        Menu("Copy follow-up prompt") {
            Button("Fix CI") { Task { await session.copyFollowUpPrompt(task, kind: "fix_ci") } }.disabled(!status.checksFailing)
            Button("Address review") { Task { await session.copyFollowUpPrompt(task, kind: "address_review") } }.disabled(!status.needsReview)
        }
    }
}

/// Groups of tasks under headers, each row opening the task beside the list.
struct TaskSection: Identifiable {
    var title: String
    var tasks: [PMTask]
    var tint: Color = Theme.secondary
    var icon: String?
    var id: String { title }
}

struct TaskSections: View {
    @Environment(AppRouter.self) private var router
    var sections: [TaskSection]
    var showClient = true
    var showProject = true
    var empty = "Nothing here."

    var body: some View {
        let visible = sections.filter { !$0.tasks.isEmpty }
        if visible.isEmpty {
            EmptyNote(text: empty)
        } else {
            LazyVStack(spacing: 0, pinnedViews: [.sectionHeaders]) {
                ForEach(visible) { section in
                    Section {
                        ForEach(section.tasks) { task in
                            TaskRow(task: task, showClient: showClient, showProject: showProject, isSelected: router.selectedTaskID == task.id)
                                .onTapGesture { router.select(task) }
                                .contextMenu { TaskMenu(task: task) }
                            Divider().overlay(Theme.divider)
                        }
                    } header: {
                        GroupHeader(title: section.title, count: section.tasks.count, tint: section.tint, icon: section.icon)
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
    #if !os(macOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    /// The iPhone shows a task in a sheet that has its own Done button; the iPad and the Mac show it beside the page.
    private var beside: Bool { sizeClass == .regular }
    #else
    private var beside: Bool { true }
    #endif
    private var asPage: Bool { beside && router.taskOpening == .page }

    var body: some View {
        VStack(spacing: 0) {
            if beside { closeBar }
            Loaded(load: { [id] session in try await session.get("/tasks/\(id)") as TaskDetail }) { detail, _ in
                TaskDetailBody(detail: detail, asPage: asPage)
            }
            .id(id)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.canvas)
    }
}

extension TaskDetailView {
    /// A close button at the top of the pane (a Back button on a page), where it can be found; Escape does the same.
    private var closeBar: some View {
        HStack {
            if asPage {
                Button { router.selectedTaskID = nil } label: { Label("Back", icon: "chevron-left").labelStyle(.titleAndIcon) }
                    .buttonStyle(.quiet)
                    .keyboardShortcut(.cancelAction)
                    .help("Back to the list (Esc)")
                Spacer()
            } else {
                Text("Task").font(Theme.small.weight(.medium)).foregroundStyle(Theme.secondary)
                Spacer()
                Button { router.selectedTaskID = nil } label: {
                    Label("Close", icon: "x").labelStyle(.titleAndIcon)
                }
                .buttonStyle(.quiet)
                .keyboardShortcut(.cancelAction)
                .help("Close the task (Esc)")
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
        .overlay(alignment: .bottom) { Divider().overlay(Theme.divider) }
    }
}

private struct TaskDetailBody: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var detail: TaskDetail
    /// On a page of its own the text stays a readable width, centered.
    var asPage = false
    private var task: PMTask { detail.task }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 8) {
                    StatusIcon(state: task.state, size: 16)
                    Text(task.status.map { $0.capitalized } ?? StatusIcon.name(task.state)).font(Theme.small).foregroundStyle(Theme.secondary)
                    if let key = task.externalId { Text(key.count > 12 ? String(key.prefix(10)) + "…" : key).font(Theme.mono).foregroundStyle(Theme.tertiary) }
                }
                Text(task.title).font(.system(size: 17, weight: .semibold)).foregroundStyle(Theme.primary).textSelection(.enabled)

                FlowChips(task: task)

                HStack(spacing: 6) {
                    if task.isDone {
                        Button("Reopen") { Task { await session.update(task, status: "open") } }.buttonStyle(.quiet)
                    } else {
                        if !task.isActive { Button("Start") { Task { await session.update(task, status: "in_progress") } }.buttonStyle(.quiet) }
                        Button("Done") { Task { await session.update(task, status: "done") } }.buttonStyle(.quiet)
                    }
                    Button { Task { await session.update(task, focus: !task.focus) } } label: { Label(task.focus ? "Focused" : "Focus", icon: task.focus ? "star-filled" : "star") }.buttonStyle(.quiet)
                    Menu {
                        TaskMenu(task: task)
                    } label: { Label("More", icon: "ellipsis") }
                    .menuStyle(.button).buttonStyle(.quiet).fixedSize()
                }

                Button { Task { await session.launch(task: task) } } label: { Label("Start Agent", icon: "sparkles") }
                    .buttonStyle(.prominent)
                    .disabled(task.projectRepoPath == nil)
                    .help(task.projectRepoPath == nil ? "Set a repository folder on the project first (on the web: project settings)." : "Starts an agent for this task in the app chosen in Settings or for the project, or opens the T3 Code thread already working on it")

                if let pr = task.prStatus {
                    Divider().overlay(Theme.divider)
                    Text("Pull request").font(Theme.heading)
                    HStack(spacing: 6) {
                        Button("Re-run failed checks") { Task { await session.rerunChecks(task) } }.buttonStyle(.quiet).disabled(!pr.checksFailing)
                        Menu {
                            PullRequestMenuItems(task: task, status: pr)
                        } label: { Label("Follow up", icon: "redo-2") }
                        .menuStyle(.button).buttonStyle(.quiet).fixedSize()
                    }
                    if let branch = pr.headRef { Text(branch).font(Theme.mono).foregroundStyle(Theme.secondary).textSelection(.enabled) }
                }

                if let body = task.body, !body.isEmpty {
                    Divider().overlay(Theme.divider)
                    MarkdownView(source: body)
                }

                if !detail.subtasks.isEmpty {
                    Divider().overlay(Theme.divider)
                    Text("Subtasks").font(Theme.heading)
                    VStack(spacing: 0) {
                        ForEach(detail.subtasks) { subtask in
                            TaskRow(task: subtask, showClient: false, showProject: false).onTapGesture { router.select(subtask) }
                        }
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 6))
                    .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.divider))
                }

                Divider().overlay(Theme.divider)
                NotesSection(taskId: task.id)
                    .clipShape(RoundedRectangle(cornerRadius: 6))
                    .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.divider))

                if let branch = detail.branch {
                    Divider().overlay(Theme.divider)
                    Text("Branch").font(Theme.heading)
                    Text(branch).font(Theme.mono).foregroundStyle(Theme.secondary).textSelection(.enabled)
                }
            }
            .padding(18)
            .frame(maxWidth: asPage ? 760 : .infinity, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
    }
}

/// The task's properties as chips: client and project, dates, source, assignee.
private struct FlowChips: View {
    var task: PMTask

    var body: some View {
        FlowLayout {
            if let name = task.clientName { ClientChip(name: name, color: task.clientColorValue) }
            if let project = task.projectName { ProjectChip(name: project) }
            if let due = task.dueText { Chip(due, icon: "flag", tint: task.isOverdue ? Theme.danger : Theme.secondary) }
            if let plan = task.plannedFor { Chip("Planned \(Day.relative(plan))", icon: "calendar") }
            Chip(task.sourceName, icon: task.sourceIcon)
            if task.recurring == true { Chip("Recurring", icon: "repeat") }
            if let minutes = task.estimateMinutes { Chip(Clock.duration(minutes), icon: "clock") }
            if let pr = task.prStatus {
                if let text = pr.checksText { Chip(text, icon: pr.checksFailing ? "circle-x" : pr.checks == "passing" ? "circle-check" : "circle-dashed", tint: pr.checksFailing ? Theme.danger : pr.checks == "passing" ? Theme.success : Theme.secondary) }
                if let text = pr.reviewText { Chip(text, icon: pr.changesRequested ? "message-square-warning" : pr.review == "approved" ? "badge-check" : "eye", tint: pr.changesRequested ? Theme.danger : pr.review == "approved" ? Theme.success : Theme.secondary) }
                if let text = pr.threadsText { Chip(text, icon: "message-square", tint: Theme.danger) }
                if let text = pr.conflictText { Chip(text, icon: "git-merge", tint: Theme.danger) }
            }
        }
    }
}
