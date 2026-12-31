import SwiftUI
import SeferUI
import SeferBrand

/// A month of scheduled tasks and calendar events (what the filter lets through), a day to a cell (the day it is planned for, else its due date), weeks starting on Sunday. A wide
/// window lists the first tasks in each cell; a narrow one (the iPhone) shows a dot for each. The chosen day's tasks are listed
/// below the month, with everything a task row offers.
struct UpcomingCalendar: View {
    var tasks: [PMTask]
    var events: [CalendarEvent] = []
    /// Projects with a target date, shown on the day they are due.
    var targets: [Project] = []
    /// Tasks finished on each past day, by day.
    var completed: [String: [PMTask]] = [:]
    var month: String
    @Binding var selected: String
    var show: UpcomingScreen.Show = .all
    @State private var width: CGFloat = 600
    @Environment(\.brandCalm) private var calm
    /// The Mac's calm month: hairlines only, no card, and the chosen day laid out as a day of the list.
    private var designed: Bool {
        #if os(macOS)
        calm
        #else
        false
        #endif
    }
    private var itemFont: Font { designed ? BrandFont.sized(12) : Theme.tiny }

    private static let weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    private var wide: Bool { width >= 560 }

    var body: some View {
        let byDay = Dictionary(grouping: tasks.filter { $0.scheduledDay != nil }) { String($0.scheduledDay!.prefix(10)) }
        let eventsByDay = Self.eventsByDay(events)
        let targetsByDay = Dictionary(grouping: targets.filter { $0.targetDate != nil }) { $0.targetDate! }
        let today = Day.today()
        ScrollView {
            VStack(spacing: 0) {
                VStack(spacing: 0) {
                    HStack(spacing: 0) {
                        ForEach(Self.weekdays, id: \.self) { name in
                            Text(name).font(designed ? BrandFont.sized(12, weight: .semibold) : Theme.small).foregroundStyle(Theme.secondary)
                                .frame(maxWidth: .infinity, alignment: designed ? .leading : .center).padding(.leading, designed ? 8 : 0).padding(.vertical, designed ? 8 : 6)
                        }
                    }
                    .background(designed ? .clear : Theme.raised)
                    ForEach(Day.monthWeeks(month), id: \.first) { week in
                        Hairline()
                        HStack(spacing: 0) {
                            ForEach(week, id: \.self) { day in
                                cell(day, tasks: byDay[day] ?? [], events: eventsByDay[day] ?? [], targets: targetsByDay[day] ?? [], done: day < today ? completed[day]?.count ?? 0 : 0, today: today)
                                if day != week.last { Hairline() }
                            }
                        }
                    }
                }
                .overlay { if !designed { RoundedRectangle(cornerRadius: Theme.radiusMedium).stroke(Theme.divider) } }
                .clipShape(RoundedRectangle(cornerRadius: designed ? 0 : Theme.radiusMedium))
                // The chosen day below draws the closing line; with nothing on it, the month draws its own.
                .overlay(alignment: .bottom) { if designed && byDay[selected] == nil && eventsByDay[selected] == nil && targetsByDay[selected] == nil { Hairline() } }
                .padding(.horizontal, designed ? 24 : 14).padding(.vertical, designed ? 0 : 14)
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
                VStack(spacing: 0) {
                if designed {
                    // As a day of the list: its name, its tasks, its events. A past day takes no new task, so it is named by its date.
                    let past = selected < today
                    let name = selected == today ? "Today" : selected == Day.adding(1, to: today) ? "Tomorrow" : past ? Day.label(selected) : Day.weekday(selected)
                    TaskSections(sections: [TaskSection(title: name, tasks: byDay[selected] ?? [], day: past ? nil : selected,
                                                        events: eventsByDay[selected] ?? [], targets: targetsByDay[selected] ?? [])],
                                 dated: true, empty: "Nothing is scheduled for \(Day.short(selected)).", selectButton: false)
                    if past, let done = completed[selected], !done.isEmpty {
                        TaskSections(sections: [TaskSection(title: "Completed", tasks: done)], selectButton: false)
                    }
                } else {
                    TaskSections(sections: [TaskSection(title: Day.label(selected) + (selected == today ? " (today)" : ""), tasks: byDay[selected] ?? [],
                                                        events: eventsByDay[selected] ?? [], targets: targetsByDay[selected] ?? [])],
                                 empty: "Nothing is scheduled for \(Day.short(selected)).")
                    // What was finished on a past day, under a heading of its own.
                    if selected < today, let done = completed[selected], !done.isEmpty {
                        TaskSections(sections: [TaskSection(title: "Completed", tasks: done)])
                    }
                }
                }
                .pageColumn(inset: 24)
            }
        }
    }

