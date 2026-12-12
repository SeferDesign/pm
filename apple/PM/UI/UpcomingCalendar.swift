import SwiftUI

/// A month of scheduled tasks, a day to a cell (the day it is planned for, else its due date), weeks starting on Monday. A wide
/// window lists the first tasks in each cell; a narrow one (the iPhone) shows a dot for each. The chosen day's tasks are listed
/// below the month, with everything a task row offers.
struct UpcomingCalendar: View {
    var tasks: [PMTask]
    var month: String
    @Binding var selected: String
    @State private var width: CGFloat = 600

    private static let weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    private var wide: Bool { width >= 560 }

    var body: some View {
        let byDay = Dictionary(grouping: tasks.filter { $0.scheduledDay != nil }) { String($0.scheduledDay!.prefix(10)) }
        let today = Day.today()
        ScrollView {
            VStack(spacing: 0) {
                VStack(spacing: 0) {
                    HStack(spacing: 0) {
                        ForEach(Self.weekdays, id: \.self) { name in
                            Text(name).font(Theme.small).foregroundStyle(Theme.secondary).frame(maxWidth: .infinity).padding(.vertical, 6)
                        }
                    }
                    .background(Theme.raised)
                    ForEach(Day.monthWeeks(month), id: \.first) { week in
                        Divider().overlay(Theme.divider)
                        HStack(spacing: 0) {
                            ForEach(week, id: \.self) { day in
                                cell(day, tasks: byDay[day] ?? [], today: today)
                                if day != week.last { Divider().overlay(Theme.divider) }
                            }
                        }
                    }
                }
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(Theme.divider))
                .clipShape(RoundedRectangle(cornerRadius: 8))
                .padding(14)
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
                TaskSections(sections: [TaskSection(title: Day.label(selected) + (selected == today ? " (today)" : ""), tasks: byDay[selected] ?? [], tint: selected < today ? Theme.danger : Theme.secondary)],
                             empty: "Nothing is scheduled for \(Day.short(selected)).")
            }
        }
    }

    private func cell(_ day: String, tasks list: [PMTask], today: String) -> some View {
        let inMonth = day.hasPrefix(month)
        return Button { selected = day } label: {
            VStack(alignment: .leading, spacing: 3) {
                Text("\(Int(day.suffix(2)) ?? 0)")
                    .font(Theme.small).monospacedDigit()
                    .foregroundStyle(day == today ? Theme.onAccent : inMonth ? Theme.primary : Theme.tertiary)
                    .frame(minWidth: 20, minHeight: 20)
                    .background(Circle().fill(day == today ? Theme.accent : .clear))
                if wide {
                    ForEach(list.prefix(2)) { task in
                        HStack(spacing: 4) {
                            Circle().fill(task.clientColorValue).frame(width: 6, height: 6)
                            Text(task.title).font(Theme.tiny).lineLimit(1).foregroundStyle(day < today ? Theme.danger : Theme.primary)
                        }
                    }
                    if list.count > 2 { Text("+\(list.count - 2) more").font(Theme.tiny).foregroundStyle(Theme.secondary) }
                } else if !list.isEmpty {
                    HStack(spacing: 2) { ForEach(list.prefix(4)) { Circle().fill($0.clientColorValue).frame(width: 5, height: 5) } }
                }
                Spacer(minLength: 0)
            }
            .padding(4)
            .frame(maxWidth: .infinity, minHeight: wide ? 84 : 50, alignment: .topLeading)
            .background(day == selected ? Theme.selected : inMonth ? .clear : Theme.hover)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(Day.label(day)), \(list.count) \(list.count == 1 ? "task" : "tasks")")
    }
}
