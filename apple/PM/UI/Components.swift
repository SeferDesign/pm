import SwiftUI

/// Linear's status icons: an open circle, a half-filled one for in progress, a check for done, a cross for dropped.
struct StatusIcon: View {
    var state: String
    var size: CGFloat = 14

    var body: some View {
        ZStack {
            switch state {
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
                Circle().strokeBorder(Theme.secondary, style: StrokeStyle(lineWidth: 1.5, dash: [2.2, 1.8]))
            }
        }
        .frame(width: size, height: size)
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

    var level: Int {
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
    var color: Color?
    var body: some View { Chip(name, icon: "users", iconTint: color) }
}

/// A project as a chip: one icon everywhere.
struct ProjectChip: View {
    var name: String
    var body: some View { Chip(name, icon: "folder-kanban") }
}

struct Chip: View {
    var text: String
    var icon: String?
    var color: Color?
    var tint: Color = Theme.secondary
    var iconTint: Color?

    init(_ text: String, icon: String? = nil, color: Color? = nil, tint: Color = Theme.secondary, iconTint: Color? = nil) {
        self.text = text
        self.icon = icon
        self.color = color
        self.tint = tint
        self.iconTint = iconTint
    }

    var body: some View {
        HStack(spacing: 4) {
            if let color { Circle().fill(color).frame(width: 7, height: 7) }
            if let icon { Lucide(icon, size: 11).foregroundStyle(iconTint ?? tint) }
            // Never cut off: a chip longer than the line wraps its text instead.
            Text(text).fixedSize(horizontal: false, vertical: true)
        }
        .font(Theme.small)
        .foregroundStyle(tint)
        .padding(.horizontal, 6)
        .padding(.vertical, 2)
        .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(Theme.divider, lineWidth: 1))
    }
}

/// A source's own logo: GitHub's mark follows the text color, ClickUp's, Linear's, Jira's and Bitbucket's keep their brand colors. Falls back to a
/// plain icon for anything else (notes).
struct SourceLogo: View {
    var source: String
    var size: CGFloat = 14

    var body: some View {
        switch source {
        case "github": Image("LogoGitHub").resizable().scaledToFit().frame(width: size, height: size).foregroundStyle(Theme.primary).accessibilityLabel("GitHub")
        case "clickup": Image("LogoClickUp").resizable().scaledToFit().frame(width: size, height: size).accessibilityLabel("ClickUp")
        case "linear": Image("LogoLinear").resizable().scaledToFit().frame(width: size, height: size).accessibilityLabel("Linear")
        case "jira": Image("LogoJira").resizable().scaledToFit().frame(width: size, height: size).accessibilityLabel("Jira")
        case "bitbucket": Image("LogoBitbucket").resizable().scaledToFit().frame(width: size, height: size).accessibilityLabel("Bitbucket")
        default: Lucide("file-text", size: size - 2).foregroundStyle(Theme.secondary)
        }
    }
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

/// The radius of a list that floats over the page (the Mac's dropdown, the iPhone's sheet): a row's, plus the gap around the rows, so the
/// panel's corners and the highlight inside it are concentric.
enum DropdownShape {
    static let rowRadius: CGFloat = 6
    static let gap: CGFloat = 4
    static var panelRadius: CGFloat { rowRadius + gap }
}

/// A field to pick one of several things, where each row can carry a mark (a source's logo, a client's color, an icon) and a
/// second piece of text, and the closed field shows the choice's mark in full color. It opens a list in a popover, as the web's
/// `RichSelect` does, and a long list (clients, projects, tasks) gets a search field: type to narrow it, arrows to move, Return to
/// choose. Use it where a plain `Picker` would lose the marks.
struct RichMenuPicker<Value: Hashable>: View {
    enum Mark {
        case none
        /// "github", "clickup", "linear", "jira" or "bitbucket".
        case source(String)
        case color(Color?)
        case symbol(String, Color? = nil)
        /// An app's own logo from the asset catalog ("AppRex", "AppZed"...).
        case app(String)
        /// An account's picture (its source's logo while it loads, or when it has none).
        case avatar(String?, fallback: String)
    }

