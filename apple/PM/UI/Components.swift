import SwiftUI
import SeferUI
import SeferBrand

/// Linear's status icons: an open circle, a half-filled one for in progress, a check for done, a cross for dropped.
struct StatusIcon: View {
    var state: String
    var size: CGFloat = 16
    @Environment(\.brandCalm) private var calm

    var body: some View {
        ZStack {
            switch state {
            case "active" where calm:
                Circle().strokeBorder(Theme.inProgress, lineWidth: 1.5)
                Circle().trim(from: 0, to: 0.5).rotation(.degrees(90)).fill(Theme.inProgress)
            case "active":
                Circle().strokeBorder(Theme.inProgress, lineWidth: 1.5)
                Circle().trim(from: 0, to: 0.5).rotation(.degrees(90)).fill(Theme.inProgress).padding(3)
            case "done":
                Circle().fill(Theme.done)
                Lucide("check", size: size * 0.5).foregroundStyle(Theme.onAccent)
            case "dropped":
                Circle().strokeBorder(Theme.tertiary, lineWidth: 1.5)
                Lucide("x", size: size * 0.45).foregroundStyle(Theme.tertiary)
            default:
                Circle().strokeBorder(calm ? Theme.tertiary : Theme.secondary, style: StrokeStyle(lineWidth: 1.5, dash: calm ? [] : [2.2, 1.8]))
            }
        }
        .frame(width: calm ? size - 1 : size, height: calm ? size - 1 : size)
        .animation(.easeOut(duration: 0.2), value: state)
        .pop(on: state)
        .accessibilityLabel(Self.name(state))
    }

    static func name(_ state: String) -> String {
        switch state {
        case "active": "In progress"
        case "done": "Done"
        case "dropped": "Not planned"
        default: "Open"
        }
    }
}

/// Priority as Linear draws it: three bars, filled up to the level; urgent is an orange square.
struct PriorityIcon: View {
    var priority: String?

    var level: Int { Self.level(of: priority) }

    /// 4 urgent, 3 high, 2 medium, 1 low, 0 none: the web app's levels too.
    static func level(of priority: String?) -> Int {
        switch priority?.lowercased() {
        case "urgent": 4
        case "high": 3
        case "medium", "normal": 2
        case "low": 1
        default: 0
        }
    }

    var body: some View {
        if level == 4 {
            Lucide("circle-alert", size: 12).foregroundStyle(Theme.danger).accessibilityLabel("Urgent")
        } else if level > 0 {
            HStack(alignment: .bottom, spacing: 1.5) {
                ForEach(1...3, id: \.self) { bar in
                    RoundedRectangle(cornerRadius: 0.5)
                        .fill(bar <= level ? Theme.secondary : Theme.tertiary.opacity(0.5))
                        .frame(width: 2.5, height: 3 + CGFloat(bar) * 2.5)
                }
            }
            .frame(width: 12, height: 12)
            .accessibilityLabel("\(priority ?? "") priority")
        }
    }
}

/// A small label with a dot or icon, like Linear's property chips.
/// A client as a chip: one icon everywhere, tinted with the client's colour.
struct ClientChip: View {
    var name: String
    /// Shown in the name's place in a list row (the name is in its tooltip and VoiceOver label).
    var short: String? = nil
    var color: Color?
    var body: some View { Chip(short ?? name, icon: "users", iconTint: color).help(name).accessibilityLabel(name) }
}

/// A project as a chip: one icon everywhere. In a list row it also stands for the client, whose color tints the icon (the name is in its
/// tooltip and VoiceOver label, so it does not rest on color).
struct ProjectChip: View {
    var name: String
    var client: String? = nil
    var color: Color? = nil
    private var full: String { client.map { "\($0), \(name)" } ?? name }
    var body: some View { Chip(name, icon: "folder-kanban", iconTint: color).help(full).accessibilityLabel(full) }
}

/// A task's source in a list row: its own logo, or a plain icon when the person turned source logos off.
struct SourceMark: View {
    var task: PMTask
    var plain: Bool
    var size: CGFloat

    var body: some View {
        if plain {
            Lucide(task.sourceIcon, size: size - 1).foregroundStyle(Theme.tertiary).accessibilityLabel(task.sourceName)
        } else {
            SourceLogo(source: task.source, size: size)
        }
    }
}

extension PMTask {
    var clientColorValue: Color { Color(hex: clientColor) ?? Theme.tertiary }

