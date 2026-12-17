import SwiftUI
#if !os(macOS)
import UIKit
#endif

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
    @State private var createMenuOpen = false
    @State private var due = Date()
    @State private var saving = false
    @State private var writingTitle = false
    @State private var error: String?
    /// The form is shown once its fields are in place (the client, project and place, the pull request switches): until then it is drawn
    /// but invisible, so nothing is seen filling in. `loaded` is the projects having been read; a slow answer shows the form anyway after a moment.
    @State private var ready = false
    @State private var loaded = false
    /// "Detect Tasks": asking AI, and what it proposed (shown in a sheet over the form).
    @State private var splitting = false
    @State private var proposed: Proposal?
    @State private var splitProblem: String?
    @FocusState private var titleFocused: Bool
    #if !os(macOS)
    @State private var keyboardShown = false
    #endif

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
            behaviors(compact)
                .navigationTitle("New task").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button { close() } label: { Label("Cancel", icon: "x") } }
                }
        }
        #endif
    }

    /// What either layout does around its fields: loads the projects and where tasks can go, starts the title, follows the choices.
    private func behaviors<Content: View>(_ content: Content) -> some View {
        content
            .opacity(ready ? 1 : 0)
            .sheet(item: $proposed) { found in
                NoteTasksView(tasks: found.tasks, projectId: project == 0 ? nil : project, onCreated: tasksMade).environment(session)
            }
            .task {
                if details.isEmpty { details = prefill }
                if title.isEmpty { title = prefillTitle }
                #if !os(macOS)
                // The keyboard is up on the title, as on the Mac, unless the title came with the text that was shared.
                if title.isEmpty { titleFocused = true }
                #endif
                if parent == nil { await load() } else { loaded = true; ready = true }
            }
            .task { await suggestTitle() }
            #if !os(macOS)
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in keyboardShown = true }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in keyboardShown = false }
            #endif
            .task {
                // A slow server must not keep the form from showing.
                try? await Task.sleep(for: .seconds(1.2))
                ready = true
            }
            #if os(macOS)
            .onAppear { titleFocused = true }
            #endif
            .onChange(of: client) {
                if !options.contains(where: { $0.id == project }) { project = options.count == 1 ? options[0].id : 0 }
            }
            .task(id: project) { await loadDestinations() }
            .onChange(of: project) { useProjectDefaults() }
            .onChange(of: previewDetails) { detailsSelection = "" }
    }


    /// "Detect Tasks" takes what is highlighted in the description, or all of it when nothing is.
    private var detectText: String {
        let highlighted = previewDetails ? "" : detailsSelection
        return (highlighted.isBlank ? details : highlighted).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The layout on every platform, as compact as Linear's new issue: where it goes along the top, a large title, the description, the task's
    /// options as small chips, and the buttons on one line. On the Mac, in the floating window it has no frame of its own (the launcher's
    /// look); on the iPhone and iPad it is a sheet, with the buttons at the bottom above the keyboard and the chips wrapping to the width.
    private var compact: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            fields
            #else
            // With the keyboard up there may not be room for every field: they scroll (dragging them down puts the keyboard away) and
            // fill the sheet when there is room, with the buttons staying under them, above the keyboard.
            GeometryReader { proxy in
                ScrollView {
                    fields.frame(minHeight: proxy.size.height)
                }
                .scrollDismissesKeyboard(.interactively)
            }
            #endif
            Divider().overlay(Theme.divider)
            actions
        }
        #if os(macOS)
        .frame(width: 620, height: 340)
        .modifier(FloatingCard(floating: onClose != nil))
        #else
        .background(Theme.canvas)
        #endif
    }

    private var fields: some View {
        VStack(alignment: .leading, spacing: 10) {
            whereChips
            titleField
            descriptionField
            if let problem = splitProblem ?? error {
                Label(problem, icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.danger).lineLimit(2)
            } else if parent == nil && clients.isEmpty && !projects.isEmpty {
                Text("Connect a project to GitHub, ClickUp or Linear first, and it will be listed here.").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            optionChips
        }
        .padding(.horizontal, 12).padding(.top, 12).padding(.bottom, 10)
    }

    @ViewBuilder private var titleField: some View {
        #if os(macOS)
        TextField(writingTitle ? "Writing a title…" : "Task title", text: $title)
            .textFieldStyle(.plain).font(.system(size: 17, weight: .medium)).focused($titleFocused)
            .padding(.horizontal, 4)
        #else
        // A shared page's title can be long: it wraps over a few lines rather than running off the edge.
        TextField(writingTitle ? "Writing a title…" : "Task title", text: $title, axis: .vertical)
            .lineLimit(1...4).font(.system(size: 20, weight: .medium)).focused($titleFocused)
            .padding(.horizontal, 4)
        #endif
    }

    /// The buttons on one line under the form: asking AI to split the text on the left, cancel and create on the right (the sheet has its own Cancel).
    private var actions: some View {
        HStack(spacing: 8) {
            #if !os(macOS)
            // The keyboard comes up with the title and stays while you write: this puts it away to reach the rest.
            if keyboardShown {
                Button { Platform.hideKeyboard() } label: { Lucide("keyboard", size: 16) }
                    .buttonStyle(.quiet).accessibilityLabel("Hide the keyboard")
            }
            #endif
            if parent == nil && !details.isBlank {
                Button { Task { await makeTasks() } } label: {
                    Label(splitting ? "Asking AI…" : "Detect Tasks", icon: splitting ? "hourglass" : "sparkles")
                }
                .buttonStyle(.quiet).disabled(splitting || saving)
                .help("Ask AI to split the highlighted text, or the whole description when nothing is highlighted, into separate tasks to review, instead of making this one")
            }
            Spacer()
            #if os(macOS)
            Button { close() } label: { Label("Cancel", icon: "x") }.keyboardShortcut(.cancelAction).buttonStyle(.quiet)
            #endif
            createButtons
        }
        .padding(.horizontal, 12).frame(height: Self.barHeight)
    }

    #if os(macOS)
    private static let barHeight: CGFloat = 44
    #else
    private static let barHeight: CGFloat = 52
    #endif

    /// One button, as Gmail's Send: "Create & start" (a task and an agent on it) when the project has a folder for an agent, with an arrow at its
    /// end that drops down "Create task" alone. Where an agent cannot start (a subtask, a project with no folder) it is just "Create task".
    @ViewBuilder private var createButtons: some View {
        createButtonsBody
            // ⌘↩ makes the task from anywhere in the form, the description included (where ↩ is a new line), with what the main button does.
            .background {
                Button("") { Task { await create(startAgent: parent == nil && canStartAgent) } }
                    .keyboardShortcut(.return, modifiers: .command)
                    .disabled(!canCreate).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
            }
    }

    @ViewBuilder private var createButtonsBody: some View {
        if parent == nil && canStartAgent {
            HStack(spacing: 0) {
                Button { Task { await create(startAgent: true) } } label: { Label(saving ? "Creating…" : "Create & start", icon: "rocket") }
                    .buttonStyle(SplitButtonStyle(leading: true)).keyboardShortcut(.defaultAction)
                    .help("Make the task and start an agent on it")
                Rectangle().fill(Theme.onAccent.opacity(0.3)).frame(width: 1, height: 26)
                #if os(macOS)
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
                #else
                Menu {
                    Button("Create task", icon: "plus") { Task { await create() } }
                } label: { Lucide("chevron-down", size: 12) }
                    .menuStyle(.button).buttonStyle(SplitButtonStyle(leading: false))
                    .accessibilityLabel("More ways to create")
                #endif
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
                    // Rarely changed from here (it starts on where this project's tasks were last made), so on the Mac it is small grey text, with no box.
                    RichMenuPicker(selection: $destination, options: destinations.map { .init($0.key, $0.place, detail: $0.kindLabel, mark: .source($0.source)) }, quiet: Self.quietPlace)
                        .help("Where the task is made")
                }
            }
        }
    }

    #if os(macOS)
    private static let quietPlace = true
    #else
    private static let quietPlace = false
    #endif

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
                        if details.isEmpty { Text("Add a description…").font(Theme.body).foregroundStyle(Theme.tertiary).padding(.leading, Self.editorInset.x).padding(.top, Self.editorInset.y).allowsHitTesting(false) }
                    }
                    .padding(.leading, -12).padding(.top, -10)
            }
        }
        .frame(minHeight: 100, maxHeight: .infinity)
    }

    #if os(macOS)
    /// Where the editor's own text starts, for the placeholder over it.
    private static let editorInset = CGPoint(x: 21, y: 14)
    #else
    private static let editorInset = CGPoint(x: 17, y: 12)
    #endif

    /// Who it is for, when it is due, and what an agent does when it finishes (small switches).
    private var optionChips: some View {
        HStack(alignment: .top, spacing: 6) {
            FlowLayout(spacing: 6) {
                RichMenuPicker(selection: $assignToMe, options: [.init(true, meLabel, mark: .symbol("user-round")), .init(false, "Nobody", mark: .symbol("user-round-x"))])
                DueDateChip(hasDue: $hasDue, due: $due, allowed: dueDateAllowed)
                if parent == nil {
                    #if os(macOS)
                    // The system's own switches, small, as they were in the grouped form.
                    Toggle("Open a PR", isOn: $openPr).toggleStyle(.switch).controlSize(.mini).font(Theme.small)
                        .help("Open a pull request when an agent finishes this task. It starts as the project's setting.")
                        .padding(.leading, 4).frame(minHeight: 24)
                    Toggle("Merge", isOn: $autoMerge).toggleStyle(.switch).controlSize(.mini).font(Theme.small)
                        .help("Merge when an agent finishes this task. It starts as the project's setting.")
                        .padding(.leading, 4).frame(minHeight: 24)
                    #else
                    // A finger wants chips it can tap, lit when on, rather than two small switches.
                    OptionChip(title: "Open a PR", icon: "git-pull-request", on: openPr) { openPr.toggle() }
                    OptionChip(title: "Merge", icon: "git-merge", on: autoMerge) { autoMerge.toggle() }
                    #endif
                }
            }
            PreviewEye(on: $previewDetails)
        }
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
            let question: NoteQuestion = try await session.client().send("POST", "/tasks/from-text", body: TextTasksBody(text: detectText, project: project == 0 ? nil : project))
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
        // The projects the app already keeps are used at once; only an app that has not read them yet asks.
        if session.projects.isEmpty {
            do {
                projects = try await session.get("/projects") as [Project]
            } catch is CancellationError {
                return
            } catch {
                self.error = error.localizedDescription
                ready = true
                return
            }
        } else {
            projects = session.projects
        }
        let own = projectId.flatMap { id in usable.first { $0.id == id } }
            ?? projectRef.flatMap { ref in usable.first { "\($0.clientSlug ?? "")/\($0.slug)" == ref } }
        let wanted = own?.clientSlug ?? clientSlug ?? lastClient
        client = clients.contains { $0.slug == wanted } ? wanted : ""
        let pool = options
        let remembered = (own?.id ?? (clientSlug == nil || clientSlug == lastClient ? lastProject : 0))
        project = pool.first { $0.id == remembered }?.id ?? (pool.count == 1 ? pool[0].id : 0)
        useProjectDefaults()
        loaded = true
        // With a project chosen the form waits for its places (below); with none there is nothing more to wait for.
        if project == 0 { ready = true }
    }

    /// The boxes start as the chosen project's settings.
    private func useProjectDefaults() {
        let chosen = projects.first { $0.id == project }
        openPr = chosen?.opensPullRequests ?? false
        autoMerge = chosen?.autoMerge ?? false
    }

    /// Where each project's tasks can be made, kept for the next time the form opens: it shows them at once, and what the server says then replaces them.
    private static var destinationCache: [Int: TaskDestinations] = [:]

    private func loadDestinations() async {
        defer { if loaded { ready = true } }
        destinations = nil
        destination = ""
        assignees = [:]
        guard project != 0 else { return }
        let id = project
        if let cached = Self.destinationCache[id] { use(cached) }
        do {
            let found: TaskDestinations = try await session.get("/projects/\(id)/destinations")
            Self.destinationCache[id] = found
            guard id == project else { return }
            use(found)
            if found.destinations.isEmpty, let problem = found.problems?.first { error = problem }
        } catch is CancellationError {
            // Choosing a project restarts this load, which cancels the one in flight: that is not a problem to show.
        } catch {
            if destinations == nil { self.error = error.localizedDescription }
        }
    }

    /// Keeps the place already chosen, else the one this project's tasks were last made in, else the first.
    private func use(_ found: TaskDestinations) {
        destinations = found.destinations
        assignees = found.assignees ?? [:]
        let wanted = destination.isEmpty ? rememberedDestinations[String(project)] : destination
        destination = found.destinations.first { $0.key == wanted }?.key ?? found.destinations.first?.key ?? ""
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
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
        }
    }
}

#if os(macOS)
/// The floating New task window has no chrome: its own rounded card, like the launcher's. A sheet (a subtask's form) is drawn by the system.
private struct FloatingCard: ViewModifier {
    var floating: Bool

    func body(content: Content) -> some View {
        if floating {
            content
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
                .background(Theme.canvas.opacity(0.82), in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Theme.divider))
                .movableByTopEdge()
        } else {
            content.background(Theme.canvas)
        }
    }
}

#endif

/// One half of the split "Create" button: the accent fill, rounded only on its outer end.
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
