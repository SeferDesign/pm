import SwiftUI
import SeferUI
import SeferBrand

/// Beside a note: its client's projects that are not finished, each with its open tasks (just the project's when the note is tied to
/// one). A task opens where Settings says. "New task" makes one for that client or project without leaving the note, and the list
/// reloads, so the new task shows up.
struct NoteOutlineView: View {
    var noteId: Int
    /// The note's tie, so the list follows a note that is tied to something else.
    var tie: String
    /// The task the note is about, highlighted in the list.
    var currentTask: Int?
    /// A narrow screen puts the list above the note, folded away until asked for.
    var compact = false
    /// Inside the Mac's right-hand sidebar, which draws its own background.
    var embedded = false

    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @State private var outline: NoteOutline?
    /// The same tasks in full (what a right-click acts on), by id.
    @State private var fullTasks: [Int: PMTask] = [:]
    @State private var open = false
    /// Why the tasks could not be loaded (shown with a Retry, rather than leaving the space empty), and a counter that retries.
    @State private var failure: String?
    @State private var attempt = 0
    @State private var loading = true

    var body: some View {
        // The loading `.task` hangs on a view that is always there: SwiftUI never runs modifiers on a `Group` that is empty
        // (nothing to show yet), so the list would never load. A failed load is tried twice more, a few seconds apart, before it is
        // reported, and it reloads when the note's tie changes or anything changed (a task made, finished, moved).
        VStack(spacing: 0) {
            Color.clear.frame(width: 0, height: 0)
                .task(id: "\(session.revision)-\(tie)-\(attempt)") { await load() }
            if let failure {
                problem("Could not load this client's tasks: \(failure)")
            } else if let outline, outline.client == nil {
                problem("No client on this note.", retry: false)
            } else if outline == nil, loading, !compact {
                VStack { ProgressView().controlSize(.small).padding(.top, 24); Spacer(minLength: 0) }
                    .frame(maxWidth: .infinity).background(embedded ? Color.clear : Theme.sidebar)
            } else if let outline, let client = outline.client {
                if compact {
                    VStack(spacing: 0) {
                        Button { open.toggle() } label: {
                            HStack(spacing: 6) {
                                Lucide(open ? "chevron-down" : "chevron-right", size: 11).foregroundStyle(Theme.tertiary)
                                Text(title(outline, client)).font(Theme.small.weight(.medium)).foregroundStyle(Theme.primary)
                                Text("\(count(outline)) open").font(Theme.small).foregroundStyle(Theme.secondary)
                                Spacer()
                            }
                            .padding(.horizontal, 20).padding(.vertical, 8).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        if open {
                            ScrollView { groups(outline, client).padding(.horizontal, 12).padding(.bottom, 8) }.frame(maxHeight: 260)
                        }
                    }
                    .background(Theme.raised)
                } else {
                    VStack(alignment: .leading, spacing: 0) {
                        if embedded {
                            // In line with the note's header beside it.
                            HStack(spacing: 8) {
                                Text(title(outline, client)).font(BrandFont.sized(12, weight: .semibold)).foregroundStyle(Theme.secondary).lineLimit(1)
                                Spacer(minLength: 0)
                                Button { router.startNewTask(client: client.slug, projectId: outline.project?.id) } label: { Lucide("plus", size: 16).foregroundStyle(Theme.secondary).frame(width: 26, height: 26).contentShape(Rectangle()) }
                                    .buttonStyle(.hoverIcon).help("New task").accessibilityLabel("New task")
                            }
                            .padding(.leading, 16).padding(.trailing, 12).frame(height: 52).padding(.bottom, BrandLayout.sheetInset)
                        } else {
                            HStack(spacing: 8) {
                                Text(title(outline, client)).font(Theme.heading).foregroundStyle(Theme.primary).lineLimit(1)
                                Spacer(minLength: 0)
                                newTask(outline, client)
                            }
                            .padding(.horizontal, 14).padding(.vertical, 10)
                            Hairline()
                        }
                        ScrollView { groups(outline, client).padding(.horizontal, 8).padding(.vertical, 8) }
                    }
                    .background(embedded ? Color.clear : Theme.sidebar)
                }
            }
        }
    }

    private func load() async {
        for tryNumber in 0..<3 {
            do {
                let fresh = try await session.get("/notes/pm/\(noteId)/outline") as NoteOutline
                outline = fresh
                failure = nil
                loading = false
                // The same tasks in full, for the right-click menu. Without them the menu just offers to open the task.
                if let slug = fresh.client?.slug {
                    var query = ["client": slug, "state": "open", "limit": "2000"]
                    if let project = fresh.project?.id { query["project"] = String(project) }
                    if let all = try? await session.get("/tasks", query: query) as [PMTask] {
                        fullTasks = Dictionary(all.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
                    }
                }
                return
            } catch {
                if Task.isCancelled || error is CancellationError { return }
                if tryNumber == 2 { failure = error.localizedDescription; loading = false; return }
                try? await Task.sleep(for: .seconds(3))
                if Task.isCancelled { return }
            }
        }
    }

    /// The tasks column when there is nothing to list: what went wrong, and a way to try again.
    private func problem(_ message: String, retry: Bool = true) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(message, icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
            if retry { Button("Retry") { failure = nil; loading = true; attempt += 1 }.buttonStyle(.quiet) }
            if !compact { Spacer(minLength: 0) }
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading).background(compact ? Theme.raised : embedded ? Color.clear : Theme.sidebar)
    }

    private func title(_ outline: NoteOutline, _ client: PMNote.Owner) -> String { outline.project?.name ?? client.name }
    private func count(_ outline: NoteOutline) -> Int { outline.projects.reduce(outline.tasks.count) { $0 + $1.tasks.count } }

    private func newTask(_ outline: NoteOutline, _ client: PMNote.Owner) -> some View {
        Button { router.startNewTask(client: client.slug, projectId: outline.project?.id) } label: { Label("New task", icon: "plus") }
            .buttonStyle(.quiet)
    }

    @ViewBuilder private func groups(_ outline: NoteOutline, _ client: PMNote.Owner) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if compact { newTask(outline, client).padding(.leading, 8) }
            if outline.project != nil {
                taskList(outline.projects.first?.tasks ?? [])
            } else {
                ForEach(outline.projects) { project in
                    group(project.name, tint: Color(hex: client.color) ?? Theme.tertiary, tasks: project.tasks, detail: project.status == "active" ? nil : project.status)
                }
                if !outline.tasks.isEmpty { group("No project", tint: Theme.tertiary, tasks: outline.tasks, detail: nil) }
                if outline.projects.isEmpty && outline.tasks.isEmpty { Text("No open projects or tasks.").font(Theme.small).foregroundStyle(Theme.secondary).padding(8) }
            }
        }
    }

    private func group(_ name: String, tint: Color, tasks: [NoteOutline.OutlineTask], detail: String?) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
                Circle().fill(tint).frame(width: 8, height: 8)
                Text(name).font(Theme.small.weight(.medium)).foregroundStyle(Theme.primary).lineLimit(1)
                if let detail { Text(detail).font(Theme.tiny).foregroundStyle(Theme.tertiary) }
                Spacer(minLength: 0)
                Text("\(tasks.count)").font(Theme.tiny).foregroundStyle(Theme.secondary)
            }
            .padding(.horizontal, 8).padding(.top, 4)
            taskList(tasks)
        }
    }

    @ViewBuilder private func taskList(_ tasks: [NoteOutline.OutlineTask]) -> some View {
        if tasks.isEmpty {
            Text("No open tasks").font(Theme.small).foregroundStyle(Theme.secondary).padding(.horizontal, 8).padding(.vertical, 2)
        } else {
            ForEach(tasks) { task in
                Button { router.openTask(task.id) } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        SourceLogo(source: task.source ?? "", size: 12)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(task.title).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(2).multilineTextAlignment(.leading)
                            if let due = task.dueDate {
                                Label(Day.short(due), icon: due < Day.lateBefore() ? "calendar-x" : "flag").font(Theme.tiny).foregroundStyle(due < Day.lateBefore() ? Theme.danger : Theme.secondary)
                                    .accessibilityLabel("\(due < Day.lateBefore() ? "Overdue" : "Due") \(Day.short(due))")
                            }
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 8).padding(.vertical, 4)
                    .background(task.id == currentTask || task.id == router.selectedTaskID ? Theme.hover : .clear, in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                // Right-click: the same actions as on any task row (start, done, focus, plan, due date, move, agent…).
                .contextMenu {
                    if let full = fullTasks[task.id] {
                        TaskMenu(task: full)
                    } else {
                        Button("Open", icon: "external-link") { router.openTask(task.id) }.menuIcons()
                    }
                }
            }
        }
    }
}

