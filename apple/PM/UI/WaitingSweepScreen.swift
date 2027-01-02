import SwiftUI
import SeferUI
import SeferBrand

/// Follow-ups: the same page as the web app's. Every task waiting on someone whose follow-up day has come, one at a time (the
/// longest overdue first), each with Nudge (the AI drafts a chaser to whoever it waits on, to edit and copy), Snooze (a new follow-up day),
/// Resolve (no longer waiting: back to active) and Drop, ending in a one-line recap. Nothing is sent from here, and Nudge and Snooze change
/// only pm. The list is taken when the page opens, so acting on one does not reshuffle the rest.
struct WaitingSweepScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    /// The waiting tasks to go through, when the caller has them (a test); else they are read from pm.
    var tasks: [PMTask]?

    @State private var loaded = false
    @State private var waiting: [PMTask] = []
    @State private var queue: [PMTask] = []
    @State private var index = 0
    /// What was done with each task, so going back and doing it again counts it once.
    @State private var outcomes: [Int: SweepOutcome] = [:]
    private var tally: SweepTally { SweepTally(outcomes.values) }
    /// The cursor is in the nudge's draft, where ⌘← and ⌘→ move it.
    @State private var typing = false

    private var front: PMTask? { index < queue.count ? queue[index] : nil }

    var body: some View {
        VStack(spacing: 0) {
            PageTitle("Follow-ups").syncToolbar()
            HeaderRule()
            if !loaded {
                EmptyNote(text: "Loading…")
                Spacer(minLength: 0)
            } else if queue.isEmpty {
                nothingDue
            } else if let front {
                progress
                Hairline()
                ScrollView {
                    SweepCard(task: front, readsDescription: tasks == nil, typing: $typing, done: { outcome in
                        let position = index
                        finish(outcome)
                        if outcome != .skipped { session.show(.success, Self.said(outcome, front), action: BannerAction(label: "Undo") { undo(front, at: position, reopen: outcome == .dropped) }) }
                    })
                        .id(front.id)
                        .padding(.horizontal, 18).padding(.vertical, 16)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                    .scrollColumn(BrandLayout.formWidth, inset: 24)
                Hairline()
                footer
            } else {
                recap
            }
        }
        .environment(\.brandHeaderWidth, BrandLayout.formWidth)
        .task { await load() }
    }

    private func load() async {
        // The full list, else what the session holds.
        let found: [PMTask]? = if let tasks { tasks } else { try? await session.get("/tasks", query: ["hold": "waiting", "limit": "500"]) }
        waiting = found ?? session.waitingTasks
        queue = WaitingSweep.due(waiting)
        index = 0
        outcomes = [:]
        loaded = true
    }

    private func finish(_ outcome: SweepOutcome) {
        guard let task = front else { return }
        outcomes[task.id] = outcome
        index += 1
    }

    /// The banner's Undo: the task waits as it did, and its card comes back.
    private func undo(_ task: PMTask, at position: Int, reopen: Bool) {
        Task {
            guard await session.restore(task, reopen: reopen) else { return }
            outcomes[task.id] = nil
            if queue.indices.contains(position) { index = position }
        }
    }

    private var progress: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("\(index + 1) of \(queue.count)").font(Theme.small).foregroundStyle(Theme.secondary)
            ProgressBar(value: queue.isEmpty ? 0 : Double(index) / Double(queue.count), tint: Theme.success, height: 4, label: "Swept", valueText: "\(index) of \(queue.count)")
        }
        .padding(.horizontal, 18).padding(.vertical, 12)
    }

    private static func said(_ outcome: SweepOutcome, _ task: PMTask) -> String {
        switch outcome {
        case .resolved: "Resolved \(task.title)"
        case .dropped: "Closed \(task.title) as not planned"
        default: "Still waiting on \(task.title)"
        }
    }

    private var backButton: some View {
        Button { index -= 1 } label: { HStack(spacing: 6) { Lucide("chevron-left", size: 12); Text("Back"); ShortcutHint(text: "⌘←") } }
            .buttonStyle(.quiet).keyboardShortcut(typing ? nil : KeyboardShortcut(.leftArrow, modifiers: .command)).help("The one before (⌘←)")
            .accessibilityLabel("Back to the previous follow-up")
    }

    private var footer: some View {
        HStack {
            if index > 0 { backButton }
            Spacer()
            Button { finish(.skipped) } label: { HStack(spacing: 6) { ShortcutHint(text: "⌘→"); Text("Skip"); Lucide("chevron-right", size: 12) } }
                .buttonStyle(.quiet).keyboardShortcut(typing ? nil : KeyboardShortcut(.rightArrow, modifiers: .command)).help("Leave it for now (⌘→)")
                .accessibilityLabel("Skip to the next follow-up")
        }
        .padding(.horizontal, 18).padding(.vertical, 10)
    }

    private var nothingDue: some View {
        let count = waiting.filter { $0.isWaiting && !$0.isSnoozed }.count
        let next = WaitingSweep.upcoming(waiting)
        return VStack(alignment: .leading, spacing: 10) {
            Text("No follow-ups are due").font(Theme.heading)
            if !next.isEmpty {
                VStack(spacing: 0) {
                    ForEach(next) { task in
                        // Opens its card, to nudge early.
                        Button { queue = [task]; index = 0; outcomes = [:] } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(task.title).font(Theme.body).foregroundStyle(Theme.primary).multilineTextAlignment(.leading)
                                Text([task.followUpOn.map { Day.relative($0) }, task.holdNote].compactMap(\.self).joined(separator: ", ")).font(Theme.small).foregroundStyle(Theme.secondary)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 8).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        Hairline()
                    }
                }
                .frame(maxWidth: 560, alignment: .leading)
            }
            if count > next.count { Button { router.tasksState = "waiting"; router.show(.tasks) } label: { Label("See what is waiting", icon: "hourglass") }.buttonStyle(.quiet) }
            Spacer(minLength: 0)
        }
        .padding(18).frame(maxWidth: .infinity, alignment: .leading)
    }

    private var recap: some View {
        VStack(alignment: .leading, spacing: 12) {
            Lucide("circle-check", size: 32).foregroundStyle(Theme.success)
            Text(tally.recap).font(Theme.heading).textSelection(.enabled)
            FlowLayout(spacing: 8) {
                if !queue.isEmpty { backButton }
                Button { Pasteboard.copy(tally.recap); session.show(.success, "Copied") } label: { Label("Copy recap", icon: "copy") }.buttonStyle(.quiet)
                Button { router.show(.attention) } label: { Label("Back to Needs Me", icon: "bell") }.buttonStyle(.quiet)
                Button { router.show(.today) } label: { Label("Today", icon: "calendar-check") }.buttonStyle(.quiet)
            }
            Spacer(minLength: 0)
        }
        .padding(18).frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// One waiting task and what to do about it. `done` moves on, saying what was done.
private struct SweepCard: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var task: PMTask
    /// Whether to read the task's description from pm for the excerpt (not when a test handed the page its tasks).
    var readsDescription = true
    @Binding var typing: Bool
    var done: (SweepOutcome) -> Void

    @State private var choosingDay = false
    @State private var nudging = false
    @State private var dropping = false
    @State private var details: String?
    /// The last thing said on the task: the reply itself, not only that there was one.
    @State private var latest: TaskComment?

    private var changeable: Bool { task.canChangeStatus && !task.isDone }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            CardHeading(reason: WaitingSweep.lateText(WaitingSweep.daysOver(task)), title: task.title, priority: nil, openHelp: "Open the task", open: { router.openTask(task.id) }) {
                if let client = task.clientName { ClientChip(name: client, color: task.clientColorValue) }
                if let project = task.projectName { ProjectChip(name: project) }
                SourceMark(task: task, plain: false, size: 12)
                HoldChip(task: task, full: true)
                if ReplyOutcomes.applies(to: task) { Chip("They replied", icon: "message-square", tint: Theme.success) }
            }
            if let waited = WaitingSweep.waitingText(since: task.holdSince) { Text(waited).font(Theme.small).foregroundStyle(Theme.secondary) }
            if let latest {
                VStack(alignment: .leading, spacing: 4) {
                    Text([latest.author, latest.createdAt.flatMap(agoText)].compactMap(\.self).joined(separator: ", ")).font(Theme.small.weight(.medium)).foregroundStyle(Theme.secondary)
                    MarkdownView(source: String(latest.body.prefix(600)), taskChips: false).frame(maxHeight: 120, alignment: .top).clipped()
                }
                .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(Theme.divider))
            }
            if let details, !details.isEmpty {
                MarkdownView(source: String(details.prefix(600)), taskChips: false)
                    .frame(maxHeight: 120, alignment: .top).clipped()
                    .padding(10).background(Theme.hover, in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
            }
            ActionGrid(actions: actions)
            if nudging {
                NudgeEditor(task: task, typing: $typing) { day in await waitAgain(until: day, as: .nudged) }
            }
        }
        .task {
            guard readsDescription else { return }
            details = (try? await session.get("/tasks/\(task.id)") as PMTask)?.body?.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        .task {
            guard readsDescription else { return }
            latest = (try? await session.get("/tasks/\(task.id)/comments") as [TaskComment])?.last
        }
        .confirmationDialog("Drop this task?", isPresented: $dropping, titleVisibility: .visible) {
            Button("Drop task", role: .destructive) { drop() }
        } message: {
            Text("\(task.title) will be closed as not planned in \(task.sourceName), and no longer waited on.")
        }
    }

    /// Snooze's days replace the actions until one is picked or it is cancelled, so each has its number too (as in Decision mode).
    private var actions: [DecisionAction] {
        if choosingDay {
            return [
                DecisionAction(title: "Tomorrow", icon: "sunrise") { snooze(days: 1) },
                DecisionAction(title: "In 3 days", icon: "calendar-days") { snooze(days: 3) },
                DecisionAction(title: "Next week", icon: "calendar-days") { snooze(days: 7) },
                DecisionAction(title: "Cancel", icon: "x") { choosingDay = false }
            ]
        }
        return [
            DecisionAction(title: "Nudge", icon: "send", help: "Draft a chaser to send, and follow up again") { nudging = true },
            DecisionAction(title: "Snooze", icon: "moon", help: "Wait again: a new follow-up day. Only in pm") { choosingDay = true },
            DecisionAction(title: "Resolve", icon: "check-check", enabled: changeable,
                           help: changeable ? "No longer waiting: back to active" : "pm only reads \(task.sourceName) tasks") { resolve() },
            DecisionAction(title: "Drop", icon: "circle-x", enabled: changeable,
                           help: changeable ? "Close as not planned in \(task.sourceName)" : "pm only reads \(task.sourceName) tasks") { dropping = true }
        ]
    }

    @discardableResult private func waitAgain(until day: String, as outcome: SweepOutcome) async -> Bool {
        guard await session.waitAgain(task, until: day) else { return false }
        done(outcome)
        return true
    }

    private func snooze(days: Int) { Task { await waitAgain(until: Day.adding(days, to: Day.today()), as: .snoozed) } }
    private func resolve() { Task { if await session.handled(task) { done(.resolved) } } }
    private func drop() {
        Task {
            guard await session.update(task, status: "dropped") != nil else { return }
            done(.dropped)
        }
    }
}

