import Foundation
import Testing
@testable import PM

@Suite struct StartOfWeekTests {
    /// What GET /workflows/start-of-week answers (the demo's week of 21 Dec, trimmed to two days).
    static let sample = ##"{"week":{"start":"2026-12-21","end":"2026-12-27"},"today":"2026-12-17","zone":"UTC","days":[{"day":"2026-12-21","working":true,"past":false,"events":1,"due":0,"planned_minutes":0,"capacity_minutes":360,"overbooked":false,"message":null},{"day":"2026-12-22","working":true,"past":false,"events":1,"due":0,"planned_minutes":90,"capacity_minutes":360,"overbooked":false,"message":null}],"events":[],"problems":[],"due":[{"project_name":"Site Rebuild","client_name":"Acme Co","client_slug":"acme","project_repos":[],"project_repo_path":null,"project_assigned_only":true,"id":1,"focus":false,"children_done":null,"children_total":null,"client_id":1,"project_id":1,"source":"linear","scope":"s1","external_id":"T-1","seen_at":"z","status":"Todo","kind":"issue","state":"open","title":"Finalize homepage copy","due_date":"2026-12-23","planned_for":"2026-12-23","estimate_minutes":240,"external_key":"1f8a8f49f315cf335bceccc7a244cb2c270aeec544635c869e9eac460fe5c1ab","parent_id":null,"parent_title":null,"subtask_count":0,"pr_count":0,"pr_url":null,"thread_status":null,"thread_link":null,"thread_reason":null,"thread_since":null,"pr_status":null,"completed_at":null,"vanished":false,"hold":null,"hold_note":null,"hold_since":null,"follow_up_on":null,"snoozed":false,"author":null,"comment_count":null,"last_comment_at":null,"last_comment_by":null,"last_comment_mine":false,"new_reply":false}],"overdue":[{"project_name":"Site Rebuild","client_name":"Acme Co","client_slug":"acme","project_repos":[],"project_repo_path":null,"project_assigned_only":true,"id":4,"focus":false,"children_done":null,"children_total":null,"client_id":1,"project_id":1,"source":"linear","scope":"s1","external_id":"T-4","seen_at":"z","status":"Todo","kind":"issue","state":"open","title":"Send revised quote","due_date":"2026-12-18","external_key":"0c8988d84f3c8d0941d911e7e56c53f51c53fff6e67953603d675452177c1e79","parent_id":null,"parent_title":null,"subtask_count":0,"pr_count":0,"pr_url":null,"thread_status":null,"thread_link":null,"thread_reason":null,"thread_since":null,"pr_status":null,"planned_for":null,"completed_at":null,"vanished":false,"hold":null,"hold_note":null,"hold_since":null,"follow_up_on":null,"snoozed":false,"author":null,"comment_count":null,"last_comment_at":null,"last_comment_by":null,"last_comment_mine":false,"new_reply":false}],"follow_ups":[{"project_name":"Mobile App","client_name":"Globex","client_slug":"globex","project_repos":[],"project_repo_path":null,"project_assigned_only":true,"id":9,"focus":false,"children_done":null,"children_total":null,"client_id":2,"project_id":2,"source":"linear","scope":"s2","external_id":"T-9","seen_at":"z","status":"Todo","kind":"issue","state":"open","title":"Reply from Sam about the API keys","hold":"waiting","hold_note":"Sam Patel","hold_since":"2026-12-12T09:00:00Z","follow_up_on":"2026-12-19","external_key":"199f2cb85ac1b21a1bfde6f44f5783899f3dbb6a8cad670016858cb961820b2a","parent_id":null,"parent_title":null,"subtask_count":0,"pr_count":0,"pr_url":null,"thread_status":null,"thread_link":null,"thread_reason":null,"thread_since":null,"pr_status":null,"planned_for":null,"completed_at":null,"vanished":false,"snoozed":false,"author":null,"comment_count":null,"last_comment_at":null,"last_comment_by":null,"last_comment_mine":false,"new_reply":false,"why":"follow_up"}],"waiting":[],"no_due_date":[{"project_name":"Site Rebuild","client_name":"Acme Co","client_slug":"acme","project_repos":[],"project_repo_path":null,"project_assigned_only":true,"id":3,"focus":false,"children_done":null,"children_total":null,"client_id":1,"project_id":1,"source":"linear","scope":"s1","external_id":"T-3","seen_at":"z","status":"Todo","kind":"issue","state":"open","title":"Migrate blog posts","planned_for":"2026-12-23","estimate_minutes":150,"external_key":"7e52088374d9d4d9d6274841cfc2b1c68e1039a10fc5d347bd3cd6780a3fc080","parent_id":null,"parent_title":null,"subtask_count":0,"pr_count":0,"pr_url":null,"thread_status":null,"thread_link":null,"thread_reason":null,"thread_since":null,"pr_status":null,"completed_at":null,"vanished":false,"hold":null,"hold_note":null,"hold_since":null,"follow_up_on":null,"snoozed":false,"author":null,"comment_count":null,"last_comment_at":null,"last_comment_by":null,"last_comment_mine":false,"new_reply":false}],"capacity":{"warnings":[{"kind":"day","day":"2026-12-23","week_start":"2026-12-21","message":"Wednesday has 9h 30m planned in a 6h day, and 4 tasks are due that week.","suggestion":"Push 1 task (2h 30m) to Dec 24.","planned_minutes":570,"capacity_minutes":360,"over_minutes":210,"due_that_week":4,"moves":[{"task_id":3,"title":"Migrate blog posts","minutes":150,"from":"2026-12-23","to":"2026-12-24"}]}]},"plan":null,"markdown":"x"}"##

