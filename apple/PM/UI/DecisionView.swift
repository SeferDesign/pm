import SwiftUI
import SeferUI
import SeferBrand

/// Needs Me's Decision mode (SDC-241): what is waiting on you, one item at a time, with the few things you can do about it (mark done, snooze,
/// chat with agent, got it…). Skip (or →) sends an item to the back of the loop and Back (←) brings it forward again; the loop goes on until
/// every item has been decided, and the sheet can be closed at any time. The same as the web app's Decide dialog (`DecisionMode.js`).
struct DecisionView: View {
    @Environment(AppSession.self) private var session
    @Environment(\.decideHost) private var host
    @State private var queue: DecisionQueue

    init(attention: Attention) {
        _queue = State(initialValue: DecisionQueue(attention: attention))
    }

    @Environment(\.brandCalm) private var calm

    var body: some View {
        if calm && !Platform.hasTaskPane { phoneSheet } else if calm { calmSheet } else { standard }
    }

    /// The iPhone's: the whole screen, with Close, where you are and Skip along the top, and the choices under the thumb.
    private var phoneSheet: some View {
        VStack(spacing: 0) {
            if let front = queue.front {
                ZStack {
                    Text("\(queue.decidedCount + 1) of \(queue.total)").font(BrandFont.sized(14)).foregroundStyle(Theme.secondary)
                    HStack {
                        closeButton.foregroundStyle(Theme.secondary)
                        Spacer()
                        if queue.canMove {
                            Button("Skip") { queue.skip() }.buttonStyle(.plain).font(BrandFont.sized(14)).foregroundStyle(Theme.secondary)
                        }
                    }
                }
                .padding(.leading, 16).padding(.trailing, 20).padding(.vertical, 12)
                card(front)
                    .environment(\.choiceCard, ChoiceCardStyle(sheet: true, full: true))
                    .id(front.key)
                    .frame(maxHeight: .infinity)
                if isEmail(front) { Hairline(); footer }
            } else {
                HStack { closeButton.foregroundStyle(Theme.secondary); Spacer() }.padding(16)
                finished
            }
        }
        .background(Theme.canvas)
        .overlay(alignment: .bottom) { BannerView().padding(.bottom, 56) }
        #if os(iOS)
        .presentationDetents([.large])
        #endif
    }

