import SwiftUI
import SeferUI
import SeferBrand

// The pages of the web app for projects and clients.

// MARK: Projects and clients

struct ProjectRow: View {
    var project: Project
    /// Left out under a client's own header or page.
    var showClient = true
    /// Say "Paused" or "Done", for a list that can hold them.
    var marksStatus = false
    @State private var hovering = false
    @Environment(\.brandCalm) private var calm
    /// The Mac's calm page.
    private var designed: Bool {
        #if os(macOS)
        calm
        #else
        false
        #endif
    }

    var body: some View {
        if designed { calmBody } else { chipBody }
    }

    private var calmBody: some View {
        HStack(spacing: 12) {
            Circle().fill(Color(hex: project.clientColor) ?? Theme.tertiary).frame(width: 8, height: 8).frame(width: 15)
            Text(project.name).font(BrandFont.sized(14)).lineLimit(2)
            if showClient, let client = project.clientName { MetaText(project.clientShort ?? client).help(client).accessibilityLabel(client) }
            Spacer(minLength: 8)
            if marksStatus, let status = project.status, status != "active" { MetaText(status.capitalized) }
            if let late = project.earliestDay, late < Day.today() { MetaText("Late \(Day.short(late))", isDanger: true) }
            if let target = project.targetDate { MetaText(Day.short(target), icon: "flag", isDanger: target < Day.today()).accessibilityLabel("\(target < Day.today() ? "Was due" : "Due") \(Day.short(target))") }
            MetaText("\(project.openCount ?? 0) open").monospacedDigit().frame(width: 56, alignment: .trailing)
        }
        .padding(.horizontal, 10).frame(minHeight: 36)
        .background(hovering ? Theme.hover : .clear, in: RoundedRectangle(cornerRadius: BrandLayout.radiusMedium))
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
    }

