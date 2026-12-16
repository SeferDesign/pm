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
    /// The text this form was started from (selected in another app, or shared into pm), when it should be offered as several tasks: "Detect Tasks".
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
    @State private var dueOpen = false
    @State private var createMenuOpen = false
    @State private var due = Date()
    @State private var saving = false
    @State private var writingTitle = false
    @State private var error: String?
    /// "Detect Tasks": asking AI, and what it proposed (shown in a sheet over the form).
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
        behaviors(compact)
        #else
        NavigationStack {
            behaviors(form)
                .navigationTitle("New task").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button { close() } label: { Label("Cancel", icon: "x") } }
                    ToolbarItem(placement: .primaryAction) {
                        Button { previewDetails.toggle() } label: { Label(previewDetails ? "Write" : "Preview", icon: previewDetails ? "pencil" : "eye") }
                            .accessibilityLabel(previewDetails ? "Back to writing the description" : "Preview the description")
                    }
                    ToolbarItem(placement: .confirmationAction) { Button { Task { await create() } } label: { Label(saving ? "Creating…" : "Create", icon: "plus") }.disabled(!canCreate) }
                }
        }
        #endif
    }

    /// What either layout does around its fields: loads the projects and where tasks can go, starts the title, follows the choices.
    private func behaviors<Content: View>(_ content: Content) -> some View {
        content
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

    #if !os(macOS)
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
                        if splitting { Label("Asking AI…", icon: "hourglass") } else { Label("Detect Tasks", icon: "sparkles") }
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
            // The title and the description are one card, with no heading of their own: Linear's compact new issue.
            Section {
                TextField(writingTitle ? "Writing a title…" : "Title", text: $title).font(.system(size: 17 * Theme.scale / 1.15, weight: .medium)).focused($titleFocused)
                Group {
                    if previewDetails {
                        ScrollView {
                            if details.isBlank {
                                Text("Nothing written yet.").font(Theme.small).foregroundStyle(Theme.secondary).frame(maxWidth: .infinity, alignment: .leading)
                            } else {
                                MarkdownView(source: details)
                            }
                        }
                    } else {
                        MarkdownTextEditor(text: $details, selection: $detailsSelection, selectionAction: nil)
                            .overlay(alignment: .topLeading) {
                                if details.isEmpty { Text("Add a description…").font(Theme.body).foregroundStyle(Theme.tertiary).padding(.top, 12).padding(.leading, 17).allowsHitTesting(false) }
                            }
                    }
                }
                .frame(minHeight: 140)
            }
            // Who it is for, when it is due and what an agent does when it finishes, together.
            Section {
                LabeledContent("Assign to") {
                    RichMenuPicker(selection: $assignToMe, options: [.init(true, meLabel, mark: .symbol("user-round")), .init(false, "Nobody", mark: .symbol("user-round-x"))])
                }
                LabeledContent("Due date") {
                    HStack(spacing: 8) {
                        if hasDue && dueDateAllowed {
                            DatePicker("Due", selection: $due, displayedComponents: .date).labelsHidden()
                            Button { hasDue = false } label: { Lucide("x", size: 13).foregroundStyle(Theme.secondary) }
                                .buttonStyle(.plain).accessibilityLabel("Remove the due date")
                        } else {
                            Button("Today") { hasDue = true; due = Day.date(Day.today()) ?? Date() }.buttonStyle(.quiet).disabled(!dueDateAllowed)
                            Button("Pick a day") { hasDue = true }.buttonStyle(.quiet).disabled(!dueDateAllowed)
                        }
                    }
                }
                // A subtask belongs to its parent's project, so it follows that project's settings.
                if parent == nil {
                    Toggle("Open a pull request when done", isOn: $openPr)
                    Toggle("Merge when done", isOn: $autoMerge)
                }
            } footer: {
                if !dueDateAllowed {
                    Text("GitHub issues have no due date.")
                } else if parent == nil {
                    Text("An agent opens a pull request or merges when it finishes this task. They start as the project's settings.")
                }
            }
            if parent == nil && clients.isEmpty && error == nil && !projects.isEmpty {
                Section { Text("Connect a project to GitHub, ClickUp or Linear first, and it will be listed here.").font(Theme.small).foregroundStyle(Theme.secondary) }
            }
            if let error { Section { Text(error).font(Theme.small).foregroundStyle(Theme.danger) } }
            if parent == nil {
                Section {
                    Button { Task { await create(startAgent: true) } } label: { Label("Create task & start agent", icon: "rocket") }
                        .disabled(!canCreate || !canStartAgent)
                } footer: {
                    if !canStartAgent { Text("Set the project's repository folder first, so an agent has somewhere to work.") }
                }
            }
        }
        .formStyle(.grouped)
    }
    #endif

    #if os(macOS)
    /// The Mac's layout, as compact as Linear's new issue: where it goes along the top, a large title, the description, the task's
    /// options as small chips, and the buttons on one line. In the floating window it has no frame of its own (the launcher's look).
    private var compact: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 10) {
                whereChips
                TextField(writingTitle ? "Writing a title…" : "Task title", text: $title)
                    .textFieldStyle(.plain).font(.system(size: 17, weight: .medium)).focused($titleFocused)
                    .padding(.horizontal, 4)
                descriptionField
                if let problem = splitProblem ?? error {
                    Label(problem, icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.danger).lineLimit(2)
                } else if parent == nil && clients.isEmpty && !projects.isEmpty {
                    Text("Connect a project to GitHub, ClickUp or Linear first, and it will be listed here.").font(Theme.small).foregroundStyle(Theme.secondary)
                }
                optionChips
            }
            .padding(.horizontal, 12).padding(.top, 12).padding(.bottom, 10)
            Divider().overlay(Theme.divider)
            HStack(spacing: 8) {
                if parent == nil && !sourceText.isBlank {
                    Button { Task { await makeTasks() } } label: {
                        Label(splitting ? "Asking AI…" : "Detect Tasks", icon: splitting ? "hourglass" : "sparkles")
                    }
                    .buttonStyle(.quiet).disabled(splitting || saving)
                    .help("Selected a list or several paragraphs? Ask AI to split it into separate tasks to review, instead of making this one")
                }
                Spacer()
                Button { close() } label: { Label("Cancel", icon: "x") }.keyboardShortcut(.cancelAction).buttonStyle(.quiet)
                createButtons
            }
            .padding(.horizontal, 12).frame(height: 44)
        }
        .frame(width: 620, height: 340)
        .modifier(FloatingCard(floating: onClose != nil))
    }

    /// One button, as Gmail's Send: "Create & start" (a task and an agent on it) when the project has a folder for an agent, with an arrow at its
    /// end that drops down "Create task" alone. Where an agent cannot start (a subtask, a project with no folder) it is just "Create task".
    @ViewBuilder private var createButtons: some View {
        if parent == nil && canStartAgent {
            HStack(spacing: 0) {
                Button { Task { await create(startAgent: true) } } label: { Label(saving ? "Creating…" : "Create & start", icon: "rocket") }
                    .buttonStyle(SplitButtonStyle(leading: true)).keyboardShortcut(.defaultAction)
                    .help("Make the task and start an agent on it")
                Rectangle().fill(Theme.onAccent.opacity(0.3)).frame(width: 1, height: 26)
                Button { createMenuOpen = true } label: { Lucide("chevron-down", size: 12) }
                    .buttonStyle(SplitButtonStyle(leading: false))
                    .accessibilityLabel("More ways to create")
                    .dropdown(isPresented: $createMenuOpen) {
                        Button { createMenuOpen = false; Task { await create() } } label: {
                            HStack(spacing: 8) {
                                Lucide("plus", size: 14).foregroundStyle(Theme.secondary)
                                Text("Create task")
                                Spacer(minLength: 12)
                                Text("No agent").font(Theme.small).foregroundStyle(Theme.secondary)
                            }
                            .font(Theme.body).foregroundStyle(Theme.primary)
                            .padding(.horizontal, 8).frame(minHeight: 28).contentShape(Rectangle())
                        }
                        .buttonStyle(.hover).padding(DropdownShape.gap).frame(minWidth: 200)
                    }
            }
            .disabled(!canCreate)
        } else {
            Button { Task { await create() } } label: { Label(saving ? "Creating…" : "Create task", icon: "plus") }
                .keyboardShortcut(.defaultAction).buttonStyle(.prominent).disabled(!canCreate)
        }
    }

    /// Client, project and where the task is made, or the task a subtask belongs to.
    private var whereChips: some View {
        FlowLayout(spacing: 6) {
            if let parent {
                HStack(spacing: 6) {
                    Text("Subtask of").foregroundStyle(Theme.secondary)
                    SourceLogo(source: parent.source).frame(width: 14, height: 14)
                    Text(parent.title).lineLimit(1)
                }
                .font(Theme.body).padding(.horizontal, 4).frame(minHeight: 24)
            } else {
                RichMenuPicker(selection: $client, options: clients.map { .init($0.slug, $0.name, mark: .color(Color(hex: $0.color))) }, placeholder: "Client")
                RichMenuPicker(selection: $project, options: options.map { .init($0.id, $0.name, mark: .color(Color(hex: $0.clientColor))) }, placeholder: "Project")
                    .disabled(client.isEmpty)
                if let destinations, !destinations.isEmpty {
                    RichMenuPicker(selection: $destination, options: destinations.map { .init($0.key, $0.place, detail: $0.kindLabel, mark: .source($0.source)) })
                }
            }
        }
    }

    private var descriptionField: some View {
        Group {
            if previewDetails {
                ScrollView {
                    if details.isBlank {
                        Text("Nothing written yet.").font(Theme.small).foregroundStyle(Theme.secondary).frame(maxWidth: .infinity, alignment: .leading)
                    } else {
                        MarkdownView(source: details)
                    }
                }
            } else {
                // The editor insets its text 16 and 14 pt (and 5 more at the line's start); the title above it is 4 in, so pull it back to line up.
                MarkdownTextEditor(text: $details, selection: $detailsSelection, selectionAction: nil)
                    .overlay(alignment: .topLeading) {
                        if details.isEmpty { Text("Add a description…").font(Theme.body).foregroundStyle(Theme.tertiary).padding(.leading, 21).padding(.top, 14).allowsHitTesting(false) }
                    }
                    .padding(.leading, -12).padding(.top, -10)
            }
        }
        .frame(minHeight: 100, maxHeight: .infinity)
    }

    /// Who it is for, when it is due, and what an agent does when it finishes (small switches).
    private var optionChips: some View {
        HStack(alignment: .top, spacing: 6) {
            FlowLayout(spacing: 6) {
                RichMenuPicker(selection: $assignToMe, options: [.init(true, meLabel, mark: .symbol("user-round")), .init(false, "Nobody", mark: .symbol("user-round-x"))])
                OptionChip(title: hasDue && dueDateAllowed ? Self.dayLabel(due) : "Due date", icon: "calendar", on: hasDue && dueDateAllowed) { dueOpen = true }
                    .disabled(!dueDateAllowed)
                    .help(dueDateAllowed ? "Set a due date" : "GitHub issues have no due date.")
                    .dropdown(isPresented: $dueOpen) { duePicker }
                if parent == nil {
                    // The system's own switches, small, as they were in the grouped form.
                    Toggle("Open a PR", isOn: $openPr).toggleStyle(.switch).controlSize(.mini).font(Theme.small)
                        .help("Open a pull request when an agent finishes this task. It starts as the project's setting.")
                        .padding(.leading, 4).frame(minHeight: 24)
                    Toggle("Merge", isOn: $autoMerge).toggleStyle(.switch).controlSize(.mini).font(Theme.small)
                        .help("Merge when an agent finishes this task. It starts as the project's setting.")
                        .padding(.leading, 4).frame(minHeight: 24)
                }
            }
            OptionChip(title: nil, icon: "eye", on: previewDetails, label: "Preview the description") { previewDetails.toggle() }
                .help(previewDetails ? "Back to writing" : "Preview the description")
        }
    }

    private static func dayLabel(_ date: Date) -> String { date.formatted(.dateTime.month(.abbreviated).day()) }

    private var duePicker: some View {
        VStack(alignment: .leading, spacing: 8) {
            DatePicker("Due", selection: $due, displayedComponents: .date).datePickerStyle(.graphical).labelsHidden()
                .onChange(of: due) { hasDue = true }
            HStack {
                Button("Today") { hasDue = true; due = Day.date(Day.today()) ?? Date(); dueOpen = false }.buttonStyle(.quiet)
                if hasDue { Button("No due date") { hasDue = false; dueOpen = false }.buttonStyle(.quiet) }
                Spacer()
                Button("Done") { hasDue = true; dueOpen = false }.buttonStyle(.prominent)
            }
        }
        .padding(12).frame(width: 260)
    }
    #endif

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