    struct Option {
        var value: Value
        var title: String
        var detail: String?
        var mark: Mark = .none

        init(_ value: Value, _ title: String, detail: String? = nil, mark: Mark = .none) {
            self.value = value
            self.title = title
            self.detail = detail
            self.mark = mark
        }
    }

    @Binding var selection: Value
    var options: [Option]
    var placeholder = "Choose…"
    /// A list this long (or longer) gets a search field; four choices or fewer are just the rows.
    var searchFrom = 5

    @Environment(\.isEnabled) private var enabled
    @State private var open = false

    private var chosen: Option? { options.first { $0.value == selection } }

    @ViewBuilder fileprivate static func markView(_ mark: Mark) -> some View {
        switch mark {
        case .none: EmptyView()
        case .source(let source): SourceLogo(source: source)
        case .color(let color): Circle().fill(color ?? Theme.tertiary).frame(width: 9, height: 9)
        case .symbol(let name, let tint): Lucide(name, size: 14).foregroundStyle(tint ?? Theme.secondary)
        case .app(let asset): Image(asset).resizable().scaledToFit().frame(width: 14, height: 14)
        case .avatar(let url, let fallback):
            AsyncImage(url: url.flatMap(URL.init(string:))) { phase in
                if let image = phase.image { image.resizable().scaledToFill() } else { SourceLogo(source: fallback) }
            }
            .frame(width: 14, height: 14).clipShape(Circle())
        }
    }

    var body: some View {
        Button { open = true } label: {
            HStack(spacing: 6) {
                if let chosen {
                    Self.markView(chosen.mark)
                    Text(chosen.title).lineLimit(1)
                    if let detail = chosen.detail { Text(detail).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
                } else {
                    Text(placeholder).foregroundStyle(Theme.secondary).lineLimit(1)
                }
                Lucide("chevron-down", size: 12).foregroundStyle(Theme.tertiary)
            }
            .font(Theme.body)
            .foregroundStyle(Theme.primary)
            .padding(.horizontal, 8)
            .frame(minHeight: 24)
            .contentShape(RoundedRectangle(cornerRadius: 6))
        }
        .buttonStyle(FieldStyle())
        .softFocus()
        .opacity(enabled ? 1 : 0.4)
        .accessibilityValue(chosen?.title ?? placeholder)
        .accessibilityHint("Opens a list to choose from")
        .picking(isPresented: $open) {
            Chooser(options: options, selection: selection, searchable: options.count >= searchFrom) { value in
                selection = value
                open = false
            }
            .softFocus()
            #if !os(macOS)
            // On the iPhone a sheet, as in Linear: tall when there is a search field (the keyboard takes half of it), else as high as its rows.
            .presentationDetents(options.count >= searchFrom ? [.large] : [.medium, .large])
            .presentationDragIndicator(.visible)
            .presentationCornerRadius(DropdownShape.panelRadius)
            #endif
        }
    }

    /// The closed field: a hairline box that lights up under the pointer, like the quiet buttons.
    private struct FieldStyle: ButtonStyle {
        func makeBody(configuration: Configuration) -> some View {
            Lit(configuration: configuration)
        }

        private struct Lit: View {
            var configuration: ButtonStyleConfiguration
            @Environment(\.isFocused) private var focused
            @State private var hovering = false

            var body: some View {
                configuration.label
                    .background(configuration.isPressed || hovering || focused ? Theme.selected : Theme.hover, in: RoundedRectangle(cornerRadius: 6))
                    .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.divider, lineWidth: 1))
                    .onHover { hovering = $0 }
            }
        }
    }

    /// The list in the popover: an optional search field over the rows. The first match is lit as you type, so Return chooses it.
    private struct Chooser: View {
        var options: [Option]
        var selection: Value
        var searchable: Bool
        var choose: (Value) -> Void
        @State private var query = ""
        @State private var lit = 0
        @FocusState private var searching: Bool
        @Environment(\.horizontalSizeClass) private var sizeClass
        private var compact: Bool { sizeClass == .compact }

