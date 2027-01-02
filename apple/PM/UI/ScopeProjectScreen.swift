import SwiftUI
import SeferUI
import SeferBrand
import UniformTypeIdentifiers

/// Scope a Project, the same page as the web app's: paste a brief, an email or a call transcript (or choose a note), and AI (through the Mac helper)
/// proposes a project with its milestones and tasks. You edit the proposal, and only when you confirm does pm make the project (or add to one
/// that exists), its milestones, and the tasks, where the project keeps its work (pm itself, by default, or GitHub, or the same place as another
/// project of the client).
struct ScopeProjectScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    private typealias Phase = ScopeStore.Phase
    private static let newProject = ScopeStore.newProject

    @State private var clients: [Client] = []
    @State private var projects: [Project] = []
    @State private var notes: [PMNote] = []
    @State private var githubConnected = false
    @State private var destinations: [TaskDestination]?
    /// The tasks whose description is open.
    @State private var opened: Set<Int> = []
    @State private var choosingFile = false

    /// Starts on the review with a proposal already read (for the snapshot test), and asks the server for nothing.
    @State private var sample: ScopeStore?
    private let preview: Bool

    init(preview drafts: ScopeDrafts? = nil) {
        preview = drafts != nil
        if let drafts {
            let sample = ScopeStore()
            sample.phase = .review
            sample.drafts = drafts
            sample.place = "github"
            _sample = State(initialValue: sample)
            _githubConnected = State(initialValue: true)
        }
    }

    /// The session's, so leaving the page loses nothing.
    private var store: ScopeStore { sample ?? session.scope }
    private func bind<Value>(_ path: ReferenceWritableKeyPath<ScopeStore, Value>) -> Binding<Value> {
        let store = store
        return Binding(get: { store[keyPath: path] }, set: { store[keyPath: path] = $0 })
    }

    private var phase: Phase { get { store.phase } nonmutating set { store.phase = newValue } }
    private var fromNote: Bool { get { store.fromNote } nonmutating set { store.fromNote = newValue } }
    private var text: String { get { store.text } nonmutating set { store.text = newValue } }
    private var note: Int { get { store.note } nonmutating set { store.note = newValue } }
    private var client: String {
        get { store.client }
        // Another client: its projects start again from a new one.
        nonmutating set { if store.client != newValue { store.client = newValue; store.project = Self.newProject } }
    }
    private var project: Int { get { store.project } nonmutating set { store.project = newValue } }
    private var notice: String? { get { store.notice } nonmutating set { store.notice = newValue } }
    private var drafts: ScopeDrafts { get { store.drafts } nonmutating set { store.drafts = newValue } }
    private var place: String { get { store.place } nonmutating set { store.place = newValue } }
    private var destination: String { get { store.destination } nonmutating set { store.destination = newValue } }
    private var repo: NewRepoDraft { store.repo }
    private var made: (id: Int, name: String, address: String, destinations: [TaskDestination])? { get { store.made } nonmutating set { store.made = newValue } }
    private var error: String? { get { store.error } nonmutating set { store.error = newValue } }

    private var existing: Project? { project == Self.newProject ? nil : projects.first { $0.id == project } }
    private var clientProjects: [Project] { projects.filter { $0.clientSlug == client && $0.status != "done" } }
    private var siblings: [Project] { clientProjects.filter(\.hasPlace) }
    private var reviewing: Bool { phase == .review || phase == .creating }
    private var busy: Bool { phase == .creating }

    var body: some View {
        VStack(spacing: 0) {
            PageTitle("Scope a Project")
            HeaderRule()
            switch phase {
            case .brief, .asking: briefForm
            case .review, .creating: review
            }
        }
        .environment(\.brandHeaderWidth, BrandLayout.formWidth)
        .task { await load() }
        .onChange(of: fromNote) { notice = nil }
        .onAppear { store.visible = true }
        .onDisappear { store.visible = false }
        .fileImporter(isPresented: $choosingFile, allowedContentTypes: [.pdf, .plainText, .emailMessage, .text], allowsMultipleSelection: true) { result in
            if case .success(let urls) = result { text = BriefFile.adding(urls, to: text) }
        }
    }

    // MARK: The brief

    private var briefForm: some View {
        Form {
            Section {
                Picker("Source", selection: bind(\.fromNote)) {
                    Text("Paste").tag(false)
                    Text("Note").tag(true)
                }
                .pickerStyle(.segmented).labelsHidden().disabled(phase == .asking)
                if fromNote {
                    LabeledContent("Note") {
                        RichMenuPicker(selection: bind(\.note), options: notes.map { .init($0.id, $0.title, detail: $0.client?.name, mark: .symbol("notebook-pen")) },
                                       placeholder: notes.isEmpty ? "No notes yet" : "Choose a note…")
                            .disabled(notes.isEmpty || phase == .asking)
                    }
                } else {
                    TextEditor(text: bind(\.text))
                        .font(Theme.input).scrollContentBackground(.hidden).frame(minHeight: 200)
                        .overlay(alignment: .topLeading) {
                            if text.isEmpty { Text("Paste a brief, an email or a call transcript…").font(Theme.body).foregroundStyle(Theme.tertiary).padding(.top, 8).padding(.leading, 5).allowsHitTesting(false) }
                        }
                        .disabled(phase == .asking)
                        .accessibilityLabel("Text to scope")
                        .dropsFiles { urls in if phase == .brief { text = BriefFile.adding(urls, to: text) } }
                    Button("Add file", icon: "paperclip") { choosingFile = true }.buttonStyle(.quiet).disabled(phase == .asking)
                }
            } footer: {
                if tooLong { Text("Over 100,000 characters").foregroundStyle(Theme.danger) }
            }
            Section {
                LabeledContent("Client") {
                    RichMenuPicker(selection: Binding(get: { client }, set: { client = $0 }), options: clients.map { .init($0.slug, $0.name, mark: .color(Color(hex: $0.color))) }, placeholder: "Choose a client…")
                        .disabled(phase == .asking)
                }
                LabeledContent("Project") {
                    RichMenuPicker(selection: bind(\.project), options: [.init(Self.newProject, "A new project", mark: .symbol("plus"))]
                        + clientProjects.map { .init($0.id, $0.name, mark: .color(Color(hex: $0.clientColor))) })
                        .disabled(client.isEmpty || phase == .asking)
                }
            } footer: {
                VStack(alignment: .leading, spacing: 8) {
                    if phase == .asking { HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Asking AI…").font(Theme.small).foregroundStyle(Theme.secondary) } }
                    if let notice { Text(notice).font(Theme.small).foregroundStyle(Theme.danger).textSelection(.enabled) }
                    Button { store.asking = Task { await ask() } } label: { Label(phase == .asking ? "Asking…" : "Propose a project", icon: "wand") }
                        .buttonStyle(.prominent).disabled(!canAsk).keyboardShortcut(.return, modifiers: .command)
                }
                .padding(.top, 8)
            }
        }
        .pageForm()
    }

    private var tooLong: Bool { !fromNote && text.count > 100_000 }

    private var canAsk: Bool {
        phase == .brief && !tooLong && !client.isEmpty && (fromNote ? note != 0 : !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    }

    // MARK: The proposal

    private var review: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                projectCard
                milestonesCard
                tasksSection
                if let error { Label(error, icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.danger).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
            }
            .padding(.horizontal, 24).padding(.vertical, 16)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
            .scrollColumn(BrandLayout.formWidth, inset: 24)
        .background(Theme.canvas)
        .safeAreaInset(edge: .bottom, spacing: 0) { createBar }
        .task(id: placeProject) { await loadDestinations() }
        .onChange(of: placeOptions.map(\.value)) { _, values in
            if !reviewing || existing != nil || made != nil { return }
            if !values.contains(place) { place = values.first ?? "" }
        }
    }

    private func card<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(BrandFont.sized(13, .footnote, weight: .semibold)).foregroundStyle(Theme.primary)
            content()
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.raised, in: RoundedRectangle(cornerRadius: Theme.radius))
        .overlay(RoundedRectangle(cornerRadius: Theme.radius).strokeBorder(Theme.divider, lineWidth: 1))
    }

    private func field<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(Theme.small).foregroundStyle(Theme.secondary)
            content()
        }
    }

    private var projectCard: some View {
        Group {
            if let made {
                card("Project") {
                    Text("\(made.name) was made. Fix the problem, then add the remaining tasks.").font(Theme.body)
                    placeFields
                }
            } else if let existing {
                card("Adding to \(existing.name)") { placeFields }
            } else {
                card("New project") {
                    field("Name") { TextField("Name", text: bind(\.drafts.name)).textFieldStyle(.roundedBorder).disabled(busy) }
                    field("Description (optional)") { TextField("What the project is for…", text: bind(\.drafts.details), axis: .vertical).lineLimit(2...5).textFieldStyle(.roundedBorder).disabled(busy) }
                    HStack(spacing: 10) {
                        Toggle("Target date", isOn: bind(\.drafts.hasTarget)).toggleStyle(.switch).fixedSize().disabled(busy)
                        if drafts.hasTarget { DatePicker("Target date", selection: bind(\.drafts.target), displayedComponents: .date).labelsHidden().disabled(busy) }
                    }
                    field("Where its tasks live") {
                        RichMenuPicker(selection: bind(\.place), options: placeOptions).disabled(busy)
                        if place == "github" { Form { NewRepoFields(draft: repo, project: drafts.name.trimmingCharacters(in: .whitespaces)) }.pageForm().frame(minHeight: 180).scrollDisabled(true) }
                        if place.hasPrefix("same:") { placeFields }
                    }
                }
            }
        }
    }

    /// "Make the tasks in": the places of the project the tasks go to, one line when there is one.
    @ViewBuilder private var placeFields: some View {
        if let destinations {
            if destinations.isEmpty {
                Text(existing != nil || made != nil ? "This project has nowhere to make tasks yet. Connect a source in its settings." : "That project has nowhere to make tasks.")
                    .font(Theme.small).foregroundStyle(Theme.danger)
            } else if destinations.count == 1 {
                Label("Tasks are made in \(destinations[0].place)", source: destinations[0].source).font(Theme.small).foregroundStyle(Theme.secondary)
            } else {
                field("Make the tasks in") {
                    RichMenuPicker(selection: bind(\.destination), options: destinations.map { .init($0.key, $0.place, detail: $0.kindLabel, mark: .source($0.source)) }).disabled(busy)
                }
            }
        } else {
            HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Loading where its tasks go…").font(Theme.small).foregroundStyle(Theme.secondary) }
        }
    }

    private var milestonesCard: some View {
        card("Milestones") {
            if drafts.milestones.isEmpty {
                Text("No milestones proposed.").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            ForEach(bind(\.drafts.milestones)) { $mark in
                HStack(spacing: 8) {
                    includeButton($mark.include, what: "this milestone")
                    Lucide("flag", size: 13).foregroundStyle(Theme.secondary)
                    TextField("Milestone", text: $mark.name).textFieldStyle(.roundedBorder).disabled(!mark.include || busy)
                    DatePicker("Date", selection: $mark.date, displayedComponents: .date).labelsHidden().disabled(!mark.include || busy)
                }
                .opacity(mark.include ? 1 : 0.6)
            }
        }
    }

    private func includeButton(_ on: Binding<Bool>, what: String) -> some View {
        Button { on.wrappedValue.toggle() } label: { Lucide(on.wrappedValue ? "circle-check" : "circle", size: 16).foregroundStyle(on.wrappedValue ? Theme.accent : Theme.tertiary) }
            .buttonStyle(.plain).accessibilityLabel("Create \(what)").accessibilityValue(on.wrappedValue ? "On" : "Off").accessibilityAddTraits(.isToggle)
    }

    private var tasksSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Tasks").font(BrandFont.sized(13, .footnote, weight: .semibold)).foregroundStyle(Theme.primary)
            if !dueAllowed { Text("GitHub issues ignore due dates.").font(Theme.small).foregroundStyle(Theme.secondary) }
            ForEach(drafts.groups, id: \.milestone?.id) { group in
                VStack(alignment: .leading, spacing: 8) {
                    Label(group.milestone.map { "\($0.name), \(Day.short(Day.string($0.date)))" } ?? "No milestone", icon: "flag").font(Theme.small).foregroundStyle(Theme.secondary).padding(.top, 4)
                    ForEach(group.tasks, id: \.self) { id in taskCard(taskBinding(id)) }
                }
            }
            if drafts.tasks.isEmpty { Text("No tasks proposed.").font(Theme.small).foregroundStyle(Theme.secondary) }
        }
    }

    private func taskBinding(_ id: Int) -> Binding<ScopeTaskDraft> {
        Binding(
            get: { drafts.tasks.first { $0.id == id } ?? ScopeTaskDraft(id: id, include: false, title: "", body: "", minutes: 0, hasDue: false, due: Date(), milestone: "") },
            set: { value in if let at = drafts.tasks.firstIndex(where: { $0.id == id }) { drafts.tasks[at] = value } })
    }

    #if os(macOS)
    private static let editorShift = CGSize(width: -12, height: -10)
    #else
    private static let editorShift = CGSize(width: -10, height: -9)
    #endif

    private func taskCard(_ draft: Binding<ScopeTaskDraft>) -> some View {
        let on = draft.wrappedValue.include
        let id = draft.wrappedValue.id
        let open = opened.contains(id)
        let toggle = { if open { opened.remove(id) } else { opened.insert(id) } }
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                includeButton(draft.include, what: "this task")
                TextField("Title", text: draft.title).textFieldStyle(.plain).font(Theme.input.weight(.medium)).disabled(!on || busy)
                    // Return opens the description.
                    .onSubmit(toggle)
                if on {
                    if open { PreviewEye(on: draft.preview) }
                    Button(action: toggle) { Lucide(open ? "chevron-up" : "chevron-down", size: 14) }
                        .buttonStyle(.hoverIcon).foregroundStyle(Theme.secondary)
                        .help("Description").accessibilityLabel(open ? "Hide description" : "Show description")
                }
            }
            if on && open {
                Group {
                    if draft.wrappedValue.preview {
                        MarkdownPreview(source: draft.wrappedValue.body)
                    } else {
                        MarkdownTextEditor(text: draft.body, selection: .constant(""), selectionAction: nil)
                            .overlay(alignment: .topLeading) {
                                if draft.wrappedValue.body.isEmpty { Text("Add a description…").font(Theme.body).foregroundStyle(Theme.tertiary).padding(.leading, 21).padding(.top, 14).allowsHitTesting(false) }
                            }
                            .padding(.leading, Self.editorShift.width).padding(.top, Self.editorShift.height)
                    }
                }
                .frame(minHeight: 48, maxHeight: 140)
            }
            if on {
                FlowLayout(spacing: 6) {
                    RichMenuPicker(selection: draft.minutes, options: [.init(0, "No estimate", mark: .symbol("x"))]
                        + EstimateSize.allCases.map { .init($0.minutes, $0.title, detail: Clock.duration($0.minutes), mark: .symbol("clock")) }, placeholder: "Estimate")
                    DueDateChip(hasDue: draft.hasDue, due: draft.due, allowed: dueAllowed)
                    RichMenuPicker(selection: draft.milestone, options: [.init("", "No milestone", mark: .symbol("flag"))]
                        + drafts.keptMilestones.map { .init($0.id, $0.name, detail: Day.string($0.date), mark: .symbol("flag")) }, placeholder: "No milestone")
                }
            }
        }
        .padding(10)
        .background(Theme.hover.opacity(on ? 1 : 0.5), in: RoundedRectangle(cornerRadius: Theme.radiusMedium))
        .overlay(RoundedRectangle(cornerRadius: Theme.radiusMedium).strokeBorder(Theme.divider, lineWidth: 1))
        .opacity(on ? 1 : 0.7)
    }

    private var createBar: some View {
        VStack(spacing: 0) {
            Hairline()
            HStack(spacing: 8) {
                Button("Start over") { discard() }.buttonStyle(.quiet).disabled(busy)
                Spacer()
                Button { Task { await create() } } label: { Label(createLabel, icon: "plus") }
                    .buttonStyle(.prominent).disabled(!canCreate).keyboardShortcut(.return, modifiers: .command)
            }
            .padding(.horizontal, 12).padding(.vertical, 8)
        }
        .background(Theme.canvas)
    }

    // MARK: Where the work goes

    private var placeOptions: [RichMenuPicker<String>.Option] {
        var list: [RichMenuPicker<String>.Option] = []
        list.append(.init("pm", "pm", detail: "Tasks live in pm", mark: .source("pm")))
        for item in siblings { list.append(.init("same:\(item.id)", "Same place as \(item.name)", mark: .source(item.firstSource))) }
        if githubConnected { list.append(.init("github", "A new GitHub repository", mark: .source("github"))) }
        return list
    }

    /// The project whose places the tasks can go to: the one being added to, the one made, or the one whose place a new project shares.
    private var placeProject: Int? {
        if let made { return made.id }
        if let existing { return existing.id }
        return place.hasPrefix("same:") ? Int(place.dropFirst(5)) : nil
    }

    private var chosenPlace: TaskDestination? { destinations?.first { $0.key == destination } }

    /// GitHub issues have no due date.
    private var dueAllowed: Bool {
        let source = placeProject != nil ? chosenPlace?.source : place == "pm" ? "pm" : place == "github" ? "github" : nil
        return source.map { $0 != "github" } ?? true
    }

    private var placeReady: Bool {
        if made != nil || existing != nil { return chosenPlace != nil }
        switch place {
        case "pm": return true
        case "github": return githubConnected && repo.request(for: drafts.name.trimmingCharacters(in: .whitespaces)) != nil
        case let same where same.hasPrefix("same:"): return chosenPlace != nil
        default: return false
        }
    }

    private var canCreate: Bool {
        phase == .review && (made != nil || existing != nil || !drafts.name.trimmingCharacters(in: .whitespaces).isEmpty) && placeReady
            && (!drafts.keptTasks.isEmpty || !drafts.keptMilestones.isEmpty || existing == nil)
    }

    private var createLabel: String {
        let tasks = drafts.keptTasks.count, marks = drafts.keptMilestones.count
        if phase == .creating { return "Creating…" }
        let count = "\(tasks) task\(tasks == 1 ? "" : "s")"
        if let target = made?.name ?? existing?.name { return "Add \(count)\(marks > 0 ? " and \(marks) milestone\(marks == 1 ? "" : "s")" : "") to \(target)" }
        return "Create project" + (tasks > 0 ? " and \(count)" : "")
    }

    // MARK: Loading and asking

    private func load() async {
        if preview { return }
        let found: SessionSources? = try? await session.get("/session")
        githubConnected = found?.sources.github ?? false
        async let loadedClients = try? session.get("/clients") as [Client]
        async let loadedProjects = try? session.get("/projects") as [Project]
        async let loadedNotes = try? session.get("/notes/pm") as [PMNote]
        clients = await loadedClients ?? []
        projects = await loadedProjects ?? []
        notes = await loadedNotes ?? []
        // Asked for from a project, a note or Add client. One with nothing to say comes back to what was there.
        if let request = router.scopeRequest {
            router.scopeRequest = nil
            guard request.client != nil || request.project != nil || request.note != nil, phase != .asking, phase != .creating else { return }
            if phase == .review { discard() }
            if let id = request.note, let picked = notes.first(where: { $0.id == id }) {
                fromNote = true
                note = id
                if let slug = picked.client?.slug { client = slug }
                if let tied = picked.project?.id, projects.contains(where: { $0.id == tied }) { project = tied }
            }
            if let id = request.project, let found = projects.first(where: { $0.id == id }) {
                client = found.clientSlug ?? client
                project = id
            } else if let slug = request.client {
                client = slug
            }
        }
    }

    private func ask() async {
        phase = .asking
        notice = nil
        do {
            let question: ScopeQuestion = try await session.client().send("POST", "/workflows/scope", body: ScopeAskBody(
                text: fromNote ? nil : text, noteId: fromNote ? note : nil, client: client, project: existing?.id))
            for _ in 0..<120 {
                try await Task.sleep(for: .seconds(2))
                let answer: ScopeAnswer = try await session.get("/workflows/scope/\(question.id)")
                guard answer.isFinished else { continue }
                guard answer.status == "done", let proposal = answer.proposal else {
                    notice = answer.message ?? "AI could not answer."
                    phase = .brief
                    return
                }
                if proposal.tasks.isEmpty && proposal.milestones.isEmpty {
                    notice = "No tasks or milestones found. Add more detail."
                    phase = .brief
                    return
                }
                drafts = ScopeDrafts(proposal)
                made = nil
                error = nil
                place = "pm"
                phase = .review
                announce()
                return
            }
            notice = "No answer from AI. Is the Mac helper running?"
            phase = .brief
        } catch is CancellationError {
            phase = .brief
        } catch {
            notice = error.localizedDescription
            phase = .brief
        }
    }

    private func announce() {
        ScopeStore.notify()
        guard !store.visible else { return }
        let router = router
        session.show(.success, "Proposal ready", action: BannerAction(label: "Open") { router.openScope() })
    }

    private func startOver() {
        phase = .brief
        drafts = ScopeDrafts()
        made = nil
        error = nil
        destinations = nil
        place = "pm"
        opened = []
    }

    /// Start over, with the proposal a click away.
    private func discard() {
        let store = store
        // Everything it was for, so Undo cannot put it on whatever was chosen since.
        let kept = (store.drafts, store.made, store.place, store.destination, store.client, store.project, store.fromNote, store.note, store.text)
        startOver()
        session.show(.success, "Discarded the proposal", action: BannerAction(label: "Undo") {
            (store.drafts, store.made, store.place, store.destination, store.client, store.project, store.fromNote, store.note, store.text) = kept
            store.phase = .review
        })
    }

    private func loadDestinations() async {
        destinations = nil
        guard reviewing, let id = placeProject else { return }
        do {
            let found: TaskDestinations = try await session.get("/projects/\(id)/destinations")
            destinations = found.destinations
            // The one chosen stays, also after leaving the page.
            if !found.destinations.contains(where: { $0.key == destination }) { destination = found.destinations.first?.key ?? "" }
            if found.destinations.isEmpty, let problem = found.problems?.first { error = problem }
        } catch {
            destinations = []
            self.error = error.localizedDescription
        }
    }

    // MARK: Creating

    /// Makes the project (once), then the ticked tasks one by one. Tasks already made leave the list, so trying again after a failure does not repeat them.
    private func create() async {
        phase = .creating
        error = nil
        var target = made
        if target == nil {
            do {
                let marks = drafts.keptMilestones.map { ScopeProjectBody.Milestone(name: $0.name.trimmingCharacters(in: .whitespaces), date: Day.string($0.date)) }
                var body = ScopeProjectBody(client: client, project: existing?.id, new: nil, milestones: marks)
                if existing == nil {
                    let name = drafts.name.trimmingCharacters(in: .whitespaces)
                    let placeBody: ScopeProjectBody.Place
                    switch place {
                    case "pm": placeBody = .init(kind: "pm")
                    case "github": placeBody = .init(kind: "github", repo: repo.request(for: name))
                    default: placeBody = .init(kind: "same_as", project: Int(place.dropFirst(5)))
                    }
                    let details = drafts.details.trimmingCharacters(in: .whitespacesAndNewlines)
                    body.new = .init(name: name, description: details.isEmpty ? nil : details, targetDate: drafts.hasTarget ? Day.string(drafts.target) : nil, place: placeBody)
                }
                let result: ScopedProject = try await session.client().send("POST", "/workflows/scope/project", body: body)
                if result.destinations.isEmpty {
                    throw ScopeFailure(message: result.problems?.first ?? "\(result.project.name) has nowhere to make tasks yet. Connect a source in its settings")
                }
                target = (result.project.id, result.project.name, "\(result.project.clientSlug ?? client)/\(result.project.slug)", result.destinations)
                made = target
                session.didChangeData()
            } catch {
                self.error = error.localizedDescription
                phase = .review
                return
            }
        }
        guard let target else { return }
        let there = target.destinations.first { $0.key == destination } ?? target.destinations[0]
        var count = 0
        for draft in drafts.keptTasks {
            let text = draft.body.trimmingCharacters(in: .whitespacesAndNewlines)
            do {
                let _: CreatedTask = try await session.client().send("POST", "/tasks", body: NewTaskBody(
                    project: target.id, title: draft.title.trimmingCharacters(in: .whitespaces), body: text.isEmpty ? nil : text,
                    dueDate: draft.hasDue && there.supportsDueDate ? Day.string(draft.due) : nil,
                    destination: .init(source: there.source, kind: there.kind, id: there.id), assignToMe: true, estimateMinutes: draft.minutes > 0 ? draft.minutes : nil))
                drafts.tasks.removeAll { $0.id == draft.id }
                count += 1
            } catch {
                self.error = "Made \(count) of \(count + drafts.keptTasks.count) tasks. “\(draft.title)”: \(error.localizedDescription)"
                if count > 0 { session.didChangeData() }
                phase = .review
                return
            }
        }
        session.didChangeData()
        session.show(.success, "\(target.name): \(count) task\(count == 1 ? "" : "s") made")
        let address = target.address
        startOver()
        text = ""
        router.open(.project(address))
    }
}

private struct ScopeFailure: LocalizedError {
    var message: String
    var errorDescription: String? { message }
}

private extension Project {
    /// Whether it has a place at a source to share: it follows a repository, a ClickUp list or a Linear team or project.
    var hasPlace: Bool { githubRepo != nil || !(githubRepos ?? []).isEmpty || !(clickupTargets ?? []).isEmpty || !(linearTargets ?? []).isEmpty }
    /// The source of its first place, for the logo (Linear, then ClickUp, then GitHub; pm itself is its own choice above).
    var firstSource: String { !(linearTargets ?? []).isEmpty ? "linear" : !(clickupTargets ?? []).isEmpty ? "clickup" : "github" }
}
