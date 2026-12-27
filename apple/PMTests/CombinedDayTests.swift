import Testing
@testable import PM

struct CombinedDayTests {
    private let day = "2026-12-14"

    private func task(_ id: Int, due: String? = nil, planned: String? = nil) -> PMTask {
        PMTask(id: id, title: "Task \(id)", source: "linear", state: "open", dueDate: due, plannedFor: planned, focus: false)
    }

    private func event(_ key: String, _ start: String, _ end: String, allDay: Bool = false) -> CalendarEvent {
        CalendarEvent(key: key, title: key, allDay: allDay, free: false, days: [day], location: nil, startLocal: "\(day)T\(start)", endLocal: "\(day)T\(end)", calendar: "Work", color: nil, videoUrl: nil)
    }

    private func block(_ id: String, _ start: String, _ end: String, task: Int? = nil, tasks: [Int] = []) -> PlanBlock {
        PlanBlock(id: id, taskId: task, title: id, startLocal: "\(day)T\(start)", endLocal: "\(day)T\(end)", minutes: 60, reason: nil, onCalendar: false,
                  tasks: tasks.isEmpty ? nil : tasks.map { TaskRef(id: $0, title: "Task \($0)") })
    }

    private func names(_ rows: [CombinedRow]) -> [String] {
        rows.map {
            switch $0 {
            case .event(let entry): "event:\(entry.event.key)"
            case .task(let task): "task:\(task.id)"
            case .slot(let block, let tasks): "block:\(block.id)[\(tasks.map { String($0.id) }.joined(separator: ","))]"
            case .lunch: "lunch"
            case .free(let span): "free:\(Clock.minutes(span.startLocal))-\(Clock.minutes(span.endLocal))"
            }
        }
    }

    @Test func tasksGroupByTheDayTheyAreFor() {
        let today = "2026-12-14"
        let groups: [String] = ["2026-12-13", today, "2026-12-20", "2026-12-21"].map { DueGroups.title($0, today: today) }
        #expect(groups == ["Overdue", "Today", "This week", "Later"])
        #expect(DueGroups.title(nil, today: today) == "Later")
        func task(_ id: Int, priority: String? = nil, state: String = "open") -> PMTask {
            PMTask(id: id, title: "Task \(id)", source: "linear", state: state, priority: priority, plannedFor: today, focus: false)
        }
        let order = DueGroups.groups([task(1, state: "active"), task(2, priority: "urgent")], today: today).flatMap(\.tasks).map(\.id)
        #expect(order == [2, 1])
    }

    @Test func tasksSitBesideTheirBlocksAndEventsFallInTimeOrder() {
        let rows = CombinedDay.rows(day: day, today: day, tasks: [task(1, planned: day), task(2, planned: day), task(3, planned: day), task(4, due: "2026-12-10")],
                                    events: [event("offsite", "00:00", "23:59", allDay: true), event("standup", "09:00", "09:15"), event("sync", "11:30", "12:00")],
                                    blocks: [block("b2", "10:00", "11:00", task: 2), block("b1", "08:30", "09:00", task: 1), block("b3", "13:00", "14:00", tasks: [3, 1])])
        // All-day first, then the task with no block (4), then the clock; task 1 is beside its earliest block only.
        #expect(names(rows) == ["event:offsite", "task:4", "block:b1[1]", "event:standup", "block:b2[2]", "event:sync", "block:b3[3]"])
    }

    @Test func aBlockWithNoTaskInTheListStillHasItsRow() {
        let rows = CombinedDay.rows(day: day, today: day, tasks: [], events: [], blocks: [block("b1", "09:00", "10:00", task: 9)])
        #expect(names(rows) == ["block:b1[]"])
    }

