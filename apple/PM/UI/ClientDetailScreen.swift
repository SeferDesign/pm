import SwiftUI
import SeferUI
import SeferBrand

struct ClientDetailScreen: View {
    @Environment(AppSession.self) private var session
    var slug: String
    @State private var editing: Client?
    @State private var noting = false
    @State private var addingProject = false
    @State private var showDone = false
    @State private var summary: SummaryText?
    @Environment(AppRouter.self) private var router
    @Environment(\.brandCalm) private var calm
    /// The Mac's calm page.
    private var designed: Bool {
        #if os(macOS)
        calm
        #else
        false
        #endif
    }

    private struct Content: Sendable {
        var detail: ClientDetail
        /// The client's open tasks across every project.
        var tasks: [PMTask]
    }

    var body: some View {
        Loaded(load: { [slug] session in
            async let tasks: [PMTask] = session.get("/tasks", query: ["client": slug, "limit": "500"])
            let detail: ClientDetail = try await session.get("/clients/\(slug)")
            return Content(detail: detail, tasks: (try? await tasks) ?? [])
        }, syncScope: { _ in ["client": slug] }) { content, _ in
            let detail = content.detail
            Group {
                if designed {
                    #if os(macOS)
                    calmPage(content)
                    #endif
                } else {
                    page(content)
                }
            }
            .sheet(isPresented: $addingProject) {
                ProjectFormView(clientId: detail.client.id) { project in router.path.append(.project(project.ref)) }.environment(session)
            }
        }
        .newTaskToolbar()
        .sheet(item: $editing) { client in ClientFormView(client: client).environment(session).environment(router) }
        .sheet(isPresented: $noting) {
            NewNoteView(projectId: nil, clientSlug: slug, taskId: nil) { note in router.path.append(.note(note.id)) }.environment(session)
        }
        .sheet(item: $summary) { found in SummaryPreview(text: found.text) }
    }

    private func page(_ content: Content) -> some View {
        let detail = content.detail
        return VStack(spacing: 0) {
            PageTitle(title: detail.client.name, subtitle: [(detail.client.status ?? "active") == "active" ? nil : detail.client.status?.capitalized, detail.client.clickupWorkspace?.name.map { "ClickUp: \($0)" }, ClientDraft.describe(detail.client.rhythm).nilIfEmpty.map { "Planned on \($0)" }].compactMap { $0 }.joined(separator: ". ").nilIfEmpty) {
                HStack(spacing: 8) {
                    Button { editing = detail.client } label: { Label("Edit", icon: "pencil") }.buttonStyle(.quiet).help("Edit the client").keyboardShortcut("e", modifiers: .command)
                    Button { Task { await previewSummary() } } label: { Label("Copy weekly summary", icon: "clipboard") }.buttonStyle(.quiet)
                    MoreMenu { menu(detail) }
                }
            }
            // Where its active projects live at each source; with several projects each link says which.
            QuickLinksRow(links: QuickLinks.build(for: detail.projects.filter { ($0.status ?? "active") == "active" }, prefix: false))
            Hairline()
            ScrollView {
                VStack(spacing: 0) {
                    if detail.client.retainerHours != nil { RetainerSection(client: detail.client) }
                    attention(content.tasks)
                    ClientUsageSection(slug: detail.client.slug)
                    ClientTimelineSection(projects: detail.projects)
                    projects(detail)
                    let own = detail.tasks.filter { !$0.isDone }
                    if !own.isEmpty { TaskSections(sections: [TaskSection(title: "For the client as a whole", tasks: own)], showClient: false, showProject: false, empty: "") }
                    NotesSection(clientSlug: detail.client.slug)
                }
            }
            .taskKeys()
        }
    }

    private func subtitle(_ client: Client) -> String? {
        [(client.status ?? "active") == "active" ? nil : client.status?.capitalized, client.clickupWorkspace?.name.map { "ClickUp: \($0)" }, ClientDraft.describe(client.rhythm).nilIfEmpty.map { "Planned on \($0)" }].compactMap { $0 }.joined(separator: ". ").nilIfEmpty
    }

    @ViewBuilder private func menu(_ detail: ClientDetail) -> some View {
        Section {
            if designed {
                Button("Edit", icon: "pencil") { editing = detail.client }
                Button("Copy weekly summary", icon: "clipboard") { Task { await previewSummary() } }
            }
            if designed || detail.projects.isEmpty { Button("Add project", icon: "plus") { addingProject = true } }
            Button("New note", icon: "notebook-pen") { noting = true }
            #if os(macOS)
            Button("Record meeting", icon: "mic") { CallTranscription.shared.recordRequest = CTRecordRequest(client: slug) }
                .disabled(CallTranscription.shared.recorder.isRecording)
            #endif
        }
        Section { Button(detail.client.status == "paused" ? "Resume or hand off" : "Hand off or pause", icon: "circle-pause") { router.clientPauseSlug = slug; router.push(.clientPause) } }
    }

