import SwiftUI
import SeferUI
import SeferBrand

/// The task's properties as labelled rows, the way Linear lists them beside an issue: its status, due day, client and project, then who
/// it is for, when, how long, where it lives and which folders it is worked on in. A row with nothing to say is left out. Beside the text
/// it is the sidebar (all of it, in two groups); where the page is narrow the first four are already in the line under the title (`summaryShown`), and
/// the rest come last, under "Details".
struct TaskProperties: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var task: PMTask
    var summaryShown: Bool
    /// Behind the calm side column's More: only what that column does not show already, with no heading or More of its own.
    var beside = false
    /// The rows seldom needed are behind "More": an unset priority, estimate or repeat, an assignee who is only you, the source, where it
    /// moved from and the folders.
    @State private var showsMore = false

    private func go(_ destination: AppRouter.Destination) {
        if router.compact { router.selectedTaskID = nil }
        router.open(destination)
    }

    private var statusName: String { task.status.map { $0.capitalized } ?? StatusIcon.name(task.shownState) }

    /// A waiting task says so in the banner under its title (`WaitingBanner`), not here.
    private var showsHold: Bool { task.isSnoozed || (task.isInReview && !statusSaysInReview(task)) }
    private var showsDue: Bool { task.canChangeDueDate || DueField.value(task) != nil }

    /// Two groups: the ones you look at (status, due day, client, project, when it changed), then the rest, quieter, after a gap and a
    /// hairline. In the sidebar there is no heading; on a narrow page, where they come last, "Details" says what they are, and the
    /// first four are already in the line under the title.
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if summaryShown && !beside {
                Hairline()
                Text("Details").font(Theme.heading)
            }
            VStack(alignment: .leading, spacing: 9) {
                if !summaryShown {
                    PropertyRow("Status") {
                        if task.canChangeStatus {
                            propertyMenu("Status \(statusName). Change the status") {
                                StatusIcon(state: task.shownState, size: 14); Text(statusName)
                            } items: { StatusMenuItems(task: task) }
                        } else {
                            HStack(spacing: 6) { StatusIcon(state: task.shownState, size: 14); Text(statusName) }
                        }
                    }
                    if showsDue { PropertyRow("Due") { DueChip(task: task, bordered: false) } }
                    if let agent = task.scheduledAgentText { PropertyRow("When due") { Text(agent) } }
                    if let name = task.clientName {
                        PropertyRow("Client") {
                            if let slug = task.clientSlug {
                                Button { go(.client(slug)) } label: { propertyLabel(name, icon: "users", tint: task.clientColorValue) }
                                    .buttonStyle(.hover).help("Open \(name)").accessibilityHint("Opens the client")
                            } else { propertyLabel(name, icon: "users", tint: task.clientColorValue) }
                        }
                    }
                    if let project = task.projectName {
                        PropertyRow("Project") {
                            if task.canMoveProject {
                                propertyMenu("Project \(project). Open it or move the task") {
                                    Lucide("folder-kanban", size: 12).foregroundStyle(Theme.secondary); Text(project)
                                } items: {
                                    Group {
                                        if let clientSlug = task.clientSlug, let slug = task.projectSlug {
                                            Section { Button("Open project", icon: "folder-kanban") { go(.project("\(clientSlug)/\(slug)")) } }
                                        }
                                        MoveToProjectItems(task: task)
                                    }
                                    .menuIcons()
                                }
                            } else if let clientSlug = task.clientSlug, let slug = task.projectSlug {
                                Button { go(.project("\(clientSlug)/\(slug)")) } label: { propertyLabel(project, icon: "folder-kanban", tint: nil) }
                                    .buttonStyle(.hover).help("Open \(project)").accessibilityHint("Opens the project")
                            } else { propertyLabel(project, icon: "folder-kanban", tint: nil) }
                        }
                    }
                }
            }
            if !summaryShown { Hairline() }
            VStack(alignment: .leading, spacing: 8) {
                if beside {} else if task.canChangePriority && !task.isDone {
                    if !priorityUnset { priorityRow }
                } else if PriorityIcon(priority: task.priority).level > 0 {
                    PropertyRow("Priority", quiet: true) { HStack(spacing: 6) { PriorityIcon(priority: task.priority); Text((task.priority ?? "").capitalized) } }
                }
                if showsHold { PropertyRow(task.isSnoozed ? "Snoozed" : "Waiting", quiet: true) { HoldChip(task: task, full: true) } }
                if let plan = task.plannedFor, !task.isWaiting { PropertyRow("Planned", quiet: true) { Text(Day.relative(plan)) } }
                // One person who also opened it is said once; otherwise who opened it, and who has it where that is not just you.
                if !task.isAssignedToMeAlone { assigneeRow }
                if beside {} else if !task.isDone { if !estimateUnset { estimateRow } } else if let minutes = task.shownEstimate { PropertyRow("Estimate", quiet: true) { Text(Clock.duration(minutes)) } }
                if let progress = task.progress { PropertyRow("Progress", quiet: true) { Text(progress.title) } }
                if let blockers = task.blockedBy, !blockers.isEmpty { PropertyRow("Blocked by", quiet: true) { Text(blockers.map(\.id).joined(separator: ", ")).foregroundStyle(Theme.danger) } }
                // A task made in pm can repeat, and any open task can start an agent when it is due; a source's own repeat is only said.
                if !beside && (task.isDone || task.kind == "pr" || task.source != "pm") {
                    if task.recurring == true { PropertyRow("Repeats", quiet: true) { Text(task.recurringLabel ?? "On a schedule") } }
                }
                if !beside && !task.isDone && task.kind != "pr" && !repeatUnset { ScheduleRows(task: task) }
                if !task.isDone, let show = task.showOn, show > Day.today() { PropertyRow("Shows from", quiet: true) { Text(Day.short(show)) } }
                if let parent = task.parentTitle { PropertyRow("Part of", quiet: true) { ParentButton(task: task, title: parent) } }
                if let start = task.startDate, start <= Day.today() { PropertyRow("Started", quiet: true) { Text(Day.short(start)) } }
                if let author = task.author, task.assignees != [author] { PropertyRow("Opened by", quiet: true) { Text(author) } }
                if showsMore || beside { moreRows }
                if !beside { Button { withAnimation(BrandMotion.reveal) { showsMore.toggle() } } label: {
                    HStack(spacing: 4) {
                        Text(showsMore ? "Less" : "More")
                        Lucide(showsMore ? "chevron-up" : "chevron-down", size: 10)
                    }
                    .font(Theme.small).foregroundStyle(Theme.secondary).contentShape(Rectangle())
                }
                .buttonStyle(.plain) }
            }
        }
    }

    private var priorityUnset: Bool { task.canChangePriority && !task.isDone && PriorityIcon(priority: task.priority).level == 0 }
    private var estimateUnset: Bool { !task.isDone && task.shownEstimate == nil }
    /// Only a task made in pm has a repeat to set.
    private var repeatUnset: Bool { !task.isDone && task.kind != "pr" && task.source == "pm" && task.schedule?.repeat == nil }

    private var priorityRow: some View { PropertyRow("Priority", quiet: true) { PriorityField(task: task) } }
    private var estimateRow: some View { PropertyRow("Estimate", quiet: true) { EstimateField(task: task) } }

    @ViewBuilder private var assigneeRow: some View {
        if task.showsAssignee, let names = task.assigneeText { PropertyRow("Assignee", quiet: true) { Text(names).help((task.assignees ?? []).joined(separator: ", ")) } }
    }

    private var folders: [String] {
        #if os(macOS)
        task.projectRepos ?? task.projectRepoPath.map { [$0] } ?? []
        #else
        []
        #endif
    }

    private var movedFrom: URL? { task.legacyUrl.flatMap(URL.init(string:)) }

    @ViewBuilder private var moreRows: some View {
        if priorityUnset { priorityRow }
        if estimateUnset { estimateRow }
        if repeatUnset { ScheduleRows(task: task) }
        if task.isAssignedToMeAlone { assigneeRow }
        if !beside { PropertyRow("Source", quiet: true) { SourceLine(task: task) } }
        if let moved = movedFrom { PropertyRow("Moved from", quiet: true) { Link(destination: moved) { Label("Linear", source: "linear") } } }
        #if os(macOS)
        if !folders.isEmpty { PropertyRow("Folders", quiet: true) { RepoFolders(paths: folders, wraps: true) } }
        #endif
    }

    /// A property you can change: its value with a chevron.
    private func propertyMenu<Value: View, Items: View>(_ label: String, @ViewBuilder value: () -> Value, @ViewBuilder items: () -> Items) -> some View {
        Menu {
            items()
        } label: {
            HStack(spacing: 6) {
                value()
                Lucide("chevron-down", size: 10).opacity(0.7)
            }
            .font(Theme.small).foregroundStyle(Theme.primary)
        }
        #if os(macOS)
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
        #else
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
        #endif
        .accessibilityLabel(label)
    }

    private func propertyLabel(_ text: String, icon: String, tint: Color?) -> some View {
        HStack(spacing: 6) {
            Lucide(icon, size: 12).foregroundStyle(tint ?? Theme.secondary)
            Text(text).foregroundStyle(Theme.primary)
        }
    }
}