    /// The calm sheet: where you are in the loop, the card, and its quiet row. No title and no rules; as tall as the card.
    private var calmSheet: some View {
        VStack(spacing: 0) {
            if let front = queue.front {
                HStack {
                    Text("\(queue.decidedCount + 1) of \(queue.total)").font(BrandFont.sized(12)).foregroundStyle(Theme.tertiary)
                    Spacer()
                    closeButton.foregroundStyle(Theme.tertiary)
                }
                .padding(.leading, 32).padding(.trailing, 26).padding(.top, 16).padding(.bottom, 22)
                card(front)
                    .environment(\.choiceCard, ChoiceCardStyle(sheet: true, skip: queue.canMove ? { queue.skip() } : nil))
                    .id(front.key)
                    // Its layout fills what it is given, so it is given a height.
                    .frame(height: isEmail(front) ? 520 : nil)
                // An email keeps its own card, so it keeps the footer that skips.
                if isEmail(front) { Hairline(); footer }
                Button("Back") { queue.goBack() }.keyboardShortcut(.leftArrow, modifiers: .command).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
            } else {
                finished.frame(height: 260)
            }
        }
        .frame(width: 640)
        .background(Theme.canvas)
        .overlay(alignment: .bottom) { BannerView().padding(.bottom, 56) }
        // The card draws its own edge: it is as tall as what it holds, not as the room it is given.
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Theme.divider))
        .shadow(color: Theme.shadow.opacity(0.3), radius: 24, y: 8)
    }

    private func isEmail(_ item: DecisionItem) -> Bool {
        if case .email = item.kind { true } else { false }
    }

    private var closeButton: some View {
        Button { close() } label: { Lucide("x", size: 14).frame(width: 28, height: 28).contentShape(Rectangle()) }
            .buttonStyle(.plain).keyboardShortcut(.cancelAction).help("Close").accessibilityLabel("Close")
    }

    private var standard: some View {
        VStack(spacing: 0) {
            header
            Hairline()
            if let front = queue.front {
                card(front)
                    .frame(maxHeight: .infinity)
                    .id(front.key)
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

    private func close() {
        if let host { host.close() } else { session.deciding = false }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text("Decide").font(Theme.title).foregroundStyle(Theme.primary)
                Spacer()
                closeButton
            }
            Text(queue.left == 0 ? "Every item has been decided." : "\(queue.left) of \(queue.total) left. Skipped items come back at the end.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
            ProgressBar(value: queue.total == 0 ? 0 : Double(queue.decidedCount) / Double(queue.total), tint: Theme.success, height: 4, label: "Decided", valueText: "\(queue.decidedCount) of \(queue.total)")
        }
        .padding(.horizontal, 18).padding(.vertical, 14)
    }

    private var footer: some View {
        HStack {
            Button { queue.goBack() } label: { HStack(spacing: 6) { Lucide("chevron-left", size: 12); Text("Back"); ShortcutHint(text: "⌘←") } }
                .buttonStyle(.quiet).disabled(!queue.canMove).keyboardShortcut(.leftArrow, modifiers: .command).help("Previous item (⌘←)")
            Spacer()
            Button { queue.skip() } label: { HStack(spacing: 6) { ShortcutHint(text: "⌘→"); Text("Skip"); Lucide("chevron-right", size: 12) } }
                .buttonStyle(.quiet).disabled(!queue.canMove).keyboardShortcut(.rightArrow, modifiers: .command).help("Skip: it comes back at the end (⌘→)")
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
            Button("Close") { close() }.buttonStyle(.prominent).keyboardShortcut(.defaultAction).padding(.top, 6)
            Spacer()
        }
        .frame(maxWidth: .infinity)
    }

    private func card(_ item: DecisionItem) -> some View {
        DecisionCard(item: item) { queue.decide(item.key) }
    }
}

/// One item of Needs Me with what you can decide about it: Decide's card, and the right side of the Needs Me page.
struct DecisionCard: View {
    var item: DecisionItem
    var decided: () -> Void

    var body: some View {
        switch item.kind {
        case .task(let task): TaskDecisionCard(task: task, item: item, decided: decided)
        case .review(let request): ReviewDecisionCard(request: request, item: item, decided: decided)
        case .mention(let mention): MentionDecisionCard(mention: mention, item: item, decided: decided)
        case .email(let email): EmailDecisionCard(email: email, item: item, decided: decided)
        }
    }
}

/// Where Decision mode is when it is not over a page of pm: the Mac's floating window (`DecidePanel`). Nil in pm's own window.
struct DecideHost {
    var close: () -> Void
    /// Close and go on in pm's window.
    var openInPM: () -> Void
    /// Something was opened in another app.
    var leftForAnotherApp: () -> Void
}

extension EnvironmentValues {
    @Entry var decideHost: DecideHost?
    /// Whether the card leaves out the task's title above an agent's question (Needs Me's list beside it says it).
    @Entry var decisionOmitsTitle = false
}

/// One thing to do about an item (also the Waiting-on sweep's). They are numbered in the order they are listed, and ⌘1, ⌘2… do them.
struct DecisionAction: Identifiable {
    var title: String
    var icon: String
    var enabled = true
    var help: String?
    var run: () -> Void
    var id: String { title }
}

/// A shortcut as a small quiet label ("⌘1"), on the Mac and wherever a keyboard is likely (not the iPhone).
struct ShortcutHint: View {
    var text: String

    var body: some View {
        #if os(iOS)
        if UIDevice.current.userInterfaceIdiom != .phone { label }
        #else
        label
        #endif
    }

    private var label: some View {
        Text(text).font(Theme.small).foregroundStyle(Theme.tertiary).accessibilityHidden(true)
    }
}

/// The actions of a card as a grid of equal buttons, two to a row: the label on the left, its ⌘ number (⌘1 to ⌘9) on the right.
struct ActionGrid: View {
    var actions: [DecisionAction]
    /// How many numbers are taken above the grid (an agent's choices).
    var after = 0
    /// The title of the action the AI recommends, outlined in the info color (its line above says so in words).
    var recommended: String?

    var body: some View {
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
            ForEach(Array(actions.enumerated()), id: \.element.id) { index, action in
                let number = after + index + 1
                let button = Button(action: action.run) {
                    HStack(spacing: 6) {
                        Label(action.title, icon: action.icon)
                        Spacer(minLength: 8)
                        if number <= 9 { ShortcutHint(text: "⌘\(number)") }
                    }
                }
                .buttonStyle(.quietFill).disabled(!action.enabled).help(action.help ?? action.title)
                .overlay {
                    if action.title == recommended {
                        RoundedRectangle(cornerRadius: Theme.radiusSmall).fill(Theme.info.opacity(0.1)).strokeBorder(Theme.info).allowsHitTesting(false)
                    }
                }
                .accessibilityValue(action.title == recommended ? "Recommended" : "")
                if number <= 9, let key = "\(number)".first { button.keyboardShortcut(KeyEquivalent(key), modifiers: .command) } else { button }
            }
        }
    }
}