        private var shown: [Option] {
            let text = query.trimmingCharacters(in: .whitespaces)
            if text.isEmpty { return options }
            return options.filter { $0.title.localizedStandardContains(text) || ($0.detail?.localizedStandardContains(text) ?? false) }
        }

        private func move(_ step: Int, _ proxy: ScrollViewProxy) {
            guard !shown.isEmpty else { return }
            lit = min(max(lit + step, 0), shown.count - 1)
            proxy.scrollTo(lit)
        }

        private func chooseLit() {
            if shown.indices.contains(lit) { choose(shown[lit].value) }
        }

        var body: some View {
            ScrollViewReader { proxy in
                VStack(spacing: 0) {
                    if searchable {
                        HStack(spacing: 6) {
                            Lucide("search", size: 13).foregroundStyle(Theme.tertiary)
                            TextField("Search", text: $query)
                                .textFieldStyle(.plain).font(Theme.body).labelsHidden()
                                .focused($searching)
                                .autocorrectionDisabled().textInputAutocapitalizationNever()
                                .onSubmit { chooseLit() }
                                .onKeyPress(.downArrow) { move(1, proxy); return .handled }
                                .onKeyPress(.upArrow) { move(-1, proxy); return .handled }
                            if !query.isEmpty {
                                Button { query = "" } label: { Lucide("x", size: 12).foregroundStyle(Theme.tertiary) }
                                    .buttonStyle(.plain).accessibilityLabel("Clear search")
                            }
                        }
                        .padding(.horizontal, 12).padding(.bottom, 9).padding(.top, compact ? 26 : 9)
                        Divider().overlay(Theme.divider)
                    }
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 0) {
                            if shown.isEmpty {
                                Text(options.isEmpty ? "Nothing to choose" : "No matches").font(Theme.small).foregroundStyle(Theme.secondary).padding(8)
                            }
                            ForEach(Array(shown.enumerated()), id: \.offset) { index, option in
                                row(option, index: index).id(index).onHover { if $0 { lit = index } }
                            }
                        }
                        .padding(4)
                    }
                    // The Mac's popover and the iPad's are a fixed size; the iPhone's is a sheet, so the list takes what it has.
                    .frame(maxHeight: compact ? .infinity : 300)
                }
                .frame(minWidth: 280, idealWidth: 340)
                .onChange(of: query) { lit = 0 }
                .onAppear {
                    lit = options.firstIndex { $0.value == selection } ?? 0
                    searching = searchable
                    // Show the current choice when it is far down a long list.
                    if lit > 4 { DispatchQueue.main.async { proxy.scrollTo(lit, anchor: .center) } }
                }
            }
        }

        private func row(_ option: Option, index: Int) -> some View {
            let isSelected = option.value == selection
            return Button { choose(option.value) } label: {
                Row(isSelected: isSelected, lit: index == lit, option: option) { lit = index }
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(isSelected ? .isSelected : [])
        }
    }

    /// One row of the list. The pointer or the arrow keys light it with a soft rounded fill; so does keyboard focus, in place of the
    /// system's square ring.
    private struct Row: View {
        var isSelected: Bool
        var lit: Bool
        var option: Option
        /// Keyboard focus arrived on this row (Tab): it becomes the lit one, so only one row is ever lit.
        var focusedIn: () -> Void
        private static var height: CGFloat {
            #if os(macOS)
            28
            #else
            44
            #endif
        }
        @Environment(\.isFocused) private var focused

        var body: some View {
            HStack(spacing: 8) {
                RichMenuPicker.markView(option.mark).frame(minWidth: 14)
                Text(option.title).lineLimit(1)
                Spacer(minLength: 8)
                if let detail = option.detail { Text(detail).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
                Lucide("check", size: 12).foregroundStyle(Theme.accent).opacity(isSelected ? 1 : 0)
            }
            .font(Theme.body)
            .foregroundStyle(Theme.primary)
            .padding(.horizontal, 8)
            .frame(minHeight: Self.height)
            .background(lit ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: 6))
            .contentShape(Rectangle())
            .onChange(of: focused) { if focused { focusedIn() } }
        }
    }
}