    private var chipBody: some View {
        HStack(spacing: 10) {
            Circle().fill(Color(hex: project.clientColor) ?? Theme.tertiary).frame(width: 8, height: 8)
            Text(project.name).font(Theme.body).lineLimit(2)
            if showClient, let client = project.clientName { Text(project.clientShort ?? client).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1).accessibilityLabel(client) }
            Spacer(minLength: 4)
            if let target = project.targetDate {
                Chip(Day.short(target), icon: target < Day.today() ? "calendar-x" : "flag", tint: target < Day.today() ? Theme.danger : Theme.secondary)
                    .accessibilityLabel("\(target < Day.today() ? "Was due" : "Due") \(Day.short(target))")
            }
            if marksStatus, let status = project.status, status != "active" { Text(status.capitalized).font(Theme.small).foregroundStyle(Theme.secondary) }
            LateChip(day: project.earliestDay)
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
    @Environment(AppSession.self) private var session
    /// False inside the iPhone's More stack, which pushes the projects itself.
    var stacked = true
    @State private var creating = false
    /// Which projects to list: the active ones unless told otherwise.
    @State private var status = "active"
    /// The client's slug to list projects for; empty for every client.
    @State private var clientSlug = ""
    @State private var search = ""
    @FocusState private var searching: Bool
    /// The row the keyboard is on.
    @State private var cursor: Int?
    @State private var addingFor: ClientID?
    @State private var editing: Project?
    /// The clients whose projects are folded away, by name; kept between visits.
    @State private var folded = Set(UserDefaults.standard.stringArray(forKey: "folded.projects") ?? [])

    private struct ClientID: Identifiable { let id: Int }
    /// The calm page's search row, asked for from the Filter menu or with ⌘F.
    @State private var showsSearch = false
    @Environment(\.brandCalm) private var calm
    /// The Mac's calm page.
    private var designed: Bool {
        #if os(macOS)
        calm
        #else
        false
        #endif
    }

    private static let statuses = [("active", "Active"), ("paused", "Paused"), ("done", "Done"), ("all", "All")].map { (value: $0.0, title: $0.1) }

    private var showsSearchRow: Bool { !designed || showsSearch || !search.isEmpty || !clientSlug.isEmpty }

    private func startSearch() {
        showsSearch = true
        Task { searching = true }
    }

    #if os(macOS)
    private var headerControls: some View {
        HStack(spacing: 14) {
            HeaderChoice(label: "Status", selection: $status, options: Self.statuses).padding(.trailing, 4)
            HeaderMenu(icon: "list-filter", label: "Filter", on: !search.isEmpty || !clientSlug.isEmpty) {
                Button("Search", icon: "search") { startSearch() }
                Menu {
                    Picker("Client", selection: $clientSlug) {
                        Text("All clients").tag("")
                        ForEach(session.projects.clientNames, id: \.slug) { Text($0.name).tag($0.slug) }
                    }
                    .pickerStyle(.inline).labelsHidden()
                } label: { Label("Client", icon: "users") }
            }
            Button { creating = true } label: { HeaderIcon("plus") }.buttonStyle(.hoverIcon).help("Add project").accessibilityLabel("Add project")
            HeaderMenu(icon: "ellipsis", label: "More") {
                Button("Scope a project", icon: "ruler") { router.push(.scope) }
                Button("New task", icon: "plus") { router.startNewTask() }
            }
        }
    }
    #endif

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
                PageTitle(title: "Projects", newTask: !designed) {
                    if designed {
                        #if os(macOS)
                        headerControls
                        #endif
                    } else {
                        Button { router.push(.scope) } label: { Label("Scope a project", icon: "ruler") }.buttonStyle(.quiet)
                        Button { creating = true } label: { Label("Add project", icon: "plus") }.buttonStyle(.quiet)
                    }
                }
                HeaderRule()
                Loaded(load: { session in try await session.get("/projects", query: ["status": "all"]) as [Project] }) { all, _ in
                    let needle = search.trimmingCharacters(in: .whitespaces)
                    let projects = all.filter { project in
                        (status == "all" || (project.status ?? "active") == status)
                            && (clientSlug.isEmpty || project.clientSlug == clientSlug)
                            && (needle.isEmpty || [project.name, project.slug, project.clientName, project.description].contains { $0?.localizedCaseInsensitiveContains(needle) == true })
                    }
                    let groups = Dictionary(grouping: projects) { $0.clientName ?? "No client" }.sorted { $0.key.localizedCaseInsensitiveCompare($1.key) == .orderedAscending }
                    if showsSearchRow {
                    FilterBar(isActive: !search.isEmpty || !clientSlug.isEmpty || (!designed && status != "active"), onClear: { search = ""; clientSlug = ""; showsSearch = false; if !designed { status = "active" } }) {
                        SearchField("Search projects", text: $search, focus: $searching).frame(width: 200)
                            .findShortcut($searching)
                            .onKeyPress(.escape) { search = ""; searching = false; showsSearch = false; return .handled }
                            .onKeyPress(.downArrow) {
                                searching = false
                                // From nil, so the list takes the keyboard even when the cursor was already there.
                                cursor = nil
                                Task { cursor = groups.first { !folded.contains($0.key) }?.value.first?.id }
                                return .handled
                            }
                        if !designed || !clientSlug.isEmpty {
                            RichMenuPicker(selection: $clientSlug, collapsedAt: "", label: "Client", options: clientOptions(of: all)).fixedSize()
                        }
                        if !designed {
                            RichMenuPicker(selection: $status, collapsedAt: "active", label: "Status", options: [
                                .init("active", "Active", mark: .symbol("circle-dot", Theme.inProgress)),
                                .init("paused", "Paused", mark: .symbol("circle-pause", Theme.secondary)),
                                .init("done", "Done", mark: .symbol("circle-check", Theme.success)),
                                .init("all", "All", mark: .symbol("layers"))
                            ]).fixedSize()
                        }
                    }
                    Hairline()
                    }
                    if projects.isEmpty {
                        Text(needle.isEmpty ? "No \(status == "all" ? "" : status + " ")projects." : "No projects match.").font(Theme.body).foregroundStyle(Theme.secondary).frame(maxWidth: .infinity, alignment: .leading).padding(14)
                    }
                    ScrollView {
                        LazyVStack(spacing: 0, pinnedViews: [.sectionHeaders]) {
                            ForEach(groups, id: \.key) { client, list in
                                ProjectGroup(projects: list, folded: folded.contains(client), marksStatus: status != "active", cursor: cursor, edit: { editing = $0 }) {
                                    clientHeader(client, list.first)
                                }
                            }
                        }
                        .padding(.horizontal, designed ? 14 : Theme.listInset)
                    }
                        .scrollColumn(inset: 24)
                    .listKeys(groups.filter { !folded.contains($0.key) }.flatMap { $0.value.map(\.id) }, selection: $cursor) { id in
                        if let project = projects.first(where: { $0.id == id }) { router.open(.project(project.ref)) }
                    }
                }
            }
            .pageSheet()
            .taskPane()
            .newTaskToolbar()
            .launcherToolbar()
            // ⌘F brings the search row out.
            .background {
                if designed && !showsSearchRow {
                    Button("Search") { startSearch() }.keyboardShortcut("f", modifiers: .command).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
                }
            }
        }
        .sheet(isPresented: $creating) {
            ProjectFormView { project in router.open(.project(project.ref)) }.environment(Shared.session)
        }
        .sheet(item: $addingFor) { client in
            ProjectFormView(clientId: client.id) { project in router.open(.project(project.ref)) }.environment(Shared.session)
        }
        .sheet(item: $editing) { project in ProjectFormView(editing: project).environment(Shared.session) }
    }

    /// A client's header folds its projects away; the plus adds one, and its menu opens the client.
    @ViewBuilder private func clientHeader(_ name: String, _ project: Project?) -> some View {
        let collapsed = Binding(get: { folded.contains(name) }, set: { value in
            if value { folded.insert(name) } else { folded.remove(name) }
            UserDefaults.standard.set(folded.sorted(), forKey: "folded.projects")
        })
        if let slug = project?.clientSlug, let id = project?.clientId {
            GroupHeader(title: name, collapsed: collapsed, onHover: true) {
                Button { addingFor = ClientID(id: id) } label: { Lucide("plus") }
                    .buttonStyle(.quiet).help("Add project for \(name)").accessibilityLabel("Add project for \(name)")
            }
            .contextMenu {
                Group {
                    Button("Add project", icon: "plus") { addingFor = ClientID(id: id) }
                    Button("Open client", icon: "users") { router.open(.client(slug)) }
                }
                .menuIcons()
            }
        } else {
            GroupHeader(title: name, collapsed: collapsed)
        }
    }
}