/// The calm task's properties: a name and a plain value per line. A value that can change opens its choices; the rest, unset ones and the
/// folders included, are behind More.
struct CalmProperties: View {
    @Environment(AppRouter.self) private var router
    var task: PMTask
    @State private var showsMore = false

    private var statusName: String { task.status.map { $0.capitalized } ?? StatusIcon.name(task.shownState) }
    private var priorityName: String { (task.priority ?? "").capitalized }

    private func go(_ destination: AppRouter.Destination) {
        if router.compact { router.selectedTaskID = nil }
        router.open(destination)
    }

    var body: some View {
        Properties {
            row("Status") {
                if task.canChangeStatus { menu("Status \(statusName). Change the status", statusName) { StatusMenuItems(task: task) } } else { Text(statusName) }
            }
            if task.canChangeDueDate || DueField.value(task) != nil {
                row("Due") {
                    if task.canChangeDueDate {
                        menu("Change the due date", task.dueDate.map { Day.short($0) } ?? "None", danger: task.isOverdue) { DueDateMenuItems(task: task) }
                    } else {
                        Text(task.dueDate.map { Day.short($0) } ?? DueField.value(task) ?? "").foregroundStyle(task.isOverdue ? Theme.danger : Theme.primary)
                    }
                }
            }
            // Its repeat and timed agent, once set, are up with the due day.
            if task.recurring == true || task.schedule?.repeat != nil {
                if !task.isDone && task.kind != "pr" && task.source == "pm" {
                    ScheduleRows(task: task).padding(.vertical, 5)
                } else if task.recurring == true {
                    row("Repeats") { Text(task.recurringLabel ?? "On a schedule") }
                }
            }
            if let agent = task.scheduledAgentText { row("When due") { Text(agent) } }
            // An unset priority or estimate is behind More.
            if PriorityIcon.level(of: task.priority) > 0 {
                row("Priority") {
                    if task.canChangePriority && !task.isDone {
                        menu("Priority \(priorityName). Change the priority", priorityName, danger: PriorityIcon.level(of: task.priority) == 4) { PriorityMenuItems(task: task) }
                    } else {
                        Text(priorityName)
                    }
                }
            }
            if let minutes = task.shownEstimate {
                row("Estimate") {
                    if task.isDone { Text(Clock.duration(minutes)) } else { EstimateField(task: task) }
                }
            }
            if let name = task.clientName {
                row("Client") {
                    if let slug = task.clientSlug { link(name, hint: "Opens the client") { go(.client(slug)) } } else { Text(name) }
                }
            }
            if let project = task.projectName {
                row("Project") {
                    if let client = task.clientSlug, let slug = task.projectSlug { link(project, hint: "Opens the project") { go(.project("\(client)/\(slug)")) } } else { Text(project) }
                }
            }
            if let labels = task.labels, !labels.isEmpty { row("Labels") { Text(labels.joined(separator: ", ")) } }
            if let blockers = task.blockedBy, !blockers.isEmpty { row("Blocked by") { Text(blockers.map(\.id).joined(separator: ", ")).foregroundStyle(Theme.danger) } }
            if task.isSnoozed { row("Snoozed") { HoldChip(task: task, full: true) } }
            Hairline().padding(.vertical, 8)
            TaskNotesProperty(taskId: task.id)
            TaskSourceProperties(task: task)
            if showsMore { TaskProperties(task: task, summaryShown: true, beside: true).padding(.top, 8) }
            Button { withAnimation(BrandMotion.reveal) { showsMore.toggle() } } label: {
                Text(showsMore ? "Less" : "More").font(BrandFont.sized(13)).foregroundStyle(Theme.tertiary).frame(height: 30).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        .font(BrandFont.sized(13))
        .foregroundStyle(Theme.primary)
    }

    private func row(_ label: String, @ViewBuilder value: () -> some View) -> some View {
        Property(label) { value().lineLimit(1) }
    }

    private func menu(_ label: String, _ value: String, danger: Bool = false, @ViewBuilder items: () -> some View) -> some View {
        Menu { items() } label: { Text(value).font(BrandFont.sized(13)).foregroundStyle(danger ? Theme.danger : Theme.primary).contentShape(Rectangle()) }
            .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).menuIcons().fixedSize()
            .accessibilityLabel(label)
    }

    private func link(_ text: String, hint: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { Text(text).foregroundStyle(Theme.primary) }.buttonStyle(.plain).help("Open \(text)").accessibilityHint(hint)
    }
}

extension Theme {
    /// The properties list is one size: the monospaced ids and folder names match the text beside them.
    fileprivate static let propertyMono = Theme.mono
}

/// One line of the properties: its name in grey, its value beside it.
struct PropertyRow<Value: View>: View {
    var label: String
    var value: Value
    /// The second group's rows: the value is grey too, so the first group stands out.
    var quiet: Bool