/// Nudge: the AI's draft of a chaser to whoever the task waits on, to edit and copy, and the day to follow up next. `onWait(day)` makes the
/// change (waiting again until that day) and answers whether it worked.
private struct NudgeEditor: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    @Binding var typing: Bool
    var onWait: (String) async -> Bool

    private enum Phase { case drafting, ready }
    @State private var phase = Phase.drafting
    @State private var message = ""
    @State private var note: String?
    @State private var round = 0
    @State private var followUp = Day.date(WaitingSweep.defaultFollowUp()) ?? .now
    @State private var busy = false
    @FocusState private var editing: Bool

    private var quick: [(title: String, days: Int)] { [("Tomorrow", 1), ("In 3 days", 3), ("Next week", 7)] }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(task.holdNote.map { "Message to \($0)" } ?? "Message").font(Theme.small.weight(.medium)).foregroundStyle(Theme.secondary)
            ZStack(alignment: .topLeading) {
                TextEditor(text: $message)
                    .font(Theme.input).scrollContentBackground(.hidden).frame(minHeight: 150)
                    .focused($editing)
                    .disabled(phase == .drafting).accessibilityLabel("Message")
                if phase == .drafting { Text("The AI is writing a draft…").font(Theme.body).foregroundStyle(Theme.tertiary).padding(.horizontal, 5).padding(.vertical, 8).allowsHitTesting(false) }
            }
            .padding(6).background(Theme.hover, in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
            if let note { Text(note).font(Theme.small).foregroundStyle(Theme.secondary) }
            FlowLayout(spacing: 8) {
                Button { round += 1 } label: { Label("Draft again", icon: "refresh-cw") }.buttonStyle(.quiet).disabled(phase == .drafting)
                Button { copy() } label: { Label("Copy", icon: "copy") }.buttonStyle(.quiet).disabled(message.isEmpty)
                Button { if let url = Mail.url(body: message) { Platform.open(url) } } label: { Label("Open in Mail", icon: "mail") }.buttonStyle(.quiet).disabled(message.isEmpty)
            }
            Text("Follow up again on").font(Theme.small.weight(.medium)).foregroundStyle(Theme.secondary).padding(.top, 4)
            FlowLayout(spacing: 6) {
                ForEach(quick, id: \.days) { choice in
                    let day = Day.adding(choice.days, to: Day.today())
                    Button { followUp = Day.date(day) ?? followUp } label: { Chip(choice.title, tint: Day.string(followUp) == day ? Theme.accent : Theme.secondary) }
                        .buttonStyle(.plain).accessibilityLabel("Follow up \(choice.title.lowercased())")
                }
                DatePicker("Follow up again on", selection: $followUp, in: (Day.date(Day.adding(1, to: Day.today())) ?? .now)..., displayedComponents: .date).labelsHidden()
            }
            Button { Task { await copyAndWait() } } label: { Label(busy ? "Saving…" : "Copy & wait again", icon: "send") }
                .buttonStyle(.prominent).disabled(busy || phase == .drafting || message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .keyboardShortcut(.return, modifiers: .command)
        }
        .padding(12).background(Theme.hover.opacity(0.5), in: RoundedRectangle(cornerRadius: Theme.radiusMedium))
        .task(id: round) { await draft() }
        // The draft is ready to edit as it arrives.
        .onChange(of: phase) { if phase == .ready { editing = true } }
        .onChange(of: editing) { typing = editing }
        .onDisappear { typing = false }
    }

    private func copy() {
        Pasteboard.copy(message)
        session.show(.success, "Copied")
    }

    private func copyAndWait() async {
        Pasteboard.copy(message)
        busy = true
        if await onWait(Day.string(followUp)) == false { busy = false }
    }

    /// Asks for the draft, then waits for it (the AI runs through pm agent): the answer is the AI's message, or the plain template with why.
    private func draft() async {
        phase = .drafting
        note = nil
        do {
            var answer: Nudge = try await session.client().send("POST", "/tasks/\(task.id)/nudge", body: ["today": Day.today()])
            let started = Date()
            while answer.status != "done" {
                guard let id = answer.id else { break }
                if Date().timeIntervalSince(started) > 240 {
                    note = "No answer from AI yet. Is the Mac helper running? Write it yourself or draft again."
                    phase = .ready
                    return
                }
                try await Task.sleep(for: .seconds(2))
                answer = try await session.get("/tasks/nudges/\(id)")
            }
            message = answer.message ?? ""
            note = answer.note
            phase = .ready
        } catch is CancellationError {
            return
        } catch {
            note = error.localizedDescription
            phase = .ready
        }
    }
}

extension AppSession {
    /// The wait goes on until `day` (who it waits on stays; it counts from now, and a reply is no longer new): pm only.
    @discardableResult func waitAgain(_ task: PMTask, until day: String) async -> Bool {
        guard await update(task, followUpOn: .some(day), waitAgain: true) != nil else { return false }
        show(.success, "Still waiting. Follow up \(Day.short(day))")
        return true
    }
}
