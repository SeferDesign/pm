import SDCPower
import SwiftUI
import SeferUI
import SeferBrand

/// A month to choose the day (or week) to plan from: the chosen day, or the Monday-to-Sunday days of its week, in the accent color; today
/// ringed; days of the neighbouring months dimmed. The same seven columns at any width.
struct MiniCalendar: View {
    @Binding var selected: String
    /// Choosing a day chooses its whole week (Monday to Sunday).
    var week = false
    @State private var month: String

    private static let weekdays = ["S", "M", "T", "W", "T", "F", "S"]

    init(selected: Binding<String>, week: Bool = false) {
        _selected = selected
        self.week = week
        _month = State(initialValue: String(selected.wrappedValue.prefix(7)))
    }

    var body: some View {
        let today = Day.today()
        let chosen = week ? Set((0..<7).map { Day.adding($0, to: Day.monday(of: selected)) }) : [selected]
        VStack(spacing: 4) {
            HStack(spacing: 4) {
                Text(Day.monthLabel(month)).font(Theme.heading)
                Spacer()
                Button { month = Day.addingMonths(-1, to: month) } label: { Lucide("chevron-left").frame(width: 28, height: 28).contentShape(Rectangle()) }
                    .buttonStyle(.hoverIcon).foregroundStyle(Theme.secondary).accessibilityLabel("Previous month")
                Button { month = Day.addingMonths(1, to: month) } label: { Lucide("chevron-right").frame(width: 28, height: 28).contentShape(Rectangle()) }
                    .buttonStyle(.hoverIcon).foregroundStyle(Theme.secondary).accessibilityLabel("Next month")
            }
            HStack(spacing: 0) {
                ForEach(Array(Self.weekdays.enumerated()), id: \.offset) { _, name in
                    Text(name).font(Theme.tiny).foregroundStyle(Theme.tertiary).frame(maxWidth: .infinity)
                }
            }
            ForEach(Day.monthWeeks(month), id: \.first) { days in
                HStack(spacing: 0) {
                    ForEach(days, id: \.self) { day in cell(day, chosen: chosen.contains(day), today: today) }
                }
            }
        }
        .frame(maxWidth: 320)
        .frame(maxWidth: .infinity)
        .onChange(of: selected) { _, day in if !day.hasPrefix(month) { month = String(day.prefix(7)) } }
    }

    private func cell(_ day: String, chosen: Bool, today: String) -> some View {
        let dimmed = !day.hasPrefix(month)
        return Button { selected = week ? Day.monday(of: day) : day } label: {
            Text("\(Int(day.suffix(2)) ?? 0)")
                .font(Theme.small).monospacedDigit()
                .foregroundStyle(chosen ? Theme.onAccent : dimmed ? Theme.tertiary : day < today ? Theme.secondary : Theme.primary)
                .frame(maxWidth: .infinity, minHeight: Theme.scale > 1 ? 38 : 30)
                .background {
                    // A week is Monday to Sunday (as plans count it), so on a grid that starts on Sunday it can run over into the next row.
                    if chosen { (week ? AnyShape(RoundedRectangle(cornerRadius: Theme.radiusMedium)) : AnyShape(Circle())).fill(Theme.accent).padding(2) }
                    else if day == today && !chosen { Circle().strokeBorder(Theme.accent, lineWidth: 1.5).padding(2) }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Day.label(day) + (day == today ? ", today" : ""))
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }
}
