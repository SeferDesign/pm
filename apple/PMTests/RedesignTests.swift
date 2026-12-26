import Testing
@testable import PM

/// The logic behind the week's day headers and Today's next-task card.
struct RedesignTests {
    private let day = "2026-12-14"

    private func event(_ start: String, _ end: String, busy: Bool = true, free: Bool = false) -> PlanEvent {
        PlanEvent(id: start, title: start, startLocal: "\(day)T\(start)", endLocal: "\(day)T\(end)", busy: busy, free: free, allDay: false)
    }

    private func block(_ minutes: Int, on: String? = nil) -> PlanBlock {
        PlanBlock(id: "\(minutes)", title: "Work", startLocal: "\(on ?? day)T13:00", endLocal: "\(on ?? day)T14:00", minutes: minutes, onCalendar: false)
    }

    @Test func aDaysLoadIsItsBlocksAgainstTheWorkingDayLessMeetingsAndLunch() {
        // Two meetings that overlap, one marked Free, one that runs past the end of the day.
        let plan = PlanDay(day: day, events: [event("09:00", "10:00"), event("09:30", "10:30"), event("11:00", "12:00", free: true), event("16:30", "18:00")],
                           lunch: PlanSpan(startLocal: "\(day)T12:00", endLocal: "\(day)T12:30"))
        let load = PlanLoad.of(plan, blocks: [block(60), block(30), block(45, on: "2026-12-15")], workStart: "09:00", workEnd: "17:00")
        #expect(load.planned == 90)
        #expect(load.available == 480 - 90 - 30 - 30)
        #expect(load.free == 240 && !load.over)
    }

    @Test func moreThanTheDayHoldsIsOver() {
        let load = PlanLoad.of(PlanDay(day: day, events: []), blocks: [block(120)], workStart: "09:00", workEnd: "10:00")
        #expect(load.over && load.free == 0 && load.share == 1)
    }

    @Test func theCardsLineIsTheDescriptionsFirstLineOfWords() {
        var task = PMTask(id: 1, title: "One", source: "github", state: "open", focus: false)
        task.body = "![shot](https://example.com/a.png)\n\n---\n## Fix the **cart** on [mobile](https://example.com)\nMore."
        #expect(NextTaskCard.context(task) == "Fix the cart on mobile")
        task.body = nil
        #expect(NextTaskCard.context(task) == nil)
    }
}