    init(_ label: String, quiet: Bool = false, @ViewBuilder value: () -> Value) {
        self.label = label
        self.quiet = quiet
        self.value = value()
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(label).foregroundStyle(Theme.secondary).frame(width: 78, alignment: .leading)
            value.frame(maxWidth: .infinity, alignment: .leading)
        }
        .font(Theme.small)
        .foregroundStyle(quiet ? Theme.secondary : Theme.primary)
        .accessibilityElement(children: .contain)
    }
}

#if os(macOS)
/// The project's folders on this Mac: each one's own name (the last part of its path) with a button that copies the whole path.
struct RepoFolders: View {
    @Environment(AppSession.self) private var session
    var paths: [String]
    /// Wrap onto more lines when there is not room for them all on one.
    var wraps: Bool

    var body: some View {
        if !paths.isEmpty {
            if wraps { FlowLayout(spacing: 10) { folders } } else { HStack(spacing: 10) { folders }.fixedSize() }
        }
    }

    private var folders: some View {
        Group {
            ForEach(paths, id: \.self) { path in
                HStack(spacing: 4) {
                    Lucide("folder", size: 12)
                    Text((path as NSString).lastPathComponent).font(Theme.propertyMono).textSelection(.enabled)
                    Button { Pasteboard.copy(path); session.show(.success, "Copied the folder's path") } label: { Lucide("copy", size: 12) }
                        .buttonStyle(.hover)
                        .frame(width: 22, height: 22).contentShape(Rectangle())
                        .accessibilityLabel("Copy the path of \((path as NSString).lastPathComponent)")
                        .help("Copy the path: \(path)")
                }
                .foregroundStyle(Theme.secondary)
            }
        }
    }
}
#endif

