import SwiftUI

/// Setting up a new client: the same page as the web app's. Name it, say whether the work is managed internally (in Linear) or
/// externally, and optionally start a first project. Internal makes the client's Linear initiative, and the project in it (in the
/// team you pick), before pm's own client and project, which are tied to them.
struct OnboardingScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    @State private var name = ""
    @State private var management = Management.internal
    @State private var projectName = ""
    @State private var linearConnected = true
    @State private var teams: [LinearLocation]?
    @State private var team = ""
    @State private var saving = false
    @State private var error: String?

    enum Management: String, CaseIterable, Identifiable {
        case `internal`, external
        var id: String { rawValue }
        var label: String { self == .internal ? "Internal" : "External" }
    }

    private var project: String { projectName.trimmingCharacters(in: .whitespaces) }
    private var needsTeam: Bool { management == .internal && !project.isEmpty }
    private var chosen: LinearLocation? { teams?.first { $0.key == team } }
    private var accounts: Int { Set((teams ?? []).map { $0.account ?? "" }).count }
    private var canCreate: Bool {
        !saving && !name.trimmingCharacters(in: .whitespaces).isEmpty && (management == .external || linearConnected) && (!needsTeam || chosen != nil)
    }

    var body: some View {
        VStack(spacing: 0) {
            PageTitle("Onboarding", subtitle: "Set up a new client, and a first project, in pm and, when you manage the work in Linear, there too.")
            Divider().overlay(Theme.divider)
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
                if management == .internal && !linearConnected {
                    Section { Text("No Linear account is connected. Connect one on the web app's Accounts page first.").font(Theme.small).foregroundStyle(Theme.danger) }
                }
                Section {
                    if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).textSelection(.enabled) }
                    Button(saving ? "Setting up…" : "Onboard client") { Task { await create() } }
                        .buttonStyle(.prominent).disabled(!canCreate)
                        .keyboardShortcut(.defaultAction)
                }
            }
            .formStyle(.grouped)
        }
        .task { await loadSources() }
        .task(id: needsTeam) { await loadTeams() }
    }

    private func loadSources() async {
        let found: SessionSources? = try? await session.get("/session")
        linearConnected = found?.sources.linear ?? true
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
                linearTeam: needsTeam ? chosen?.id : nil, linearAccount: needsTeam ? chosen?.accountId : nil))
            session.didChangeData()
            session.show(.success, made.message ?? "Added \(made.client.name)")
            name = ""
            projectName = ""
            team = ""
            if let created = made.project { router.open(.project("\(made.client.slug)/\(created.slug)")) } else { router.open(.client(made.client.slug)) }
        } catch {
            self.error = error.localizedDescription
        }
    }
}
