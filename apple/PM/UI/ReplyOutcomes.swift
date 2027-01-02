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

/// "Dana replied 2 hours ago", for a waiting task answered by email: a tap opens the conversation. Nothing otherwise.
struct EmailReplyLine: View {
    @Environment(\.openURL) private var openURL
    var task: PMTask
    var opened: () -> Void = {}

    var body: some View {
        if task.newReply == true, let reply = task.emailReply, let at = ISO8601DateFormatter.moment(reply.at) {
            Button { if let url = reply.link { openURL(url); opened() } } label: {
                HStack(spacing: 6) {
                    Lucide("mail", size: 13).foregroundStyle(Theme.accent)
                    Text("\(reply.fromName) replied \(at.formatted(.relative(presentation: .named, unitsStyle: .wide)))").font(Theme.small).foregroundStyle(Theme.secondary)
                }
            }
            .buttonStyle(.plain).help("Open the email")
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

/// Under a waiting task's title, hard to miss: who it waits on, for how long and when to follow up (red once the day has come).
struct WaitingBanner: View {
    @Environment(AppSession.self) private var session
    var task: PMTask

    var body: some View {
        let due = task.followUpDue()
        let tint = due ? Theme.danger : Theme.inProgress
        let facts = [task.waitingDays(), due ? "follow up now" : task.followUpOn.map { "follow up \(Day.short($0))" }].compactMap(\.self)
        let title = HStack(spacing: 12) {
            Lucide("hourglass", size: 20).foregroundStyle(tint)
            VStack(alignment: .leading, spacing: 2) {
                Text(task.waitingTitle).font(Theme.heading).foregroundStyle(Theme.primary)
                if !facts.isEmpty { Text(facts.joined(separator: ", ")).font(Theme.small).foregroundStyle(due ? Theme.danger : Theme.secondary) }
            }
        }
        .accessibilityElement(children: .combine)
        let buttons = HStack(spacing: 8) {
            if task.canChangeStatus {
                Button { session.waitingTask = task } label: { Label("Edit", icon: "pencil") }.buttonStyle(.quiet)
                Button { Task { await session.update(task, status: "in_progress") } } label: { Label("Back to work", icon: "play") }.buttonStyle(.quiet)
            }
        }
        // One line with room; the buttons under the words without.
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) { title.fixedSize(); Spacer(minLength: 0); buttons }
            VStack(alignment: .leading, spacing: 10) { title; buttons }.frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(12)
        .background(tint.opacity(0.14), in: RoundedRectangle(cornerRadius: Theme.radius))
        .overlay(RoundedRectangle(cornerRadius: Theme.radius).strokeBorder(tint.opacity(0.55)))
    }
}