    var sourceIcon: String {
        switch source {
        case "github": "git-branch"
        case "clickup": "circle-check"
        case "linear": "layers"
        case "jira": "square-kanban"
        case "bitbucket": "git-branch"
        case "pm": "list-todo"
        default: "file-text"
        }
    }

    var sourceName: String {
        switch source {
        case "github": "GitHub"
        case "clickup": "ClickUp"
        case "linear": "Linear"
        case "jira": "Jira"
        case "bitbucket": "Bitbucket"
        case "pm": "pm"
        default: source.capitalized
        }
    }

    /// "No activity for 90 days", on the tasks the Stale filter lists.
    var idleText: String? { idleDays.map { "No activity for \($0) \($0 == 1 ? "day" : "days")" } }

    /// The due date as a chip says it ("Today", "Dec 12"); its icon and color say that it is due, and late.
    var dueText: String? {
        guard let dueDate, !isDone else { return nil }
        return dueDate < Day.lateBefore() ? Day.short(dueDate) : Day.relative(dueDate)
    }
    var isOverdue: Bool { !isDone && !isWaiting && (dueDate ?? "9999") < Day.lateBefore() }
}

/// "Waiting on Dana" (the hourglass) or "In review" (an eye) on a task that is one; nothing otherwise. `full` adds how long and the follow-up day.
struct HoldChip: View {
    var task: PMTask
    var full = false

    var body: some View {
        if task.isSnoozed {
            // Its own mark (a moon) and words, and no one to wait on.
            Chip(task.waitingText(), icon: "moon", tint: Theme.accent)
                .help("Set aside in pm until its day. Nothing changed in \(task.sourceName).").accessibilityLabel(task.waitingText())
        } else if task.isWaiting {
            let due = task.followUpDue()
            Chip(full ? task.waitingText() : (task.holdNote.map { "Waiting on \($0)" } ?? "Waiting"), icon: "hourglass", tint: due ? Theme.danger : Theme.secondary)
                .help(task.waitingText()).accessibilityLabel(task.waitingText() + (due ? ", time to follow up" : ""))
        } else if task.isInReview {
            Chip("In review", icon: "eye", tint: Theme.accent)
        }
    }
}

/// The newer facts of a task row: how long it is expected to take, who has it (where that is not just you) and its comment activity
/// (tinted, and worded "Reply from Dana", when a waiting task has been answered). Each says it in words too, not by color.
struct RowFacts: View {
    var task: PMTask

    var body: some View {
        if let minutes = task.shownEstimate, !task.isDone { Chip(Clock.duration(minutes), icon: "clock").help("Expected to take \(Clock.duration(minutes))") }
        if task.showsAssigneesInRow, let names = task.assigneeText { Chip(names, icon: "users").help("Assigned to \((task.assignees ?? []).joined(separator: ", "))") }
        if let progress = task.progress {
            Chip(progress.text, icon: "list-checks", tint: progress.complete ? Theme.success : Theme.secondary).help(progress.title).accessibilityLabel(progress.title)
        }
        if let text = task.commentChipText {
            Chip(text, icon: "message-square", tint: task.newReply == true ? Theme.accent : Theme.secondary)
                .help(task.lastCommentText ?? "").accessibilityLabel(task.lastCommentText ?? text)
        }
    }
}