    /// Events under each day they fall on.
    static func eventsByDay(_ events: [CalendarEvent]) -> [String: [EventEntry]] {
        var days: [String: [EventEntry]] = [:]
        for event in events { for day in event.days { days[day, default: []].append(EventEntry(event: event, day: day)) } }
        return days
    }

    private func cell(_ day: String, tasks list: [PMTask], events eventList: [EventEntry], targets targetList: [Project], done: Int, today: String) -> some View {
        let inMonth = day.hasPrefix(month)
        // A past day is a little greyed (less than a day of another month).
        let past = day < today
        let count = list.count + eventList.count + targetList.count
        return Button { selected = day } label: {
            VStack(alignment: .leading, spacing: 3) {
                Text("\(Int(day.suffix(2)) ?? 0)")
                    .font(designed ? BrandFont.sized(12) : Theme.small).monospacedDigit()
                    .foregroundStyle(day == today ? Theme.onAccent : !inMonth ? Theme.tertiary : past ? Theme.secondary : Theme.primary)
                    .frame(minWidth: 20, minHeight: 20)
                    .background(Circle().fill(day == today ? Theme.accent : .clear))
                if wide {
                    // Projects due come first: a flag in the client's color.
                    ForEach(targetList.prefix(2)) { project in
                        HStack(spacing: 4) {
                            Lucide("flag", size: 8).foregroundStyle(Color(hex: project.clientColor) ?? Theme.accent)
                            Text(project.name).font(itemFont).lineLimit(1).foregroundStyle(Theme.primary)
                        }
                    }
                    // Then events, as an agenda reads: a ring in the calendar's color, and quieter text than a task's.
                    ForEach(eventList.prefix(max(0, 2 - targetList.count))) { entry in
                        HStack(spacing: 4) {
                            Circle().stroke(entry.event.colorValue, lineWidth: 1.5).frame(width: 6, height: 6)
                            Text(entry.event.title).font(itemFont).lineLimit(1).foregroundStyle(Theme.secondary)
                        }
                    }
                    ForEach(list.prefix(max(0, 2 - eventList.count - targetList.count))) { task in
                        HStack(spacing: 4) {
                            Circle().fill(task.clientColorValue).frame(width: 6, height: 6)
                            Text(task.title).font(itemFont).lineLimit(1).foregroundStyle(day < Day.lateBefore(today: today) ? Theme.danger : Theme.primary)
                        }
                    }
                    if count > 2 { Text("+\(count - 2) more").font(itemFont).foregroundStyle(Theme.secondary) }
                    if done > 0 {
                        HStack(spacing: 3) {
                            Lucide("check", size: 10)
                            Text("\(done) \(done == 1 ? "task" : "tasks") completed").font(itemFont).lineLimit(1)
                        }
                        .foregroundStyle(designed ? Theme.tertiary : Theme.success)
                    }
                } else if count > 0 || done > 0 {
                    HStack(spacing: 2) {
                        ForEach(targetList.prefix(4)) { Rectangle().stroke(Color(hex: $0.clientColor) ?? Theme.accent, lineWidth: 1.2).frame(width: 5, height: 5) }
                        ForEach(eventList.prefix(max(0, 4 - targetList.count))) { Circle().stroke($0.event.colorValue, lineWidth: 1.2).frame(width: 5, height: 5) }
                        ForEach(list.prefix(max(0, 4 - eventList.count - targetList.count))) { Circle().fill($0.clientColorValue).frame(width: 5, height: 5) }
                        if done > 0 { HStack(spacing: 1) { Lucide("check", size: 8); Text("\(done)").font(Theme.tiny) }.foregroundStyle(Theme.success) }
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(designed ? 6 : 4)
            .frame(maxWidth: .infinity, minHeight: wide ? (designed ? 92 : 84) : 50, alignment: .topLeading)
            // Calm: no greyed days (their numbers are), and the chosen one is a soft block inside its cell.
            .background {
                if designed {
                    if day == selected { RoundedRectangle(cornerRadius: BrandLayout.radiusMedium).fill(Theme.selected).padding(2) }
                } else {
                    Rectangle().fill(day == selected ? Theme.selected : !inMonth ? Theme.hover : past ? Theme.hover.opacity(0.4) : .clear)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(Day.label(day)), \(count) \(show == .tasks ? (count == 1 ? "task" : "tasks") : show == .events ? (count == 1 ? "event" : "events") : (count == 1 ? "item" : "items"))\(done > 0 ? ", \(done) completed" : "")")
    }
}
