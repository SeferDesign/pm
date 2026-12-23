import Foundation
import Testing
@testable import PM

struct ScheduleTests {
    private func json(_ body: ScheduleBody) throws -> [String: Any] {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        return try #require(JSONSerialization.jsonObject(with: encoder.encode(body)) as? [String: Any])
    }

    /// The server reads a missing `show_days` as "on the due day", so "right away" has to be sent as null.
    @Test func rightAwayIsSentAsNull() throws {
        let sent = try json(ScheduleBody(repeat: RepeatRule(every: 1, unit: "week", from: "due"), showDays: nil, agent: ScheduleAgent(type: "coding", openPr: true)))
        #expect(sent["show_days"] is NSNull)
        #expect((sent["agent"] as? [String: Any])?["open_pr"] as? Bool == true)
        #expect((sent["repeat"] as? [String: Any])?["unit"] as? String == "week")
    }

    @Test func choicesAndRulesAgree() {
        for choice in RepeatChoice.allCases where choice != .none {
            #expect(RepeatChoice.of(choice.rule(from: nil)) == choice)
        }
        #expect(RepeatChoice.none.rule(from: RepeatRule(every: 2, unit: "day", from: "due")) == nil)
        let monday = Day.date("2026-12-28")!
        #expect(RepeatChoice.weekly.title(due: monday) == "Weekly on Monday")
        #expect(RepeatChoice.weekly.brief(due: monday) == "Weekly, Mon")
        #expect(RepeatChoice.monthly.title(due: monday) == "Monthly on the 28th")
        #expect(RepeatChoice.showTitle(7) == "1 week before")
    }
}
