import SwiftUI

/// A small row of size pills (XS, S, M, L, XL), none chosen to start with: a task's estimate, as the planner books it. Choosing the pill that
/// is chosen already takes the estimate back. `minutes` is the estimate (a length that is no size leaves every pill off); `onChange` gets
/// the new minutes, or nil for none.
struct EstimatePills: View {
    var minutes: Int?
    var onChange: (Int?) -> Void

    var body: some View {
        HStack(spacing: 4) {
            ForEach(EstimateSize.allCases, id: \.self) { size in
                EstimatePill(size: size, on: minutes == size.minutes) { onChange(minutes == size.minutes ? nil : size.minutes) }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Estimate")
    }
}

private struct EstimatePill: View {
    var size: EstimateSize
    var on: Bool
    var action: () -> Void
    @Environment(\.isEnabled) private var enabled
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            Text(size.title).font(Theme.small.weight(.medium))
                .foregroundStyle(on ? Theme.accent : Theme.secondary)
                .frame(minWidth: 18).padding(.horizontal, 6).frame(minHeight: 22)
                .background(hovering ? Theme.selected : on ? Theme.accent.opacity(0.12) : Theme.hover, in: Capsule())
                .overlay(Capsule().strokeBorder(on ? Theme.accent.opacity(0.45) : Theme.divider, lineWidth: 1))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .opacity(enabled ? 1 : 0.4)
        .help(on ? "\(size.title), \(Clock.duration(size.minutes)). Choose it again to clear" : "\(size.title): \(Clock.duration(size.minutes))")
        .accessibilityLabel("\(size.title), \(Clock.duration(size.minutes))")
        .accessibilityValue(on ? "On" : "Off")
        .accessibilityAddTraits(.isToggle)
    }
}

/// A task's own page: the pills, and after them the length when it is no size (the planner's own, or the source's, which is said). Only in pm.
struct EstimateField: View {
    @Environment(AppSession.self) private var session
    var task: PMTask

    var body: some View {
        HStack(spacing: 8) {
            EstimatePills(minutes: task.estimateMinutes) { minutes in
                Task { _ = await session.update(task, estimateMinutes: .some(minutes)) }
            }
            if let shown = task.shownEstimate, EstimateSize.of(task.estimateMinutes) == nil {
                Text(task.estimateMinutes == nil ? "\(Clock.duration(shown)) · source" : Clock.duration(shown))
                    .help(task.estimateMinutes == nil ? "Estimated at its source" : "Expected to take \(Clock.duration(shown))")
            }
        }
    }
}
