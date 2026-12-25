import SwiftUI
import SeferUI
import SeferBrand

/// Hand off or pause a client, the same as the web app's page: one form (who and when, a decision for every open task: leave, set aside until a
/// day, hand over, drop, a status note and an away message AI can draft), then a review that applies it all. Nothing is written before that step. A client
/// that is already paused or handed off shows **Resume** instead.
struct ClientHandoffScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: "Hand Off or Pause a Client") { EmptyView() }
            Hairline()
            Loaded(load: { session in try await session.get("/clients", query: ["status": "all"]) as [Client] }) { clients, _ in
                ClientHandoffContent(clients: clients.filter { $0.status != "done" }, start: router.clientPauseSlug)
            }
        }
        .background(Theme.canvas)
    }
}

struct ClientHandoffContent: View {
    @Environment(AppSession.self) private var session
    var clients: [Client]
    var start: String?

    @State private var slug = ""
    @State private var open: ClientPauseRecord?
    @State private var checkedOpen = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let open, let client = clients.first(where: { $0.slug == slug }) {
                    ResumePanel(client: client, pause: open) { session.didChangeData() }
                } else {
                    HandoffSteps(clients: clients, slug: $slug)
                    if slug.isEmpty { PausedClients(clients: clients) }
                }
            }
            .padding(16).frame(maxWidth: 720, alignment: .leading).frame(maxWidth: .infinity)
        }
        .task { if slug.isEmpty, let start, clients.contains(where: { $0.slug == start }) { slug = start } }
        .task(id: slug) {
            guard !slug.isEmpty else { open = nil; return }
            open = (try? await session.get("/workflows/client-pause/\(slug)", query: ["brief": "true"]) as ClientPauseBrief)?.pause
        }
    }
}

