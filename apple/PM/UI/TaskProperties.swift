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
    /// The rows seldom needed (the folders, where it moved from, an assignee who is only you) are behind "More".
    @State private var showsMore = false

    private func go(_ destination: AppRouter.Destination) {
        if router.compact { router.selectedTaskID = nil }
        router.open(destination)
    }

    private var statusName: String { task.status.map { $0.capitalized } ?? StatusIcon.name(task.shownState) }

    private var showsHold: Bool { task.isWaiting || (task.isInReview && !statusSaysInReview(task)) }
    private var showsDue: Bool { task.canChangeDueDate || DueField.value(task) != nil }

    /// Two groups: the ones you look at (status, due day, client, project, when it changed), then the rest, quieter, after a gap and a
    /// hairline. In the sidebar there is no heading; on a narrow page, where they come last, "Details" says what they are, and the
    /// first four are already in the line under the title.
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if summaryShown {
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
                if task.canChangePriority && !task.isDone {
                    PropertyRow("Priority", quiet: true) { PriorityField(task: task) }
                } else if PriorityIcon(priority: task.priority).level > 0 {
                    PropertyRow("Priority", quiet: true) { HStack(spacing: 6) { PriorityIcon(priority: task.priority); Text((task.priority ?? "").capitalized) } }
                }
                if showsHold { PropertyRow(task.isSnoozed ? "Snoozed" : "Waiting", quiet: true) { HoldChip(task: task, full: true) } }
                if let plan = task.plannedFor, !task.isWaiting { PropertyRow("Planned", quiet: true) { Text(Day.relative(plan)) } }
                // One person who also opened it is said once; otherwise who opened it, and who has it where that is not just you.
                if !task.isAssignedToMeAlone { assigneeRow }
                if !task.isDone { PropertyRow("Estimate", quiet: true) { EstimateField(task: task) } } else if let minutes = task.shownEstimate { PropertyRow("Estimate", quiet: true) { Text(Clock.duration(minutes)) } }
                if let progress = task.progress { PropertyRow("Progress", quiet: true) { Text(progress.title) } }
                if let blockers = task.blockedBy, !blockers.isEmpty { PropertyRow("Blocked by", quiet: true) { Text(blockers.map(\.id).joined(separator: ", ")).foregroundStyle(Theme.danger) } }
                // A task made in pm can repeat, and any open task can start an agent when it is due; a source's own repeat is only said.
                if task.isDone || task.kind == "pr" || task.source != "pm" {
                    if task.recurring == true { PropertyRow("Repeats", quiet: true) { Text(task.recurringLabel ?? "On a schedule") } }
                }
                if !task.isDone && task.kind != "pr" { ScheduleRows(task: task) }
                if !task.isDone, let show = task.showOn, show > Day.today() { PropertyRow("Shows from", quiet: true) { Text(Day.short(show)) } }
                if let parent = task.parentTitle { PropertyRow("Part of", quiet: true) { ParentButton(task: task, title: parent) } }
                if let start = task.startDate, start <= Day.today() { PropertyRow("Started", quiet: true) { Text(Day.short(start)) } }
                if let author = task.author, task.assignees != [author] { PropertyRow("Opened by", quiet: true) { Text(author) } }
                PropertyRow("Source", quiet: true) { SourceLine(task: task) }
                if hasMore {
                    if showsMore { moreRows }
                    Button { withAnimation(BrandMotion.reveal) { showsMore.toggle() } } label: {
                        HStack(spacing: 4) {
                            Text(showsMore ? "Less" : "More")
                            Lucide(showsMore ? "chevron-up" : "chevron-down", size: 10)
                        }
                        .font(Theme.small).foregroundStyle(Theme.secondary).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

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

    private var hasMore: Bool { (task.isAssignedToMeAlone && task.showsAssignee) || movedFrom != nil || !folders.isEmpty }

    @ViewBuilder private var moreRows: some View {
        if task.isAssignedToMeAlone { assigneeRow }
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
