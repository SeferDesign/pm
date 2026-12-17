import SwiftUI

/// Scope a Project, the same page as the web app's: paste a brief, an email or a call transcript (or choose a note), and AI (through pm agent)
/// proposes a project with its milestones and tasks. You edit the proposal, and only when you confirm does pm make the project (or add to one
/// that exists), its milestones, and the tasks, where the project keeps its work (Linear, ClickUp or GitHub).
struct ScopeProjectScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    private enum Phase { case brief, asking, review, creating }
    private static let newProject = 0

    @State private var phase = Phase.brief
    @State private var clients: [Client] = []
    @State private var projects: [Project] = []
    @State private var notes: [PMNote] = []
    @State private var linearConnected = false
    @State private var githubConnected = false

    // The brief.
    @State private var fromNote = false
    @State private var text = ""
    @State private var note = 0
    @State private var client = ""
    @State private var project = Self.newProject
    @State private var notice: String?

    // The proposal, as the drafts you edit, and where the work goes.
    @State private var drafts = ScopeDrafts()
    @State private var place = ""
    @State private var destinations: [TaskDestination]?
    @State private var destination = ""
    @State private var initiatives: [LinearInitiativeAccounts.Item]?
    @State private var teams: [LinearLocation]?
    @State private var team = ""
    @State private var repo = NewRepoDraft()
    /// The project once it is made: trying again after a task failed adds the rest to it.
    @State private var made: (id: Int, name: String, address: String, destinations: [TaskDestination])?
    @State private var error: String?
    @State private var asking: Task<Void, Never>?

    /// Starts on the review with a proposal already read (for the snapshot test), and asks the server for nothing.
    private let preview: Bool

    init(preview drafts: ScopeDrafts? = nil) {
        preview = drafts != nil
        if let drafts {
            _phase = State(initialValue: .review)
            _drafts = State(initialValue: drafts)
            _githubConnected = State(initialValue: true)
            _place = State(initialValue: "github")
        }
    }

    private var chosenClient: Client? { clients.first { $0.slug == client } }
    private var existing: Project? { project == Self.newProject ? nil : projects.first { $0.id == project } }
    private var clientProjects: [Project] { projects.filter { $0.clientSlug == client && $0.status != "done" } }
    private var siblings: [Project] { clientProjects.filter(\.hasPlace) }
    private var reviewing: Bool { phase == .review || phase == .creating }
    private var busy: Bool { phase == .creating }

    var body: some View {
        VStack(spacing: 0) {
            PageTitle("Scope a Project")
            Hairline()
            switch phase {
            case .brief, .asking: briefForm
            case .review, .creating: review
            }
        }
        .task { await load() }
        .onChange(of: client) { project = Self.newProject }
        .onChange(of: fromNote) { notice = nil }
        .onDisappear { asking?.cancel() }
    }

    // MARK: The brief

    private var briefForm: some View {
        Form {
            Section {
                Picker("What do you have?", selection: $fromNote) {
                    Text("Text to paste").tag(false)
                    Text("A note").tag(true)
                }
                .pickerStyle(.segmented).disabled(phase == .asking)
                if fromNote {
                    LabeledContent("Note") {
                        RichMenuPicker(selection: $note, options: notes.map { .init($0.id, $0.title, detail: $0.client?.name, mark: .symbol("notebook-pen")) },
                                       placeholder: notes.isEmpty ? "No notes yet" : "Choose a note…")
                            .disabled(notes.isEmpty || phase == .asking)
                    }
                } else {
                    TextEditor(text: $text)
                        .font(Theme.body).scrollContentBackground(.hidden).frame(minHeight: 200)
                        .overlay(alignment: .topLeading) {
                            if text.isEmpty { Text("Paste a brief, an email or a call transcript…").font(Theme.body).foregroundStyle(Theme.tertiary).padding(.top, 8).padding(.leading, 5).allowsHitTesting(false) }
                        }
                        .disabled(phase == .asking)
                }
            } footer: {
                Text(fromNote ? "One of your pm notes, such as a recorded call." : "A brief, an email, or a call transcript: up to 100,000 characters, about an hour of a call.")
            }
            Section {
                LabeledContent("Client") {
                    RichMenuPicker(selection: $client, options: clients.map { .init($0.slug, $0.name, mark: .color(Color(hex: $0.color))) }, placeholder: "Choose a client…")
                        .disabled(phase == .asking)
                }
                LabeledContent("Project") {
                    RichMenuPicker(selection: $project, options: [.init(Self.newProject, "A new project", mark: .symbol("plus"))]
                        + clientProjects.map { .init($0.id, $0.name, mark: .color(Color(hex: $0.clientColor))) })
                        .disabled(client.isEmpty || phase == .asking)
                }
            } footer: {
                Text("AI reads it through pm agent on your Mac and proposes the project. You review and edit that before anything is created.")
            }
            Section {
                if phase == .asking { HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Asking AI through pm agent on your Mac…").font(Theme.small).foregroundStyle(Theme.secondary) } }
                if let notice { Text(notice).font(Theme.small).foregroundStyle(Theme.danger).textSelection(.enabled) }
                Button { asking = Task { await ask() } } label: { Label(phase == .asking ? "Asking…" : "Propose a project", icon: "sparkles") }
                    .buttonStyle(.prominent).disabled(!canAsk).keyboardShortcut(.defaultAction)
            }
        }
        .pageForm()
    }

    private var canAsk: Bool {
        phase == .brief && !client.isEmpty && (fromNote ? note != 0 : !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    }

    // MARK: The proposal

    private var review: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Label("This is AI's proposal for \(chosenClient?.name ?? "the client"). Edit it, untick what you do not want, and nothing is created until you press the button at the bottom.", icon: "ruler")
                    .font(Theme.small).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
                    .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.hover, in: RoundedRectangle(cornerRadius: 8))
                    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.divider, lineWidth: 1))
                projectCard
                milestonesCard
                tasksSection
                if let error { Label(error, icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.danger).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
            }
            .padding(16)
            .frame(maxWidth: 760, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(Theme.canvas)
        .safeAreaInset(edge: .bottom, spacing: 0) { createBar }
        .task(id: placeProject) { await loadDestinations() }
        .task(id: place) { await loadTeams() }
        .onChange(of: placeOptions.map(\.value)) { _, values in
            if !reviewing || existing != nil || made != nil { return }
            if !values.contains(place) { place = values.first ?? "" }
        }
        .onChange(of: offeredTeams?.map(\.key)) { _, keys in
            if let keys, keys.count == 1 { team = keys[0] } else if let keys, !keys.contains(team) { team = "" }
        }
    }

    private func card<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.primary)
            content()
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.raised, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.divider, lineWidth: 1))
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
                    Text("\(made.name) was made. Fix what went wrong, and add the rest of its tasks.").font(Theme.body)
                    placeFields
                }
            } else if let existing {
                card("Adding to \(existing.name)") { placeFields }
            } else {
                card("New project") {
                    field("Name") { TextField("Name", text: $drafts.name).textFieldStyle(.roundedBorder).disabled(busy) }
                    field("Description (optional)") { TextField("What the project is for…", text: $drafts.details, axis: .vertical).lineLimit(2...5).textFieldStyle(.roundedBorder).disabled(busy) }
                    HStack(spacing: 10) {
                        Toggle("Target date", isOn: $drafts.hasTarget).toggleStyle(.switch).fixedSize().disabled(busy)
                        if drafts.hasTarget { DatePicker("Target date", selection: $drafts.target, displayedComponents: .date).labelsHidden().disabled(busy) }
                    }
                    field("Where its tasks live") {
                        if placeOptions.isEmpty {
                            Text("There is nowhere to make tasks yet: connect Linear or GitHub in the web app, under Connections, Accounts, or add a project for \(chosenClient?.name ?? "the client") that has a repository or task list.")
                                .font(Theme.small).foregroundStyle(Theme.danger)
                        } else {
                            RichMenuPicker(selection: $place, options: placeOptions).disabled(busy)
                        }
                        if place == "linear" {
                            RichMenuPicker(selection: $team, options: (offeredTeams ?? []).map { .init($0.key, $0.name, detail: $0.id + (teamAccounts > 1 ? " · \($0.account ?? "")" : ""), mark: .source("linear")) },
                                           placeholder: offeredTeams == nil ? "Loading…" : "Choose a Linear team…").disabled(offeredTeams == nil || busy)
                            Text("The Linear team the new project belongs to. It is made in the client's initiative.").font(Theme.small).foregroundStyle(Theme.secondary)
                        }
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
                Text(existing != nil || made != nil ? "This project has no GitHub repository, ClickUp list or Linear team to make tasks in yet. Connect one in its settings." : "That project has nowhere to make tasks.")
                    .font(Theme.small).foregroundStyle(Theme.danger)
            } else if destinations.count == 1 {
                Label("Tasks are made in \(destinations[0].place)", source: destinations[0].source).font(Theme.small).foregroundStyle(Theme.secondary)
            } else {
                field("Make the tasks in") {
                    RichMenuPicker(selection: $destination, options: destinations.map { .init($0.key, $0.place, detail: $0.kindLabel, mark: .source($0.source)) }).disabled(busy)
                }
            }
        } else {
            HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Loading where its tasks go…").font(Theme.small).foregroundStyle(Theme.secondary) }
        }
    }

    private var milestonesCard: some View {
        card("Milestones · \(drafts.keptMilestones.count)") {
            if drafts.milestones.isEmpty {
                Text("No milestones proposed.").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            ForEach($drafts.milestones) { $mark in
                HStack(spacing: 8) {
                    includeButton($mark.include, what: "this milestone")
                    Lucide("flag", size: 13).foregroundStyle(Theme.secondary)
                    TextField("Milestone", text: $mark.name).textFieldStyle(.roundedBorder).disabled(!mark.include || busy)
                    DatePicker("Date", selection: $mark.date, displayedComponents: .date).labelsHidden().disabled(!mark.include || busy)
                }
                .opacity(mark.include ? 1 : 0.6)
            }
            Text("Milestones are kept in pm, on the project's timeline.").font(Theme.small).foregroundStyle(Theme.secondary)
        }
    }

    private func includeButton(_ on: Binding<Bool>, what: String) -> some View {
        Button { on.wrappedValue.toggle() } label: { Lucide(on.wrappedValue ? "circle-check" : "circle", size: 16).foregroundStyle(on.wrappedValue ? Theme.accent : Theme.tertiary) }
            .buttonStyle(.plain).accessibilityLabel("Create \(what)").accessibilityValue(on.wrappedValue ? "On" : "Off").accessibilityAddTraits(.isToggle)
    }

    private var tasksSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Tasks · \(drafts.summary)").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.primary)
            if !dueAllowed { Text("GitHub issues have no due date, so the dates are not used.").font(Theme.small).foregroundStyle(Theme.secondary) }
            ForEach(drafts.groups, id: \.milestone?.id) { group in
                VStack(alignment: .leading, spacing: 8) {
                    Label(group.milestone.map { "\($0.name) · \(Day.string($0.date))" } ?? "No milestone", icon: "flag").font(Theme.small).foregroundStyle(Theme.secondary).padding(.top, 4)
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
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                includeButton(draft.include, what: "this task")
                TextField("Title", text: draft.title).textFieldStyle(.plain).font(.system(size: 14, weight: .medium)).disabled(!on || busy)
                if on { PreviewEye(on: draft.preview) }
            }
            if on {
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
        .background(Theme.hover.opacity(on ? 1 : 0.5), in: RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.divider, lineWidth: 1))
        .opacity(on ? 1 : 0.7)
    }

    private var createBar: some View {
        VStack(spacing: 0) {
            Hairline()
            HStack(spacing: 8) {
                Button("Start over") { startOver() }.buttonStyle(.quiet).disabled(busy)
                Spacer()
                Button { Task { await create() } } label: { Label(createLabel, icon: "plus") }
                    .buttonStyle(.prominent).disabled(!canCreate).keyboardShortcut(.defaultAction)
            }
            .padding(.horizontal, 12).padding(.vertical, 8)
        }
        .background(Theme.canvas)
    }

    // MARK: Where the work goes

    private var placeOptions: [RichMenuPicker<String>.Option] {
        var list: [RichMenuPicker<String>.Option] = []
        if chosenClient?.linearInitiative?.id != nil, linearConnected { list.append(.init("linear", "A new Linear project", detail: chosenClient?.linearInitiative?.name, mark: .source("linear"))) }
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

    /// The project goes in the initiative's own Linear account, so only that account's teams are offered.
    private var offeredTeams: [LinearLocation]? {
        guard let teams, let initiatives else { return nil }
        let account = initiatives.first { $0.id == chosenClient?.linearInitiative?.id }?.accountId
        return teams.filter { account == nil || $0.accountId == account }
    }
    private var teamAccounts: Int { Set((offeredTeams ?? []).map { $0.account ?? "" }).count }
    private var chosenTeam: LinearLocation? { offeredTeams?.first { $0.key == team } }

    /// GitHub issues have no due date.
    private var dueAllowed: Bool {
        let source = placeProject != nil ? chosenPlace?.source : place == "linear" ? "linear" : place == "github" ? "github" : nil
        return source.map { $0 != "github" } ?? true
    }

    private var placeReady: Bool {
        if made != nil || existing != nil { return chosenPlace != nil }
        switch place {
        case "linear": return chosenTeam != nil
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
        linearConnected = found?.sources.linear ?? false
        githubConnected = found?.sources.github ?? false
        async let loadedClients = try? session.get("/clients") as [Client]
        async let loadedProjects = try? session.get("/projects") as [Project]
        async let loadedNotes = try? session.get("/notes/pm") as [PMNote]
        clients = await loadedClients ?? []
        projects = await loadedProjects ?? []
        notes = await loadedNotes ?? []
        // Asked for from a project, a note or Onboard Client.
        if let request = router.scopeRequest {
            router.scopeRequest = nil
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
                    notice = "AI found no tasks or milestones in that. Try more detail, or a different text."
                    phase = .brief
                    return
                }
                drafts = ScopeDrafts(proposal)
                made = nil
                error = nil
                place = ""
                phase = .review
                return
            }
            notice = "AI did not answer within four minutes. Is pm agent running?"
            phase = .brief
        } catch is CancellationError {
            phase = .brief
        } catch {
            notice = error.localizedDescription
            phase = .brief
        }
    }

    private func startOver() {
        phase = .brief
        drafts = ScopeDrafts()
        made = nil
        error = nil
        destinations = nil
        place = ""
    }

    private func loadDestinations() async {
        destinations = nil
        destination = ""
        guard reviewing, let id = placeProject else { return }
        do {
            let found: TaskDestinations = try await session.get("/projects/\(id)/destinations")
            destinations = found.destinations
            destination = found.destinations.first?.key ?? ""
            if found.destinations.isEmpty, let problem = found.problems?.first { error = problem }
        } catch {
            destinations = []
            self.error = error.localizedDescription
        }
    }

    private func loadTeams() async {
        guard reviewing, place == "linear", made == nil, existing == nil else { return }
        do {
            if initiatives == nil {
                let found: LinearInitiativeAccounts? = try? await session.get("/accounts/linear/initiatives")
                initiatives = found?.initiatives ?? []
            }
            if teams == nil {
                let found: LinearLocations = try await session.get("/accounts/linear/locations")
                teams = found.locations.filter { $0.kind == "team" }
                if teams?.isEmpty == true, let problem = found.problems?.first { error = problem }
            }
        } catch {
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
                    case "linear": placeBody = .init(kind: "linear", team: chosenTeam?.id, account: chosenTeam?.accountId)
                    case "github": placeBody = .init(kind: "github", repo: repo.request(for: name))
                    default: placeBody = .init(kind: "same_as", project: Int(place.dropFirst(5)))
                    }
                    let details = drafts.details.trimmingCharacters(in: .whitespacesAndNewlines)
                    body.new = .init(name: name, description: details.isEmpty ? nil : details, targetDate: drafts.hasTarget ? Day.string(drafts.target) : nil, place: placeBody)
                }
                let result: ScopedProject = try await session.client().send("POST", "/workflows/scope/project", body: body)
                if result.destinations.isEmpty {
                    throw ScopeFailure(message: result.problems?.first ?? "\(result.project.name) has nowhere to make tasks yet. Connect GitHub, ClickUp or Linear in its settings")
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
    /// Whether tasks can be made in it: it follows a repository, a ClickUp list or a Linear team or project.
    var hasPlace: Bool { githubRepo != nil || !(githubRepos ?? []).isEmpty || !(clickupTargets ?? []).isEmpty || !(linearTargets ?? []).isEmpty }
    /// The source of its first place, for the logo (Linear, then ClickUp, then GitHub, as tasks are made).
    var firstSource: String { !(linearTargets ?? []).isEmpty ? "linear" : !(clickupTargets ?? []).isEmpty ? "clickup" : "github" }
}
