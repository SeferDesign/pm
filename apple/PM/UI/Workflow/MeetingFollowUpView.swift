import SwiftUI
import SeferUI
import SeferBrand

/// Meeting follow-through, the same as the web app's page: the notes, the action items AI proposes (all unticked; tick the ones to make into
/// tasks, with a day, and who they wait on), an optional recap email to copy or open in your mail app, and a last step that makes what you
/// ticked. pm makes no task and sends nothing before that step.
struct MeetingFollowUpView: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var noteID: Int

    var body: some View {
        Loaded(load: { session in try await session.get("/workflows/meeting-followup/\(noteID)") as MeetingFollowUpInfo }) { info, _ in
            MeetingFollowUpContent(info: info)
        }
    }
}

struct MeetingFollowUpContent: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @Environment(\.openURL) private var openURL
    var info: MeetingFollowUpInfo

    struct Row: Identifiable {
        let id = UUID()
        var include = false
        var title: String
        var body: String
        var hasDue = false
        var due = Date()
        var waitingOn = ""
        var hasFollowUp = false
        var followUp = Date()
        /// Nil until it is tried; then whether it was made, or what went wrong.
        var result: Result?
        enum Result: Equatable { case made(Int, hold: String?), failed(String) }
    }

    static let steps = [WorkflowStep(id: "notes", title: "The notes"), WorkflowStep(id: "items", title: "Action items"), WorkflowStep(id: "recap", title: "Recap email"), WorkflowStep(id: "review", title: "Review and create")]

    @State private var step = "notes"
    @State private var reached = "notes"
    @State private var rows: [Row] = []
    @State private var phase = Phase.asking
    @State private var message: String?
    @State private var projects: [Project] = []
    @State private var project = 0
    @State private var destinations: [TaskDestination]?
    @State private var destination = ""
    @State private var subject = ""
    @State private var recap = ""
    @State private var creating = false
    @State private var finished: String?
    @State private var asked = 0

    enum Phase { case asking, ready, failed }

    private var usable: [Project] { projects }
    private var chosen: TaskDestination? { destinations?.first { $0.key == destination } }
    private var dueAllowed: Bool { chosen?.supportsDueDate ?? true }
    private var ticked: [Row] { rows.filter { $0.include && !$0.title.isBlank } }
    private var made: Int { rows.filter { if case .made = $0.result { true } else { false } }.count }

    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: "Meeting Follow-up", subtitle: info.note.title) { EmptyView() }
            Hairline()
            if let finished {
                finishedView(finished)
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        WorkflowStepper(steps: Self.steps, current: step, reached: reached) { step = $0 }
                        switch step {
                        case "notes": notes
                        case "items": items
                        case "recap": recapStep
                        default: review
                        }
                        if let message, step != "items" { Label(message, icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.danger) }
                        WorkflowNav(steps: Self.steps, current: $step, reached: $reached) {
                            Button { Task { await create() } } label: { Text(creating ? "Creating…" : ticked.isEmpty ? "Finish without tasks" : ticked.count == 1 ? "Create 1 task" : "Create \(ticked.count) tasks") }
                                .buttonStyle(.prominent).disabled(creating || phase == .asking || !ticked.allSatisfy { _ in project != 0 && destinations != nil })
                            Button("Skip the follow-up") { Task { await finish("skipped", made: 0) } }.buttonStyle(.quiet).disabled(creating)
                        }
                    }
                    .padding(16).frame(maxWidth: 720, alignment: .leading).frame(maxWidth: .infinity)
                }
            }
        }
        .background(Theme.canvas)
        .task(id: asked) { await ask() }
        .task { await loadProjects() }
        .task(id: project) { await loadDestinations() }
    }

    // MARK: Steps

    private var notes: some View {
        VStack(alignment: .leading, spacing: 10) {
            if info.status == "done" || info.status == "skipped" {
                Text("You have been through this meeting's follow-up already. Going through it again makes tasks only for what you tick.").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            if !info.attendees.isEmpty { Text("With \(info.attendees.joined(separator: ", "))").font(Theme.body).foregroundStyle(Theme.primary) }
            MarkdownPreview(source: info.note.content ?? "")
                .padding(12).background(Theme.hover, in: RoundedRectangle(cornerRadius: 8))
        }
    }

    private var items: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("AI suggests action items from the notes. None is ticked: tick the ones to make into tasks. Nothing is created until the last step.")
                .font(Theme.small).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
            switch phase {
            case .asking: HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Asking AI through pm agent on your Mac…").font(Theme.small).foregroundStyle(Theme.secondary) }
            case .failed:
                if let message { Label(message, icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.danger) }
                Button { asked += 1 } label: { Label("Try again", icon: "sparkles") }.buttonStyle(.quiet)
            case .ready:
                if rows.isEmpty { Text("AI found no action items. Add one yourself if the meeting had some.").font(Theme.small).foregroundStyle(Theme.secondary) }
            }
            FlowLayout(spacing: 6) {
                RichMenuPicker(selection: $project, options: usable.map { .init($0.id, $0.name, detail: $0.clientName, mark: .color(Color(hex: $0.clientColor))) }, placeholder: "Project")
                if let destinations, destinations.count > 1 {
                    RichMenuPicker(selection: $destination, options: destinations.map { .init($0.key, $0.place, detail: $0.kindLabel, mark: .source($0.source)) }, quiet: true)
                }
            }
            ForEach($rows) { $row in card($row) }
            Button { rows.append(Row(include: true, title: "", body: "")) } label: { Label("Add a task", icon: "plus") }.buttonStyle(.quiet)
        }
    }

    private func card(_ row: Binding<Row>) -> some View {
        let on = row.wrappedValue.include
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Button { row.wrappedValue.include.toggle() } label: { Lucide(on ? "circle-check" : "circle", size: 16).foregroundStyle(on ? Theme.accent : Theme.tertiary) }
                    .buttonStyle(.plain).accessibilityLabel("Make this a task").accessibilityValue(on ? "On" : "Off").accessibilityAddTraits(.isToggle)
                TextField("What needs doing", text: row.title).textFieldStyle(.plain).font(.system(size: 14, weight: .medium))
            }
            if on {
                TextField("Add a description…", text: row.body, axis: .vertical).textFieldStyle(.plain).font(Theme.body).lineLimit(1...6)
                FlowLayout(spacing: 6) {
                    DueDateChip(hasDue: row.hasDue, due: row.due, allowed: dueAllowed)
                    TextField("Waiting on…", text: row.waitingOn).textFieldStyle(.roundedBorder).frame(width: 150)
                    if !row.wrappedValue.waitingOn.isBlank {
                        DueDateChip(hasDue: row.hasFollowUp, due: row.followUp, allowed: true, placeholder: "No Follow-up").help("Follow up on")
                    }
                }
            }
        }
        .padding(10)
        .background(Theme.hover.opacity(on ? 1 : 0.5), in: RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.divider, lineWidth: 1))
        .opacity(on ? 1 : 0.8)
    }

    private var recapStep: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Optional. AI drafts a recap of the meeting for you to edit. pm does not send it: copy it, or open it in your mail app.").font(Theme.small).foregroundStyle(Theme.secondary)
            if !info.attendees.isEmpty {
                FlowLayout(spacing: 6) { Text("For").font(Theme.small).foregroundStyle(Theme.secondary); ForEach(info.attendees, id: \.self) { Chip($0) } }
            }
            DraftEditor(title: "Recap email", path: "/workflows/meeting-followup/\(info.note.id)/recap", body: EmptyBody(), showsSubject: true, subject: $subject, text: $recap)
            if !recap.isBlank {
                Button { openMail() } label: { Label("Open in mail", icon: "mail") }.buttonStyle(.quiet)
            }
        }
    }

    private var review: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(ticked.isEmpty ? "No task is ticked, so nothing is created. Finish to mark the follow-up as done." : "These tasks are made when you press the button. Nothing else is changed.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
            ForEach(ticked) { row in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    switch row.result {
                    case .made: Lucide("circle-check", size: 14).foregroundStyle(Theme.success)
                    case .failed: Lucide("circle-alert", size: 14).foregroundStyle(Theme.danger)
                    case nil: Lucide("circle", size: 14).foregroundStyle(Theme.tertiary)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(row.title).font(.system(size: 13, weight: .medium))
                        Text(summary(row)).font(Theme.small).foregroundStyle(Theme.secondary)
                        if case .failed(let why) = row.result { Text(why).font(Theme.small).foregroundStyle(Theme.danger) }
                        if case .made(_, let hold?) = row.result { Text("Made, but not marked waiting: \(hold)").font(Theme.small).foregroundStyle(Theme.danger) }
                    }
                }
            }
        }
    }

    private func summary(_ row: Row) -> String {
        var parts = [usable.first { $0.id == project }?.name ?? "Choose a project (step 2)"]
        if row.hasDue, dueAllowed { parts.append("due \(Day.string(row.due))") }
        if !row.waitingOn.isBlank { parts.append("waiting on \(row.waitingOn.trimmingCharacters(in: .whitespaces))\(row.hasFollowUp ? " until \(Day.string(row.followUp))" : "")") }
        return parts.joined(separator: " · ")
    }

    private func finishedView(_ how: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(how == "skipped" ? "Left without a follow-up." : made > 0 ? "Follow-up done: \(made) task\(made == 1 ? "" : "s") created." : "Follow-up done.", icon: "circle-check").font(Theme.body)
            Button("Back to the note") { router.path.removeAll { if case .followUp = $0 { true } else { false } } }.buttonStyle(.prominent)
        }
        .padding(16).frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: Asking and reading

    private func ask() async {
        phase = .asking
        message = nil
        do {
            let launch: WorkflowAsked = try await session.client().send("POST", "/workflows/meeting-followup/\(info.note.id)/tasks", body: EmptyBody())
            for _ in 0..<120 {
                try await Task.sleep(for: .seconds(2))
                let answer: NoteSuggestion = try await session.get("/notes/pm/suggestions/\(launch.id)")
                guard answer.isFinished else { continue }
                if answer.status == "done" {
                    // Unticked: nothing becomes a task unless you pick it.
                    rows = rows.filter { $0.include } + answer.tasks.map { suggestion in
                        var row = Row(title: suggestion.title, body: suggestion.body ?? "")
                        if let due = suggestion.dueDate.flatMap(Day.date) { row.hasDue = true; row.due = due }
                        row.waitingOn = suggestion.waitingOn ?? ""
                        return row
                    }
                    phase = .ready
                } else {
                    message = answer.message ?? "AI could not answer."
                    phase = .failed
                }
                return
            }
            message = "AI did not answer within four minutes. Is pm agent running?"
            phase = .failed
        } catch is CancellationError {
        } catch {
            message = error.localizedDescription
            phase = .failed
        }
    }

    private func loadProjects() async {
        projects = (try? await session.get("/projects") as [Project]) ?? []
        project = usable.first { $0.id == info.note.project?.id }?.id ?? (usable.count == 1 ? usable[0].id : 0)
    }

    private func loadDestinations() async {
        destinations = nil
        destination = ""
        guard project != 0 else { return }
        if let found = try? await session.get("/projects/\(project)/destinations") as TaskDestinations {
            destinations = found.destinations
            destination = found.destinations.first?.key ?? ""
        }
    }

    // MARK: Writing

    private func create() async {
        creating = true
        message = nil
        defer { creating = false }
        var failed = 0
        for index in rows.indices where rows[index].include && !rows[index].title.isBlank {
            if case .made = rows[index].result { continue }
            let row = rows[index]
            let text = row.body.trimmingCharacters(in: .whitespacesAndNewlines)
            do {
                let created: CreatedTask = try await session.client().send("POST", "/tasks", body: NewTaskBody(
                    project: project, title: row.title.trimmingCharacters(in: .whitespaces), body: text.isEmpty ? nil : text, dueDate: row.hasDue && dueAllowed ? Day.string(row.due) : nil,
                    destination: chosen.map { .init(source: $0.source, kind: $0.kind, id: $0.id) }, assignToMe: true))
                var hold: String?
                if !row.waitingOn.isBlank {
                    // A hold that is refused never undoes the task: it is made, and the row says what is left to do.
                    do {
                        let _: APIClient.Empty = try await session.client().send("PATCH", "/tasks/\(created.id)", body: WaitingBody(waitingOn: row.waitingOn.trimmingCharacters(in: .whitespaces), followUpOn: row.hasFollowUp ? Day.string(row.followUp) : nil))
                    } catch { hold = error.localizedDescription }
                }
                rows[index].result = .made(created.id, hold: hold)
            } catch {
                rows[index].result = .failed(error.localizedDescription)
                failed += 1
            }
        }
        session.didChangeData()
        if failed > 0 { message = "\(made) made, \(failed) not. Try the ones that failed again, or leave them out."; return }
        await finish("done", made: made)
    }

    private func finish(_ how: String, made count: Int) async {
        do {
            let _: APIClient.Empty = try await session.client().send("POST", "/workflows/meeting-followup/\(info.note.id)/finish", body: FollowUpFinish(status: how, tasksCreated: count, recap: !recap.isBlank))
            finished = how
            session.didChangeData()
        } catch {
            message = error.localizedDescription
        }
    }

    private func openMail() {
        var parts = URLComponents(string: "mailto:")
        parts?.queryItems = [URLQueryItem(name: "subject", value: subject), URLQueryItem(name: "body", value: recap)]
        if let url = parts?.url { openURL(url) }
    }
}
