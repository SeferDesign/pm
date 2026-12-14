import Foundation
import Testing
@testable import PM

struct PlanDragTests {
    private func block(_ id: String, _ start: String, minutes: Int = 60) -> PlanBlock {
        let day = "2026-12-09"
        return PlanBlock(id: id, taskId: 1, title: id, startLocal: "\(day)T\(start)", endLocal: "\(day)T\(Clock.text(Clock.minutes(start) + minutes))", minutes: minutes, reason: nil, onCalendar: false)
    }

    @Test func aDraggedBlockSnapsToFiveMinutesAndStaysInTheDayOnView() {
        #expect(PlanDrag.start(540, moved: 17, minutes: 60) == 555)
        #expect(PlanDrag.start(540, moved: -1000, minutes: 60, from: 480, to: 1080) == 480)
        #expect(PlanDrag.start(540, moved: 1000, minutes: 60, from: 480, to: 1080) == 1020)
    }

    @Test func draggingABlocksTopOrBottomEdgeChangesWhenItStartsOrHowLongItIsKeepingTheOtherEdge() {
        func edge(_ side: PlanDrag.Edge, _ delta: Double) -> [Int] {
            let result = PlanDrag.resized(start: 540, minutes: 60, edge: side, moved: delta, from: 480, to: 1020)
            return [result.start, result.minutes]
        }
        #expect([edge(.top, -22), edge(.top, 20), edge(.bottom, 17), edge(.bottom, -20)] == [[520, 80], [560, 40], [540, 75], [540, 40]])
        // Never shorter than five minutes (the other edge stays), longer than eight hours, or out of the day on view.
        #expect([edge(.top, 500), edge(.bottom, -500), edge(.top, -500), edge(.bottom, 900)] == [[595, 5], [540, 5], [480, 120], [540, 480]])
    }

    @Test func aBlockCanGoAnywhereButIsFlaggedOutsideFreeTimeOrOnAnotherBlockAndRefusedPastMidnight() {
        let free = [PlanSpan(startLocal: "2026-12-09T08:30", endLocal: "2026-12-09T10:00"), PlanSpan(startLocal: "2026-12-09T11:00", endLocal: "2026-12-09T16:30")]
        let mine = block("a", "09:00")
        let other = block("b", "13:00")
        func place(_ start: Int) -> PlanDrag.Placement { PlanDrag.placement(mine, at: start, among: [mine, other], free: free) }
        #expect([510, 540, 660, 840, 930].map(place) == Array(repeating: .ok, count: 5))
        // Over the meeting, or past the end of free time: allowed, and flagged. On another block: allowed, and flagged. Past midnight: blocked.
        #expect([570, 600, 931, 300].map(place) == Array(repeating: .busy, count: 4))
        #expect([780, 750].map(place) == Array(repeating: .overlap, count: 2))
        #expect([1400].map(place) == [.blocked])
    }

    @Test func aLockComesBackFromThePlanAndGoesBackWithTheEdit() throws {
        let json = """
        {"id":1,"kind":"day","start_date":"2026-12-14","end_date":"2026-12-14","status":"proposed","settings":{"work_start":"08:30","work_end":"16:30"},
         "blocks":[{"id":"a","task_id":1,"title":"A","start_local":"2026-12-14T14:00","end_local":"2026-12-14T15:00","minutes":60,"on_calendar":false,"pinned":true},
                   {"id":"b","task_id":2,"title":"B","start_local":"2026-12-14T09:30","end_local":"2026-12-14T10:30","minutes":60,"on_calendar":false}],
         "deferred":[],"days":[{"day":"2026-12-14","events":[],"free":[{"start":"x","start_local":"2026-12-14T08:30","end":"y","end_local":"2026-12-14T16:30"}]}],"candidates":[],"problems":[]}
        """
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let plan = try decoder.decode(Plan.self, from: Data(json.utf8))
        #expect(plan.blocks.map(\.pinned) == [true, nil])
        #expect(plan.days[0].free?.map(\.startLocal) == ["2026-12-14T08:30"])
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        let sent = String(decoding: try encoder.encode(BlockEdit(id: "a", taskId: 1, startLocal: "x", endLocal: "y", reason: nil, pinned: true)), as: UTF8.self)
        #expect(sent.contains("\"pinned\":true"))
    }
}

struct TodayScheduleTests {
    private func event(_ title: String, _ start: String, _ end: String, allDay: Bool = false, days: [String] = ["2026-12-14"]) throws -> CalendarEvent {
        let json = """
        {"key":"\(title)@\(start)","title":"\(title)","all_day":\(allDay),"days":[\(days.map { "\"\($0)\"" }.joined(separator: ","))],"start_local":"\(start)","end_local":"\(end)"}
        """
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(CalendarEvent.self, from: Data(json.utf8))
    }

    private func block(_ title: String, _ start: String) -> PlanBlock {
        PlanBlock(id: title, taskId: 1, title: title, startLocal: "2026-12-14T\(start)", endLocal: "2026-12-14T\(Clock.text(Clock.minutes(start) + 60))", minutes: 60, reason: nil, onCalendar: false)
    }

    @Test func theSidebarListsBlocksAndCalendarEventsTogetherByTime() throws {
        let events = [
            try event("Standup", "2026-12-14T09:00", "2026-12-14T09:15"),
            try event("Offsite", "2026-12-14", "2026-12-14", allDay: true),
            try event("Overnight", "2026-12-13T22:00", "2026-12-14T02:00"),
            try event("Next week", "2026-12-21T10:00", "2026-12-21T11:00", days: ["2026-12-21"]),
            try event("Call", "2026-12-14T11:00", "2026-12-14T12:00")
        ]
        let rows = TodaySchedule.rows(blocks: [block("Write copy", "11:00"), block("Fix footer", "09:30")], events: events, day: "2026-12-14")
        // All-day first, then by time (an event that began yesterday counts from midnight); at the same minute an event comes before a block; another day's event is left out.
        #expect(rows.map(\.id) == ["event-Offsite@2026-12-14", "event-Overnight@2026-12-13T22:00", "event-Standup@2026-12-14T09:00", "block-Fix footer", "event-Call@2026-12-14T11:00", "block-Write copy"])
        let locale = Locale(identifier: "en_US")
        #expect(TodaySchedule.label(events[0], day: "2026-12-14", locale: locale) == "9 AM")
        #expect(TodaySchedule.label(events[1], day: "2026-12-14", locale: locale) == "All day")
        #expect(TodaySchedule.label(events[2], day: "2026-12-14", locale: locale) == "Until 2 AM")
    }
}
