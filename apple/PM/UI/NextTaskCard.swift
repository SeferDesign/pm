import SwiftUI
import SeferUI
import SeferBrand

/// Today's next task, pulled out of the list as a card: what it is, who it is for, and what you can do with it. The task is the one
/// "Start next task" would take (`NextTask.pick`), and the list under the card leaves it out.
struct NextTaskCard: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var task: PMTask

    var body: some View {
        // The title and whose it is beside what can be done with it; short of room, the buttons go under.
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 16) {
                about.frame(minWidth: 280, maxWidth: .infinity, alignment: .leading)
                HStack(spacing: 8) { buttons }.fixedSize()
            }
            VStack(alignment: .leading, spacing: 10) {
                about
                FlowLayout(spacing: 8) { buttons }
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .raisedCard(radius: Theme.radius)
        .contextMenu { TaskMenu(task: task) }
        .padding(.horizontal, Theme.listInset).padding(.top, Theme.listGap)
    }

    private var about: some View {
        VStack(alignment: .leading, spacing: 3) {
            Button { router.select(task) } label: {
                Text(task.title).font(BrandFont.sized(16, .headline, weight: .semibold)).foregroundStyle(Theme.primary)
                    .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
            }
            .buttonStyle(.plain).accessibilityHint("Opens the task")
            HStack(spacing: 10) {
                if let whose { Text(whose).foregroundStyle(Theme.secondary) }
                // "Today" or a late date says enough in red.
                if let due = task.agentDateText(task.dueText) { Text(due).foregroundStyle(task.isOverdue || task.dueDate == Day.today() ? Theme.danger : Theme.secondary) }
                if let minutes = task.shownEstimate { Text(Clock.duration(minutes)).foregroundStyle(Theme.secondary).accessibilityLabel("Estimate \(Clock.duration(minutes))") }
                ForEach(task.scheduleMarks, id: \.icon) { mark in Label(mark.text, icon: mark.icon).foregroundStyle(mark.tint) }
            }
            .font(Theme.small).lineLimit(1)
            if let line = Self.context(task) { Text(line).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
        }
    }

    private var whose: String? { [task.clientName, task.projectName].compactMap(\.self).joined(separator: ", ").nilIfEmpty }

    @ViewBuilder private var buttons: some View {
        let startable = task.canChangeStatus && !task.isActive
        if startable {
            Button { Task { await session.update(task, status: "in_progress") } } label: { Label("Start", icon: "play") }.buttonStyle(.prominent)
        }
        if task.canChangeStatus {
            let done = Button { Task { await session.complete(task) } } label: { Label("Done", icon: "check") }
            // One filled button: Start, or Done once it is started.
            if startable { done.buttonStyle(.quiet) } else { done.buttonStyle(.prominent) }
        }
        Menu {
            SnoozeMenuItems(choose: { choice in Task { await session.snooze(task, to: choice) } }, pick: { session.snoozeTask = task })
                .menuIcons()
        } label: { Label("Later", icon: "moon") }
        .menuStyle(.button).buttonStyle(.quiet).menuIndicator(.hidden).fixedSize().help("Snooze: set aside until a time or a day. Only in pm")
        if task.projectRepoPath != nil, task.threadStatus == nil {
            Button { Task { await session.launch(task: task) } } label: { Label("Start agent", icon: "rocket") }
                .buttonStyle(.quiet)
        }
    }

    /// One line under the title: who answered last, else the start of the description.
    static func context(_ task: PMTask) -> String? {
        if task.lastCommentMine == false, let who = task.lastCommentBy, let moment = task.lastCommentAt.flatMap(ISO8601DateFormatter.moment) {
            return "\(who) replied \(moment.formatted(.relative(presentation: .named, unitsStyle: .wide)))"
        }
        let line = (task.body ?? "").split(whereSeparator: \.isNewline)
            .map { $0.trimmingCharacters(in: CharacterSet(charactersIn: " #>*-_`")) }
            // Not a picture, a rule or a tag: a line with words.
            .first { $0.contains(where: \.isLetter) && !$0.hasPrefix("![") && !$0.hasPrefix("<") && !$0.hasPrefix("[ ]") }
        return line.map { $0.replacingOccurrences(of: #"\[([^\]]*)\]\([^)]*\)"#, with: "$1", options: .regularExpression).replacingOccurrences(of: "**", with: "") }
    }
}
