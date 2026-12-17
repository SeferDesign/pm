import SwiftUI

/// Needs Me's Decision mode (SDC-241): what is waiting on you, one item at a time, with the few things you can do about it (mark done, snooze,
/// chat with the agent, got it…). Skip (or →) sends an item to the back of the loop and Back (←) brings it forward again; the loop goes on until
/// every item has been decided, and the sheet can be closed at any time. The same as the web app's Decide dialog (`DecisionMode.js`).
struct DecisionView: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var queue: DecisionQueue

    init(attention: Attention) {
        _queue = State(initialValue: DecisionQueue(attention: attention))
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            Hairline()
            if let front = queue.front {
                ScrollView {
                    card(front)
                        .padding(.horizontal, 18).padding(.vertical, 16)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .id(front.key)
                }
                Hairline()
                footer
            } else {
                finished
            }
        }
        .frame(minWidth: 380, idealWidth: 480, minHeight: 360, idealHeight: 460)
        .background(Theme.canvas)
        .overlay(alignment: .bottom) { BannerView().padding(.bottom, 56) }
        #if os(iOS)
        .presentationDetents([.large])
        #endif
    }

    private func decided() { queue.decide() }

    private var header: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text("Decide").font(Theme.title).foregroundStyle(Theme.primary)
                Spacer()
                Button { dismiss() } label: { Lucide("x", size: 14).frame(width: 28, height: 28).contentShape(Rectangle()) }
                    .buttonStyle(.plain).keyboardShortcut(.cancelAction).help("Close").accessibilityLabel("Close")
            }
            Text(queue.left == 0 ? "Every item has been decided." : "\(queue.left) of \(queue.total) left. Skipped items come back at the end.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
            GeometryReader { box in
                ZStack(alignment: .leading) {
                    Capsule().fill(Theme.hover)
                    Capsule().fill(Theme.success).frame(width: queue.total == 0 ? 0 : box.size.width * CGFloat(queue.decidedCount) / CGFloat(queue.total))
                }
            }
            .frame(height: 4)
            .accessibilityElement().accessibilityLabel("Decided").accessibilityValue("\(queue.decidedCount) of \(queue.total)")
        }
        .padding(.horizontal, 18).padding(.vertical, 14)
    }

    private var footer: some View {
        HStack {
            Button { queue.goBack() } label: { Label("Back", icon: "chevron-left") }
                .buttonStyle(.quiet).disabled(!queue.canMove).keyboardShortcut(.leftArrow, modifiers: []).help("Previous item (←)")
            Spacer()
            Button { queue.skip() } label: { HStack(spacing: 4) { Text("Skip"); Lucide("chevron-right", size: 12) } }
                .buttonStyle(.quiet).disabled(!queue.canMove).keyboardShortcut(.rightArrow, modifiers: []).help("Skip: it comes back at the end (→)")
                .accessibilityLabel("Skip to the next item")
        }
        .padding(.horizontal, 18).padding(.vertical, 10)
    }

    private var finished: some View {
        VStack(spacing: 10) {
            Spacer()
            Lucide("circle-check", size: 36).foregroundStyle(Theme.success)
            Text("All decided").font(Theme.heading)
            Text("Nothing is left in the loop.").font(Theme.small).foregroundStyle(Theme.secondary)
            Button("Close") { dismiss() }.buttonStyle(.prominent).keyboardShortcut(.defaultAction).padding(.top, 6)
            Spacer()
        }
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder private func card(_ item: DecisionItem) -> some View {
        switch item.kind {
        case .task(let task): TaskDecisionCard(task: task, item: item, decided: decided)
        case .review(let request): ReviewDecisionCard(request: request, item: item, decided: decided)
        case .mention(let mention): MentionDecisionCard(mention: mention, item: item, decided: decided)
        }
    }
}

/// The actions of a card as a grid of equal buttons, two to a row.
private struct ActionGrid<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) { content }
    }
}

