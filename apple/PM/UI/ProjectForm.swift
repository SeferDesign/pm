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
            Divider().overlay(Theme.divider)
            HStack {
                if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).lineLimit(2) }
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.quiet)
                Button(saving ? "Saving…" : creating ? "Create project" : "Save") { Task { await save() } }
                    .keyboardShortcut(.defaultAction).buttonStyle(.prominent).disabled(saving || !draft.isValid(creating: creating))
            }
            .padding(12)
        }
        .frame(width: 540, height: 680)
        #else
        NavigationStack {
            form
                .navigationTitle(creating ? "New project" : "Edit project").navigationBarTitleDisplayMode(.inline)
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
                LabeledContent("Status") {
                    RichMenuPicker(selection: $draft.status, options: ProjectDraft.statuses.map { .init($0, $0.capitalized, mark: .color($0 == "active" ? Theme.success : $0 == "paused" ? .orange : Theme.tertiary)) })
                }
            }
            Section {
                TextField("Folders on your Mac", text: $draft.repos, axis: .vertical).lineLimit(1...6).autocorrectionDisabled().textInputAutocapitalizationNever()
                TextField("Base branch", text: $draft.baseBranch).autocorrectionDisabled().textInputAutocapitalizationNever()
                TextField("GitHub repositories", text: $draft.githubRepos, axis: .vertical).lineLimit(1...6).autocorrectionDisabled().textInputAutocapitalizationNever()
            } header: { Text("Code") } footer: {
                Text("One folder per line. They are where `pm agent` starts agents and opens the editor, so each is a path on the Mac the agent runs on, like /Users/you/clients/site. With more than one, starting work asks which. GitHub repositories look like owner/name, one per line: the project follows the issues and pull requests of each.")
            }
            Section {
                TextField("ClickUp lists, folders or spaces", text: $draft.clickup, axis: .vertical).lineLimit(2...6)
                    .autocorrectionDisabled().textInputAutocapitalizationNever()
                TextField("Linear teams or projects", text: $draft.linear, axis: .vertical).lineLimit(2...6)
                    .autocorrectionDisabled().textInputAutocapitalizationNever()
                TextField("Jira projects", text: $draft.jira, axis: .vertical).lineLimit(1...6)
                    .autocorrectionDisabled().textInputAutocapitalizationNever()
                Toggle("Only tasks assigned to me", isOn: $draft.assignedOnly)
            } header: { Text("Tasks from") } footer: {
                Text("One per line. ClickUp: a list id, space:123, folder:123, or a link. Linear: team:ENG, a team key, project:<id>, or a link. Jira: a project key such as WEB, or a link to an issue.")
            }
            Section {
                Picker("Open a pull request when done", selection: $draft.pullRequest) { ForEach(ProjectDraft.PullRequest.allCases, id: \.self) { Text($0.title).tag($0) } }
                TextField("Instructions for the AI", text: $draft.instructions, axis: .vertical).lineLimit(2...8)
                TextField("Notes document or folder", text: $draft.notesFile).autocorrectionDisabled().textInputAutocapitalizationNever()
                LabeledContent("Agent app") { RichMenuPicker(selection: $draft.agentApp, options: AgentApp.options(first: .init("", "Default (chosen in Settings)", mark: .symbol("user-round")))) }
                TextField("T3 Code provider", text: $draft.agentProvider).autocorrectionDisabled().textInputAutocapitalizationNever()
                TextField("T3 Code model", text: $draft.agentModel).autocorrectionDisabled().textInputAutocapitalizationNever()
            } header: { Text("Work") } footer: {
                Text("The notes path is relative to your notes folder. Start Agent runs in the agent app; Claude Code and Codex start in a Rex tab. Leave the T3 Code provider and model blank to use the default.")
            }
            #if !os(macOS)
            if let error { Section { Text(error).font(Theme.small).foregroundStyle(Theme.danger) } }
            #endif
        }
        .formStyle(.grouped)
        .task { if creating { clients = ((try? await session.get("/clients")) as [Client]?) ?? [] } }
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

private extension View {
    /// Paths, repository names and ids are typed exactly: no capital letters or correction on iPhone and iPad.
    @ViewBuilder func textInputAutocapitalizationNever() -> some View {
        #if os(macOS)
        self
        #else
        textInputAutocapitalization(.never)
        #endif
    }
}
