import SwiftUI
import SeferUI
import SeferBrand

// The pages of the web app for projects and clients.

// MARK: Projects and clients

struct ProjectRow: View {
    var project: Project
    /// Left out under a client's own header or page.
    var showClient = true
    @State private var hovering = false

    var body: some View {
        HStack(spacing: 10) {
            Circle().fill(Color(hex: project.clientColor) ?? Theme.tertiary).frame(width: 8, height: 8)
            Text(project.name).font(Theme.body).lineLimit(2)
            if showClient, let client = project.clientName { Text(client).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
            Spacer(minLength: 4)
            if let target = project.targetDate {
                Chip(Day.short(target), icon: target < Day.today() ? "calendar-x" : "flag", tint: target < Day.today() ? Theme.danger : Theme.secondary)
                    .accessibilityLabel("\(target < Day.today() ? "Was due" : "Due") \(Day.short(target))")
            }
            Text("\(project.openCount ?? 0) open").font(Theme.small).foregroundStyle(Theme.secondary).monospacedDigit()
        }
        .padding(.horizontal, 14).frame(minHeight: 38).padding(.vertical, Theme.scale > 1 ? 6 : 0)
        .background(hovering ? Theme.hover : .clear)
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
    }
}

struct ProjectsScreen: View {
    @Environment(AppRouter.self) private var router
    /// False inside the iPhone's More stack, which pushes the projects itself.
    var stacked = true
    @State private var creating = false
    /// Which projects to list: the active ones unless told otherwise.
    @State private var status = "active"
    /// The client's slug to list projects for; empty for every client.
    @State private var clientSlug = ""
    @State private var search = ""

    /// Every client that has a project, by name, after "All clients".
    private func clientOptions(of projects: [Project]) -> [RichMenuPicker<String>.Option] {
        var options: [RichMenuPicker<String>.Option] = [.init("", "All clients", mark: .symbol("users"))]
        for project in projects.sorted(by: { ($0.clientName ?? "").localizedCaseInsensitiveCompare($1.clientName ?? "") == .orderedAscending }) {
            guard let slug = project.clientSlug, !options.contains(where: { $0.value == slug }) else { continue }
            options.append(.init(slug, project.clientName ?? slug, mark: .color(Color(hex: project.clientColor))))
        }
        return options
    }

    var body: some View {
        PageStack(stacked: stacked) {
            VStack(spacing: 0) {
                PageTitle(title: "Projects") {
                    Button { router.push(.scope) } label: { Label("Scope a project", icon: "ruler") }.buttonStyle(.quiet)
                    Button { creating = true } label: { Label("Add project", icon: "plus") }.buttonStyle(.quiet)
                }
                Hairline()
                Loaded(load: { session in try await session.get("/projects", query: ["status": "all"]) as [Project] }) { all, _ in
                    FilterBar(isActive: !search.isEmpty || !clientSlug.isEmpty || status != "active", onClear: { search = ""; clientSlug = ""; status = "active" }) {
                        SearchChip("Search projects", text: $search)
                        RichMenuPicker(selection: $clientSlug, collapsedAt: "", label: "Client", options: clientOptions(of: all)).fixedSize()
                        RichMenuPicker(selection: $status, collapsedAt: "active", label: "Status", options: [
                            .init("active", "Active", mark: .symbol("circle-dot", Theme.inProgress)),
                            .init("paused", "Paused", mark: .symbol("circle-pause", Theme.secondary)),
                            .init("done", "Done", mark: .symbol("circle-check", Theme.success)),
                            .init("all", "All", mark: .symbol("layers"))
                        ]).fixedSize()
                    }
                    Hairline()
                    let needle = search.trimmingCharacters(in: .whitespaces)
                    let projects = all.filter { project in
                        (status == "all" || (project.status ?? "active") == status)
                            && (clientSlug.isEmpty || project.clientSlug == clientSlug)
                            && (needle.isEmpty || [project.name, project.slug, project.clientName, project.description].contains { $0?.localizedCaseInsensitiveContains(needle) == true })
                    }
                    if projects.isEmpty {
                        Text(needle.isEmpty ? "No \(status == "all" ? "" : status + " ")projects." : "No projects match.").font(Theme.body).foregroundStyle(Theme.secondary).frame(maxWidth: .infinity, alignment: .leading).padding(14)
                    }
                    ScrollView {
                        LazyVStack(spacing: 0, pinnedViews: [.sectionHeaders]) {
                            ForEach(Dictionary(grouping: projects) { $0.clientName ?? "No client" }.sorted { $0.key.localizedCaseInsensitiveCompare($1.key) == .orderedAscending }, id: \.key) { client, list in
                                Section {
                                    ForEach(list) { project in
                                        NavigationLink(value: AppRouter.Destination.project("\(project.clientSlug ?? "")/\(project.slug)")) { ProjectRow(project: project, showClient: false) }.buttonStyle(.plain)
                                        Hairline()
                                    }
                                } header: { GroupHeader(title: client) }
                            }
                        }
                    }
                }
            }
            .taskPane()
            .newTaskToolbar()
            .launcherToolbar()
        }
        .sheet(isPresented: $creating) {
            ProjectFormView { project in router.open(.project("\(project.clientSlug ?? "")/\(project.slug)")) }.environment(Shared.session)
        }
    }
}

struct ProjectDetailScreen: View {
    var ref: String
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @State private var editing: Project?
    @State private var deleting: Project?
    @State private var noting = false
    @State private var editingProjectId: Int?
    /// Which of the project's tasks to list: the open ones, or the finished ones (either way, or only how they ended).
    @State private var state = "open"