/// One task as a line: status, title, then where it is from and when it is due. Used in every list.
struct TaskRow: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    var showClient = true
    var showProject = true
    /// Whether a subtask says what it is part of (left out under its parent's own page, which already says so).
    var showParent = true
    /// Whether the row says who put the task on your list (Needs Me does).
    var showAssigned = false
    var isSelected = false
    /// On Today: a task planned for a day that has passed shows that day in red, and no plan chip is shown.
    var highlight = false
    /// The day the row is listed under ("Today", "Tomorrow"): a date equal to it is left out.
    var groupDay: String?
    /// Why the task is listed (End of Day's "Planned today"), as a chip after the others; red when `noteTint` says so.
    var note: String?
    var noteTint: Color = Theme.secondary
    /// Calm: the note is all the row says beside its title (the client page's "Your move").
    var noteOnly = false
    /// The width below which the row is laid out as two lines (a half-width column holding fewer chips can ask for less).
    var narrowBelow = TaskRow.narrow
    /// Calm: the project and the day are columns at the end of the row, when it is wide enough.
    var columns = false
    @Environment(\.brandCalm) private var calm
    @State private var hovering = false
    /// How wide the row is, which (not the device) decides its layout: a regular-width iPad or a Mac window can still give a list a
    /// narrow column (beside the sidebar and an open task, or Split View), where one line would squeeze the title away.
    @State private var width: CGFloat?
    #if !os(macOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    #endif

    /// Below this the chips no longer fit beside the title on one line.
    static let narrow: CGFloat = 560
    /// What a wide row spends before its status circle, apart from the gap after it: the source's column when the row shows it (Settings → Appearance → Preview), and nothing otherwise.
    /// An event's row leaves it empty so the two line up. It follows the setting, or the icons would part when the source is turned off.
    static func leadingColumns(source: Bool) -> CGFloat { source ? 12 : 0 }
    /// The width a wide row spends before its status circle, the gap included: what the rows under it (reply outcomes) are indented by.
    static func leadingInset(source: Bool) -> CGFloat { source ? leadingColumns(source: true) + 10 : 0 }

    private var isNarrow: Bool {
        // A calm row's facts sit beside the title, and touch text is larger: they need more room there.
        if let width { return width < (calm && Theme.scale > 1 ? max(narrowBelow, 640) : narrowBelow) }
        #if !os(macOS)
        return sizeClass == .compact
        #else
        return false
        #endif
    }

    private var preview: TaskPreview { session.taskPreview }
    private var saysSnoozeEnded: Bool { showAssigned && task.isSnoozed && !task.isAsleep }
    private var urgency: TaskUrgency? { highlight ? task.urgency() : nil }
    /// The day it is planned for, as a chip. On Today the list is already by day, so none is shown (nor the time of day: where a task sits says it).
    private var shownPlan: String? {
        guard let plan = task.plannedFor, !task.isDone, !task.isWaiting else { return nil }
        return highlight || plan == groupDay ? nil : plan
    }

    /// Why the task is listed, and the day it was planned for when that has passed (red, like a late due date).
    @ViewBuilder private var markers: some View {
        if let note { Chip(note, tint: noteTint) }
        if urgency == .overdue, !(task.isOverdue && preview.shows(.dates)), let day = task.plannedFor ?? task.dueDate {
            Chip(Day.short(day), icon: "calendar-x", tint: Theme.danger).accessibilityLabel("Overdue \(Day.short(day))")
        }
    }

    /// An urgent or high priority task says so with its priority icon.
    @ViewBuilder private var priorityMark: some View {
        if !task.isDone, PriorityIcon.level(of: task.priority) >= 3 {
            PriorityIcon(priority: task.priority).help("\(task.priority?.capitalized ?? "") priority")
        }
    }

    @ViewBuilder private var focusMark: some View {
        if task.focus { Lucide("target", size: 12).foregroundStyle(Theme.inProgress).help("Focus").accessibilityLabel("Focus") }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Group { if calm { boxed { calmBody } } else if isNarrow { boxed { phoneBody } } else { boxed { wideBody } } }
                // A snoozed task stays in the list, dimmed, until its day.
                .opacity(task.isAsleep ? 0.55 : 1)
            // A reply to what a task was waiting on: its outcomes under the row (outside the row's combined VoiceOver element, so each is its own button).
            if ReplyOutcomes.applies(to: task) {
                boxed {
                    ReplyOutcomes(task: task)
                        .padding(.leading, Theme.rowInset + (isNarrow ? 22 : TaskRow.leadingInset(source: preview.shows(.source)))).padding(.trailing, Theme.rowInset).padding(.bottom, 8)
                }
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }

    /// The calm row: status, title, and at the end only what tells rows apart, as plain text (red for what is late).
    private var calmBody: some View {
        HStack(spacing: 12) {
            if preview.shows(.source) { SourceMark(task: task, plain: !preview.shows(.sourceLogo), size: 12).frame(width: 12).help(task.sourceName) }
            boxed { StatusMenu(task: task) }
            // In a narrow column the title wraps and only when it is stays at the end; the rest is a line under the title.
            VStack(alignment: .leading, spacing: 2) {
                title.fixedSize(horizontal: false, vertical: true)
                if isNarrow { boxed { FlowLayout(spacing: 10) { calmContext } } }
            }
            Spacer(minLength: 8)
            if isNarrow {
                boxed { HStack(spacing: 10) { calmWhen }.lineLimit(1).fixedSize() }
            } else {
                boxed { HStack(spacing: 10) { calmContext; calmWhen }.lineLimit(1) }.layoutPriority(-1)
            }
            if inColumns {
                if showProject, preview.shows(.project) {
                    MetaText(task.projectName ?? "").lineLimit(1).frame(width: 170, alignment: .leading).padding(.leading, task.projectName == nil ? 0 : 2)
                }
                if preview.shows(.dates) { dayColumn.lineLimit(1).frame(width: 56, alignment: .trailing) }
            }
        }
        .lineRow(isSelected: isSelected, inset: 10, margin: 0)
        .accessibilityElement(children: .combine)
    }

    private var inColumns: Bool { columns && !isNarrow && (width ?? 0) >= narrowBelow }

    /// The day the task is for, in its column: nothing for today, the weekday within the week, red when late.
    @ViewBuilder private var dayColumn: some View {
        let today = Day.today()
        if let day = task.scheduledDay, day != today, !task.isDone {
            let soon = day > today && day <= Day.adding(6, to: today)
            let late = day < Day.lateBefore()
            MetaText(soon ? String(Day.weekday(day).prefix(3)) : Day.short(day), isDanger: late)
                .accessibilityLabel(late ? "Overdue \(Day.short(day))" : Day.short(day))
        }
    }

    /// What the task is part of and where it stands.
    @ViewBuilder private var calmContext: some View {
        if let note {
            Text(note).font(BrandFont.sized(12)).foregroundStyle(noteTint)
        }
        if noteOnly {} else { calmMarks }
    }

    @ViewBuilder private var calmMarks: some View {
        if !saysSnoozeEnded && (task.isSnoozed || task.isWaiting) { MetaText(task.waitingText(), isDanger: task.isWaiting && task.followUpDue()) }
        if !saysSnoozeEnded && !task.isSnoozed && !task.isWaiting && task.isInReview { MetaText("In review") }
        if showParent, let parent = task.parentTitle { MetaText(parent.count > 30 ? "\(parent.prefix(29))…" : parent, icon: "corner-down-right").help("Part of \(parent)") }
        if let progress = task.progress { MetaText(progress.text, icon: "list-checks").help(progress.title) }
        if let text = task.commentChipText { MetaText(text, icon: "message-square").help(task.lastCommentText ?? "") }
        TaskMarks(task: task, preview: preview)
        if showAssigned, preview.shows(.assigned), task.assignedLabel != nil, let who = task.assignedBy { MetaText(who).help(task.assignedText) }
        // A phone's width has no room for what it belongs to.
        let room = !isNarrow || (width ?? 0) >= 520
        if room, showClient, preview.shows(.client), let client = task.clientName { MetaText(task.clientShort ?? client).help(client).accessibilityLabel(client) }
        if room, !inColumns, showProject, preview.shows(.project), let project = task.projectName { MetaText(project) }
    }

    /// When it is for, and what marks it out.
    @ViewBuilder private var calmWhen: some View {
        if !noteOnly { calmDays }
    }

    @ViewBuilder private var calmDays: some View {
        if urgency == .overdue, !(task.isOverdue && preview.shows(.dates)), let day = task.plannedFor ?? task.dueDate {
            MetaText(Day.short(day), isDanger: true).accessibilityLabel("Overdue \(Day.short(day))")
        }
        if !inColumns, preview.shows(.dates) {
            // One day, not two, where it is planned for the day it is due.
            if let plan = shownPlan, plan != task.dueDate { MetaText(Day.relative(plan)) }
            if let due = task.dueText, task.dueDate != groupDay {
                MetaText(due, isDanger: task.isOverdue).accessibilityLabel("\(task.isOverdue ? "Overdue" : "Due") \(due)")
            }
            if let idle = task.idleText { MetaText(idle) }
        }
        focusMark
        priorityMark
    }

    /// In a narrow column (the iPhone, a narrow iPad pane) a task is two lines: its title (which may wrap), then what it belongs to and when.
    private var phoneBody: some View {
        HStack(alignment: .top, spacing: 10) {
            StatusMenu(task: task).padding(.top, 2)
            VStack(alignment: .leading, spacing: 5) {
                title.fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
                FlowLayout(spacing: 6) {
                    markers
                    belonging
                    assignedChip
                    if !saysSnoozeEnded { HoldChip(task: task) }
                    parentChip
                    dateChips
                    RowFacts(task: task)
                    TaskMarks(task: task, preview: preview)
                    if preview.shows(.source) { SourceMark(task: task, plain: !preview.shows(.sourceLogo), size: 12) }
                }
            }
            focusMark.padding(.top, 2)
            priorityMark.padding(.top, 3)
        }
        // The same side margin as the wide row, the group headers and the page title.
        .padding(.horizontal, Theme.rowInset).padding(.vertical, 10)
        .frame(minHeight: Theme.rowHeight)
        .background(isSelected ? Theme.selected : .clear)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var title: some View {
        Text(task.title).font(calm ? BrandFont.sized(14) : Theme.rowTitle).foregroundStyle(task.isDone ? Theme.tertiary : Theme.primary).strikethrough(task.isDone)
    }

    /// The source and the status circle that open a wide row.
    private var leading: some View {
        HStack(spacing: 10) {
            if preview.shows(.source) { SourceMark(task: task, plain: !preview.shows(.sourceLogo), size: 12).frame(width: 12).help(task.sourceName) }
            StatusMenu(task: task)
        }
    }

    @ViewBuilder private var dateChips: some View {
        if preview.shows(.dates) {
            if let plan = shownPlan { Chip(Day.relative(plan), icon: "calendar") }
            if let due = task.dueText, task.dueDate != groupDay {
                Chip(due, icon: task.isOverdue ? "calendar-x" : "flag", tint: task.isOverdue ? Theme.danger : Theme.secondary)
                    .accessibilityLabel("\(task.isOverdue ? "Overdue" : "Due") \(due)")
            }
            if let idle = task.idleText { Chip(idle, icon: "hourglass") }
        }
    }

    @ViewBuilder private var assignedChip: some View {
        if showAssigned, preview.shows(.assigned), task.assignedLabel != nil, let who = task.assignedBy { Chip(who, icon: "user-round").help(task.assignedText) }
    }

    /// Where it belongs, in one chip: the project, its icon in the client's color. The client has a chip of its own when there is no project to
    /// show, or it has no color to stand for it.
    @ViewBuilder private var belonging: some View {
        let client = showClient && preview.shows(.client) ? task.clientName : nil
        let color = Color(hex: task.clientColor)
        let project = showProject && preview.shows(.project) ? task.projectName : nil
        if let client, project == nil || color == nil { ClientChip(name: client, short: task.clientAbbreviation, color: task.clientColorValue) }
        if let project { ProjectChip(name: project, client: color == nil ? nil : client, color: client == nil ? nil : color) }
    }

    /// A subtask names its parent.
    @ViewBuilder private var parentChip: some View {
        if showParent, let parent = task.parentTitle { Chip("Part of \(parent.count > 40 ? parent.prefix(39) + "…" : parent)", icon: "corner-down-right").help(parent) }
    }

    /// One line: the whole title, then the chips.
    private var oneLine: some View {
        HStack(spacing: 10) {
            leading
            priorityMark
            title.lineLimit(1).fixedSize()
            Spacer(minLength: 8)
            focusMark
            markers
            if !saysSnoozeEnded { HoldChip(task: task) }
            parentChip
            dateChips
            RowFacts(task: task)
            TaskMarks(task: task, preview: preview)
            assignedChip
            belonging
        }
        .padding(.horizontal, Theme.rowInset)
        .frame(minHeight: Theme.rowHeight)
    }

    /// When the title and the chips do not fit on one line, the title has the width (and wraps) and the chips go under it.
    private var twoLines: some View {
        HStack(alignment: .top, spacing: 10) {
            leading.frame(height: 24)
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    priorityMark
                    title.fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
                    focusMark
                }
                .frame(minHeight: 24)
                FlowLayout(spacing: 6) {
                    markers
                    if !saysSnoozeEnded { HoldChip(task: task) }
                    parentChip
                    dateChips
                    RowFacts(task: task)
                    TaskMarks(task: task, preview: preview)
                    assignedChip
                    belonging
                }
            }
        }
        // The same side margin and first line as `oneLine`, so a two-line row stays in step with the rows around it.
        .padding(.horizontal, Theme.rowInset).padding(.vertical, 8)
    }

    private var wideBody: some View {
        ViewThatFits(in: .horizontal) { oneLine; twoLines }
            .background(isSelected ? Theme.selected : hovering ? Theme.hover : .clear)
            .contentShape(Rectangle())
            .onHover { hovering = $0 }
            .accessibilityElement(children: .combine)
    }
}

