import SwiftUI

/// Wrapping up the day: what got done, and what is still open from today's plan or due dates, each ticked to be planned for the next
/// working day. The same answer as the web app's Wrap up page and `pm wrapup`. Carrying over only changes the day pm keeps for a
/// task: nothing changes at its source or on your calendar.
struct WrapupScreen: View {
    @Environment(AppSession.self) private var session

    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: "Wrap up") {
                Button { Task { await copy() } } label: { Label("Copy", icon: "clipboard").labelStyle(.titleAndIcon) }
                    .buttonStyle(.quiet)
            }
            Divider().overlay(Theme.divider)
            Loaded(load: { session in try await session.get("/wrapup") as DayWrapup }) { wrapup, _ in
                ScrollView { WrapupContent(wrapup: wrapup) }
                    .id(wrapup.unfinished.map(\.id))
            }
        }
    }

    private func copy() async {
        do {
            let wrapup: DayWrapup = try await session.get("/wrapup")
            Pasteboard.copy(wrapup.markdown)
            session.show(.success, "Copied the wrap-up")
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// The day's done list and the tasks left over (drawn on its own by the snapshot test, since a snapshot does not draw a scroll view).
struct WrapupContent: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var wrapup: DayWrapup
    @State private var chosen: Set<Int>
    @State private var busy = false

    init(wrapup: DayWrapup) {
        self.wrapup = wrapup
        _chosen = State(initialValue: Set(wrapup.unfinished.map(\.id)))
    }

    private var nextLabel: String { Day.label(wrapup.nextDay) }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("\(Day.label(wrapup.day)): \(wrapup.done.count) done, \(wrapup.unfinished.count) still open.")
                .font(Theme.body).foregroundStyle(Theme.secondary).padding(.horizontal, 20).padding(.top, 12)
            if wrapup.done.isEmpty {
                EmptyNote(text: "Nothing finished today yet.")
            } else {
                TaskSections(sections: [TaskSection(title: "Done", tasks: wrapup.done, tint: Theme.success, icon: "circle-check")])
            }
            HStack(spacing: 8) {
                Text("Still open").font(Theme.heading).foregroundStyle(Theme.primary)
                Spacer()
                Button { router.openPlan(kind: "day", date: wrapup.nextDay) } label: {
                    Label(wrapup.nextPlan == nil ? "Plan \(nextLabel)" : "Open \(nextLabel)'s plan", icon: "calendar-clock").labelStyle(.titleAndIcon)
                }
                .buttonStyle(.quiet)
                Button { Task { await carry() } } label: {
                    Label("Carry \(chosen.count) to \(nextLabel)", icon: "calendar-arrow-down").labelStyle(.titleAndIcon)
                }
                .buttonStyle(.prominent).disabled(busy || chosen.isEmpty)
            }
            .padding(.horizontal, 20)
            if wrapup.unfinished.isEmpty {
                EmptyNote(text: "Nothing left over from today. Nice.")
            } else {
                VStack(spacing: 0) {
                    ForEach(wrapup.unfinished) { item in
                        Button { toggle(item.id) } label: {
                            HStack(spacing: 10) {
                                Lucide(chosen.contains(item.id) ? "circle-check" : "circle", size: 16)
                                    .foregroundStyle(chosen.contains(item.id) ? Theme.accent : Theme.tertiary)
                                Text(item.task.title).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(1)
                                Spacer(minLength: 8)
                                Text([item.task.clientName, item.task.projectName].compactMap { $0 }.joined(separator: " / "))
                                    .font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1)
                                Text(item.reasonText).font(Theme.small).foregroundStyle(item.reason == "earlier" ? Theme.danger : Theme.secondary)
                            }
                            .padding(.horizontal, 20).padding(.vertical, 8)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(item.task.title)
                        .accessibilityValue(chosen.contains(item.id) ? "Carry over" : "Leave")
                        Divider().overlay(Theme.divider)
                    }
                }
            }
            Text("Carrying over only changes the day pm keeps for a task. Nothing changes at its source, and events already on your calendar stay as they are.")
                .font(Theme.small).foregroundStyle(Theme.secondary).padding(.horizontal, 20).padding(.bottom, 16)
        }
    }

    private func toggle(_ id: Int) {
        if chosen.contains(id) { chosen.remove(id) } else { chosen.insert(id) }
    }

    private func carry() async {
        busy = true
        defer { busy = false }
        do {
            let result: WrapupCarried = try await session.client().send("POST", "/wrapup/carry", body: WrapupCarry(taskIds: wrapup.unfinished.map(\.id).filter(chosen.contains), to: wrapup.nextDay))
            session.show(.success, "Planned \(result.moved) \(result.moved == 1 ? "task" : "tasks") for \(nextLabel)")
            session.didChangeData()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}