    /// Which of the project's tasks to list.
    private var projectStatePicker: some View {
        RichMenuPicker(selection: $state, options: [
            .init("open", "Open", mark: .symbol("circle")),
            .init("done", "Closed", mark: .symbol("circle-check", Theme.success)),
            .init("completed", "Completed", mark: .symbol("circle-check", Theme.success)),
            .init("not_planned", "Not planned", mark: .symbol("circle-x", Theme.secondary)),
            .init("all", "All", mark: .symbol("layers"))
        ]).fixedSize()
    }

    var body: some View {
        Loaded(load: { [ref, state] session in try await session.get("/projects/\(APIClient.segment(ref))", query: ["state": state]) as ProjectDetail }, syncScope: { ["project": String($0.project.id)] }) { detail, _ in
            VStack(spacing: 0) {
                PageTitle(title: detail.project.name, subtitle: [(detail.project.status ?? "active") == "active" ? nil : detail.project.status?.capitalized, detail.project.description?.nilIfEmpty].compactMap { $0 }.joined(separator: ". ").nilIfEmpty) {
                    HStack(spacing: 8) {
                        projectStatePicker
                        Button { editing = detail.project } label: { Label("Edit", icon: "pencil") }.buttonStyle(.quiet).help("Edit the project")
                        MoreMenu {
                            Section {
                                Button("Scope work", icon: "ruler") { router.openScope(project: detail.project.id) }
                                Button("New note", icon: "notebook-pen") { noting = true }
                                #if os(macOS)
                                Button("Record meeting", icon: "mic") { CallTranscription.shared.recordRequest = CTRecordRequest(project: detail.project.id) }
                                    .disabled(CallTranscription.shared.recorder.isRecording)
                                #endif
                            }
                            Section { Button("Delete project", icon: "trash-2", role: .destructive) { deleting = detail.project } }
                        }
                    }
                }
                // The client, and where the project lives at each source, each a link (as on the web).
                QuickLinksRow(links: QuickLinks.build(for: [detail.project])) {
                    ClientLinkChip(project: detail.project) { slug in router.open(.client(slug)) }
                }
                Hairline()
                ScrollView {
                    VStack(spacing: 0) {
                        ProjectTimelineSection(project: detail.project)
                            .onAppear { editingProjectId = detail.project.id }
                        TaskSections(sections: state == "open" ? [
                            TaskSection(title: "In progress", tasks: detail.tasks.filter(\.isActive), icon: "circle-dot"),
                            TaskSection(title: "Open", tasks: detail.tasks.filter { !$0.isActive && !$0.isDone }, icon: "circle-dashed")
                        ] : [
                            TaskSection(title: state == "completed" ? "Completed" : state == "not_planned" ? "Not planned" : state == "done" ? "Closed" : "All", tasks: detail.tasks)
                        ], showClient: false, showProject: false, empty: state == "open" ? "No open tasks." : "No tasks.")
                        NotesSection(projectId: detail.project.id)
                        ProjectNotificationsSection(project: detail.project)
                    }
                }
            }
        }
        .id(state)
        .newTaskToolbar()
        .sheet(item: $editing) { project in
            ProjectFormView(editing: project) { saved in
                // A renamed project has a new address: follow it.
                let address = "\(saved.clientSlug ?? project.clientSlug ?? "")/\(saved.slug)"
                if address != ref { router.open(.project(address)) }
            }
            .environment(session)
        }
        .sheet(isPresented: $noting) {
            NewNoteView(projectId: editingProjectId, clientSlug: nil, taskId: nil) { note in router.path.append(.note(note.id)) }.environment(session)
        }
        .confirmationDialog("Remove \(deleting?.name ?? "this project") from pm?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible) {
            Button("Remove project", role: .destructive) {
                if let project = deleting { Task { await remove(project) } }
            }
        } message: {
            Text("Its tasks stop showing here. Nothing changes at GitHub, ClickUp, Linear or Jira, and its notes stay where they are.")
        }
    }

