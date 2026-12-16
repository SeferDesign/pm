import Foundation
import Testing
@testable import PM

struct NewTaskLinkTests {
    @Test func textSurvivesTheLink() throws {
        let text = "Fix “login” & signup: a=b, 100% + more #1\nSecond line — émoji 🎉\n\nhttps://example.com/a?b=c&d=e"
        let url = try #require(NewTaskLink.url(text: text))
        #expect(url.scheme == "seferpm")
        #expect(NewTaskLink.isNewTask(url))
        #expect(NewTaskLink.text(in: url) == text)
    }

    @Test func surroundingBlankSpaceIsDropped() throws {
        let url = try #require(NewTaskLink.url(text: "\n  hello  \n"))
        #expect(NewTaskLink.text(in: url) == "hello")
    }

    @Test func nothingToShareMakesNoLink() {
        #expect(NewTaskLink.url(text: "") == nil)
        #expect(NewTaskLink.url(text: " \n\t ") == nil)
    }

    @Test func aLongShareIsCut() throws {
        let url = try #require(NewTaskLink.url(text: String(repeating: "a", count: NewTaskLink.maxLength + 500)))
        #expect(NewTaskLink.text(in: url)?.count == NewTaskLink.maxLength)
    }

    @Test func specialCharactersSurviveTheTrip() throws {
        let url = try #require(NewTaskLink.url(text: "Look & see = 100%\n#1"))
        #expect(NewTaskLink.text(in: url) == "Look & see = 100%\n#1")
    }

    @Test func sharedTextBecomesATitleAndADescription() {
        #expect(NewTaskLink.split("Fix the footer").title == "Fix the footer")
        #expect(NewTaskLink.split("Fix the footer").body == nil)
        let page = NewTaskLink.split("A page title\n\nhttps://example.com/a")
        #expect(page.title == "A page title" && page.body == "https://example.com/a")
        #expect(NewTaskLink.split("  \n ").title == "")
        let long = NewTaskLink.split(String(repeating: "word ", count: 80), titleLimit: 50)
        #expect(long.title.count <= 51 && long.title.hasSuffix("…") && long.body?.count == 399)
    }

    @Test func onlyNewTaskLinksAreRead() throws {
        #expect(NewTaskLink.text(in: try #require(URL(string: "seferpm://new-task"))) == "")
        #expect(NewTaskLink.text(in: try #require(URL(string: "seferpm://tasks"))) == nil)
        #expect(NewTaskLink.text(in: try #require(URL(string: "https://example.com/new-task?text=x"))) == nil)
    }

    @Test @MainActor func theRouterOpensTheFormWithTheText() throws {
        #if !os(macOS)
        let router = AppRouter()
        router.handle(try #require(NewTaskLink.url(text: "Look into this")))
        #expect(router.showNewTask)
        #expect(router.newTaskTitle == "Look into this")
        #expect(router.newTaskText == "")
        #endif
    }

    @Test @MainActor func aSharedPageStartsTheTitleAndTheDescription() throws {
        #if !os(macOS)
        let router = AppRouter()
        router.handle(try #require(NewTaskLink.url(text: "A page title\n\nhttps://example.com/a")))
        #expect(router.showNewTask)
        #expect(router.newTaskTitle == "A page title")
        #expect(router.newTaskText == "https://example.com/a")
        #expect(router.newTaskSource == "A page title\n\nhttps://example.com/a")
        #endif
    }

    @Test @MainActor func aPullRequestStaysWithThePageItWasOpenedOn() {
        let router = AppRouter()
        let ref = PullRequestRef(taskId: 9, url: "https://github.com/acme/site/pull/9")
        router.path = [.task(9)]
        router.selectedPullRequest = ref
        router.path = []
        #expect(router.selectedPullRequest == nil)
        router.selectedPullRequest = ref
        router.route = .tasks
        #expect(router.selectedPullRequest == nil)
    }
}