/// A part of a large view, held on the heap. A real iPhone's main thread has 1 MB of stack and `make install-iphone` builds Debug,
/// which keeps several copies of every view value on it, each as large as all it holds (a task is over 1 KB): with every part in one
/// type, opening a task overflowed it and the app closed (SDC-362, `StackDepthTests`). Box a new part of a task's page or row too.
func boxed(@ViewBuilder _ part: () -> some View) -> AnyView { AnyView(part()) }

/// A group header in a list, with a hairline under it.
struct GroupHeader<Accessory: View>: View {
    var title: String
    var icon: String?
    /// When given, the header is a button that folds its group away (and back), with a chevron to say so.
    var collapsed: Binding<Bool>?
    /// The accessory shows only under the pointer (always on a touch screen).
    var onHover: Bool
    var accessory: Accessory
    @Environment(\.brandCalm) private var calm
    @State private var hovering = false

    init(title: String, icon: String? = nil, collapsed: Binding<Bool>? = nil, onHover: Bool = false, @ViewBuilder accessory: () -> Accessory) {
        self.title = title
        self.icon = icon
        self.collapsed = collapsed
        self.onHover = onHover
        self.accessory = accessory()
    }

    private var shows: Bool {
        #if os(macOS)
        !onHover || hovering
        #else
        true
        #endif
    }

