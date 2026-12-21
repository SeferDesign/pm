import SwiftUI
import SeferUI
import SeferBrand

extension PMTask {
    /// Labels, who has it and what blocks it are pm's own for a task made in pm (the other sources keep theirs).
    var canEditDetails: Bool { source == "pm" && kind != "pr" }
}

/// One of the people pm knows (GET /people), for the assignee choices.
nonisolated struct Person: Decodable, Hashable, Sendable {
    var name: String
    var me: Bool?
}

/// The body of PATCH /tasks/:id for a task's labels, assignees and blockers (the blockers are pm's ids for the tasks).
nonisolated struct TaskDetailsChange: Encodable, Sendable {
    var labels: [String]
    var assignees: [String]
    var blockedBy: [Int]

    enum CodingKeys: String, CodingKey { case labels, assignees, blockedBy = "blocked_by" }
}

/// "a, b, a" as a list: trimmed, without blanks or repeats (case aside), as the web app reads the same box.
func labelsFrom(_ text: String) -> [String] {
    var seen = Set<String>()
    return text.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty && seen.insert($0.lowercased()).inserted }
}

extension AppSession {
    /// Changes a task's labels, assignees and blockers in pm; true when it was kept.
    func setDetails(_ task: PMTask, labels: [String], assignees: [String], blockedBy: [Int]) async -> Bool {
        do {
            let _: PMTask = try await client().send("PATCH", "/tasks/\(task.id)", body: TaskDetailsChange(labels: labels, assignees: assignees, blockedBy: blockedBy))
            didChangeData()
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }
}

/// Labels, assignees and blockers…, from the More menu of a task made in pm: labels in a field, and the people and the project's other
/// pm tasks as checkboxes. Save changes them in pm, and the sheet closes when it was kept.
struct TaskDetailsView: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    @State private var labels = ""
    @State private var assignees: [String] = []
    @State private var people: [Person]?
    @State private var candidates: [PMTask]?
    @State private var blockers: Set<Int> = []
    @State private var saving = false

    private func close() { session.detailsTask = nil }

    /// Everyone pm knows, and anyone already on the task who is not one of them.
    private var names: [Person] {
        let known = people ?? []
        return known + assignees.filter { name in !known.contains { $0.name == name } }.map { Person(name: $0, me: false) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Labels, assignees and blockers").font(Theme.heading)
            Text("\(task.externalId ?? "This task") lives in pm, so pm keeps these. A blocker leaves the list when it is finished.").font(Theme.small).foregroundStyle(Theme.secondary)
            VStack(alignment: .leading, spacing: 4) {
                Text("Labels").font(Theme.small.weight(.medium))
                TextField("design, urgent", text: $labels).textFieldStyle(.roundedBorder).disabled(saving)
            }
            choices("Assigned to", empty: people == nil ? "Loading…" : "Nobody else is signed up in pm.") {
                ForEach(names, id: \.name) { person in
                    Toggle(isOn: Binding(get: { assignees.contains(person.name) }, set: { on in
                        assignees.removeAll { $0 == person.name }
                        if on { assignees.append(person.name) }
                    })) {
                        HStack(spacing: 6) { Text(person.name); if person.me == true { Text("you").font(Theme.small).foregroundStyle(Theme.tertiary) } }
                    }
                }
            }
            choices("Blocked by", empty: candidates == nil ? "Loading…" : "No other task in this project.") {
                ForEach(candidates ?? []) { other in
                    Toggle(isOn: Binding(get: { blockers.contains(other.id) }, set: { on in if on { blockers.insert(other.id) } else { blockers.remove(other.id) } })) {
                        HStack(spacing: 6) { Text(other.title).lineLimit(1); Text(other.externalId ?? "").font(Theme.small).foregroundStyle(Theme.tertiary) }
                    }
                }
            }
            HStack {
                Spacer()
                Button("Cancel") { close() }.keyboardShortcut(.cancelAction).buttonStyle(.cancel).disabled(saving)
                Button { save() } label: { Label("Save", icon: "check") }.buttonStyle(.prominent).disabled(saving)
            }
        }
        .padding(18)
        .frame(minWidth: 340, idealWidth: 460)
        .presentationDetents([.large])
        .task { await load() }
    }

    @ViewBuilder private func choices<Content: View>(_ title: String, empty: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(Theme.small.weight(.medium))
            ScrollView {
                VStack(alignment: .leading, spacing: 6) { content() }.frame(maxWidth: .infinity, alignment: .leading).padding(8)
            }
            .frame(maxHeight: 140)
            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.divider))
            .disabled(saving)
        }
    }

    private func load() async {
        labels = (task.labels ?? []).joined(separator: ", ")
        assignees = task.assignees ?? []
        people = (try? await session.get("/people") as [Person]) ?? []
        if let projectId = task.projectId, let list: [PMTask] = try? await session.get("/tasks", query: ["project": String(projectId), "source": "pm", "limit": "300"]) {
            candidates = list.filter { $0.id != task.id && $0.kind != "pr" }
            let held = Set((task.blockedBy ?? []).map(\.id))
            blockers = Set(list.filter { held.contains($0.externalId ?? "") }.map(\.id))
        } else {
            candidates = []
        }
    }

    private func save() {
        guard !saving else { return }
        saving = true
        Task {
            let kept = await session.setDetails(task, labels: labelsFrom(labels), assignees: assignees, blockedBy: blockers.sorted())
            saving = false
            if kept { close() }
        }
    }
}
