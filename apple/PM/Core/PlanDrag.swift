import Foundation

/// Dragging a block on the plan's calendar: where it lands, and whether the plan can keep it there. The same rules as the web app
/// (`web/lib/plan.js`) and the API, which checks them again when the plan is saved.
nonisolated enum PlanDrag {
    /// A dragged block snaps to this many minutes.
    static let step = 5

    /// Where a block that starts at `start` (minutes into the day) lands when dragged `delta` minutes: snapped, and kept between `from` and `to` so its end stays in view.
    static func start(_ start: Int, moved delta: Double, minutes: Int, from: Int = 0, to: Int = 24 * 60) -> Int {
        let snapped = Int(((Double(start) + delta) / Double(step)).rounded()) * step
        return min(max(snapped, from), max(to - minutes, from))
    }

    /// Whether `block` can start at `start` (minutes into its day): wholly inside one of the day's free stretches and clear of the day's other blocks.
    static func canPlace(_ block: PlanBlock, at start: Int, among blocks: [PlanBlock], free: [PlanSpan]) -> Bool {
        let end = start + block.minutes
        let day = Clock.day(block.startLocal)
        func edge(_ local: String) -> Int { Clock.day(local) > day ? 24 * 60 : Clock.minutes(local) }
        let inFree = free.contains { Clock.day($0.startLocal) == day && Clock.minutes($0.startLocal) <= start && edge($0.endLocal) >= end }
        let clear = !blocks.contains { other in
            other.id != block.id && Clock.day(other.startLocal) == day && start < edge(other.endLocal) && end > Clock.minutes(other.startLocal)
        }
        return inFree && clear
    }
}