    private func remove(_ project: Project) async {
        do {
            let _: APIClient.Empty = try await session.client().send("DELETE", "/projects/\(project.id)")
            session.show(.success, "Removed \(project.name)")
            session.didChangeData()
            router.path = []
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

struct ClientsScreen: View {
    @Environment(AppRouter.self) private var router
    @Environment(AppSession.self) private var session
    /// False inside the iPhone's More stack, which pushes the clients itself.
    var stacked = true
    /// Which clients to list: the active ones unless told otherwise.
    @State private var status = "active"

    var body: some View {
        PageStack(stacked: stacked) {
            VStack(spacing: 0) {
                PageTitle(title: "Clients") {
                    HStack(spacing: 8) {
                        RichMenuPicker(selection: $status, collapsedAt: "active", label: "Status", options: [
                            .init("active", "Active", mark: .symbol("circle-dot", Theme.inProgress)),
                            .init("paused", "Paused", mark: .symbol("circle-pause", Theme.secondary)),
                            .init("done", "Done", mark: .symbol("circle-check", Theme.success)),
                            .init("all", "All", mark: .symbol("layers"))
                        ]).fixedSize()
                        MoreMenu { Button("Hand off or pause", icon: "circle-pause") { router.clientPauseSlug = nil; router.push(.clientPause) } }
                        Button { router.push(.onboarding) } label: { Label("Add client", icon: "plus") }.buttonStyle(.quiet)
                    }
                }
                Hairline()
                Loaded(load: { session in try await session.get("/clients", query: ["status": "all"]) as [Client] }) { all, _ in
                    let clients = all.filter { status == "all" || ($0.status ?? "active") == status }
                    if clients.isEmpty {
                        Text("No \(status == "all" ? "" : status + " ")clients.").font(Theme.body).foregroundStyle(Theme.secondary).frame(maxWidth: .infinity, alignment: .leading).padding(14)
                    }
                    ScrollView { ClientsList(clients: clients, retainers: session.retainers ?? []) }
                }
            }
            .taskPane()
            .newTaskToolbar()
            .launcherToolbar()
        }
        // Each retainer is read from Biz, so the list draws first and the lines fill in when they arrive.
        .task { await session.refreshRetainersIfStale() }
    }
}

/// The clients, a row each: color and name, the retainer's pace once Biz has given one, and what is open.
struct ClientsList: View {
    var clients: [Client]
    var retainers: [RetainerItem]

    var body: some View {
        LazyVStack(spacing: 0) {
            ForEach(clients) { client in
                NavigationLink(value: AppRouter.Destination.client(client.slug)) {
                    ClientRow(client: client, retainer: retainers.first(where: { $0.client == client.slug })?.retainer)
                }
                .buttonStyle(.plain)
                Hairline()
            }
        }
    }
}

private struct ClientRow: View {
    var client: Client
    var retainer: Retainer?
    @State private var hovering = false

    var body: some View {
        HStack(spacing: 10) {
            Circle().fill(Color(hex: client.color) ?? Theme.tertiary).frame(width: 8, height: 8)
            Text(client.name).font(Theme.body).lineLimit(2)
            if let status = client.status, status != "active" { Text(status.capitalized).font(Theme.small).foregroundStyle(Theme.secondary) }
            Spacer(minLength: 4)
            if client.retainerHours != nil, let retainer, retainer.available { RetainerPaceChip(retainer: retainer).fixedSize() }
            Text("\(client.openCount ?? 0) open").font(Theme.small).foregroundStyle(Theme.secondary).monospacedDigit()
        }
        .padding(.horizontal, 24).frame(minHeight: 38).padding(.vertical, Theme.scale > 1 ? 6 : 0)
        .background(hovering ? Theme.hover : .clear)
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
        .accessibilityElement(children: .combine)
    }
}

struct ClientDetailScreen: View {
    @Environment(AppSession.self) private var session
    var slug: String
    @State private var editing: Client?
    @State private var noting = false
    @Environment(AppRouter.self) private var router

    var body: some View {
        Loaded(load: { [slug] session in try await session.get("/clients/\(slug)") as ClientDetail }, syncScope: { _ in ["client": slug] }) { detail, _ in
            VStack(spacing: 0) {
                PageTitle(title: detail.client.name, subtitle: [(detail.client.status ?? "active") == "active" ? nil : detail.client.status?.capitalized, detail.client.clickupWorkspace?.name.map { "ClickUp: \($0)" }, ClientDraft.describe(detail.client.rhythm).nilIfEmpty.map { "Planned on \($0)" }].compactMap { $0 }.joined(separator: ". ").nilIfEmpty) {
                    HStack(spacing: 8) {
                        Button { editing = detail.client } label: { Label("Edit", icon: "pencil") }.buttonStyle(.quiet).help("Edit the client")
                        Button { Task { await copySummary() } } label: { Label("Copy weekly summary", icon: "clipboard") }.buttonStyle(.quiet)
                        MoreMenu {
                            Section {
                                Button("New note", icon: "notebook-pen") { noting = true }
                                #if os(macOS)
                                Button("Record meeting", icon: "mic") { CallTranscription.shared.recordRequest = CTRecordRequest(client: slug) }
                                    .disabled(CallTranscription.shared.recorder.isRecording)
                                #endif
                            }
                            Section { Button(detail.client.status == "paused" ? "Resume or hand off" : "Hand off or pause", icon: "circle-pause") { router.clientPauseSlug = slug; router.push(.clientPause) } }
                        }
                    }
                }
                // Where its active projects live at each source; with several projects each link says which.
                QuickLinksRow(links: QuickLinks.build(for: detail.projects.filter { ($0.status ?? "active") == "active" }, prefix: false))
                Hairline()
                ScrollView {
                    VStack(spacing: 0) {
                        if detail.client.retainerHours != nil { RetainerSection(client: detail.client) }
                        ClientUsageSection(slug: detail.client.slug)
                        ClientTimelineSection(projects: detail.projects)
                        GroupHeader(title: "Projects", icon: "folder-kanban")
                        ForEach(detail.projects) { project in
                            NavigationLink(value: AppRouter.Destination.project("\(detail.client.slug)/\(project.slug)")) { ProjectRow(project: project, showClient: false) }.buttonStyle(.plain)
                            Hairline()
                        }
                        let own = detail.tasks.filter { !$0.isDone }
                        if !own.isEmpty { TaskSections(sections: [TaskSection(title: "For the client as a whole", tasks: own)], showClient: false, showProject: false, empty: "") }
                        NotesSection(clientSlug: detail.client.slug)
                    }
                }
            }
        }
        .newTaskToolbar()
        .sheet(item: $editing) { client in ClientFormView(client: client).environment(session) }
        .sheet(isPresented: $noting) {
            NewNoteView(projectId: nil, clientSlug: slug, taskId: nil) { note in router.path.append(.note(note.id)) }.environment(session)
        }
    }

    private func copySummary() async {
        do {
            let result: ClientSummary = try await session.get("/clients/\(slug)/summary")
            Pasteboard.copy(result.markdown)
            session.show(.success, "Copied the week's summary")
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// The page's lesser actions, behind one ••• button.
struct MoreMenu<Items: View>: View {
    @ViewBuilder var items: Items

    var body: some View {
        Menu { items.menuIcons() } label: { Lucide("ellipsis", size: 16) }
            .menuStyle(.button).buttonStyle(.quiet).menuIndicator(.hidden).fixedSize()
            .accessibilityLabel("More")
            .help("More")
    }
}
