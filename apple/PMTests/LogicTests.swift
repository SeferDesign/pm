import Foundation
import Testing
import SeferUI
@testable import PM

struct LogicTests {
    @Test func plannerOpensOnTomorrowFromTwoPm() {
        let calendar = Calendar.current
        func at(_ hour: Int) -> Date { calendar.date(from: DateComponents(year: 2026, month: 12, day: 31, hour: hour, minute: 0))! }
        #expect(Day.planning(now: at(9)) == "2026-12-31")
        #expect(Day.planning(now: at(13)) == "2026-12-31")
        #expect(Day.planning(now: at(14)) == "2027-01-01")
        #expect(Day.planning(now: at(23)) == "2027-01-01")
    }

    @Test func aDayIsNotOverdueUntilSixTheNextMorning() {
        let calendar = Calendar.current
        func at(_ hour: Int, _ minute: Int) -> Date { calendar.date(from: DateComponents(year: 2026, month: 12, day: 9, hour: hour, minute: minute))! }
        #expect(Day.lateBefore(now: at(5, 59)) == "2026-12-08")
        #expect(Day.lateBefore(now: at(6, 0)) == "2026-12-09")
        // A day that is not the current one is taken as it is.
        #expect(Day.lateBefore(today: "2026-12-20", now: at(3, 0)) == "2026-12-20")
    }

    @Test func yesterdayIsListedWithTodayUntilSix() {
        let calendar = Calendar.current
        func at(_ hour: Int) -> Date { calendar.date(from: DateComponents(year: 2026, month: 12, day: 9, hour: hour))! }
        #expect(DueGroups.title("2026-12-08", today: "2026-12-09", now: at(1)) == "Today")
        #expect(DueGroups.title("2026-12-07", today: "2026-12-09", now: at(1)) == "Overdue")
        #expect(DueGroups.title("2026-12-08", today: "2026-12-09", now: at(6)) == "Overdue")
    }

    @Test func dayArithmetic() {
        #expect(Day.adding(1, to: "2026-12-31") == "2027-01-01")
        #expect(Day.adding(-1, to: "2026-12-09") == "2026-12-08")
        #expect(Day.monday(of: "2026-12-09") == "2026-12-07")
        #expect(Day.monday(of: "2026-12-07") == "2026-12-07")
        #expect(Day.monday(of: "2026-12-13") == "2026-12-07")
        #expect(Day.label("2026-12-09") == "Wed, Dec 9")
        #expect(Day.relative("2026-12-10", today: "2026-12-09") == "Tomorrow")
        #expect(Day.relative("2026-12-20", today: "2026-12-09") == "Dec 20")
    }

