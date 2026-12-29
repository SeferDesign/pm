import Foundation
import Testing
@testable import PM

/// The new fields the redesigned screens read, and what they say from them.
struct RedesignModelTests {
    private func decode<T: Decodable>(_ json: String, as type: T.Type = T.self) throws -> T {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(T.self, from: Data(json.utf8))
    }

    private let task = #"{"id":7,"title":"Move DNS","source":"github","state":"open","focus":false,"client_slug":"acme","project_name":"Site"}"#

    @Test func needsMeCountsByProjectAndSaysWhatTheAiIsOn() throws {
        let attention: Attention = try decode("""
        {"count":2,"sections":[],"projects":{"12":2},"working":[{"task":\(task),"line":null,"since":"2026-12-14T10:00:00Z"},{"task":\(task),"line":"Reading","since":null}]}
        """)
        #expect(attention.count(project: 12) == 2 && attention.count(project: 3) == 0)
        #expect(attention.workingSummary?.title == "AI is working on 2 tasks")
        #expect(attention.workingSummary?.projects == "Site")
        let working = try #require(attention.working)
        #expect(working[0].detail(now: try #require(ISO8601DateFormatter.moment("2026-12-14T10:12:00Z"))) == "for 12m")
        #expect(working[1].detail() == "Reading")
        #expect(Attention.empty.workingSummary == nil)
    }

    @Test func aTasksActivityDecodesAndRunsNewestFirstWithItsComments() throws {
        let detail: TaskDetail = try decode("""
        {"id":7,"title":"Move DNS","source":"github","state":"open","focus":false,"activity":[{"kind":"pull_request","at":"2026-12-14T12:00:00Z","text":"Opened #1","url":null},{"kind":"agent","at":"2026-12-14T09:00:00Z","text":"Started"}]}
        """)
        #expect(detail.activity.map(\.icon) == ["git-pull-request", "bot"])
        let bare: TaskDetail = try decode(task)
        #expect(bare.activity.isEmpty)
        let comment: TaskComment = try decode(###"{"id":"c","author":"Jamie","body":"## **Ship** it","created_at":"2026-12-14T10:00:00Z"}"###)
        let entries = TaskTimeline.entries(activity: detail.activity, comments: [comment])
        #expect(entries.map(\.id) == ["event-pull_request-2026-12-14T12:00:00Z-Opened #1", "comment-c", "event-agent-2026-12-14T09:00:00Z-Started"])
        let split = TaskTimeline.split(entries + entries)
        #expect(split.latest.count == TaskTimeline.shown && split.earlier.count == 2)
        #expect(TaskExcerpt.comment(comment) == "Jamie: Ship it")
    }

    @Test func theExcerptSkipsCodeAndMarks() {
        #expect(TaskExcerpt.firstPlainLine("```\ncode\n```\n![a](b.png)\n- [ ] See [the plan](https://example.com)") == "See the plan")
        #expect(TaskExcerpt.firstPlainLine("---\n") == nil)
    }

    @Test func theReviewCardSaysWhatIsInTheWay() throws {
        let ready: PullRequestDetails = try decode(#"{"url":"https://example.com/pull/1","number":1,"title":"T","state":"open","draft":false,"head_sha":"abc","can_merge":true,"preview_url":"https://example.com","merge_method":"squash"}"#)
        #expect(ready.canMerge == true && ready.headSha == "abc" && ready.previewUrl == "https://example.com" && ready.mergeMethod == "squash")
        var merged = ready
        merged.state = "merged"
        #expect(ReviewCard.title(merged, status: nil) == "Merged")
        var draft = ready
        draft.draft = true
        #expect(ReviewCard.title(draft, status: nil) == "Draft")
        #expect(ReviewCard.title(nil, status: nil) == "Pull request")
    }

    @Test func aClientsMovesAreEachTaskOnceWithWhy() throws {
        let attention: Attention = try decode("""
        {"count":2,"sections":[{"key":"assigned","title":"Assigned to you","items":[{"kind":"task","key":"task-7","task":\(task)}]},{"key":"overdue","title":"Overdue","items":[{"kind":"task","key":"task-7","task":\(task)}]}]}
        """)
        let moves = ClientMoves.of(attention, client: "acme")
        #expect(moves.map(\.reason) == ["Assigned to you"])
        #expect(ClientMoves.of(attention, client: "other").isEmpty)
        let one = try #require(moves.first?.task)
        #expect(ClientMoves.reason(one, section: "assigned", asking: true).0 == "Asked you")
        #expect(ClientMoves.reason(one, section: "wrap_up", asking: false).0 == "Merged")
    }

    @Test func theClientPagesFactsDecodeAndRead() throws {
        let client: Client = try decode(#"{"id":1,"slug":"acme","name":"Acme","update_sent_at":"2026-12-14T15:00:00Z"}"#)
        #expect(ClientFacts.sent(client.updateSentAt) == Day.short("2026-12-14"))
        #expect(ClientFacts.sent(nil) == "Never")
        #expect(ClientFacts.hours(510) == 8.5.formatted() && ClientFacts.hours(600) == "10")
        let next: ClientNextMeeting = try decode(#"{"next_meeting":{"title":"Check-in","start":"2026-12-14T17:00:00Z","url":null}}"#)
        let meeting = try #require(next.nextMeeting)
        let day = Day.string(try #require(ISO8601DateFormatter.moment(meeting.start)))
        #expect(meeting.when(today: day).hasPrefix("Today "))
        #expect(meeting.when(today: Day.adding(-1, to: day)).hasPrefix("Tomorrow "))
        let none: ClientNextMeeting = try decode(#"{"next_meeting":null}"#)
        #expect(none.nextMeeting == nil)
    }

    @Test func theComposerOffersWhatTheTaskTakes() {
        #expect(TaskComposer.modes(canComment: true, hasAgent: true).count == 2)
        let agent = TaskComposer.modes(canComment: false, hasAgent: true)
        #expect(TaskComposer.mode(TaskComposer.comment, in: agent) == TaskComposer.agent)
        #expect(TaskComposer.modes(canComment: false, hasAgent: false).isEmpty)
    }

    @Test func aDayIsReadInBandsWithWhatIsLateOnTop() {
        let day = "2026-12-14"
        func task(_ id: Int, due: String? = nil) -> PMTask {
            PMTask(id: id, title: "Task \(id)", source: "linear", state: "open", dueDate: due, focus: false)
        }
        let block = PlanBlock(id: "b", taskId: 3, title: "Work", startLocal: "\(day)T09:00", endLocal: "\(day)T10:00", minutes: 60, reason: nil, onCalendar: false, tasks: nil)
        let bands = DayBand.bands([.task(task(1, due: "2026-12-10")), .task(task(2)), .slot(block, [task(3)])], day: day, today: day)
        #expect(bands.map(\.id) == ["tasks-Late-1", "tasks-Today-2", "block-b"])
    }
}
