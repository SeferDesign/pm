import SwiftUI

// The pages of the web app for projects and clients.

// MARK: Projects and clients

struct ProjectRow: View {
    var project: Project
    @State private var hovering = false

    var body: some View {
        HStack(spacing: 10) {
            Circle().fill(Color(hex: project.clientColor) ?? Theme.tertiary).frame(width: 8, height: 8)
            Text(project.name).font(Theme.body).lineLimit(2)
            if let client = project.clientName { Text(client).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
            Spacer(minLength: 4)
            if let target = project.targetDate { Chip(Theme.scale > 1 ? Day.short(target) : "Due \(Day.short(target))", icon: "flag", tint: target < Day.today() ? Theme.danger : Theme.secondary) }
            if let active = project.activeCount, active > 0 { Chip(Theme.scale > 1 ? "\(active)" : "\(active) in progress", icon: "circle-dot", tint: Theme.inProgress) }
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
                    Button { router.push(.scope) } label: { Label("Scope a Project", icon: "ruler") }.buttonStyle(.quiet)
                    Button { creating = true } label: { Label("Add project", icon: "plus") }.buttonStyle(.quiet)
                }
                Hairline()
                Loaded(load: { session in try await session.get("/projects", query: ["status": "all"]) as [Project] }) { all, _ in
                    HStack(spacing: 10) {
                        SearchField(prompt: "Search projects", text: $search)
                        RichMenuPicker(selection: $clientSlug, options: clientOptions(of: all)).fixedSize()
                        RichMenuPicker(selection: $status, options: [
                            .init("active", "Active", mark: .symbol("circle-dot", Theme.inProgress)),
                            .init("paused", "Paused", mark: .symbol("circle-pause", Theme.secondary)),
                            .init("done", "Done", mark: .symbol("circle-check", Theme.success)),
                            .init("all", "All", mark: .symbol("layers"))
                        ]).fixedSize()
                    }
                    .padding(.horizontal, 14).padding(.vertical, 8)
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
                                        NavigationLink(value: AppRouter.Destination.project("\(project.clientSlug ?? "")/\(project.slug)")) { ProjectRow(project: project) }.buttonStyle(.plain)
                                        Hairline()
                                    }
                                } header: { GroupHeader(title: client, count: list.count) }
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
                PageTitle(title: detail.project.name, subtitle: [(detail.project.status ?? "active") == "active" ? nil : detail.project.status?.capitalized, detail.project.description?.nilIfEmpty].compactMap { $0 }.joined(separator: " · ").nilIfEmpty) {
                    // On the Mac these are in the window's toolbar.
                    #if !os(macOS)
                    HStack(spacing: 8) {
                        projectStatePicker
                        Button { router.openScope(project: detail.project.id) } label: { Label("Scope Work", icon: "ruler") }.buttonStyle(.quiet)
                        Button { editing = detail.project } label: { Label("Edit", icon: "pencil") }.buttonStyle(.quiet)
                        Button(role: .destructive) { deleting = detail.project } label: { Label("Delete", icon: "trash-2") }.buttonStyle(.quiet)
                    }
                    #endif
                }
                // The client, and where the project lives at each source, each a link (as on the web).
                QuickLinksRow(links: QuickLinks.build(for: [detail.project])) {
                    ClientLinkChip(project: detail.project) { slug in router.open(.client(slug)) }
                }
                Hairline()
                ScrollView {
                    VStack(spacing: 0) {
                        ProjectTimelineSection(project: detail.project)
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
            #if os(macOS)
            .toolbar {
                ToolbarItemGroup(placement: .primaryAction) {
                    projectStatePicker
                    Button { editing = detail.project } label: { Label("Edit", icon: "pencil").labelStyle(.titleAndIcon) }.help("Edit the project")
                    Menu {
                        Section { Button("Scope Work", icon: "ruler") { router.openScope(project: detail.project.id) } }
                        Section { Button("Delete", icon: "trash-2", role: .destructive) { deleting = detail.project } }
                    } label: { Lucide("ellipsis", size: 16) }
                    .menuIcons().help("More").accessibilityLabel("More")
                }
            }
            #endif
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
    @State private var creating = false
    /// Which clients to list: the active ones unless told otherwise.
    @State private var status = "active"

    var body: some View {
        PageStack(stacked: stacked) {
            VStack(spacing: 0) {
                PageTitle(title: "Clients") {
                    Button { router.clientPauseSlug = nil; router.push(.clientPause) } label: { Label("Hand Off or Pause", icon: "circle-pause") }.buttonStyle(.quiet)
                    Button { router.push(.onboarding) } label: { Label("Onboard Client", icon: "rocket") }.buttonStyle(.quiet)
                    Button { creating = true } label: { Label("Add client", icon: "plus") }.buttonStyle(.quiet)
                }
                Hairline()
                Loaded(load: { session in try await session.get("/clients", query: ["status": "all"]) as [Client] }) { all, _ in
                    HStack(spacing: 10) {
                        RichMenuPicker(selection: $status, options: [
                            .init("active", "Active", mark: .symbol("circle-dot", Theme.inProgress)),
                            .init("paused", "Paused", mark: .symbol("circle-pause", Theme.secondary)),
                            .init("done", "Done", mark: .symbol("circle-check", Theme.success)),
                            .init("all", "All", mark: .symbol("layers"))
                        ]).fixedSize()
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 8)
                    Hairline()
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
        .sheet(isPresented: $creating) {
            ClientFormView { client in router.open(.client(client.slug)) }.environment(Shared.session)
        }
    }
}

/// The clients as cards, two to a row where there is room (one on a phone): a ring of the retainer's hours used (when it has one and Biz could be read),
/// the client's name and colour, how it is doing against its pace, and what is open.
struct ClientsList: View {
    var clients: [Client]
    var retainers: [RetainerItem]

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 340), spacing: 16, alignment: .top)], spacing: 16) {
            ForEach(clients) { client in
                NavigationLink(value: AppRouter.Destination.client(client.slug)) {
                    ClientCard(client: client, retainer: retainers.first(where: { $0.client == client.slug })?.retainer)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 24).padding(.vertical, 20)
    }
}

/// One client: the retainer ring on the left (nothing to ring without a retainer: just the open count), then the name, pace and what is open.
private struct ClientCard: View {
    var client: Client
    var retainer: Retainer?
    @State private var hovering = false

    private var ringTint: Color { retainer?.over == true ? Theme.danger : retainer?.pace == "ahead" ? Theme.inProgress : Theme.accent }
    private var fill: Double {
        guard let retainer, retainer.available, let used = retainer.usedMinutes, let total = retainer.retainerMinutes else { return 0 }
        return min(Double(used) / Double(max(total, 1)), 1)
    }

    private var ring: some View {
        ZStack {
            Circle().stroke(Theme.raised, lineWidth: 8)
            Circle().trim(from: 0, to: fill).stroke(ringTint, style: StrokeStyle(lineWidth: 8, lineCap: .butt)).rotationEffect(.degrees(-90))
            VStack(spacing: 1) {
                if let retainer, retainer.available, let used = retainer.usedMinutes, let total = retainer.retainerMinutes {
                    Text(Retainer.halfHours(used)).font(.system(size: 19, weight: .semibold)).monospacedDigit().foregroundStyle(Theme.primary)
                    Text("of \(Retainer.halfHours(total))").font(Theme.tiny).foregroundStyle(Theme.tertiary)
                } else {
                    Text("\(client.openCount ?? 0)").font(.system(size: 19, weight: .semibold)).monospacedDigit().foregroundStyle(Theme.primary)
                    Text("open").font(Theme.tiny).foregroundStyle(Theme.tertiary)
                }
            }
        }
        .frame(width: 84, height: 84)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(retainer?.available == true ? "\(retainer?.percent ?? 0) percent of the retainer used" : "\(client.openCount ?? 0) open tasks")
    }

    private var pace: some View {
        Group {
            if client.retainerHours != nil {
                if let retainer {
                    if retainer.available { RetainerPaceChip(retainer: retainer).fixedSize() }
                    else { Text("Retainer not read").font(Theme.small).foregroundStyle(Theme.secondary) }
                } else {
                    Text("Reading Biz…").font(Theme.small).foregroundStyle(Theme.secondary)
                }
            } else {
                Text("No retainer").font(Theme.small).foregroundStyle(Theme.tertiary)
            }
        }
    }

    var body: some View {
        HStack(spacing: 20) {
            ring
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) {
                    Circle().fill(Color(hex: client.color) ?? Theme.tertiary).frame(width: 8, height: 8)
                    Text(client.name).font(.system(size: 17, weight: .semibold)).foregroundStyle(Theme.primary).lineLimit(1)
                    if let status = client.status, status != "active" { Text(status.capitalized).font(Theme.small).foregroundStyle(Theme.secondary) }
                }
                pace
                Text("\(client.projectCount ?? 0) projects · \(client.openCount ?? 0) open").font(Theme.body).foregroundStyle(Theme.secondary)
            }
            Spacer(minLength: 0)
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(hovering ? Theme.hover : Theme.canvas, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.divider, lineWidth: 1))
        .contentShape(RoundedRectangle(cornerRadius: 10))
        .onHover { hovering = $0 }
        .accessibilityElement(children: .combine)
    }
}

struct ClientDetailScreen: View {
    @Environment(AppSession.self) private var session
    var slug: String
    @State private var summary: String?
    @State private var editing: Client?
    @State private var showingSummary = false
    @Environment(AppRouter.self) private var router