/// A card of Decide: what it is about scrolls, and what you can decide stays on screen under it (SDC-335).
struct DecisionLayout<Content: View, Decisions: View>: View {
    /// A reply box opens at the end of what scrolls, so that is shown.
    var replying = false
    @ViewBuilder var content: Content
    @ViewBuilder var decisions: Decisions
    @State private var decisionsHeight: CGFloat = 0

    var body: some View {
        GeometryReader { space in
            VStack(spacing: 0) {
                ScrollViewReader { scroll in
                    ScrollView {
                        VStack(alignment: .leading, spacing: 16) {
                            content
                            Color.clear.frame(height: 0).id("end")
                        }
                        .padding(.horizontal, 18).padding(.vertical, 16)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .defaultScrollAnchor(replying ? .bottom : .top)
                    .onChange(of: replying) { _, replying in if replying { scroll.scrollTo("end", anchor: .bottom) } }
                }
                Hairline()
                // As tall as it is, and scrolling on its own only where it would leave what is above unreadable.
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) { decisions }
                        .padding(.horizontal, 18).padding(.vertical, 12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { decisionsHeight = $0 }
                }
                .scrollBounceBehavior(.basedOnSize)
                .frame(height: min(decisionsHeight, max(space.size.height - 180, space.size.height / 2)))
            }
        }
    }
}

/// The big title and the reason a card is on the list.
struct CardHeading<Meta: View>: View {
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
                Text(title).font(BrandFont.sized(20, .title3, weight: .semibold)).foregroundStyle(Theme.primary).multilineTextAlignment(.leading)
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
    @Environment(\.decideHost) private var host
    var task: PMTask
    var item: DecisionItem
    var decided: () -> Void

    private var statusChangeable: Bool { task.kind != "pr" && task.canChangeStatus && !task.isDone }

    /// Runs a change and takes the item out of the loop only if it worked.
    private func decide(_ change: @escaping () async -> Bool) {
        Task { if await change() { decided() } }
    }

    @Environment(\.choiceCard) private var choiceCard
    @Environment(\.decisionOmitsTitle) private var omitsTitle

