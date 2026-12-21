import SwiftUI
import SeferUI
import SeferBrand

/// Setting up a new client or project: the same page as the web app's. A client: name it and optionally start a first project, in pm
/// (no source behind it yet; its task key comes from its name). A project: pick any client that is not done and name it. Either can also
/// make an empty GitHub repository for the project (private unless you say otherwise), which the project then follows. Nothing is made
/// in Linear or ClickUp; connect those in the project's settings afterwards.
struct OnboardingScreen: View {
    private enum Kind: String, CaseIterable, Identifiable {
        case client, project
        var id: String { rawValue }
        var label: String { self == .client ? "A client" : "A project" }
    }

    @State private var kind = Kind.client

    var body: some View {
        VStack(spacing: 0) {
            PageTitle("Onboard Client")
            Hairline()
            Picker("Onboard", selection: $kind) { ForEach(Kind.allCases) { Text($0.label).tag($0) } }
                .pickerStyle(.segmented)
                .labelsHidden()
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
            switch kind {
            case .client: ClientOnboarding()
            case .project: ProjectOnboarding()
            }
        }
    }
}

private struct ClientOnboarding: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    @State private var name = ""
    @State private var projectName = ""
    @State private var githubConnected = true
    @State private var repo = NewRepoDraft()
    @State private var saving = false
    @State private var error: String?
    /// Whether to go on to Scope a Project, for what was just made, instead of its page.
    @State private var scopeNext = false

    private var project: String { projectName.trimmingCharacters(in: .whitespaces) }
    /// A repository is for the first project, so it is only offered once there is one.
    private var wantsRepo: Bool { repo.on && !project.isEmpty }
    private var canCreate: Bool {
        !saving && !name.trimmingCharacters(in: .whitespaces).isEmpty
            && (!wantsRepo || (githubConnected && repo.request(for: project) != nil))
    }

    var body: some View {
        VStack(spacing: 0) {
            Form {
                Section {
                    TextField("Client name", text: $name)
                } footer: {
                    Text("Adds the client to pm. Connect its repository or task lists in the project's settings afterwards.")
                }
                Section {
                    TextField("First project (optional)", text: $projectName)
                } footer: {
                    Text("The project's tasks live in pm until you connect a source to it.")
                }
                if !project.isEmpty { NewRepoSection(draft: repo, project: project, connected: githubConnected) }
                Section {
                    Toggle("Scope the work next", isOn: $scopeNext)
                    if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).textSelection(.enabled) }
                    Button(saving ? "Setting up…" : "Onboard client") { Task { await create() } }
                        .buttonStyle(.prominent).disabled(!canCreate)
                        .keyboardShortcut(.defaultAction)
                }
            }
            .pageForm()
        }
        .task { await loadSources() }
    }

    private func loadSources() async {
        let found: SessionSources? = try? await session.get("/session")
        githubConnected = found?.sources.github ?? true
    }

    private func create() async {
        saving = true
        error = nil
        defer { saving = false }
        do {
            let made: Onboarded = try await session.client().send("POST", "/onboarding", body: OnboardingBody(
                name: name.trimmingCharacters(in: .whitespaces),
                projectName: project.isEmpty ? nil : project,
                newGithubRepo: wantsRepo ? repo.request(for: project) : nil))
            session.didChangeData()
            session.show(.success, made.message ?? "Added \(made.client.name)")
            name = ""
            projectName = ""
            repo = NewRepoDraft()
            if scopeNext { router.openScope(client: made.client.slug, project: made.project?.id) }
            else if let created = made.project { router.open(.project("\(made.client.slug)/\(created.slug)")) } else { router.open(.client(made.client.slug)) }
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// A project for any client that is not done.
private struct ProjectOnboarding: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    @State private var clients: [Client]?
    @State private var githubConnected = true
    @State private var repo = NewRepoDraft()
    @State private var client = ""
    @State private var name = ""
    @State private var saving = false
    @State private var error: String?
    /// Whether to go on to Scope a Project, for what was just made, instead of its page.
    @State private var scopeNext = false

    private var chosenClient: Client? { (clients ?? []).first { $0.slug == client } }
    private var canCreate: Bool {
        !saving && chosenClient != nil && !name.trimmingCharacters(in: .whitespaces).isEmpty
            && (!repo.on || (githubConnected && repo.request(for: name) != nil))
    }

    var body: some View {
        Form {
            Section {
                LabeledContent("Client") {
                    RichMenuPicker(selection: $client, options: (clients ?? []).map { .init($0.slug, $0.name, mark: .color(Color(hex: $0.color))) },
                                   placeholder: clients == nil ? "Loading…" : "Choose a client…")
                        .disabled(clients == nil)
                }
                TextField("Project name", text: $name)
            } footer: {
                Text("The project's tasks live in pm until you connect a source to it.")
            }
            NewRepoSection(draft: repo, project: name.trimmingCharacters(in: .whitespaces), connected: githubConnected)
            Section {
                Toggle("Scope the work next", isOn: $scopeNext)
                if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).textSelection(.enabled) }
                Button(saving ? "Setting up…" : "Onboard project") { Task { await create() } }
                    .buttonStyle(.prominent).disabled(!canCreate)
                    .keyboardShortcut(.defaultAction)
            }
        }
        .pageForm()
        .task { await load() }
    }

    private func load() async {
        let found: SessionSources? = try? await session.get("/session")
        githubConnected = found?.sources.github ?? true
        let all = ((try? await session.get("/clients")) as [Client]?) ?? []
        clients = all.filter { ($0.status ?? "active") != "done" }
    }

    private func create() async {
        guard let chosenClient else { return }
        saving = true
        error = nil
        defer { saving = false }
        do {
            let made: Onboarded = try await session.client().send("POST", "/onboarding", body: OnboardingBody(
                kind: "project", client: chosenClient.slug, projectName: name.trimmingCharacters(in: .whitespaces),
                newGithubRepo: repo.on ? repo.request(for: name.trimmingCharacters(in: .whitespaces)) : nil))
            session.didChangeData()
            session.show(.success, made.message ?? "Added \(name)")
            name = ""
            repo = NewRepoDraft()
            if scopeNext { router.openScope(client: made.client.slug, project: made.project?.id) }
            else if let created = made.project { router.open(.project("\(made.client.slug)/\(created.slug)")) } else { router.open(.client(made.client.slug)) }
        } catch {
            self.error = error.localizedDescription
        }
    }
}
