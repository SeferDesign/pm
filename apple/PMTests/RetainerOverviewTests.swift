import Foundation
import Testing
@testable import PM

/// Five clients as the server answers `GET /retainers` (behind pace first, the unreadable last), for the tests and the snapshot.
enum RetainerSamples {
    static func items() throws -> [RetainerItem] {
        func item(_ slug: String, _ name: String, _ color: String, _ id: Int, hours: Int, period: String, start: String, end: String, used: Int, elapsed: Int, projected: Int, pace: String, warning: String?) -> String {
            let total = hours * 60, expected = total * elapsed / 100
            return ##"{"client":"\##(slug)","client_id":\##(id),"client_name":"\##(name)","client_color":"\##(color)","hours":\##(hours),"period":"\##(period)","configured":true,"available":true,"period_start":"\##(start)","period_end":"\##(end)","retainer_minutes":\##(total),"used_minutes":\##(used),"billable_minutes":\##(used),"remaining_minutes":\##(max(total - used, 0)),"percent":\##(used * 100 / total),"elapsed_percent":\##(elapsed),"expected_minutes":\##(expected),"projected_minutes":\##(projected),"pace":"\##(pace)","over":\##(used > total),"message":"x","warning":\##(warning.map { "\"\($0)\"" } ?? "null")}"##
        }
        let unread = ##"{"client":"evergreen","client_id":5,"client_name":"Evergreen Farm","client_color":"#14b8a6","hours":12,"period":"monthly","configured":true,"available":false,"reason":"Tie this client to a Biz client to read its time","warning":null}"##
        let json = "{\"items\":[" + [
            item("acme", "Acme Co", "#3b82f6", 1, hours: 40, period: "monthly", start: "2026-12-01", end: "2026-12-31", used: 600, elapsed: 57, projected: 1062, pace: "behind", warning: "under"),
            item("cedar", "Cedar Studio", "#f59e0b", 3, hours: 10, period: "weekly", start: "2026-12-14", end: "2026-12-20", used: 540, elapsed: 40, projected: 1350, pace: "ahead", warning: "overrun"),
            item("delta", "Delta Labs", "#8b5cf6", 4, hours: 30, period: "monthly", start: "2026-12-01", end: "2026-12-31", used: 2040, elapsed: 57, projected: 3609, pace: "ahead", warning: "overrun"),
            item("birch", "Birch & Co", "#10b981", 2, hours: 20, period: "monthly", start: "2026-12-01", end: "2026-12-31", used: 660, elapsed: 57, projected: 1158, pace: "on_track", warning: nil),
            unread
        ].joined(separator: ",") + "]}"
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(RetainerOverview.self, from: Data(json.utf8)).items
    }
}

struct RetainerOverviewTests {
    @Test func theSummaryCountsTheOnesBehindPaceHeadingForAnOverrunAndUnread() throws {
        let items = try RetainerSamples.items()
        #expect(RetainerOverview.summary(items) == "5 retainers: 1 behind pace, 2 heading for an overrun, 1 Biz could not read.")
        #expect(RetainerOverview.attention(items) == "1 behind pace, 2 heading for an overrun")
        let onTrack = items.filter { $0.client == "birch" }
        #expect(RetainerOverview.summary(onTrack) == "1 retainer, all on track.")
        #expect(RetainerOverview.attention(onTrack) == nil)
        #expect(RetainerOverview.attention([]) == nil)
    }

    @Test func theOutlookSaysWhereThePeriodEndsAtThisPace() throws {
        let items = try RetainerSamples.items()
        func outlook(_ slug: String) -> String? { items.first { $0.client == slug }?.outlook }
        #expect(outlook("acme") == "Heading for 17h 42m of 40h")
        #expect(outlook("delta") == "Heading for 60h 9m, 30h 9m over")
        #expect(outlook("evergreen") == nil)
        #expect(items[0].warningLabel == "Using less than it pays for" && items[1].warningLabel == "Heading for an overrun" && items[3].warningLabel == nil)
    }

    @Test @MainActor func retainersIsAPageAfterClientsThatSeferpmLinksOpen() {
        #expect(Route.library == [.tasks, .projects, .clients, .retainers, .notes])
        #expect(Route.retainers.title == "Retainers" && Route.retainers.icon == "timer")
        let router = AppRouter()
        router.handle(URL(string: "seferpm://retainers")!)
        #expect(router.route == .retainers)
    }
}