    var body: some View {
        Group {
            if let choiceCard { calmBody(choiceCard) } else { standard }
        }
        .recommending(recommendationKey, into: $recommendation, session: session) {
            ask.request
        }
        .task(id: task.id) {
            // An overnight run's card shows its review, which has its own questions and screenshots.
            if item.overnight == nil, let detail = try? await session.get("/tasks/\(task.id)") as TaskDetail {
                asking = detail.threadStates.filter { $0.openQuestion != nil }
                response = detail.agentResponse
                context = (detail.task.body ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            }
            loaded = true
            // After the questions, so what shows is already narrowed to who asks, and a slow pull request does not hold them up.
            if item.overnight == nil { await artifacts.load(task.id, session: session) }
        }
        .sheet(isPresented: $pickingTime) {
            SnoozeTimeSheet(subject: task.title, note: "It leaves Today, your plans and Needs Me until then. Only in pm: nothing changes in \(task.sourceName).", current: task.snoozedUntil) { choice in
                decide { await session.snooze(task, to: choice) }
            }
        }
    }

    /// What Snooze, Waiting… and Mark done are on the calm card's quiet row.
    private static let quiet: Set<String> = [CardAction.snooze.title, CardAction.waiting.title, CardAction.markDone.title]

    /// The calm card's full-width choices and its quiet words. Choosing a day or a time replaces the choices. With an agent asking, its
    /// choices are the card's; otherwise the actions are, the AI's pick first.
    private var calmActions: (choices: [DecisionAction], words: [DecisionAction]) {
        if choosing != nil { return (actions, []) }
        let all = cardActions
        var words = all.filter { Self.quiet.contains($0.title) }.sorted { order($0) < order($1) }
        guard asking.isEmpty else { return ([], words) }
        var choices = all.filter { !Self.quiet.contains($0.title) }
        if choices.isEmpty, let done = words.firstIndex(where: { $0.title == CardAction.markDone.title }) { choices = [words.remove(at: done)] }
        if let pick = recommendation.pick(for: recommendationKey)?.choice, let index = choices.firstIndex(where: { $0.title == pick }) {
            choices.insert(choices.remove(at: index), at: 0)
        }
        return (choices, words)
    }

    private func order(_ action: DecisionAction) -> Int {
        [CardAction.snooze.title, CardAction.waiting.title, CardAction.markDone.title].firstIndex(of: action.title) ?? 0
    }

    @ViewBuilder private func calmBody(_ style: ChoiceCardStyle) -> some View {
        let shown = calmActions
        let pick = recommendation.pick(for: recommendationKey)
        // Where there is width, the actions are one row: the choices as buttons, then the quiet words and Skip.
        let inRow = !style.full && asking.isEmpty && choosing == nil
        let card = inRow ? ChoiceCardStyle(sheet: style.sheet, full: style.full, keys: style.keys) : style
        ChoiceCard(style: card, context: task.projectName ?? task.clientName, subject: asking.isEmpty || omitsTitle ? nil : task.title, open: { open() }, words: loaded && !inRow ? shown.words.map { ChoiceWord($0.title, enabled: $0.enabled, help: $0.help, run: $0.run) } : []) {
            // Nothing until the task is read, so a card with a question never first offers something else.
            if loaded {
                if asking.isEmpty {
                    Button { open() } label: { ChoiceHeadline(text: task.title) }.buttonStyle(.plain).help("Open the task")
                    if let problems = task.prStatus?.problemTexts, !problems.isEmpty {
                        Text(problems.joined(separator: ", ")).font(BrandFont.sized(13)).foregroundStyle(Theme.danger).padding(.bottom, 8)
                    }
                    if task.isNewlyAssigned { Text(task.assignedText).font(BrandFont.sized(13)).foregroundStyle(Theme.secondary).padding(.bottom, 8) }
                    EmailReplyLine(task: task, opened: { host?.leftForAnotherApp() }).padding(.bottom, 8)
                    if let run = item.overnight { OvernightReportView(run: run).padding(.bottom, 8) }
                    else if let response { AgentResponseView(response: response, task: task, context: context, opened: { host?.leftForAnotherApp() }) }
                    else if !context.isEmpty { Text(context).font(BrandFont.sized(14)).foregroundStyle(Theme.secondary).lineLimit(4).padding(.bottom, 8) }
                    ChoiceGap(style: style)
                } else {
                    ForEach(Array(asking.enumerated()), id: \.element.id) { index, thread in
                        DecisionRequestView(taskId: task.id, thread: thread, named: asking.count > 1,
                                            card: ChoiceCardStyle(sheet: style.sheet, full: style.full, keys: style.keys && index == 0 && choosing == nil)) {
                            answered.insert(thread.id)
                            if answered.count >= asking.count { decided() }
                        }
                    }
                }
                if inRow {
                    actionRow(shown.choices, words: shown.words, skip: style.skip, pick: pick?.choice == shown.choices.first?.title ? pick?.reason : nil)
                    DecisionArtifactsView(items: artifacts.found?.deciding(asking) ?? [])
                } else {
                    DecisionArtifactsView(items: artifacts.found?.deciding(asking) ?? [])
                    ForEach(Array(shown.choices.enumerated()), id: \.element.id) { index, action in
                        ChoiceOption(title: action.title, detail: pick?.choice == action.title ? pick?.reason : nil, index: index, style: style, enabled: action.enabled, run: action.run)
                            .help(action.help ?? action.title)
                    }
                }
                if replying { AgentReplyView(task: task, sent: decided) }
            }
        }
        .plainKeys(style.keys && loaded && (asking.isEmpty || choosing != nil)) { key in
            guard let index = ChoiceOption.index(for: key, count: shown.choices.count), shown.choices[index].enabled else { return false }
            shown.choices[index].run()
            return true
        }
    }

    /// The choices side by side (the first filled, with ↩), then what can always be done, quietly. `pick` is why AI put the first one first.
    private func actionRow(_ choices: [DecisionAction], words: [DecisionAction], skip: (() -> Void)?, pick: String?) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            FlowLayout(spacing: 8) {
                ForEach(Array(choices.enumerated()), id: \.element.id) { index, action in
                    let button = Button(action: action.run) {
                        HStack(spacing: 8) { Text(action.title); if index == 0 { Text("↩").accessibilityHidden(true) } }
                    }
                    .disabled(!action.enabled).help(action.help ?? action.title)
                    if index == 0 { button.buttonStyle(.prominent) } else { button.buttonStyle(.quiet) }
                }
                ForEach(words) { word in
                    Button(action: word.run) { Text(word.title).frame(minHeight: 30) }.buttonStyle(.hover).foregroundStyle(Theme.secondary).disabled(!word.enabled).help(word.help ?? word.title)
                }
                if let skip { Button(action: skip) { Text("Skip").frame(minHeight: 30) }.buttonStyle(.hover).foregroundStyle(Theme.secondary).keyboardShortcut(.rightArrow, modifiers: .command).help("It comes back at the end (⌘→)") }
            }
            if let pick { Label(pick, icon: "wand").font(Theme.small).foregroundStyle(Theme.secondary) }
        }
        .padding(.bottom, 16)
    }

    private var standard: some View {
        DecisionLayout(replying: replying) {
            CardHeading(reason: item.reason, title: task.title, priority: task.isDone ? nil : task.priority, openHelp: "Open the task", open: { open() }) {
                if let client = task.clientName { ClientChip(name: client, color: task.clientColorValue) }
                if let project = task.projectName { ProjectChip(name: project) }
                SourceMark(task: task, plain: false, size: 12)
                // The reason is the badge above the title, so what a pill would say again is left out: the agent's mark in the agents section,
                // the hold chip where it is the reason (a snooze that ended, in review), and "Overdue" (the day stays).
                if !["woke", "in_review", "responses"].contains(item.section) { HoldChip(task: task) }
                if item.section != "agents", let mark = task.agentMark { Chip(mark.text, icon: mark.icon, tint: mark.tint) }
                if let mark = task.workLeftMark { Chip(mark.text, icon: mark.icon, tint: mark.tint).help(mark.tooltip) }
                ForEach(task.prStatus?.problemTexts ?? [], id: \.self) { Chip($0, tint: Theme.danger) }
                if item.section == "overdue", let due = task.dueDate { Chip("Due \(Day.short(due))", icon: "flag", tint: Theme.danger) }
                else if let due = task.dueText { Chip(due, icon: "flag", tint: task.isOverdue ? Theme.danger : Theme.secondary) }
            }
            if task.isNewlyAssigned {
                HStack(spacing: 6) { Lucide("user-round-plus", size: 13).foregroundStyle(Theme.accent); Text(task.assignedText).font(Theme.small).foregroundStyle(Theme.secondary) }
            }
            EmailReplyLine(task: task, opened: { host?.leftForAnotherApp() })
            // The question its agent is waiting on: answering it decides the item.
            ForEach(Array(asking.enumerated()), id: \.element.id) { index, thread in
                // One agent's choices are pinned below where there is room; else they follow their question, as each of several agents' do.
                request(thread, at: index, part: pinsChoices ? .question : .whole)
            }
            if let run = item.overnight { OvernightReportView(run: run) }
            else if let response { AgentResponseView(response: response, task: task, context: context, opened: { host?.leftForAnotherApp() }) }
            else if asking.isEmpty, !context.isEmpty { DescriptionExcerpt(text: context) }
            DecisionArtifactsView(items: artifacts.found?.deciding(asking) ?? [])
            if replying { AgentReplyView(task: task, sent: decided) }
        } decisions: {
            if pinsChoices, let thread = asking.first { request(thread, at: 0, part: .choices) }
            // The choices above take the first numbers; the actions go on from there.
            RecommendationLine(pick: asking.isEmpty ? recommendation.pick(for: recommendationKey) : nil, pending: recommendation.pending(for: recommendationKey))
            ActionGrid(actions: actions, after: choiceCount(before: asking.count),
                       recommended: asking.isEmpty && choosing == nil ? recommendation.pick(for: recommendationKey)?.choice : nil)
        }
    }

    #if os(iOS)
    @Environment(\.horizontalSizeClass) private var width
    @Environment(\.verticalSizeClass) private var height
    /// A phone, upright or on its side: pinned choices would leave no room to read what they answer.
    private var cramped: Bool { width == .compact || height == .compact }
    #else
    private var cramped: Bool { false }
    #endif
    private var pinsChoices: Bool { asking.count == 1 && !cramped }

    private func request(_ thread: TaskThread, at index: Int, part: DecisionRequestView.Part) -> some View {
        DecisionRequestView(taskId: task.id, thread: thread, firstNumber: choiceCount(before: index) + 1, named: asking.count > 1,
                            pick: thread.id == openThread?.id ? recommendation.pick(for: recommendationKey) : nil, part: part) {
            answered.insert(thread.id)
            if answered.count >= asking.count { decided() }
        }
    }

    /// The two ways of choosing a day (a snooze, a follow-up) replace the actions until one is picked or it is cancelled, so each has its number too.
    private enum Choosing { case snooze, waiting }
    @State private var choosing: Choosing?
    @State private var pickingTime = false
    @State private var asking: [TaskThread] = []
    @State private var response: AgentResponse?
    @State private var replying = false
    @State private var context = ""
    @State private var artifacts = TaskArtifactsLoader()
    @State private var loaded = false
    @State private var recommendation = RecommendationState()

    /// What the AI is asked (nothing until the task is read).
    private var ask: DecisionAsk { DecisionAsk.task(task, item: item, asking: asking, response: response) }
    private var recommendationKey: String? { loaded && item.overnight == nil ? ask.key : nil }
    private var openThread: TaskThread? { DecisionAsk.openThread(asking) }
    @State private var answered: Set<Int> = []

    /// How many numbered choices the questions before this one offer (an answered question's are gone).
    private func choiceCount(before index: Int) -> Int {
        asking.prefix(index).reduce(0) { $0 + (answered.contains($1.id) ? 0 : $1.openQuestion?.options?.count ?? 0) }
    }

    private var actions: [DecisionAction] {
        switch choosing {
        case .snooze:
            return SnoozeChoice.choices().map { choice in
                DecisionAction(title: choice.title, icon: choice.icon, help: choice.note()) { decide { await session.snooze(task, to: choice) } }
            } + [
                DecisionAction(title: "Pick a time…", icon: "calendar-clock") { pickingTime = true; choosing = nil },
                DecisionAction(title: "Cancel", icon: "x") { choosing = nil }
            ]
        case .waiting:
            return [
                DecisionAction(title: "Follow up tomorrow", icon: "sunrise") { waiting(days: 1) },
                DecisionAction(title: "In 3 days", icon: "calendar-days") { waiting(days: 3) },
                DecisionAction(title: "Next week", icon: "calendar-days") { waiting(days: 7) },
                DecisionAction(title: "Cancel", icon: "x") { choosing = nil }
            ]
        case nil:
            return cardActions
        }
    }

    private var cardActions: [DecisionAction] {
        let usual = CardAction.list(task, wrappingUp: item.wrapUp != nil, hasResponse: response?.replyable == true)
        guard let run = item.overnight else { return usual.map(button) }
        // The run's own choices first; a new agent is not what reading one is for.
        return overnightActions(run) + usual.filter { $0 != .startAgent }.map(button)
    }

    /// The run's own choices: sending held work out, reading it later, and putting the run away.
    private func overnightActions(_ run: OvernightRun) -> [DecisionAction] {
        var list: [DecisionAction] = []
        if run.offersPullRequest {
            list.append(DecisionAction(title: "Open pull request", icon: "git-pull-request", help: "Ask the agent to push and open it") {
                decide { await session.overnightCall(run, "POST", "/pull-request", done: "Asked the agent to open a pull request") }
            })
        }
        if run.offersComment(source: task.source) {
            list.append(DecisionAction(title: "Post comment", icon: "message-square", help: "Post the answer on the task at \(task.sourceName)") {
                Task { await session.overnightCall(run, "POST", "/comment", done: "Posted the comment") }
            })
        }
        if statusChangeable && task.hold != "in_review" {
            list.append(DecisionAction(title: "In review", icon: "eye") { decide { await session.update(task, status: "in_review") != nil } })
        }
        list.append(DecisionAction(title: "Dismiss", icon: "x", help: "Take it off this list") { decide { await session.overnightCall(run, "DELETE") } })
        return list
    }

    private func button(_ action: CardAction) -> DecisionAction {
        let title = action.title
        switch action {
        case .wrapUp:
            return DecisionAction(title: title, icon: "package-check", help: "Mark done and wrap up, with no update") { wrapUp() }
        case .skipWrapUp:
            return DecisionAction(title: title, icon: "skip-forward", help: "Take it off this list, with nothing said") { wrapUp(skip: true) }
        case .details:
            return DecisionAction(title: title, icon: "file-text", help: "Write what shipped and the client update") {
                router.wrapUp(task.id)
                if let host { host.openInPM() } else { session.deciding = false }
            }
        case .fix:
            let followup = task.prStatus?.checksFailing == true ? "fix_ci" : "address_review"
            return DecisionAction(title: title, icon: "bot") { Task { await session.launch(task: task, followup: followup) }; decided() }
        case .openPullRequest:
            return DecisionAction(title: title, icon: "git-pull-request") { if let url = task.prUrl.flatMap(URL.init(string:)) { Platform.open(url) }; host?.leftForAnotherApp() }
        case .reply:
            return DecisionAction(title: title, icon: "reply") { replying.toggle() }
        case .markDone:
            return DecisionAction(title: title, icon: "check") { decide { await session.complete(task) } }
        case .gotIt:
            return DecisionAction(title: title, icon: "check") { decide { await session.markAssignmentSeen(task) } }
        case .handled:
            return DecisionAction(title: title, icon: "check-check") { decide { await session.handled(task) } }
        case .waitThreeDays:
            return DecisionAction(title: title, icon: "hourglass") { decide { await session.waitAgain(task, days: 3) } }
        case .snooze:
            return DecisionAction(title: title, icon: "moon", help: "Snooze: set aside until a time or a day. Only in pm") { choosing = .snooze }
        case .chat:
            return DecisionAction(title: title, icon: "message-square") { if let link = task.threadLink { AgentLinks.open(link) }; host?.leftForAnotherApp(); decided() }
        case .startAgent:
            return DecisionAction(title: title, icon: "rocket", enabled: action.isEnabled(task),
                                  help: action.isEnabled(task) ? "Start an agent for this task in a new worktree" : "Set the project's repository folder to launch work") {
                Task { await session.launch(task: task) }
                decided()
            }
        case .waiting:
            return DecisionAction(title: title, icon: "hourglass", help: "Mark it as waiting on someone else") { choosing = .waiting }
        }
    }

    private func wrapUp(skip: Bool = false) {
        guard let wrapUp = item.wrapUp else { return }
        Task { await session.wrapUp(wrapUp, skip: skip); decided() }
    }

    private func waiting(days: Int) {
        let day = Day.adding(days, to: Day.today())
        decide { await session.update(task, status: "waiting", followUpOn: .some(day)) != nil }
    }

    /// The task's own page, behind the sheet.
    private func open() {
        router.openTask(task.id)
        if let host { host.openInPM() } else { session.deciding = false }
    }
}

