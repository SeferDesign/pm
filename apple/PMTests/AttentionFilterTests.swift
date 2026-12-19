import Foundation
import Testing
@testable import PM

/// Needs Me's filters (SDC-281): why it is there, client, project and source, the same as the web page's.
struct AttentionFilterTests {
    private static let folder = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("contracts")

    /// Needs Me made from the contract's task: agents (acme/App on GitHub, beta/Site on Linear), a GitHub review request, a ClickUp mention, one overdue task of acme/App.
    private func attention() throws -> Attention {
        let data = try Data(contentsOf: Self.folder.appendingPathComponent("wrap-ups.json"))
        let queue = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        let first = try #require((queue["items"] as? [[String: Any]])?.first)
        func item(_ id: Int, source: String, client: String, project: Int, projectName: String) throws -> [String: Any] {
            var task = try #require(first["task"] as? [String: Any])
            task["id"] = id
            task["source"] = source
            task["client_slug"] = client
            task["client_name"] = client.capitalized
            task["project_id"] = project
            task["project_name"] = projectName
            return ["kind": "task", "key": "task:\(id)", "task": task]
        }
        let sections: [[String: Any]] = [
            ["key": "agents", "title": "Agents waiting on you", "items": [try item(1, source: "github", client: "acme", project: 1, projectName: "App"), try item(2, source: "linear", client: "beta", project: 2, projectName: "Site")]],
            ["key": "reviews", "title": "Review requested", "items": [["kind": "review_request", "key": "review:a#1", "request": ["repo": "a/b", "number": 1, "title": "Fix", "url": "https://github.com/a/b/pull/1"]]]],
            ["key": "mentions", "title": "Mentioned you", "items": [["kind": "mention", "key": "mention:1", "mention": ["key": "1", "source": "clickup", "title": "Hi", "url": "https://example.com", "excerpt": "", "at": "2026-12-16T10:00:00.000Z"]]]],
            ["key": "overdue", "title": "Overdue", "items": [try item(3, source: "github", client: "acme", project: 1, projectName: "App")]]
        ]
        let body = try JSONSerialization.data(withJSONObject: ["count": 5, "sections": sections])
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(Attention.self, from: body)
    }

    private func keys(_ sections: [Attention.Section]) -> [String] { sections.flatMap { $0.items.map(\.key) } }

    @Test func noFilterLeavesEverything() throws {
        let sections = try attention().sections
        #expect(AttentionFilter().isActive == false)
        #expect(keys(AttentionFilter().apply(to: sections)) == ["task:1", "task:2", "review:a#1", "mention:1", "task:3"])
    }

    @Test func aReasonKeepsOneSectionAndAClientOrProjectDropsWhatBelongsToNeither() throws {
        let sections = try attention().sections
        #expect(keys(AttentionFilter(reason: "overdue").apply(to: sections)) == ["task:3"])
        #expect(keys(AttentionFilter(client: "beta").apply(to: sections)) == ["task:2"])
        #expect(keys(AttentionFilter(project: 1).apply(to: sections)) == ["task:1", "task:3"])
    }

    @Test func aSourceKeepsItsTasksGitHubReviewsAndItsMentions() throws {
        let sections = try attention().sections
        #expect(keys(AttentionFilter(source: "github").apply(to: sections)) == ["task:1", "review:a#1", "task:3"])
        #expect(keys(AttentionFilter(source: "clickup").apply(to: sections)) == ["mention:1"])
        #expect(keys(AttentionFilter(reason: "overdue", client: "acme", source: "github").apply(to: sections)) == ["task:3"])
        #expect(AttentionFilter(client: "nobody").apply(to: sections).isEmpty)
    }

    @Test func choicesComeFromWhatIsOnThePage() throws {
        let choices = AttentionFilter.choices(in: try attention().sections)
        #expect(choices.clients.map(\.value) == ["acme", "beta"])
        #expect(choices.clients.map(\.count) == [2, 1])
        #expect(choices.projects.map(\.label) == ["App", "Site"])
        #expect(choices.sources.map(\.value) == ["clickup", "github", "linear"])
        #expect(choices.sources.map(\.label) == ["ClickUp", "GitHub", "Linear"])
        #expect(choices.reasons.map(\.value) == ["agents", "reviews", "mentions", "overdue"])
    }
}
