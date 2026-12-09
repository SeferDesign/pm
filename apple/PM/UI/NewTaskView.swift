import SwiftUI

/// Making a task at GitHub, ClickUp or Linear, from a client and project: the same form as the web app's. From a client or
/// project page those are chosen for you; from anywhere else it starts from the last pair you used. It is assigned to you
/// unless you say otherwise, and goes where the project follows its tasks, or where you pick if that is several places.
struct NewTaskView: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    var clientSlug: String?
    var projectId: Int?
    /// A project page knows its project by address (client/project), not id.
    var projectRef: String?

    @AppStorage("newTask.client") private var lastClient = ""
    @AppStorage("newTask.project") private var lastProject = 0
    @State private var projects: [Project] = []
    @State private var client = ""
    @State private var project = 0
    @State private var destinations: [TaskDestination]?
    @State private var destination = ""
    @State private var assignees: [String: String] = [:]
    @State private var title = ""
    @State private var details = ""
    @State private var assignToMe = true
    @State private var hasDue = false
    @State private var due = Date()
    @State private var saving = false
    @State private var error: String?

    private var usable: [Project] { projects.filter(\.canCreateTasks) }
    private var clients: [(slug: String, name: String)] {
        var seen = Set<String>()
        return usable.compactMap { item in
            guard let slug = item.clientSlug, seen.insert(slug).inserted else { return nil }
            return (slug, item.clientName ?? slug)
        }.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }
    private var options: [Project] { usable.filter { $0.clientSlug == client } }
    private var chosen: TaskDestination? { destinations?.first { $0.key == destination } }
    /// "Me (rob)": the account that makes the task at the chosen place.
    private var meLabel: String { chosen.flatMap { assignees[$0.source] }.map { "Me (\($0))" } ?? "Me" }
    private var dueDateAllowed: Bool { chosen?.supportsDueDate ?? true }
    private var canCreate: Bool { !saving && project != 0 && !title.trimmingCharacters(in: .whitespaces).isEmpty && (destinations == nil || !destination.isEmpty) }

    var body: some View {
        #if os(macOS)
        VStack(spacing: 0) {
            form
            Divider().overlay(Theme.divider)
            HStack {
                if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).lineLimit(2) }
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.quiet)
                Button(saving ? "Creating…" : "Create task") { Task { await create() } }
                    .keyboardShortcut(.defaultAction).buttonStyle(.prominent).disabled(!canCreate)
            }
            .padding(12)
        }
        .frame(width: 480, height: 560)
        #else
        NavigationStack {
            form
                .navigationTitle("New task").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) { Button(saving ? "Creating…" : "Create") { Task { await create() } }.disabled(!canCreate) }
                }
        }
        #endif
    }

    private func destinationRow(_ item: TaskDestination) -> some View {
        HStack(spacing: 6) {
            SourceLogo(source: item.source)
            Text(item.place).lineLimit(1)
            Text(item.kindLabel).font(Theme.small).foregroundStyle(Theme.secondary)
        }
    }

    private var form: some View {
        Form {
            Section {
                Picker("Client", selection: $client) {
                    Text("Choose…").tag("")
                    ForEach(clients, id: \.slug) { Text($0.name).tag($0.slug) }
                }
                Picker("Project", selection: $project) {
                    Text("Choose…").tag(0)
                    ForEach(options) { Text($0.name).tag($0.id) }
                }
                .disabled(client.isEmpty)
                if let destinations, destinations.count > 1 {
                    LabeledContent("Create in") {
                        Menu {
                            ForEach(destinations) { item in
                                Button { destination = item.key } label: { Label { Text("\(item.place) · \(item.kindLabel)") } icon: { SourceLogo(source: item.source) } }
                            }
                        } label: { if let chosen { destinationRow(chosen) } else { Text("Choose…") } }
                    }
                } else if let only = destinations?.first {
                    LabeledContent("Create in") { destinationRow(only) }
                }
            }
            Section {
                TextField("Title", text: $title)
                TextField("Description (Markdown, optional)", text: $details, axis: .vertical).lineLimit(3...8)
                Picker("Assign to", selection: $assignToMe) { Text(meLabel).tag(true); Text("Nobody").tag(false) }
                Toggle("Due date", isOn: $hasDue).disabled(!dueDateAllowed)
                if hasDue && dueDateAllowed { DatePicker("Due", selection: $due, displayedComponents: .date) }
                if !dueDateAllowed { Text("GitHub issues have no due date.").font(Theme.small).foregroundStyle(Theme.secondary) }
            }
            if clients.isEmpty && error == nil && !projects.isEmpty {
                Section { Text("Connect a project to GitHub, ClickUp or Linear first, and it will be listed here.").font(Theme.small).foregroundStyle(Theme.secondary) }
            }
            #if !os(macOS)
            if let error { Section { Text(error).font(Theme.small).foregroundStyle(Theme.danger) } }
            #endif
        }
        .formStyle(.grouped)
        .task { await load() }
        .onChange(of: client) {
            if !options.contains(where: { $0.id == project }) { project = options.count == 1 ? options[0].id : 0 }
        }
        .task(id: project) { await loadDestinations() }
    }

    private func load() async {
        do {
            projects = try await session.get("/projects") as [Project]
        } catch {
            self.error = error.localizedDescription
            return
        }
        let own = projectId.flatMap { id in usable.first { $0.id == id } }
            ?? projectRef.flatMap { ref in usable.first { "\($0.clientSlug ?? "")/\($0.slug)" == ref } }
        let wanted = own?.clientSlug ?? clientSlug ?? lastClient
        client = clients.contains { $0.slug == wanted } ? wanted : ""
        let pool = options
        let remembered = (own?.id ?? (clientSlug == nil ? lastProject : 0))
        project = pool.first { $0.id == remembered }?.id ?? (pool.count == 1 ? pool[0].id : 0)
    }

    private func loadDestinations() async {
        destinations = nil
        destination = ""
        assignees = [:]
        guard project != 0 else { return }
        do {
            let found: TaskDestinations = try await session.get("/projects/\(project)/destinations")
            destinations = found.destinations
            assignees = found.assignees ?? [:]
            destination = found.destinations.first?.key ?? ""
            if found.destinations.isEmpty, let problem = found.problems?.first { error = problem }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func create() async {
        saving = true
        error = nil
        defer { saving = false }
        let text = details.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            let made: CreatedTask = try await session.client().send("POST", "/tasks", body: NewTaskBody(
                project: project, title: title.trimmingCharacters(in: .whitespaces), body: text.isEmpty ? nil : text,
                dueDate: hasDue && dueDateAllowed ? Day.string(due) : nil,
                destination: chosen.map { .init(source: $0.source, kind: $0.kind, id: $0.id) }, assignToMe: assignToMe))
            lastClient = client
            lastProject = project
            session.didChangeData()
            session.show(.success, made.message ?? "Task created")
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