    @Test func thePriorityCanBeChangedOnClickUpLinearAndJiraOnly() throws {
        func task(_ source: String, kind: String? = nil) -> PMTask {
            PMTask(id: 1, title: "Fix", source: source, kind: kind, externalId: "ENG-5", state: "open", focus: false)
        }
        for source in ["clickup", "linear", "jira"] { #expect(task(source).canChangePriority) }
        for source in ["github", "bitbucket", "markdown"] { #expect(!task(source).canChangePriority) }
        #expect(!task("clickup", kind: "pr").canChangePriority)
        // Jira always has a priority, so it has no "None".
        #expect(PriorityChoice.choices(for: task("linear")).map(\.value) == ["urgent", "high", "medium", "low", "none"])
        #expect(PriorityChoice.choices(for: task("jira")).map(\.value) == ["urgent", "high", "medium", "low"])
        #expect(PriorityChoice.choices(for: task("clickup")).map(\.level) == [4, 3, 2, 1, 0])
        let body = try JSONSerialization.jsonObject(with: JSONEncoder().encode(AppSession.changeBody(priority: "high"))) as? [String: Any]
        #expect(body?.keys.sorted() == ["priority"] && body?["priority"] as? String == "high")
    }

    @Test func aTaskCanBeDeletedUnlessItIsAPullRequestOrANote() {
        func task(_ source: String, kind: String? = nil) -> PMTask {
            PMTask(id: 1, title: "Fix", source: source, kind: kind, externalId: "ENG-5", state: "open", focus: false)
        }
        for source in ["github", "clickup", "linear", "jira"] { #expect(task(source).canDelete) }
        #expect(!task("linear", kind: "pr").canDelete)
        #expect(!task("markdown").canDelete)
        // pm only reads Bitbucket: nothing there can be changed, deleted or closed from pm.
        #expect(!task("bitbucket").canDelete && !task("bitbucket", kind: "issue").canChangeStatus && !task("bitbucket", kind: "pr").canChangeDueDate && !task("bitbucket").canEditBody)
        #expect(task("github").canChangeStatus && task("jira").canChangeStatus)
        #expect(task("linear").deleteWarning == "Delete ENG-5 \u{201C}Fix\u{201D} in Linear? It is removed there as well as from pm, and that cannot be undone.")
        #expect(task("jira").deleteWarning.contains("in Jira?"))
        #expect(task("github").deleteWarning == "GitHub cannot delete issues, so ENG-5 \u{201C}Fix\u{201D} will be closed as not planned instead.")
    }

    @Test func syncStatusText() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        #expect(SyncStatus.text(nil, now: now) == "Not synced yet")
        #expect(SyncStatus.text(now.addingTimeInterval(-20), now: now) == "Last synced just now")
        #expect(SyncStatus.text(now.addingTimeInterval(-300), now: now) == "Last synced 5 minutes ago")
    }

    @Test func clock() {
        #expect(Clock.minutes("2026-12-09T09:30") == 570)
        #expect(Clock.text(570) == "09:30")
        #expect(Clock.label("2026-12-09T13:00", locale: Locale(identifier: "en_US")) == "1 PM")
        #expect(Clock.label("2026-12-09T20:50", locale: Locale(identifier: "en_GB")) == "20:50")
        #expect(Clock.label("00:15", locale: Locale(identifier: "en_US")) == "12:15 AM")
        #expect(Clock.localize("It's already 21:47, free until 23:00.", locale: Locale(identifier: "en_US")) == "It's already 9:47 PM, free until 11 PM.")
        #expect(Clock.localize("It's already 9:47 PM.", locale: Locale(identifier: "en_US")) == "It's already 9:47 PM.")
        #expect(Clock.localize("Planned 2026-12-09T09:30, ratio 3:1", locale: Locale(identifier: "en_US")) == "Planned 2026-12-09T09:30, ratio 3:1")
        #expect(Clock.duration(90) == "1h 30m")
        #expect(Clock.duration(45) == "45m")
    }

    @Test func overlappingItemsSitSideBySide() {
        func lanes(_ spans: [(Double, Double)]) -> [String] { Lanes.layout(spans.map { (top: $0.0, bottom: $0.1) }).map { "\($0.lane)/\($0.lanes)" } }
        #expect(lanes([]) == [])
        #expect(lanes([(0, 50), (50, 100)]) == ["0/1", "0/1"])
        #expect(lanes([(0, 60), (30, 90)]) == ["0/2", "1/2"])
        #expect(lanes([(0, 40), (10, 100), (50, 80), (200, 230)]) == ["0/2", "1/2", "0/2", "0/1"])
        #expect(lanes([(30, 90), (0, 60)]) == ["1/2", "0/2"])
    }

    @Test @MainActor func sourceLinksOpenInTheAppWhenItIsInstalled() throws {
        let linear = try #require(URL(string: "https://linear.app/team/issue/SDC-34/open-links?x=1"))
        let clickup = try #require(URL(string: "https://app.clickup.com/t/86abc"))
        let github = try #require(URL(string: "https://github.com/o/r/issues/1"))
        let everything: @MainActor (String) -> Bool = { _ in true }
        let nothing: @MainActor (String) -> Bool = { _ in false }
        #expect(SourceLinks.destination(for: linear, source: "linear", installed: everything).absoluteString == "linear://linear.app/team/issue/SDC-34/open-links?x=1")
        #expect(SourceLinks.destination(for: clickup, source: "clickup", installed: everything).absoluteString == "clickup://app.clickup.com/t/86abc")
        #expect(SourceLinks.destination(for: linear, source: "linear", installed: { $0 == "clickup" }) == linear)
        #expect(SourceLinks.destination(for: linear, source: "linear", installed: nothing) == linear)
        #expect(SourceLinks.destination(for: github, source: "github", installed: everything) == github)
    }

    @Test func connectionURL() {
        #expect(Connection(url: "http://127.0.0.1:9101/", token: "t").apiURL?.absoluteString == "http://127.0.0.1:9101/v1")
        #expect(Connection(url: "https://pm.example.ts.net/api/v1", token: "t").apiURL?.absoluteString == "https://pm.example.ts.net/api/v1")
        #expect(Connection(url: "", token: "t").apiURL == nil)
    }

    @Test func connectionReadsTheCLIConfig() throws {
        let home = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: home.appending(path: ".pm"), withIntermediateDirectories: true)
        try Data(#"{"url":"https://api.pm.localhost","token":"abc"}"#.utf8).write(to: home.appending(path: ".pm/config.json"))
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        let connection = Connection.load(defaults: defaults, home: home)
        #expect(connection.token == "abc")
        #expect(connection.url == Connection.defaultServer, "the pm.localhost address needs a local certificate, so the default server is used")
        defaults.set("http://x:1", forKey: "apiURL")
        #expect(Connection.load(defaults: defaults, home: home).url == "http://x:1")
    }

    @Test func theTestBuildNeverReadsTheCLIConfig() throws {
        let home = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: home.appending(path: ".pm"), withIntermediateDirectories: true)
        try Data(#"{"url":"https://api.example.com","token":"live-token"}"#.utf8).write(to: home.appending(path: ".pm/config.json"))
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        let connection = Connection.load(defaults: defaults, home: home, test: true)
        #expect(connection.url == Connection.defaultURL, "the local stack, whatever server the build offers on sign-in")
        #expect(connection.token == Connection.defaultToken)
        defaults.set("http://127.0.0.1:9301", forKey: "apiURL")
        defaults.set("changed", forKey: "apiToken")
        let saved = Connection.load(defaults: defaults, home: home, test: true)
        #expect(saved.url == "http://127.0.0.1:9301" && saved.token == "changed", "what the test build saves for itself is kept")
        #expect(AppEnvironment.isTest("test") && !AppEnvironment.isTest("") && !AppEnvironment.isTest(nil))
    }

    @Test func aTaskIsFeaturedOnlyWhenSomethingIsDueSoon() {
        func due(_ day: String) -> [PMTask] { [PMTask(id: 1, title: "T", source: "github", state: "open", dueDate: day, focus: false)] }
        // 2026-12-14 is a Monday, 2026-12-13 a Sunday.
        #expect(NextTask.isFeatured(due("2026-12-15"), today: "2026-12-14"))
        #expect(!NextTask.isFeatured(due("2026-12-16"), today: "2026-12-14"))
        #expect(NextTask.isFeatured(due("2026-12-01"), today: "2026-12-14"))
        #expect(NextTask.isFeatured(due("2026-12-01"), today: "2026-12-13"))
        #expect(!NextTask.isFeatured(due("2026-12-14"), today: "2026-12-13"))
        #expect(NextTask.isFeatured(due("2026-12-13"), today: "2026-12-13"))
        #expect(NextTask.isFeatured(due("2026-12-14"), today: "2026-12-13", workdays: [0, 1]))
    }

    @Test func aRepeatingTaskWhoseAgentIsStillToRunIsNotFeatured() {
        var waiting = PMTask(id: 1, title: "T", source: "pm", state: "open", dueDate: "2026-12-14", focus: false)
        waiting.recurring = true
        waiting.dueAgent = DueAgent(type: "research", time: "09:00", pending: true)
        let other = PMTask(id: 2, title: "U", source: "pm", state: "open", dueDate: "2026-12-14", focus: false)
        #expect(NextTask.pick([waiting, other], today: "2026-12-14")?.id == 2)
        #expect(!NextTask.isFeatured([waiting], today: "2026-12-14"))
        var ran = waiting
        ran.dueAgent?.pending = false
        #expect(NextTask.pick([ran], today: "2026-12-14")?.id == 1)
        var started = waiting
        started.threadStatus = "idle"
        #expect(NextTask.pick([started], today: "2026-12-14")?.id == 1)
    }

    @Test func theDayHeadsItsLateTasksAndTheRest() {
        func task(_ id: Int, _ planned: String) -> PMTask { PMTask(id: id, title: "T\(id)", source: "github", state: "open", plannedFor: planned, focus: false) }
        let rows = CombinedDay.rows(day: "2026-12-14", today: "2026-12-14", tasks: [task(1, "2026-12-11"), task(2, "2026-12-14")], events: [], blocks: [])
        #expect(CombinedDay.labels(rows, day: "2026-12-14", today: "2026-12-14") == ["task-1": "Late", "task-2": "Today"])
        #expect(CombinedDay.labels(Array(rows.suffix(1)), day: "2026-12-14", today: "2026-12-14").isEmpty)
    }

    @Test func todayKeepsOverdueTodayAndTomorrow() {
        func task(_ id: Int, due: String?, planned: String? = nil) -> PMTask {
            PMTask(id: id, title: "T\(id)", source: "github", state: "open", dueDate: due, plannedFor: planned, focus: false)
        }
        let tasks = [task(1, due: "2026-12-08"), task(2, due: "2026-12-09"), task(3, due: "2026-12-10"), task(4, due: "2026-12-14"), task(5, due: "2026-12-01", planned: "2026-12-30")]
        let sections = TodayScreen.sections(tasks, today: "2026-12-09")
        #expect(sections.map(\.title) == ["Overdue", "Today", "Tomorrow"])
        #expect(sections.flatMap { $0.tasks.map(\.id) } == [1, 2, 3])
    }

    @Test func importantAndOverdueTasksAreMarked() {
        func task(_ id: Int, due: String? = nil, planned: String? = nil, priority: String? = nil, focus: Bool = false, state: String = "open", hold: String? = nil) -> PMTask {
            PMTask(id: id, title: "T\(id)", source: "linear", state: state, priority: priority, dueDate: due, plannedFor: planned, focus: focus, hold: hold)
        }
        let today = "2026-12-14"
        #expect(task(1, due: "2026-12-10").urgency(today: today) == .overdue)
        #expect(task(2, planned: "2026-12-13", focus: true).urgency(today: today) == .overdue)
        #expect(task(3, due: "2026-12-10", hold: "waiting").urgency(today: today) == nil)
        #expect(task(4, due: "2026-12-10", state: "done").urgency(today: today) == nil)
        #expect(task(5, due: today, priority: "Urgent").urgency(today: today) == .important)
        #expect(task(6, due: today).urgency(today: today) == nil)
        #expect(task(7, priority: "High").importanceLabel == "High priority")
        #expect(task(8, priority: "Urgent", focus: true).importanceLabel == "Focus")
        #expect(task(9, priority: "Low").isImportant == false)
    }

    @Test func aDayListsAllDayEventsThenUntimedTasksThenTheClock() {
        let day = "2026-12-14"
        func task(_ id: Int, due: String? = nil, focus: Bool = false) -> PMTask {
            PMTask(id: id, title: "T\(id)", source: "linear", state: "open", dueDate: due, focus: focus)
        }
        func event(_ key: String, _ start: String, _ end: String, allDay: Bool = false) -> CalendarEvent {
            CalendarEvent(key: key, title: key, allDay: allDay, free: false, days: [day], location: nil, startLocal: "\(day)T\(start)", endLocal: "\(day)T\(end)", calendar: nil, color: nil, videoUrl: nil)
        }
        let entries = DayAgenda.entries(day: day, today: day,
            tasks: [task(1), task(2, focus: true), task(3, due: "2026-12-01"), task(4), task(5)],
            events: [event("lunch", "12:00", "13:00"), event("standup", "09:00", "09:15"), event("offsite", "00:00", "23:59", allDay: true)],
            times: [4: "\(day)T10:00", 5: "\(day)T12:00"])
        let names = entries.map { entry -> String in
            switch entry {
            case .event(let event): event.event.title
            case .task(let task, _): "task\(task.id)"
            }
        }
        #expect(names == ["offsite", "task3", "task2", "task1", "standup", "task4", "lunch", "task5"])
    }

    @Test func aPlanGivesEachOfItsTasksTheTimeOfItsEarliestBlock() throws {
        let json = """
        {"id":1,"kind":"day","start_date":"2026-12-14","end_date":"2026-12-14","status":"proposed","settings":{"work_start":"08:30","work_end":"16:30"},
         "blocks":[{"id":"a","task_id":1,"title":"A","start_local":"2026-12-14T14:00","end_local":"2026-12-14T15:00","minutes":60,"on_calendar":false},
                   {"id":"b","task_id":2,"title":"B","start_local":"2026-12-14T09:30","end_local":"2026-12-14T10:30","minutes":60,"on_calendar":false,"tasks":[{"id":2,"title":"B"},{"id":3,"title":"C"}]},
                   {"id":"c","task_id":1,"title":"A","start_local":"2026-12-14T10:00","end_local":"2026-12-14T11:00","minutes":60,"on_calendar":false}],
         "deferred":[],"days":[],"candidates":[],"problems":[]}
        """
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let plan = try decoder.decode(Plan.self, from: Data(json.utf8))
        #expect(DayAgenda.plannedTimes(plan) == [1: "2026-12-14T10:00", 2: "2026-12-14T09:30", 3: "2026-12-14T09:30"])
        #expect(DayAgenda.plannedTimes(nil).isEmpty)
    }

    @Test func aWaitingTaskLeavesTodayAndTheNextTaskPickAndComesBackAsAFollowUp() {
        func task(_ id: Int, due: String?, follow: String? = nil, hold: String? = nil) -> PMTask {
            PMTask(id: id, title: "T\(id)", source: "github", state: "open", dueDate: due, focus: false, hold: hold, followUpOn: follow)
        }
        let tasks = [task(1, due: "2026-12-08", hold: "waiting"), task(2, due: "2026-12-09", follow: "2026-12-09", hold: "waiting"), task(3, due: "2026-12-10", hold: "in_review"), task(4, due: "2026-12-09")]
        // Today lists what can be worked on; a waiting one is under Waiting however late it is.
        #expect(TodayScreen.sections(tasks, today: "2026-12-09").flatMap { $0.tasks.map(\.id) } == [4, 3])
        #expect(NextTask.pick(tasks, today: "2026-12-09")?.id == 4)
        // Upcoming files a waiting task under its follow-up day, and none without one.
        let byTitle = Dictionary(uniqueKeysWithValues: UpcomingScreen.buckets(tasks, today: "2026-12-09").map { ($0.title, $0.tasks.map(\.id)) })
        #expect(byTitle["Today"] == [2, 4] && byTitle["Overdue"] == [])
        let sections = TodayScreen.waitingSections(tasks, today: "2026-12-09")
        #expect(sections.map(\.title) == ["Follow up", "Waiting"])
        #expect(sections[0].tasks.map(\.id) == [2] && sections[1].tasks.map(\.id) == [1])
    }

    @Test func monthsStepAndLayOutAsSundayFirstWeeks() {
        #expect(Day.addingMonths(1, to: "2026-12") == "2027-01")
        #expect(Day.addingMonths(-1, to: "2026-01") == "2025-12")
        let weeks = Day.monthWeeks("2026-12") // 1 December 2026 is a Tuesday
        #expect(weeks.count == 5)
        #expect(weeks.first?.first == "2026-11-29")
        #expect(weeks.last?.last == "2027-01-02")
        #expect(Day.monthWeeks("2027-02").count == 5) // 1 February 2027 is a Monday, so the first week starts on Sunday 31 January
        #expect(Day.sunday(of: "2026-12-13") == "2026-12-13" && Day.sunday(of: "2026-12-12") == "2026-12-06")
        #expect(Day.monthLabel("2026-12") == "December 2026")
    }

    @Test func upcomingBuckets() {
        func task(_ id: Int, due: String?, planned: String? = nil) -> PMTask {
            PMTask(id: id, title: "T\(id)", source: "github", state: "open", dueDate: due, plannedFor: planned, focus: false)
        }
        let tasks = [task(1, due: "2026-12-08"), task(2, due: "2026-12-09"), task(3, due: "2026-12-10"), task(4, due: "2026-12-11"),
                     task(5, due: "2026-12-14"), task(6, due: "2027-02-01"), task(7, due: "2026-12-30", planned: "2026-12-09"), task(8, due: "2026-12-17")]
        let sections = UpcomingScreen.buckets(tasks, today: "2026-12-09")
        let byTitle = Dictionary(uniqueKeysWithValues: sections.map { ($0.title, $0.tasks.map(\.id)) })
        #expect(byTitle["Overdue"] == [1])
        #expect(byTitle["Today"] == [2, 7])
        #expect(byTitle["Tomorrow"] == [3])
        #expect(byTitle[Day.weekday("2026-12-11")] == [4])
        #expect(byTitle[Day.weekday("2026-12-14")] == [5])
        #expect(byTitle["Next week"] == [8])
        #expect(byTitle["Later"] == [6])
    }
}

@Suite struct AgentLinkTests {
    let web = "https://app.t3.codes/threads/6f9a20c1-env/83c88ff9-thread"

    @Test func aThreadsWebLinkBecomesTheDesktopAppsLink() {
        #expect(AgentLinks.appURL(web)?.absoluteString == "t3code://threads/6f9a20c1-env/83c88ff9-thread")
        #expect(AgentLinks.appURL(web + "/?x=1")?.absoluteString == "t3code://threads/6f9a20c1-env/83c88ff9-thread")
        #expect(AgentLinks.appURL("https://app.t3.codes/settings") == nil)
        #expect(AgentLinks.appURL("https://app.t3.codes/threads/only-one") == nil)
    }
}

@Suite struct CompletedMomentTests {
    @Test func aMomentIsReadWithOrWithoutFractionalSeconds() {
        #expect(ISO8601DateFormatter.moment("2026-12-10T03:04:05.000Z") == ISO8601DateFormatter.moment("2026-12-10T03:04:05Z"))
        #expect(ISO8601DateFormatter.moment("2026-12-10T03:04:05Z") != nil)
        #expect(ISO8601DateFormatter.moment("soon") == nil)
    }
}

@Suite struct TaskLinkTests {
    let web = ["https://pm.example.com"]

    @Test func aLinkToATaskNamesTheTask() {
        #expect(TaskLink.pmTarget(of: "https://pm.example.com/tasks/51", webURLs: web) == .task(51))
        #expect(TaskLink.pmTarget(of: "https://pm.example.com/tasks/51/", webURLs: web) == .task(51))
        #expect(TaskLink.pmTarget(of: "seferpm://task/51", webURLs: []) == .task(51))
        #expect(TaskLink.pmTarget(of: "seferpm://projects/7", webURLs: []) == .project(7))
        #expect(TaskLink.links(in: "see seferpm://tasks/51, then", webURLs: []).map(\.target) == [.task(51)])
    }

    @Test func anAddressInCodeIsNotALink() {
        for code in ["`https://pm.example.com/tasks/51`", "``a ` seferpm://task/51``", "`[one](seferpm://task/51)`"] {
            #expect(TaskLink.links(in: "Try \(code) now", webURLs: web).isEmpty)
            #expect(TaskLink.opening(in: "Try \(code) now", webURLs: web, infos: [:]) == "Try \(code) now")
        }
        // Beside code, after a stray or escaped backtick, or on a later line, a link still counts.
        for text in ["`a` seferpm://task/51", "It`s seferpm://task/51", "\\`seferpm://task/51`", "a ` here\nseferpm://task/51 and ` there",
                     "[`code`](seferpm://task/51)"] {
            #expect(TaskLink.links(in: text, webURLs: web).map(\.target) == [.task(51)], "\(text)")
        }
    }

    @Test @MainActor func aLinkStillBeingReadWhenTheTextChangesIsRead() async {
        var held: CheckedContinuation<Void, Never>?
        let loader = TaskChipLoader { target in
            guard case .task(let id) = target else { return nil }
            if id == 1 { await withCheckedContinuation { held = $0 } }
            return Task.isCancelled ? nil : TaskChipInfo(id: id, title: "Task \(id)")
        }
        let first = Task { await loader.load([.task(1)]) }
        while held == nil { await Task.yield() }
        // As `.task(id:)` does when a reply writes another link.
        first.cancel()
        await loader.load([.task(1), .task(2)])
        held?.resume()
        await first.value
        #expect(loader.tasks.count == 2)
        #expect(loader.missing.isEmpty)
    }

    @Test func anyOfTheAddressesPmIsKnownByCounts() {
        let both = ["http://localhost:9102", "https://pm.example.com"]
        #expect(TaskLink.pmTarget(of: "https://pm.example.com/tasks/51", webURLs: both) == .task(51))
        #expect(TaskLink.pmTarget(of: "http://localhost:9102/tasks/7", webURLs: both) == .task(7))
        #expect(TaskLink.pmTarget(of: "https://elsewhere.example.com/tasks/51", webURLs: both) == nil)
    }

    @Test func otherLinksAreNotTaskLinks() {
        #expect(TaskLink.pmTarget(of: "https://other.example.com/tasks/51", webURLs: web) == nil)
        #expect(TaskLink.pmTarget(of: "https://pm.example.com/tasks/51/edit", webURLs: web) == nil)
        #expect(TaskLink.pmTarget(of: "https://pm.example.com/boards/51", webURLs: web) == nil)
        #expect(TaskLink.pmTarget(of: "https://pm.example.com/tasks/51", webURLs: []) == nil)
        #expect(TaskLink.pmTarget(of: "http://pm.example.com:9102/tasks/51", webURLs: web) == nil)
    }

    @Test func aLineOfOnlyTaskLinksBecomesChips() {
        #expect(TaskLink.onlyTasks(in: "[https://pm.example.com/tasks/51](<https://pm.example.com/tasks/51>)", webURLs: web) == [.task(51)])
        #expect(TaskLink.onlyTasks(in: "https://pm.example.com/tasks/51 https://pm.example.com/tasks/52", webURLs: web) == [.task(51), .task(52)])
        #expect(TaskLink.onlyTasks(in: "See https://pm.example.com/tasks/51", webURLs: web) == nil)
        #expect(TaskLink.onlyTasks(in: "[the ticket](https://example.com/412)", webURLs: web) == nil)
    }

    @Test func aPastedLinkToAnIssueAtItsSourceBecomesAChip() {
        let github = "https://github.com/acme/site/issues/7"
        #expect(TaskLink.onlyTasks(in: github, webURLs: web) == [.source(github)])
        #expect(TaskLink.onlyTasks(in: "[\(github)](<\(github)>)", webURLs: web) == [.source(github)])
        #expect(TaskLink.onlyTasks(in: "https://linear.app/acme/issue/SDC-71/chips https://pm.example.com/tasks/3", webURLs: web) == [.source("https://linear.app/acme/issue/SDC-71/chips"), .task(3)])
        // Other pages of those sites and other sites stay links; and a source link in text is not rewritten.
        #expect(TaskLink.onlyTasks(in: "https://github.com/acme/site", webURLs: web) == nil)
        #expect(TaskLink.onlyTasks(in: "https://example.com/docs", webURLs: web) == nil)
        #expect(TaskLink.opening(in: "See \(github) now", webURLs: web, infos: [:]) == "See \(github) now")
        for link in ["https://app.clickup.com/t/86bd8kfy4", "https://acme.atlassian.net/browse/WEB-3", "https://github.com/acme/site/pull/9"] {
            #expect(TaskLink.looksLikeSourceLink(link), "\(link)")
        }
    }

    @Test func aLinkWrittenDownTheWayAPhoneDoesStillBecomesAChip() {
        let address = "https://pm.example.com/tasks/51"
        for text in ["[\(address)](<\(address)>)", "[\(address)](\(address))", "<\(address)>", address, "  \(address)  "] {
            #expect(TaskLink.onlyTasks(in: text, webURLs: web) == [.task(51)], "\(text)")
        }
        #expect(TaskLink.onlyTasks(in: "- [\(address)](<\(address)>) and <\(address)>", webURLs: web) == nil)
    }

    /// Another system may rewrite a link's words (Linear turns them into the issue's name), so only the address counts.
    @Test func onlyTheAddressOfALinkCounts() {
        let address = "https://pm.example.com/tasks/51"
        let linear = "https://linear.app/acme/issue/SDC-71/rich-chips"
        #expect(TaskLink.onlyTasks(in: "[the fix](<\(address)>)", webURLs: web) == [.task(51)])
        #expect(TaskLink.onlyTasks(in: "[SDC-71 Rich chips for pm tasks in notes](\(linear))", webURLs: web) == [.source(linear)])
        #expect(TaskLink.onlyTasks(in: "[docs](https://example.com/docs)", webURLs: web) == nil)
        // In a line of text a pm link opens in the app, showing the task's name once it is known and its own words until then.
        #expect(TaskLink.opening(in: "See [the fix](\(address))", webURLs: web, infos: [:]) == "See [the fix](seferpm://task/51)")
        #expect(TaskLink.opening(in: "See [the fix](\(address))", webURLs: web, infos: [.task(51): TaskChipInfo(id: 51, title: "Fix the redirect")]) == "See [Fix the redirect](seferpm://task/51)")
    }

    @Test func theWebAddressIsGuessedFromTheAPIWhenTheServerDoesNotSay() {
        #expect(Connection(url: "https://api.pm.example.com", token: "").guessedWebURLs == ["https://pm.example.com", "https://api.pm.example.com"])
        #expect(Connection(url: "https://api.pm.example.com:9543/v1", token: "").guessedWebURLs == ["https://pm.example.com:9543", "https://api.pm.example.com:9543"])
        #expect(Connection(url: "https://pm.example.com", token: "").guessedWebURLs == ["https://pm.example.com"])
        #expect(Connection(url: "http://127.0.0.1:9101", token: "").guessedWebURLs == [])
    }

    @Test func aLinkToAClientOrAProjectNamesIt() {
        #expect(TaskLink.pmTarget(of: "https://pm.example.com/clients/acme-co", webURLs: web) == .client("acme-co"))
        #expect(TaskLink.pmTarget(of: "https://pm.example.com/projects/7", webURLs: web) == .project(7))
        #expect(TaskLink.pmTarget(of: "seferpm://client/acme-co", webURLs: []) == .client("acme-co"))
        #expect(TaskLink.pmTarget(of: "https://pm.example.com/clients/new", webURLs: web) == nil)
        #expect(TaskLink.pmTarget(of: "https://pm.example.com/clients/acme/edit", webURLs: web) == nil)
        #expect(TaskLink.pmTarget(of: "https://other.example.com/clients/acme", webURLs: web) == nil)
        #expect(TaskLink.onlyTasks(in: "https://pm.example.com/clients/acme https://pm.example.com/projects/7", webURLs: web) == [.client("acme"), .project(7)])
        #expect(TaskLink.Target.project(7).webPath == "/projects/7")
    }

    @Test func aLinkInTextOpensItInTheApp() {
        let infos: [TaskLink.Target: TaskChipInfo] = [
            .task(51): TaskChipInfo(id: 51, title: "Fix [the] redirect"),
            .project(7): TaskChipInfo(kind: .project, id: 7, title: "Site", route: "acme/site"),
            .client("acme"): TaskChipInfo(kind: .client, id: 2, title: "Acme", route: "acme")
        ]
        #expect(TaskLink.opening(in: "See https://pm.example.com/tasks/51 now", webURLs: web, infos: infos) == "See [Fix \\[the\\] redirect](seferpm://task/51) now")
        #expect(TaskLink.opening(in: "See [the fix](https://pm.example.com/tasks/51)", webURLs: web, infos: [:]) == "See [the fix](seferpm://task/51)")
        #expect(TaskLink.opening(in: "https://pm.example.com/tasks/9", webURLs: web, infos: [:]) == "[Open](seferpm://task/9)")
        #expect(TaskLink.opening(in: "https://pm.example.com/tasks/9", webURLs: web, infos: [:], except: [.task(9)]) == "https://pm.example.com/tasks/9")
        #expect(TaskLink.opening(in: "[docs](https://example.com/tasks/9)", webURLs: web, infos: [:]) == "[docs](https://example.com/tasks/9)")
        #expect(TaskLink.opening(in: "https://pm.example.com/projects/7", webURLs: web, infos: infos) == "[Site](seferpm://project/acme/site)")
        // A project cannot be opened before it is read (its client and slug are not in the link).
        #expect(TaskLink.opening(in: "https://pm.example.com/projects/7", webURLs: web, infos: [:]) == "https://pm.example.com/projects/7")
    }
}

@Suite struct MarkdownTests {
    @Test func twoSpacesAtALinesEndBreakTheLine() {
        #expect(MarkdownParser.blocks("**From:** Dana  \n**To:** me  \n**Subject:** Hi\nand on") == [.paragraph("**From:** Dana\n**To:** me\n**Subject:** Hi and on")])
        // A comment keeps every line break; code is as it was written.
        #expect(MarkdownParser.blocks("one  \ntwo\nthree\n\n```\na\nb\n```", breaks: true) == [.paragraph("one\ntwo\nthree"), .code("a\nb")])
    }

    @Test func blocks() {
        let blocks = MarkdownParser.blocks("""
        # Title

        Some **bold**
        text.

        - one
          - nested
        - [x] done
        1. first

        ```swift
        let a = 1

        let b = 2
        ```

        > quoted

        | a | b |
        |---|---|
        | 1 | 2 |

        ---
        """)
        #expect(blocks == [
            .heading(level: 1, text: "Title"),
            .paragraph("Some **bold** text."),
            .item(marker: "•", text: "one", indent: 0),
            .item(marker: "•", text: "nested", indent: 1),
            .task(checked: true, text: "done", indent: 0, line: 8),
            .item(marker: "1.", text: "first", indent: 0),
            .code("let a = 1\n\nlet b = 2", language: "swift"),
            .quote("quoted"),
            .table(header: ["a", "b"], aligns: [.leading, .leading], rows: [["1", "2"]]),
            .rule
        ])
    }

