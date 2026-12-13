import SwiftUI

/// A GitHub repository to make: who owns it (your own account, or an organization), its name, and whether it is private (it is,
/// unless you say otherwise). The name follows the project's until you type one. Shared by onboarding and the project form's sheet.
@Observable
final class NewRepoDraft {
    var on = false
    var owners: [GithubOwner]?
    var problem: String?
    var owner = ""
    /// nil: named like the project.
    var typedName: String?
    var isPrivate = true

    private static let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-")

    /// A repository name from a project's: lowercase words joined with hyphens.
    static func name(from project: String) -> String {
        let plain = project.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil).lowercased()
        let words = plain.unicodeScalars.map { CharacterSet.alphanumerics.contains($0) && $0.isASCII ? Character($0) : " " }
        return String(String(words).split(separator: " ").joined(separator: "-").prefix(100))
    }

    static func isValid(_ name: String) -> Bool {
        !name.isEmpty && name.count <= 100 && name.unicodeScalars.allSatisfy { allowed.contains($0) } && name != "." && name != ".." && !name.lowercased().hasSuffix(".git")
    }

    func name(for project: String) -> String { typedName ?? Self.name(from: project) }
    var chosen: GithubOwner? { owners?.first { $0.key == owner } }

    /// What the API takes, or nil while the owner or the name is missing.
    func request(for project: String) -> NewGithubRepo? {
        guard let chosen, Self.isValid(name(for: project)) else { return nil }
        return NewGithubRepo(name: name(for: project), owner: chosen.login, private: isPrivate, account: chosen.accountId)
    }

    func loadOwners(_ session: AppSession) async {
        guard owners == nil else { return }
        do {
            let found: GithubOwners = try await session.get("/accounts/github/owners")
            owners = found.owners
            if let first = found.owners.first, chosen == nil { owner = first.key }
            if found.owners.isEmpty { problem = found.problems?.first ?? "No GitHub account is connected. Connect one in the web app, under Connections, Accounts, first." }
        } catch {
            problem = error.localizedDescription
        }
    }
}

/// The fields for a repository to make: owner, name, and whether it is private.
struct NewRepoFields: View {
    @Bindable var draft: NewRepoDraft
    var project: String

    var body: some View {
        if let problem = draft.problem { Text(problem).font(Theme.small).foregroundStyle(Theme.danger) }
        LabeledContent("Owner") {
            RichMenuPicker(selection: $draft.owner, options: (draft.owners ?? []).map {
                .init($0.key, $0.login, detail: $0.kind == "org" ? "Organization" : "Personal account", mark: .avatar($0.avatarUrl, fallback: "github"))
            }, placeholder: draft.owners == nil ? "Loading…" : "Choose…")
                .disabled(draft.owners == nil)
        }
        TextField("Repository name", text: Binding(get: { draft.name(for: project) }, set: { draft.typedName = $0 }), prompt: Text("website-redesign"))
            .font(Theme.mono).autocorrectionDisabled().textInputAutocapitalizationNever()
        if !draft.name(for: project).isEmpty && !NewRepoDraft.isValid(draft.name(for: project)) {
            Text("Use letters, numbers, dots, hyphens and underscores.").font(Theme.small).foregroundStyle(Theme.danger)
        }
        Toggle("Private", isOn: $draft.isPrivate)
        if !draft.isPrivate { Text("Anyone on the internet will be able to see a public repository.").font(Theme.small).foregroundStyle(Theme.secondary) }
    }
}

/// "Make a GitHub repository for it", with its fields once switched on, for onboarding. `project` is the new project's name.
struct NewRepoSection: View {
    @Environment(AppSession.self) private var session
    @Bindable var draft: NewRepoDraft
    var project: String
    var connected: Bool

    var body: some View {
        Section {
            Toggle(isOn: $draft.on) { HStack(spacing: 6) { SourceLogo(source: "github", size: 14); Text("Make a GitHub repository for it") } }
            if draft.on && connected { NewRepoFields(draft: draft, project: project) }
        } footer: {
            if draft.on && !connected {
                Text("No GitHub account is connected. Connect one in the web app, under Connections, Accounts, first.").foregroundStyle(Theme.danger)
            } else {
                Text("The repository starts empty, and the project follows it as soon as it is made.")
            }
        }
        .task(id: draft.on && connected) { if draft.on && connected { await draft.loadOwners(session) } }
    }
}

/// Makes a GitHub repository and hands its full name to `onCreated`, so a project form can follow it.
struct NewRepoSheet: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    var project: String
    var onCreated: (String) -> Void

    @State private var draft = NewRepoDraft()
    @State private var saving = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    NewRepoFields(draft: draft, project: project)
                } footer: {
                    Text("Makes an empty repository at GitHub and adds it to this project. Save the project to keep it.")
                }
                if let error { Section { Text(error).font(Theme.small).foregroundStyle(Theme.danger).textSelection(.enabled) } }
            }
            .pageForm()
            .navigationTitle("New repository")
            #if !os(macOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(saving ? "Making…" : "Make repository") { Task { await create() } }
                        .disabled(saving || draft.request(for: project) == nil)
                }
            }
        }
        #if os(macOS)
        .frame(width: 460, height: 380)
        #endif
        .task { await draft.loadOwners(session) }
    }

    private func create() async {
        guard let request = draft.request(for: project) else { return }
        saving = true
        error = nil
        defer { saving = false }
        do {
            let made: MadeRepo = try await session.client().send("POST", "/github/repos", body: request)
            session.show(.success, made.message ?? "Made \(made.repo.fullName)")
            onCreated(made.repo.fullName)
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
