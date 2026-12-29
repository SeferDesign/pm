import Foundation
import Testing
@testable import PM

/// Made-up reviews of one pull request, as `GET /tasks/:id` gives them.
enum AIReviewFixtures {
    static func review(id: Int = 4, status: String = "changes", sentAt: String? = nil, dismissedAt: String? = nil,
                       started: Date = Date(timeIntervalSince1970: 1_796_119_200)) throws -> AIReview {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let created = formatter.string(from: started), finished = formatter.string(from: started.addingTimeInterval(360))
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let findings = status == "running" || status == "failed" ? "[]" : status == "passed"
            ? #"[{"level":"consider","title":"The retry has no limit","file":"app/cart.js","line":88,"why":"A gateway that stays down is asked again for as long as the page is open."}]"#
            : #"""
            [{"level":"must_fix","title":"An empty cart is charged the shipping fee","file":"app/checkout/totals.js","line":42,"why":"Removing the last item leaves the fee in the total, and the redirect then pays it."},
             {"level":"must_fix","title":"The return address is not checked","file":"app/checkout/redirect.js","line":17,"why":"Any address in the query is followed after payment, so a link can send a buyer elsewhere."},
             {"level":"consider","title":"No test for a declined card","file":null,"line":null,"why":"The new path is only tested when the payment succeeds."}]
            """#
        func text(_ value: String?) -> String { value.map { "\"\($0)\"" } ?? "null" }
        return try decoder.decode(AIReview.self, from: Data("""
        {"id":\(id),"pr_url":"https://github.com/globex/shop/pull/412","head_sha":"aaa111","status":"\(status)","findings":\(findings),
         "meets_task":"Mostly: the redirect returns to the order, but a declined card is not handled.","error":\(status == "failed" ? "\"The Mac helper did not pick it up\"" : "null"),
         "provider":null,"model":"gpt-6","link":\(status == "running" ? "\"https://t3.example.com/t1\"" : "null"),"auto":true,"sent":\(sentAt == nil ? "[]" : "[0,1]"),
         "sent_at":\(text(sentAt)),"dismissed_at":\(text(dismissedAt)),"created_at":"\(created)","finished_at":"\(finished)"}
        """.utf8))
    }
}

struct AIReviewTests {
    private let url = "https://github.com/globex/shop/pull/412"

    @Test func aReviewDecodesAndSaysWhereItStands() throws {
        let review = try AIReviewFixtures.review()
        #expect(review.prUrl == url && review.headSha == "aaa111" && review.findings.count == 3)
        #expect(review.mustFix == 2 && review.mustFixIndices == [0, 1])
        #expect(review.findings[0].place == "app/checkout/totals.js:42" && review.findings[2].place == nil)
        #expect(review.state(head: "aaa111") == .changes && review.state(head: nil) == .changes)
        #expect(review.state(head: "bbb222") == .stale)
        #expect(review.title(.changes) == "AI review: 2 to fix")
        let sent = try AIReviewFixtures.review(sentAt: "2026-12-01T11:00:00.000Z")
        #expect(sent.state(head: "aaa111") == .sent && sent.title(.sent) == "AI review: 2 sent to the author")
        let passed = try AIReviewFixtures.review(status: "passed")
        #expect(passed.state(head: "aaa111") == .passed && passed.notes(.passed) == ["gpt-6", "1 to consider"] && passed.mustFixIndices.isEmpty)
        // A review that is running is never stale.
        let running = try AIReviewFixtures.review(status: "running")
        #expect(running.state(head: "bbb222") == .running)
        #expect(running.notes(.running, now: try #require(ISO8601DateFormatter.moment("2026-12-01T10:03:00.000Z"))) == ["Running for 3m"])
        #expect(try AIReviewFixtures.review(status: "failed").state(head: "bbb222") == .failed)
    }

    @Test func theCardShowsItsPullRequestsReviewUnlessDismissed() throws {
        let review = try AIReviewFixtures.review()
        #expect(AIReview.of([review], url: url) == review)
        #expect(AIReview.of([review], url: "https://github.com/globex/shop/pull/1") == nil)
        #expect(AIReview.of([try AIReviewFixtures.review(dismissedAt: "2026-12-01T11:00:00.000Z")], url: url) == nil)
    }

    @Test func tasksAndProjectsSayWhetherAIReviews() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let task = #""id":1,"title":"Fix","source":"pm","state":"open","focus":false,"ai_review":true,"project_repos":["/Users/example/shop"]"#
        let detail = try decoder.decode(TaskDetail.self, from: Data("{\(task)}".utf8))
        #expect(detail.task.aiReview == true && detail.aiReviews.isEmpty)
        #expect(AIReview.canReview(detail.task, url: url))
        #expect(!AIReview.canReview(detail.task, url: "https://bitbucket.org/globex/shop/pull-requests/1"))
        let project = try decoder.decode(Project.self, from: Data(#"{"id":1,"slug":"shop","name":"Shop","ai_review":true,"review_provider":"codex","review_model":"gpt-6"}"#.utf8))
        var draft = ProjectDraft(project)
        #expect(draft.aiReview && draft.reviewProvider == "codex" && draft.reviewModel == "gpt-6")
        draft.reviewModel = "  "
        let body = draft.body(creating: false)
        #expect(body["ai_review"] == .bool(true) && body["review_model"] == .null)
    }

    @Test func aDraftKeptWithoutTheSwitchStillReads() throws {
        let kept = try JSONDecoder().decode(TaskDraft.self, from: Data(#"{"title":"Fix","details":"","client":"","project":1,"destination":"","assignToMe":true,"openPr":true,"autoMerge":false}"#.utf8))
        #expect(kept.openPr && kept.aiReview == nil)
    }

    @Test func needsMeSaysWhatCameOfTheReview() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        for (result, said) in [("2 to fix", "AI review: 2 to fix"), ("Passed", "AI review passed")] {
            let attention = try decoder.decode(Attention.self, from: Data("""
            {"count":1,"sections":[{"key":"ai_review","title":"AI review","items":[{"kind":"task","key":"task:1","result":{"text":"\(result)","action":"open_pr","url":"\(url)"},
             "task":{"id":1,"title":"Fix","source":"pm","state":"open","focus":false,"client_slug":"globex","pr_status":{"checks":"passing"}}}]}]}
            """.utf8))
            let item = try #require(DecisionQueue(attention: attention).front)
            #expect(NeedsMeLine(item, question: nil).detail == said)
            #expect(ClientMoves.of(attention, client: "globex").map(\.reason) == [said])
        }
    }
}
