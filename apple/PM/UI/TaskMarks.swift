import SwiftUI

/// A small icon for a task's row: what it is, its colour, and its name (the tooltip and what VoiceOver says).
struct TaskMark: Equatable {
    var icon: String
    var tint: Color
    var text: String
}

extension PMTask {
    /// What an agent is doing on the task: working, waiting on you, or open and idle. Nil with no agent.
    var agentMark: TaskMark? {
        switch threadStatus {
        case "needs_you": TaskMark(icon: "message-square-warning", tint: Theme.inProgress, text: "Agent needs you")
        case "working": TaskMark(icon: "sparkles", tint: Theme.accent, text: "Agent working")
        case "idle": TaskMark(icon: "bot", tint: Theme.tertiary, text: "Agent open")
        default: nil
        }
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
        let text = ([(prCount ?? 0) > 1 ? "\(prCount ?? 0) pull requests" : "Pull request open"] + facts).joined(separator: " · ")
        return TaskMark(icon: "git-pull-request", tint: tint, text: text)
    }
}

/// The agent and the pull request of a task as two quiet icons in its row, as far as the person left them on.
struct TaskMarks: View {
    var task: PMTask
    var preview: TaskPreview

    var body: some View {
        if preview.shows(.agent), let mark = task.agentMark { icon(mark) }
        if preview.shows(.pullRequest), let mark = task.pullRequestMark {
            // The pull request itself is its task's address; a task's own is the one that names it. It opens beside the page.
            PullRequestButton(taskId: task.id, url: task.kind == "pr" ? task.url : task.prUrl) { icon(mark).contentShape(Rectangle().inset(by: -5)) }
        }
    }

    private func icon(_ mark: TaskMark) -> some View {
        Lucide(mark.icon, size: 12).foregroundStyle(mark.tint).help(mark.text).accessibilityLabel(mark.text)
    }
}
