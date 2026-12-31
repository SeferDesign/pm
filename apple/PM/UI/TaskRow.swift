import SwiftUI
import SeferUI
import SeferBrand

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
    /// From this width a calm row keeps what it says in lanes: state words, comments, priority, project, date.
    static let lanes: CGFloat = 640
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

    /// The calm row: status, title, then what tells rows apart as plain text (red for what is late). Given room, those keep the same
    /// lanes on every list: state words, comments, priority, project, date.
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
            if inLanes {
                boxed { HStack(spacing: 10) { calmState }.lineLimit(1) }.layoutPriority(-1)
                boxed { lanes }
            } else if isNarrow {
                boxed { HStack(spacing: 10) { calmDays }.lineLimit(1).fixedSize() }
            } else {
                boxed { HStack(spacing: 10) { calmContext; calmDays }.lineLimit(1) }.layoutPriority(-1)
            }
        }
        .lineRow(isSelected: isSelected, inset: 10, margin: 0)
        .accessibilityElement(children: .combine)
    }

    private var inLanes: Bool { !isNarrow && (width ?? 0) >= TaskRow.lanes }

    /// Comments, priority, project and date, each in its own place whether or not the task has one.
    private var lanes: some View {
        HStack(spacing: 12) {
            Group {
                if task.commentChipText != nil {
                    MetaText(task.commentCount.map(String.init) ?? "1", icon: "message-square").help(task.lastCommentText ?? "")
                } else {
                    Color.clear.frame(height: 1)
                }
            }
            .frame(width: 34, alignment: .leading)
            Group { if PriorityIcon.level(of: task.priority) >= 3, !task.isDone { priorityMark } else { Color.clear.frame(height: 1) } }
                .frame(width: 14)
            if preview.shows(.project) || preview.shows(.client) {
                HStack(spacing: 6) {
                    if showClient, preview.shows(.client), let client = task.clientName {
                        Text(task.clientShort ?? client).font(BrandFont.detail).foregroundStyle(Theme.tertiary).help(client).accessibilityLabel(client)
                    }
                    if showProject, preview.shows(.project), let project = task.projectName { MetaText(project) }
                }
                .lineLimit(1)
                .frame(width: 150, alignment: .leading)
            }
            // Wide enough for a timed agent's "9:30 AM on Dec 20".
            if preview.shows(.dates) || task.dueAgentText != nil { dayLane.lineLimit(1).frame(width: 118, alignment: .trailing) }
        }
    }

    /// The one day a row says: late in red, the weekday within the week. Nothing where the list already says it.
    private var shownDay: (text: String, day: String, late: Bool)? {
        guard !task.isDone else { return nil }
        let planLate = urgency == .overdue && !task.isOverdue
        guard let day = planLate ? (task.plannedFor ?? task.dueDate) : (task.dueDate ?? shownPlan) else { return nil }
        let today = Day.today()
        let late = planLate || task.isOverdue
        if !late && (day == groupDay || (highlight && day == today)) { return nil }
        let soon = day > today && day <= Day.adding(6, to: today)
        return (day == today ? "Today" : soon ? String(Day.weekday(day).prefix(3)) : Day.short(day), day, late)
    }

    @ViewBuilder private var dayLane: some View {
        if preview.shows(.dates), let shown = shownDay {
            MetaText(task.agentDateText(shown.text) ?? shown.text, isDanger: shown.late).accessibilityLabel("\(shown.late ? "Overdue" : "Due") \(Day.short(shown.day))")
        } else if let time = task.agentDateText(nil) {
            MetaText(time)
        } else {
            Color.clear.frame(height: 1)
        }
    }

    /// Where the task stands, in words.
    @ViewBuilder private var calmState: some View {
        if let note {
            Text(note).font(BrandFont.detail).foregroundStyle(noteTint)
        }
        if !noteOnly {
            if task.newReply == true, task.commentChipText != nil { said("Reply from \(task.lastCommentBy ?? "someone")", asks: true) }
            if task.isSnoozed && !task.isAsleep {
                said("Snooze ended", asks: true)
            } else if task.isSnoozed || task.isWaiting {
                MetaText(task.waitingText(), isDanger: task.isWaiting && task.followUpDue())
            } else if task.isInReview {
                MetaText("In review")
            }
            if showParent, let parent = task.parentTitle { MetaText("Subtask").help("Part of \(parent)").accessibilityLabel("Part of \(parent)") }
            if let progress = task.progress { MetaText(progress.text, icon: "list-checks").help(progress.title) }
            TaskMarks(task: task, preview: preview)
            if showAssigned, preview.shows(.assigned), task.assignedLabel != nil, let who = task.assignedBy { MetaText(who).help(task.assignedText) }
            if preview.shows(.dates), let idle = task.idleText { MetaText(idle) }
            focusMark
        }
    }

    private func said(_ text: String, asks: Bool) -> some View {
        Text(text).font(BrandFont.detail).foregroundStyle(asks ? Theme.accent : Theme.secondary)
    }

    /// In a column too narrow for lanes: the state words, then what it belongs to.
    @ViewBuilder private var calmContext: some View {
        calmState
        if !noteOnly {
            if task.newReply != true, let text = task.commentChipText { MetaText(text, icon: "message-square").help(task.lastCommentText ?? "") }
            // A phone's width has no room for what it belongs to.
            if !isNarrow || (width ?? 0) >= 520 {
                if showClient, preview.shows(.client), let client = task.clientName { MetaText(task.clientShort ?? client).help(client).accessibilityLabel(client) }
                if showProject, preview.shows(.project), let project = task.projectName { MetaText(project) }
            }
        }
    }

    /// When it is for, and what marks it out, where there are no lanes.
    @ViewBuilder private var calmDays: some View {
        if preview.shows(.dates), let shown = shownDay {
            MetaText(task.agentDateText(shown.text) ?? shown.text, isDanger: shown.late).accessibilityLabel("\(shown.late ? "Overdue" : "Due") \(Day.short(shown.day))")
        } else if let time = task.agentDateText(nil) {
            MetaText(time)
        }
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
                Chip(task.agentDateText(due) ?? due, icon: task.isOverdue ? "calendar-x" : "flag", tint: task.isOverdue ? Theme.danger : Theme.secondary)
                    .accessibilityLabel("\(task.isOverdue ? "Overdue" : "Due") \(due)")
            } else if let time = task.agentDateText(nil) { Chip(time, icon: "clock") }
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