    var body: some View {
        HStack(spacing: 8) {
            if let collapsed {
                Button { withAnimation(BrandMotion.fold) { collapsed.wrappedValue.toggle() } } label: { row(folded: collapsed.wrappedValue) }
                    .buttonStyle(.plain)
                    .accessibilityLabel(title)
                    .accessibilityValue(collapsed.wrappedValue ? "Collapsed" : "Expanded")
                    .accessibilityHint("Shows or hides the list")
            } else {
                row(folded: nil)
            }
            accessory.opacity(shows ? 1 : 0)
        }
        .padding(.horizontal, calm ? 10 : Theme.rowInset)
        .frame(minHeight: calm ? 28 : Theme.headerHeight)
        .background(calm ? .clear : Theme.raised)
        .onHover { hovering = $0 }
    }

    private func row(folded: Bool?) -> some View {
        HStack(spacing: 8) {
            if let folded, !calm || folded || hovering { Lucide("chevron-down", size: 12).foregroundStyle(Theme.tertiary).rotationEffect(.degrees(folded ? -90 : 0)) }
            if let icon { Lucide(icon, size: 14).foregroundStyle(Theme.secondary) }
            Text(title).font(calm ? BrandFont.sized(12, weight: .semibold) : Theme.heading).foregroundStyle(calm ? Theme.secondary : Theme.primary)
            Spacer()
        }
        .frame(minHeight: calm ? 28 : Theme.headerHeight)
        .contentShape(Rectangle())
    }
}