/// The task's own description, a few lines of it, fading out where there is more. The web app's `Excerpt`.
struct DescriptionExcerpt: View {
    var text: String
    @State private var full: CGFloat = 0
    private let limit: CGFloat = 112

    var body: some View {
        MarkdownView(source: String(text.prefix(600)), taskChips: false)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { full = $0 }
            .frame(height: full > limit ? limit : nil, alignment: .top)
            .clipped()
            // brand-allow: a mask, where only the alpha counts
            .mask { LinearGradient(stops: [.init(color: .black, location: full > limit ? 0.7 : 1), .init(color: full > limit ? .clear : .black, location: 1)], startPoint: .top, endPoint: .bottom) }
            .padding(.horizontal, 12).padding(.vertical, 8)
            .overlay(RoundedRectangle(cornerRadius: Theme.radius, style: .continuous).strokeBorder(Theme.divider))
    }
}

/// A pull request someone asked you to review: it is read at GitHub, so deciding is going there.
private struct ReviewDecisionCard: View {
    @Environment(\.decideHost) private var host
    var request: ReviewRequest
    var item: DecisionItem
    var decided: () -> Void

    @Environment(\.choiceCard) private var choiceCard

    private func review() {
        if let url = URL(string: request.url) { Platform.open(url) }
        host?.leftForAnotherApp()
        decided()
    }