    var body: some View {
        Loaded(load: { [slug] session in try await session.get("/clients/\(slug)") as ClientDetail }, syncScope: { _ in ["client": slug] }) { detail, _ in
            VStack(spacing: 0) {
                PageTitle(title: detail.client.name, subtitle: [(detail.client.status ?? "active") == "active" ? nil : detail.client.status?.capitalized, "\(detail.projects.count) projects", detail.client.linearInitiative?.name.map { "Linear: \($0)" }, detail.client.clickupWorkspace?.name.map { "ClickUp: \($0)" }, ClientDraft.describe(detail.client.rhythm).nilIfEmpty.map { "Planned on \($0)" }].compactMap { $0 }.joined(separator: " · ")) {
                    // On the Mac these are in the window's toolbar.
                    #if !os(macOS)
                    HStack(spacing: 8) {
                        Button { editing = detail.client } label: { Label("Edit", icon: "pencil") }.buttonStyle(.quiet)
                        Button { router.clientPauseSlug = slug; router.push(.clientPause) } label: { Label(detail.client.status == "paused" ? "Resume or Hand Off" : "Hand Off or Pause", icon: "circle-pause") }.buttonStyle(.quiet)
                        Button { showingSummary = true } label: { Label("Week's summary", icon: "file-text") }.buttonStyle(.quiet)
                        Button { Task { await copySummary() } } label: { Label("Copy the week's summary", icon: "clipboard") }.buttonStyle(.quiet)
                    }
                    #endif
                }
                // Where its active projects live at each source; with several projects each link says which.
                QuickLinksRow(links: QuickLinks.build(for: detail.projects.filter { ($0.status ?? "active") == "active" }, prefix: detail.projects.count > 1))
                Hairline()
                ScrollView {
                    VStack(spacing: 0) {
                        if detail.client.retainerHours != nil { RetainerSection(client: detail.client) }
                        ClientUsageSection(slug: detail.client.slug)
                        ClientTimelineSection(projects: detail.projects)
                        GroupHeader(title: "Projects", count: detail.projects.count, icon: "folder-kanban")
                        ForEach(detail.projects) { project in
                            NavigationLink(value: AppRouter.Destination.project("\(detail.client.slug)/\(project.slug)")) { ProjectRow(project: project) }.buttonStyle(.plain)
                            Hairline()
                        }
                        TaskSections(sections: [TaskSection(title: "For the client as a whole", tasks: detail.tasks.filter { !$0.isDone })], showClient: false, showProject: false, empty: "")
                        NotesSection(clientSlug: detail.client.slug)
                    }
                }
            }
            #if os(macOS)
            .toolbar {
                ToolbarItemGroup(placement: .primaryAction) {
                    Button { editing = detail.client } label: { Label("Edit", icon: "pencil").labelStyle(.titleAndIcon) }.help("Edit the client")
                    Button { router.clientPauseSlug = slug; router.push(.clientPause) } label: { Label(detail.client.status == "paused" ? "Resume or Hand Off" : "Hand Off or Pause", icon: "circle-pause").labelStyle(.titleAndIcon) }.help("Going away, or handing the client over")
                    Button { showingSummary = true } label: { Label("Week's summary", icon: "file-text").labelStyle(.titleAndIcon) }.help("Read the week's summary")
                    Button { Task { await copySummary() } } label: { Label("Copy the week's summary", icon: "clipboard").labelStyle(.titleAndIcon) }
                }
            }
            #endif
        }
        .newTaskToolbar()
        .sheet(item: $editing) { client in ClientFormView(client: client).environment(session) }
        .sheet(isPresented: $showingSummary) { ClientSummarySheet(slug: slug).environment(session) }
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

/// A client's week as the update the web app's Summary tab shows and copies: done, in progress, waiting, coming up, and one line on the
/// retainer's hours when Biz could be read. The text is the server's, so what you read here is what you paste.
struct ClientSummarySheet: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    var slug: String
    @State private var days = 7
    @State private var summary: ClientSummary?
    @State private var failure: String?

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Text("Week's summary").font(Theme.heading).foregroundStyle(Theme.primary)
                Spacer()
                Picker("Look back", selection: $days) {
                    Text("7 days").tag(7)
                    Text("14 days").tag(14)
                    Text("30 days").tag(30)
                }
                .pickerStyle(.segmented).labelsHidden().fixedSize()
                Button { copy() } label: { Label("Copy as markdown", icon: "clipboard").labelStyle(.titleAndIcon) }
                    .buttonStyle(.quiet).disabled(summary == nil)
                Button("Done") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.quiet)
            }
            .padding(12)
            Hairline()
            ScrollView {
                Group {
                    if let summary {
                        Text(summary.markdown).font(Theme.mono).foregroundStyle(Theme.primary).textSelection(.enabled)
                    } else if let failure {
                        Text(failure).font(Theme.small).foregroundStyle(Theme.danger)
                    } else {
                        ProgressView().controlSize(.small)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading).padding(16)
            }
        }
        #if os(macOS)
        .frame(width: 560, height: 560)
        #endif
        .task(id: days) {
            do {
                summary = try await session.get("/clients/\(APIClient.segment(slug))/summary", query: ["days": String(days)])
                failure = nil
            } catch {
                failure = error.localizedDescription
            }
        }
    }

    private func copy() {
        guard let summary else { return }
        Pasteboard.copy(summary.markdown)
        session.show(.success, "Copied the week's summary")
    }
}
