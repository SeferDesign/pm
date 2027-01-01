import SwiftUI
import SeferUI
import SeferBrand

/// Needs Me: what is waiting on you, by reason (agents, work they left unsaved, pull requests, reviews, mentions, replies, assignments, snoozes that ended, follow-ups, overdue and in review),
/// most pressing first. The same answer as the web app's page (`GET /attention`); the sidebar lists it, with a count, only while there is something.
struct AttentionScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    /// The filter just picked from the Filter menu: it shows, with its list open, before it has a value.
    @State private var adding: String?
    /// What the filters (SDC-281) narrow the page to: why it is there, its client, its project, its source. Kept while you are on the page.
    @State private var filter = AttentionFilter()
    /// The item shown beside the list, where there is room for both.
    @State private var selected: String?
    @State private var width: CGFloat = 0
    @FocusState private var listFocused: Bool
    @Environment(\.brandCalm) private var brandCalm
    /// The calm page: actions in its header rather than a filter row, and side by side a two-line list with the chosen item as a wide inspector.
    private var calm: Bool { brandCalm }
    /// What the calm header's Decide all, filter and the inspector's two buttons act on (set by the page once it is read).
    @State private var listed: (attention: Attention, current: DecisionItem?)?
    #if !os(macOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    private var split: Bool { sizeClass != .compact && width >= Self.splitFrom }
    #else
    private var split: Bool { width >= Self.splitFrom }
    #endif
    /// The width below which the list and the item cannot stand side by side.
    static let splitFrom: CGFloat = 620

    var body: some View {
        VStack(spacing: 0) {
            // Beside the list the item is already there to decide, so Decide is only offered where it is not (the calm page offers Decide all).
            if calm && split {
                PageTitle(title: "Needs Me", newTask: false) { calmHeader }.syncToolbar()
            } else {
                PageTitle(title: "Needs Me") {
                    if !split {
                        HStack(spacing: 18) {
                            if calm, let listed { calmFilterMenu(listed.attention) }
                            decideButton
                        }
                    }
                }.syncToolbar()
                HeaderRule()
            }
            Loaded(load: { session in try await session.get("/attention", query: ["today": Day.today()]) as Attention }) { attention, _ in
                let sections = filter.apply(to: attention.sections)
                if calm && split {
                    calmPage(attention, sections: sections)
                } else if split {
                    splitPage(attention, sections: sections)
                } else if calm {
                    VStack(spacing: 0) {
                        Color.clear.frame(height: 0).onChange(of: attention.count, initial: true) { listed = (attention, nil) }
                        if filter.isActive || adding != nil {
                            filterRow(attention, shown: sections)
                            Hairline()
                        }
                        ScrollView {
                            moves(attention, sections: sections, items: NeedsMeGroup.ordered(DecisionQueue(attention: Attention(count: attention.count, sections: sections)).items), current: nil)
                        }
                            .scrollColumn(inset: 24)
                    }
                } else {
                VStack(spacing: 0) {
                    // What the header's filter menu acts on.
                    Color.clear.frame(height: 0).onChange(of: attention.count, initial: true) { listed = (attention, nil) }
                    filterRow(attention, shown: sections)
                    Hairline()
                    ScrollView {
                        if let notice = attention.emailNotice {
                            Text("Email: \(notice)").font(Theme.small).foregroundStyle(Theme.secondary)
                                .padding(.horizontal, 14).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
                        }
                        SnoozedEmailsView(emails: attention.emailSnoozed ?? [])
                        if sections.isEmpty && filter.isActive && !attention.sections.isEmpty {
                            VStack(alignment: .leading, spacing: 8) {
                                Text("Nothing that needs you matches these filters.").font(Theme.body).foregroundStyle(Theme.secondary)
                                Button("Clear filters") { filter = AttentionFilter() }.buttonStyle(.quiet)
                            }
                            .padding(20).frame(maxWidth: .infinity, alignment: .leading)
                        } else if sections.isEmpty {
                            Text("Nothing is waiting on you.").font(BrandFont.sized(20, .title3, weight: .semibold)).foregroundStyle(Theme.primary)
                                .padding(20).frame(maxWidth: .infinity, alignment: .leading)
                        } else {
                            LazyVStack(spacing: 0) {
                                ForEach(sections) { section in
                                    if section.key == "reviews" {
                                        VStack(spacing: 0) {
                                            GroupHeader(title: section.title, icon: WidgetSnapshot.icon(forReason: section.key))
                                            ForEach(section.requests) { request in
                                                ReviewRequestRow(request: request)
                                                RowRule()
                                            }
                                        }
                                        .listCard()
                                    } else if section.key == "mentions" {
                                        VStack(spacing: 0) {
                                            GroupHeader(title: section.title, icon: WidgetSnapshot.icon(forReason: section.key))
                                            ForEach(section.mentions) { mention in
                                                MentionRow(mention: mention)
                                                RowRule()
                                            }
                                        }
                                        .listCard()
                                    } else if section.key == "email" {
                                        VStack(spacing: 0) {
                                            GroupHeader(title: section.title, icon: WidgetSnapshot.icon(forReason: section.key))
                                            ForEach(section.emails) { email in
                                                EmailRow(email: email)
                                                RowRule()
                                            }
                                        }
                                        .listCard()
                                    } else if section.key == "wrap_up" {
                                        VStack(spacing: 0) {
                                            GroupHeader(title: section.title, icon: WidgetSnapshot.icon(forReason: section.key))
                                            WrapUpRows(items: section.wrapUps) { router.wrapUp($0) }
                                        }
                                        .listCard()
                                    } else {
                                        TaskSections(sections: [TaskSection(title: section.title, tasks: section.tasks, icon: WidgetSnapshot.icon(forReason: section.key))], showAssigned: true, selectButton: false,
                                                     below: { task in below(task, in: section) })
                                            .environment(\.saysPullProblems, true)
                                    }
                                }
                            }
                        }
                    }
                        .scrollColumn(inset: 24)
                }
                }
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }

    // MARK: The calm page

    /// The list's width: 380, less where the window is narrow. The chosen item has the rest.
    private var listWidth: CGFloat { min(380, max(width * 0.42, 260)) }
    private var detailWidth: CGFloat { max(width - listWidth, 300) }

    private var calmHeader: some View {
        HStack(spacing: 0) {
            HStack(spacing: 14) {
                if session.attention.count > 0 {
                    Button("Decide all") { session.deciding = true }.buttonStyle(.plain).font(BrandFont.sized(13)).foregroundStyle(Theme.secondary)
                        .help("Go through what needs you, one item at a time")
                }
                if let listed { calmFilterMenu(listed.attention) }
            }
            .fixedSize()
            .padding(.trailing, 24)
            HStack(spacing: 16) {
                if let listed, let item = listed.current {
                    if case .task(let task) = item.kind {
                        Button("Open task") { router.openTask(task.id) }.buttonStyle(.plain).font(BrandFont.sized(13)).foregroundStyle(Theme.secondary)
                        Menu { TaskMenu(task: task) } label: { Lucide("ellipsis", size: 16).foregroundStyle(Theme.secondary).frame(width: 26, height: 26).contentShape(Rectangle()) }
                            .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).menuIcons().fixedSize().accessibilityLabel("More")
                    }
                    let items = DecisionQueue(attention: Attention(count: listed.attention.count, sections: filter.apply(to: listed.attention.sections))).items
                    if let index = items.firstIndex(where: { $0.key == item.key }) {
                        Text("\(index + 1) of \(items.count)").font(BrandFont.sized(13)).monospacedDigit().foregroundStyle(Theme.secondary)
                    }
                }
            }
            .lineLimit(1)
            .frame(width: detailWidth - 24, alignment: .trailing)
        }
    }

    private func calmFilterMenu(_ attention: Attention) -> some View {
        let choices = AttentionFilter.choices(in: attention.sections)
        let tasks = filter.apply(to: attention.sections).filter { $0.key != "wrap_up" }.flatMap(\.tasks)
        let email = session.includeEmail
        return Menu {
            Section {
                if filter.reason.isEmpty, !choices.reasons.isEmpty { Button("Why it needs you", icon: "list-filter") { adding = "reason" } }
                if filter.client.isEmpty, !choices.clients.isEmpty { Button("Client", icon: "users") { adding = "client" } }
                if filter.project == 0, !choices.projects.isEmpty { Button("Project", icon: "folder-kanban") { adding = "project" } }
                if filter.source.isEmpty, !choices.sources.isEmpty { Button("Source", icon: "layers") { adding = "source" } }
            }
            Section {
                if !session.googleAccounts.isEmpty { Button("Include email", icon: email ? "check" : "mail") { includeEmail(!email) } }
                if tasks.filter({ !$0.isDone }).count > 1 {
                    Button(session.bulk.selecting ? "Stop selecting" : "Select", icon: "square-check") { if session.bulk.selecting { session.bulk.stop() } else { session.bulk.begin(tasks) } }
                }
            }
        } label: {
            Lucide("list-filter", size: 16).foregroundStyle(filter.isActive ? Theme.accent : Theme.secondary).contentShape(Rectangle())
        }
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).menuIcons().fixedSize()
        .accessibilityLabel("Filter").help("Filter")
    }

    private func includeEmail(_ include: Bool) {
        Task { for account in session.googleAccounts where account.disabled != true && account.email != include { await session.setGoogleUse(account, email: include) } }
    }

    private func calmPage(_ attention: Attention, sections: [Attention.Section]) -> some View {
        let items = DecisionQueue(attention: Attention(count: attention.count, sections: sections)).items
        let current = items.first { $0.key == selected } ?? items.first
        // Nothing takes a plain key while the pane is over the page, or Decide.
        let covered = session.deciding || router.selectedPullRequest != nil || router.selectedEvent != nil || (router.taskOpening != .page && router.selectedTaskID != nil)
        return HStack(spacing: 0) {
            VStack(spacing: 0) {
                if filter.isActive || adding != nil { filterRow(attention, shown: sections) }
                calmList(attention, sections: sections, items: items, current: current)
            }
            .frame(width: listWidth)
            Group {
                if let current {
                    DecisionCard(item: current) { select(after: current.key, in: items) }
                        .environment(\.choiceCard, ChoiceCardStyle(keys: !covered))
                        // The list's row beside it already names the task under its question.
                        .environment(\.decisionOmitsTitle, true)
                        .id(current.key)
                        .disabled(session.deciding)
                        .frame(maxWidth: 660)
                        .padding(.horizontal, 12).padding(.top, 12)
                } else {
                    Color.clear
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        // The sheet draws the line between them, so it reaches the top.
        .sheetSplit(trailing: detailWidth)
        .onChange(of: current?.key, initial: true) { listed = (attention, current) }
        .onChange(of: attention.count) { listed = (attention, current) }
    }

    private func calmList(_ attention: Attention, sections: [Attention.Section], items: [DecisionItem], current: DecisionItem?) -> some View {
        ScrollViewReader { scroll in
            ScrollView {
                moves(attention, sections: sections, items: items, current: current)
            }
                .scrollColumn(inset: 24)
            .focusable()
            .focused($listFocused)
            .focusEffectDisabled()
            .onKeyPress(.downArrow) { move(1, from: current, in: items, scroll: scroll) }
            .onKeyPress(.upArrow) { move(-1, from: current, in: items, scroll: scroll) }
            .onAppear { listFocused = true }
        }
    }

    /// The calm list, wide and narrow: "Your move" (all that is counted, what was merged and needs wrapping up last, with its bar), then what
    /// an agent is at work on. Beside the item a row chooses it; on a narrow screen (`current` nil) it opens the task, with what can be done
    /// about it without opening it under the row.
    private func moves(_ attention: Attention, sections: [Attention.Section], items: [DecisionItem], current: DecisionItem?) -> some View {
        let narrow = current == nil
        // What an agent is asking, which is what its row says.
        let questions = Dictionary(sections.flatMap(\.items).compactMap { item in item.question?.title.map { (item.key, $0) } }, uniquingKeysWith: { first, _ in first })
        let working = filter.apply(to: [Attention.Section(key: "", title: "", items: (attention.working ?? []).map { Attention.Item(kind: "task", key: "working-\($0.id)", task: $0.task) })])
            .flatMap(\.tasks).map(\.id)
        let atWork = (attention.working ?? []).filter { working.contains($0.id) }
        return VStack(alignment: .leading, spacing: 0) {
            if let notice = attention.emailNotice {
                Text("Email: \(notice)").font(Theme.small).foregroundStyle(Theme.secondary).padding(.horizontal, 24).padding(.top, 12)
            }
            if sections.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text(filter.isActive && !attention.sections.isEmpty ? "Nothing that needs you matches these filters." : "Nothing is waiting on you.")
                        .font(Theme.body).foregroundStyle(Theme.secondary)
                    if filter.isActive { Button("Clear filters") { filter = AttentionFilter() }.buttonStyle(.quiet) }
                }
                .padding(24)
            } else {
                ForEach(NeedsMeGroup.allCases, id: \.self) { group in
                    let rows = items.filter { $0.wrapUp == nil && NeedsMeGroup(section: $0.section) == group }
                    if !rows.isEmpty {
                        groupTitle(group.title)
                        ForEach(rows) { item in
                            calmRow(item, question: questions[item.key], current: current, below: narrow ? sections : []).padding(.horizontal, 12)
                            if narrow { extra(item, in: sections) }
                        }
                    }
                }
                ForEach(sections.filter { $0.key == "wrap_up" }) { section in
                    let rows = items.filter { $0.section == section.key }
                    if !rows.isEmpty {
                        Text(section.title).font(BrandFont.sized(12)).foregroundStyle(Theme.tertiary)
                            .padding(.horizontal, 24).padding(.top, 14).padding(.bottom, 6)
                            .accessibilityAddTraits(.isHeader)
                        WrapUpRows(items: section.wrapUps, open: { router.wrapUp($0) }, compactRow: { item in
                            AnyView(Group { if let row = rows.first(where: { $0.wrapUp?.id == item.id }) { calmRow(row, question: nil, current: current) } })
                        })
                        .padding(.horizontal, 12)
                    }
                }
            }
            if !atWork.isEmpty {
                // The wrap-up's bar ends with a rule of its own.
                if !sections.contains(where: { $0.key == "wrap_up" }) { Hairline().padding(.horizontal, 12).padding(.top, 14) }
                groupTitle("AI is working")
                ForEach(atWork) { workingRow($0).padding(.horizontal, 12) }
            }
            SnoozedEmailsView(emails: attention.emailSnoozed ?? [])
        }
        .padding(.top, narrow ? 0 : 4).padding(.bottom, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func groupTitle(_ title: String) -> some View {
        Text(title).font(BrandFont.sized(12, weight: .semibold)).foregroundStyle(Theme.secondary)
            .padding(.horizontal, 24).padding(.top, 14).padding(.bottom, 6)
            .accessibilityAddTraits(.isHeader)
    }

    /// Under a row on a narrow screen: what can be done about it without opening it.
    @ViewBuilder private func extra(_ item: DecisionItem, in sections: [Attention.Section]) -> some View {
        if case .task(let task) = item.kind, let section = sections.first(where: { $0.key == item.section }), let extra = below(task, in: section) {
            extra
        }
    }

    /// Two lines beside a dot of the client's color: what it asks or is called, and the one thing that tells why. Without a `current` (a narrow
    /// screen) the row opens what it is about.
    private func calmRow(_ item: DecisionItem, question: String?, current: DecisionItem?, below: [Attention.Section] = []) -> some View {
        let row = Row(item)
        let isCurrent = item.key == current?.key
        let line = NeedsMeLine(item, question: question)
        return HStack(spacing: 8) {
            if session.bulk.selecting, let task = row.task, !task.isDone {
                Button { session.bulk.toggle(task) } label: {
                    Lucide(session.bulk.contains(task.id) ? "square-check" : "square", size: 15).foregroundStyle(session.bulk.contains(task.id) ? Theme.accent : Theme.secondary)
                }
                .buttonStyle(.plain).padding(.leading, 6)
                .accessibilityLabel("Select \(row.title)").accessibilityValue(session.bulk.contains(task.id) ? "Selected" : "Not selected")
            }
            Button {
                if current == nil { open(item) } else {
                    selected = item.key
                    listFocused = true
                }
            } label: {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(line.title).font(BrandFont.sized(14)).foregroundStyle(Theme.primary).lineLimit(current == nil ? 2 : 1)
                        let parts = NeedsMeLine.parts(item, line: line, question: question)
                        let why = saysBelow(parts.why, danger: line.danger, item, in: below) ? nil : parts.why
                        HStack(spacing: 8) {
                            if let context = parts.context { Text(context).foregroundStyle(Theme.secondary) }
                            Spacer(minLength: 0)
                            if let why { Text(why).foregroundStyle(line.danger ? Theme.danger : Theme.secondary) }
                        }
                        .font(BrandFont.sized(12)).lineLimit(1)
                    }
                }
                .padding(.horizontal, 12).padding(.vertical, 7)
                .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(isCurrent ? .isSelected : [])
            if current == nil, let mention = mention(item) {
                Button { Task { await session.dismissMention(mention) } } label: { Lucide("x", size: 12).padding(6) }
                    .buttonStyle(.quiet).help("Got it: remove from this list").accessibilityLabel("Dismiss the mention of you in \(mention.title)")
            }
        }
        .background(isCurrent ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: BrandLayout.radiusMedium))
        .contextMenu {
            if let task = row.task { TaskMenu(task: task) }
        }
        .id(item.key)
    }

    private func mention(_ item: DecisionItem) -> Mention? {
        if case .mention(let mention) = item.kind { mention } else { nil }
    }

    private func open(_ item: DecisionItem) {
        switch item.kind {
        case .task(let task): router.select(task)
        case .review(let request): if let url = URL(string: request.url) { Platform.open(url) }
        case .mention(let mention): if let url = URL(string: mention.url) { Platform.open(url) }
        // An email has no page of its own: Decide shows it.
        case .email: session.deciding = true
        }
    }

    /// A task an agent is at work on: its latest line, else how long it has been at it. Opens the task.
    private func workingRow(_ working: Attention.Working) -> some View {
        Button { router.openTask(working.id) } label: {
            HStack(alignment: .top, spacing: 8) {
                StatusIcon(state: "active")
                VStack(alignment: .leading, spacing: 2) {
                    Text(working.task.title).font(BrandFont.sized(14)).foregroundStyle(Theme.primary).lineLimit(1)
                    TimelineView(.everyMinute) { context in
                        if let detail = working.detail(now: context.date) { Text(detail).font(BrandFont.sized(12)).foregroundStyle(Theme.secondary).lineLimit(1) }
                    }
                }
            }
            .padding(.horizontal, 9).padding(.vertical, 7)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .contextMenu { TaskMenu(task: working.task) }
    }

    // MARK: List and item side by side

    /// A short list of what needs you, and the chosen item with everything you can do about it.
    private func splitPage(_ attention: Attention, sections: [Attention.Section]) -> some View {
        let items = NeedsMeGroup.ordered(DecisionQueue(attention: Attention(count: attention.count, sections: sections)).items)
        let current = items.first { $0.key == selected } ?? items.first
        return HStack(spacing: 0) {
            VStack(spacing: 0) {
                filterRow(attention, shown: sections)
                Hairline()
                list(attention, sections: sections, items: items, current: current)
            }
            .frame(width: min(max(width * 0.34, 260), 340))
            Hairline()
            Group {
                if let current {
                    DecisionCard(item: current) { select(after: current.key, in: items) }
                        .frame(maxWidth: 720)
                        .id(current.key)
                        // Decide over the page has the same shortcuts.
                        .disabled(session.deciding)
                } else {
                    Text(filter.isActive ? "" : "Nothing is waiting on you.").font(BrandFont.sized(20, .title3, weight: .semibold)).foregroundStyle(Theme.primary)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func list(_ attention: Attention, sections: [Attention.Section], items: [DecisionItem], current: DecisionItem?) -> some View {
        ScrollViewReader { scroll in
            ScrollView {
                VStack(alignment: .leading, spacing: 2) {
                    if let notice = attention.emailNotice {
                        Text("Email: \(notice)").font(Theme.small).foregroundStyle(Theme.secondary).padding(.horizontal, 10).padding(.vertical, 8)
                    }
                    if sections.isEmpty && filter.isActive && !attention.sections.isEmpty {
                        Text("Nothing that needs you matches these filters.").font(Theme.body).foregroundStyle(Theme.secondary).padding(10)
                        Button("Clear filters") { filter = AttentionFilter() }.buttonStyle(.quiet).padding(.horizontal, 10)
                    }
                    ForEach(sections) { section in
                        let rows = items.filter { $0.section == section.key }
                        if !rows.isEmpty {
                            Text(section.title).font(Theme.small.weight(.semibold)).foregroundStyle(Theme.secondary)
                                .padding(.horizontal, 10).padding(.top, 14).padding(.bottom, 4)
                                .accessibilityAddTraits(.isHeader)
                            if section.key == "wrap_up" {
                                WrapUpRows(items: section.wrapUps, open: { router.wrapUp($0) }, compactRow: { item in
                                    AnyView(Group { if let row = rows.first(where: { $0.wrapUp?.id == item.id }) { compactRow(row, current: current) } })
                                })
                            } else {
                                ForEach(rows) { compactRow($0, current: current) }
                            }
                        }
                    }
                    SnoozedEmailsView(emails: attention.emailSnoozed ?? [])
                }
                .padding(8)
            }
            .focusable()
            .focused($listFocused)
            .focusEffectDisabled()
            .onKeyPress(.downArrow) { move(1, from: current, in: items, scroll: scroll) }
            .onKeyPress(.upArrow) { move(-1, from: current, in: items, scroll: scroll) }
            .onAppear { listFocused = true }
        }
    }

    /// Only what tells one item from another: what it is, whose it is and how old.
    private func compactRow(_ item: DecisionItem, current: DecisionItem?) -> some View {
        let shown = Row(item)
        let isCurrent = item.key == current?.key
        return HStack(alignment: .top, spacing: 8) {
            if session.bulk.selecting, let task = shown.task, !task.isDone {
                Button { session.bulk.toggle(task) } label: {
                    Lucide(session.bulk.contains(task.id) ? "square-check" : "square", size: 15).foregroundStyle(session.bulk.contains(task.id) ? Theme.accent : Theme.secondary)
                }
                .buttonStyle(.plain).padding(.leading, 6).padding(.top, 9)
                .accessibilityLabel("Select \(shown.title)").accessibilityValue(session.bulk.contains(task.id) ? "Selected" : "Not selected")
            }
            Button {
                selected = item.key
                listFocused = true
            } label: {
                HStack(alignment: .top, spacing: 9) {
                    Lucide(WidgetSnapshot.icon(forReason: item.section), size: 14).foregroundStyle(isCurrent ? Theme.accent : Theme.secondary).padding(.top, 2)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(shown.title).font(isCurrent ? Theme.body.weight(.semibold) : Theme.body).foregroundStyle(Theme.primary).lineLimit(2).multilineTextAlignment(.leading)
                        HStack(spacing: 6) {
                            if let color = shown.color { Circle().fill(color).frame(width: 7, height: 7).accessibilityHidden(true) }
                            if let detail = shown.detail { Text(detail).lineLimit(1) }
                            Spacer(minLength: 4)
                            if let when = shown.when.flatMap(ISO8601DateFormatter.moment) { Text(when.formatted(.relative(presentation: .numeric, unitsStyle: .narrow))) }
                        }
                        .font(Theme.small).foregroundStyle(Theme.secondary)
                    }
                }
                .padding(.horizontal, 10).padding(.vertical, 8)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(isCurrent ? .isSelected : [])
        }
        .background(isCurrent ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
        .contextMenu {
            if let task = shown.task { TaskMenu(task: task) }
        }
        .id(item.key)
    }

    /// What a compact row says, for each kind of item.
    private struct Row {
        var task: PMTask?
        var title: String
        var detail: String?
        var color: Color?
        var when: String?

        init(_ item: DecisionItem) {
            switch item.kind {
            case .task(let task):
                self.task = task
                title = task.title
                detail = task.clientName ?? task.projectName
                color = task.clientName == nil ? nil : task.clientColorValue
                if item.section == "ai_review" { detail = item.reason }
                when = item.wrapUp?.mergedAt ?? (item.section == "agents" ? task.threadSince : nil)
            case .review(let request):
                title = request.title
                detail = [request.id, request.author].compactMap(\.self).joined(separator: "  ")
            case .mention(let mention):
                title = mention.title
                detail = mention.by ?? mention.ref
                when = mention.at
            case .email(let email):
                title = email.subject
                detail = email.fromName
                when = email.at
            }
        }
    }

    private func move(_ step: Int, from current: DecisionItem?, in items: [DecisionItem], scroll: ScrollViewProxy) -> KeyPress.Result {
        guard let current, let index = items.firstIndex(where: { $0.key == current.key }), items.indices.contains(index + step) else { return .ignored }
        selected = items[index + step].key
        scroll.scrollTo(items[index + step].key)
        return .handled
    }

    /// Once an item is decided, the one after it is shown (the one before, at the end).
    private func select(after key: String, in items: [DecisionItem]) {
        guard let index = items.firstIndex(where: { $0.key == key }) else { return }
        selected = items.indices.contains(index + 1) ? items[index + 1].key : items.indices.contains(index - 1) ? items[index - 1].key : nil
    }

    /// What can be done about a task without opening it, when there is anything.
    private func below(_ task: PMTask, in section: Attention.Section) -> AnyView? {
        let item = section.items.first { $0.task?.id == task.id }
        if let run = item?.overnight { return AnyView(OvernightRowExtra(task: task, run: run)) }
        let assigned = section.key == "assigned"
        let broken = task.prStatus.map { $0.checksFailing || $0.changesRequested } == true
        guard item?.question != nil || item?.result != nil || assigned || broken else { return nil }
        var result = item?.result
        if section.key == "ai_review", let text = AIReview.standing(item?.result?.text) { result?.text = text }
        return AnyView(AttentionRowExtra(task: task, question: item?.question, result: result, assigned: assigned))
    }

    /// Whether what is under a task's row (`below`) already says why it is listed, so the row does not say it twice.
    private func saysBelow(_ why: String?, danger: Bool, _ item: DecisionItem, in sections: [Attention.Section]) -> Bool {
        guard let why, case .task(let task) = item.kind, let section = sections.first(where: { $0.key == item.section }) else { return false }
        if danger, task.prStatus.map({ $0.checksFailing || $0.changesRequested }) == true { return true }
        let text = section.items.first { $0.task?.id == task.id }?.result?.text
        return why == (section.key == "ai_review" ? AIReview.standing(text) ?? text : text)
    }

    /// The filter bar (`FilterBar`, as Tasks has): Select at the left, then the filters that are set and the Filter menu with the rest
    /// (and whether email is on the list). The choices are what is on the page now, so there is never one that shows nothing.
    private func filterRow(_ attention: Attention, shown: [Attention.Section]) -> some View {
        let tasks = shown.filter { $0.key != "wrap_up" }.flatMap(\.tasks)
        let choices = AttentionFilter.choices(in: attention.sections)
        return FilterBar(isActive: filter.isActive, onClear: { filter = AttentionFilter() }) {
            if tasks.filter({ !$0.isDone }).count > 1 {
                SelectModeButton(on: session.bulk.selecting) { if session.bulk.selecting { session.bulk.stop() } else { session.bulk.begin(tasks) } }
            }
        } chips: {
            if !filter.reason.isEmpty || adding == "reason" {
                RichMenuPicker(selection: $filter.reason, label: "Why it needs you",
                               options: [.init("", "Any reason", mark: .symbol("list-filter"))] + Self.kept(choices.reasons, filter.reason, none: "") { $0 }.map { .init($0.value, $0.label, mark: .symbol(WidgetSnapshot.icon(forReason: $0.value))) })
                    .opening(adding == "reason") { adding = nil }.fixedSize()
            }
            if !filter.client.isEmpty || adding == "client" {
                RichMenuPicker(selection: $filter.client, label: "Client",
                               options: [.init("", "All clients", mark: .symbol("users"))] + Self.kept(choices.clients, filter.client, none: "") { $0 }.map { .init($0.value, $0.label, mark: .color(Color(hex: $0.color))) })
                    .opening(adding == "client") { adding = nil }.fixedSize()
            }
            if filter.project != 0 || adding == "project" {
                RichMenuPicker(selection: $filter.project, label: "Project",
                               options: [.init(0, "All projects", mark: .symbol("folder-kanban"))] + Self.kept(choices.projects, filter.project, none: 0) { "Project \($0)" }.map { .init($0.value, $0.label, mark: .color(Color(hex: $0.color))) })
                    .opening(adding == "project") { adding = nil }.fixedSize()
            }
            if !filter.source.isEmpty || adding == "source" {
                RichMenuPicker(selection: $filter.source, label: "Source",
                               options: [.init("", "All sources", mark: .symbol("layers"))] + Self.kept(choices.sources, filter.source, none: "") { TaskSource.name($0) }.map { .init($0.value, $0.label, mark: .source($0.value)) })
                    .opening(adding == "source") { adding = nil }.fixedSize()
            }
            filterMenu(choices)
        }
    }

    /// The filters not yet set, and "Include email" (SDC-246): your Gmail inbox is on the list while any Google account has it on
    /// (which accounts, one by one, is under Sources).
    private func filterMenu(_ choices: AttentionFilter.Choices) -> some View {
        let all: [(key: String, title: String, icon: String, show: Bool)] = [
            ("reason", "Why it needs you", "list-filter", filter.reason.isEmpty && !choices.reasons.isEmpty), ("client", "Client", "users", filter.client.isEmpty && !choices.clients.isEmpty),
            ("project", "Project", "folder-kanban", filter.project == 0 && !choices.projects.isEmpty), ("source", "Source", "layers", filter.source.isEmpty && !choices.sources.isEmpty)
        ]
        let email = session.includeEmail
        return SeferUI.FilterMenu(filters: all.filter(\.show).map { choice in .init(choice.title, icon: choice.icon) { adding = choice.key } },
                                  toggles: session.googleAccounts.isEmpty ? [] : [
                                      .init("Include email", icon: "mail", isOn: email) {
                                          Task { for account in session.googleAccounts where account.disabled != true && account.email == email { await session.setGoogleUse(account, email: !email) } }
                                      }
                                  ])
    }

    /// A filter's choices with the one chosen kept in the list even when nothing on the page matches it any more.
    private static func kept<V: Hashable & Sendable>(_ choices: [AttentionFilter.Choice<V>], _ chosen: V, none: V, label: (V) -> String) -> [AttentionFilter.Choice<V>] {
        guard chosen != none, !choices.contains(where: { $0.value == chosen }) else { return choices }
        return choices + [.init(value: chosen, label: label(chosen), color: nil, count: 0)]
    }

    /// Decision mode: one item at a time, offered with even a single thing waiting. In the page's title row on every device, not in the Mac's toolbar.
    @ViewBuilder private var decideButton: some View {
        if session.attention.count > 0 {
            Button { session.deciding = true } label: { Label("Decide", icon: "layers") }
                .buttonStyle(.prominent).help("Go through what needs you, one item at a time")
        }
    }
}

/// Under a task's row on Needs Me: the agent's question and its choices, or what the agent said with the next step, what is wrong with the
/// pull request with an agent to fix it, and "Got it" on an assignment.
struct AttentionRowExtra: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    var question: Attention.Question?
    var result: Attention.Result?
    var assigned = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let question {
                DecisionRequestView(taskId: task.id, thread: question.thread(taskID: task.id))
            } else if let result {
                line(result.text) {
                    if result.action == "open_pr", let url = result.url.flatMap(URL.init(string:)) {
                        Button("Open pull request", icon: "git-pull-request") { Platform.open(url) }
                    } else if result.action == "mark_done" {
                        Button("Mark done", icon: "check") { Task { await session.finish(task, as: "done") } }
                    }
                }
            }
            if let status = task.prStatus, status.checksFailing || status.changesRequested {
                line(status.checksFailing ? "Checks failing" : "Changes requested", color: Theme.danger) {
                    if task.projectRepoPath != nil {
                        Button("Fix with agent", icon: "bot") { Task { await session.launch(task: task, followup: status.checksFailing ? "fix_ci" : "address_review") } }
                    }
                }
            }
            if assigned {
                Button("Got it", icon: "check") { Task { await session.markAssignmentSeen(task) } }
            }
        }
        .buttonStyle(.quiet)
        .padding(.leading, 40).padding(.trailing, 14).padding(.bottom, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// A line of text with its button beside it, or under it where there is no room.
    @ViewBuilder private func line(_ text: String?, color: Color = Theme.secondary, @ViewBuilder button: () -> some View) -> some View {
        let words = Text(text ?? "").font(Theme.small).foregroundStyle(color)
        let button = button()
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 10) { words.lineLimit(1); button.fixedSize() }
            VStack(alignment: .leading, spacing: 6) { words.lineLimit(2); button }
        }
    }
}

/// A pull request you were asked to review: not a task of pm's, so a tap opens it at GitHub.
private struct ReviewRequestRow: View {
    var request: ReviewRequest

    var body: some View {
        Button {
            if let url = URL(string: request.url) { Platform.open(url) }
        } label: {
            HStack(alignment: .top, spacing: 10) {
                Lucide("git-pull-request", size: 14).foregroundStyle(Theme.accent).padding(.top, 2)
                VStack(alignment: .leading, spacing: 4) {
                    Text(request.title).font(Theme.body).foregroundStyle(Theme.primary).multilineTextAlignment(.leading)
                    HStack(spacing: 6) {
                        Text(request.id).font(Theme.small).foregroundStyle(Theme.secondary)
                        if let author = request.author { Text(author).font(Theme.small).foregroundStyle(Theme.secondary) }
                    }
                }
                Spacer()
                Lucide("external-link", size: 12).foregroundStyle(Theme.tertiary)
            }
            .padding(.horizontal, Theme.rowInset).padding(.vertical, 10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Review requested: \(request.title), \(request.id)")
        .accessibilityHint("Opens the pull request at GitHub")
    }
}


/// Someone @-mentioned you: not a task of pm's, so a tap opens it at its source, and "Got it" takes it off the list.
private struct MentionRow: View {
    @Environment(AppSession.self) private var session
    var mention: Mention

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Button {
                if let url = URL(string: mention.url) { Platform.open(url) }
            } label: {
                HStack(alignment: .top, spacing: 10) {
                    SourceLogo(source: mention.source, size: 14).padding(.top, 2)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(mention.title).font(Theme.body).foregroundStyle(Theme.primary).multilineTextAlignment(.leading)
                        if !mention.summary.isEmpty {
                            Text(mention.summary).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(2).multilineTextAlignment(.leading)
                        }
                        HStack(spacing: 6) {
                            if let ref = mention.ref { Text(ref).font(Theme.small).foregroundStyle(Theme.tertiary) }
                            if let when = mention.whenText { Text(when).font(Theme.small).foregroundStyle(Theme.tertiary) }
                        }
                    }
                    Spacer(minLength: 8)
                    Lucide("external-link", size: 12).foregroundStyle(Theme.tertiary)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(mention.by.map { "\($0) mentioned you" } ?? "Mentioned you"): \(mention.title)")
            .accessibilityHint("Opens it at \(mention.source.capitalized)")
            Button { Task { await session.dismissMention(mention) } } label: { Lucide("x", size: 12).padding(6) }
                .buttonStyle(.quiet).help("Got it: remove from this list").accessibilityLabel("Dismiss the mention of you in \(mention.title)")
        }
        .padding(.horizontal, Theme.rowInset).padding(.vertical, 10)
    }
}