    var body: some View {
        if let choiceCard {
            ChoiceCard(style: choiceCard, context: [request.id, request.author].compactMap(\.self).joined(separator: "  "), words: []) {
                ChoiceHeadline(text: request.title)
                ChoiceGap(style: choiceCard)
                ChoiceOption(title: "Review at GitHub", index: 0, style: choiceCard, run: review)
            }
            .plainKeys(choiceCard.keys) { key in
                if key == "\r" { review(); return true }
                return false
            }
        } else {
            standard
        }
    }

    private var standard: some View {
        DecisionLayout {
            CardHeading(reason: item.reason, title: request.title, priority: nil) {
                Chip(request.id, icon: "git-pull-request", tint: Theme.accent)
                if let author = request.author { Chip("by \(author)") }
            }
        } decisions: {
            ActionGrid(actions: [
                DecisionAction(title: "Review at GitHub", icon: "git-pull-request") { review() }
            ])
        }
    }
}

/// An @-mention at GitHub, Linear or ClickUp: read at its source, and Got it takes it off the list.
private struct MentionDecisionCard: View {
    @Environment(AppSession.self) private var session
    @Environment(\.decideHost) private var host
    var mention: Mention
    var item: DecisionItem
    var decided: () -> Void

    @Environment(\.choiceCard) private var choiceCard