/// Where the task lives: its source's logo, which opens it there (with its name when there is no address).
struct SourceLine: View {
    var task: PMTask

    var body: some View {
        let name = "Open \(task.kind == "pr" ? "the pull request " : "")in \(task.sourceName)"
        if let url = task.url.flatMap(URL.init(string:)) {
            Link(destination: SourceLinks.destination(for: url, source: task.source)) { SourceLogo(source: task.source, size: 15) }
                .help(name).accessibilityLabel(name)
        } else {
            HStack(spacing: 6) {
                SourceLogo(source: task.source, size: 13)
                Text(task.sourceName).foregroundStyle(Theme.secondary)
            }
        }
    }
}

/// Where a finished task stands, apart from the buttons: a solid green badge, not something to press.
struct DoneBadge: View {
    var text: String
    /// Closed without doing it: quiet and grey, not the green of something finished.
    var notPlanned = false

    var body: some View {
        Label(text, icon: notPlanned ? "circle-x" : "circle-check")
            .font(Theme.small.weight(.medium))
            .foregroundStyle(notPlanned ? Theme.secondary : Theme.canvas)
            .padding(.horizontal, 10)
            .frame(height: 26)
            .fixedSize()
            .background(notPlanned ? Theme.secondary.opacity(0.15) : Theme.success, in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
            .transition(.scale(scale: 0.85).combined(with: .opacity))
            .accessibilityElement(children: .combine)
    }
}

/// The task's client and project as chips that open their pages.
struct ClientProjectChips: View {
    @Environment(AppRouter.self) private var router
    var task: PMTask

