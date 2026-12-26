import SwiftUI
import SeferUI
import SeferBrand

struct BlockRow: View {
    var block: PlanBlock
    var locked: Bool
    var showDay: Bool
    /// The block is over a meeting, outside working hours or on another block: allowed, with a quiet note.
    var note: String? = nil
    /// Setting or clearing the lock saves at once; it is off while another change is under way.
    var lockEnabled = true
    var toggleLock: () -> Void = {}
    var edit: ((inout BlockChange) -> Void) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(block.title).font(Theme.body.weight(.medium)).lineLimit(2)
                    if let reason = block.reason, !reason.isEmpty { Text(Clock.localize(reason)).font(Theme.small).foregroundStyle(Theme.secondary) }
                    if let tasks = block.tasks, !tasks.isEmpty {
                        Text(tasks.map(\.title).joined(separator: ", ")).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(2)
                    }
                }
                Spacer()
                if !locked {
                    HStack(spacing: 0) {
                        Button { toggleLock() } label: {
                            Label(block.pinned == true ? "Locked" : "Lock", icon: block.pinned == true ? "lock" : "lock-open").font(Theme.small.weight(block.pinned == true ? .semibold : .regular))
                                .padding(.horizontal, 8).frame(height: 28).contentShape(Rectangle())
                        }
                            .buttonStyle(.hover).foregroundStyle(block.pinned == true ? Theme.accent : Theme.secondary).disabled(!lockEnabled)
                            .help(block.pinned == true ? "Locked in place. Click to unlock" : "Lock it so Re-run and Ask AI leave it where it is")
                            .accessibilityLabel(block.pinned == true ? "Unlock \(block.title)" : "Lock \(block.title)")
                            .accessibilityAddTraits(block.pinned == true ? .isSelected : [])
                        Button { edit { $0.removed = true } } label: { Lucide("x").frame(width: 28, height: 28).contentShape(Rectangle()) }.buttonStyle(.hover).foregroundStyle(Theme.secondary).help("Remove from the plan")
                            .accessibilityLabel("Remove \(block.title)")
                    }
                }
            }
            if let note {
                Text(note).font(Theme.tiny).foregroundStyle(Theme.inProgress)
            }
            HStack(spacing: 8) {
                if showDay { Text(Day.label(Clock.day(block.startLocal))).font(Theme.small).foregroundStyle(Theme.secondary) }
                if locked {
                    Text("\(Clock.label(block.startLocal))–\(Clock.label(block.endLocal)), \(Clock.duration(block.minutes))").font(Theme.small).foregroundStyle(Theme.secondary)
                } else {
                    DatePicker("", selection: startBinding, displayedComponents: .hourAndMinute).labelsHidden().plannerPickerStyle().frame(width: 100)
                    // The length sits at the right, right-aligned in a space of its own, so "1h" becoming "1h 15m" does not move anything.
                    Spacer(minLength: 0)
                    Stepper(value: minutesBinding, in: 5...480, step: 5) {
                        Text(Clock.duration(block.minutes)).font(Theme.small).monospacedDigit().frame(width: 64 * Theme.scale, alignment: .trailing)
                    }
                    .fixedSize()
                }
            }
        }
        .padding(10)
        .background(Theme.raised, in: RoundedRectangle(cornerRadius: Theme.radiusMedium))
    }

    /// The start time as a `Date` on an arbitrary day, so the time picker can edit it; only the hour and minute are used.
    private var startBinding: Binding<Date> {
        Binding {
            Calendar.current.date(bySettingHour: Clock.minutes(block.startLocal) / 60, minute: Clock.minutes(block.startLocal) % 60, second: 0, of: .now) ?? .now
        } set: { date in
            let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
            edit { $0.start = (parts.hour ?? 0) * 60 + (parts.minute ?? 0) }
        }
    }

    private var minutesBinding: Binding<Int> {
        Binding { block.minutes } set: { value in edit { $0.minutes = value } }
    }
}

private extension View {
    /// A typed-in time field on the Mac; the compact picker on iPhone and iPad.
    @ViewBuilder func plannerPickerStyle() -> some View {
        #if os(macOS)
        datePickerStyle(.field)
        #else
        datePickerStyle(.compact)
        #endif
    }
}