#if os(macOS)
/// A note's related tasks in a column at its right on the Mac: its client's, or its project's, open tasks, with New task and a
/// right-click menu on each. A task you open shows here too, with a Close that goes back to the list. The header's button shows
/// and hides it, and it remembers which.
private struct NoteTasksSidebar: ViewModifier {
    var noteId: Int
    var tie: String
    var currentTask: Int?
    var offered: Bool
    @Environment(AppRouter.self) private var router
    @AppStorage("noteTasksSidebar") private var shown = false

    func body(content: Content) -> some View {
        HStack(spacing: 0) {
            content
            if shown && offered {
                Theme.divider.frame(width: 1)
                VStack(spacing: 0) {
                    if !router.opensTasksAsPages, let task = router.selectedTaskID {
                        HStack {
                            Spacer()
                            Button { router.selectedTaskID = nil } label: { HeaderIcon("x") }
                                .buttonStyle(.hoverIcon).help("Close the task").accessibilityLabel("Close the task")
                        }
                        .padding(.horizontal, 12).frame(height: 52).padding(.bottom, BrandLayout.sheetInset)
                        TaskDetailView(id: task).id(task)
                    } else {
                        NoteOutlineView(noteId: noteId, tie: tie, currentTask: currentTask, embedded: true)
                    }
                }
                .frame(width: 300)
            }
        }
            // Opening a task shows it even when the column was hidden. (The button that toggles it is in the note's header.)
            .onChange(of: router.selectedTaskID) { if router.selectedTaskID != nil { shown = true } }
    }
}

extension View {
    func noteTasksSidebar(noteId: Int, tie: String, currentTask: Int?, offered: Bool) -> some View {
        modifier(NoteTasksSidebar(noteId: noteId, tie: tie, currentTask: currentTask, offered: offered))
    }
}
#endif

