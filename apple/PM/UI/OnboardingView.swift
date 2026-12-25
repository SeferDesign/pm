import SwiftUI
import SeferUI
import SeferBrand

/// Add client, the same page as the web app's: name it and optionally start a first project, in pm (no source behind it yet; its task
/// key comes from its name), which can also get an empty GitHub repository (private unless you say otherwise). Nothing is made in Linear
/// or ClickUp; connect those in the project's settings afterwards.
struct OnboardingScreen: View {
    var body: some View {
        VStack(spacing: 0) {
            PageTitle("Add client")
            Hairline()
            ClientOnboarding()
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
                    TextField("First project (optional)", text: $projectName)
                }
                if !project.isEmpty { NewRepoSection(draft: repo, project: project, connected: githubConnected) }
                Section {
                    Toggle("Scope the work next", isOn: $scopeNext)
                    if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).textSelection(.enabled) }
                    Button(saving ? "Creating…" : "Create client") { Task { await create() } }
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
