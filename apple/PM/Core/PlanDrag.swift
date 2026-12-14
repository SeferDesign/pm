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

    /// The shortest and longest a block can be made by dragging its edge (the minutes stepper allows the same).
    static let shortest = 5
    static let longest = 480

    enum Edge { case top, bottom }

    /// A block of `minutes` starting at `start` with its top or bottom edge dragged `delta` minutes: the other edge stays where it is, the dragged one
    /// snaps to `step` and stays between `from` and `to` and between `shortest` and `longest` minutes long.
    static func resized(start: Int, minutes: Int, edge: Edge, moved delta: Double, from: Int = 0, to: Int = 24 * 60) -> (start: Int, minutes: Int) {
        let end = start + minutes
        func snap(_ value: Double) -> Int { Int((value / Double(step)).rounded()) * step }
        switch edge {
        case .top:
            let at = min(max(snap(Double(start) + delta), from, end - longest), end - shortest)
            return (at, end - at)
        case .bottom:
            let to = max(min(snap(Double(end) + delta), to, start + longest), start + shortest)
            return (start, to - start)
        }
    }

    /// How a block fares when it starts at a time.
    enum Placement { case ok, busy, overlap, blocked }

    /// How `block` fares starting at `start` (minutes into its day): `blocked` if it would run past the end of the day (the one thing refused),
    /// `overlap` if it sits on another of the day's blocks, `busy` if it is not wholly inside one of the day's free stretches (on a meeting, say, or
    /// outside working hours), else `ok`. Overlap and busy are allowed: the screen only warns.
    static func placement(_ block: PlanBlock, at start: Int, among blocks: [PlanBlock], free: [PlanSpan]) -> Placement {
        let end = start + block.minutes
        let day = Clock.day(block.startLocal)
        func edge(_ local: String) -> Int { Clock.day(local) > day ? 24 * 60 : Clock.minutes(local) }
        if end > 24 * 60 { return .blocked }
        let stacked = blocks.contains { other in
            other.id != block.id && Clock.day(other.startLocal) == day && start < edge(other.endLocal) && end > Clock.minutes(other.startLocal)
        }
        if stacked { return .overlap }
        return free.contains { Clock.day($0.startLocal) == day && Clock.minutes($0.startLocal) <= start && edge($0.endLocal) >= end } ? .ok : .busy
    }
}
