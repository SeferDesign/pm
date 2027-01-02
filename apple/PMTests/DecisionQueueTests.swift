import Foundation
import SeferUI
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
        queue.decide(queue.front?.key ?? "")
        #expect(keys(queue) == ["a"])
        #expect(queue.decidedCount == 1 && queue.total == 2)
        queue.skip()
        #expect(keys(queue) == ["a"])
        queue.decide(queue.front?.key ?? "")
        #expect(queue.front == nil && queue.left == 0)
        queue.decide(queue.front?.key ?? "")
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

    @Test func anEmailIsAnItemOfItsOwnWithItsNoticeWhenGmailHasTrouble() throws {
        let json = """
        {"count":1,"email_notice":"Reconnect me@example.com (Accounts) to include its email","sections":[
          {"key":"email","title":"Email","items":[{"kind":"email","key":"email:1:t1","email":{"id":"t1","account_id":1,"account":"me@example.com","subject":"Invoice","from_name":"Dana Lee","from_email":"dana@example.com","snippet":"Can you check it?","at":"2026-12-14T10:00:00.000Z","unread":true,"messages":2}}]}
        ]}
        """
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let attention = try decoder.decode(Attention.self, from: Data(json.utf8))
        #expect(attention.emailNotice?.hasPrefix("Reconnect") == true)
        #expect(attention.sections[0].emails.first?.key == "1:t1")
        let queue = DecisionQueue(attention: attention)
        #expect(keys(queue) == ["email:1:t1"])
        if case .email(let email) = queue.items[0].kind { #expect(email.subject == "Invoice" && email.unread) } else { Issue.record("not an email") }
    }

    @Test func anEmailSaysWhoItWentToAndWhenAndWhatIsSnoozedIsListedApart() throws {
        let json = """
        {"count":1,"email_snoozed":[{"id":"t2","account_id":1,"account":"me@example.com","subject":"Lunch","from_name":"Sam","from_email":"sam@example.com","snippet":"","at":"2026-12-14T10:00:00.000Z","unread":false,"snoozed_until":"2026-12-20"}],"sections":[
          {"key":"email","title":"Email","items":[{"kind":"email","key":"email:1:t1","email":{"id":"t1","account_id":1,"account":"me@example.com","subject":"Invoice","from_name":"Dana Lee","from_email":"dana@example.com","to":[{"name":"Me","email":"me@example.com"},{"name":null,"email":"sam@example.com"}],"cc":[{"name":"Kai","email":"kai@example.com"}],"sent_at":"2026-12-14T09:00:00.000Z","snippet":"","at":"2026-12-14T10:00:00.000Z","unread":true,"messages":3,"woke":true,"snoozed_until":"2026-12-14"}}]}
        ]}
        """
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let attention = try decoder.decode(Attention.self, from: Data(json.utf8))
        let email = try #require(attention.sections[0].emails.first)
        #expect(EmailAddress.list(email.to) == "Me, sam@example.com")
        #expect(EmailAddress.list(email.cc, full: true) == "Kai <kai@example.com>")
        #expect(email.woke == true && email.summary.hasPrefix("Snooze ended, Dana Lee") && email.summary.hasSuffix("3 messages"))
        // Written an hour before Gmail got it: both times show.
        #expect(email.times.sent != nil && email.times.received != nil)
        #expect(EmailTimes(sentAt: "2026-12-14T09:59:30.000Z", at: "2026-12-14T10:00:00.000Z").received == nil)
        #expect(attention.emailSnoozed?.map(\.snoozedUntil) == ["2026-12-20"])
    }

    @Test func anEmailCanBeMadeIntoATaskWithItsSuggestedClientAndConnectedTasksAreListed() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let draft = try decoder.decode(EmailTaskDraft.self, from: Data("""
        {"title":"Invoice","body":"**From:** Dana","client":{"slug":"harbor-pine","name":"Harbor & Pine Co.","color":null,"reason":"Biz lists dana@example.com for Harbor & Pine Co.","how":"biz-address"},"alternatives":[{"slug":"other","name":"Other","color":"#fff","reason":"Same domain","how":"biz-domain"}]}
        """.utf8))
        #expect(draft.client?.slug == "harbor-pine" && draft.alternatives.map(\.slug) == ["other"])
        let thread = try decoder.decode(EmailThread.self, from: Data("""
        {"thread":[],"tasks":[{"id":7,"title":"Pay the invoice","state":"open","client":"Harbor & Pine Co."}]}
        """.utf8))
        #expect(thread.tasks?.map(\.id) == [7])
        let email = try decoder.decode(TaskEmail.self, from: Data("""
        {"id":1,"account_id":2,"thread_id":"abc","subject":"Invoice","from_name":"Dana","from_email":"dana@example.com","account_label":"me@example.com",
         "url":"message://%3Cone@mail.example.com%3E","opens_in":"apple_mail"}
        """.utf8))
        #expect(email.link?.scheme == "message" && email.opensAt == "Mail" && email.sender == "Dana")
    }

    @Test func eachGoogleAccountSaysWhatYouUseItForAndEmailIsIncludedWhenAnyIsOn() throws {
        let json = """
        {"include_email":true,"google_accounts":[
          {"account_id":1,"login":"a@example.com","calendar":true,"email":true},
          {"account_id":2,"login":"b@example.com","calendar":false,"email":true,"disabled":false}]}
        """
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let saved = try decoder.decode(TaskPreviewPreferences.self, from: Data(json.utf8))
        #expect(saved.googleAccounts?.count == 2)
        #expect(saved.googleAccounts?[1].calendar == false && saved.googleAccounts?[1].email == true)
    }

    @Test func needsMeRowsSayWhy() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        func line(_ extra: String, section: String = "pulls", question: String? = nil) throws -> NeedsMeLine {
            let task = try decoder.decode(PMTask.self, from: Data(#"{"id":1,"title":"Upgrade the SDK","source":"github","state":"open","focus":false,"project_name":"Shop"\#(extra)}"#.utf8))
            return NeedsMeLine(DecisionItem(key: "task:1", kind: .task(task), section: section, reason: ""), question: question)
        }
        let asked = try line("", section: "agents", question: "Keep the time?")
        #expect(asked.title == "Keep the time?" && asked.detail == "Upgrade the SDK" && !asked.danger)
        let failing = try line(#","pr_status":{"checks":"failing"}"#)
        #expect(failing.detail == "CI failing" && failing.danger)
        #expect(try line(#","pr_status":{"review":"approved"}"#).detail == "Approved, ready to merge")
        #expect(try line(#","assigned_by":"Dana""#, section: "assigned").detail == "From Dana")
        #expect(try line("").detail == "Shop")
    }

    #if os(macOS)
    @Test @MainActor func keysPickTheirChoice() {
        #expect(ChoiceOption.index(for: "\r", count: 2) == 0)
        #expect(ChoiceOption.index(for: "2", count: 2) == 1)
        #expect(ChoiceOption.index(for: "1", count: 2) == nil)
        #expect(ChoiceOption.index(for: "3", count: 2) == nil)
        #expect(ChoiceOption.index(for: "\r", count: 0) == nil)
        #expect(ChoiceOption.index(for: "x", count: 2) == nil)
    }
    #endif
}

struct EmailReplyTests {
    @Test func aWaitingTaskAnsweredByEmailSaysWhoRepliedAndNeverAsksAI() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let task = try decoder.decode(PMTask.self, from: Data(#"{"id":1,"title":"Logo files","source":"pm","state":"open","focus":false,"hold":"waiting","new_reply":true,"email_reply":{"from_name":"Dana","at":"2026-12-22T15:00:00Z","url":"https://mail.google.com/mail/#all/t1"}}"#.utf8))
        let item = DecisionItem(key: "task:1", kind: .task(task), section: "replies", reason: "New replies")
        #expect(task.commentChipText == "Reply from Dana")
        #expect(NeedsMeLine(item, question: nil).detail == "Dana replied")
        #expect(DecisionAsk.task(task, item: item, asking: [], response: nil).key == nil)
    }
}
