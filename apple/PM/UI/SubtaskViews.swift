import SwiftUI
import SeferUI

/// Chooses the task to make `task` a subtask of: the open tasks of its own source and project (the source keeps subtasks with
/// their parent). The change is made at the source, and the task is listed under its new parent.
struct ParentPickerView: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    @State private var candidates: [PMTask]?
    @State private var search = ""
    @State private var error: String?

    private func close() { session.parentChoiceTask = nil }

    private var shown: [PMTask] {
        let words = search.lowercased().split(separator: " ")
        return (candidates ?? []).filter { item in
            let text = "\(item.title) \(item.externalId ?? "")".lowercased()
            return words.allSatisfy { text.contains($0) }
        }
    }

    private func choose(_ parent: PMTask) {
        close()
        Task { await session.update(task, parent: parent.id) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Make a subtask of…").font(Theme.heading)
            Text(task.title).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(2)
            SearchField("Search \(task.projectName ?? "the project")", text: $search)
            Group {
                if let error {
                    Text(error).font(Theme.small).foregroundStyle(Theme.danger)
                } else if candidates == nil {
                    ProgressView().frame(maxWidth: .infinity)
                } else if shown.isEmpty {
                    Text(search.isEmpty ? "No other open \(task.sourceName) task in this project." : "Nothing matches.").font(Theme.small).foregroundStyle(Theme.secondary)
                } else {
                    List(shown) { item in
                        Button { choose(item) } label: {
                            HStack(spacing: 8) {
                                Text(item.title).lineLimit(2)
                                Spacer(minLength: 8)
                                if let id = item.externalId { Text(id).font(Theme.small).foregroundStyle(Theme.secondary) }
                            }
                        }
                        .buttonStyle(.plain)
                    }
                    .listStyle(.plain)
                }
            }
            .frame(minHeight: 220)
            HStack {
                Spacer()
                Button("Cancel") { close() }.keyboardShortcut(.cancelAction)
            }
        }
        .padding(18)
        .frame(minWidth: 340, idealWidth: 420)
        .presentationDetents([.medium, .large])
        .task { await load() }
    }

    private func load() async {
        guard let project = task.projectId else { return }
        do {
            let found: [PMTask] = try await session.get("/tasks", query: ["project": String(project), "source": task.source, "limit": "500"])
            // Not itself, and not a pull request. (The server also refuses a task's own subtasks, which are not told apart here.)
            candidates = found.filter { $0.id != task.id && $0.kind != "pr" }
        } catch {
            self.error = error.localizedDescription
        }
    }
}

extension View {
    /// Shows the sheets that a task's menu asks for: a subtask's title (the New task form, under a parent), the parent to make a task a subtask of, and a note's title.
    func subtaskChoosers() -> some View { modifier(SubtaskChoosersModifier()) }
}

private struct SubtaskChoosersModifier: ViewModifier {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    func body(content: Content) -> some View {
        content
            .sheet(item: Binding(get: { session.subtaskParent }, set: { session.subtaskParent = $0 })) { parent in
                NewTaskView(parent: parent).environment(session)
            }
            .sheet(item: Binding(get: { session.parentChoiceTask }, set: { session.parentChoiceTask = $0 })) { task in
                ParentPickerView(task: task).environment(session)
            }
            .sheet(item: Binding(get: { session.titleTask }, set: { session.titleTask = $0 })) { task in
                EditTitleView(task: task).environment(session)
            }
            .sheet(item: Binding(get: { session.detailsTask }, set: { session.detailsTask = $0 })) { task in
                TaskDetailsView(task: task).environment(session)
            }
            // A note about a task: from its menu, since the task's page has no button for it until it has one (it is rare).
            .sheet(item: Binding(get: { session.noteTask }, set: { session.noteTask = $0 })) { task in
                NewNoteView(projectId: nil, clientSlug: nil, taskId: task.id) { note in
                    router.selectedTaskID = nil
                    router.open(.note(note.id))
                }
                .environment(session)
            }
    }
}