    private func gotIt() { Task { if await session.dismissMention(mention) { decided() } } }

    private func openSource() {
        guard let url = URL(string: mention.url) else { return }
        Platform.open(url)
        host?.leftForAnotherApp()
    }

    var body: some View {
        if let choiceCard {
            ChoiceCard(style: choiceCard, context: [mention.by, mention.ref, mention.whenText].compactMap(\.self).joined(separator: "  "), words: []) {
                ChoiceHeadline(text: mention.title)
                ChoiceGap(style: choiceCard)
                if let excerpt = mention.excerpt, !excerpt.isEmpty { Text(excerpt).font(BrandFont.sized(14)).foregroundStyle(Theme.secondary).lineLimit(5).padding(.bottom, 8) }
                ChoiceOption(title: "Got it", index: 0, style: choiceCard, run: gotIt)
                ChoiceOption(title: "Open at \(mention.source.capitalized)", index: 1, style: choiceCard, run: openSource)
            }
            .plainKeys(choiceCard.keys) { key in
                guard let index = ChoiceOption.index(for: key, count: 2) else { return false }
                if index == 0 { gotIt() } else { openSource() }
                return true
            }
        } else {
            standard
        }
    }

    private var standard: some View {
        DecisionLayout {
            CardHeading(reason: item.reason, title: mention.title, priority: nil, openHelp: "Open at \(mention.source.capitalized)", open: { openSource() }) {
                if let by = mention.by { Chip("by \(by)", icon: "message-square", tint: Theme.accent) }
                if let ref = mention.ref { Chip(ref) }
                if let when = mention.whenText { Chip(when) }
            }
            if let excerpt = mention.excerpt, !excerpt.isEmpty {
                Text(excerpt).font(Theme.body).foregroundStyle(Theme.secondary).lineLimit(5)
            }
        } decisions: {
            ActionGrid(actions: [
                DecisionAction(title: "Got it", icon: "check") { gotIt() }
            ])
        }
    }
}

