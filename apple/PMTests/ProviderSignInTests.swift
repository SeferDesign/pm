import Foundation
import Testing
@testable import PM

struct ProviderSignInTests {
    private let started = URL(string: "https://github.com/login/oauth/authorize?client_id=x&state=abc.def")!

    private func answer(_ query: String) -> ProviderSignIn.Answer {
        ProviderSignIn.answer(from: URL(string: "seferpm://connect/github?\(query)")!, started: started)
    }

    @Test func theCodeOfTheSignInWeStartedIsTaken() {
        #expect(answer("code=a%2Fb&state=abc.def") == .code("a/b", state: "abc.def"))
    }

    @Test func anotherSignInsCodeAndAProvidersRefusalAreNot() {
        #expect(answer("code=1&state=other") == .refused("Sign-in did not finish"))
        #expect(answer("state=abc.def") == .refused("Sign-in did not finish"))
        #expect(answer("error=access_denied&error_description=You+said+no&state=abc.def") == .refused("You said no"))
    }

    @Test func aPageForOneAccountOrSourceHasALinkInTheApp() {
        #expect(NotificationLink.target("/connections/accounts/4") == .account(4))
        #expect(NotificationLink.target("/connections/sources/jira") == .source("jira"))
        let app = { (path: String) in WebLink.appURL(for: URL(string: "https://pm.example.com/\(path)")!, webURLs: ["https://pm.example.com"])?.absoluteString }
        #expect(app("connections/accounts/4") == "seferpm://accounts/4")
        #expect(app("connections/sources/linear") == "seferpm://sources/linear")
    }
}