    /// Opens the client's or project's page. Where the task is a sheet (the iPhone, a compact iPad) it is closed first so the page
    /// shows; a task in the pane beside the page stays open, as it does when you move around.
    private func go(_ destination: AppRouter.Destination) {
        if router.compact { router.selectedTaskID = nil }
        router.open(destination)
    }

    var body: some View {
        // A row of its own width (not a flow), so it sits at the end of a line beside the due date.
        HStack(spacing: 6) {
            if let name = task.clientName {
                if let slug = task.clientSlug {
                    Button { go(.client(slug)) } label: { ClientChip(name: name, color: task.clientColorValue) }
                        .buttonStyle(.hover).help("Open \(name)").accessibilityHint("Opens the client")
                } else {
                    ClientChip(name: name, color: task.clientColorValue)
                }
            }
            if let project = task.projectName {
                if let clientSlug = task.clientSlug, let slug = task.projectSlug {
                    Button { go(.project("\(clientSlug)/\(slug)")) } label: { ProjectChip(name: project) }
                        .buttonStyle(.hover).help("Open \(project)").accessibilityHint("Opens the project")
                } else {
                    ProjectChip(name: project)
                }
            }
        }
        .fixedSize()
    }
}

/// The status at the top already says "In review", so a chip saying it again is left out.
private func statusSaysInReview(_ task: PMTask) -> Bool {
    task.isInReview && (task.status ?? "").lowercased().filter(\.isLetter) == "inreview"
}

/// The due date, directly under the title: "Due today" with a calendar and a chevron, in the text color (red once late), in an
/// outlined button so it reads as something to change. Where the task can change it, it opens the day choices and a task with none
/// shows a dashed "Set a due date"; where it cannot (GitHub, Bitbucket) the day shows without the chevron.
struct DueChip: View {
    var task: PMTask
    /// In the properties list the value stands without the outline.
    var bordered = true

    var body: some View {
        if task.canChangeDueDate {
            Menu {
                DueDateMenuItems(task: task)
            } label: {
                DueField(task: task, editable: true, bordered: bordered)
            }
            #if os(macOS)
            // The system's borderless menu draws its label as a picture of itself (an oversized, soft icon); a button's menu draws it as it is.
            .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
            #else
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
            #endif
            .help("Change or remove the due date")
            .accessibilityLabel(DueField.value(task).map { "\(task.isOverdue ? "Overdue" : "Due") \($0). Change the due date" } ?? "Set a due date")
        } else if DueField.value(task) != nil {
            DueField(task: task, editable: false, bordered: bordered)
        }
    }
}

/// The priority in the properties list: its level (or "None") with a chevron, opening the levels the source offers.
struct PriorityField: View {
    var task: PMTask

    private var name: String? {
        PriorityChoice.choices(for: task).first { $0.level == PriorityIcon.level(of: task.priority) && $0.level > 0 }?.title
    }

    var body: some View {
        Menu {
            PriorityMenuItems(task: task)
        } label: {
            HStack(spacing: 6) {
                if let name {
                    PriorityIcon(priority: task.priority)
                    Text(name).foregroundStyle(Theme.primary)
                } else {
                    Text("None").foregroundStyle(Theme.secondary)
                }
                Lucide("chevron-down", size: 10).opacity(0.7)
            }
            .font(Theme.small)
        }
        #if os(macOS)
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
        #else
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
        #endif
        .help("Change the priority")
        .accessibilityLabel(name.map { "Priority \($0). Change the priority" } ?? "Set a priority")
    }
}

extension View {
    /// ⌘-click and ⇧-click, which only the Mac can tell apart from a tap.
    @ViewBuilder func modifierTaps(command: @escaping () -> Void, shift: @escaping () -> Void) -> some View {
        #if os(macOS)
        highPriorityGesture(TapGesture().modifiers(.command).onEnded(command))
            .highPriorityGesture(TapGesture().modifiers(.shift).onEnded(shift))
        #else
        self
        #endif
    }
}
