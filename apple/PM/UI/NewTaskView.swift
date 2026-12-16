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
    /// Text to start the description with: what was selected or shared into pm.
    var prefill = ""
    /// Text to start the title with (a short selection), and whether to write one from `prefill` (a longer selection).
    var prefillTitle = ""
    var writeTitle = false
    /// The text this form was started from (selected in another app, or shared into pm), when it should be offered as several tasks: "Make tasks from text".
    var sourceText = ""
    /// Set when the form is not a sheet (the Mac's floating window): what closes it.
    var onClose: (() -> Void)?
    /// Makes a subtask of this task instead: it goes where the task is (its project, and its repository, list or team), so there is no client, project or place to choose.
    var parent: PMTask?

    @AppStorage("newTask.client") private var lastClient = ""
    @AppStorage("newTask.project") private var lastProject = 0
    /// Where tasks were last made for each project ("Create in"), as JSON: project id to destination key.
    @AppStorage("newTask.destinations") private var lastDestinations = ""
    @State private var projects: [Project] = []
    @State private var client = ""
    @State private var project = 0
    @State private var destinations: [TaskDestination]?
    @State private var destination = ""
    @State private var assignees: [String: String] = [:]
    @State private var title = ""
    @State private var details = ""
    @State private var detailsSelection = ""
    @State private var previewDetails = false
    @State private var assignToMe = true
    /// What an agent does when it finishes: they start as the project's settings and can be changed for this task.
    @State private var openPr = false
    @State private var autoMerge = false
    @State private var hasDue = false
    @State private var due = Date()
    @State private var saving = false
    @State private var writingTitle = false
    @State private var error: String?
    /// "Make tasks from text": asking AI, and what it proposed (shown in a sheet over the form).
    @State private var splitting = false
    @State private var proposed: Proposal?
    @State private var splitProblem: String?
    @FocusState private var titleFocused: Bool

    struct Proposal: Identifiable {
        let id = UUID()
        var tasks: [NoteSuggestion.Suggested]
    }

    private var usable: [Project] { projects.filter(\.canCreateTasks) }
    private var clients: [(slug: String, name: String, color: String?)] {
        var seen = Set<String>()
        return usable.compactMap { item in
            guard let slug = item.clientSlug, seen.insert(slug).inserted else { return nil }
            return (slug, item.clientName ?? slug, item.clientColor)
        }.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }
    private var options: [Project] { usable.filter { $0.clientSlug == client } }
    private var chosen: TaskDestination? { destinations?.first { $0.key == destination } }
    /// "Me (rob)": the account that makes the task at the chosen place.
    private var meLabel: String { (parent.map { Optional($0.source) } ?? chosen?.source).flatMap { assignees[$0] }.map { "Me (\($0))" } ?? "Me" }
    private var dueDateAllowed: Bool { parent.map { $0.source != "github" } ?? chosen?.supportsDueDate ?? true }
    /// "Create task & start agent" needs a folder to work in: the chosen project's repository on this Mac.
    private var chosenProject: Project? { projects.first { $0.id == project } }
    private var canStartAgent: Bool { parent == nil && !(chosenProject?.repos ?? []).isEmpty }
    private var canCreate: Bool {
        guard !saving, !title.trimmingCharacters(in: .whitespaces).isEmpty else { return false }
        return parent != nil || (project != 0 && (destinations == nil || !destination.isEmpty))
    }

    var body: some View {
        #if os(macOS)
        VStack(spacing: 0) {
            form
            Divider().overlay(Theme.divider)
            HStack {
                if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).lineLimit(2) }
                Spacer()
                Button { close() } label: { Label("Cancel", icon: "x") }.keyboardShortcut(.cancelAction).buttonStyle(.quiet)
                if parent == nil {
                    Button { Task { await create(startAgent: true) } } label: { Label("Create task & start agent", icon: "rocket") }
                        .buttonStyle(.quiet).disabled(!canCreate || !canStartAgent)
                        .help(canStartAgent ? "Make the task and start an agent on it" : "Set the project's repository folder first, so an agent has somewhere to work")
                }
                Button { Task { await create() } } label: { Label(saving ? "Creating…" : "Create task", icon: "plus") }
                    .keyboardShortcut(.defaultAction).buttonStyle(.prominent).disabled(!canCreate)
            }
            .padding(12)
        }
        .frame(width: 640, height: 700)
        #else
        NavigationStack {
            form
                .navigationTitle("New task").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button { close() } label: { Label("Cancel", icon: "x") } }
                    ToolbarItem(placement: .confirmationAction) { Button { Task { await create() } } label: { Label(saving ? "Creating…" : "Create", icon: "plus") }.disabled(!canCreate) }
                }
        }
        #endif
    }

    private var form: some View {
        Form {
            if let parent {
                Section {
                    LabeledContent("Subtask of") {
                        HStack(spacing: 6) {
                            SourceLogo(source: parent.source).frame(width: 14, height: 14)
                            Text(parent.title).lineLimit(1)
                        }
                    }
                }
            } else {
            Section {
                LabeledContent("Client") {
                    RichMenuPicker(selection: $client, options: clients.map { .init($0.slug, $0.name, mark: .color(Color(hex: $0.color))) })
                }
                LabeledContent("Project") {
                    RichMenuPicker(selection: $project, options: options.map { .init($0.id, $0.name, mark: .color(Color(hex: $0.clientColor))) })
                        .disabled(client.isEmpty)
                }
                if let destinations, destinations.count > 1 {
                    LabeledContent("Create in") {
                        RichMenuPicker(selection: $destination, options: destinations.map { .init($0.key, $0.place, detail: $0.kindLabel, mark: .source($0.source)) })
                    }
                } else if let only = destinations?.first {
                    LabeledContent("Create in") { RichMenuPicker(selection: $destination, options: [.init(only.key, only.place, detail: only.kindLabel, mark: .source(only.source))]) }
                }
            }
            }
            if parent == nil && !sourceText.isBlank {
                Section {
                    Button { Task { await makeTasks() } } label: {
                        if splitting { Label("Asking AI…", icon: "hourglass") } else { Label("Make tasks from text", icon: "sparkles") }
                    }
                    .disabled(splitting || saving)
                    .help("Ask AI to split the text you selected into several tasks, instead of making this one")
                } footer: {
                    // A problem with asking AI is said here, beside the button, not only in the bar at the bottom.
                    if let splitProblem {
                        Label(splitProblem, icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.danger)
                    } else {
                        Text("Selected a list or several paragraphs? AI can split it into separate tasks to review.").font(Theme.small).foregroundStyle(Theme.secondary)
                    }
                }
            }
            Section {
                TextField(writingTitle ? "Writing a title…" : "Title", text: $title).focused($titleFocused)
            }
            Section {
                Group {
                    if previewDetails {
                        ScrollView {
                            if details.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                                Text("Nothing written yet.").font(Theme.small).foregroundStyle(Theme.secondary).frame(maxWidth: .infinity, alignment: .leading)
                            } else {
                                MarkdownView(source: details)
                            }
                        }
                    } else {
                        MarkdownTextEditor(text: $details, selection: $detailsSelection, selectionAction: nil)
                    }
                }
                .frame(minHeight: 200)
            } header: {
                HStack {
                    Text("Description")
                    Spacer()
                    Picker("Mode", selection: $previewDetails) {
                        Text("Write").tag(false)
                        Text("Preview").tag(true)
                    }
                    .pickerStyle(.segmented).labelsHidden().fixedSize()
                }
            }
            Section {
                LabeledContent("Assign to") {
                    RichMenuPicker(selection: $assignToMe, options: [.init(true, meLabel, mark: .symbol("user-round")), .init(false, "Nobody", mark: .symbol("user-round-x"))])
                }
                HStack(spacing: 10) {
                    Toggle("Due date", isOn: $hasDue)
                    Button("Today") { hasDue = true; due = Day.date(Day.today()) ?? Date() }
                        .buttonStyle(.quiet)
                        .help("Make it due today")
                }
                .disabled(!dueDateAllowed)
                if hasDue && dueDateAllowed { DatePicker("Due", selection: $due, displayedComponents: .date) }
                if !dueDateAllowed { Text("GitHub issues have no due date.").font(Theme.small).foregroundStyle(Theme.secondary) }
            }
            // A subtask belongs to its parent's project, so it follows that project's settings.
            if parent == nil {
                Section {
                    Toggle("Open a pull request when done", isOn: $openPr)
                    Toggle("Merge when done", isOn: $autoMerge)
                } footer: {
                    Text("What an agent does when it finishes this task. They start as the project's settings.")
                }
            }
            if parent == nil && clients.isEmpty && error == nil && !projects.isEmpty {
                Section { Text("Connect a project to GitHub, ClickUp or Linear first, and it will be listed here.").font(Theme.small).foregroundStyle(Theme.secondary) }
            }
            #if !os(macOS)
            if let error { Section { Text(error).font(Theme.small).foregroundStyle(Theme.danger) } }
            if parent == nil {
                Section {
                    Button { Task { await create(startAgent: true) } } label: { Label("Create task & start agent", icon: "rocket") }
                        .disabled(!canCreate || !canStartAgent)
                } footer: {
                    if !canStartAgent { Text("Set the project's repository folder first, so an agent has somewhere to work.") }
                }
            }
            #endif
        }
        .formStyle(.grouped)
        .sheet(item: $proposed) { found in
            NoteTasksView(tasks: found.tasks, projectId: project == 0 ? nil : project, onCreated: tasksMade).environment(session)
        }
        .task {
            if details.isEmpty { details = prefill }
            if title.isEmpty { title = prefillTitle }
            if parent == nil { await load() }
        }
        .task { await suggestTitle() }
        #if os(macOS)
        .onAppear { titleFocused = true }
        #endif
        .onChange(of: client) {
            if !options.contains(where: { $0.id == project }) { project = options.count == 1 ? options[0].id : 0 }
        }
        .task(id: project) { await loadDestinations() }
        .onChange(of: project) { useProjectDefaults() }
    }

    private var rememberedDestinations: [String: String] {
        (try? JSONDecoder().decode([String: String].self, from: Data(lastDestinations.utf8))) ?? [:]
    }

    /// A longer selection arrives as the description: its title is written while the form is already open, and left alone if you started one.
    private func suggestTitle() async {
        guard writeTitle, title.isEmpty, !prefill.isEmpty else { return }
        writingTitle = true
        let written = await TaskTitleWriter.title(for: prefill)
        writingTitle = false
        if title.isEmpty { title = written }
    }

    /// Hands the selected text to AI (through pm agent), waits for its answer (up to four minutes), then shows the tasks it found to review.
    private func makeTasks() async {
        guard !splitting else { return }
        splitting = true
        splitProblem = nil
        defer { splitting = false }
        do {
            let question: NoteQuestion = try await session.client().send("POST", "/tasks/from-text", body: TextTasksBody(text: sourceText.trimmingCharacters(in: .whitespacesAndNewlines), project: project == 0 ? nil : project))
            for _ in 0..<120 {
                try await Task.sleep(for: .seconds(2))
                let answer: NoteSuggestion = try await session.get("/notes/pm/suggestions/\(question.id)")
                guard answer.isFinished else { continue }
                if answer.status != "done" {
                    splitProblem = answer.message ?? "AI could not answer."
                } else if answer.tasks.isEmpty {
                    splitProblem = "AI found no tasks in that text."
                } else {
                    proposed = Proposal(tasks: answer.tasks)
                }
                return
            }
            splitProblem = "AI did not answer within four minutes. Is pm agent running?"
        } catch is CancellationError {
        } catch {
            splitProblem = error.localizedDescription
        }
    }

    /// The tasks proposed from the text were made: confirm them as a single task is, and close the form.
    private func tasksMade(_ said: String) {
        if parent == nil {
            lastClient = client
            lastProject = project
        }
        #if os(macOS)
        ToastPanel.confirm(said, action: BannerAction(label: "Open") { MainWindow.show() }, session: session, inSheet: onClose == nil)
        #else
        session.show(.success, said)
        #endif
        close()
    }

    private func close() {
        if let onClose { onClose() } else { dismiss() }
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
        let remembered = (own?.id ?? (clientSlug == nil || clientSlug == lastClient ? lastProject : 0))
        project = pool.first { $0.id == remembered }?.id ?? (pool.count == 1 ? pool[0].id : 0)
    }

    /// The boxes start as the chosen project's settings.
    private func useProjectDefaults() {
        let chosen = projects.first { $0.id == project }
        openPr = chosen?.opensPullRequests ?? false
        autoMerge = chosen?.autoMerge ?? false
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
            let remembered = rememberedDestinations[String(project)]
            destination = found.destinations.first { $0.key == remembered }?.key ?? found.destinations.first?.key ?? ""
            if found.destinations.isEmpty, let problem = found.problems?.first { error = problem }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func create(startAgent: Bool = false) async {
        saving = true
        error = nil
        defer { saving = false }
        let text = details.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            let made: CreatedTask = try await session.client().send("POST", "/tasks", body: NewTaskBody(
                project: parent == nil ? project : nil, title: title.trimmingCharacters(in: .whitespaces), body: text.isEmpty ? nil : text,
                dueDate: hasDue && dueDateAllowed ? Day.string(due) : nil,
                destination: parent == nil ? chosen.map { .init(source: $0.source, kind: $0.kind, id: $0.id) } : nil, assignToMe: assignToMe, openPr: parent == nil ? openPr : nil, autoMerge: parent == nil ? autoMerge : nil, parentId: parent?.id))
            if parent == nil {
                lastClient = client
                lastProject = project
            }
            if parent == nil && !destination.isEmpty {
                var all = rememberedDestinations
                all[String(project)] = destination
                if let data = try? JSONEncoder().encode(all) { lastDestinations = String(decoding: data, as: UTF8.self) }
            }
            session.didChangeData()
            // The task is made either way: the launch reports its own result, and asks which folder if the project has several.
            if startAgent, parent == nil, let repos = chosenProject?.repos, !repos.isEmpty {
                Task { await session.launch(taskId: made.id, projectRepos: repos) }
            }
            // The new task is one tap away: the banner opens it (in the main window on the Mac).
            let open = BannerAction(label: "Open") {
                Shared.router.openTask(made.id)
                MainWindow.show()
            }
            let said = made.message ?? "Task created"
            #if os(macOS)
            // The window closes and hands the screen back, so with another app in front the answer is a toast over everything.
            ToastPanel.confirm(said, action: open, session: session, inSheet: onClose == nil)
            #else
            session.show(.success, said, action: open)
            #endif
            close()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
