import Foundation
import Testing
@testable import PM

struct DecisionQueueTests {
    private func item(_ key: String) -> DecisionItem {
        DecisionItem(key: key, kind: .review(ReviewRequest(repo: "acme/site", number: 1, title: key, url: "https://example.com", author: nil, draft: nil)), section: "reviews", reason: "Review requested")
    }
    private func keys(_ queue: DecisionQueue) -> [String] { queue.items.map(\.key) }

    @Test func skippingSendsTheFirstToTheBackAndGoingBackBringsItForward() {
        var queue = DecisionQueue(items: ["a", "b", "c"].map(item))
        queue.skip()
        #expect(keys(queue) == ["b", "c", "a"])
        queue.goBack()
        #expect(keys(queue) == ["a", "b", "c"])
        queue.goBack()
        #expect(keys(queue) == ["c", "a", "b"])
    }

    @Test func decidingTakesTheFirstOutAndTheLoopEndsWhenNoneAreLeft() {
        var queue = DecisionQueue(items: ["a", "b"].map(item))
        queue.skip()
        queue.decide()
        #expect(keys(queue) == ["a"])
        #expect(queue.decidedCount == 1 && queue.total == 2)
        queue.skip()
        #expect(keys(queue) == ["a"])
        queue.decide()
        #expect(queue.front == nil && queue.left == 0)
        queue.decide()
        #expect(queue.left == 0)
    }

    @Test func aLoopOfSkipsVisitsEveryItemBeforeItRepeats() {
        var queue = DecisionQueue(items: ["a", "b", "c"].map(item))
        var seen: [String] = []
        for _ in 0..<4 { seen.append(queue.front?.key ?? ""); queue.skip() }
        #expect(seen == ["a", "b", "c", "a"])
    }

    @Test func theQueueIsNeedsMesSectionsInOrderOncePerItem() throws {
        let json = """
        {"count":3,"sections":[
          {"key":"agents","title":"Agents waiting on you","items":[{"kind":"task","key":"task:1","task":{"id":1,"title":"One","source":"linear","state":"open","focus":false}}]},
          {"key":"mentions","title":"Mentioned you","items":[{"kind":"mention","key":"mention:a","mention":{"key":"a","source":"github","title":"Cache headers","url":"https://example.com"}}]},
          {"key":"overdue","title":"Overdue","items":[{"kind":"task","key":"task:1","task":{"id":1,"title":"One","source":"linear","state":"open","focus":false}},{"kind":"task","key":"task:2","task":{"id":2,"title":"Two","source":"linear","state":"open","focus":false}}]}
        ]}
        """
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let attention = try decoder.decode(Attention.self, from: Data(json.utf8))
        let queue = DecisionQueue(attention: attention)
        #expect(keys(queue) == ["task:1", "mention:a", "task:2"])
        #expect(queue.items[1].reason == "Mentioned you")
    }
}
