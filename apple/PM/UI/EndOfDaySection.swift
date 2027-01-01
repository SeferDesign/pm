import SwiftUI
import SeferUI
import SeferBrand

/// End of day (SDC-281: it was a page of its own, End of Day): at the bottom of Today, folded until you want it. What got done today, and what is
/// still open from today's plan or due dates, each ticked to be planned for the next working day. The same answer as the web app's section
/// (`GET /wrapup`). Carrying over only changes the day pm keeps for a task: nothing changes at its source or on your calendar.
struct EndOfDaySection: View {
    @Environment(AppSession.self) private var session
    @State private var wrapup: DayWrapup?
    @State private var folded = true
    @Environment(\.brandCalm) private var calm

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                GroupHeader(title: "End of day", icon: "sunset", collapsed: $folded)
                if !folded, wrapup != nil {
                    Button { copy() } label: { Label("Copy", icon: "clipboard").labelStyle(.titleAndIcon) }
                        .buttonStyle(.quiet).padding(.trailing, 14).accessibilityLabel("Copy the end of day as markdown")
                }
            }
            .background(calm ? .clear : Theme.raised)
            .listCard()
            if !folded, let wrapup {
                WrapupContent(wrapup: wrapup).id(wrapup.unfinished.map(\.id))
            }
        }
        .task(id: session.revision) { wrapup = try? await session.get("/wrapup") as DayWrapup }
    }

    private func copy() {
        guard let wrapup else { return }
        Pasteboard.copy(wrapup.markdown)
        session.show(.success, "Copied the wrap-up")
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
                .font(Theme.body).foregroundStyle(Theme.secondary).padding(.horizontal, Theme.listInset).padding(.top, 12)
            if wrapup.done.isEmpty {
                EmptyNote(text: "Nothing finished today yet.")
            } else {
                TaskSections(sections: [TaskSection(title: "Done", tasks: wrapup.done, icon: "circle-check")], selects: false)
            }
            TonightQueueView(candidates: wrapup.unfinished.map(\.task).filter { !($0.projectRepos ?? []).isEmpty && $0.kind != "pr" })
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
            .padding(.horizontal, Theme.listInset)
            if wrapup.unfinished.isEmpty {
                EmptyNote(text: "Nothing left over from today. Nice.")
            } else {
                LazyVStack(spacing: 0) {
                    ForEach(wrapup.unfinished) { item in
                        HStack(spacing: 0) {
                            Button { toggle(item.id) } label: {
                                Lucide(chosen.contains(item.id) ? "circle-check" : "circle", size: 16)
                                    .foregroundStyle(chosen.contains(item.id) ? Theme.accent : Theme.tertiary)
                                    .padding(.leading, 14).padding(.trailing, 2).frame(minHeight: 38)
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Carry \(item.task.title) to \(nextLabel)")
                            .accessibilityValue(chosen.contains(item.id) ? "On" : "Off")
                            TaskRow(task: item.task, isSelected: router.selectedTaskID == item.task.id, note: item.reasonText, noteTint: item.reason == "earlier" ? Theme.danger : Theme.secondary)
                                .onTapGesture { router.select(item.task) }
                                .contextMenu { TaskMenu(task: item.task) }
                        }
                        Hairline()
                    }
                }
                .rowsLeaving(wrapup.unfinished.map(\.id))
                .listCard()
            }
            Text("Only changes the planned day in pm.")
                .font(Theme.small).foregroundStyle(Theme.secondary).padding(.horizontal, Theme.listInset).padding(.bottom, 16)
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
