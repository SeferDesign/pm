import SwiftUI
import SeferUI
import SeferBrand

/// Sweep Follow-ups: the same page as the web app's. Every task waiting on someone whose follow-up day has come, one at a time (the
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
    @State private var tally = SweepTally()

    private var front: PMTask? { index < queue.count ? queue[index] : nil }

    var body: some View {
        VStack(spacing: 0) {
            PageTitle("Sweep Follow-ups", subtitle: "What you are waiting on whose follow-up day has come, one at a time.").syncToolbar()
            Hairline()
            if !loaded {
                EmptyNote(text: "Loading…")
                Spacer(minLength: 0)
            } else if queue.isEmpty {
                nothingDue
            } else if let front {
                progress
                Hairline()
                ScrollView {
                    SweepCard(task: front, readsDescription: tasks == nil, done: finish)
                        .id(front.id)
                        .padding(.horizontal, 18).padding(.vertical, 16)
                        .frame(maxWidth: 640, alignment: .leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                Hairline()
                footer
            } else {
                recap
            }
        }
        .task { await load() }
    }

    private func load() async {
        // The full list, else what the session holds.
        let found: [PMTask]? = if let tasks { tasks } else { try? await session.get("/tasks", query: ["hold": "waiting", "limit": "500"]) }
        waiting = found ?? session.waitingTasks
        queue = WaitingSweep.due(waiting)
        index = 0
        tally = SweepTally()
        loaded = true
    }

    private func finish(_ outcome: SweepOutcome) {
        tally.add(outcome)
        index += 1
    }

    private var progress: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("\(index + 1) of \(queue.count)").font(Theme.small).foregroundStyle(Theme.secondary)
            GeometryReader { box in
                ZStack(alignment: .leading) {
                    Capsule().fill(Theme.hover)
                    Capsule().fill(Theme.success).frame(width: queue.isEmpty ? 0 : box.size.width * CGFloat(index) / CGFloat(queue.count))
                }
            }
            .frame(height: 4)
            .accessibilityElement().accessibilityLabel("Swept").accessibilityValue("\(index) of \(queue.count)")
        }
        .padding(.horizontal, 18).padding(.vertical, 12)
    }

    private var footer: some View {
        HStack {
            Text("Nothing is sent from here.").font(Theme.small).foregroundStyle(Theme.tertiary)
            Spacer()
            Button { finish(.skipped) } label: { HStack(spacing: 6) { ShortcutHint(text: "⌘→"); Text("Skip"); Lucide("chevron-right", size: 12) } }
                .buttonStyle(.quiet).keyboardShortcut(.rightArrow, modifiers: .command).help("Leave it for now (⌘→)")
                .accessibilityLabel("Skip to the next follow-up")
        }
        .padding(.horizontal, 18).padding(.vertical, 10)
    }

    private var nothingDue: some View {
        let next = WaitingSweep.nextFollowUp(waiting)
        let count = waiting.filter { $0.isWaiting && !$0.isSnoozed }.count
        return VStack(alignment: .leading, spacing: 10) {
            Lucide("circle-check", size: 32).foregroundStyle(Theme.success)
            Text("No follow-ups are due").font(Theme.heading)
            Text(count == 0 ? "Nothing is waiting on anyone." : "\(count) \(count == 1 ? "task is" : "tasks are") still waiting on someone\(next.map { ", the next to follow up on \(Day.short($0))" } ?? "").")
                .font(Theme.small).foregroundStyle(Theme.secondary)
            Button { router.tasksState = "waiting"; router.show(.tasks) } label: { Label("See what is waiting", icon: "hourglass") }.buttonStyle(.quiet)
            Spacer(minLength: 0)
        }
        .padding(18).frame(maxWidth: .infinity, alignment: .leading)
    }

    private var recap: some View {
        VStack(alignment: .leading, spacing: 12) {
            Lucide("circle-check", size: 32).foregroundStyle(Theme.success)
            Text(tally.recap).font(Theme.heading).textSelection(.enabled)
            FlowLayout(spacing: 8) {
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
    var done: (SweepOutcome) -> Void

    @State private var choosingDay = false
    @State private var nudging = false
    @State private var dropping = false
    @State private var details: String?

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
            if let details, !details.isEmpty {
                MarkdownView(source: String(details.prefix(600)), taskChips: false)
                    .frame(maxHeight: 120, alignment: .top).clipped()
                    .padding(10).background(Theme.hover, in: RoundedRectangle(cornerRadius: 6))
            }
            ActionGrid(actions: actions)
            if nudging {
                NudgeEditor(task: task) { day in await waitAgain(until: day, as: .nudged) }
            }
        }
        .task {
            guard readsDescription else { return }
            details = (try? await session.get("/tasks/\(task.id)") as PMTask)?.body?.trimmingCharacters(in: .whitespacesAndNewlines)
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
            session.show(.success, "Closed \(task.title) as not planned")
            done(.dropped)
        }
    }
}

/// Nudge: the AI's draft of a chaser to whoever the task waits on, to edit and copy, and the day to follow up next. `onWait(day)` makes the
/// change (waiting again until that day) and answers whether it worked.
private struct NudgeEditor: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    var onWait: (String) async -> Bool

    private enum Phase { case drafting, ready }
    @State private var phase = Phase.drafting
    @State private var message = ""
    @State private var note: String?
    @State private var round = 0
    @State private var followUp = Day.date(WaitingSweep.defaultFollowUp()) ?? .now
    @State private var busy = false

    private var quick: [(title: String, days: Int)] { [("Tomorrow", 1), ("In 3 days", 3), ("Next week", 7)] }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(task.holdNote.map { "Message to \($0)" } ?? "Message").font(Theme.small.weight(.medium)).foregroundStyle(Theme.secondary)
            ZStack(alignment: .topLeading) {
                TextEditor(text: $message)
                    .font(Theme.body).scrollContentBackground(.hidden).frame(minHeight: 150)
                    .disabled(phase == .drafting).accessibilityLabel("Message")
                if phase == .drafting { Text("The AI is writing a draft…").font(Theme.body).foregroundStyle(Theme.tertiary).padding(.horizontal, 5).padding(.vertical, 8).allowsHitTesting(false) }
            }
            .padding(6).background(Theme.hover, in: RoundedRectangle(cornerRadius: 6))
            if let note { Text(note).font(Theme.small).foregroundStyle(Theme.secondary) }
            FlowLayout(spacing: 8) {
                Button { round += 1 } label: { Label("Draft again", icon: "refresh-cw") }.buttonStyle(.quiet).disabled(phase == .drafting)
                Button { copy() } label: { Label("Copy", icon: "copy") }.buttonStyle(.quiet).disabled(message.isEmpty)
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
        }
        .padding(12).background(Theme.hover.opacity(0.5), in: RoundedRectangle(cornerRadius: 8))
        .task(id: round) { await draft() }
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
                    note = "AI has not answered in four minutes. Is pm agent running on your Mac? Write the message yourself, or draft it again."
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