    #if os(macOS)
    private func calmPage(_ content: Content) -> some View {
        let detail = content.detail
        let client = detail.client
        return VStack(spacing: 0) {
            MacDetailHeader(back: router.backName()) {
                Button { Task { await previewSummary() } } label: { HeaderIcon("clipboard") }
                    .buttonStyle(.hoverIcon).help("Copy weekly summary").accessibilityLabel("Copy weekly summary")
                Button { router.startNewTask(client: client.slug) } label: { HeaderIcon("plus") }
                    .buttonStyle(.hoverIcon).help("New task").accessibilityLabel("New task")
                HeaderMenu(icon: "ellipsis", label: "More") { menu(detail) }
            }
            DetailColumns(title: client.name, description: nil) {
                attention(content.tasks)
                projects(detail)
                let own = detail.tasks.filter { !$0.isDone }
                if !own.isEmpty { TaskSections(sections: [TaskSection(title: "For the client as a whole", tasks: own)], showClient: false, showProject: false, empty: "", selectButton: false) }
                if client.retainerHours != nil { RetainerSection(client: client).padding(.horizontal, 14) }
                ClientTimelineSection(projects: detail.projects)
                ClientUsageSection(slug: client.slug).padding(.horizontal, 14)
                NotesSection(clientSlug: client.slug)
            } side: {
                if let status = client.status, status != "active" { Property("Status") { Text(status.capitalized) } }
                Property("Open") {
                    Button("\(client.openCount ?? 0) tasks") { router.tasksClient = client.slug; router.show(.tasks) }.buttonStyle(.plain).help("Open \(client.name)'s tasks")
                }
                if let days = ClientDraft.describe(client.rhythm).nilIfEmpty { Property("Planned") { Text(days) } }
                if let workspace = client.clickupWorkspace?.name { Property("ClickUp") { Text(workspace) } }
                DetailLinks(links: QuickLinks.build(for: detail.projects.filter { ($0.status ?? "active") == "active" }, prefix: false))
            }
            // In line with the task rows.
            .environment(\.listCardInset, 14)
            .taskKeys()
        }
        .background {
            Button("Edit") { editing = client }.keyboardShortcut("e", modifiers: .command).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
        }
    }
    #endif

    /// What is in progress and what is late, whatever project it is in.
    @ViewBuilder private func attention(_ tasks: [PMTask]) -> some View {
        let shown = tasks.filter { !$0.isDone && !$0.isWaiting && ($0.isActive || $0.urgency() == .overdue) }.sorted(by: TaskOrder.urgency)
        if !shown.isEmpty {
            TaskSections(sections: [TaskSection(title: "In progress and late", tasks: shown, icon: designed ? nil : "circle-dot")], showClient: false, empty: "", selectButton: !designed)
        }
    }

    @ViewBuilder private func projects(_ detail: ClientDetail) -> some View {
        if !detail.projects.isEmpty {
            let done = detail.projects.filter { $0.status == "done" }
            let listed = detail.projects.filter { $0.status != "done" }.sorted { (($0.status ?? "active") == "active" ? 0 : 1) < (($1.status ?? "active") == "active" ? 0 : 1) }
            VStack(spacing: 0) {
                GroupHeader(title: "Projects", icon: designed ? nil : "folder-kanban", onHover: designed) {
                    Button { addingProject = true } label: { Lucide("plus") }.buttonStyle(.quiet).help("Add project").accessibilityLabel("Add project")
                }
                ForEach(showDone ? listed + done : listed) { project in
                    NavigationLink(value: AppRouter.Destination.project("\(detail.client.slug)/\(project.slug)")) { ProjectRow(project: project, showClient: false, marksStatus: true) }.buttonStyle(.plain)
                    if !designed { Hairline() }
                }
                if !done.isEmpty {
                    Button(showDone ? "Hide done" : "Show done", icon: showDone ? "chevron-up" : "chevron-down") { showDone.toggle() }
                        .buttonStyle(.quiet).padding(.horizontal, designed ? 0 : 14).padding(.vertical, 6).frame(maxWidth: .infinity, alignment: .leading)
                    if !designed { Hairline() }
                }
            }
            .listCard()
        }
    }

    private func previewSummary() async {
        do {
            let result: ClientSummary = try await session.get("/clients/\(slug)/summary")
            summary = SummaryText(text: result.markdown)
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

private struct SummaryText: Identifiable {
    let id = UUID()
    var text: String
}

/// The week's summary, to trim before it is copied.
private struct SummaryPreview: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State var text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Weekly summary").font(Theme.heading)
            TextEditor(text: $text).font(Theme.body).scrollContentBackground(.hidden).accessibilityLabel("Summary")
                .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(Theme.divider))
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.cancel)
                Button { Pasteboard.copy(text); session.show(.success, "Copied the week's summary"); dismiss() } label: { Label("Copy", icon: "copy") }
                    .keyboardShortcut(.return, modifiers: .command).buttonStyle(.prominent)
            }
        }
        .padding(16)
        .frame(minWidth: 320, idealWidth: 560, minHeight: 320, idealHeight: 460)
    }
}