extension Label where Title == Text, Icon == Image {
    /// "Open in GitHub" and the like in a menu: the source's own logo (GitHub's follows the text color, the others keep their brand
    /// colors), or a plain icon for a source without one. A menu draws an image at its own size, so the logo is drawn at 16 pt first.
    init(_ title: String, source: String) {
        let asset = ["github": "LogoGitHub", "clickup": "LogoClickUp", "linear": "LogoLinear", "jira": "LogoJira", "bitbucket": "LogoBitbucket"][source]
        guard let asset else { self.init(title, menuIcon: "file-text"); return }
        let side: CGFloat = 16
        #if os(macOS)
        let image = (NSImage(named: asset)?.copy() as? NSImage) ?? NSImage()
        image.size = NSSize(width: side, height: side)
        self.init { Text(title) } icon: { Image(nsImage: image) }
        #else
        let source = UIImage(named: asset) ?? UIImage()
        let drawn = UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { _ in source.draw(in: CGRect(x: 0, y: 0, width: side, height: side)) }
        self.init { Text(title) } icon: { Image(uiImage: asset == "LogoGitHub" ? drawn.withRenderingMode(.alwaysTemplate) : drawn.withRenderingMode(.alwaysOriginal)) }
        #endif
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
        default: source.capitalized
        }
    }

    /// "Due today", "Due Dec 12", "Overdue · Dec 1": the due date as a chip says it, so it is clear what the date is.
    /// "No activity for 90 days", on the tasks the Stale filter lists.
    var idleText: String? { idleDays.map { "No activity for \($0) \($0 == 1 ? "day" : "days")" } }

    var dueText: String? {
        guard let dueDate, !isDone else { return nil }
        // A waiting task is with someone else, so a day gone by is not "overdue".
        if isWaiting && dueDate < Day.today() { return "Due \(Day.short(dueDate))" }
        return dueDate < Day.today() ? "Overdue · \(Day.short(dueDate))" : "Due \(Day.relative(dueDate) == Day.short(dueDate) ? Day.short(dueDate) : Day.relative(dueDate).lowercased())"
    }
    var isOverdue: Bool { !isDone && !isWaiting && (dueDate ?? "9999") < Day.today() }
}

/// "Waiting on Dana" (the hourglass) or "In review" (an eye) on a task that is one; nothing otherwise. `full` adds how long and the follow-up day.
struct HoldChip: View {
    var task: PMTask
    var full = false