/// The big title and the reason a card is on the list.
private struct CardHeading<Meta: View>: View {
    var reason: String
    var title: String
    var priority: String?
    /// Opens the item (its page, or its source): a small icon at the end of the title's line.
    var openHelp: String?
    var open: (() -> Void)?
    @ViewBuilder var meta: Meta

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Chip(reason)
            HStack(alignment: .top, spacing: 8) {
                if PriorityIcon.level(of: priority) > 0 { PriorityIcon(priority: priority).padding(.top, 5) }
                Text(title).font(.system(size: 20 * Theme.scale, weight: .semibold)).foregroundStyle(Theme.primary).multilineTextAlignment(.leading)
                if let open {
                    Spacer(minLength: 0)
                    Button(action: open) { Lucide("external-link", size: 13).frame(width: 26, height: 26).contentShape(Rectangle()) }
                        .buttonStyle(.plain).foregroundStyle(Theme.secondary).help(openHelp ?? "Open").accessibilityLabel(openHelp ?? "Open")
                }
            }
            FlowLayout(spacing: 6) { meta }
        }
    }
}

/// A task that needs you: its facts, and what you can decide about it. `decided` takes it out of the loop.
private struct TaskDecisionCard: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @Environment(\.dismiss) private var dismiss
    var task: PMTask
    var item: DecisionItem
    var decided: () -> Void

    private var statusChangeable: Bool { task.kind != "pr" && task.canChangeStatus && !task.isDone }

    /// Runs a change and takes the item out of the loop only if it worked.
    private func decide(_ change: @escaping () async -> Bool) {
        Task { if await change() { decided() } }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            CardHeading(reason: item.reason, title: task.title, priority: task.isDone ? nil : task.priority, openHelp: "Open the task", open: { open() }) {
                if let client = task.clientName { ClientChip(name: client, color: task.clientColorValue) }
                if let project = task.projectName { ProjectChip(name: project) }
                SourceMark(task: task, plain: false, size: 12)
                // The reason is the badge above the title, so what a pill would say again is left out: the agent's mark in the agents section,
                // the hold chip where it is the reason (a snooze that ended, in review), and "Overdue" (the day stays).
                if !["woke", "in_review"].contains(item.section) { HoldChip(task: task) }
                if item.section != "agents", let mark = task.agentMark { Chip(mark.text, icon: mark.icon, tint: mark.tint) }
                ForEach(task.prStatus?.problemTexts ?? [], id: \.self) { Chip($0, tint: Theme.danger) }
                if item.section == "overdue", let due = task.dueDate { Chip("Due \(Day.short(due))", icon: "flag", tint: Theme.danger) }
                else if let due = task.dueText { Chip(due, icon: "flag", tint: task.isOverdue ? Theme.danger : Theme.secondary) }
            }
            if task.isNewlyAssigned {
                HStack(spacing: 6) { Lucide("user-round-plus", size: 13).foregroundStyle(Theme.accent); Text(task.assignedText).font(Theme.small).foregroundStyle(Theme.secondary) }
            }
            ActionGrid {
                if statusChangeable {
                    Button { decide { await session.complete(task) } } label: { Label("Mark done", icon: "check") }.buttonStyle(.quietFill)
                }
                if task.isNewlyAssigned {
                    Button { decide { await session.markAssignmentSeen(task) } } label: { Label("Got it", icon: "check") }.buttonStyle(.quietFill)
                }
                if ReplyOutcomes.applies(to: task), task.canChangeStatus {
                    Button { decide { await session.handled(task) } } label: { Label("Handled", icon: "check-check") }.buttonStyle(.quietFill)
                    Button { decide { await session.waitAgain(task, days: 3) } } label: { Label("Wait 3 days", icon: "hourglass") }.buttonStyle(.quietFill)
                }
                if !task.isDone { snoozeMenu }
                agentButton
                if statusChangeable && task.hold != "waiting" { waitingMenu }
            }
        }
    }

    private var snoozeMenu: some View {
        Menu {
            Button("Tomorrow", icon: "sunrise") { decide { await session.snooze(task, until: SnoozeDays.tomorrow) } }
            Button("Next week", icon: "calendar-days") { decide { await session.snooze(task, until: SnoozeDays.nextWeek) } }
        } label: { Label("Snooze", icon: "moon") }
            .menuStyle(.button).buttonStyle(.quietFill).menuIndicator(.hidden).menuIcons().frame(maxWidth: .infinity)
            .help("Snooze: set aside until a day. Only in pm")
    }

    private var waitingMenu: some View {
        Menu {
            Button("Follow up tomorrow", icon: "sunrise") { waiting(days: 1) }
            Button("Follow up in 3 days", icon: "calendar-days") { waiting(days: 3) }
            Button("Follow up next week", icon: "calendar-days") { waiting(days: 7) }
        } label: { Label("Waiting…", icon: "hourglass") }
            .menuStyle(.button).buttonStyle(.quietFill).menuIndicator(.hidden).menuIcons().frame(maxWidth: .infinity)
            .help("Mark it as waiting on someone else")
    }

    private func waiting(days: Int) {
        let day = Day.adding(days, to: Day.today())
        decide { await session.update(task, status: "waiting", followUpOn: .some(day)) != nil }
    }

    /// With an agent on the task, a thread to talk to; else one to start (where the project has a folder to work in).
    @ViewBuilder private var agentButton: some View {
        if task.threadStatus != nil, let link = task.threadLink {
            Button { AgentLinks.open(link); decided() } label: { Label("Chat with the agent", icon: "message-square") }.buttonStyle(.quietFill)
        } else if !task.isDone {
            Button { Task { await session.launch(task: task) }; decided() } label: { Label("Start an agent", icon: "rocket") }
                .buttonStyle(.quietFill).disabled(task.projectRepoPath == nil)
                .help(task.projectRepoPath == nil ? "Set the project's repository folder to launch work" : "Start an agent for this task in a new worktree")
        }
    }

    /// The task's own page, behind the sheet.
    private func open() {
        dismiss()
        router.openTask(task.id)
    }
}

