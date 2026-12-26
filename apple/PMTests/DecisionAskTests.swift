import Foundation
import Testing
@testable import PM

struct DecisionAskTests {
    private func task(_ extra: String = "") throws -> PMTask {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(PMTask.self, from: Data(#"{"id":1,"title":"Send the logo","source":"pm","state":"open","focus":false\#(extra)}"#.utf8))
    }

    private func item(_ task: PMTask) -> DecisionItem { DecisionItem(key: "task:1", kind: .task(task), section: "overdue", reason: "Overdue") }

    @Test func aCardWithNoQuestionAsksAboutTheActionsItCanPress() throws {
        let task = try task()
        let ask = DecisionAsk.task(task, item: item(task), asking: [], response: nil)
        // No repository folder, so an agent cannot be started and is not offered.
        #expect(ask.request.choices == ["Mark done", "Snooze", "Waiting…"])
        #expect(ask.key != nil && ask.request.taskId == 1)
    }

    @Test func anEmailAsksOnceItsNewestMessageIsRead() {
        let email = Email(id: "a", accountId: 1, subject: "Logo", fromName: "Dana", snippet: "Hello", at: "2026-12-16T10:00:00Z", unread: true)
        let item = DecisionItem(key: "email:1:a", kind: .email(email), section: "email", reason: "Email")
        #expect(DecisionAsk.email(email, item: item, latest: nil).key == nil)
        let ask = DecisionAsk.email(email, item: item, latest: "")
        #expect(ask.key != nil)
        #expect(ask.request.context == "Email: Logo\nFrom: Dana\nReceived: 2026-12-16\nHello")
    }
}