    @Test func anEventAtTheTimeOfABlockComesFirstAndBlocksOnOtherDaysAreLeftOut() {
        var other = block("later", "09:00", "10:00")
        other.startLocal = "2026-12-15T09:00"
        let rows = CombinedDay.rows(day: day, today: day, tasks: [], events: [event("call", "09:00", "09:30")], blocks: [block("b1", "09:00", "10:00"), other])
        #expect(names(rows) == ["event:call", "block:b1[]"])
    }

    @Test func theAssumedLunchSitsInTimeOrderAcrossBothColumns() {
        let span = PlanSpan(startLocal: "\(day)T12:00", endLocal: "\(day)T12:30")
        let rows = CombinedDay.rows(day: day, today: day, tasks: [], events: [], blocks: [block("am", "09:00", "11:30"), block("pm", "13:00", "14:00")], lunch: span)
        #expect(names(rows) == ["block:am[]", "lunch", "block:pm[]"])
    }

    @Test func freeTimeIsWhatTheDayHasLeftBetweenEventsBlocksAndLunch() {
        let busy = event("standup", "09:00", "09:30")
        var allDay = event("offsite", "00:00", "23:59", allDay: true)
        allDay.allDay = true
        var marked = event("hold", "10:00", "11:00")
        marked.free = true
        let lunch = PlanSpan(startLocal: "\(day)T12:00", endLocal: "\(day)T12:30")
        let spans = CombinedDay.freeSpans(day: day, workStart: "09:00", workEnd: "17:00", events: [busy, allDay, marked],
                                          blocks: [block("b", "10:00", "12:00"), block("c", "14:00", "15:50")], lunch: lunch)
        // 9:30-10:00 (30m), 12:30-14:00 (1h30), and 15:50-17:00 (1h10): the all-day event and the one marked Free take no time.
        #expect(spans.map { [Clock.minutes($0.startLocal), Clock.minutes($0.endLocal)] } == [[570, 600], [750, 840], [950, 1020]])
    }

    @Test func freeTimeSkipsWhatIsOverAndAnythingShorterThanTheShortestWorthShowing() {
        let early = block("b", "09:00", "09:50")
        let spans = CombinedDay.freeSpans(day: day, workStart: "09:00", workEnd: "10:00", events: [], blocks: [early], lunch: nil)
        #expect(spans.isEmpty)
        let later = CombinedDay.freeSpans(day: day, workStart: "09:00", workEnd: "17:00", events: [], blocks: [], lunch: nil, after: 15 * 60)
        #expect(later.map { [Clock.minutes($0.startLocal), Clock.minutes($0.endLocal)] } == [[900, 1020]])
    }

    @Test func freeTimeSitsInTimeOrderWithTheRest() {
        let free = [PlanSpan(startLocal: "\(day)T09:30", endLocal: "\(day)T10:00")]
        let rows = CombinedDay.rows(day: day, today: day, tasks: [], events: [event("standup", "09:00", "09:30")], blocks: [block("b", "10:00", "11:00")], free: free)
        #expect(names(rows) == ["event:standup", "free:570-600", "block:b[]"])
    }

    @Test func aBlockSaysWhoseTimeItIsOrItsOwnTitle() {
        func task(_ id: Int, _ client: String?, _ project: String?) -> PMTask {
            PMTask(id: id, title: "Task \(id)", source: "linear", state: "open", focus: false, clientName: client, projectName: project)
        }
        let plain = block("Code Audit", "09:00", "10:00", task: 1)
        #expect(CombinedDay.label(plain, tasks: [task(1, "Rachel Paul", "Meal Plans")]) == "Rachel Paul - Meal Plans")
        #expect(CombinedDay.label(plain, tasks: [task(1, "Rachel Paul", "Meal Plans"), task(2, "Rachel Paul", "Meal Plans")]) == "Rachel Paul - Meal Plans")
        #expect(CombinedDay.label(plain, tasks: [task(1, "Rachel Paul", nil)]) == "Rachel Paul")
        #expect(CombinedDay.label(plain, tasks: [task(1, "Rachel Paul", "Meal Plans"), task(2, "Hooli", "Promo")]) == "Code Audit")
        #expect(CombinedDay.label(plain, tasks: [task(1, nil, nil)]) == "Code Audit")
        #expect(CombinedDay.label(plain, tasks: []) == "Code Audit")
    }

