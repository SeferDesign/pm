import SwiftUI

/// Setting up a new client or project: the same page as the web app's. A client: name it, say whether the work is managed internally
/// (in Linear) or externally, and optionally start a first project. Internal makes the client's Linear initiative, and the project
/// in it (in the team you pick), before pm's own client and project, which are tied to them. A project: pick a client that is
/// already a Linear initiative and name it; it is made in Linear, inside that initiative, and pm's project follows it. Either can also
/// make a GitHub repository for the project (private unless you say otherwise), which the project then follows.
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
    @State private var management = Management.internal
    @State private var projectName = ""
    @State private var linearConnected = true
    @State private var githubConnected = true
    @State private var repo = NewRepoDraft()
    @State private var teams: [LinearLocation]?
    @State private var team = ""
    @State private var saving = false
    @State private var error: String?
    /// Whether to go on to Scope a Project, for what was just made, instead of its page.
    @State private var scopeNext = false

    enum Management: String, CaseIterable, Identifiable {
        case `internal`, external
        var id: String { rawValue }
        var label: String { self == .internal ? "Internal" : "External" }
    }

    private var project: String { projectName.trimmingCharacters(in: .whitespaces) }
    private var needsTeam: Bool { management == .internal && !project.isEmpty }
    private var chosen: LinearLocation? { teams?.first { $0.key == team } }
    private var accounts: Int { Set((teams ?? []).map { $0.account ?? "" }).count }
    /// A repository is for the first project, so it is only offered once there is one.
    private var wantsRepo: Bool { repo.on && !project.isEmpty }
    private var canCreate: Bool {
        !saving && !name.trimmingCharacters(in: .whitespaces).isEmpty && (management == .external || linearConnected) && (!needsTeam || chosen != nil)
            && (!wantsRepo || (githubConnected && repo.request(for: project) != nil))
    }

    var body: some View {
        VStack(spacing: 0) {
            Form {
                Section {
                    TextField("Client name", text: $name)
                    Picker("Project management", selection: $management) {
                        ForEach(Management.allCases) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.segmented)
                } footer: {
                    Text(management == .internal
                        ? "We manage the work in Linear. Makes a Linear initiative with the client's name, and a Linear project in it for the project below. pm's client and project are tied to them."
                        : "The client manages it, or it lives somewhere else. Only adds the client and project to pm; connect their repository or task lists in the project's settings afterwards.")
                }
                Section {
                    TextField("First project (optional)", text: $projectName)
                    if needsTeam {
                        LabeledContent("Linear team") {
                            RichMenuPicker(selection: $team, options: (teams ?? []).map { .init($0.key, $0.name, detail: $0.id + (accounts > 1 ? " · \($0.account ?? "")" : ""), mark: .source("linear")) },
                                           placeholder: teams == nil ? "Loading…" : "Choose…")
                                .disabled(teams == nil)
                        }
                    }
                }
                if !project.isEmpty { NewRepoSection(draft: repo, project: project, connected: githubConnected) }
                if management == .internal && !linearConnected {
                    Section { Text("No Linear account is connected. Connect one in the web app, under Connections, Accounts, first.").font(Theme.small).foregroundStyle(Theme.danger) }
                }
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
        .task(id: needsTeam) { await loadTeams() }
    }

    private func loadSources() async {
        let found: SessionSources? = try? await session.get("/session")
        linearConnected = found?.sources.linear ?? true
        githubConnected = found?.sources.github ?? true
    }

    private func loadTeams() async {
        guard needsTeam, teams == nil else { return }
        do {
            let found: LinearLocations = try await session.get("/accounts/linear/locations")
            let list = found.locations.filter { $0.kind == "team" }
            teams = list
            if list.count == 1 { team = list[0].key }
            if list.isEmpty, let problem = found.problems?.first { error = problem }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func create() async {
        saving = true
        error = nil
        defer { saving = false }
        do {
            let made: Onboarded = try await session.client().send("POST", "/onboarding", body: OnboardingBody(
                name: name.trimmingCharacters(in: .whitespaces), management: management.rawValue,
                projectName: project.isEmpty ? nil : project,
                linearTeam: needsTeam ? chosen?.id : nil, linearAccount: needsTeam ? chosen?.accountId : nil,
                newGithubRepo: wantsRepo ? repo.request(for: project) : nil))
            session.didChangeData()
            session.show(.success, made.message ?? "Added \(made.client.name)")
            name = ""
            projectName = ""
            team = ""
            repo = NewRepoDraft()
            if scopeNext { router.openScope(client: made.client.slug, project: made.project?.id) }
            else if let created = made.project { router.open(.project("\(made.client.slug)/\(created.slug)")) } else { router.open(.client(made.client.slug)) }
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// A project for a client that is already a Linear initiative.
private struct ProjectOnboarding: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    @State private var clients: [Client]?
    @State private var initiatives: [LinearInitiativeAccounts.Item]?
    @State private var linearConnected = true
    @State private var githubConnected = true
    @State private var repo = NewRepoDraft()
    @State private var client = ""
    @State private var name = ""
    @State private var teams: [LinearLocation]?
    @State private var team = ""
    @State private var saving = false
    @State private var error: String?
    /// Whether to go on to Scope a Project, for what was just made, instead of its page.
    @State private var scopeNext = false

    private var tied: [Client] { (clients ?? []).filter { $0.linearInitiative?.id != nil } }
    private var chosenClient: Client? { tied.first { $0.slug == client } }
    /// The project goes in the initiative's own Linear account, so only that account's teams are offered.
    private var offered: [LinearLocation]? {
        guard let teams, let initiatives else { return nil }
        let account = initiatives.first { $0.id == chosenClient?.linearInitiative?.id }?.accountId
        return teams.filter { account == nil || $0.accountId == account }
    }
    private var chosen: LinearLocation? { offered?.first { $0.key == team } }
    private var accounts: Int { Set((offered ?? []).map { $0.account ?? "" }).count }
    private var canCreate: Bool {
        !saving && linearConnected && chosenClient != nil && !name.trimmingCharacters(in: .whitespaces).isEmpty && chosen != nil
            && (!repo.on || (githubConnected && repo.request(for: name) != nil))
    }

    var body: some View {
        Form {
            Section {
                LabeledContent("Client") {
                    RichMenuPicker(selection: $client, options: tied.map { .init($0.slug, $0.name, detail: $0.linearInitiative?.name, mark: .color(Color(hex: $0.color))) },
                                   placeholder: clients == nil ? "Loading…" : "Choose a client…")
                        .disabled(clients == nil)
                }
                TextField("Project name", text: $name)
                if chosenClient != nil {
                    LabeledContent("Linear team") {
                        RichMenuPicker(selection: $team, options: (offered ?? []).map { .init($0.key, $0.name, detail: $0.id + (accounts > 1 ? " · \($0.account ?? "")" : ""), mark: .source("linear")) },
                                       placeholder: offered == nil ? "Loading…" : "Choose…")
                            .disabled(offered == nil)
                    }
                }
            } footer: {
                Text(clients != nil && tied.isEmpty
                    ? "No client is tied to a Linear initiative yet. Onboard a client managed internally, or tie an existing one to an initiative on its page."
                    : "Only clients that are a Linear initiative are listed. The project is made in Linear, inside the client's initiative, and pm's project follows it.")
            }
            NewRepoSection(draft: repo, project: name.trimmingCharacters(in: .whitespaces), connected: githubConnected)
            if !linearConnected {
                Section { Text("No Linear account is connected. Connect one in the web app, under Connections, Accounts, first.").font(Theme.small).foregroundStyle(Theme.danger) }
            }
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
        .task(id: client) { await loadTeams() }
        .onChange(of: offered?.map(\.key)) { _, keys in
            if let keys, keys.count == 1 { team = keys[0] } else if let keys, !keys.contains(team) { team = "" }
        }
    }

    private func load() async {
        let found: SessionSources? = try? await session.get("/session")
        linearConnected = found?.sources.linear ?? true
        githubConnected = found?.sources.github ?? true
        clients = ((try? await session.get("/clients")) as [Client]?) ?? []
    }

    private func loadTeams() async {
        guard chosenClient != nil, linearConnected else { return }
        error = nil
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

    private func create() async {
        guard let chosen, let chosenClient else { return }
        saving = true
        error = nil
        defer { saving = false }
        do {
            let made: Onboarded = try await session.client().send("POST", "/onboarding", body: OnboardingBody(
                kind: "project", client: chosenClient.slug, projectName: name.trimmingCharacters(in: .whitespaces),
                linearTeam: chosen.id, linearAccount: chosen.accountId, newGithubRepo: repo.on ? repo.request(for: name.trimmingCharacters(in: .whitespaces)) : nil))
            session.didChangeData()
            session.show(.success, made.message ?? "Added \(name)")
            name = ""
            team = ""
            repo = NewRepoDraft()
            if scopeNext { router.openScope(client: made.client.slug, project: made.project?.id) }
            else if let created = made.project { router.open(.project("\(made.client.slug)/\(created.slug)")) } else { router.open(.client(made.client.slug)) }
        } catch {
            self.error = error.localizedDescription
        }
    }
}