/// A pull request someone asked you to review: it is read at GitHub, so deciding is going there.
private struct ReviewDecisionCard: View {
    var request: ReviewRequest
    var item: DecisionItem
    var decided: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            CardHeading(reason: item.reason, title: request.title, priority: nil) {
                Chip(request.id, icon: "git-pull-request", tint: Theme.accent)
                if let author = request.author { Chip("by \(author)") }
            }
            ActionGrid {
                Button {
                    if let url = URL(string: request.url) { Platform.open(url) }
                    decided()
                } label: { Label("Review at GitHub", icon: "git-pull-request") }.buttonStyle(.quietFill)
            }
        }
    }
}

/// An @-mention at GitHub, Linear or ClickUp: read at its source, and Got it takes it off the list.
private struct MentionDecisionCard: View {
    @Environment(AppSession.self) private var session
    var mention: Mention
    var item: DecisionItem
    var decided: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            CardHeading(reason: item.reason, title: mention.title, priority: nil, openHelp: "Open at \(mention.source.capitalized)", open: { if let url = URL(string: mention.url) { Platform.open(url) } }) {
                if let by = mention.by { Chip("by \(by)", icon: "message-square", tint: Theme.accent) }
                if let ref = mention.ref { Chip(ref) }
                if let when = mention.whenText { Chip(when) }
            }
            if let excerpt = mention.excerpt, !excerpt.isEmpty {
                Text(excerpt).font(Theme.body).foregroundStyle(Theme.secondary).lineLimit(5)
            }
            ActionGrid {
                Button { Task { if await session.dismissMention(mention) { decided() } } } label: { Label("Got it", icon: "check") }.buttonStyle(.quietFill)
            }
        }
    }
}

extension AppSession {
    /// Marks a task done in place (Decision mode stays where it is), with a message saying so and Undo.
    @discardableResult func complete(_ task: PMTask) async -> Bool {
        guard let updated = await update(task, status: "done") else { return false }
        show(.success, updated.message ?? "Marked \(task.title) done", action: BannerAction(label: "Undo") { Task { _ = await self.update(task, status: "open") } })
        return true
    }
}

extension View {
    /// Shows Decision mode as a sheet when something asks for it (`AppSession.deciding`: Needs Me's Decide button, the launcher's command).
    func decisionSheet() -> some View { modifier(DecisionSheetModifier()) }
}

private struct DecisionSheetModifier: ViewModifier {
    @Environment(AppSession.self) private var session

    func body(content: Content) -> some View {
        content.sheet(isPresented: Binding(get: { session.deciding }, set: { session.deciding = $0 })) {
            DecisionView(attention: session.attention).environment(session).environment(Shared.router)
        }
    }
}