    @Test func aBlockOpensTheProjectItsTasksShare() {
        func task(_ id: Int, project: Int?) -> PMTask {
            PMTask(id: id, title: "Task \(id)", source: "linear", state: "open", focus: false, clientSlug: "rachel-paul", projectId: project, projectSlug: project.map { "project-\($0)" })
        }
        #expect(CombinedDay.projectRoute([task(1, project: 7), task(2, project: 7)]) == "rachel-paul/project-7")
        #expect(CombinedDay.projectRoute([task(1, project: 7), task(2, project: 8)]) == nil)
        #expect(CombinedDay.projectRoute([task(1, project: nil)]) == nil)
        #expect(CombinedDay.projectRoute([]) == nil)
    }

    @Test func noPlanMeansNothingToCombine() {
        #expect(CombinedDay.isPlanned(nil, day: day) == false)
    }
}

struct TodayTitleTests {
    @Test func theTitleIsTheDayWhenItIsNear() {
        let today = "2026-12-14"
        #expect(Day.pageTitle("2026-12-14", today: today) == "Today")
        #expect(Day.pageTitle("2026-12-15", today: today) == "Tomorrow")
        #expect(Day.pageTitle("2026-12-13", today: today) == "Yesterday")
        #expect(Day.pageTitle("2026-12-16", today: today) == Day.label("2026-12-16"))
        #expect(Day.label("2026-12-16") == "Wed, Dec 16")
        #expect(Day.pageTitleDate("2026-12-15", today: today) == "Tue, Dec 15")
        #expect(Day.pageTitleDate("2026-12-16", today: today) == nil)
    }
}

struct EventPlaceTests {
    private func event(location: String?, video: String?) -> CalendarEvent {
        CalendarEvent(key: "e", title: "Sync", allDay: false, free: false, days: ["2026-12-14"], location: location, startLocal: "2026-12-14T09:00", endLocal: "2026-12-14T09:30", calendar: nil, color: nil, videoUrl: video)
    }

    @Test func aLocationThatIsOnlyTheLinkIsNotShownAsAPlace() {
        let link = "https://app.clickup.com/90141390162/chat/r/2kydgxaj-16734/syncup"
        let call = event(location: link, video: link)
        #expect(call.locationText == nil)
        let room = event(location: "205 S Hawthorne", video: "https://meet.google.com/x")
        #expect(room.locationText == "205 S Hawthorne")
        #expect(event(location: "Room 3, https://meet.google.com/abc", video: nil).locationText == "Room 3, https://meet.google.com/abc")
        #expect(event(location: nil, video: nil).locationText == nil)
    }

    @Test @MainActor func calmPlanAddsUpAndLabelsItsHours() {
        func block(_ title: String, _ start: String, _ minutes: Int) -> PlanBlock {
            PlanBlock(id: start, title: title, startLocal: "2026-12-09T\(start)", endLocal: "2026-12-09T\(start)", minutes: minutes, onCalendar: false)
        }
        let totals = PlanBlock.totals([block("Shop", "14:00", 90), block("Booking", "09:30", 60), block("Booking", "11:00", 30)])
        #expect(totals.map(\.title) == ["Booking", "Shop"])
        #expect(totals.map(\.minutes) == [90, 90])
        #expect(DayTimeline.hourLabel(480, first: true) == "8 AM")
        #expect(DayTimeline.hourLabel(720, first: false) == "12 PM")
        #expect(DayTimeline.hourLabel(780, first: false) == "1")
        #expect(DayTimeline.times("2026-12-09T09:30", "2026-12-09T14:05") == "9:30 – 2:05")
    }
}