struct HandoffSteps: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var clients: [Client]
    @Binding var slug: String

    static let kinds = [("away", "Away"), ("handoff", "Hand over"), ("pause", "Pause")]

    @State private var reviewing = false
    @State private var kind = "away"
    @State private var from = Date()
    @State private var back: Date?
    @State private var handedTo = ""
    @State private var list: ClientPauseChecklist?
    @State private var loadedFor = ""
    @State private var picks: [Int: PauseDecision] = [:]
    @State private var noteTitle = ""
    @State private var note = ""
    @State private var saveNote = true
    @State private var awaySubject = ""
    @State private var away = ""
    @State private var confirmDrops = false
    @State private var setStatus = true
    @State private var applying = false
    @State private var applied: PauseApplied?
    @State private var message: String?
    /// The client whose kept draft is in the fields.
    @State private var restored = ""
    @State private var picking = false

    private var draft: HandoffDraft {
        HandoffDraft(kind: kind, from: fromDay, back: toDay, handedTo: handedTo, picks: tasks.isEmpty ? keptPicks : picks.values.sorted { $0.taskId < $1.taskId },
                     noteTitle: noteTitle, note: note, saveNote: saveNote, awaySubject: awaySubject, away: away, setStatus: setStatus)
    }
    private var keptPicks: [PauseDecision] { picks.values.sorted { $0.taskId < $1.taskId } }

    private var client: Client? { clients.first { $0.slug == slug } }
    private var fromDay: String { Day.string(from) }
    private var toDay: String? { back.map(Day.string) }
    private var key: String { "\(slug)|\(fromDay)|\(toDay ?? "")" }
    private var backDay: String { Day.adding(1, to: toDay ?? fromDay) }
    private var cover: String? { handedTo.isBlank ? nil : handedTo.trimmingCharacters(in: .whitespaces) }
    private var tasks: [PMTask] { list.map { $0.tasks.open + $0.tasks.waiting + $0.tasks.inReview } ?? [] }
    private func action(_ id: Int) -> String { picks[id]?.action ?? "leave" }
    private var decisions: [PauseDecision] { tasks.map { picks[$0.id] ?? PauseDecision(taskId: $0.id, action: "leave") } }
    private var changes: [PauseDecision] { decisions.filter { $0.action != "leave" } }
    private func count(_ action: String) -> Int { decisions.filter { $0.action == action }.count }
    private var canReview: Bool { client != nil && list != nil && loadedFor == key && (toDay.map { $0 >= fromDay } ?? true) && (kind != "handoff" || cover != nil) }

    var body: some View {
        if let applied, let client { doneView(applied, client) } else {
            stepsView
                .onChange(of: slug, initial: true) { restore() }
                .onChange(of: draft) { if restored == slug, applied == nil { draft.store(slug) } }
        }
    }

    /// Puts back what was kept for this client, or starts afresh.
    private func restore() {
        guard restored != slug else { return }
        let kept = HandoffDraft.load(slug) ?? HandoffDraft(from: Day.today())
        kind = kept.kind
        // A day that has gone by is today again.
        from = Day.date(max(kept.from, Day.today())) ?? .now
        back = kept.back.flatMap { Day.date($0) }
        handedTo = kept.handedTo
        picks = Dictionary(uniqueKeysWithValues: kept.picks.map { ($0.taskId, $0) })
        (noteTitle, note, saveNote) = (kept.noteTitle, kept.note, kept.saveNote)
        (awaySubject, away, setStatus) = (kept.awaySubject, kept.away, kept.setStatus)
        confirmDrops = false
        restored = slug
    }

    private var stepsView: some View {
        VStack(alignment: .leading, spacing: 16) {
            if reviewing {
                review
            } else {
                who
                if client != nil {
                    tasksStep
                    noteStep
                    DraftEditor(title: "Away message", path: "/workflows/client-pause/\(slug)/draft", body: draftBody("away-message"), showsSubject: true, subject: $awaySubject, text: $away)
                }
            }
            if let message { Label(message, icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.danger) }
            HStack(spacing: 8) {
                if reviewing {
                    Button("Back", icon: "chevron-left") { reviewing = false }.buttonStyle(.quiet).disabled(applying)
                }
                Spacer()
                if reviewing {
                    Button { Task { await apply() } } label: { Text(applying ? "Applying…" : changes.isEmpty ? "Apply" : "Apply \(changes.count) change\(changes.count == 1 ? "" : "s")") }
                        .buttonStyle(.prominent).disabled(applying || client == nil || (count("drop") > 0 && !confirmDrops))
                        .keyboardShortcut(.return, modifiers: .command)
                } else {
                    Button("Review") { reviewing = true }.buttonStyle(.prominent).disabled(!canReview).keyboardShortcut(.return, modifiers: .command)
                }
            }
        }
        .task(id: key) { await load() }
        .onChange(of: slug) { reviewing = false }
    }

    private var who: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Client").font(Theme.small).foregroundStyle(Theme.secondary)
                RichMenuPicker(selection: $slug, options: clients.map { .init($0.slug, $0.name, detail: $0.status == "paused" ? "Paused" : nil, mark: .color(Color(hex: $0.color))) }, placeholder: "Choose a client…")
            }
            Picker("Type", selection: $kind) { ForEach(Self.kinds, id: \.0) { Text($0.1).tag($0.0) } }.pickerStyle(.segmented).labelsHidden()
            FlowLayout(spacing: 16) {
                DatePicker("From", selection: $from, displayedComponents: .date).fixedSize()
                returnDay
            }
            VStack(alignment: .leading, spacing: 4) {
                Text("Covered by").font(Theme.small).foregroundStyle(Theme.secondary)
                TextField(kind == "handoff" ? "Name" : "Name (optional)", text: $handedTo).textFieldStyle(.roundedBorder)
                    .accessibilityLabel("Covered by")
            }
            if client?.status == "paused" { Text("\(client?.name ?? "") is already paused.").font(Theme.small).foregroundStyle(Theme.secondary) }
        }
    }

    /// When they are back: none, one or two weeks on, or a day picked.
    private var returnDay: some View {
        HStack(spacing: 6) {
            Menu {
                Button("No date", icon: "x") { back = nil; picking = false }
                Button("1 week", icon: "calendar-days") { back = Day.date(Day.adding(7, to: fromDay)); picking = false }
                Button("2 weeks", icon: "calendar-range") { back = Day.date(Day.adding(14, to: fromDay)); picking = false }
                Button("Pick a day", icon: "calendar") { back = back ?? Day.date(Day.adding(7, to: fromDay)); picking = true }
            } label: { Label(toDay.map { "Back \(Day.label($0))" } ?? "No return date", icon: "calendar-check").labelStyle(.titleAndIcon) }
            .menuIcons().menuStyle(.button).buttonStyle(.quiet).fixedSize()
            if picking { DatePicker("Back on", selection: Binding(get: { back ?? from }, set: { back = $0 }), displayedComponents: .date).labelsHidden().fixedSize() }
        }
    }

    private var noteStep: some View {
        VStack(alignment: .leading, spacing: 10) {
            DraftEditor(title: "Status note", path: "/workflows/client-pause/\(slug)/draft", body: draftBody("handoff-note"), text: $note)
            if !note.isBlank {
                TextField("\(client?.name ?? "Client"): status note", text: $noteTitle).textFieldStyle(.roundedBorder).accessibilityLabel("Note title")
                Toggle("Save it as a note on \(client?.name ?? "the client")", isOn: $saveNote)
            }
        }
    }

    private var tasksStep: some View {
        VStack(alignment: .leading, spacing: 12) {
            if list == nil { HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Reading what is open…").font(Theme.small).foregroundStyle(Theme.secondary) } }
            if let list {
                group("Open", list.tasks.open)
                group("Waiting on someone", list.tasks.waiting)
                group("In review", list.tasks.inReview)
                if tasks.isEmpty { Text("Nothing is open for \(client?.name ?? "this client").").font(Theme.small).foregroundStyle(Theme.secondary) }
                if !list.events.isEmpty {
                    Text("Meetings that may involve \(client?.name ?? "the client")").font(Theme.heading).foregroundStyle(Theme.primary)
                        .help("Matched by name, so only a guess")
                    ForEach(list.events) { event in Text("\(event.title), \(Day.label(event.days.first ?? ""))").font(Theme.small).foregroundStyle(Theme.secondary) }
                }
            }
        }
    }

    @ViewBuilder private func group(_ title: String, _ items: [PMTask]) -> some View {
        if !items.isEmpty {
            HStack {
                Text(title).font(Theme.heading).foregroundStyle(Theme.primary)
                Spacer()
                Menu {
                    Section { choices { pickAll(items, $0) } }
                    Section { Button("Drop", icon: "trash-2", role: .destructive) { pickAll(items, "drop") } }
                } label: { Label("Set all", icon: "chevron-down").labelStyle(.titleAndIcon) }
                .menuIcons().menuStyle(.borderlessButton).fixedSize()
            }
            ForEach(items) { task in row(task) }
        }
    }

    @ViewBuilder private func choices(_ pick: @escaping (String) -> Void) -> some View {
        Button("Leave as it is", icon: "check") { pick("leave") }
        Button("Set aside until…", icon: "moon") { pick("snooze") }
        if cover != nil { Button("Hand over", icon: "handshake") { pick("hand_over") } }
    }

    private func row(_ task: PMTask) -> some View {
        let chosen = action(task.id)
        return VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(task.title).font(BrandFont.sized(13, .footnote, weight: .medium)).fixedSize(horizontal: false, vertical: true)
                    if task.isWaiting { Text("Waiting on \(task.holdNote ?? "someone")\(task.followUpOn.map { ", follow up \(Day.label($0))" } ?? "")").font(Theme.small).foregroundStyle(Theme.secondary) }
                }
                Spacer()
                Menu {
                    Section { choices { pick(task, $0) } }
                    Section { Button("Drop", icon: "trash-2", role: .destructive) { pick(task, "drop") } }
                } label: { Text(Self.label(chosen)) }
                .menuIcons().menuStyle(.borderlessButton).fixedSize()
            }
            if chosen == "snooze" || chosen == "hand_over" {
                DatePicker(chosen == "snooze" ? "Until" : "Follow up on", selection: Binding(get: { Day.date(picks[task.id]?.until ?? backDay) ?? from }, set: { picks[task.id]?.until = Day.string($0) }), displayedComponents: .date)
                    .font(Theme.small)
            }
        }
        .padding(10)
        .background(Theme.hover, in: RoundedRectangle(cornerRadius: Theme.radiusMedium))
        .overlay(RoundedRectangle(cornerRadius: Theme.radiusMedium).strokeBorder(chosen == "drop" ? Theme.danger.opacity(0.5) : Theme.divider, lineWidth: 1))
    }

    private static func label(_ action: String) -> String {
        ["leave": "Leave as it is", "snooze": "Set aside", "hand_over": "Hand over", "drop": "Drop"][action] ?? "Choose"
    }

    private func pick(_ task: PMTask, _ action: String) {
        picks[task.id] = PauseDecision(taskId: task.id, action: action, until: action == "snooze" ? backDay : action == "hand_over" ? toDay : nil)
    }

    private func pickAll(_ items: [PMTask], _ action: String) { items.forEach { pick($0, action) } }

    private var review: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let client {
                Text("\(client.name) from \(Day.label(fromDay))\(toDay.map { " to \(Day.label($0))" } ?? "")\(cover.map { ", covered by \($0)" } ?? "").").font(Theme.body)
            }
            if changes.isEmpty { Text("No tasks change.").font(Theme.small).foregroundStyle(Theme.secondary) }
            ForEach(changes, id: \.taskId) { item in
                VStack(alignment: .leading, spacing: 2) {
                    Text(tasks.first { $0.id == item.taskId }?.title ?? "Task \(item.taskId)").font(BrandFont.sized(13, .footnote, weight: .medium))
                    Text(Self.describe(item, cover)).font(Theme.small).foregroundStyle(Theme.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            if count("drop") > 0 {
                Toggle("Close \(count("drop")) task\(count("drop") == 1 ? "" : "s") at their source (GitHub: as not planned)", isOn: $confirmDrops).foregroundStyle(Theme.danger)
            }
            Toggle("Set \(client?.name ?? "the client") to Paused, so it is not planned\(toDay.map { " (resume it on \(Day.label($0)))" } ?? "")", isOn: $setStatus)
        }
    }

    static func describe(_ item: PauseDecision, _ cover: String?) -> String {
        switch item.action {
        case "snooze": "Set aside until \(Day.label(item.until ?? ""))"
        case "hand_over": "Handed to \(cover ?? "someone")\(item.until.map { ", follow up \(Day.label($0))" } ?? "")"
        case "drop": "Dropped (closed at its source)"
        default: "Left as it is"
        }
    }

    private func doneView(_ result: PauseApplied, _ client: Client) -> some View {
        let failed = result.results.filter { !$0.ok }
        return VStack(alignment: .leading, spacing: 8) {
            Label("\(client.name) is \(setStatus ? "paused" : "handed off")\(toDay.map { " until \(Day.label($0))" } ?? ""). \(result.results.count - failed.count) of \(result.results.count) task\(result.results.count == 1 ? "" : "s") changed\(result.note != nil ? "; the status note is saved on the client" : "").", icon: "circle-check")
                .font(Theme.body)
            ForEach(failed) { item in Label("Task \(item.taskId): \(item.error ?? "failed")", icon: "circle-alert").font(Theme.small).foregroundStyle(Theme.danger) }
            if !away.isBlank {
                VStack(alignment: .leading, spacing: 6) {
                    if !awaySubject.isBlank { Text(awaySubject).font(Theme.heading) }
                    Text(away).font(Theme.body).textSelection(.enabled)
                }
                .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.hover, in: RoundedRectangle(cornerRadius: Theme.radiusMedium))
            }
            FlowLayout(spacing: 8) {
                if !away.isBlank {
                    Button("Copy", icon: "clipboard") { Pasteboard.copy(awaySubject.isBlank ? away : "Subject: \(awaySubject)\n\n\(away)"); session.show(.success, "Copied") }
                    Button("Open in Mail", icon: "mail") { if let url = Mail.url(subject: awaySubject, body: away) { Platform.open(url) } }
                }
                Button("Open client", icon: "users") { router.open(.client(client.slug)) }
            }
            .buttonStyle(.quiet)
        }
    }

    private func draftBody(_ purpose: String) -> PauseDraftBody {
        PauseDraftBody(purpose: purpose, kind: kind, from: fromDay, to: toDay, handedTo: cover, decisions: decisions)
    }

    private func load() async {
        guard !slug.isEmpty, loadedFor != key else { return }
        list = nil
        message = nil
        do {
            let found: ClientPauseChecklist = try await session.get("/workflows/client-pause/\(slug)", query: ["from": fromDay].merging(toDay.map { ["to": $0] } ?? [:]) { $1 })
            list = found
            loadedFor = key
            // Decisions already made stay, for the tasks that are still there.
            let ids = Set((found.tasks.open + found.tasks.waiting + found.tasks.inReview).map(\.id))
            picks = picks.filter { ids.contains($0.key) }
        } catch {
            if !Task.isCancelled { message = error.localizedDescription }
        }
    }

    private func apply() async {
        guard let client else { return }
        applying = true
        message = nil
        defer { applying = false }
        do {
            let body = PauseApply(kind: kind, from: fromDay, to: toDay, handedTo: cover, decisions: changes, confirmDrops: confirmDrops, setStatus: setStatus,
                                  note: saveNote && !note.isBlank ? PauseNote(title: noteTitle.isBlank ? "\(client.name): status note" : noteTitle, content: note) : nil)
            applied = try await session.client().send("POST", "/workflows/client-pause/\(slug)/apply", body: body)
            HandoffDraft.clear(slug)
            session.didChangeData()
        } catch {
            message = error.localizedDescription
        }
    }
}