    var body: some View {
        if task.isWaiting {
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
    var isSelected = false
    /// On Today: what needs attention is marked (late in red, important in amber: Focus, Urgent or High priority).
    var highlight = false
    /// Why the task is listed (End of Day's "Planned today"), as a chip after the others; red when `noteTint` says so.
    var note: String?
    var noteTint: Color = Theme.secondary
    /// The width below which the row is laid out as two lines (a half-width column holding fewer chips can ask for less).
    var narrowBelow = TaskRow.narrow
    @State private var hovering = false
    /// How wide the row is, which (not the device) decides its layout: a regular-width iPad or a Mac window can still give a list a
    /// narrow column (beside the sidebar and an open task, or Split View), where one line would squeeze the title away.
    @State private var width: CGFloat?
    #if !os(macOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    #endif

    /// Below this the chips no longer fit beside the title on one line.
    static let narrow: CGFloat = 560
    /// What a wide row spends before its status circle (the priority and source icons and their spacing), which an event's row leaves empty so the two line up.
    static let leadingColumns: CGFloat = 14 + 10 + 12

    private var isNarrow: Bool {
        if let width { return width < narrowBelow }
        #if !os(macOS)
        return sizeClass == .compact
        #else
        return false
        #endif
    }

    private var preview: TaskPreview { session.taskPreview }
    private var urgency: TaskUrgency? { highlight ? task.urgency() : nil }
    private var urgencyTint: Color? { urgency == .overdue ? Theme.danger : urgency == .important ? Theme.inProgress : nil }

    /// The day it is planned for, as a chip. On Today the list is already by day, so none is shown (nor the time of day: where a task sits says it).
    private var shownPlan: String? {
        guard let plan = task.plannedFor, !task.isDone, !task.isWaiting else { return nil }
        return highlight ? nil : plan
    }

    /// Why the task stands out. A late task already says so in its due chip; the chip is for one planned for a day that has passed.
    @ViewBuilder private var markers: some View {
        if let note { Chip(note, tint: noteTint) }
        if urgency == .overdue, !(task.isOverdue && preview.shows(.dates)) { Chip("Overdue", icon: "flag", tint: Theme.danger) }
        if urgency == .important, let label = task.importanceLabel { Chip(label, icon: task.focus ? "target" : "flag", tint: Theme.inProgress) }
    }

    var body: some View {
        Group { if isNarrow { phoneBody } else { wideBody } }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }

    /// In a narrow column (the iPhone, a narrow iPad pane) a task is two lines: its title (which may wrap), then what it belongs to and when.
    private var phoneBody: some View {
        HStack(alignment: .top, spacing: 10) {
            StatusIcon(state: task.shownState).padding(.top, 2)
            VStack(alignment: .leading, spacing: 5) {
                Text(task.title).font(Theme.body).foregroundStyle(task.isDone ? Theme.secondary : Theme.primary).strikethrough(task.isDone)
                    .lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
                FlowLayout(spacing: 6) {
                    markers
                    if showClient, preview.shows(.client), let client = task.clientName { ClientChip(name: client, color: task.clientColorValue) }
                    if showProject, preview.shows(.project), let project = task.projectName { ProjectChip(name: project) }
                    if preview.shows(.assigned), let label = task.assignedLabel { Chip(label, icon: "user-round", tint: Theme.accent).help(task.assignedText) }
                    HoldChip(task: task)
                    if preview.shows(.dates) {
                        if let plan = shownPlan { Chip(Day.relative(plan), icon: "calendar") }
                        if let due = task.dueText { Chip(due, icon: "flag", tint: task.isOverdue ? Theme.danger : Theme.secondary) }
                        if let idle = task.idleText { Chip(idle, icon: "hourglass") }
                    }
                    RowFacts(task: task)
                    TaskMarks(task: task, preview: preview)
                    if preview.shows(.source) { SourceMark(task: task, plain: !preview.shows(.sourceLogo), size: 12) }
                }
            }
            if task.focus { Lucide("target", size: 12).foregroundStyle(Theme.inProgress).padding(.top, 2).accessibilityLabel("Focus") }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .background(isSelected ? Theme.selected : .clear)
        .modifier(MarkedRow(tint: urgencyTint))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    /// On a wide row: the task's title, then the chips, all on one line.
    private var title: some View {
        Text(task.title).font(Theme.body).foregroundStyle(task.isDone ? Theme.secondary : Theme.primary).strikethrough(task.isDone).lineLimit(1)
    }

    /// The priority, the source and the status circle that open a wide row.
    private var leading: some View {
        HStack(spacing: 10) {
            ZStack { PriorityIcon(priority: task.priority) }.frame(width: 14, height: 14)
            if preview.shows(.source) { SourceMark(task: task, plain: !preview.shows(.sourceLogo), size: 12).frame(width: 12).help(task.sourceName) }
            StatusIcon(state: task.shownState)
        }
    }

    @ViewBuilder private var dateChips: some View {
        if preview.shows(.dates) {
            if let plan = shownPlan { Chip(Day.relative(plan), icon: "calendar") }
            if let due = task.dueText { Chip(due, icon: "flag", tint: task.isOverdue ? Theme.danger : Theme.secondary) }
            if let idle = task.idleText { Chip(idle, icon: "hourglass") }
        }
    }

    @ViewBuilder private var whoAndWhere: some View {
        if preview.shows(.assigned), let label = task.assignedLabel { Chip(label, icon: "user-round", tint: Theme.accent).help(task.assignedText) }
        if showClient, preview.shows(.client), let client = task.clientName { ClientChip(name: client, color: task.clientColorValue) }
        if showProject, preview.shows(.project), let project = task.projectName { ProjectChip(name: project) }
    }

    /// Whether the task has marks that can drop to a second line: waiting or in review, an agent, a pull request.
    private var hasStatusMarks: Bool {
        task.isWaiting || task.isInReview || (preview.shows(.agent) && task.agentMark != nil) || (preview.shows(.pullRequest) && task.pullRequestMark != nil)
    }

    /// One line, with the title cut short when it must be. `lowestTitle` is the least of the title the line may leave: below it the line does not fit.
    private func oneLine(lowestTitle: CGFloat? = nil) -> some View {
        HStack(spacing: 10) {
            leading
            Group {
                if let lowestTitle { title.frame(minWidth: lowestTitle, idealWidth: lowestTitle, maxWidth: .infinity, alignment: .leading) } else { title }
            }
            Spacer(minLength: 8)
            if task.focus, urgency != .important { Lucide("target", size: 10).foregroundStyle(Theme.inProgress).accessibilityLabel("Focus") }
            markers
            HoldChip(task: task)
            dateChips
            RowFacts(task: task)
            TaskMarks(task: task, preview: preview)
            whoAndWhere
        }
        .padding(.horizontal, 14)
        .frame(height: 38)
    }

    /// When one line would squeeze the title and wrap the chips, the waiting or review mark, the agent and the pull request go under it.
    private var twoLines: some View {
        HStack(alignment: .top, spacing: 10) {
            leading.frame(height: 22)
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 10) {
                    title
                    Spacer(minLength: 8)
                    if task.focus, urgency != .important { Lucide("target", size: 10).foregroundStyle(Theme.inProgress).accessibilityLabel("Focus") }
                    markers
                    dateChips
                    RowFacts(task: task)
                    whoAndWhere
                }
                .frame(height: 22)
                FlowLayout(spacing: 6) {
                    HoldChip(task: task)
                    TaskMarks(task: task, preview: preview)
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
    }

    private var wideBody: some View {
        Group {
            if hasStatusMarks {
                // The title keeps at least this much on a single line; short of it, the marks drop to a second line.
                ViewThatFits(in: .horizontal) { oneLine(lowestTitle: 200); twoLines }
            } else {
                oneLine()
            }
        }
        .background(isSelected ? Theme.selected : hovering ? Theme.hover : .clear)
        .modifier(MarkedRow(tint: urgencyTint))
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
        .accessibilityElement(children: .combine)
    }
}

/// A red or amber wash and edge on a task that needs attention (nothing when `tint` is nil).
private struct MarkedRow: ViewModifier {
    var tint: Color?

    func body(content: Content) -> some View {
        content
            .background(tint.map { $0.opacity(0.08) } ?? .clear)
            .overlay(alignment: .leading) { if let tint { Rectangle().fill(tint).frame(width: 3) } }
    }
}

/// A group header in a list: "In progress  4", with a hairline under it.
struct GroupHeader: View {
    var title: String
    var count: Int?
    var tint: Color = Theme.secondary
    var icon: String?
    /// When given, the header is a button that folds its group away (and back), with a chevron to say so.
    var collapsed: Binding<Bool>?

    var body: some View {
        if let collapsed {
            Button { collapsed.wrappedValue.toggle() } label: { row(folded: collapsed.wrappedValue) }
                .buttonStyle(.plain)
                .accessibilityLabel(title)
                .accessibilityValue(collapsed.wrappedValue ? "Collapsed" : "Expanded")
                .accessibilityHint("Shows or hides the list")
        } else {
            row(folded: nil)
        }
    }

    private func row(folded: Bool?) -> some View {
        HStack(spacing: 8) {
            if let folded { Lucide("chevron-down", size: 12).foregroundStyle(Theme.tertiary).rotationEffect(.degrees(folded ? -90 : 0)) }
            if let icon { Lucide(icon, size: 12).foregroundStyle(tint) }
            Text(title).font(Theme.heading).foregroundStyle(tint == Theme.secondary ? Theme.primary : tint)
            if let count { Text("\(count)").font(Theme.small).foregroundStyle(Theme.secondary) }
            Spacer()
        }
        .padding(.horizontal, 14)
        .frame(height: 34)
        .background(Theme.raised)
        .contentShape(Rectangle())
    }
}

extension View {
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
    @ViewBuilder var actions: Actions

    private var heading: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(title).font(Theme.title).foregroundStyle(Theme.primary)
                if let detail { Text(detail).font(.system(size: 15 * Theme.scale, weight: .medium)).foregroundStyle(Theme.secondary) }
            }
            if let subtitle { Text(subtitle).font(Theme.small).foregroundStyle(Theme.secondary) }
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
        .padding(.horizontal, 20)
        .padding(.top, 18)
        .padding(.bottom, 12)
    }
}

extension PageTitle where Actions == EmptyView {
    init(_ title: String, subtitle: String? = nil) {
        self.init(title: title, subtitle: subtitle) { EmptyView() }
    }
}

/// The Mac's pointer lighting a control up: a faint fill behind it while the pointer is over it (a press fills it a little more).
/// `inset` grows the fill past the control, for a bare icon, without moving anything. The iPhone has no pointer, so nothing shows.
struct HoverFill: ViewModifier {
    var radius: CGFloat = 6
    var inset: CGFloat = 0
    var pressed = false
    @Environment(\.isEnabled) private var enabled
    @Environment(\.isFocused) private var focused
    @State private var hovering = false

    func body(content: Content) -> some View {
        content
            .background {
                RoundedRectangle(cornerRadius: radius).fill(pressed ? Theme.selected : (hovering || focused) && enabled ? Theme.hover : .clear).padding(-inset)
            }
            .onHover { hovering = $0 }
    }
}

extension View {
    func hoverFill(radius: CGFloat = 6, inset: CGFloat = 0, pressed: Bool = false) -> some View {
        modifier(HoverFill(radius: radius, inset: inset, pressed: pressed))
    }
}

/// A button with no look of its own that lights up under the pointer: the plain style for icon buttons and rows, which the plain
/// style leaves looking dead on the Mac.
struct HoverButtonStyle: ButtonStyle {
    var inset: CGFloat = 0

    func makeBody(configuration: Configuration) -> some View {
        configuration.label.hoverFill(inset: inset, pressed: configuration.isPressed)
    }
}

extension ButtonStyle where Self == HoverButtonStyle {
    /// For a row or a labelled button.
    static var hover: HoverButtonStyle { HoverButtonStyle() }
    /// For a bare icon, whose fill reaches 4 pt past it.
    static var hoverIcon: HoverButtonStyle { HoverButtonStyle(inset: 4) }
}

/// A button with Linear's quiet look: grey text and a hairline, accent when it is the main action. It darkens under the pointer.
struct QuietButtonStyle: ButtonStyle {
    var prominent = false

    func makeBody(configuration: Configuration) -> some View {
        Lit(configuration: configuration, prominent: prominent)
    }

    private struct Lit: View {
        var configuration: ButtonStyleConfiguration
        var prominent: Bool
        @Environment(\.isEnabled) private var enabled
        @Environment(\.isFocused) private var focused
        @State private var hovering = false

        var body: some View {
            let lit = (hovering || focused) && enabled
            configuration.label
                // A Label in a list or form row on iOS is drawn as its icon alone, which left buttons blank: always show both.
                .labelStyle(.titleAndIcon)
                .font(Theme.small.weight(.medium))
                .lineLimit(1).fixedSize()
                .foregroundStyle(prominent ? Theme.onAccent : Theme.primary)
                .padding(.horizontal, 10)
                .frame(height: 26)
                .background(prominent ? Theme.accent : configuration.isPressed || lit ? Theme.selected : Theme.hover, in: RoundedRectangle(cornerRadius: 6))
                .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(prominent ? .clear : Theme.divider, lineWidth: 1))
                .opacity(!enabled ? 0.4 : configuration.isPressed ? 0.85 : prominent && lit ? 0.9 : 1)
                .onHover { hovering = $0 }
        }
    }
}

extension ButtonStyle where Self == QuietButtonStyle {
    static var quiet: QuietButtonStyle { QuietButtonStyle() }
    static var prominent: QuietButtonStyle { QuietButtonStyle(prominent: true) }
}

/// An outlined button in a color (a task's "Mark done" is green), so the main way to finish something stands apart from the quiet ones.
/// It fills in while pressed, and a little under the pointer.
struct TintedButtonStyle: ButtonStyle {
    var tint: Color

    func makeBody(configuration: Configuration) -> some View {
        Lit(configuration: configuration, tint: tint)
    }

    private struct Lit: View {
        var configuration: ButtonStyleConfiguration
        var tint: Color
        @Environment(\.isEnabled) private var enabled
        @Environment(\.isFocused) private var focused
        @State private var hovering = false

        var body: some View {
            configuration.label
                // A Label in a list or form row on iOS is drawn as its icon alone, which left buttons blank: always show both.
                .labelStyle(.titleAndIcon)
                .font(Theme.small.weight(.medium))
                .lineLimit(1).fixedSize()
                .foregroundStyle(tint)
                .padding(.horizontal, 10)
                .frame(height: 26)
                .background(tint.opacity(configuration.isPressed ? 0.24 : (hovering || focused) && enabled ? 0.12 : 0), in: RoundedRectangle(cornerRadius: 6))
                .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(tint.opacity(0.45), lineWidth: 1))
                .opacity(enabled ? 1 : 0.4)
                .onHover { hovering = $0 }
        }
    }
}

extension ButtonStyle where Self == TintedButtonStyle {
    static func tinted(_ tint: Color) -> TintedButtonStyle { TintedButtonStyle(tint: tint) }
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

/// Wraps its children onto new lines, left to right (chips, tags).
struct FlowLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        // Takes the whole width it is offered (not just its widest row), so it is placed at the width it was measured at and wraps
        // into the same rows both times.
        let size = arrange(proposal.width ?? .infinity, subviews).size
        return CGSize(width: proposal.width ?? size.width, height: size.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let result = arrange(bounds.width, subviews)
        for (index, origin) in result.origins.enumerated() {
            subviews[index].place(at: CGPoint(x: bounds.minX + origin.x, y: bounds.minY + origin.y), proposal: ProposedViewSize(width: bounds.width, height: nil))
        }
    }