    @Test func tables() {
        let source = """
        Before
        | Name | Qty | Note |
        |:-----|----:|:----:|
        | **Ink** | 3 | a \\| b |
        | Paper | 12 |
        | Tape | 1 | x | extra |
        After
        """
        #expect(MarkdownParser.blocks(source) == [
            .paragraph("Before"),
            .table(header: ["Name", "Qty", "Note"], aligns: [.leading, .trailing, .center],
                   rows: [["**Ink**", "3", "a | b"], ["Paper", "12", ""], ["Tape", "1", "x"]]),
            .paragraph("After")
        ])
        // Without the outer pipes, and one that is not a table.
        #expect(MarkdownParser.blocks("a | b\n--|--\n1 | 2") == [.table(header: ["a", "b"], aligns: [.leading, .leading], rows: [["1", "2"]])])
        #expect(MarkdownParser.blocks("a | b\n---\nnot a table") == [.paragraph("a | b"), .rule, .paragraph("not a table")])
        #expect(MarkdownParser.blocks("| a | b |\n|---|\n") == [.paragraph("| a | b | |---|")])
    }

    @Test func alerts() {
        #expect(MarkdownParser.blocks("> [!WARNING]\n> Mind the **gap**\n> second line") == [.alert(kind: "warning", text: "Mind the **gap**\nsecond line")])
        #expect(MarkdownParser.blocks("> [!tip]") == [.alert(kind: "tip", text: "")])
        #expect(MarkdownParser.blocks("> [!INFO]\n> not a kind") == [.quote("[!INFO]\nnot a kind")])
        #expect(MarkdownParser.blocks("> plain") == [.quote("plain")])
    }

    @Test func tickingACheckboxFlipsThatLineOnly() {
        let text = "# Plan\n\n- [ ] one\n  - [x] nested\n1. [ ] numbered\n* plain\n"
        #expect(MarkdownChecklist.toggled(text, line: 3) == "# Plan\n\n- [x] one\n  - [x] nested\n1. [ ] numbered\n* plain\n")
        #expect(MarkdownChecklist.toggled(text, line: 4) == "# Plan\n\n- [ ] one\n  - [ ] nested\n1. [ ] numbered\n* plain\n")
        #expect(MarkdownChecklist.toggled(text, line: 5) == "# Plan\n\n- [ ] one\n  - [x] nested\n1. [x] numbered\n* plain\n")
        #expect(MarkdownChecklist.toggled(MarkdownChecklist.toggled(text, line: 3), line: 3) == text)
        for line in [1, 6, 0, 99] { #expect(MarkdownChecklist.toggled(text, line: line) == text) }
    }

    @Test func aChecklistItemKnowsItsLine() {
        let blocks = MarkdownParser.blocks("Todo\n\n- [ ] a\n- [X] b")
        #expect(blocks == [.paragraph("Todo"), .task(checked: false, text: "a", indent: 0, line: 3), .task(checked: true, text: "b", indent: 0, line: 4)])
    }

    @Test func nestingIsCountedInLevelsWhateverTheIndentIsWrittenWith() {
        let twoSpaces = MarkdownParser.blocks("- a\n  - b\n    - c\n- d")
        let fourSpaces = MarkdownParser.blocks("- a\n    - b\n        - c\n- d")
        let tabs = MarkdownParser.blocks("- a\n\t- b\n\t\t- c\n- d")
        for blocks in [twoSpaces, fourSpaces, tabs] {
            #expect(blocks == [.item(marker: "•", text: "a", indent: 0), .item(marker: "•", text: "b", indent: 1),
                               .item(marker: "•", text: "c", indent: 2), .item(marker: "•", text: "d", indent: 0)])
        }
    }

    @Test func returnInAListItemStartsTheNextOne() {
        #expect(ListContinuation.onEnter(line: "- [ ] one", column: 9) == .next("\n- [ ] "))
        #expect(ListContinuation.onEnter(line: "- [x] done", column: 10) == .next("\n- [ ] "))
        #expect(ListContinuation.onEnter(line: "    - [ ] nested", column: 16) == .next("\n    - [ ] "))
        #expect(ListContinuation.onEnter(line: "- plain", column: 7) == .next("\n- "))
        #expect(ListContinuation.onEnter(line: "2. second", column: 9) == .next("\n3. "))
        #expect(ListContinuation.onEnter(line: "9) [x] ninth", column: 12) == .next("\n10) [ ] "))
        #expect(ListContinuation.onEnter(line: "- [ ] one two", column: 9) == .next("\n- [ ] "))
    }

    @Test func returnOnAnEmptyItemEndsTheList() {
        #expect(ListContinuation.onEnter(line: "- [ ] ", column: 6) == .end)
        #expect(ListContinuation.onEnter(line: "  - [x]", column: 7) == .end)
        #expect(ListContinuation.onEnter(line: "- ", column: 2) == .end)
        #expect(ListContinuation.onEnter(line: "3. ", column: 3) == .end)
    }

    @Test func returnElsewhereIsLeftAlone() {
        #expect(ListContinuation.onEnter(line: "Just text", column: 9) == nil)
        #expect(ListContinuation.onEnter(line: "---", column: 3) == nil)
        #expect(ListContinuation.onEnter(line: "- [ ] one", column: 3) == nil)
        #expect(ListContinuation.onEnter(line: "", column: 0) == nil)
    }
}