extension AppSession {
    /// Marks a task done in place (Decision mode stays where it is), with a message saying so and Undo.
    @discardableResult func complete(_ task: PMTask) async -> Bool {
        guard let updated = await update(task, status: "done") else { return false }
        show(.success, updated.message ?? "Marked \(task.title) done", action: BannerAction(label: "Undo") { Task { await self.restore(task) } })
        return true
    }
}

extension View {
    /// Shows Decision mode when something asks for it (a sheet on iPhone and iPad, a card in the window on the Mac so it stays resizable) (`AppSession.deciding`: Needs Me's Decide button, the launcher's command).
    func decisionSheet() -> some View { modifier(DecisionSheetModifier()) }
}

private struct DecisionSheetModifier: ViewModifier {
    @Environment(AppSession.self) private var session

    func body(content: Content) -> some View {
        #if os(macOS)
        // Not a sheet: a sheet holds the window still, and this one can be resized while it is open. The page is dimmed behind a card in the window.
        content
        // Opened here (Needs Me, the launcher) while the floating one is up: there is one Decide.
        .onChange(of: session.deciding) { _, deciding in if deciding { DecidePanel.shared.close() } }
        .overlay {
            if session.deciding {
                ZStack {
                    Theme.scrim.opacity(0.35).ignoresSafeArea().onTapGesture { session.deciding = false }
                    DecisionView(attention: session.attention).environment(session).environment(Shared.router)
                        .frame(maxWidth: 880, maxHeight: 820)
                        .padding(24)
                        .accessibilityAddTraits(.isModal)
                }
            }
        }
        #else
        content.sheet(isPresented: Binding(get: { session.deciding }, set: { session.deciding = $0 })) {
            DecisionView(attention: session.attention).environment(session).environment(Shared.router)
        }
        #endif
    }
}