extension GroupHeader where Accessory == EmptyView {
    init(title: String, icon: String? = nil, collapsed: Binding<Bool>? = nil) {
        self.init(title: title, icon: icon, collapsed: collapsed) { EmptyView() }
    }
}

extension EnvironmentValues {
    /// A list card's side margin, where a page's columns ask for another.
    @Entry var listCardInset: CGFloat?
}

private struct ListCard: ViewModifier {
    @Environment(\.listCardInset) private var inset

    func body(content: Content) -> some View {
        content.groupCard().padding(.horizontal, inset ?? Theme.listInset).padding(.vertical, Theme.listGap / 2)
    }
}

extension View {
    /// A group built by hand (its heading and rows in one stack) as a card, spaced as the cards of `TaskSections` are.
    func listCard() -> some View {
        modifier(ListCard())
    }

    /// A form that is a whole page sits on the page's own background: on the Mac a grouped form paints a different colour of its own.
    func pageForm() -> some View {
        #if os(macOS)
        formStyle(.grouped).scrollContentBackground(.hidden)
        #else
        formStyle(.grouped)
        #endif
    }
}

/// The page title row.
struct PageTitle<Actions: View>: View {
    var title: String
    var subtitle: String?
    /// Beside the title, on its line, smaller and quieter (Today's date, under "Tomorrow").
    var detail: String?
    /// The Mac's toolbar ends in New task, unless the page's design leaves it out (⌘N still makes one).
    var newTask = true
    /// On the Mac, a chevron before the title that goes back to the page this one was reached from (a pushed page has one already).
    var back: (() -> Void)?
    /// On the Mac, a control in the middle of the header (Upcoming's view switch).
    var centre: AnyView?
    @ViewBuilder var actions: Actions

