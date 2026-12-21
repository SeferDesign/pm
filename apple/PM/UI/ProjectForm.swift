import SwiftUI

/// Creating and editing a project: its client, where its code is, which tasks it reads, and how work on it starts. The same form
/// as the web app's, on the Mac, iPhone and iPad. `editing` is nil for a new project.
struct ProjectFormView: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    var editing: Project?
    var onSaved: (Project) -> Void = { _ in }

    @State private var draft: ProjectDraft
    @State private var clients: [Client] = []
    @State private var accounts: [Account] = []
    /// Sources added in this form that have nothing in them yet (the ones the project reads from already show without being added).
    @State private var added: Set<String> = []
    @State private var saving = false
    @State private var error: String?

    /// `seed` starts a new project with values already filled in (the Linear project it follows).
    init(editing: Project? = nil, clientId: Int? = nil, seed: ProjectDraft? = nil, onSaved: @escaping (Project) -> Void = { _ in }) {
        self.editing = editing
        self.onSaved = onSaved
        _draft = State(initialValue: editing.map(ProjectDraft.init) ?? seed ?? ProjectDraft(clientId: clientId))
    }

    private var creating: Bool { editing == nil }

    var body: some View {
        #if os(macOS)
        VStack(spacing: 0) {
            form
            Hairline()
            HStack {
                if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).lineLimit(2) }
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.cancel)
                Button(saving ? "Saving…" : creating ? "Add project" : "Save") { Task { await save() } }
                    .keyboardShortcut(.defaultAction).buttonStyle(.prominent).disabled(saving || !draft.isValid(creating: creating))
            }
            .padding(12)
        }
        .frame(width: 560, height: 720)
        #else
        NavigationStack {
            form
                .navigationTitle(creating ? "Add project" : "Edit project").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(saving ? "Saving…" : "Save") { Task { await save() } }.disabled(saving || !draft.isValid(creating: creating))
                    }
                }
        }
        #endif
    }

    private var form: some View {
        Form {
            Section {
                if creating {
                    LabeledContent("Client") {
                        RichMenuPicker(selection: $draft.clientId, options: clients.map { .init(Int?.some($0.id), $0.name, mark: .color(Color(hex: $0.color))) })
                    }
                } else if let client = editing?.clientName {
                    LabeledContent("Client", value: client)
                }
                TextField("Name", text: $draft.name)
                TextField("Description", text: $draft.description, axis: .vertical).lineLimit(1...4)
                TextField("Task key", text: $draft.taskKey, prompt: Text("Made from the name, e.g. SDC")).autocorrectionDisabled()
                    .help("The letters tasks made in pm are numbered with: SDC-1, SDC-2…")
                    .onChange(of: draft.taskKey) { _, key in
                        let cleaned = String(key.uppercased().filter { $0.isLetter || $0.isNumber }.prefix(10))
                        if cleaned != key { draft.taskKey = cleaned }
                    }
                LabeledContent("Status") {
                    RichMenuPicker(selection: $draft.status, options: ProjectDraft.statuses.map { .init($0, $0.capitalized, mark: .color($0 == "active" ? Theme.success : $0 == "paused" ? .orange : Theme.tertiary)) })
                }
            } header: { Text("General") }

            Section {
                TargetDateField(day: $draft.targetDate, project: editing)
                if let editing { MilestonesField(project: editing) }
                else { Text("Milestones can be added once the project is saved.").font(Theme.small).foregroundStyle(Theme.secondary) }
            } header: { Text("Timeline") } footer: {
                Text("When the project is due and the dates along the way, drawn on its page and its client's. Only dates: pm does not judge whether it is on track. A date set here wins over the one Linear gives a project. Milestones are kept in pm only; nothing is written to GitHub or Linear.")
            }

            Section {
                FoldersField(folders: $draft.repos)
                LabeledContent("Coding agent app") { RichMenuPicker(selection: $draft.agentApp, options: AgentApp.options(first: .init("", "Default (chosen in Settings)", mark: .symbol("user-round")))) }
                LabeledContent("Research agent app") { RichMenuPicker(selection: $draft.researchApp, options: AgentApp.researchOptions(first: .init("", "Default (chosen in Settings)", mark: .symbol("user-round")))) }
                LabeledContent("Pull requests") {
                    RichMenuPicker(selection: $draft.pullRequest, options: ProjectDraft.PullRequest.allCases.map { .init($0, $0.title, mark: .symbol($0.icon)) })
                }
                Toggle("Merge when done", isOn: $draft.autoMerge)
                Toggle("Move to In Review when merged", isOn: Binding(get: { draft.reviewOnMerge && !draft.finishOnMerge }, set: { draft.reviewOnMerge = $0 }))
                    .disabled(!draft.autoMerge || draft.finishOnMerge)
                Toggle("Mark the task done when merged", isOn: $draft.finishOnMerge).disabled(!draft.autoMerge)
                TextField("Standing instructions for the AI", text: $draft.instructions, axis: .vertical).lineLimit(2...8)
                LabeledContent("Base branch") { textField("origin's default", $draft.baseBranch) }
                LabeledContent("T3 Code provider") { textField("T3's default", $draft.agentProvider) }
                LabeledContent("T3 Code model") { textField("T3's default", $draft.agentModel) }
            } header: { Text("Code and agents") } footer: {
                Text("The folders are on the Mac `pm agent` runs on: where it starts agents and opens the editor. With more than one, starting work asks which. Start Agent runs in the coding agent app (Claude Code and Codex start in a terminal tab); Research with AI runs in the research agent app. The instructions are added to every prompt for this project. Leave the T3 Code provider and model blank to use T3's default. Merge when done is off unless turned on: an agent with nothing more to ask you waits for the pull request's checks to pass and merges it, or merges into the default branch when no pull request is opened; you can change it for one task when you make it. Move to In Review when merged then moves the task to In Review in pm, or to its In Review status at Linear, ClickUp or Jira (when the team or list has one) once its pull request is merged; GitHub issues have no statuses, so nothing changes there. Mark the task done when merged is off unless turned on too, and takes the place of In Review: once the pull request is merged the task is marked done at its source (a GitHub issue is closed), and it stays on Needs Me under Merged, to wrap up, where you record what shipped and tell the client.")
            }

            Section {
                if !shown.isEmpty { Toggle("Only tasks assigned to me", isOn: $draft.assignedOnly) }
                if shown.isEmpty { Text("No task sources yet: this project reads no tasks until you add one.").font(Theme.small).foregroundStyle(Theme.secondary) }
                if !hidden.isEmpty {
                    Menu {
                        ForEach(hidden, id: \.self) { source in
                            Button { added.insert(source) } label: { Label(TaskSource.name(source), source: source) }
                        }
                    } label: { Label("Add a source", icon: "plus") }
                }
            } header: { Text("Task sources") } footer: {
                Text(shown.isEmpty ? "Where this project reads its tasks from." : "Where this project reads its tasks from, below. The setting applies to all of them.")
            }
            if let editing { MoveToPmSection(project: editing) { await takeUpMove(of: editing) } }
            if shown.contains("github") {
                Section {
                    GithubReposField(repos: $draft.githubRepos, projectName: draft.name)
                    AccountPicker(provider: "github", label: "GitHub", accounts: accounts, selection: $draft.githubAccountId)
                    removeButton("github")
                } header: { sourceHeader("github", "GitHub") }
            }
            if shown.contains("clickup") {
                Section {
                    PlacesField(source: "clickup", title: "Lists, folders and spaces", prompt: "Search ClickUp, or paste a link", places: $draft.clickup)
                    AccountPicker(provider: "clickup", label: "ClickUp", accounts: accounts, selection: $draft.clickupAccountId)
                    removeButton("clickup")
                } header: { sourceHeader("clickup", "ClickUp") } footer: {
                    Text("A folder or space includes every list in it.")
                }
            }
            if shown.contains("linear") {
                Section {
                    PlacesField(source: "linear", title: "Teams and projects", prompt: "Search Linear, or type a team key (ENG)", places: $draft.linear)
                    AccountPicker(provider: "linear", label: "Linear", accounts: accounts, selection: $draft.linearAccountId)
                    removeButton("linear")
                } header: { sourceHeader("linear", "Linear") }
            }
            if shown.contains("jira") {
                Section {
                    PlacesField(source: "jira", title: "Projects", prompt: "Search Jira, or type a project key (WEB)", places: $draft.jira)
                    AccountPicker(provider: "jira", label: "Jira", accounts: accounts, selection: $draft.jiraAccountId)
                    removeButton("jira")
                } header: { sourceHeader("jira", "Jira") }
            }
            if shown.contains("bitbucket") {
                Section {
                    GithubReposField(source: "bitbucket", repos: $draft.bitbucketRepos)
                    AccountPicker(provider: "bitbucket", label: "Bitbucket", accounts: accounts, selection: $draft.bitbucketAccountId)
                    removeButton("bitbucket")
                } header: { sourceHeader("bitbucket", "Bitbucket") } footer: {
                    Text("pm reads the open pull requests and issues of each repository (a repository with its issue tracker off has only pull requests). It never writes to Bitbucket.")
                }
            }
            #if !os(macOS)
            if let error { Section { Text(error).font(Theme.small).foregroundStyle(Theme.danger) } }
            #endif
        }
        .formStyle(.grouped)
        .task { if creating { clients = ((try? await session.get("/clients")) as [Client]?) ?? [] } }
        .task { accounts = ((try? await session.get("/accounts")) as Accounts?)?.accounts ?? [] }
    }

    /// A short typed value beside its title, such as a branch name.
    private func textField(_ placeholder: String, _ text: Binding<String>) -> some View {
        TextField("", text: text, prompt: Text(placeholder)).labelsHidden().multilineTextAlignment(.trailing)
            .autocorrectionDisabled().textInputAutocapitalizationNever()
    }

    /// The sources the project reads from: any with a place followed or an account chosen, and the ones added in this form.
    private var shown: [String] { TaskSource.all.filter { draft.reads(from: $0) || added.contains($0) } }
    private var hidden: [String] { TaskSource.all.filter { !shown.contains($0) } }

    private func removeButton(_ source: String) -> some View {
        Button(role: .destructive) { draft.clear(source); added.remove(source) } label: { Label("Remove \(TaskSource.name(source))", icon: "x") }
            .buttonStyle(.plain).foregroundStyle(Theme.danger)
    }

    private func sourceHeader(_ source: String, _ name: String) -> some View {
        HStack(spacing: 6) { SourceLogo(source: source, size: 13); Text(name) }
    }

    /// After a project is moved to pm (or the move is undone) its Linear places and task key change at the server. The form takes them up, so a later Save does not send the old ones back (and the project follow Linear again while its tasks are pm's).
    private func takeUpMove(of project: Project) async {
        guard let fresh: ProjectDetail = try? await session.get("/projects/\(project.id)") else { return }
        let current = ProjectDraft(fresh.project)
        draft.linear = current.linear
        draft.linearAccountId = current.linearAccountId
        draft.taskKey = current.taskKey
    }

    private func save() async {
        saving = true
        error = nil
        defer { saving = false }
        do {
            let project: Project = try await session.client().send(creating ? "POST" : "PATCH", creating ? "/projects" : "/projects/\(editing?.id ?? 0)", body: draft.body(creating: creating))
            session.didChangeData()
            onSaved(project)
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
