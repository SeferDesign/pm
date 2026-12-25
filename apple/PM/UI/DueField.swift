import SwiftUI
import SeferBrand

struct DueField: View {
    var task: PMTask
    var editable: Bool
    var bordered = true

    /// "today", "tomorrow" or "Dec 23"; nil when there is no due date. A late one is its date alone, shown in red.
    static func value(_ task: PMTask) -> String? {
        guard let due = task.dueDate else { return nil }
        if task.isOverdue { return Day.short(due) }
        let word = Day.relative(due)
        return word == Day.short(due) ? word : word.lowercased()
    }

    private var value: String? { Self.value(task) }
    /// Only lateness is colored: the rest stays in the text color so it is readable on any background.
    private var tint: Color { task.isOverdue ? Theme.danger : Theme.primary }

    var body: some View {
        HStack(spacing: 5) {
            Lucide(task.isOverdue ? "calendar-x" : "calendar", size: 12)
            if let value {
                // In the properties list the row's own name says "Due".
                if bordered && !task.isOverdue { Text("Due").foregroundStyle(Theme.secondary) }
                Text(value).fontWeight(bordered ? .medium : .regular)
            } else {
                Text("Set a due date")
            }
            if editable { Lucide("chevron-down", size: 10).opacity(0.7) }
        }
        .font(Theme.small)
        .foregroundStyle(value == nil ? Theme.secondary : tint)
        .padding(.horizontal, bordered ? 8 : 0).padding(.vertical, bordered ? 4 : 0)
        .overlay { if bordered { RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(task.isOverdue ? Theme.danger.opacity(0.6) : Theme.divider, style: StrokeStyle(lineWidth: 1, dash: value == nil ? [3, 2] : [])) } }
    }
}
