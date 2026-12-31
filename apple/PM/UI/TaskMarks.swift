import SwiftUI
import SeferUI
import SeferBrand

/// A small icon for a task's row: what it is, its colour, and its name (the tooltip and what VoiceOver says).
struct TaskMark: Equatable {
    var icon: String
    var tint: Color
    var text: String
    /// Drawn as a chip with its name beside the icon, not the icon alone: the marks that ask something of you.
    var badge = false
    /// What the tooltip adds to the name, when the name alone does not say it.
    var help: String?
    /// Keeps its icon beside its words where other marks are words alone (the calm look).
    var iconed = false
    var tooltip: String { [text, help].compactMap { $0 }.joined(separator: ": ") }
}

extension PMTask {
    /// What an agent is doing on the task: working, waiting on you (a question or approval pending, or idle until you reply, both shown with
    /// their name beside the icon). Nil with no agent.
    var agentMark: TaskMark? { agentMark(now: Date()) }

    /// What pm found behind T3's status refines it: a working thread that waits on a command it started or on its pull request says so (it is not
    /// waiting on you), an idle one whose turn ended on a question is a warning, and an idle one says for how long.
    func agentMark(now: Date) -> TaskMark? {
        switch threadStatus {
        case "needs_you": return TaskMark(icon: "message-square-warning", tint: Theme.inProgress, text: "Agent needs you", badge: true)
        case "working":
            switch threadReason {
            case "process": return TaskMark(icon: "square-terminal", tint: Theme.accent, text: "Agent waiting on a process", badge: true, help: "a command it started is still running")
            case "watch": return TaskMark(icon: "git-pull-request", tint: Theme.accent, text: "Agent watching its pull request", badge: true, help: "waiting for its checks and reviews")
            default: return TaskMark(icon: "bot", tint: Theme.accent, text: "Agent working")
            }
        case "idle":
            let asked = threadReason == "question"
            let text = [asked ? "Agent asked you" : "Agent idle", AgentTime.short(threadSince, now: now)].compactMap { $0 }.joined(separator: " ")
            return TaskMark(icon: asked ? "message-square" : "bot", tint: asked ? Theme.inProgress : Theme.accent, text: text, badge: true,
                            help: asked ? "its last message ends on a question" : "waiting for your reply")
        default: return nil
        }
    }

    /// How the task repeats, and the agent still to start on its due day.
    var scheduleMarks: [TaskMark] {
        [repeatText.map { TaskMark(icon: "repeat-2", tint: Theme.secondary, text: $0, badge: true, help: "it repeats", iconed: true) },
         dueAgentText.map { TaskMark(icon: "bot", tint: Theme.accent, text: $0, badge: true, help: "starts by itself on the due day", iconed: true) }].compactMap { $0 }
    }

    /// What an agent left that is saved nowhere but its worktree on the Mac (files not committed, commits not pushed), as a chip that asks something of
    /// you. Nil when nothing was left.
    var workLeftMark: TaskMark? {
        guard let left = WorkLeft(dirty: threadDirty, unpushed: threadUnpushed) else { return nil }
        return TaskMark(icon: "triangle-alert", tint: Theme.inProgress, text: left.short, badge: true, help: "the agent left work only in its worktree: \(left.text)")
    }

    /// The task's pull request (or the pull request itself): red when its checks or review need attention, green when it is
    /// approved or passing, grey otherwise; what it stands at is its name. Nil when there is none.
    var pullRequestMark: TaskMark? {
        guard (prCount ?? 0) > 0 || prStatus != nil else { return nil }
        let status = prStatus
        let good = [status?.checks == "passing", status?.review == "approved"]
        let plain = [status?.checks == "pending", status?.review == "review_required"]
        let tint = status?.problemTexts.isEmpty == false ? Theme.danger : good.contains(true) && !plain.contains(true) ? Theme.success : Theme.tertiary
        let facts = [status?.checksText, status?.reviewText, status?.conflictText, status?.threadsText].compactMap { $0 }
        let text = ([(prCount ?? 0) > 1 ? "\(prCount ?? 0) pull requests" : "Pull request open"] + facts).joined(separator: ", ")
        return TaskMark(icon: "git-pull-request", tint: tint, text: text)
    }
}

/// A task's schedule, and its agent and pull request as quiet icons in its row, as far as the person left them on.
struct TaskMarks: View {
    var task: PMTask
    var preview: TaskPreview
    @Environment(\.saysPullProblems) private var saysProblems
    @Environment(\.brandCalm) private var calm

    var body: some View {
        ForEach(task.scheduleMarks, id: \.icon) { icon($0) }
        if preview.shows(.agent), let mark = task.agentMark { icon(mark) }
        if preview.shows(.agent), let mark = task.workLeftMark { icon(mark) }
        // In a row, only a pull request that needs something (failing checks, changes asked for, conflicts).
        if preview.shows(.pullRequest), let status = task.prStatus, !status.problemTexts.isEmpty,
           !saysProblems || status.hasConflict || status.openThreads > 0, let mark = task.pullRequestMark {
            // The pull request itself is its task's address; a task's own is the one that names it. It opens beside the page.
            PullRequestButton(taskId: task.id, url: task.kind == "pr" ? task.url : task.prUrl) { icon(mark).contentShape(Rectangle().inset(by: -5)) }
        }
    }

    @ViewBuilder private func icon(_ mark: TaskMark) -> some View {
        if mark.iconed, calm {
            HStack(spacing: 4) {
                Lucide(mark.icon, size: 12)
                Text(mark.text).font(BrandFont.detail)
            }
            .foregroundStyle(mark.tint).help(mark.tooltip).accessibilityElement(children: .ignore).accessibilityLabel(mark.text)
        } else if mark.badge, calm {
            // Words, not a capsule: the ones that ask something of you are in the accent.
            Text(mark.text).font(BrandFont.detail).foregroundStyle(mark.tint == Theme.inProgress ? Theme.accent : Theme.secondary).help(mark.tooltip)
        } else if mark.badge {
            Chip(mark.text, icon: mark.icon, tint: mark.tint).help(mark.tooltip).accessibilityLabel(mark.text)
        } else {
            Lucide(mark.icon, size: 12).foregroundStyle(mark.tint).help(mark.tooltip).accessibilityLabel(mark.text)
        }
    }
}

extension EnvironmentValues {
    /// The page writes out failing checks and asked-for changes under each row (Needs Me), so the row does not mark them too.
    @Entry var saysPullProblems = false
}
