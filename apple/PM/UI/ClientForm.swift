import SwiftUI
import SeferUI
import SeferBrand

/// Editing a client: its name, the color that marks its tasks and projects across pm, the weekdays its work is planned on and its retainer. The rest of a client (notes, its tie to a ClickUp
/// workspace, instructions) is edited on the web.
struct ClientFormView: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    /// nil adds a new client.
    var client: Client?
    var onSaved: (Client) -> Void = { _ in }

    @State private var draft: ClientDraft
    @State private var saving = false
    @State private var error: String?
    // What a new client starts with: a first project, and where its tasks already are.
    @State private var first = ProjectDraft()
    @State private var repo = NewRepoDraft()
    @State private var accounts: [Account] = []
    @State private var clients: [Client] = []
    @FocusState private var naming: Bool
    @Environment(AppRouter.self) private var router

    init(client: Client? = nil, onSaved: @escaping (Client) -> Void = { _ in }) {
        self.client = client
        self.onSaved = onSaved
        _draft = State(initialValue: client.map(ClientDraft.init) ?? ClientDraft())
    }

    private var creating: Bool { client == nil }
    private var project: String { first.name.trimmingCharacters(in: .whitespaces) }
    private var wantsRepo: Bool { repo.on && !project.isEmpty }
    private var taken: Client? { creating ? draft.existing(in: clients) : nil }
    private var connectedGithub: Bool { accounts.contains { $0.provider == "github" } }
    private var ready: Bool {
        !saving && draft.isValid() && taken == nil && (!wantsRepo || repo.request(for: project) != nil)
    }

    var body: some View {
        #if os(macOS)
        VStack(spacing: 0) {
            form
            Hairline()
            HStack {
                if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).lineLimit(2) }
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.cancel)
                if creating { Button("Create and scope") { Task { await save(scope: true) } }.buttonStyle(.quiet).disabled(!ready) }
                Button(saving ? "Saving…" : creating ? "Create client" : "Save") { Task { await save() } }
                    .keyboardShortcut(.defaultAction).buttonStyle(.prominent).disabled(!ready)
            }
            .padding(12)
        }
        .frame(width: 460, height: 640)
        #else
        NavigationStack {
            form
                .navigationTitle(creating ? "Add client" : "Edit client").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) { Button(saving ? "Saving…" : creating ? "Create" : "Save") { Task { await save() } }.disabled(!ready) }
                }
        }
        #endif
    }

    private var form: some View {
        Form {
            Section {
                TextField(creating ? "Client name" : "Name", text: $draft.name).focused($naming)
                LabeledContent("Abbreviation") {
                    TextField("Abbreviation", text: Binding(get: { draft.abbreviation }, set: { draft.abbreviation = String($0.uppercased().prefix(3)) }), prompt: Text("Auto"))
                        .labelsHidden().multilineTextAlignment(.trailing).frame(maxWidth: 120).autocorrectionDisabled()
                }
                if let taken {
                    HStack {
                        Text("Already a client").font(Theme.small).foregroundStyle(Theme.danger)
                        Spacer()
                        Button("Open \(taken.name)", icon: "users") { dismiss(); router.open(.client(taken.slug)) }.buttonStyle(.quiet)
                    }
                }
                if !creating {
                    LabeledContent("Status") {
                        RichMenuPicker(selection: $draft.status, options: ClientDraft.statuses.map { .init($0, $0.capitalized, mark: .color(Brand.status($0))) })
                    }
                }
                LabeledContent("Color") { ColorField(hex: $draft.color) }
            } footer: {
                if !creating { Text("Done clients are hidden, with their projects and tasks.") }
            }
            if creating { firstProject }
            Section {
                FlowLayout(spacing: 6) {
                    ForEach(ClientDraft.weekdays, id: \.day) { weekday in
                        let on = draft.rhythm[weekday.day] != nil
                        Button { if on { draft.rhythm[weekday.day] = nil } else { draft.rhythm[weekday.day] = "" } } label: {
                            Text(weekday.short).font(Theme.small).frame(minWidth: 34)
                                .padding(.horizontal, 6).padding(.vertical, 5)
                                .foregroundStyle(on ? Theme.onAccent : Theme.secondary)
                                .background(RoundedRectangle(cornerRadius: Theme.radiusSmall).fill(on ? Theme.accent : Theme.raised))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(weekday.name).accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                    }
                }
                ForEach(ClientDraft.weekdays.filter { draft.rhythm[$0.day] != nil }, id: \.day) { weekday in
                    LabeledContent(weekday.name) {
                        RichMenuPicker(selection: Binding(get: { draft.rhythm[weekday.day] ?? "" }, set: { draft.rhythm[weekday.day] = $0 }), options: [
                            .init("", "All day", mark: .symbol("sun")), .init("morning", "Mornings", mark: .symbol("sunrise")), .init("afternoon", "Afternoons", mark: .symbol("moon"))
                        ])
                    }
                }
            } header: {
                Text("Planned on")
            } footer: {
                Text("Preferred planning days. Full, late or urgent work may use others. None: any day.")
            }
            Section {
                LabeledContent("Hours") {
                    // The title is only the field's name for VoiceOver: shown, it sits beside the hours as a label ("None 20").
                    TextField("Hours", text: $draft.retainerHours, prompt: Text("None")).labelsHidden().multilineTextAlignment(.trailing).frame(maxWidth: 120)
                        #if !os(macOS)
                        .keyboardType(.decimalPad)
                        #endif
                }
                LabeledContent("Each") {
                    RichMenuPicker(selection: $draft.retainerPeriod, options: [
                        .init("weekly", "Week", mark: .symbol("calendar-days")), .init("monthly", "Month", mark: .symbol("calendar")), .init("quarterly", "Quarter", mark: .symbol("calendar-clock"))
                    ])
                }
            } header: {
                Text("Retainer")
            } footer: {
                Text("Hours per period, tracked against Biz’s uninvoiced time. Empty for none.")
            }
            #if !os(macOS)
            if let error { Section { Text(error).font(Theme.small).foregroundStyle(Theme.danger) } }
            #endif
        }
        .formStyle(.grouped)
        .task {
            guard creating else { return }
            naming = true
            accounts = ((try? await session.get("/accounts")) as Accounts?)?.accounts ?? []
            clients = (try? await session.get("/clients", query: ["status": "all"]) as [Client]) ?? []
        }
    }

    @ViewBuilder private var firstProject: some View {
        Section {
            TextField("First project (optional)", text: $first.name)
        }
        if !project.isEmpty {
            NewRepoSection(draft: repo, project: project, connected: connectedGithub)
            let linkable = ["github", "clickup", "linear"].filter { source in accounts.contains { $0.provider == source } && !(source == "github" && repo.on) }
            ForEach(linkable, id: \.self) { source in
                Section {
                    switch source {
                    case "github": GithubReposField(repos: $first.githubRepos, projectName: project, canMake: false)
                    case "clickup": PlacesField(source: "clickup", title: "Lists, folders and spaces", prompt: "Search ClickUp, or paste a link", places: $first.clickup)
                    default: PlacesField(source: "linear", title: "Teams and projects", prompt: "Search Linear, or type a team key (ENG)", places: $first.linear)
                    }
                } header: {
                    Label(TaskSource.name(source), source: source)
                }
            }
        }
        #if !os(macOS)
        Section { Button("Create and scope", icon: "ruler") { Task { await save(scope: true) } }.disabled(!ready) }
        #endif
    }

    /// A new client is made with its first project in one request (`POST /onboarding`), then given its color and the rest.
    private func create(scope: Bool) async throws {
        var body = OnboardingBody(name: draft.name.trimmingCharacters(in: .whitespaces), projectName: project.isEmpty ? nil : project,
                                  newGithubRepo: wantsRepo ? repo.request(for: project) : nil)
        body.link(first)
        let made: Onboarded = try await session.client().send("POST", "/onboarding", body: body)
        var saved = made.client
        var whole = draft
        whole.name = made.client.name
        do {
            saved = try await session.client().send("PATCH", "/clients/\(APIClient.segment(made.client.slug))", body: whole.body())
        } catch {
            // The client is there: say what did not take, rather than offer to make it again.
            session.show(.failure, "Added \(made.client.name), but not its color and settings: \(error.localizedDescription)")
        }
        session.didChangeData()
        session.show(.success, made.message ?? "Added \(saved.name)")
        dismiss()
        onSaved(saved)
        if scope { router.openScope(client: saved.slug, project: made.project?.id) }
        else if let created = made.project { router.open(.project("\(saved.slug)/\(created.slug)")) }
        else { router.open(.client(saved.slug)) }
    }

    private func save(scope: Bool = false) async {
        saving = true
        error = nil
        defer { saving = false }
        do {
            if let client {
                let _: Client = try await session.client().send("PATCH", "/clients/\(APIClient.segment(client.slug))", body: draft.body())
                session.didChangeData()
                dismiss()
            } else {
                try await create(scope: scope)
            }
        } catch {
            self.error = error.localizedDescription
        }
    }
}