/// The clients away, handed over or paused now, each with when it is back and **Resume**.
struct PausedClients: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var clients: [Client]

    var body: some View {
        let paused = clients.filter { $0.pause != nil || $0.status == "paused" }
        if !paused.isEmpty {
            VStack(spacing: 0) {
                Hairline()
                ForEach(paused) { client in
                    HStack(spacing: 8) {
                        Button { router.open(.client(client.slug)) } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                ClientChip(name: client.name, color: Color(hex: client.color))
                                Text(client.pause?.endsOn.map { "Until \(Day.label($0))" } ?? "No return date").font(Theme.small).foregroundStyle(Theme.secondary)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        Button("Resume", icon: "play") { Task { await session.resume(client: client.slug) } }.buttonStyle(.quiet)
                    }
                    .padding(.vertical, 8)
                    Hairline()
                }
            }
        }
    }
}

/// The open pause of a client: what it is, and **Resume**. Dropped tasks can be opened again.
struct ResumePanel: View {
    @Environment(AppSession.self) private var session
    var client: Client
    var pause: ClientPauseRecord
    var resumed: () -> Void
    @State private var reopen: Set<Int> = []
    @State private var busy = false
    @State private var outcome: PauseResumed?
    @State private var message: String?

    private var dropped: [PauseDecision] { pause.decisions.filter { $0.action == "drop" } }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let outcome {
                Label("\(client.name) is active again. \(outcome.woke.count) task\(outcome.woke.count == 1 ? "" : "s") woken\(outcome.reopened.isEmpty ? "" : ", \(outcome.reopened.count) opened again").", icon: "circle-check").font(Theme.body)
                if let first = outcome.handedOver.first { Text("Still handed to \(first.handedTo ?? "someone"): \(outcome.handedOver.compactMap(\.title).joined(separator: ", ")).").font(Theme.small).foregroundStyle(Theme.secondary) }
                ForEach(outcome.skipped, id: \.taskId) { item in Text("\(item.title ?? "Task \(item.taskId)"): \(item.why ?? "")").font(Theme.small).foregroundStyle(Theme.secondary) }
            } else {
                Text("\(client.name) \(pause.kind == "handoff" ? "was handed to \(pause.handedTo ?? "someone")" : pause.kind == "away" ? "is away" : "is paused") from \(Day.label(pause.startsOn))\(pause.endsOn.map { " until \(Day.label($0))" } ?? ""). Resume to plan it again.").font(Theme.body)
                if !dropped.isEmpty {
                    Text("Dropped, open again?").font(Theme.heading)
                    ForEach(dropped, id: \.taskId) { item in
                        Toggle(item.title ?? "Task \(item.taskId)", isOn: Binding(get: { reopen.contains(item.taskId) }, set: { if $0 { reopen.insert(item.taskId) } else { reopen.remove(item.taskId) } }))
                    }
                }
                if let message { Label(message, icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.danger) }
                Button { Task { await resume() } } label: { Label(busy ? "Resuming…" : "Resume \(client.name)", icon: "play") }.buttonStyle(.prominent).disabled(busy)
            }
        }
    }

    private func resume() async {
        busy = true
        defer { busy = false }
        do {
            outcome = try await session.client().send("POST", "/workflows/client-pause/\(client.slug)/resume", body: PauseResume(reopen: Array(reopen)))
            resumed()
        } catch {
            message = error.localizedDescription
        }
    }
}
