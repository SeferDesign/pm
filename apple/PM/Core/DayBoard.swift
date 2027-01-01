import Foundation

/// `GET /day-timeline`: when the agents worked, who is due to hear from you, and the Tonight queue.
nonisolated struct DayBoardData: Decodable, Sendable {
    var day: String
    /// "2026-12-14T09:30" on today; nil on any other day.
    var now: String?
    var ai: [Bar]
    var others: [Other]
    var tonight: [Run]
    var results: [Run]

    nonisolated struct Bar: Decodable, Sendable {
        var taskId: Int
        var title: String
        var key: String
        var label: String
        /// "running", "waiting", "ran", "failed" or "scheduled".
        var state: String
        var overnight: Bool
        var start: String
        var end: String?
    }

    nonisolated struct Other: Decodable, Sendable, Identifiable {
        var taskId: Int
        var title: String
        var who: String?
        var late: Bool
        var id: Int { taskId }
    }

    nonisolated struct Run: Decodable, Sendable, Identifiable {
        var id: Int
        var taskId: Int
        var title: String
        var status: String
    }
}

/// Where each thing sits on the clock, as the web app's `lib/day-timeline.js`.
nonisolated enum DayBoard {
    static let day = 24 * 60
    /// The least a bar takes, so a two-minute run can still be read and pressed.
    static let shortest = 30

    enum Kind: Sendable {
        case event
        case block(PlanBlock)
        case agent(DayBoardData.Bar)
    }

    struct Item: Identifiable, Sendable {
        var id: String
        var title: String
        /// Minutes into the day.
        var start: Int
        var end: Int
        var kind: Kind
        /// Which of `lanes` side by side it takes.
        var lane = 0
        var lanes = 1
    }

    /// Minutes into `date` of a local time; a time on a later day is its midnight.
    static func minutes(_ text: String, on date: String) -> Int {
        let other = String(text.prefix(10))
        return other > date ? day : other < date ? 0 : Clock.minutes(text)
    }

    /// What of your own time is on the day: busy events and the plan's blocks.
    static func own(_ date: String, events: [CalendarEvent], blocks: [PlanBlock]) -> [Item] {
        events.filter { !$0.allDay && $0.days.contains(date) }.map {
            Item(id: "e\($0.key)", title: $0.title, start: minutes($0.startLocal, on: date), end: minutes($0.endLocal, on: date), kind: .event)
        } + blocks.filter { String($0.startLocal.prefix(10)) == date }.map {
            Item(id: "b\($0.id)", title: $0.title, start: minutes($0.startLocal, on: date), end: minutes($0.endLocal, on: date), kind: .block($0))
        }
    }

    /// The agents' bars: one still going ends now, one not started yet only marks its start.
    static func agents(_ date: String, bars: [DayBoardData.Bar], now: String?) -> [Item] {
        bars.map { bar in
            let start = minutes(bar.start, on: date)
            let end = bar.end.map { minutes($0, on: date) } ?? (bar.state == "running" ? now.map { minutes($0, on: date) } : nil) ?? start
            return Item(id: bar.key, title: bar.title, start: start, end: end, kind: .agent(bar))
        }
    }

    /// The hours shown: the working day, starting earlier only for your own time, and ending late enough for everything on it. What the
    /// agents did before it is listed apart (`cut`), so the night takes no room.
    static func axis(own: [Item], agents: [Item], workStart: String, workEnd: String, now: Int?) -> (from: Int, to: Int) {
        let starts = [Clock.minutes(workStart)] + own.map(\.start)
        let ends = [Clock.minutes(workEnd)] + (own + agents).map { max($0.end, $0.start + shortest) } + [now.map { $0 + 30 }].compactMap(\.self)
        let from = (starts.min() ?? 0) / 60 * 60
        let to = min(((ends.max() ?? day) + 59) / 60 * 60, day)
        return (min(from, to - 60), to)
    }

    /// The agents' items over by `from`, and the rest, one that began before it starting there.
    static func cut(_ agents: [Item], at from: Int) -> (earlier: [Item], later: [Item]) {
        let over = { (item: Item) in item.start < from && item.end <= from }
        let later = agents.filter { !over($0) }.map { item in
            var item = item
            item.start = max(item.start, from)
            return item
        }
        return (agents.filter(over), later)
    }

    /// A line of Overnight.
    struct Night: Identifiable, Sendable {
        var id: String
        var taskId: Int
        var title: String
        /// As a bar's.
        var state: String
        /// A queue's result, read in Needs Me.
        var result: Bool
        var start: Int?
    }

    /// What Overnight lists, a task once: the Tonight queue's results, then the latest of what else the agents did before the hours shown.
    static func overnight(_ results: [DayBoardData.Run], earlier: [Item]) -> [Night] {
        var listed = results.map { Night(id: "r\($0.id)", taskId: $0.taskId, title: $0.title, state: $0.status == "failed" ? "failed" : "ran", result: true) }
        var seen = Set(listed.map(\.taskId))
        var latest: [Night] = []
        for item in earlier.reversed() {
            guard case .agent(let bar) = item.kind, seen.insert(bar.taskId).inserted else { continue }
            latest.append(Night(id: item.id, taskId: bar.taskId, title: item.title, state: bar.state, result: false, start: item.start))
        }
        listed += latest.reversed()
        return listed
    }

    static func placed(_ items: [Item]) -> [Item] {
        let lanes = Lanes.layout(items.map { (top: Double($0.start), bottom: Double(max($0.end, $0.start + shortest))) })
        return items.enumerated().map { index, item in
            var item = item
            item.lane = lanes[index].lane
            item.lanes = lanes[index].lanes
            return item
        }
    }

    static func stateWords(_ state: String) -> String {
        switch state {
        case "running": "Running"
        case "waiting": "Waiting on you"
        case "failed": "Failed"
        case "scheduled": "Starts"
        default: "Ran"
        }
    }
}
