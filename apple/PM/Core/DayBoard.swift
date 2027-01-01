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

    /// The hours shown: the working day, stretched to hold everything on it.
    static func axis(_ items: [Item], workStart: String, workEnd: String, now: Int?) -> (from: Int, to: Int) {
        let starts = [Clock.minutes(workStart)] + items.map(\.start) + [now].compactMap(\.self)
        let ends = [Clock.minutes(workEnd)] + items.map { max($0.end, $0.start + shortest) } + [now.map { $0 + 30 }].compactMap(\.self)
        let from = (starts.min() ?? 0) / 60 * 60
        let to = min(((ends.max() ?? day) + 59) / 60 * 60, day)
        return (min(from, to - 60), to)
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