    #if os(macOS)
    @Environment(AppRouter.self) private var router

    @Environment(\.pagePushed) private var pushed

    /// On the Mac the title and the page's actions are the header at the top of the page's sheet, with a subtitle under it.
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            MacHeader {
                if let back {
                    HeaderBackButton(action: back)
                } else if pushed {
                    HeaderBackButton { if !router.path.isEmpty { router.path.removeLast() } }
                }
                let name = Text(title).font(BrandFont.sized(17, weight: .semibold)).foregroundStyle(Theme.primary).lineLimit(1).accessibilityAddTraits(.isHeader)
                if let detail {
                    // With no room for both, the title alone rather than a date cut off.
                    ViewThatFits(in: .horizontal) {
                        HStack(alignment: .firstTextBaseline, spacing: 18) {
                            name
                            Text(detail).font(BrandFont.sized(14)).foregroundStyle(Theme.secondary).lineLimit(1)
                        }
                        name
                    }
                } else {
                    name
                }
            } centre: {
                if let centre { centre }
            } trailing: {
                actions
                if newTask { MacNewTaskButton() }
            }
            if let subtitle, !subtitle.trimmingCharacters(in: .whitespaces).isEmpty {
                Text(subtitle).font(Theme.body).foregroundStyle(Theme.secondary).padding(.horizontal, 24).padding(.bottom, 8)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // Still the window's name (the Window menu, VoiceOver).
        .navigationTitle(title)
    }
    #else
    private var heading: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(title).font(Theme.title).tracking(-0.5).foregroundStyle(Theme.primary)
                if let detail { Text(detail).font(BrandFont.sized(15, .subheadline)).foregroundStyle(Theme.tertiary) }
            }
            if let subtitle { Text(subtitle).font(Theme.body).foregroundStyle(Theme.secondary) }
        }
    }

    var body: some View {
        // Side by side when they fit; on a narrow screen the actions move under the title and scroll sideways if they still do not.
        Group {
            if Actions.self == EmptyView.self {
                // No actions (the iPhone and iPad put them in the toolbar): nothing to lay out beside or under the title.
                HStack { heading; Spacer() }
            } else {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        heading
                        Spacer()
                        actions
                    }
                    VStack(alignment: .leading, spacing: 10) {
                        heading
                        ScrollView(.horizontal, showsIndicators: false) { actions }
                    }
                }
            }
        }
        .padding(.horizontal, Theme.listInset)
        .padding(.top, 22)
        .padding(.bottom, 16)
    }
    #endif
}

extension PageTitle where Actions == EmptyView {
    init(_ title: String, subtitle: String? = nil) {
        self.init(title: title, subtitle: subtitle) { EmptyView() }
    }
}

