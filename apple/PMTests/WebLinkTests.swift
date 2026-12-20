import Foundation
import Testing
@testable import PM

struct WebLinkTests {
    private let web = ["http://localhost:9102", "https://pm.example.com"]

    private func app(_ address: String) -> String? {
        URL(string: address).flatMap { WebLink.appURL(for: $0, webURLs: web) }?.absoluteString
    }

    @Test func aPageOfTheWebAppIsTheAppsOwnLink() {
        #expect(app("http://localhost:9102/clients/lumen-health") == "seferpm://client/lumen-health")
        #expect(app("https://pm.example.com/clients/lumen-health?tab=notes") == "seferpm://client/lumen-health")
        #expect(app("https://pm.example.com/tasks/51") == "seferpm://task/51")
        #expect(app("https://pm.example.com/notes/4#top") == "seferpm://note/4")
        #expect(app("https://pm.example.com/projects/7") == "seferpm://projects/7")
        #expect(app("https://pm.example.com/workflows/meeting/9/follow-up") == "seferpm://follow-up/9")
    }

    @Test func theListsAndWorkflowsAreTheirPages() {
        #expect(app("https://pm.example.com/") == "seferpm://today")
        #expect(app("https://pm.example.com/notes") == "seferpm://notes")
        #expect(app("https://pm.example.com/in-progress") == "seferpm://inprogress")
        #expect(app("https://pm.example.com/agents") == "seferpm://agentruns")
        #expect(app("https://pm.example.com/connections/accounts") == "seferpm://accounts")
        #expect(app("https://pm.example.com/workflows/meeting") == "seferpm://meeting")
        #expect(app("https://pm.example.com/workflows/wrap-up") == "seferpm://prwrapup")
    }

    @Test func anythingElseStaysForTheBrowser() {
        // Another site, even with a path pm has; another port; a page only the web has; one that is not a page.
        #expect(app("https://other.example.com/clients/acme") == nil)
        #expect(app("http://localhost:3000/clients/acme") == nil)
        #expect(app("https://pm.example.com/clients/new") == nil)
        #expect(app("https://pm.example.com/login") == nil)
        #expect(app("https://pm.example.com/tasks/abc") == nil)
        #expect(app("https://pm.example.com/clients/acme/extra/deep") == nil)
        #expect(app("mailto:dana@example.com") == nil)
    }

    @Test @MainActor func theAppsOwnLinksOpenTheSamePagesAsTheWebAddresses() {
        let router = AppRouter()
        router.handle(URL(string: "seferpm://clients/lumen-health")!)
        #expect(router.route == .clients && router.path == [.client("lumen-health")])
        router.handle(URL(string: "seferpm://notes/4")!)
        #expect(router.route == .notes && router.path == [.note(4)])
        router.handle(URL(string: "seferpm://follow-up/9")!)
        #expect(router.path == [.followUp(9)])
    }
}
