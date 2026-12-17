import SwiftUI

// The pieces of a task's More menu that are their own views: the due date, the project it moves to and its pull requests.

/// The due date's choices: a few days, a day to pick, or none. In the More menu and under the due date itself.
struct DueDateMenuItems: View {
    @Environment(AppSession.self) private var session
    var task: PMTask

    var body: some View {
        items.menuIcons()
    }

    @ViewBuilder private var items: some View {
        Button("Today", icon: "calendar-check") { Task { await session.update(task, dueDate: .some(Day.today())) } }
        Button("Tomorrow", icon: "sunrise") { Task { await session.update(task, dueDate: .some(Day.adding(1, to: Day.today()))) } }
        Button("Next Monday", icon: "calendar-days") { Task { await session.update(task, dueDate: .some(Day.adding(7, to: Day.monday(of: Day.today())))) } }
        Button("In a week", icon: "calendar-days") { Task { await session.update(task, dueDate: .some(Day.adding(7, to: Day.today()))) } }
        Button("Pick a day…", icon: "calendar") { session.dueDateTask = task }
        if task.dueDate != nil { Button("Remove the due date", icon: "x") { Task { await session.update(task, dueDate: .some(nil)) } } }
    }
}

/// Moves a Linear task to another project (at Linear, so it stays there): the projects that follow a Linear project or team,
/// by client.
struct MoveToProjectMenu: View {
    @Environment(AppSession.self) private var session
    var task: PMTask

    private var groups: [(client: String, projects: [Project])] {
        let others = session.projects.filter { $0.id != task.projectId && $0.followsLinear && ($0.status ?? "active") == "active" }
        return Dictionary(grouping: others) { $0.clientName ?? "" }
            .map { (client: $0.key, projects: $0.value.sorted { $0.name < $1.name }) }
            .sorted { $0.client < $1.client }
    }

    var body: some View {
        Menu {
            if groups.isEmpty {
                Text("No other project follows Linear")
            } else {
                ForEach(groups, id: \.client) { group in
                    Section(group.client) {
                        ForEach(group.projects) { project in
                            Button(project.name) { Task { await session.update(task, project: project.id) } }
                        }
                    }
                }
            }
        } label: { Label("Move to project", menuIcon: "folder-input") }
        .menuIcons()
    }
}

/// What to do about a task's pull request: run its failed checks again, send an agent back to fix them or to answer the review,
/// or copy that prompt. Each is enabled only when there is something to do.
struct PullRequestMenuItems: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    var status: PRStatus

    var body: some View {
        items.menuIcons()
    }

    @ViewBuilder private var items: some View {
        Button("Re-run failed checks", icon: "rotate-cw") { Task { await session.rerunChecks(task) } }.disabled(!status.checksFailing)
        Button("Fix CI with an agent", icon: "bot") { Task { await session.launch(task: task, followup: "fix_ci") } }.disabled(!status.checksFailing || task.projectRepoPath == nil)
        Button("Address review comments with an agent", icon: "bot") { Task { await session.launch(task: task, followup: "address_review") } }.disabled(!status.needsReview || task.projectRepoPath == nil)
        Menu {
            Button("Fix CI", icon: "circle-alert") { Task { await session.copyFollowUpPrompt(task, kind: "fix_ci") } }.disabled(!status.checksFailing)
            Button("Address review", icon: "message-square-warning") { Task { await session.copyFollowUpPrompt(task, kind: "address_review") } }.disabled(!status.needsReview)
        } label: { Label("Copy follow-up prompt", menuIcon: "clipboard") }
    }
}

