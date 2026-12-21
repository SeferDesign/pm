import SwiftUI
import SeferUI
import SeferBrand

/// What to do with a reply to something you were waiting on, in one tap: **Handled** (you dealt with it, back to work) or **Wait 3 days**
/// (still waiting, follow up later; the reply stops being new), with a menu for 1 day and a week. Only a waiting task someone has
/// answered shows them (`PMTask.newReply`), as on the web.
struct ReplyOutcomes: View {
    @Environment(AppSession.self) private var session
    var task: PMTask

    /// Whether the task has a reply to answer.
    static func applies(to task: PMTask) -> Bool { task.newReply == true && !task.isDone }

    var body: some View {
        if Self.applies(to: task) {
            FlowLayout(spacing: 6) {
                if task.canChangeStatus {
                    Button { Task { await session.handled(task) } } label: { Label("Handled", icon: "check-check") }
                        .buttonStyle(.quiet).help("Dealt with: back to work")
                }
                Button { Task { await session.waitAgain(task, days: 3) } } label: { Label("Wait 3 days", icon: "hourglass") }
                    .buttonStyle(.quiet).help("Still waiting: follow up in 3 days")
                Menu {
                    Section { WaitAgainItems(task: task) }
                } label: { Label("Wait again", icon: "chevron-down").labelStyle(.iconOnly) }
                    .menuStyle(.borderlessButton).menuIndicator(.hidden).menuIcons().fixedSize()
                    .help("Wait again for another time").accessibilityLabel("Wait again for another time")
            }
        }
    }
}

/// The ways to wait again, as menu items (the row's menu, the task's More menu and the chevron next to **Wait 3 days** share them).
struct WaitAgainItems: View {
    @Environment(AppSession.self) private var session
    var task: PMTask

    var body: some View {
        Button("Wait 3 days", icon: "hourglass") { Task { await session.waitAgain(task, days: 3) } }
        Button("Wait 1 day", icon: "hourglass") { Task { await session.waitAgain(task, days: 1) } }
        Button("Wait a week", icon: "hourglass") { Task { await session.waitAgain(task, days: 7) } }
    }
}

/// Handled and the ways to wait again, for a task's menu (the row's right-click or long-press menu and its page's More menu).
struct ReplyMenuItems: View {
    @Environment(AppSession.self) private var session
    var task: PMTask

    var body: some View {
        if task.canChangeStatus { Button("Handled", icon: "check-check") { Task { await session.handled(task) } } }
        WaitAgainItems(task: task)
    }
}