#if os(macOS)
/// A small option of the new task on the Mac: a hairline chip that is lit in the accent color when it is on. With no title it is an icon alone.
private struct OptionChip: View {
    var title: String?
    var icon: String
    var on: Bool
    var label: String?
    var action: () -> Void
    @Environment(\.isEnabled) private var enabled
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Lucide(icon, size: 13).foregroundStyle(on ? Theme.accent : Theme.secondary)
                if let title { Text(title).lineLimit(1) }
            }
            .font(Theme.body).foregroundStyle(Theme.primary)
            .padding(.horizontal, 8).frame(minHeight: 24)
            .background(hovering ? Theme.selected : on ? Theme.accent.opacity(0.12) : Theme.hover, in: RoundedRectangle(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(on ? Theme.accent.opacity(0.45) : Theme.divider, lineWidth: 1))
            .contentShape(RoundedRectangle(cornerRadius: 6))
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .opacity(enabled ? 1 : 0.4)
        .accessibilityLabel(label ?? title ?? "")
        .accessibilityValue(on ? "On" : "Off")
        .accessibilityAddTraits(.isToggle)
    }
}

/// The floating New task window has no chrome: its own rounded card, like the launcher's. A sheet (a subtask's form) is drawn by the system.
private struct FloatingCard: ViewModifier {
    var floating: Bool

    func body(content: Content) -> some View {
        if floating {
            content
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
                .background(Theme.canvas.opacity(0.82), in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Theme.divider))
        } else {
            content.background(Theme.canvas)
        }
    }
}

/// One half of the Mac's split "Create" button: the accent fill, rounded only on its outer end.
private struct SplitButtonStyle: ButtonStyle {
    var leading: Bool
    @Environment(\.isEnabled) private var enabled
    @State private var hovering = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .labelStyle(.titleAndIcon)
            .font(Theme.small.weight(.medium)).lineLimit(1).fixedSize()
            .foregroundStyle(Theme.onAccent)
            .padding(.horizontal, leading ? 10 : 7).frame(height: 26)
            .background(Theme.accent, in: UnevenRoundedRectangle(topLeadingRadius: leading ? 6 : 0, bottomLeadingRadius: leading ? 6 : 0, bottomTrailingRadius: leading ? 0 : 6, topTrailingRadius: leading ? 0 : 6))
            .opacity(!enabled ? 0.4 : configuration.isPressed ? 0.8 : hovering ? 0.9 : 1)
            .onHover { hovering = $0 }
    }
}
#endif
