import Foundation
import Testing
@testable import PM

struct QuickLinksTests {
    private let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return decoder
    }()

    private func project(_ json: String) throws -> Project {
        try decoder.decode(Project.self, from: Data(json.utf8))
    }

    @Test func aProjectLinksToEachOfItsPlacesWithTheSourcesOwnName() throws {
        let site = try project(##"{"id":1,"slug":"site","name":"Site","github_repos":["acme/site","acme/api"],"clickup_targets":[{"kind":"list","id":"9","name":"Site tasks","url":"https://app.clickup.com/9/v/li/1"}],"linear_targets":[{"kind":"team","name":"Web","url":"https://linear.app/acme/team/WEB"}],"jira_targets":[{"kind":"project","id":"WEB","url":"https://acme.atlassian.net/browse/WEB"}],"bitbucket_repos":["acme/old"]}"##)
        let links = QuickLinks.build(for: [site])
        #expect(links.map(\.source) == ["github", "github", "clickup", "linear", "bitbucket", "jira"])
        #expect(links.map(\.label) == ["acme/site", "acme/api", "Site tasks", "Web", "acme/old", "project WEB"])
        #expect(links[0].url.absoluteString == "https://github.com/acme/site")
        #expect(links[4].url.absoluteString == "https://bitbucket.org/acme/old")
    }

    @Test func aSingleGithubRepoIsUsedWhenThereIsNoList() throws {
        let site = try project(##"{"id":1,"slug":"site","name":"Site","github_repo":"acme/site"}"##)
        #expect(QuickLinks.build(for: [site]).map(\.label) == ["acme/site"])
    }

    @Test func aPlaceWithNoAddressHasNoLinkAndTheSameAddressIsLinkedOnce() throws {
        let a = try project(##"{"id":1,"slug":"a","name":"A","github_repos":["acme/shared"],"clickup_targets":[{"kind":"list","id":"9","name":"No address"}]}"##)
        let b = try project(##"{"id":2,"slug":"b","name":"B","github_repos":["acme/shared"]}"##)
        #expect(QuickLinks.build(for: [a, b]).map(\.label) == ["acme/shared"])
    }

    @Test func aClientsLinksSayWhichProjectEachIsFor() throws {
        let a = try project(##"{"id":1,"slug":"a","name":"Alpha","github_repos":["acme/a"]}"##)
        let b = try project(##"{"id":2,"slug":"b","name":"Beta","github_repos":["acme/b"]}"##)
        #expect(QuickLinks.build(for: [a, b], prefix: true).map(\.label) == ["Alpha: acme/a", "Beta: acme/b"])
    }
}
