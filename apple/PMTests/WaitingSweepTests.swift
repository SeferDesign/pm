import Foundation
import Testing
@testable import PM

/// The Waiting-on sweep: what is due, how it is worded and how the AI's chaser decodes. The web app's `web/test/sweep.test.js` says the same.
struct WaitingSweepTests {
    private let today = "2026-12-17"
    private let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return decoder
    }()

    private func task(_ id: Int, followUp: String?, hold: String? = "waiting", state: String = "open", extra: String = "") throws -> PMTask {
        let day = followUp.map { #","follow_up_on":"\#($0)""# } ?? ""
        let mark = hold.map { #","hold":"\#($0)""# } ?? ""
        return try decoder.decode(PMTask.self, from: Data(#"{"id":\#(id),"title":"Task \#(id)","source":"linear","focus":false,"state":"\#(state)"\#(mark)\#(day)\#(extra)}"#.utf8))
    }

    @Test func whatIsDueIsWaitingWithAFollowUpDayOfTodayOrEarlierTheLongestOverdueFirst() throws {
        let tasks = [
            try task(1, followUp: "2026-12-17"), try task(2, followUp: "2026-12-10"), try task(3, followUp: "2026-12-18"), try task(4, followUp: nil), try task(5, followUp: "2026-12-10"),
            try task(6, followUp: "2026-12-01", extra: #","snoozed":true"#), try task(7, followUp: "2026-12-01", state: "done"),
            try task(8, followUp: "2026-12-01", hold: "in_review")
        ]
        #expect(WaitingSweep.due(tasks, today: today).map(\.id) == [2, 5, 1])
    }

    @Test func theNextFollowUpIsTheEarliestDayStillAhead() throws {
        let tasks = [try task(1, followUp: "2026-12-20"), try task(2, followUp: "2026-12-18"), try task(3, followUp: "2026-12-10"), try task(4, followUp: "2026-12-25", extra: #","snoozed":true"#)]
        #expect(WaitingSweep.nextFollowUp(tasks, today: today) == "2026-12-18")
        #expect(WaitingSweep.nextFollowUp([try task(1, followUp: "2026-12-10")], today: today) == nil)
    }

    @Test func howLateAFollowUpIsAndTheDayANudgeWaitsUntil() throws {
        #expect(WaitingSweep.daysOver(try task(1, followUp: "2026-12-10"), today: today) == 7)
        #expect(WaitingSweep.daysOver(try task(1, followUp: "2026-12-17"), today: today) == 0)
        #expect(WaitingSweep.defaultFollowUp(today: "2026-12-30") == "2027-01-02")
        #expect(WaitingSweep.lateText(0) == "Follow-up is today")
        #expect(WaitingSweep.lateText(1) == "Follow-up was yesterday")
        #expect(WaitingSweep.lateText(7) == "Follow-up was 7 days ago")
    }

    @Test func theRecapIsOneLineInTheOrderThingsWereDoneLeavingOutWhatDidNotHappen() {
        var tally = SweepTally()
        #expect(tally.recap == "No follow-ups were due.")
        for outcome in [SweepOutcome.nudged, .nudged, .snoozed, .resolved, .skipped] { tally.add(outcome) }
        #expect(tally.recap == "Swept 5 follow-ups: 2 nudged, 1 snoozed, 1 resolved, 1 skipped.")
        var one = SweepTally()
        one.add(.dropped)
        #expect(one.recap == "Swept 1 follow-up: 1 dropped.")
    }

    @Test func theLaunchersLineSaysHowManyAreOverdueOrDue() throws {
        #expect(WaitingSweep.summary([try task(1, followUp: "2026-12-20")], today: today) == nil)
        let overdue = try #require(WaitingSweep.summary([try task(1, followUp: "2026-12-10"), try task(2, followUp: "2026-12-17")], today: today))
        #expect(overdue.title == "2 follow-ups overdue" && overdue.overdue)
        #expect(overdue.subtitle.hasPrefix("The oldest was due Dec 10"))
        let due = try #require(WaitingSweep.summary([try task(1, followUp: "2026-12-17")], today: today))
        #expect(due.title == "1 follow-up due" && !due.overdue)
    }

    @Test func aChaserDecodesWhetherItIsStillBeingWrittenOrDone() throws {
        let queued = try decoder.decode(Nudge.self, from: Data(#"{"id":4,"status":"queued"}"#.utf8))
        #expect(queued.id == 4 && queued.status == "queued" && queued.message == nil)
        let plain = try decoder.decode(Nudge.self, from: Data(#"{"id":null,"status":"done","task_id":9,"fallback":true,"message":"Hi Dana,","note":"pm agent is not running."}"#.utf8))
        #expect(plain.id == nil && plain.status == "done" && plain.fallback == true && plain.message == "Hi Dana," && plain.note != nil)
    }
}