/// One client's projects as a card under its heading, as a group of tasks is.
struct ProjectGroup<Header: View>: View {
    var projects: [Project]
    var folded: Bool
    var marksStatus = false
    var cursor: Int?
    var edit: (Project) -> Void = { _ in }
    @ViewBuilder var header: Header
    @Environment(\.brandCalm) private var calm
    /// The Mac's calm page.
    private var designed: Bool {
        #if os(macOS)
        calm
        #else
        false
        #endif
    }

    var body: some View {
        Section {
            if !folded {
                ForEach(projects) { project in
                    VStack(spacing: 0) {
                        NavigationLink(value: AppRouter.Destination.project(project.ref)) { ProjectRow(project: project, showClient: false, marksStatus: marksStatus) }
                            .buttonStyle(.plain)
                            .listSelected(cursor == project.id)
                            .contextMenu { ProjectMenu(project: project) { edit(project) } }
                        if !designed && project.id != projects.last?.id { Hairline() }
                    }
                    .groupCardBody()
                    .id(project.id)
                }
            }
        } header: {
            header.groupCardHeader(folded: folded).padding(.top, Theme.listGap / 2).background(Theme.canvas)
        } footer: {
            if !folded { GroupCardEnd() }
            Color.clear.frame(height: Theme.listGap / 2)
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
    @State private var targeting = false
    @State private var target = Date.now
    @Environment(\.brandCalm) private var calm
    /// The Mac's calm page.
    private var designed: Bool {
        #if os(macOS)
        calm
        #else
        false
        #endif
    }

    /// Which of the project's tasks to list.
    private var projectStatePicker: some View {
        RichMenuPicker(selection: $state, collapsedAt: "open", label: "Tasks", options: [
            .init("open", "Open", mark: .symbol("circle")),
            .init("done", "Closed", mark: .symbol("circle-check", Theme.success)),
            .init("completed", "Completed", mark: .symbol("circle-check", Theme.success)),
            .init("not_planned", "Not planned", mark: .symbol("circle-x", Theme.secondary)),
            .init("all", "All", mark: .symbol("layers"))
        ]).fixedSize()
    }

    var body: some View {
        Loaded(load: { [ref, state] session in try await session.get("/projects/\(APIClient.segment(ref))", query: ["state": state]) as ProjectDetail }, syncScope: { ["project": String($0.project.id)] }) { detail, _ in
            if designed {
                #if os(macOS)
                calmPage(detail)
                #endif
            } else {
                page(detail)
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
        .sheet(isPresented: $targeting) {
            VStack(alignment: .trailing, spacing: 10) {
                DatePicker("Target date", selection: $target, displayedComponents: .date).datePickerStyle(.graphical).labelsHidden()
                HStack {
                    Button("Cancel") { targeting = false }.keyboardShortcut(.cancelAction).buttonStyle(.cancel)
                    Button("Save") {
                        targeting = false
                        if let id = editingProjectId { Task { await session.changeProject(id, ["target_date": .string(Day.string(target))]) } }
                    }.keyboardShortcut(.defaultAction).buttonStyle(.prominent)
                }
            }
            .padding(16).frame(minWidth: 280)
            .presentationDetents([.medium])
        }
        .confirmationDialog("Remove \(deleting?.name ?? "this project") from pm?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible) {
            Button("Remove project", role: .destructive) {
                if let project = deleting { Task { await remove(project) } }
            }
        } message: {
            Text("Its tasks stop showing here. Nothing changes at GitHub, ClickUp, Linear or Jira, and its notes stay where they are.")
        }
    }

    private func page(_ detail: ProjectDetail) -> some View {
        VStack(spacing: 0) {
            PageTitle(title: detail.project.name, subtitle: [(detail.project.status ?? "active") == "active" ? nil : detail.project.status?.capitalized, detail.project.description?.nilIfEmpty].compactMap { $0 }.joined(separator: ". ").nilIfEmpty) {
                HStack(spacing: 8) {
                    Button { editing = detail.project } label: { Label("Edit", icon: "pencil") }.buttonStyle(.quiet).help("Edit the project").keyboardShortcut("e", modifiers: .command)
                    MoreMenu { menu(detail) }
                }
            }
            // The client, and where the project lives at each source, each a link (as on the web).
            QuickLinksRow(links: QuickLinks.build(for: [detail.project])) {
                ClientLinkChip(project: detail.project) { slug in router.open(.client(slug)) }
            }
            HeaderRule()
            ScrollView {
                VStack(spacing: 0) {
                    ProjectTimelineSection(project: detail.project)
                        .onAppear { editingProjectId = detail.project.id }
                    let open = detail.tasks.filter { !$0.isDone }
                    HStack {
                        Spacer()
                        projectStatePicker
                    }
                    .padding(.horizontal, 14).padding(.vertical, 4)
                    if state == "open" && open.isEmpty {
                        HStack(spacing: 12) {
                            Text("No open tasks.").font(Theme.body).foregroundStyle(Theme.secondary)
                            Button { router.startNewTask(client: detail.project.clientSlug, projectId: detail.project.id) } label: { Label("New task", icon: "plus") }.buttonStyle(.quiet)
                            Spacer()
                        }
                        .padding(20)
                    } else {
                        TaskSections(sections: state == "open" ? [
                            TaskSection(title: "In progress", tasks: TaskOrder.snoozedLast(open.filter(\.isActive)), icon: "circle-dot"),
                            TaskSection(title: "Open", tasks: TaskOrder.snoozedLast(open.filter { !$0.isActive }), icon: "circle-dashed")
                        ] : [
                            TaskSection(title: state == "completed" ? "Completed" : state == "not_planned" ? "Not planned" : state == "done" ? "Closed" : "All", tasks: detail.tasks)
                        ], showClient: false, showProject: false, empty: "No tasks.")
                    }
                    NotesSection(projectId: detail.project.id)
                    ProjectNotificationsSection(project: detail.project)
                }
            }
                .scrollColumn(inset: 24)
            .taskKeys()
        }
    }

    /// The open tasks in two groups, or the finished ones asked for.
    private func sections(_ detail: ProjectDetail) -> [TaskSection] {
        let open = detail.tasks.filter { !$0.isDone }
        return state == "open" ? [
            TaskSection(title: "In progress", tasks: TaskOrder.snoozedLast(open.filter(\.isActive)), icon: designed ? nil : "circle-dot"),
            TaskSection(title: "Open", tasks: TaskOrder.snoozedLast(open.filter { !$0.isActive }), icon: designed ? nil : "circle-dashed")
        ] : [
            TaskSection(title: state == "completed" ? "Completed" : state == "not_planned" ? "Not planned" : state == "done" ? "Closed" : "All", tasks: detail.tasks)
        ]
    }

    @ViewBuilder private func menu(_ detail: ProjectDetail) -> some View {
        ProjectStatusSection(project: detail.project)
        Section {
            if designed { Button("Edit", icon: "pencil") { editing = detail.project } }
            Button("Set target date…", icon: "flag") { pickTarget(detail.project) }
            Button(session.pinnedProjectIDs.contains(detail.project.id) ? "Unpin from sidebar" : "Pin to sidebar", icon: session.pinnedProjectIDs.contains(detail.project.id) ? "pin-off" : "pin") {
                Task { await session.togglePin(detail.project.id) }
            }
        }
        Section {
            let open = detail.tasks.filter { !$0.isDone }
            if designed && open.count > 1 {
                Button(session.bulk.selecting ? "Stop selecting" : "Select", icon: "square-check") { if session.bulk.selecting { session.bulk.stop() } else { session.bulk.begin(sections(detail).flatMap(\.allTasks)) } }
            }
            Button("Scope work", icon: "ruler") { router.openScope(project: detail.project.id) }
            Button("New note", icon: "notebook-pen") { noting = true }
            #if os(macOS)
            Button("Record meeting", icon: "mic") { CallTranscription.shared.recordRequest = CTRecordRequest(project: detail.project.id) }
                .disabled(CallTranscription.shared.recorder.isRecording)
            #endif
        }
        Section { Button("Delete project", icon: "trash-2", role: .destructive) { deleting = detail.project } }
    }

    private func pickTarget(_ project: Project) {
        target = project.targetDate.flatMap(Day.date) ?? .now
        targeting = true
    }

    #if os(macOS)
    /// The client, the target and where the project lives, on one line.
    private func facts(_ project: Project) -> some View {
        FlowLayout(spacing: 14) {
            ClientLinkChip(project: project) { router.open(.client($0)) }
            if let status = project.status, status != "active" { Text(status.capitalized) }
            if let day = project.targetDate {
                Button("Target \(Day.short(day))") { pickTarget(project) }.buttonStyle(.plain).help("Set target date")
                    .foregroundStyle(day < Day.today() ? Theme.danger : Theme.secondary)
            }
            ForEach(QuickLinks.build(for: [project])) { link in
                Link(destination: SourceLinks.destination(for: link.url, source: link.source)) {
                    HStack(spacing: 6) { SourceLogo(source: link.source, size: 13); Text(link.label).lineLimit(1) }
                }
                .buttonStyle(.plain).help(link.url.absoluteString).accessibilityLabel("\(TaskSource.name(link.source)): \(link.label)")
            }
        }
        .font(BrandFont.sized(13)).foregroundStyle(Theme.secondary)
    }

    private func calmPage(_ detail: ProjectDetail) -> some View {
        let project = detail.project
        return VStack(spacing: 0) {
            MacDetailHeader(back: router.backName(client: project.clientName), title: project.name) {
                HeaderMenu(icon: "list-filter", label: "Tasks shown", on: state != "open") {
                    Picker("Tasks", selection: $state) {
                        Text("Open").tag("open")
                        Text("Closed").tag("done")
                        Text("Completed").tag("completed")
                        Text("Not planned").tag("not_planned")
                        Text("All").tag("all")
                    }
                    .pickerStyle(.inline).labelsHidden()
                }
                Button { router.startNewTask(client: project.clientSlug, projectId: project.id) } label: { HeaderIcon("plus") }
                    .buttonStyle(.hoverIcon).help("New task").accessibilityLabel("New task")
                HeaderMenu(icon: "ellipsis", label: "More") { menu(detail) }
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if let description = project.description, !description.trimmingCharacters(in: .whitespaces).isEmpty {
                        Text(description).font(BrandFont.sized(14)).foregroundStyle(Theme.secondary).textSelection(.enabled).padding(.horizontal, 24).padding(.bottom, 6)
                    }
                    facts(project).padding(.horizontal, 24).padding(.bottom, 12)
                    Hairline().padding(.horizontal, 24).padding(.bottom, 8)
                    if state == "open" && detail.tasks.allSatisfy(\.isDone) {
                        Text("No open tasks.").font(BrandFont.sized(14)).foregroundStyle(Theme.secondary).padding(.horizontal, 24).padding(.vertical, 12)
                    } else {
                        TaskSections(sections: sections(detail), showClient: false, showProject: false, empty: "No tasks.", selectButton: false)
                    }
                    if Timeline.hasTimeline(project) {
                        SectionHeading("Timeline", inset: 24).padding(.top, 16)
                        ProjectTimelineView(projects: [project]).padding(.horizontal, 24)
                    }
                    NotesSection(projectId: project.id)
                    ProjectNotificationsSection(project: project)
                }
                .padding(.vertical, 16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .onAppear { editingProjectId = project.id }
            }
            .scrollColumn(inset: 24)
            // In line with the task rows.
            .environment(\.listCardInset, 14)
            .taskKeys()
        }
        // Edit is in the More menu; its key works with the menu shut.
        .background {
            Button("Edit") { editing = project }.keyboardShortcut("e", modifiers: .command).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
        }
    }
    #endif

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
    @State private var cursor: String?
    @State private var editing: Client?
    @State private var noting: Client?
    @Environment(\.brandCalm) private var calm
    /// The Mac's calm page.
    private var designed: Bool {
        #if os(macOS)
        calm
        #else
        false
        #endif
    }

    var body: some View {
        @Bindable var router = router
        PageStack(stacked: stacked) {
            VStack(spacing: 0) {
                PageTitle(title: "Clients", newTask: !designed) {
                    if designed {
                        #if os(macOS)
                        HStack(spacing: 14) {
                            HeaderChoice(label: "Status", selection: $status, options: [("active", "Active"), ("paused", "Paused"), ("done", "Done"), ("all", "All")].map { (value: $0.0, title: $0.1) }).padding(.trailing, 4)
                            Button { router.push(.onboarding) } label: { HeaderIcon("plus") }.buttonStyle(.hoverIcon).help("Add client").accessibilityLabel("Add client")
                            HeaderMenu(icon: "ellipsis", label: "More") {
                                Button("Hand off or pause", icon: "circle-pause") { router.clientPauseSlug = nil; router.push(.clientPause) }
                                Button("New task", icon: "plus") { router.startNewTask() }
                            }
                        }
                        #endif
                    } else {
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
                }
                HeaderRule()
                Loaded(load: { session in try await session.get("/clients", query: ["status": "all"]) as [Client] }) { all, _ in
                    let clients = all.filter { status == "all" || ($0.status ?? "active") == status }
                    if clients.isEmpty {
                        Text("No \(status == "all" ? "" : status + " ")clients.").font(Theme.body).foregroundStyle(Theme.secondary).frame(maxWidth: .infinity, alignment: .leading).padding(14)
                    }
                    ScrollView { ClientsList(clients: clients, retainers: session.retainers ?? [], cursor: cursor, edit: { editing = $0 }, note: { noting = $0 }).padding(.vertical, designed ? 12 : 0) }.scrollColumn(inset: 24)
                        .listKeys(clients.map(\.slug), selection: $cursor) { router.open(.client($0)) }
                }
            }
            .pageSheet()
            .taskPane()
            .newTaskToolbar()
            .launcherToolbar()
        }
        // Each retainer is read from Biz, so the list draws first and the lines fill in when they arrive.
        .task { await session.refreshRetainersIfStale() }
        .sheet(isPresented: $router.addingClient) { ClientFormView().environment(session).environment(router) }
        .sheet(item: $editing) { client in ClientFormView(client: client).environment(session).environment(router) }
        .sheet(item: $noting) { client in
            NewNoteView(projectId: nil, clientSlug: client.slug, taskId: nil) { note in router.open(.note(note.id)) }.environment(session)
        }
    }
}

/// The clients, a row each: color and name, the retainer's pace once Biz has given one, and what is open.
struct ClientsList: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var clients: [Client]
    var retainers: [RetainerItem]
    var cursor: String?
    var edit: (Client) -> Void = { _ in }
    var note: (Client) -> Void = { _ in }
    @Environment(\.brandCalm) private var calm
    /// The Mac's calm page.
    private var designed: Bool {
        #if os(macOS)
        calm
        #else
        false
        #endif
    }

    var body: some View {
        LazyVStack(spacing: 0) {
            ForEach(clients) { client in
                HoverRow {
                    NavigationLink(value: AppRouter.Destination.client(client.slug)) {
                        ClientRow(client: client, retainer: retainers.first(where: { $0.client == client.slug })?.retainer)
                    }
                    .buttonStyle(.plain)
                    // The count is a link of its own: the client's tasks.
                    Button { router.tasksClient = client.slug; router.show(.tasks) } label: {
                        Text("\(client.openCount ?? 0) open").font(designed ? BrandFont.sized(12) : Theme.small).foregroundStyle(Theme.secondary).monospacedDigit()
                    }
                    .buttonStyle(.hover).help("Open \(client.name)'s tasks").accessibilityLabel("\(client.openCount ?? 0) open tasks for \(client.name)")
                    .padding(.trailing, 24)
                }
                .listSelected(cursor == client.slug)
                .contextMenu { menu(client) }
                .id(client.slug)
                .padding(.horizontal, designed ? 14 : 0)
                if !designed { Hairline() }
            }
        }
    }

    private func menu(_ client: Client) -> some View {
        Group {
            Section {
                Button("New task", icon: "plus") { router.startNewTask(client: client.slug) }
                Button("New note", icon: "notebook-pen") { note(client) }
                #if os(macOS)
                Button("Record meeting", icon: "mic") { CallTranscription.shared.recordRequest = CTRecordRequest(client: client.slug) }
                    .disabled(CallTranscription.shared.recorder.isRecording)
                #endif
                Button("Copy weekly summary", icon: "clipboard") { Task { await session.copySummary(client.slug) } }
            }
            Section {
                Button("Edit", icon: "pencil") { edit(client) }
                if client.pause != nil { Button("Resume", icon: "play") { Task { await session.resume(client: client.slug) } } }
                Button("Hand off or pause", icon: "circle-pause") { router.clientPauseSlug = client.slug; router.push(.clientPause) }
            }
        }
        .menuIcons()
    }
}

/// A row whose parts are separate links (the client, and its count): the pointer lights the whole of it.
private struct HoverRow<Content: View>: View {
    @ViewBuilder var content: Content
    @State private var hovering = false
    @Environment(\.brandCalm) private var calm

    var body: some View {
        HStack(spacing: 0) { content }
            .background(hovering ? Theme.hover : .clear, in: RoundedRectangle(cornerRadius: calm ? BrandLayout.radiusMedium : 0))
            .onHover { hovering = $0 }
    }
}

private struct ClientRow: View {
    var client: Client
    var retainer: Retainer?
    @Environment(\.brandCalm) private var calm
    /// The Mac's calm page.
    private var designed: Bool {
        #if os(macOS)
        calm
        #else
        false
        #endif
    }

    var body: some View {
        HStack(spacing: designed ? 12 : 10) {
            Circle().fill(Color(hex: client.color) ?? Theme.tertiary).frame(width: 8, height: 8).frame(width: designed ? 15 : 8)
            Text(client.name).font(designed ? BrandFont.sized(14) : Theme.body).lineLimit(2)
            if let short = client.abbreviation { Text(short).font(Theme.small).foregroundStyle(Theme.secondary) }
            if let ends = client.pause?.endsOn {
                Text("Until \(Day.short(ends))").font(Theme.small).foregroundStyle(Theme.secondary)
            } else if let status = client.status, status != "active" {
                Text(status.capitalized).font(Theme.small).foregroundStyle(Theme.secondary)
            }
            Spacer(minLength: 4)
            if designed {
                if let late = client.earliestDay, late < Day.today() { MetaText("Late \(Day.short(late))", isDanger: true) }
            } else {
                LateChip(day: client.earliestDay)
            }
            if client.retainerHours != nil, let retainer, retainer.available { RetainerPaceChip(retainer: retainer).fixedSize() }
        }
        .padding(.leading, designed ? 10 : 24).padding(.trailing, 12).frame(minHeight: designed ? 36 : 38).padding(.vertical, Theme.scale > 1 ? 6 : 0)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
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

private extension [Project] {
    /// Every client that has a project, by name.
    var clientNames: [(slug: String, name: String)] {
        var seen = Set<String>()
        return compactMap { project in
            project.clientSlug.flatMap { seen.insert($0).inserted ? (slug: $0, name: project.clientName ?? $0) : nil }
        }
        .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }
}
