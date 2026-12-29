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
            page(content)
            .sheet(isPresented: $addingProject) {
                ProjectFormView(clientId: detail.client.id) { project in router.path.append(.project(project.ref)) }.environment(session)
            }
        }
        .newTaskToolbar()
        .sheet(item: $editing) { client in ClientFormView(client: client).environment(session).environment(router) }
        .sheet(isPresented: $noting) {
            NewNoteView(projectId: nil, clientSlug: slug, taskId: nil) { note in router.path.append(.note(note.id)) }.environment(session)
        }
        .sheet(item: $summary) { found in SummaryPreview(slug: slug, text: found.text) }
    }

    private func page(_ content: Content) -> some View {
        let detail = content.detail
        let client = detail.client
        return VStack(spacing: 0) {
            #if os(macOS)
            MacHeader {
                HStack(spacing: 14) {
                    HeaderBackButton(label: router.backName()) { if !router.path.isEmpty { router.path.removeLast() } }
                    Text(client.name).font(BrandFont.sized(22, .title2, weight: .semibold)).foregroundStyle(Theme.primary).lineLimit(1).accessibilityAddTraits(.isHeader)
                }
            } centre: {
                EmptyView()
            } trailing: {
                actions(content)
            }
            #else
            PageTitle(title: client.name, newTask: false) { actions(content) }
            #endif
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if let line = subtitle(client) { Text(line).font(BrandFont.sized(12)).foregroundStyle(Theme.secondary).padding(.horizontal, headingInset).padding(.bottom, 10) }
                    ClientFacts(client: client) { Task { await previewSummary() } }.padding(.horizontal, headingInset).padding(.bottom, 8)
                    tasks(content)
                    otherProjects(detail)
                    ClientTimelineSection(projects: detail.projects)
                    ClientUsageSection(slug: client.slug).padding(.horizontal, Theme.rowInset)
                    NotesSection(clientSlug: client.slug).padding(.horizontal, headingInset - 10)
                }
                // In line with the facts and the headings.
                .environment(\.listCardInset, 0)
                .frame(maxWidth: 1000, alignment: .leading)
                .padding(.horizontal, designedInset).padding(.bottom, 24)
                .frame(maxWidth: .infinity)
            }
            .taskKeys()
        }
        .background {
            Button("Edit") { editing = client }.keyboardShortcut("e", modifiers: .command).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
        }
    }

    /// Where the task lists' headings start, so the figures and notes line up with them.
    private var headingInset: CGFloat { 24 }

    private var designedInset: CGFloat {
        #if os(macOS)
        24
        #else
        4
        #endif
    }

    @ViewBuilder private func actions(_ content: Content) -> some View {
        let detail = content.detail
        HStack(spacing: 14) {
            #if os(macOS)
            Button("Copy weekly summary") { Task { await previewSummary() } }.buttonStyle(.plain).font(BrandFont.sized(13)).foregroundStyle(Theme.secondary).fixedSize()
            Button { router.startNewTask(client: detail.client.slug) } label: { HeaderIcon("plus") }
                .buttonStyle(.hoverIcon).help("New task").accessibilityLabel("New task")
            HeaderMenu(icon: "ellipsis", label: "More") { menu(content) }
            #else
            Button { Task { await previewSummary() } } label: { Lucide("clipboard") }.buttonStyle(.hoverIcon).accessibilityLabel("Copy weekly summary")
            Button { router.startNewTask(client: detail.client.slug) } label: { Lucide("plus") }.buttonStyle(.hoverIcon).accessibilityLabel("New task")
            MoreMenu { menu(content) }
            #endif
        }
    }

    private func subtitle(_ client: Client) -> String? {
        [(client.status ?? "active") == "active" ? nil : client.status?.capitalized, client.clickupWorkspace?.name.map { "ClickUp: \($0)" }, ClientDraft.describe(client.rhythm).nilIfEmpty.map { "Planned on \($0)" }].compactMap { $0 }.joined(separator: ". ").nilIfEmpty
    }

    @ViewBuilder private func menu(_ content: Content) -> some View {
        let detail = content.detail
        let open = content.tasks.filter { !$0.isDone }
        Section {
            Button("Edit", icon: "pencil") { editing = detail.client }
            Button("Copy weekly summary", icon: "clipboard") { Task { await previewSummary() } }
            Button("Add project", icon: "plus") { addingProject = true }
            Button("New note", icon: "notebook-pen") { noting = true }
            #if os(macOS)
            Button("Record meeting", icon: "mic") { CallTranscription.shared.recordRequest = CTRecordRequest(client: slug) }
                .disabled(CallTranscription.shared.recorder.isRecording)
            #endif
        }
        Section {
            Button("\(detail.client.openCount ?? 0) open tasks", icon: "list-todo") { router.tasksClient = detail.client.slug; router.show(.tasks) }
            if open.count > 1 {
                Button(session.bulk.selecting ? "Stop selecting" : "Select", icon: "square-check") { if session.bulk.selecting { session.bulk.stop() } else { session.bulk.begin(open) } }
            }
        }
        // Where its active projects live at each source; with several projects each link says which.
        Section {
            ForEach(QuickLinks.build(for: detail.projects.filter { ($0.status ?? "active") == "active" }, prefix: false)) { link in
                Link(destination: SourceLinks.destination(for: link.url, source: link.source)) { Label("Open \(link.label)", source: link.source) }
            }
        }
        Section { Button(detail.client.status == "paused" ? "Resume or hand off" : "Hand off or pause", icon: "circle-pause") { router.clientPauseSlug = slug; router.push(.clientPause) } }
    }

    /// "Your move" (what Needs Me holds for this client), then each active project's open tasks, then what belongs to no project.
    static func sections(_ detail: ClientDetail, tasks: [PMTask], moves: [ClientMoves.Move]) -> [TaskSection] {
        let taken = Set(moves.map(\.id))
        let open = tasks.filter { !$0.isDone && !taken.contains($0.id) }.sorted(by: TaskOrder.urgency)
        var sections: [TaskSection] = []
        if !moves.isEmpty {
            var section = TaskSection(title: "Your move", tasks: moves.map(\.task))
            section.header = .ruled
            sections.append(section)
        }
        for project in detail.projects where (project.status ?? "active") == "active" {
            var section = TaskSection(title: project.name, tasks: open.filter { $0.projectId == project.id })
            section.header = .project(ref: "\(detail.client.slug)/\(project.slug)", id: project.id, client: detail.client.slug)
            section.keepsEmpty = true
            sections.append(section)
        }
        let own = detail.tasks.filter { !$0.isDone && !taken.contains($0.id) }
        if !own.isEmpty {
            var section = TaskSection(title: "For the client as a whole", tasks: own)
            section.header = .ruled
            sections.append(section)
        }
        return sections
    }

    @ViewBuilder private func tasks(_ content: Content) -> some View {
        let moves = ClientMoves.of(session.attention, client: slug)
        let why = Dictionary(moves.map { ($0.id, ($0.reason, color($0.tone))) }, uniquingKeysWith: { first, _ in first })
        let sections = Self.sections(content.detail, tasks: content.tasks, moves: moves)
        if !moves.isEmpty {
            TaskSections(sections: Array(sections.prefix(1)), showClient: false, empty: "", selectButton: false, note: { why[$0.id] })
        }
        let rest = Array(sections.dropFirst(moves.isEmpty ? 0 : 1))
        if rest.contains(where: { $0.count > 0 }) {
            TaskSections(sections: rest, showClient: false, showProject: false, empty: "", selectButton: false)
        } else {
            // With no open task the projects are still named, to add one to.
            ForEach(rest) { section in
                if case .project(let ref, _, _) = section.header { RuledHeading(title: section.title, open: { router.open(.project(ref)) }) }
            }
        }
    }

    private func color(_ tone: ClientMoves.Tone) -> Color {
        switch tone {
        case .danger: Theme.danger
        case .ready: Theme.accent
        case .quiet: Theme.secondary
        }
    }

    /// The projects that are not listed with their tasks: paused ones, and done ones behind "Show done".
    @ViewBuilder private func otherProjects(_ detail: ClientDetail) -> some View {
        let done = detail.projects.filter { $0.status == "done" }
        let paused = detail.projects.filter { $0.status != "done" && ($0.status ?? "active") != "active" }
        if !done.isEmpty || !paused.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                if !paused.isEmpty || showDone { RuledHeading(title: "Other projects") }
                ForEach(showDone ? paused + done : paused) { project in
                    NavigationLink(value: AppRouter.Destination.project("\(detail.client.slug)/\(project.slug)")) { ProjectRow(project: project, showClient: false, marksStatus: true) }.buttonStyle(.plain)
                }
                if !done.isEmpty {
                    Button(showDone ? "Hide done" : "Show done", icon: showDone ? "chevron-up" : "chevron-down") { showDone.toggle() }
                        .buttonStyle(.quiet).padding(.horizontal, Theme.rowInset).padding(.vertical, 8)
                }
            }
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
    var slug: String
    @State var text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Weekly summary").font(Theme.heading)
            TextEditor(text: $text).font(Theme.body).scrollContentBackground(.hidden).accessibilityLabel("Summary")
                .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(Theme.divider))
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.cancel)
                Button { Pasteboard.copy(text); session.show(.success, "Copied the week's summary"); Task { await session.markUpdateSent(slug) }; dismiss() } label: { Label("Copy", icon: "copy") }
                    .keyboardShortcut(.return, modifiers: .command).buttonStyle(.prominent)
            }
        }
        .padding(16)
        .frame(minWidth: 320, idealWidth: 560, minHeight: 320, idealHeight: 460)
    }
}
