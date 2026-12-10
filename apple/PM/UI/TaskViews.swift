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
        Divider()
        Button("Start a T3 thread") { Task { await session.launch(task: task) } }
        Button("Start a new T3 thread") { Task { await session.launch(task: task, newThread: true) } }
        Button("Open in Rex") { Task { await session.launch(task: task, action: "rex") } }
        Button("Open in editor") { Task { await session.launch(task: task, action: "editor") } }
        Button("Copy as prompt") { Task { await session.copyPrompt(task) } }
        if let url = task.url.flatMap(URL.init(string:)) {
            Divider()
            Link("Open in \(task.sourceName)", destination: url)
        }
    }
}

/// Groups of tasks under headers, each row opening the task beside the list.
struct TaskSection: Identifiable {
    var title: String
    var tasks: [PMTask]
    var tint: Color = Theme.secondary
    var systemImage: String?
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
                        GroupHeader(title: section.title, count: section.tasks.count, tint: section.tint, systemImage: section.systemImage)
                    }
                }
            }
        }
    }
}

/// One task, opened beside the list: its details, what to do with it, and the prompt an agent would get.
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

    var body: some View {
        VStack(spacing: 0) {
            if beside { closeBar }
            Loaded(load: { [id] session in try await session.get("/tasks/\(id)") as TaskDetail }) { detail, _ in
                TaskDetailBody(detail: detail)
            }
            .id(id)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.canvas)
    }
}

extension TaskDetailView {
    /// A close button at the top of the pane, where it can be found; Escape does the same.
    private var closeBar: some View {
        HStack {
            Text("Task").font(Theme.small.weight(.medium)).foregroundStyle(Theme.secondary)
            Spacer()
            Button { router.selectedTaskID = nil } label: {
                Label("Close", systemImage: "xmark").labelStyle(.titleAndIcon)
            }
            .buttonStyle(.quiet)
            .keyboardShortcut(.cancelAction)
            .help("Close the task (Esc)")
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
        .overlay(alignment: .bottom) { Divider().overlay(Theme.divider) }
    }
}

private struct TaskDetailBody: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var detail: TaskDetail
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
                    Button { Task { await session.update(task, focus: !task.focus) } } label: { Label(task.focus ? "Focused" : "Focus", systemImage: task.focus ? "star.fill" : "star") }.buttonStyle(.quiet)
                    Menu {
                        TaskMenu(task: task)
                    } label: { Label("More", systemImage: "ellipsis") }
                    .menuStyle(.button).buttonStyle(.quiet).fixedSize()
                }

                Button { Task { await session.launch(task: task) } } label: { Label("Start a T3 thread", systemImage: "sparkles") }
                    .buttonStyle(.prominent)
                    .disabled(task.projectRepoPath == nil)
                    .help(task.projectRepoPath == nil ? "Set a repository folder on the project first (on the web: project settings)." : "Opens or starts a T3 thread for this task")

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

                if let branch = detail.branch {
                    Divider().overlay(Theme.divider)
                    Text("Branch").font(Theme.heading)
                    Text(branch).font(Theme.mono).foregroundStyle(Theme.secondary).textSelection(.enabled)
                }
            }
            .padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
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
            if let due = task.dueText { Chip(due, systemImage: "flag", tint: task.isOverdue ? Theme.danger : Theme.secondary) }
            if let plan = task.plannedFor { Chip("Planned \(Day.relative(plan))", systemImage: "calendar") }
            Chip(task.sourceName, systemImage: task.sourceIcon)
            if task.recurring == true { Chip("Recurring", systemImage: "repeat") }
            if let minutes = task.estimateMinutes { Chip(Clock.duration(minutes), systemImage: "clock") }
        }
    }
}