    private func arrange(_ width: CGFloat, _ subviews: Subviews) -> (size: CGSize, origins: [CGPoint]) {
        var origins: [CGPoint] = []
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowHeight: CGFloat = 0
        var maxX: CGFloat = 0
        for subview in subviews {
            // Offered at most the line's width: a long one wraps its own text rather than running past the edge.
            let size = subview.sizeThatFits(ProposedViewSize(width: width.isFinite ? width : nil, height: nil))
            if x > 0, x + size.width > width {
                x = 0
                y += rowHeight + spacing
                rowHeight = 0
            }
            origins.append(CGPoint(x: x, y: y))
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
            maxX = max(maxX, x - spacing)
        }
        return (CGSize(width: maxX, height: y + rowHeight), origins)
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
                        if warning.canMove {
                            Button(warning.action, icon: "calendar-arrow-down") {
                                busy = true
                                Task { await session.relieve(warning); busy = false }
                            }
                            .buttonStyle(.quiet).disabled(busy)
                        } else {
                            Text(warning.suggestion).font(Theme.small).foregroundStyle(Theme.secondary).padding(.leading, 22)
                        }
                    }
                    .padding(.horizontal, 20).padding(.vertical, 10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.inProgress.opacity(0.10))
                    .accessibilityElement(children: .contain)
                    Divider().overlay(Theme.divider)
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

extension View {
    /// No system focus ring on the Mac (a square teal outline that sits badly with the rounded fills): the app's own buttons, fields and
    /// rows light up with a soft rounded fill when the keyboard reaches them instead. Applied at the root of each window.
    func softFocus() -> some View {
        #if os(macOS)
        focusEffectDisabled()
        #else
        self
        #endif
    }
}

private extension View {
    /// The Mac drops the list down from the field in the app's own panel (`RichDropdown`, corners to match the rows); the iPhone and iPad
    /// use the system's sheet and popover.
    @ViewBuilder func picking<Content: View>(isPresented: Binding<Bool>, @ViewBuilder content: @escaping () -> Content) -> some View {
        #if os(macOS)
        dropdown(isPresented: isPresented, content: content)
        #else
        popover(isPresented: isPresented, arrowEdge: .bottom, content: content)
        #endif
    }
}