struct EmptyNote: View {
    var text: String
    var body: some View {
        Text(text).font(Theme.body).foregroundStyle(Theme.secondary).padding(20).frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A screen's loading, error and loaded states. Whatever scrolls inside the loaded content can be pulled down to read it again
/// (SwiftUI's own pull to refresh on iPhone and iPad, which the Mac does not draw); a screen with a better refresh of its own puts
/// its own `.refreshable` closer to the scroll view. A page about one project or client gives `syncScope` (`["project": …]` or
/// `["client": …]`), and a pull then also reads that project's or client's tasks from their sources before loading, so the page
/// is as fresh as the source, not just as fresh as the last sync.
struct Loaded<Value: Sendable, Content: View>: View {
    @Environment(AppSession.self) private var session
    var load: @Sendable (AppSession) async throws -> Value
    var syncScope: ((Value) -> [String: String]?)?
    @ViewBuilder var content: (Value, @escaping () async -> Void) -> Content
    @State private var value: Value?
    @State private var failure: String?

    var body: some View {
        Group {
            if let value {
                content(value, reload).refreshable { await pull() }
            } else if let failure {
                VStack(alignment: .leading, spacing: 8) {
                    Label("Could not load this page", icon: "triangle-alert").font(Theme.heading).foregroundStyle(Theme.danger)
                    Text(failure).font(Theme.body).foregroundStyle(Theme.secondary)
                    Button("Try again") { Task { await reload() } }.buttonStyle(.quiet)
                }
                .padding(20)
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                ProgressView().controlSize(.small).frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task(id: session.revision) { await reload() }
    }

    private func reload() async {
        await reload(announce: false)
    }

    /// Reads the screen again, and the counts and agent status the sidebar and More show. A failure while something is already on
    /// screen leaves it there, but a pull says so: it was asked for.
    private func pull() async {
        async let overview: Void = session.loadOverview()
        if let scope = value.flatMap({ syncScope?($0) }), let problem = await session.syncScope(scope) {
            session.show(.failure, "Could not sync: \(problem)")
        }
        await reload(announce: true)
        await overview
    }

    private func reload(announce: Bool) async {
        do {
            value = try await load(session)
            failure = nil
        } catch is CancellationError {
        } catch {
            if value == nil { failure = error.localizedDescription } else if announce { session.show(.failure, "Could not refresh: \(error.localizedDescription)") }
        }
    }
}

/// Days and weeks that hold more planned work than the working day does ("Thursday has 9h planned in a 6h day, and 3 tasks are due that
/// week."), each with one button that pushes the lowest-ranked work to the next day with room.
struct CapacityBanner: View {
    var warnings: [CapacityWarning]
    @Environment(AppSession.self) private var session
    @State private var busy = false

    var body: some View {
        if !warnings.isEmpty {
            VStack(spacing: 0) {
                ForEach(warnings) { warning in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Lucide("triangle-alert", size: 14).foregroundStyle(Theme.inProgress)
                            Text(warning.message).font(Theme.body).foregroundStyle(Theme.primary).fixedSize(horizontal: false, vertical: true)
                        }
                        .help(warning.canMove ? "" : warning.suggestion)
                        if warning.canMove {
                            Button(warning.action, icon: "calendar-arrow-down") {
                                busy = true
                                Task { await session.relieve(warning); busy = false }
                            }
                            .buttonStyle(.quiet).disabled(busy)
                        }
                    }
                    .padding(.horizontal, Theme.listInset).padding(.vertical, 10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.inProgress.opacity(0.10))
                    .accessibilityElement(children: .contain)
                    Hairline()
                }
            }
        }
    }
}

/// The overbooked days and weeks between two days, read when the screen appears and whenever anything changes, shown as the banner. `keep`
/// narrows them to what the screen is about (one day of the planner).
struct CapacityBannerLoader: View {
    var from: String
    var to: String
    var keep: (@Sendable (CapacityWarning) -> Bool)?
    @Environment(AppSession.self) private var session
    @State private var warnings: [CapacityWarning] = []

    var body: some View {
        CapacityBanner(warnings: warnings.filter { keep?($0) ?? true })
            .task(id: "\(session.revision)-\(from)-\(to)") { warnings = await session.capacityWarnings(from: from, to: to) }
    }
}

/// An icon and a word in one color: a state (Allowed, Not allowed) never carried by the color alone.
struct StatusText: View {
    var text: String
    var icon: String
    var color: Color

    init(_ text: String, icon: String, color: Color) {
        self.text = text
        self.icon = icon
        self.color = color
    }

    var body: some View {
        HStack(spacing: 4) {
            Lucide(icon, size: 13)
            Text(text)
        }
        .font(Theme.small).foregroundStyle(color)
    }
}

#if os(macOS)
/// The window toolbar's `‹ Today ›`: one native group (a single capsule with hairlines between the three), as Calendar's, not three
/// buttons each wrapped on its own. Today is dimmed when the page already shows today.
struct StepControl: View {
    var previousHelp: String
    var nextHelp: String
    var atToday: Bool
    var previous: () -> Void
    var today: () -> Void
    var next: () -> Void

    var body: some View {
        ControlGroup {
            Button(action: previous) { Lucide("chevron-left", size: 16) }.help(previousHelp).accessibilityLabel(previousHelp)
            Button(action: today) { Lucide("calendar-check", size: 16) }.disabled(atToday).help("Back to today").accessibilityLabel("Back to today")
            Button(action: next) { Lucide("chevron-right", size: 16) }.help(nextHelp).accessibilityLabel(nextHelp)
        }
    }
}
#endif