    @Test func decodesTheKickoff() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let kickoff = try decoder.decode(WeekKickoff.self, from: Data(Self.sample.utf8))
        #expect(kickoff.week.start == "2026-12-21")
        #expect(kickoff.days.count == 2)
        #expect(kickoff.days[1].plannedMinutes == 90)
        #expect(kickoff.followUps.first?.holdNote == "Sam Patel")
        #expect(kickoff.capacity.warnings.count == 1)
        #expect(kickoff.plan == nil)
        // Overdue (1), a follow-up (1) and a task without a due date (1) wait for a decision.
        #expect(kickoff.toSettle == 3)
    }

    @Test func aDayOfTheWeekCalendarListsAllDayFirstThenCarriedOverThenByStart() throws {
        func event(_ key: String, _ start: String, _ days: [String], allDay: Bool = false) -> String {
            let list = days.map { "\"\($0)\"" }.joined(separator: ",")
            return "{\"key\":\"\(key)\",\"title\":\"\(key)\",\"all_day\":\(allDay),\"days\":[\(list)],\"start_local\":\"\(start)\",\"end_local\":\"\(start)\"}"
        }
        let events = [
            event("lunch", "2026-12-21T12:00", ["2026-12-21"]), event("standup", "2026-12-21T09:00", ["2026-12-21"]),
            event("offsite", "2026-12-21T00:00", ["2026-12-21", "2026-12-22"], allDay: true), event("overnight", "2026-12-20T22:00", ["2026-12-20", "2026-12-21"]),
            event("elsewhere", "2026-12-22T10:00", ["2026-12-22"])
        ].joined(separator: ",")
        let json = Self.sample.replacingOccurrences(of: "\"events\":[]", with: "\"events\":[\(events)]")
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let kickoff = try decoder.decode(WeekKickoff.self, from: Data(json.utf8))
        let monday = kickoff.events(on: "2026-12-21")
        #expect(monday.map(\.event.key) == ["offsite", "overnight", "standup", "lunch"])
        #expect(Array(monday.map(\.time).prefix(2)) == ["All day", "Continues"])
        #expect(kickoff.events(on: "2026-12-23").isEmpty)
    }

    @Test func theLineShowsOnMondayAndSundayEvening() {
        func date(_ day: String, hour: Int) -> Date {
            var parts = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: Day.date(day)!)
            parts.hour = hour
            return Calendar.current.date(from: parts)!
        }
        // 2026-12-21 is a Monday.
        #expect(StartOfWeekLine.week(now: date("2026-12-21", hour: 9)) == "2026-12-21")
        #expect(StartOfWeekLine.title(now: date("2026-12-21", hour: 9)) == "It's Monday: plan the week")
        #expect(StartOfWeekLine.week(now: date("2026-12-20", hour: 9)) == nil)
        #expect(StartOfWeekLine.week(now: date("2026-12-20", hour: 18)) == "2026-12-21")
        #expect(StartOfWeekLine.title(now: date("2026-12-20", hour: 18)) == "Tomorrow is Monday: plan the week")
        #expect(StartOfWeekLine.week(now: date("2026-12-23", hour: 9)) == nil)
    }

    @Test func planAndWeekSitUnderTodayAndAreNotListed() {
        // Week is the old Start of Week and Weekly Review together; End of Day is a section of Today (SDC-281).
        #expect(Route.week.sidebarItem == .today)
        #expect(Route.plan.sidebarItem == .today)
        #expect(!Route.sidebarOrder.contains(.plan))
        #expect(!Route.sidebarOrder.contains(.week))
        #expect(Route.settingsPages == [.sources, .agentRuns, .usage])
        // The launcher can still open every page.
        #expect(Set(Route.pages).isSuperset(of: Route.unlisted + Route.settingsPages))
    }

    @Test @MainActor func oldLinksLandOnThePagesThatHoldThemNow() {
        let router = AppRouter()
        for (link, route) in [("start-of-week", Route.week), ("review", .week), ("week", .week), ("wrapup", .today), ("connections", .sources), ("connections/accounts", .sources), ("sources", .sources), ("accounts", .sources)] {
            router.route = .tasks
            router.handle(URL(string: "seferpm://\(link)")!)
            #expect(router.route == route, "seferpm://\(link)")
        }
    }

    @Test func aWeekIsPastCurrentOrFutureFromToday() {
        // 2026-12-16 is a Wednesday.
        #expect(WeekMode.of(start: "2026-12-07", today: "2026-12-16") == .past)
        #expect(WeekMode.of(start: "2026-12-14", today: "2026-12-16") == .current)
        #expect(WeekMode.of(start: "2026-12-14", today: "2026-12-20") == .current)
        #expect(WeekMode.of(start: "2026-12-14", today: "2026-12-21") == .past)
        #expect(WeekMode.of(start: "2026-12-21", today: "2026-12-20") == .future)
    }

    @Test func theWeekPageOpensOnThisWeekAndOnNextFromTheWeekend() {
        #expect(WeekMode.defaultStart(today: "2026-12-16") == "2026-12-14")
        #expect(WeekMode.defaultStart(today: "2026-12-14") == "2026-12-14")
        #expect(WeekMode.defaultStart(today: "2026-12-19") == "2026-12-21")
        #expect(WeekMode.defaultStart(today: "2026-12-20") == "2026-12-21")
    }

    @Test func aReviewOfAWeekSaysWhichWeekAndWhereItIs() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let json = ##"{"week":{"start":"2026-12-07","end":"2026-12-13"},"mode":"past","totals":{"finished":1,"slipped":1,"active":0,"waiting":0,"upcoming":0},"clients":[],"markdown":"# Weekly review\n"}"##
        let review = try decoder.decode(WeeklyReview.self, from: Data(json.utf8))
        #expect(review.mode == "past" && review.week?.start == "2026-12-07")
        // An older server answers without them.
        let older = try decoder.decode(WeeklyReview.self, from: Data(##"{"totals":{"finished":0,"slipped":0,"active":0,"upcoming":0},"clients":[],"markdown":""}"##.utf8))
        #expect(older.mode == nil && older.week == nil)
    }
}
