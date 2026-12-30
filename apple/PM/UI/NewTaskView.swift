import SwiftUI
import SeferUI
import SeferBrand
#if !os(macOS)
import UIKit
#endif

/// Making a task in pm (the default) or at GitHub, ClickUp or Linear, from a client and project: the same form as the web app's. From a client or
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
    /// The day the form starts with (a day's header asked for it).
    var startDue: String?
    /// Set when the form is not a sheet (the Mac's floating window): what closes it.
    var onClose: (() -> Void)?
    /// Makes a subtask of this task instead: it goes where the task is (its project, and its repository, list or team), so there is no client, project or place to choose.
    var parent: PMTask?
    /// Why the client was chosen for you, and the others it could be (a task made from an email, SDC-255): shown under the title, each other client one tap away.
    var clientHint: String?
    var clientAlternatives: [EmailClientChoice] = []
    /// Runs once the task is made, with its id (an email is connected to it).
    var onCreated: ((Int) async -> Void)?

    @AppStorage("newTask.client") private var lastClient = ""
    @AppStorage("newTask.project") private var lastProject = 0
    /// Where tasks were last made for each project ("Create in"), as JSON: project id to destination key.
    @AppStorage("newTask.destinations") private var lastDestinations = ""
    @State private var projects: [Project] = []
    /// Whether a design tool is connected in Settings, which is when "Create & Design" is offered (read when the form opens).
    @State private var designReady = false
    @State private var client = ""
    @State private var project = 0
    @State private var destinations: [TaskDestination]?
    @State private var destination = ""
    /// `@` in the description, where the task stays in pm.
    @State private var completions = Autocomplete.pmLinks()
    @State private var assignees: [String: String] = [:]
    @State private var title = ""
    @State private var details = ""
    @State private var detailsSelection = ""
    @State private var previewDetails = false
    @State private var assignToMe = true
    /// What an agent does when it finishes: they start as the project's settings and can be changed for this task.
    @State private var openPr = false
    @State private var autoMerge = false
    @State private var aiReview = false
    @State private var hasDue = false
    @State private var due = Date()
    /// The size (XS to XL) as minutes: none unless chosen, and then the task has no estimate.
    @State private var estimate: Int?
    /// urgent, high, medium, low or "none": set in pm, or at the source once the task is made (ClickUp and Linear).
    @State private var priority = "none"
    /// A repeat (tasks made in pm), when a task of the series shows, and the agent to start when it is due.
    @State private var repeatRule: RepeatRule?
    @State private var showDays: Int? = 0
    @State private var agentSchedule: ScheduleAgent?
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
    /// What an abandoned form had besides its text, kept until the fields it belongs to are in place: the client and project (read when the
    /// projects load), the place and the pull request switches (read when the project's own are).
    @State private var pendingDraft: TaskDraft?
    @State private var pendingPlace: (project: Int, key: String)?
    @State private var pendingBoxes: (project: Int, openPr: Bool, autoMerge: Bool, aiReview: Bool)?
    @FocusState private var titleFocused: Bool
    #if !os(macOS)
    @State private var keyboardShown = false
    #endif

    struct Proposal: Identifiable {
        let id = UUID()
        var tasks: [NoteSuggestion.Suggested]
    }

    /// Closing the form without making the task keeps what was typed (SDC-251), for the next plain New task. A form started from text (a
    /// selection, a share, a comment) or a subtask's starts from scratch, and neither reads nor changes the draft.
    private var keepsDraft: Bool { parent == nil && prefill.isEmpty && prefillTitle.isEmpty && !writeTitle }
    private var draft: TaskDraft {
        TaskDraft(title: title, details: details, client: client, project: project, destination: destination, assignToMe: assignToMe,
                  due: hasDue ? due : nil, estimate: estimate, priority: priority == "none" ? nil : priority, openPr: openPr, autoMerge: autoMerge, aiReview: aiReview)
    }

    private var usable: [Project] { projects }
    private var clients: [(slug: String, name: String, color: String?)] {
        var seen = Set<String>()
        return usable.compactMap { item in
            guard let slug = item.clientSlug, seen.insert(slug).inserted else { return nil }
            return (slug, item.clientName ?? slug, item.clientColor)
        }.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }
    /// The client's projects, or every one until a client is chosen (which then follows the project).
    private var options: [Project] { client.isEmpty ? usable : usable.filter { $0.clientSlug == client } }
    private var chosen: TaskDestination? { destinations?.first { $0.key == destination } }
    /// "Me (rob)": the account that makes the task at the chosen place.
    private var meLabel: String { (parent.map { Optional($0.source) } ?? chosen?.source).flatMap { assignees[$0] }.map { "Me (\($0))" } ?? "Me" }
    /// pm, ClickUp and Linear tasks have a priority pm can set; GitHub's have none (and pm cannot make Jira's).
    private var priorityAllowed: Bool { ["clickup", "linear", "pm"].contains(parent?.source ?? chosen?.source ?? "") }
    private var repeatAllowed: Bool { parent == nil && chosen?.source == "pm" }
    /// What is sent with the task: nothing unless it repeats or has an agent to start.
    private var schedule: ScheduleBody? {
        guard parent == nil else { return nil }
        let rule = repeatAllowed ? repeatRule : nil
        var agent = agentSchedule
        if agent?.type == "coding" { agent?.openPr = openPr; agent?.autoMerge = merges; agent?.aiReview = reviews }
        return rule == nil && agent == nil ? nil : ScheduleBody(repeat: rule, showDays: showDays, agent: agent)
    }
    /// AI review needs a pull request, and leaves the merge to you.
    private var reviews: Bool { openPr && aiReview }
    private var merges: Bool { autoMerge && !reviews }
    /// The switches, each turning the other off.
    private var mergeSwitch: Binding<Bool> { Binding(get: { merges }, set: { autoMerge = $0; if $0 { aiReview = false } }) }
    private var reviewSwitch: Binding<Bool> { Binding(get: { aiReview }, set: { aiReview = $0; if $0 { autoMerge = false } }) }
    private var dueDateAllowed: Bool { parent.map { $0.source != "github" } ?? chosen?.supportsDueDate ?? true }
    /// "Create & Code" needs a folder to work in: the chosen project's repository on this Mac. "Create & Research" needs none.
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
                    ToolbarItem(placement: .cancellationAction) { Button { cancel() } label: { Label("Cancel", icon: "x") } }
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
                if keepsDraft, let kept = TaskDraft.read() { adopt(kept) }
                if let day = startDue.flatMap(Day.date) { hasDue = true; due = day }
                #if !os(macOS)
                // The keyboard is up on the title, as on the Mac, unless the title came with the text that was shared.
                if title.isEmpty { titleFocused = true }
                #endif
                if parent == nil { await load() } else { loaded = true; ready = true }
            }
            .task { await suggestTitle() }
            .task {
                if parent == nil, let settings: DesignSettings = try? await session.get("/settings") { designReady = !(settings.designTools ?? []).isEmpty }
            }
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
            .onChange(of: project) {
                if client.isEmpty, let slug = chosenProject?.clientSlug { client = slug }
            }
            .task(id: project) { await loadDestinations() }
            .onChange(of: project) { useProjectDefaults() }
            .onChange(of: previewDetails) { detailsSelection = "" }
            // Kept as it changes, as the Mac's window is closed from outside the form; only once the form is in place, so its first, empty
            // moments do not replace the draft it is about to restore.
            .onChange(of: draft) { if keepsDraft && loaded { TaskDraft.save(draft) } }
    }

    /// Starts the form from the draft left by the last one closed without making a task.
    private func adopt(_ kept: TaskDraft) {
        title = kept.title
        details = kept.details
        assignToMe = kept.assignToMe
        hasDue = kept.due != nil
        due = kept.due ?? Date()
        estimate = kept.estimate
        priority = kept.priority ?? "none"
        pendingDraft = kept
        pendingPlace = kept.destination.isEmpty ? nil : (kept.project, kept.destination)
        pendingBoxes = (kept.project, kept.openPr, kept.autoMerge, kept.aiReview ?? false)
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
            Hairline()
            actions
        }
        #if os(macOS)
        .frame(width: 620, height: clientHint == nil ? 340 : 400)
        .modifier(FloatingCard(floating: onClose != nil))
        #else
        .background(Theme.canvas)
        #endif
    }

    private var fields: some View {
        VStack(alignment: .leading, spacing: 10) {
            whereChips
            titleField
            #if os(macOS)
            // Marks where the description starts (it has no box of its own).
            Hairline().padding(.horizontal, 4)
            #endif
            HStack(alignment: .top, spacing: 4) {
                descriptionField
                PreviewEye(on: $previewDetails)
            }
            clientSuggestion
            if let problem = splitProblem ?? error {
                Label(problem, icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.danger).lineLimit(2)
            }
            optionChips
        }
        .padding(.horizontal, 12).padding(.top, 12).padding(.bottom, 10)
    }

    /// "Biz lists dana@example.com for Harbor & Pine Co." with the other clients it could be; gone once a client is picked by hand.
    @ViewBuilder private var clientSuggestion: some View {
        if let clientHint, parent == nil {
            VStack(alignment: .leading, spacing: 4) {
                Text(clientHint).font(Theme.small).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
                let others = clientAlternatives.filter { choice in choice.slug != client && clients.contains { $0.slug == choice.slug } }
                if !others.isEmpty {
                    FlowLayout(spacing: 6) {
                        ForEach(others) { other in
                            Button { client = other.slug } label: { Text("Use \(other.name)") }.buttonStyle(.quiet).help(other.reason)
                        }
                    }
                }
            }
            .padding(.horizontal, 4)
        }
    }

    @ViewBuilder private var titleField: some View {
        #if os(macOS)
        TextField(writingTitle ? "Writing a title…" : "Task title", text: $title)
            .textFieldStyle(.plain).font(BrandFont.sized(17, weight: .medium)).focused($titleFocused)
            .padding(.horizontal, 4)
        #else
        // A shared page's title can be long: it wraps over a few lines rather than running off the edge.
        TextField(writingTitle ? "Writing a title…" : "Task title", text: $title, axis: .vertical)
            .lineLimit(1...4).font(BrandFont.sized(20, .title3, weight: .medium)).focused($titleFocused)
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
            Spacer()
            #if os(macOS)
            createHint
            Button("Cancel") { cancel() }.buttonStyle(.cancel)
                // Esc closes and keeps what was typed, as the shortcut does; only Cancel throws it away.
                .background { Button("") { close() }.keyboardShortcut(.cancelAction).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true) }
            #endif
            createButtons
        }
        .padding(.horizontal, 12).frame(height: Self.barHeight)
        #if os(macOS)
        .background(Theme.sidebar)
        #endif
    }

    #if os(macOS)
    /// Beside the buttons: why Create is not available yet, or else the key that does it.
    @ViewBuilder private var createHint: some View {
        if saving {
            EmptyView()
        } else if title.trimmingCharacters(in: .whitespaces).isEmpty {
            EmptyView()
        } else if parent == nil && project == 0 {
            Text(client.isEmpty ? "Choose a client and project" : "Choose a project").font(Theme.small).foregroundStyle(Theme.tertiary)
        } else if canCreate {
            Text("⌘↩").font(Theme.tiny.weight(.medium)).foregroundStyle(Theme.secondary)
                .padding(.horizontal, 5).padding(.vertical, 1).background(Theme.hover, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                .help("Create with ⌘↩ from anywhere in the form")
        }
    }
    private static let barHeight: CGFloat = 44
    #else
    private static let barHeight: CGFloat = 52
    #endif

    /// One button, as Gmail's Send: its main action is the type of agent last started on this project ("Create & Code" or "Create & Research"; just
    /// "Create" with no history and no folder for a coding agent), with an arrow at its end that drops down the others. A subtask is just "Create subtask".
    @ViewBuilder private var createButtons: some View {
        createButtonsBody
            // ⌘↩ makes the task from anywhere in the form, the description included (where ↩ is a new line), with what the main button does.
            .background {
                Button("") { Task { await create(agent: mainType) } }
                    .keyboardShortcut(.return, modifiers: .command)
                    .disabled(!canCreate).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
            }
            .background {
                Button("") { Task { await create(keepOpen: true) } }
                    .keyboardShortcut(.return, modifiers: [.command, .shift])
                    .disabled(!canCreate || parent != nil).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
            }
    }

    /// What the main button starts besides making the task: nil for nothing.
    private var mainType: AgentType? {
        guard parent == nil, agentSchedule == nil else { return nil }
        let last = chosenProject?.lastAgentType
        return AgentType.suggested(last: last, canCode: canStartAgent, canResearch: last == "research" || last == "design", canDesign: designReady)
    }

    @ViewBuilder private var createButtonsBody: some View {
        if parent == nil {
            let main = mainType
            AgentSplitButton(
                title: saving ? "Creating…" : main.map { "Create & \($0.title)" } ?? "Create task", icon: main?.icon ?? "plus",
                help: main == .coding ? "Make the task and start a coding agent on it" : main == .research ? "Make the task and have the AI research it" : main == .design ? "Make the task and have the AI design it in your connected design tools" : "Make the task",
                defaultAction: true,
                groups: agentSchedule != nil ? [] : [[
                    .init(id: "code", title: "Create & Code", icon: "rocket", detail: "An agent in a worktree", enabled: true) { Task { await create(agent: .coding) } },
                    .init(id: "research", title: "Create & Research", icon: "search", detail: "The AI looks it up") { Task { await create(agent: .research) } },
                    .init(id: "design", title: "Create & Design", icon: "palette", detail: "The AI works in Doop or Figma") { Task { await create(agent: .design) } },
                    .init(id: "plain", title: "Create task", icon: "plus", detail: "No agent") { Task { await create() } },
                    .init(id: "keep", title: "Create and keep open", icon: "list-plus", detail: "⇧⌘↩") { Task { await create(keepOpen: true) } }
                ].filter { item in
                    switch item.id {
                    case "code": main != .coding && canStartAgent
                    case "research": main != .research
                    case "design": main != .design && designReady
                    case "keep": true
                    default: main != nil
                    }
                }],
                menuLabel: "More ways to create"
            ) { Task { await create(agent: main) } }
            .disabled(!canCreate)
        } else {
            Button { Task { await create() } } label: { Label(saving ? "Creating…" : "Create subtask", icon: "plus") }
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
                RichMenuPicker(selection: $client, options: clients.map { .init($0.slug, $0.name, mark: .color(Color(hex: $0.color))) }, placeholder: "Client", shortcut: "1")
                RichMenuPicker(selection: $project, options: options.map { .init($0.id, $0.name, detail: client.isEmpty ? $0.clientName : nil, mark: .color(Color(hex: $0.clientColor))) }, placeholder: "Project", shortcut: "2")
                if let destinations, destinations.count > 1 {
                    // With only one place there is nothing to choose, so it is not shown. Rarely changed from here (it starts on where this project's tasks were last made), so on the Mac it is small grey text, with no box.
                    RichMenuPicker(selection: $destination, label: "Create in", options: destinations.map { .init($0.key, $0.place, detail: $0.kindLabel, mark: .source($0.source), closedTitle: $0.closedTitle) }, quiet: Self.quietPlace, shortcut: "3")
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
                MarkdownPreview(source: details)
            } else {
                // The editor insets its text 16 and 14 pt (and 5 more at the line's start); the title above it is 4 in, so pull it back to line up.
                MarkdownTextEditor(text: $details, selection: $detailsSelection, selectionAction: nil,
                                   autocomplete: (parent?.source ?? chosen?.source) == "pm" ? completions : nil, tabMovesFocus: true)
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
                // The field just says "Me"; the list has the account's name.
                RichMenuPicker(selection: $assignToMe, collapsedAt: true, label: "Assign to", options: [.init(true, meLabel, mark: .symbol("user-round"), closedTitle: "Me"), .init(false, "Nobody", mark: .symbol("user-round-x"))])
                DueDateChip(hasDue: $hasDue, due: $due, allowed: dueDateAllowed, iconOnlyWhenEmpty: true, shortcut: "4")
                if priorityAllowed {
                    RichMenuPicker(selection: $priority, collapsedAt: "none", label: "Priority", options: PriorityChoice.choices(includingNone: false).map { .init($0.value, $0.title, mark: .symbol($0.icon)) } + [.init("none", "No Priority", mark: .symbol("flag"))], shortcut: "5")
                        .help("Set at its source once the task is made.")
                }
                // Just the clock until a size is chosen: the sizes stay in its menu.
                RichMenuPicker(selection: Binding(get: { estimate ?? 0 }, set: { estimate = $0 > 0 ? $0 : nil }), collapsedAt: 0, label: "Estimate",
                               options: [.init(0, "No Estimate", mark: .symbol("clock"))]
                                   + EstimateSize.allCases.map { .init($0.minutes, $0.title, detail: Clock.duration($0.minutes), mark: .symbol("clock")) })
                    .help("How long it is expected to take. Only in pm.")
                if repeatAllowed {
                    RepeatField(rule: $repeatRule, due: due, compact: true)
                    if repeatRule != nil { ShowField(days: $showDays) }
                }
                // An agent needs a day to run on: a due date, or a repeat (which starts today without one).
                if parent == nil && ((hasDue && dueDateAllowed) || (repeatAllowed && repeatRule != nil) || agentSchedule != nil) {
                    AgentScheduleField(agent: $agentSchedule, repos: chosenProject?.repos ?? [], designReady: designReady, compact: true)
                }
                // What an agent does when it finishes only matters when one is started on the task (Create & Code).
                if parent == nil && (mainType == .coding || agentSchedule?.type == "coding") {
                    #if os(macOS)
                    // Set apart from the properties, with their own label.
                    Rectangle().fill(Theme.divider).frame(width: 1, height: 16).padding(.horizontal, 4)
                    Text("When done:").font(Theme.tiny).foregroundStyle(Theme.tertiary).frame(minHeight: 24)
                    // The system's own switches, small, in the accent color when on.
                    Toggle("Open a PR", isOn: $openPr).toggleStyle(.switch).controlSize(.mini).font(Theme.tiny).tint(Theme.accent)
                        .help("Open a pull request when an agent finishes this task. Defaults to the project setting.")
                        .padding(.leading, 4).frame(minHeight: 24)
                    if openPr {
                        Toggle("AI review", isOn: reviewSwitch).toggleStyle(.switch).controlSize(.mini).font(Theme.tiny).tint(Theme.accent)
                            .help("A second agent reviews the pull request. You merge.")
                            .padding(.leading, 4).frame(minHeight: 24)
                    }
                    Toggle("Merge", isOn: mergeSwitch).toggleStyle(.switch).controlSize(.mini).font(Theme.tiny).tint(Theme.accent)
                        .help("Merge when an agent finishes this task. Defaults to the project setting.")
                        .padding(.leading, 4).frame(minHeight: 24)
                    #else
                    // A finger wants chips it can tap, lit when on, rather than small switches: smaller than the other chips, and kept together.
                    HStack(spacing: 6) {
                        WhenDoneChip(title: "Open a PR", icon: "git-pull-request", on: openPr) { openPr.toggle() }
                        if openPr { WhenDoneChip(title: "AI review", icon: "scan-search", on: aiReview) { reviewSwitch.wrappedValue.toggle() } }
                        WhenDoneChip(title: "Merge", icon: "git-merge", on: merges) { mergeSwitch.wrappedValue.toggle() }
                    }
                    #endif
                }
            }
            // Detect Tasks: the form's way of making several tasks from the text.
            if parent == nil && !details.isBlank {
                OptionChip(title: nil, icon: splitting ? "hourglass" : "wand", on: splitting, label: "Detect Tasks") { Task { await makeTasks() } }
                    .disabled(splitting || saving)
                    .help(splitting ? "Asking AI…" : "Detect Tasks: AI splits the selection or description into tasks to review")
            }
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

    /// Hands the selected text to AI (through the Mac helper), waits for its answer (up to four minutes), then shows the tasks it found to review.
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
            splitProblem = "No answer from AI. Is the Mac helper running?"
        } catch is CancellationError {
        } catch {
            splitProblem = error.localizedDescription
        }
    }

    /// The tasks proposed from the text were made: confirm them as a single task is, and close the form.
    private func tasksMade(_ said: String) {
        if keepsDraft { TaskDraft.clear() }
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

    /// The Cancel button throws the form away: nothing is kept for the next time. (Closing it any other way, such as swiping the sheet down
    /// or pressing the shortcut again, keeps it.)
    private func cancel() {
        if keepsDraft { TaskDraft.clear() }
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
        // From a client's or project's page that is where it starts; elsewhere, where the abandoned form was, else the last pair used.
        let context = own != nil || clientSlug != nil
        let startClient = context ? lastClient : pendingDraft.flatMap { $0.client.isEmpty ? nil : $0.client } ?? lastClient
        let startProject = context ? lastProject : pendingDraft.flatMap { $0.project == 0 ? nil : $0.project } ?? lastProject
        let wanted = own?.clientSlug ?? clientSlug ?? startClient
        client = clients.contains { $0.slug == wanted } ? wanted : ""
        // With a project named and no client, the project brings its own.
        let pool = options
        let remembered = (own?.id ?? (clientSlug == nil || clientSlug == startClient ? startProject : 0))
        project = pool.first { $0.id == remembered }?.id ?? (pool.count == 1 ? pool[0].id : 0)
        useProjectDefaults()
        loaded = true
        // With a project chosen the form waits for its places (below); with none there is nothing more to wait for.
        if project == 0 { ready = true }
    }

    /// The boxes start as the chosen project's settings.
    private func useProjectDefaults() {
        let chosen = projects.first { $0.id == project }
        // The abandoned form's choice, once: changing the project afterwards starts from that project's settings again.
        if let boxes = pendingBoxes, project != 0, boxes.project == project {
            pendingBoxes = nil
            openPr = boxes.openPr
            autoMerge = boxes.autoMerge
            aiReview = boxes.aiReview
            return
        }
        openPr = chosen?.opensPullRequests ?? false
        autoMerge = chosen?.autoMerge ?? false
        aiReview = chosen?.aiReview ?? false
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
        var wanted = destination.isEmpty ? rememberedDestinations[String(project)] : destination
        if destination.isEmpty, let place = pendingPlace, place.project == project {
            pendingPlace = nil
            wanted = place.key
        }
        destination = found.destinations.first { $0.key == wanted }?.key ?? found.destinations.first?.key ?? ""
    }

    private func create(agent: AgentType? = nil, keepOpen: Bool = false) async {
        saving = true
        error = nil
        defer { saving = false }
        let text = details.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            let made: CreatedTask = try await session.client().send("POST", "/tasks", body: NewTaskBody(
                project: parent == nil ? project : nil, title: title.trimmingCharacters(in: .whitespaces), body: text.isEmpty ? nil : text,
                dueDate: hasDue && dueDateAllowed ? Day.string(due) : nil,
                destination: parent == nil ? chosen.map { .init(source: $0.source, kind: $0.kind, id: $0.id) } : nil, assignToMe: assignToMe, openPr: parent == nil ? openPr : nil, autoMerge: parent == nil ? merges : nil, aiReview: parent == nil ? reviews : nil, parentId: parent?.id, estimateMinutes: estimate, priority: priorityAllowed && priority != "none" ? priority : nil, schedule: schedule))
            if keepsDraft { TaskDraft.clear() }
            await onCreated?(made.id)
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
            if parent == nil, agent == .coding, let repos = chosenProject?.repos, !repos.isEmpty {
                Task { await session.launch(taskId: made.id, projectRepos: repos) }
            } else if parent == nil, agent == .research {
                Task { await session.research(taskId: made.id) }
            } else if parent == nil, agent == .design {
                Task { await session.design(taskId: made.id) }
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
            if keepOpen {
                // The next one: where it goes and the options stay.
                title = ""
                details = ""
                if keepsDraft { TaskDraft.clear() }
                titleFocused = true
            } else {
                close()
            }
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
        }
    }
}

#if os(macOS)
/// The floating New task window has no chrome: its own rounded card (`floatingCard`), like the launcher's. A sheet (a subtask's form) is drawn by the system.
private struct FloatingCard: ViewModifier {
    var floating: Bool

    func body(content: Content) -> some View {
        if floating {
            content.floatingCard()
        } else {
            content.background(Theme.canvas)
        }
    }
}

#endif

#if !os(macOS)
/// An `OptionChip` a size smaller, for the three "when done" switches. Its tap area is taller than it looks.
struct WhenDoneChip: View {
    var title: String
    var icon: String
    var on: Bool
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 4) {
                Lucide(icon, size: 11).foregroundStyle(on ? Theme.accent : Theme.secondary)
                Text(title).lineLimit(1)
            }
            .font(Theme.tiny).foregroundStyle(Theme.primary)
            .padding(.horizontal, 7).frame(minHeight: 24)
            .background(on ? Theme.accent.opacity(0.12) : .clear, in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
            .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(on ? Theme.accent.opacity(0.45) : Theme.divider, lineWidth: 1))
            .padding(.vertical, 6).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(on ? "On" : "Off")
        .accessibilityAddTraits(.isToggle)
    }
}
#endif