@Suite struct RequestURLTests {
    @Test func aProjectAddressKeepsItsEncodedSlash() throws {
        let base = try #require(URL(string: "https://api.example.com/v1"))
        let url = try #require(APIClient.requestURL(base: base, path: "/projects/\(APIClient.segment("acme/site"))"))
        #expect(url.absoluteString == "https://api.example.com/v1/projects/acme%2Fsite")
        #expect(APIClient.segment("a b/c?d") == "a%20b%2Fc%3Fd")
    }

    @Test func ordinaryPathsAndQueriesStillWork() throws {
        let base = try #require(URL(string: "http://127.0.0.1:9101/v1"))
        #expect(APIClient.requestURL(base: base, path: "/tasks/7")?.absoluteString == "http://127.0.0.1:9101/v1/tasks/7")
        let withQuery = try #require(APIClient.requestURL(base: base, path: "/plans", query: ["kind": "day", "date": "2026-12-09"]))
        #expect(withQuery.absoluteString == "http://127.0.0.1:9101/v1/plans?date=2026-12-09&kind=day")
        #expect(APIClient.requestURL(base: base, path: "overview")?.absoluteString == "http://127.0.0.1:9101/v1/overview")
    }

    @Test func anEventIsOverOnlyTodayOnceItsEndHasPassed() {
        func event(allDay: Bool = false, start: String = "2026-12-14T09:00", end: String = "2026-12-14T09:30") -> CalendarEvent {
            CalendarEvent(key: "e", title: "e", allDay: allDay, free: false, days: ["2026-12-14"], location: nil, startLocal: start, endLocal: end, calendar: nil, color: nil, videoUrl: nil)
        }
        #expect(!event().hasEnded(on: "2026-12-14", now: "2026-12-14T09:29"))
        #expect(event().hasEnded(on: "2026-12-14", now: "2026-12-14T09:30"))
        #expect(!event().hasEnded(on: "2026-12-15", now: "2026-12-14T09:30"))
        #expect(!event(allDay: true).hasEnded(on: "2026-12-14", now: "2026-12-14T23:59"))
        #expect(!event(start: "2026-12-14T23:00", end: "2026-12-15T01:00").hasEnded(on: "2026-12-14", now: "2026-12-14T23:30"))
        let date = Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: 14, hour: 9, minute: 5))!
        #expect(Day.nowLocal(now: date) == "2026-12-14T09:05")
    }
}
